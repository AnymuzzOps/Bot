class Microphone extends AudioWorkletProcessor {
  constructor() {
    super()
    this.buffer = new Int16Array(1600)
    this.offset = 0
    this.sum = 0
    this.weight = 0
  }

  process(inputs) {
    // Average each 16 kHz interval, carrying fractional samples across render blocks.
    // This also handles 44.1 kHz devices without accumulating clock drift.
    for (const sample of inputs[0]?.[0] ?? []) {
      let remaining = 16000
      while (remaining > 0) {
        const used = Math.min(remaining, sampleRate - this.weight)
        this.sum += sample * used
        remaining -= used
        this.weight += used
        if (this.weight !== sampleRate) continue
        this.buffer[this.offset++] = Math.max(-1, Math.min(1, this.sum / sampleRate)) * 32767
        this.sum = this.weight = 0
        if (this.offset === this.buffer.length) {
          this.port.postMessage(this.buffer)
          this.offset = 0
        }
      }
    }
    return true
  }
}
registerProcessor('microphone', Microphone)
