/* Turns the mic's sound into 100 ms blocks of 16 kHz mono, whatever rate the phone uses. */
registerProcessor("mic", class extends AudioWorkletProcessor {
  constructor() { super(); this.step = sampleRate / 16000; this.sum = 0; this.n = 0; this.next = this.step; this.i = 0; this.out = new Int16Array(1600); this.k = 0; }
  process(inputs) {
    const x = inputs[0][0];
    if (x) for (const v of x) {
      this.sum += v; this.n++; this.i++;
      while (this.i >= this.next) {
        const s = Math.max(-1, Math.min(1, this.n ? this.sum / this.n : v));
        this.out[this.k++] = s * 32767; this.sum = 0; this.n = 0; this.next += this.step;
        if (this.k === 1600) { this.port.postMessage(this.out.buffer, [this.out.buffer]); this.out = new Int16Array(1600); this.k = 0; }
      }
    }
    return true;
  }
});
