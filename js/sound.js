// Web Audio API を用いた梵鐘（除夜の鐘）と燃焼音の合成モジュール

class BonnouSound {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.lastBellAt = 0;
    this.lastBurnAt = 0;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
  }

  ensureContext() {
    if (!this.enabled) return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  // 梵鐘らしい非調和倍音とうなりを持つ合成音（連打時の過負荷防止スロットル付き）
  playBell(intensity = 1) {
    const nowMs = performance.now();
    if (nowMs - this.lastBellAt < 90) return;
    this.lastBellAt = nowMs;

    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const master = ctx.createGain();
    const vol = Math.min(0.45, 0.28 * intensity);
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(vol, now + 0.018);
    master.gain.exponentialRampToValueAtTime(0.0008, now + 4.8);
    master.connect(ctx.destination);

    // 低めの基音 + うなり用のペア + 非調和部分音
    const partials = [
      { freq: 110.0, amp: 0.58, decay: 4.6 },
      { freq: 110.9, amp: 0.42, decay: 4.4 },
      { freq: 220.4, amp: 0.26, decay: 3.4 },
      { freq: 301.2, amp: 0.16, decay: 2.3 },
      { freq: 418.7, amp: 0.11, decay: 1.8 },
      { freq: 589.5, amp: 0.07, decay: 1.2 },
    ];

    for (const p of partials) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(p.freq, now);
      osc.frequency.exponentialRampToValueAtTime(p.freq * 0.996, now + p.decay);
      g.gain.setValueAtTime(p.amp, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + p.decay);
      osc.connect(g);
      g.connect(master);
      osc.start(now);
      osc.stop(now + p.decay + 0.05);
    }

    // 撞木が当たる瞬間の軽いアタックノイズ
    const bufferSize = Math.floor(ctx.sampleRate * 0.09);
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.18));
    }
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(420, now);
    filter.Q.setValueAtTime(1.2, now);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.28 * intensity, now);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
    noise.connect(filter);
    filter.connect(ng);
    ng.connect(ctx.destination);
    noise.start(now);
  }

  // お札が燃え上がる短い風切音
  playBurn() {
    const nowMs = performance.now();
    if (nowMs - this.lastBurnAt < 70) return;
    this.lastBurnAt = nowMs;

    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const dur = 0.42;
    const bufferSize = Math.floor(ctx.sampleRate * dur);
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(320, now);
    filter.frequency.exponentialRampToValueAtTime(1600, now + dur * 0.55);
    filter.Q.setValueAtTime(0.9, now);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.09, now + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    src.connect(filter);
    filter.connect(g);
    g.connect(ctx.destination);
    src.start(now);
  }
}

export const sound = new BonnouSound();
