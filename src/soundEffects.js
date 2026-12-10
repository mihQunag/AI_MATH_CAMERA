export class SoundEffects {
  constructor() {
    this.ctx = null;
    this.enabled = true;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
  }

  unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
  }

  _playTone(freq, startOffsetSec, durationSec, type = "sine", peakGain = 0.16) {
    if (!this.enabled || !this.ctx) return;
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }

    const now = this.ctx.currentTime + startOffsetSec;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(peakGain, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(this.ctx.destination);

    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  playTeamConfirmed() {
    this._playTone(587.33, 0, 0.12, "sine", 0.16);
    this._playTone(880.0, 0.08, 0.18, "sine", 0.16);
  }

  playCorrect() {
    this._playTone(523.25, 0, 0.14, "triangle", 0.18);
    this._playTone(659.25, 0.08, 0.16, "triangle", 0.18);
    this._playTone(783.99, 0.16, 0.24, "triangle", 0.2);
  }

  playRoundComplete() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      this._playTone(freq, idx * 0.1, 0.28, "triangle", 0.18);
    });
  }
}
