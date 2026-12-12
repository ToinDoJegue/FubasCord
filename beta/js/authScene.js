// =========================================================================
// CENÁRIO ANIMADO DA TELA DE ENTRADA — um por tema
// pervinca: ondas de voz · aurora: aurora boreal · por-do-sol: fogo e brasas
// oceano: fundo do mar · galaxia: estrelas e buraco negro · grafite: chuva
// Desenha num <canvas> atrás do conteúdo. Para sozinho quando a tela de entrada
// some ou a aba fica escondida; com "reduzir movimento" mostra um quadro parado.
// =========================================================================
import { THEMES } from './utils.js';

const TAU = Math.PI * 2;
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[(Math.random() * arr.length) | 0];
// Ruído suave barato (soma de senos), devolve entre -1 e 1
const wobble = (x) => (Math.sin(x) + Math.sin(x * 1.7 + 1.3) * 0.6 + Math.sin(x * 2.9 + 4.1) * 0.35) / 1.95;

function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

function makeStars(w, h, density, colors) {
  const n = Math.min(500, Math.round((w * h) / density));
  return Array.from({ length: n }, () => ({
    x: Math.random() * w, y: Math.random() * h,
    r: Math.random() < 0.08 ? rnd(1.1, 1.8) : rnd(0.35, 1),
    a: rnd(0.25, 0.9), sp: rnd(0.6, 2.2), ph: rnd(0, TAU),
    c: pick(colors), layer: Math.random()
  }));
}

function drawStars(ctx, stars, t, w, drift = 0) {
  for (const s of stars) {
    const x = ((s.x - t * drift * (0.3 + s.layer)) % w + w) % w;
    ctx.globalAlpha = s.a * (0.55 + 0.45 * Math.sin(t * s.sp + s.ph));
    ctx.fillStyle = s.c;
    ctx.beginPath(); ctx.arc(x, s.y, s.r, 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// Camada desenhada em resolução baixa e ampliada: o próprio redimensionamento desfoca.
// Fica macio (luz, fogo, aurora) e é mais barato que filter: blur().
function softLayer(x0, y0, ww, hh, div) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(ww / div)); c.height = Math.max(1, Math.ceil(hh / div));
  const g = c.getContext('2d');
  return {
    g, div, x0, y0,
    begin() {
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height);
      g.setTransform(1 / div, 0, 0, 1 / div, -x0 / div, -y0 / div);
      return g;
    },
    paint(ctx, op = 'lighter') {
      ctx.save(); ctx.globalCompositeOperation = op;
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(c, x0, y0, c.width * div, c.height * div);
      ctx.restore();
    }
  };
}

