// 升降 Key：在瀏覽器裡即時移調（相位聲碼器＋峰值鎖相），不改變速度。
// 速度由 <audio> 的 playbackRate + preservesPitch 處理，兩者互不影響。
const N = 2048;          // FFT 大小
const HOP = 512;         // 每 512 個取樣處理一次（重疊 4 倍，手機比較省電）
const HALF = N / 2;
const NORM = 2 / ((N / HOP) * 0.375); // 漢寧窗兩次的重疊總和；乘 2 補回只用正頻率的一半

function hann(n) {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}

class FFT {
  constructor(n) {
    this.n = n;
    this.rev = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r;
    }
    this.cos = new Float32Array(n / 2);
    this.sin = new Float32Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / n);
      this.sin[i] = Math.sin((2 * Math.PI * i) / n);
    }
  }
  // 原地轉換；inverse 時不除以 n（呼叫端自行縮放）
  run(re, im, inverse) {
    const n = this.n, rev = this.rev;
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    const sgn = inverse ? 1 : -1;
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0; k < half; k++) {
          const wr = this.cos[k * step], wi = sgn * this.sin[k * step];
          const a = start + k, b = a + half;
          const xr = re[b] * wr - im[b] * wi;
          const xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
        }
      }
    }
  }
}

class Channel {
  constructor() {
    this.inBuf = new Float32Array(N);
    this.outAcc = new Float32Array(N);
    this.lastRe = new Float32Array(HALF + 1);
    this.lastIm = new Float32Array(HALF + 1);
  }
}

class PitchShifter extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: 'pitch', defaultValue: 1, minValue: 0.5, maxValue: 2, automationRate: 'k-rate' }];
  }
  constructor() {
    super();
    this.win = hann(N);
    this.fft = new FFT(N);
    this.re = new Float32Array(N); this.im = new Float32Array(N);
    this.sre = new Float32Array(N); this.sim = new Float32Array(N);
    this.mag = new Float32Array(HALF + 1);
    this.peaks = new Int32Array(HALF + 1);
    this.ch = [new Channel(), new Channel()];
    this.since = 0;
    this.time = 0;
  }

  frame(c, factor) {
    const { re, im, sre, sim, mag, peaks, win } = this;
    for (let i = 0; i < N; i++) { re[i] = c.inBuf[i] * win[i]; im[i] = 0; }
    this.fft.run(re, im, false);
    const lr = c.lastRe, li = c.lastIm;
    for (let i = 0; i <= HALF; i++) mag[i] = re[i] * re[i] + im[i] * im[i];
    // 找頻譜峰值
    let np = 0;
    for (let i = 2; i < HALF - 1; i++) {
      const m = mag[i];
      if (m > mag[i - 1] && m > mag[i - 2] && m >= mag[i + 1] && m >= mag[i + 2]) { peaks[np++] = i; i++; }
    }
    sre.fill(0); sim.fill(0);
    // 每個峰值連同它周圍的頻率一起搬到新的位置，並調整相位
    for (let p = 0; p < np; p++) {
      const pk = peaks[p];
      // 用前後兩個影格的相位差估出峰值的真正頻率（可以落在兩個 bin 之間），移調才準
      // 本影格與上一影格的相位差 = arg(X · conj(X上一格))
      let d = Math.atan2(im[pk] * lr[pk] - re[pk] * li[pk], re[pk] * lr[pk] + im[pk] * li[pk]) - (2 * Math.PI * pk * HOP) / N;
      d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
      const trueBin = pk + (d * N) / (2 * Math.PI * HOP);
      const shift = trueBin * (factor - 1);           // 要移動幾個 bin（可以有小數）
      const pks = Math.round(pk + shift);
      if (pks > HALF) break;
      const lo = p > 0 ? pk - Math.floor((pk - peaks[p - 1]) / 2) : 0;
      const hi = p < np - 1 ? pk + Math.ceil((peaks[p + 1] - pk) / 2) : HALF + 1;
      const omega = (2 * Math.PI * shift) / N;
      const ph = omega * this.time;
      const pr = Math.cos(ph), pi = Math.sin(ph);
      for (let b = lo; b < hi; b++) {
        const bs = b + (pks - pk);
        if (bs < 0) continue;
        if (bs > HALF) break;
        const vr = re[b], vi = im[b];
        sre[bs] += vr * pr - vi * pi;
        sim[bs] += vr * pi + vi * pr;
      }
    }
    lr.set(re.subarray(0, HALF + 1)); li.set(im.subarray(0, HALF + 1));
    for (let i = HALF + 1; i < N; i++) { sre[i] = 0; sim[i] = 0; }
    this.fft.run(sre, sim, true);
    const k = NORM / N;
    const out = c.outAcc;
    for (let i = 0; i < N; i++) out[i] += sre[i] * win[i] * k;
  }

  process(inputs, outputs, params) {
    const input = inputs[0], output = outputs[0];
    const factor = params.pitch[0];
    const n = output[0] ? output[0].length : 128;
    const nch = Math.min(output.length, 2);
    const bypass = Math.abs(factor - 1) < 1e-4;

    for (let ch = 0; ch < nch; ch++) {
      const c = this.ch[ch];
      const src = input[ch] || input[0];
      c.inBuf.copyWithin(0, n);
      if (src) c.inBuf.set(src, N - n); else c.inBuf.fill(0, N - n);
    }
    this.since += n;
    if (!bypass && this.since >= HOP) {
      for (let ch = 0; ch < nch; ch++) this.frame(this.ch[ch], factor);
      this.time += HOP;
    }
    if (this.since >= HOP) this.since = 0;

    for (let ch = 0; ch < nch; ch++) {
      const c = this.ch[ch], o = output[ch];
      if (bypass) {
        const src = input[ch] || input[0];
        if (src) o.set(src); else o.fill(0);
      } else {
        o.set(c.outAcc.subarray(0, n));
      }
      c.outAcc.copyWithin(0, n);
      c.outAcc.fill(0, N - n);
    }
    return true;
  }
}

registerProcessor('pitch-shifter', PitchShifter);
