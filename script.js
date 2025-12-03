const canvas = document.getElementById('flowCanvas');
const ctx = canvas.getContext('2d');

let w = 0;
let h = 0;
let dpr = 1;
let particles = [];
let lastTime = 0;

class Particle {
  constructor(initial = false) {
    this.reset(initial);
  }

  reset(initial = false) {
    this.x = Math.random() * w;
    this.y = Math.random() * h;
    this.prevX = this.x;
    this.prevY = this.y;
    this.depth = 0.35 + Math.random() * 0.65;
    this.life = initial ? Math.random() * 100 : 0;
  }

  step(dt, t) {
    this.prevX = this.x;
    this.prevY = this.y;
    const field = vectorField(this.x, this.y, t, this.depth);
    const speed = (0.35 + this.depth) * dt;
    this.x += field.vx * speed;
    this.y += field.vy * speed;
    this.life += dt;

    if (this.x < -60 || this.x > w + 60 || this.y < -60 || this.y > h + 60 || this.life > 240) {
      this.reset();
    }

    this.draw(t);
  }

  draw(t) {
    const hue = 190 + this.depth * 70 + Math.sin(t * 0.001 + this.x * 0.01) * 30;
    const alpha = 0.22 + this.depth * 0.2;
    ctx.strokeStyle = `hsla(${hue}, 80%, 70%, ${alpha})`;
    ctx.lineWidth = 1 + this.depth * 1.4;
    ctx.beginPath();
    ctx.moveTo(this.prevX, this.prevY);
    ctx.lineTo(this.x, this.y);
    ctx.stroke();
  }
}

function vectorField(x, y, t, depth) {
  const cx = w * 0.5;
  const cy = h * 0.55;
  const dx = x - cx;
  const dy = y - cy;
  const dist = Math.hypot(dx, dy) + 0.001;
  const swirl = Math.sin(t * 0.001 + dx * 0.01) * 0.5 + Math.cos(t * 0.0012 + dy * 0.008) * 0.4;
  const angle = Math.atan2(dy, dx) + swirl * 0.55 + (dy > 0 ? -0.3 : 0.3);
  const falloff = Math.min(1.2, 140 / (dist + 80));
  const magnitude = (0.18 + depth * 0.45 + falloff * 0.4) * 22;
  return {
    vx: Math.cos(angle) * magnitude,
    vy: Math.sin(angle) * magnitude
  };
}

function resize() {
  w = canvas.clientWidth;
  h = canvas.clientHeight;
  dpr = window.devicePixelRatio || 1;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  particles = new Array(320).fill(null).map(() => new Particle(true));
}

function drawBackdrop(t) {
  ctx.clearRect(0, 0, w, h);
  const gradient = ctx.createLinearGradient(0, 0, 0, h);
  gradient.addColorStop(0, 'rgba(5, 9, 20, 0.75)');
  gradient.addColorStop(1, 'rgba(5, 9, 20, 0.45)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  drawRibbons(t);
  ctx.restore();
}

function drawRibbons(t) {
  ctx.globalAlpha = 0.7;
  const bands = 6;
  for (let i = 0; i < bands; i++) {
    const color = i % 2 === 0 ? 'rgba(100,240,255,0.16)' : 'rgba(255,127,95,0.14)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.1 + i * 0.25;
    ctx.beginPath();
    for (let x = -40; x <= w + 40; x += w / 28) {
      const baseY = h * 0.55 + (i - bands / 2) * 26;
      const y =
        baseY +
        Math.sin(t * 0.001 + x * 0.01 + i) * 18 +
        Math.cos(t * 0.0006 + x * 0.014) * 9;
      if (x === -40) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  }
}

function drawCraft(t) {
  const cx = w * 0.5;
  const cy = h * 0.55;
  const length = Math.min(w * 0.45, 720);
  const height = length * 0.25;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(Math.sin(t * 0.00025) * 0.03);

  const glow = ctx.createRadialGradient(0, 0, length * 0.05, 0, 0, length * 0.75);
  glow.addColorStop(0, 'rgba(100,240,255,0.35)');
  glow.addColorStop(0.4, 'rgba(100,240,255,0.15)');
  glow.addColorStop(1, 'rgba(5,9,20,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.ellipse(0, height * 0.1, length * 0.55, height * 0.9, 0, 0, Math.PI * 2);
  ctx.fill();

  const body = ctx.createLinearGradient(-length * 0.5, -height, length * 0.5, height);
  body.addColorStop(0, '#102235');
  body.addColorStop(0.4, '#173956');
  body.addColorStop(0.6, '#0f2b43');
  body.addColorStop(1, '#142a3f');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(-length * 0.52, 0);
  ctx.quadraticCurveTo(-length * 0.35, -height * 0.7, 0, -height * 0.88);
  ctx.quadraticCurveTo(length * 0.35, -height * 0.7, length * 0.52, 0);
  ctx.quadraticCurveTo(length * 0.35, height * 0.7, 0, height * 0.82);
  ctx.quadraticCurveTo(-length * 0.35, height * 0.7, -length * 0.52, 0);
  ctx.closePath();
  ctx.fill();

  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(255,255,255,0.32)';
  ctx.beginPath();
  ctx.moveTo(-length * 0.4, -height * 0.3);
  ctx.quadraticCurveTo(0, -height * 0.55, length * 0.4, -height * 0.25);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(100,240,255,0.7)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-length * 0.12, -height * 0.05);
  ctx.quadraticCurveTo(0, -height * 0.2, length * 0.18, -height * 0.05);
  ctx.stroke();

  ctx.restore();
}

function loop(timestamp) {
  const t = timestamp || 0;
  const delta = Math.min(60, t - lastTime || 16);
  const dt = delta / 16.67;
  lastTime = t;

  drawBackdrop(t);

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  particles.forEach((p) => p.step(dt, t));
  ctx.restore();

  drawCraft(t);

  requestAnimationFrame(loop);
}

function initScrollEffects() {
  const tagline = document.getElementById('floatingTagline');
  const overlay = document.querySelector('.hero-overlay');
  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('visible');
        }
      });
    },
    { threshold: 0.25 }
  );

  document.querySelectorAll('.reveal').forEach((el) => observer.observe(el));

  const update = () => {
    const scrollable = document.body.scrollHeight - window.innerHeight;
    const progress = scrollable > 0 ? window.scrollY / (scrollable * 0.75) : 0;
    const clamped = Math.min(1, Math.max(0, progress));
    tagline.style.opacity = 1 - clamped;
    tagline.style.transform = `translateX(-50%) translateY(${clamped * -20}px)`;

    const parallax = window.scrollY * 0.08;
    overlay.style.transform = `translateY(${parallax}px)`;
  };

  update();
  window.addEventListener('scroll', update);
}

resize();
initScrollEffects();
requestAnimationFrame(loop);
window.addEventListener('resize', resize);
