// Xdub – sekme sesini 16 kHz, 16 bit mono PCM'e çeviren AudioWorklet
// Geliştiren: Mehti Doğan

class PcmCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.pos = 0;            // girişte bir sonraki örneğin kesirli konumu
    this.acc = 0;            // ortalama için toplam
    this.accN = 0;
    this.out = new Int16Array(1600); // 100 ms
    this.outLen = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const ch0 = input[0];
    const ch1 = input[1] || input[0];
    for (let i = 0; i < ch0.length; i++) {
      this.acc += (ch0[i] + ch1[i]) * 0.5;
      this.accN++;
      this.pos += 1;
      if (this.pos >= this.ratio) {
        this.pos -= this.ratio;
        let s = this.acc / this.accN;
        this.acc = 0; this.accN = 0;
        s = Math.max(-1, Math.min(1, s));
        this.out[this.outLen++] = s < 0 ? s * 0x8000 : s * 0x7fff;
        if (this.outLen === this.out.length) {
          this.port.postMessage(this.out.buffer.slice(0));
          this.outLen = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor('pcm-capture', PcmCapture);
