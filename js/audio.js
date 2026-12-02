/**
 * 音效引擎：以 Tone.js 即時合成所有音效（不需任何外部音檔）。
 * Tone.js 載入失敗（例如首次離線開啟）時會自動靜默降級，不影響遊戲。
 */
export class SoundManager {
  constructor({ onStatus } = {}) {
    this.unlocked = false;
    this.muted = false;
    this.ambientOn = true;
    this.energy = 0; // 供儀表板頻譜條使用
    this.synths = {};
    this.ambientGain = null;
    this.onStatus = onStatus || (() => {});
    this._unlocking = null;
  }

  get available() {
    return typeof window.Tone !== 'undefined';
  }

  /** 瀏覽器規定須在使用者手勢後才能啟動 AudioContext */
  unlock() {
    if (this.unlocked || !this.available) return Promise.resolve();
    if (this._unlocking) return this._unlocking;
    this._unlocking = Tone.start()
      .then(() => {
        this.unlocked = true;
        this.initSynths();
        this.onStatus('ready');
      })
      .catch((err) => {
        console.warn('Tone.js 啟動受限：', err);
        this._unlocking = null;
      });
    return this._unlocking;
  }

  initSynths() {
    try {
      const master = new Tone.Limiter(-2).toDestination();

      this.synths.frog = new Tone.MembraneSynth({
        pitchDecay: 0.08,
        octaves: 2.5,
        oscillator: { type: 'triangle' },
        envelope: { attack: 0.01, decay: 0.18, sustain: 0.05, release: 0.12 }
      }).connect(master);
      this.synths.frog.volume.value = -8;

      this.synths.water = new Tone.Synth({
        oscillator: { type: 'sine' },
        envelope: { attack: 0.005, decay: 0.12, sustain: 0, release: 0.08 }
      }).connect(master);
      this.synths.water.volume.value = -10;

      this.synths.cute = new Tone.PolySynth(Tone.Synth, {
        maxPolyphony: 8,
        oscillator: { type: 'triangle' },
        envelope: { attack: 0.01, decay: 0.15, sustain: 0.05, release: 0.2 }
      }).connect(master);
      this.synths.cute.volume.value = -9;

      this.synths.horn = new Tone.Synth({
        oscillator: { type: 'sawtooth' },
        envelope: { attack: 0.08, decay: 0.3, sustain: 0.4, release: 0.3 }
      }).connect(master);
      this.synths.horn.volume.value = -16;

      const filter = new Tone.Filter(420, 'lowpass').connect(master);
      this.ambientGain = new Tone.Gain(this._ambientLevel()).connect(filter);
      new Tone.Noise('pink').connect(this.ambientGain).start();
    } catch (e) {
      console.warn('Tone 初始化略過：', e);
    }
  }

  _ambientLevel() {
    return this.ambientOn && !this.muted ? 0.035 : 0;
  }

  _ok(name) {
    return this.unlocked && !this.muted && this.synths[name];
  }

  pulse(amount = 0.8) {
    this.energy = Math.min(1, this.energy + amount);
  }

  _seq(name, notes, gap, dur = '32n', energy = 0.6) {
    if (!this._ok(name)) return;
    const now = Tone.now();
    notes.forEach((n, i) => this.synths[name].triggerAttackRelease(n, dur, now + i * gap));
    this.pulse(energy);
  }

  playFrogJump() {
    if (!this._ok('frog')) return;
    const now = Tone.now();
    this.synths.frog.triggerAttackRelease('G2', '16n', now);
    this.synths.frog.triggerAttackRelease('C3', '16n', now + 0.06);
    this.synths.water.triggerAttackRelease('A5', '32n', now + 0.22);
    this.pulse(0.9);
  }

  playSplash()  { this._seq('water', ['E5', 'B4'], 0.05, '32n', 0.7); }
  playClick()   { this._seq('cute', ['E5'], 0, '32n', 0.4); }
  playError()   { this._seq('cute', ['C4', 'A3'], 0.08, '32n', 0.3); }
  playPenguin() { this._seq('cute', ['C6', 'E6', 'G6'], 0.08, '16n', 0.85); }
  playKoala()   { this._seq('cute', ['A3', 'C4'], 0.12, '8n', 0.75); }
  playNpc()     { this._seq('cute', ['C5', 'G5'], 0.09, '16n', 0.65); }
  playVictory() { this._seq('cute', ['C5', 'E5', 'G5', 'C6', 'E6'], 0.11, '8n', 1); }

  playDuck() {
    if (!this._ok('cute')) return;
    const now = Tone.now();
    this.synths.cute.triggerAttackRelease(['F4', 'G#4'], '16n', now);
    this.synths.cute.triggerAttackRelease(['F4', 'G#4'], '16n', now + 0.12);
    this.pulse(0.7);
  }

  playHorn() {
    if (!this._ok('horn')) return;
    this.synths.horn.triggerAttackRelease('D3', '4n');
    this.pulse(0.9);
  }

  setMuted(m) {
    this.muted = m;
    if (this.ambientGain) this.ambientGain.gain.rampTo(this._ambientLevel(), 0.2);
  }

  setAmbient(on) {
    this.ambientOn = on;
    if (this.ambientGain) this.ambientGain.gain.rampTo(this._ambientLevel(), 0.2);
  }
}
