// 煩悩浄化のパーティクル演出（火の粉・灰・金粉）を管理する Canvas エフェクト

const MAX_PARTICLES = 400;

export class EffectsEngine {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.particles = [];
    this.ambient = [];
    this.rafId = null;
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.prefersReduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches || false;

    this.resize = this.resize.bind(this);
    this.tick = this.tick.bind(this);

    this.resize();
    this.seedAmbient();
    window.addEventListener("resize", this.resize);
    if (!this.prefersReduced) {
      this.rafId = requestAnimationFrame(this.tick);
    }
  }

  resize() {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  seedAmbient() {
    // 常時浮遊する粒は出さず、燃焼時と鐘の瞬間だけパーティクルを出す
    this.ambient = [];
  }

  spawnBurnBurst(rect, intensity = 1) {
    if (this.prefersReduced) return;
    const cx = rect ? rect.left + rect.width / 2 : this.width / 2;
    const cy = rect ? rect.top + rect.height / 2 : this.height * 0.45;
    const spreadW = rect ? rect.width * 0.85 : 180;
    const spreadH = rect ? rect.height * 0.7 : 120;
    const count = Math.round(42 * intensity);

    for (let i = 0; i < count; i++) {
      const pick = Math.random();
      let color = "#d4652f";
      let kind = "ember";
      if (pick < 0.42) {
        color = "#5a5a5a"; // 灰
        kind = "ash";
      } else if (pick < 0.68) {
        color = "#2b2b2b"; // 焦げカス
        kind = "ash";
      } else if (pick < 0.86) {
        color = "#b53324"; // 朱の炎
      }

      this.particles.push({
        x: cx + (Math.random() - 0.5) * spreadW,
        y: cy + (Math.random() - 0.5) * spreadH,
        vx: (Math.random() - 0.5) * (kind === "ash" ? 1.8 : 3.2),
        vy: -1.6 - Math.random() * (kind === "gold" ? 4.4 : 3.4),
        size: kind === "ash" ? 3 + Math.random() * 5 : 1.8 + Math.random() * 3.4,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.14,
        life: 0,
        maxLife: 48 + Math.random() * 44,
        color,
        kind,
      });
    }
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  spawnBellRingBurst(point = null) {
    if (this.prefersReduced) return;
    let cx = this.width / 2;
    let cy = this.height * 0.42;
    if (point && Number.isFinite(point.x) && Number.isFinite(point.y)) {
      cx = point.x;
      cy = point.y;
    } else {
      const bell = document.getElementById("btn-strike-bell");
      const rect = bell ? bell.getBoundingClientRect() : null;
      if (rect && rect.width > 0 && rect.height > 0) {
        cx = rect.left + rect.width / 2;
        cy = rect.top + rect.height * 0.48;
      }
    }

    for (let i = 0; i < 36; i++) {
      const angle = (Math.PI * 2 * i) / 36 + (Math.random() - 0.5) * 0.12;
      const speed = 2.0 + Math.random() * 3.2;
      this.particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 0.5,
        size: 1.8 + Math.random() * 2.5,
        rot: 0,
        vrot: 0,
        life: 0,
        maxLife: 42 + Math.random() * 24,
        color: i % 3 === 0 ? "#b53324" : "#3a3a3a",
        kind: "gold",
      });
    }
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }

    const wave = document.getElementById("shockwave");
    if (wave) {
      wave.style.left = `${cx}px`;
      wave.style.top = `${cy}px`;
      wave.classList.remove("is-pulsing");
      void wave.offsetWidth;
      wave.classList.add("is-pulsing");
    }
  }

  tick() {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    // 静かに昇る灯火の粒
    for (const p of this.ambient) {
      p.x += p.vx;
      p.y += p.vy;
      if (p.y < -12) {
        p.y = this.height + 12;
        p.x = Math.random() * this.width;
      }
      if (p.x < -12) p.x = this.width + 12;
      if (p.x > this.width + 12) p.x = -12;

      ctx.globalAlpha = p.alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 燃焼・鐘のパーティクル
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += 1;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }

      p.x += p.vx + Math.sin(p.life * 0.14) * (p.kind === "ash" ? 0.45 : 0.12);
      p.y += p.vy;
      p.vy *= 0.985;
      p.vx *= 0.99;
      p.rot += p.vrot;

      const t = 1 - p.life / p.maxLife;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.globalAlpha = Math.max(0, t * (p.kind === "ash" ? 0.75 : 0.95));
      ctx.fillStyle = p.color;

      if (p.kind === "ash") {
        ctx.fillRect(-p.size * 0.7, -p.size * 0.35, p.size * 1.4, p.size * 0.7);
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, p.size * (0.4 + 0.6 * t), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    ctx.globalAlpha = 1;
    this.rafId = requestAnimationFrame(this.tick);
  }
}