// ------------------------------------------------------------------ galáxia
function galaxia(w, h, th) {
  const stars = makeStars(w, h, 2600, ['#ffffff', '#ffffff', '#d9ccff', '#ffd6f3']);
  const wide = w >= 1024;
  // No desktop, o buraco fica no vão livre entre o título e o cartão de login
  let cx = w * 0.8, cy = h * 0.1, R = Math.max(24, Math.min(w, h) * 0.06);
  if (wide) {
    const card = document.querySelector('#auth-screen .panel-glass')?.getBoundingClientRect();
    const title = document.querySelector('#auth-screen section h1')?.getBoundingClientRect();
    const left = title?.width ? title.right : w * 0.36;
    const right = card?.width ? card.left : w * 0.62;
    cx = (left + right) / 2;
    cy = h * 0.44;
    // O disco mede ~3,6 R de cada lado; pode passar um pouco por trás do cartão, não do título
    R = Math.max(26, Math.min(Math.min(w, h) * 0.07, (right - left) / 5));
  }
  const tilt = 0.22;
  const box = R * 5.5;
  const back = softLayer(cx - box, cy - box, box * 2, box * 2, 3);
  const front = softLayer(cx - box, cy - box, box * 2, box * 2, 3);
  const disk = Array.from({ length: wide ? 1100 : 600 }, () => {
    const r = R * (1.3 + Math.pow(Math.random(), 1.8) * 2.6);
    return { r, th: rnd(0, TAU), w: 0.6 * Math.pow(R / r, 1.5), s: rnd(0.5, 1.4), a: rnd(0.3, 1) };
  });
  let shooting = null;
  let nextShoot = rnd(3, 7);

  // Faixas do disco (metade de trás ou da frente); o lado esquerdo vem na nossa direção e brilha mais
  const band = (g, from, to) => {
    for (let i = 0; i < 7; i++) {
      const r = R * (1.35 + i * 0.36);
      const k = 1 - i / 7;
      const grad = g.createLinearGradient(cx - r, 0, cx + r, 0);
      const inner = i < 2 ? '#ffe9f7' : (i < 4 ? th.b : th.a);
      grad.addColorStop(0, rgba(inner, 0.75 * k)); grad.addColorStop(0.5, rgba(inner, 0.4 * k)); grad.addColorStop(1, rgba(inner, 0.18 * k));
      g.strokeStyle = grad; g.lineWidth = R * 0.34;
      g.beginPath(); g.ellipse(cx, cy, r, r * tilt, 0, from, to); g.stroke();
    }
  };
  const particles = (ctx, t, isFront) => {
    ctx.globalCompositeOperation = 'lighter';
    for (const p of disk) {
      const a = p.th + t * p.w;
      const sy = Math.sin(a);
      if ((sy > 0) !== isFront) continue;
      ctx.globalAlpha = p.a * (0.35 + 0.65 * (0.5 - 0.5 * Math.cos(a)));
      ctx.fillStyle = p.r < R * 2 ? '#fff2fb' : th.b;
      ctx.fillRect(cx + Math.cos(a) * p.r, cy + sy * p.r * tilt, p.s, p.s);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  };

  return {
    draw(ctx, t, dt) {
      for (const [nx, ny, nr, c] of [[0.18, 0.25, 0.55, th.a], [0.85, 0.8, 0.5, th.b]]) {
        const x = w * nx + Math.sin(t * 0.05) * 30, y = h * ny + Math.cos(t * 0.04) * 20;
        const g = ctx.createRadialGradient(x, y, 0, x, y, Math.max(w, h) * nr);
        g.addColorStop(0, rgba(c, 0.10)); g.addColorStop(1, rgba(c, 0));
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      }
      drawStars(ctx, stars, t, w, 2);

      // Atrás do buraco: halo, metade de trás do disco e a luz curvada por cima (lente gravitacional)
      let g = back.begin();
      const halo = g.createRadialGradient(cx, cy, R, cx, cy, R * 5);
      halo.addColorStop(0, rgba(th.b, 0.35)); halo.addColorStop(0.35, rgba(th.a, 0.14)); halo.addColorStop(1, rgba(th.a, 0));
      g.fillStyle = halo; g.fillRect(cx - box, cy - box, box * 2, box * 2);
      band(g, Math.PI, TAU);
      const pulse = 0.85 + 0.15 * Math.sin(t * 0.7);
      for (const [lw, a] of [[R * 0.55, 0.22], [R * 0.22, 0.55]]) {
        g.strokeStyle = rgba('#ffd9f1', a * pulse); g.lineWidth = lw;
        g.beginPath(); g.ellipse(cx, cy, R * 1.32, R * 1.24, 0, Math.PI * 1.02, TAU * 0.99); g.stroke();
      }
      back.paint(ctx);
      particles(ctx, t, false);

      // Horizonte de eventos e anel de fótons
      const shadow = ctx.createRadialGradient(cx, cy, R * 0.9, cx, cy, R * 1.08);
      shadow.addColorStop(0, '#000'); shadow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = shadow; ctx.beginPath(); ctx.arc(cx, cy, R * 1.08, 0, TAU); ctx.fill();
      ctx.strokeStyle = `rgba(255, 238, 250, ${0.5 * pulse})`; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(cx, cy, R * 1.01, 0, TAU); ctx.stroke();

      // Na frente do buraco: metade da frente do disco e a luz curvada por baixo
      g = front.begin();
      band(g, 0, Math.PI);
      g.strokeStyle = rgba('#ffd9f1', 0.25 * pulse); g.lineWidth = R * 0.12;
      g.beginPath(); g.ellipse(cx, cy, R * 1.2, R * 1.1, 0, Math.PI * 0.1, Math.PI * 0.9); g.stroke();
      front.paint(ctx);
      particles(ctx, t, true);

      nextShoot -= dt;
      if (!shooting && nextShoot <= 0) {
        const a = rnd(0.35, 0.6);
        shooting = { x: rnd(0, w * 0.7), y: rnd(0, h * 0.35), vx: Math.cos(a) * 900, vy: Math.sin(a) * 900, life: 0 };
        nextShoot = rnd(6, 12);
      }
      if (shooting) {
        const s = shooting; s.life += dt; s.x += s.vx * dt; s.y += s.vy * dt;
        const k = Math.min(1, s.life / 0.15) * Math.max(0, 1 - s.life / 0.9);
        const lg = ctx.createLinearGradient(s.x, s.y, s.x - s.vx * 0.12, s.y - s.vy * 0.12);
        lg.addColorStop(0, `rgba(255,255,255,${0.9 * k})`); lg.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.strokeStyle = lg; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x - s.vx * 0.12, s.y - s.vy * 0.12); ctx.stroke();
        if (s.life > 0.9) shooting = null;
      }
    }
  };
}

// ------------------------------------------------------------------ fogo (pôr do sol)
function fogo(w, h, th) {
  const flameH = Math.min(h * 0.2, 190);
  const layerH = flameH * 1.6;
  const soft = softLayer(0, h - layerH, w, layerH, 6);
  const flames = [];
  const step = Math.max(44, w / 22);
  for (let x = -step; x < w + step; x += step) {
    // Alturas bem diferentes entre si: algumas labaredas altas, muitas baixas
    flames.push({ x: x + rnd(-12, 12), wd: step * rnd(1.8, 2.6), ph: rnd(0, 100), sp: rnd(0.9, 1.6), layer: 0, tall: rnd(0.45, 1.15) });
    flames.push({ x: x + step / 2 + rnd(-12, 12), wd: step * rnd(1.2, 1.8), ph: rnd(0, 100), sp: rnd(1.4, 2.4), layer: 1, tall: rnd(0.5, 1.1) });
    if (Math.random() < 0.7) flames.push({ x: x + rnd(-14, 14), wd: step * rnd(0.7, 1.1), ph: rnd(0, 100), sp: rnd(2.2, 3.2), layer: 2, tall: rnd(0.6, 1.1) });
  }
  const embers = [];
  const spawn = (burst = false, x = rnd(0, w)) => {
    embers.push({
      x, y: h - (burst ? rnd(flameH * 0.3, flameH * 0.7) : rnd(0, 20)),
      vx: rnd(-25, 25) * (burst ? 4 : 1), vy: -rnd(burst ? 150 : 40, burst ? 320 : 115),
      life: 0, max: burst ? rnd(0.35, 0.8) : rnd(2.5, 6), r: burst ? rnd(0.8, 1.5) : rnd(0.9, 2.3),
      ph: rnd(0, TAU), burst
    });
  };
  let acc = 0;
  let nextPop = rnd(0.4, 1.5);
  const baseRate = Math.min(55, w / 24);
  const LAYERS = [
    [[0, th.a, 0.32], [0.55, th.a, 0.16], [1, th.a, 0]],
    [[0, th.b, 0.34], [0.5, th.a, 0.18], [1, th.a, 0]],
    [[0, '#ffd28a', 0.36], [0.45, th.b, 0.2], [1, th.b, 0]]
  ];
  const HEIGHT = [1, 0.7, 0.42];

  return {
    draw(ctx, t, dt) {
      const glow = ctx.createLinearGradient(0, h, 0, h - flameH * 3);
      glow.addColorStop(0, rgba(th.b, 0.22)); glow.addColorStop(0.3, rgba(th.a, 0.10)); glow.addColorStop(1, rgba(th.a, 0));
      ctx.fillStyle = glow; ctx.fillRect(0, h - flameH * 3, w, flameH * 3);

      const g = soft.begin();
      g.globalCompositeOperation = 'lighter';
      for (const f of flames) {
        const n = wobble(t * f.sp + f.ph);
        const fh = flameH * HEIGHT[f.layer] * f.tall * (0.55 + 0.45 * n) * (0.93 + 0.07 * Math.sin(t * 11 + f.ph));
        const sway = wobble(t * 1.2 + f.ph * 2) * f.wd * 0.45;
        const lg = g.createLinearGradient(0, h, 0, h - fh);
        for (const [o, c, a] of LAYERS[f.layer]) lg.addColorStop(o, rgba(c, a));
        g.fillStyle = lg;
        g.beginPath();
        g.moveTo(f.x - f.wd / 2, h);
        // Base cheia e ombros redondos; só a ponta afina e balança
        g.bezierCurveTo(f.x - f.wd * 0.62, h - fh * 0.38, f.x + sway * 0.4 - f.wd * 0.32, h - fh * 0.82, f.x + sway, h - fh);
        g.bezierCurveTo(f.x + sway * 0.4 + f.wd * 0.32, h - fh * 0.82, f.x + f.wd * 0.62, h - fh * 0.38, f.x + f.wd / 2, h);
        g.closePath(); g.fill();
      }
      soft.paint(ctx);

      // Brasas e estalos (rajadas curtas saindo das chamas)
      acc += dt * baseRate;
      while (acc > 1) { spawn(); acc -= 1; }
      nextPop -= dt;
      if (nextPop <= 0) { const x = rnd(0, w); for (let i = 0, n = (rnd(6, 14) | 0); i < n; i++) spawn(true, x + rnd(-20, 20)); nextPop = rnd(0.4, 1.8); }
      ctx.globalCompositeOperation = 'lighter';
      for (let i = embers.length - 1; i >= 0; i--) {
        const e = embers[i];
        e.life += dt;
        if (e.life > e.max || e.y < -10) { embers.splice(i, 1); continue; }
        e.vx += Math.sin(t * 2 + e.ph) * 14 * dt;
        e.vy *= e.burst ? 0.985 : 0.999;
        e.x += e.vx * dt; e.y += e.vy * dt;
        const k = 1 - e.life / e.max;
        ctx.globalAlpha = Math.max(0, k * (0.6 + 0.4 * Math.sin(t * 22 + e.ph * 7)));
        ctx.fillStyle = k > 0.6 ? '#ffe9b8' : (k > 0.3 ? th.b : th.a);
        if (e.burst) {
          ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = e.r;
          ctx.beginPath(); ctx.moveTo(e.x, e.y); ctx.lineTo(e.x - e.vx * 0.03, e.y - e.vy * 0.03); ctx.stroke();
        } else {
          ctx.beginPath(); ctx.arc(e.x, e.y, e.r, 0, TAU); ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }
  };
}

// ------------------------------------------------------------------ aurora boreal
function aurora(w, h, th) {
  const stars = makeStars(w, h * 0.8, 5200, ['#ffffff', '#dff7ff']);
  const top = h * 0.7;
  const soft = softLayer(0, 0, w, top, 4);
  const ribbons = [
    { y: 0.14, amp: 0.06, k: 0.0035, sp: 0.16, len: 0.30, c1: th.a, c2: th.b, a: 0.55, ph: 0 },
    { y: 0.24, amp: 0.05, k: 0.0026, sp: -0.11, len: 0.22, c1: th.b, c2: th.a, a: 0.4, ph: 2 },
    { y: 0.08, amp: 0.04, k: 0.0048, sp: 0.08, len: 0.16, c1: th.a, c2: th.a, a: 0.3, ph: 4 }
  ];
  const gradOf = (g, r) => {
    if (r.g) return r.g;
    r.g = g.createLinearGradient(0, 0, 0, 100);
    r.g.addColorStop(0, rgba(r.c1, 0)); r.g.addColorStop(0.15, rgba(r.c1, 1)); r.g.addColorStop(0.5, rgba(r.c2, 0.45)); r.g.addColorStop(1, rgba(r.c2, 0));
    return r.g;
  };
  const STEP = 8;

  return {
    draw(ctx, t) {
      drawStars(ctx, stars, t, w, 0);
      const g = soft.begin();
      g.globalCompositeOperation = 'lighter';
      const d = soft.div;
      for (const r of ribbons) {
        g.fillStyle = gradOf(g, r);
        for (let x = 0; x < w; x += STEP) {
          const yy = h * r.y + h * r.amp * wobble(x * r.k + t * r.sp + r.ph);
          const len = h * r.len * (0.6 + 0.4 * wobble(x * r.k * 2.3 - t * 0.2 + r.ph));
          const rays = 0.3 + 0.7 * Math.pow(0.5 + 0.5 * wobble(x * 0.02 + t * 0.5 + r.ph * 3), 2);
          const edge = Math.max(0, Math.min(1, x / (w * 0.12), (w - x) / (w * 0.12)));
          g.globalAlpha = r.a * rays * edge;
          g.setTransform(1 / d, 0, 0, len / 100 / d, x / d, yy / d);
          g.fillRect(0, 0, STEP, 100);
        }
      }
      g.globalAlpha = 1;
      soft.paint(ctx);
    }
  };
}

// ------------------------------------------------------------------ fundo do mar
function oceano(w, h, th) {
  const soft = softLayer(0, 0, w, h, 6);
  const rays = Array.from({ length: 6 }, (_, i) => ({ x: (i + 0.5) / 6 + rnd(-0.05, 0.05), wd: rnd(0.03, 0.07), ph: rnd(0, TAU), sp: rnd(0.15, 0.3) }));
  const motes = Array.from({ length: Math.min(140, Math.round((w * h) / 9000)) }, () => ({
    x: Math.random() * w, y: Math.random() * h, r: rnd(0.5, 1.5), vy: -rnd(3, 12), ph: rnd(0, TAU), a: rnd(0.2, 0.55)
  }));
  // Águas-vivas longe do texto: no desktop ficam no meio e na direita
  const lanes = w >= 1024 ? [0.5, 0.64, 0.95] : [0.12, 0.88];
  const jellies = lanes.map((lx, i) => ({ lx, x: w * lx, y: h * rnd(0.3, 1.1), s: rnd(22, 38), ph: rnd(0, TAU), c: i % 2 ? th.a : th.b }));

  return {
    draw(ctx, t, dt) {
      const g = soft.begin();
      g.globalCompositeOperation = 'lighter';
      for (const r of rays) {
        const sway = Math.sin(t * r.sp + r.ph) * w * 0.04;
        const x0 = w * r.x, wd = w * r.wd;
        const lg = g.createLinearGradient(0, 0, 0, h * 0.85);
        const a = 0.14 + 0.08 * Math.sin(t * r.sp * 2 + r.ph);
        lg.addColorStop(0, rgba(th.b, a)); lg.addColorStop(1, rgba(th.b, 0));
        g.fillStyle = lg;
        g.beginPath();
        g.moveTo(x0 - wd * 0.4, 0); g.lineTo(x0 + wd * 0.4, 0);
        g.lineTo(x0 + sway + wd * 1.5, h * 0.85); g.lineTo(x0 + sway - wd * 1.5, h * 0.85);
        g.closePath(); g.fill();
      }
      // Brilho da superfície lá em cima
      const sg = g.createLinearGradient(0, 0, 0, h * 0.12);
      sg.addColorStop(0, rgba(th.b, 0.18)); sg.addColorStop(1, rgba(th.b, 0));
      g.fillStyle = sg; g.fillRect(0, 0, w, h * 0.12);
      soft.paint(ctx);

      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = rgba(th.b, 0.14); ctx.lineWidth = 1.2;
      for (let j = 0; j < 2; j++) {
        ctx.beginPath();
        for (let x = 0; x <= w; x += 12) {
          const y = 12 + j * 16 + Math.sin(x * 0.012 + t * (0.8 + j * 0.3) + j) * 5;
          x ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        }
        ctx.stroke();
      }
      for (const m of motes) {
        m.y += m.vy * dt; m.x += Math.sin(t * 0.5 + m.ph) * 4 * dt;
        if (m.y < -4) { m.y = h + 4; m.x = Math.random() * w; }
        ctx.globalAlpha = m.a * (0.6 + 0.4 * Math.sin(t * 1.5 + m.ph));
        ctx.fillStyle = '#d8f6ff';
        ctx.beginPath(); ctx.arc(m.x, m.y, m.r, 0, TAU); ctx.fill();
      }
      ctx.globalAlpha = 1;
      for (const j of jellies) {
        const pulse = 0.5 + 0.5 * Math.sin(t * 1.6 + j.ph);
        j.y -= (8 + 24 * pulse) * dt;
        j.x = w * j.lx + Math.sin(t * 0.25 + j.ph) * 18;
        if (j.y < -j.s * 4) j.y = h + j.s * 2;
        const bw = j.s * (1 - 0.18 * pulse), bh = j.s * (0.62 + 0.12 * pulse);
        const rg = ctx.createRadialGradient(j.x, j.y, 0, j.x, j.y, bw);
        rg.addColorStop(0, rgba(j.c, 0.3)); rg.addColorStop(1, rgba(j.c, 0.04));
        ctx.fillStyle = rg;
        ctx.beginPath(); ctx.ellipse(j.x, j.y, bw, bh, 0, Math.PI, TAU);
        ctx.quadraticCurveTo(j.x, j.y + bh * 0.25, j.x - bw, j.y); ctx.fill();
        ctx.strokeStyle = rgba(j.c, 0.22); ctx.lineWidth = 1;
        for (let k = 0; k < 5; k++) {
          const tx = j.x - bw * 0.7 + (bw * 1.4 * k) / 4;
          ctx.beginPath(); ctx.moveTo(tx, j.y + 2);
          for (let s2 = 1; s2 <= 6; s2++) ctx.lineTo(tx + Math.sin(t * 2 + j.ph + k + s2 * 0.8) * 1.8 * s2, j.y + s2 * j.s * 0.38);
          ctx.stroke();
        }
      }
      ctx.globalCompositeOperation = 'source-over';
    }
  };
}

// ------------------------------------------------------------------ pervinca: ondas de voz
function pervinca(w, h, th) {
  const waves = Array.from({ length: 5 }, (_, i) => ({
    amp: rnd(0.03, 0.06), k: rnd(0.006, 0.012), sp: rnd(0.6, 1.2) * (i % 2 ? -1 : 1), ph: rnd(0, TAU), lw: rnd(1, 2.2), a: rnd(0.25, 0.5)
  }));
  const dust = makeStars(w, h, 9000, [th.b, '#ffffff']);
  // Abaixo do texto no desktop, no rodapé no celular
  const cy = w >= 1024 ? h * 0.8 : h * 0.92;

  return {
    draw(ctx, t) {
      drawStars(ctx, dust, t, w, 6);
      ctx.globalCompositeOperation = 'lighter';
      const grad = ctx.createLinearGradient(0, 0, w, 0);
      grad.addColorStop(0, rgba(th.a, 0)); grad.addColorStop(0.25, rgba(th.a, 1)); grad.addColorStop(0.75, rgba(th.b, 1)); grad.addColorStop(1, rgba(th.b, 0));
      for (const wv of waves) {
        // A "voz" aumenta e diminui de volume
        const vol = 0.55 + 0.45 * Math.max(0, wobble(t * 0.7 + wv.ph));
        for (const [lw, a] of [[wv.lw * 5, wv.a * 0.18], [wv.lw, wv.a]]) {
          ctx.strokeStyle = grad; ctx.globalAlpha = a; ctx.lineWidth = lw;
          ctx.beginPath();
          for (let x = 0; x <= w; x += 6) {
            const env = Math.sin((x / w) * Math.PI);
            const y = cy + h * wv.amp * vol * env * (Math.sin(x * wv.k + t * wv.sp + wv.ph) * 0.7 + Math.sin(x * wv.k * 2.6 - t * wv.sp * 1.4) * 0.3);
            x ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
          }
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }
  };
}

// ------------------------------------------------------------------ grafite: chuva
function grafite(w, h) {
  const angle = 0.18;
  const drops = Array.from({ length: Math.min(260, Math.round((w * h) / 5000)) }, () => ({
    x: rnd(-h * angle, w), y: rnd(-h, h), len: rnd(10, 26), sp: rnd(650, 1100), a: rnd(0.08, 0.28)
  }));
  const splashes = [];
  let flash = 0;
  let nextFlash = rnd(12, 25);

  return {
    draw(ctx, t, dt) {
      const fog = ctx.createLinearGradient(0, h * 0.55, 0, h);
      fog.addColorStop(0, 'rgba(160,165,185,0)'); fog.addColorStop(1, 'rgba(160,165,185,0.07)');
      ctx.fillStyle = fog; ctx.fillRect(0, h * 0.55, w, h * 0.45);

      ctx.lineCap = 'round'; ctx.lineWidth = 1;
      for (const d of drops) {
        d.y += d.sp * dt; d.x += d.sp * angle * dt;
        if (d.y > h) {
          if (Math.random() < 0.35) splashes.push({ x: d.x, life: 0 });
          d.y = rnd(-60, -10); d.x = rnd(-h * angle, w);
        }
        ctx.strokeStyle = `rgba(200, 205, 222, ${d.a})`;
        ctx.beginPath(); ctx.moveTo(d.x, d.y); ctx.lineTo(d.x - d.len * angle, d.y - d.len); ctx.stroke();
      }
      for (let i = splashes.length - 1; i >= 0; i--) {
        const s = splashes[i]; s.life += dt;
        if (s.life > 0.35) { splashes.splice(i, 1); continue; }
        const k = s.life / 0.35;
        ctx.strokeStyle = `rgba(200, 205, 222, ${0.25 * (1 - k)})`;
        ctx.beginPath(); ctx.ellipse(s.x, h - 3, 3 + k * 9, 1 + k * 2, 0, Math.PI, TAU); ctx.stroke();
      }
      // Relâmpago bem distante, raro e fraco
      nextFlash -= dt;
      if (nextFlash <= 0) { flash = 1; nextFlash = rnd(18, 40); }
      if (flash > 0) {
        const f = flash > 0.7 ? (1 - flash) / 0.3 : flash / 0.7;
        ctx.fillStyle = `rgba(210, 215, 235, ${0.07 * f * (0.6 + 0.4 * Math.sin(t * 60))})`;
        ctx.fillRect(0, 0, w, h);
        flash -= dt * 1.4;
      }
    }
  };
}

const SCENES = { pervinca, aurora, 'por-do-sol': fogo, oceano, galaxia, grafite };

// ------------------------------------------------------------------ motor
export function startAuthScene() {
  const canvas = document.getElementById('auth-scene');
  const screen = document.getElementById('auth-screen');
  if (!canvas || !screen || !canvas.getContext) return;
  const ctx = canvas.getContext('2d');
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let scene = null, themeId = null, w = 0, h = 0, raf = 0, last = 0, t = 0;

  const build = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    w = window.innerWidth; h = window.innerHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    themeId = document.body.dataset.theme || THEMES[0].id;
    const th = THEMES.find(x => x.id === themeId) || THEMES[0];
    scene = (SCENES[themeId] || pervinca)(w, h, th);
    t = 0;
    // Avança um pouco para não começar "vazio" (brasas, chuva já espalhadas)
    for (let i = 0; i < 90; i++) frame(1 / 30, false);
    frame(0, true);
  };

  const frame = (dt, paint = true) => {
    t += dt;
    const dpr = canvas.width / w;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    scene.draw(ctx, t, dt);
    if (!paint) ctx.clearRect(0, 0, w, h);
  };

  const visible = () => !screen.classList.contains('hidden') && !document.hidden;
  const loop = (now) => {
    raf = 0;
    if (!visible()) return;
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 1 / 60);
    last = now;
    frame(dt);
    raf = requestAnimationFrame(loop);
  };
  const resume = () => {
    if (reduce?.matches) { if (visible()) frame(0); return; }
    if (!raf && visible()) { last = 0; raf = requestAnimationFrame(loop); }
  };

  // Troca de tema: apaga, monta o cenário novo, acende
  new MutationObserver(() => {
    if (document.body.dataset.theme === themeId) return;
    canvas.style.opacity = '0';
    setTimeout(() => { build(); canvas.style.opacity = ''; resume(); }, 350);
  }).observe(document.body, { attributes: true, attributeFilter: ['data-theme'] });
  new MutationObserver(resume).observe(screen, { attributes: true, attributeFilter: ['class'] });
  document.addEventListener('visibilitychange', resume);
  reduce?.addEventListener?.('change', resume);
  let resizeT = 0;
  window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { build(); resume(); }, 150); });

  build();
  resume();
}
