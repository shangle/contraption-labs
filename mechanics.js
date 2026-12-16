// Contraption Labs — Deterministic Simulation Engine & 9 Mechanic Prototypes
// Shared between Browser (<canvas> 800x480) and Headless Node (AI URL solver & leaderboard verifier).
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.ContraptionEngine = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const W = 800, H = 480;

  // Deterministic PRNG (Mulberry32) — never use Math.random() in simulation!
  function makeRng(seed) {
    let a = (seed >>> 0) || 123456789;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const hypot = (dx, dy) => Math.sqrt(dx * dx + dy * dy);

  function clampToZone(x, y, z) {
    return [clamp(Math.round(x), z.x + 4, z.x + z.w - 4), clamp(Math.round(y), z.y + 4, z.y + z.h - 4)];
  }

  function ptInRect(x, y, r, pad = 0) {
    return x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - pad && y <= r.y + r.h + pad;
  }

  function resolveCircleRect(p, radius, r, bounce = 0.3) {
    const cx = clamp(p.x, r.x, r.x + r.w);
    const cy = clamp(p.y, r.y, r.y + r.h);
    let dx = p.x - cx, dy = p.y - cy;
    const d2 = dx * dx + dy * dy;
    if (d2 >= radius * radius) return null;
    if (d2 === 0) {
      const dl = p.x - r.x, dr = (r.x + r.w) - p.x, dt = p.y - r.y, db = (r.y + r.h) - p.y;
      const m = Math.min(dl, dr, dt, db);
      if (m === dt) { p.y = r.y - radius; if (p.vy > 0) p.vy = -p.vy * bounce; return 'top'; }
      if (m === db) { p.y = r.y + r.h + radius; if (p.vy < 0) p.vy = -p.vy * bounce; return 'bottom'; }
      if (m === dl) { p.x = r.x - radius; if (p.vx > 0) p.vx = -p.vx * bounce; return 'left'; }
      p.x = r.x + r.w + radius; if (p.vx < 0) p.vx = -p.vx * bounce; return 'right';
    }
    const d = Math.sqrt(d2);
    const nx = dx / d, ny = dy / d;
    p.x = cx + nx * radius;
    p.y = cy + ny * radius;
    const vn = (p.vx || 0) * nx + (p.vy || 0) * ny;
    if (vn < 0) {
      p.vx -= (1 + bounce) * vn * nx;
      p.vy -= (1 + bounce) * vn * ny;
    }
    return Math.abs(ny) >= Math.abs(nx) ? (ny < 0 ? 'top' : 'bottom') : (nx < 0 ? 'left' : 'right');
  }

  function distToSegment(px, py, x1, y1, x2, y2) {
    const vx = x2 - x1, vy = y2 - y1;
    const l2 = vx * vx + vy * vy;
    const t = l2 === 0 ? 0 : clamp(((px - x1) * vx + (py - y1) * vy) / l2, 0, 1);
    const cx = x1 + t * vx, cy = y1 + t * vy;
    return { d: hypot(px - cx, py - cy), cx, cy, t };
  }

  // =========================================================================
  // URL DSL: Human- & AI-Readable Solution Codec
  // Format: "B:120,320,180,290;A:180,290,230,330" (supports ; or | separator)
  // =========================================================================
  function parseSol(solStr, game) {
    if (!solStr || typeof solStr !== 'string') return [];
    const validTools = new Map((game ? game.tools : []).map(t => [t.code, t]));
    const items = solStr.trim().split(/[;|]+/).filter(Boolean);
    const parts = [];
    for (let i = 0; i < items.length && parts.length < 24; i++) {
      const m = items[i].trim().match(/^([A-Za-z])\s*:\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)(?:\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?))?$/);
      if (!m) continue;
      const code = m[1].toUpperCase();
      const tool = validTools.get(code);
      if (game && !tool) continue;
      const x1 = clamp(Math.round(Number(m[2])), 0, W);
      const y1 = clamp(Math.round(Number(m[3])), 0, H);
      const isLine = tool ? tool.kind === 'line' : m[4] !== undefined;
      if (isLine) {
        const x2 = clamp(Math.round(Number(m[4] !== undefined ? m[4] : x1 + 40)), 0, W);
        const y2 = clamp(Math.round(Number(m[5] !== undefined ? m[5] : y1)), 0, H);
        parts.push({ type: code, x1, y1, x2, y2 });
      } else {
        parts.push({ type: code, x: x1, y: y1 });
      }
    }
    return parts;
  }

  function serializeSol(parts) {
    if (!Array.isArray(parts) || !parts.length) return '';
    return parts.slice(0, 24).map(p =>
      p.x1 !== undefined
        ? `${p.type}:${Math.round(p.x1)},${Math.round(p.y1)},${Math.round(p.x2)},${Math.round(p.y2)}`
        : `${p.type}:${Math.round(p.x)},${Math.round(p.y)}`
    ).join(';');
  }

  // Shared canvas helpers
  function drawBaseArena(ctx, level, isRunning, extraZoneLabel) {
    ctx.fillStyle = '#0b1020';
    ctx.fillRect(0, 0, W, H);
    // Subtle blueprint grid
    ctx.strokeStyle = 'rgba(148,163,184,0.07)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= W; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = 0; y <= H; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }

    // Build zone
    if (level.buildZone) {
      const z = level.buildZone;
      ctx.save();
      ctx.fillStyle = isRunning ? 'rgba(56,189,248,0.03)' : 'rgba(56,189,248,0.08)';
      ctx.strokeStyle = isRunning ? 'rgba(56,189,248,0.22)' : 'rgba(56,189,248,0.55)';
      ctx.setLineDash([6, 5]);
      ctx.lineWidth = 1.5;
      ctx.fillRect(z.x, z.y, z.w, z.h);
      ctx.strokeRect(z.x, z.y, z.w, z.h);
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(125,211,252,0.65)';
      ctx.font = '11px monospace';
      ctx.fillText(extraZoneLabel || 'BUILD ZONE', z.x + 8, z.y + 15);
      ctx.restore();
    }

    // Obstacles & Hazards
    for (const r of (level.obstacles || [])) {
      if (r.hazard) {
        ctx.fillStyle = 'rgba(244,63,94,0.25)';
        ctx.strokeStyle = '#f43f5e';
      } else if (r.destructible) {
        ctx.fillStyle = '#4d4332';
        ctx.strokeStyle = '#a1885c';
      } else {
        ctx.fillStyle = '#1e293b';
        ctx.strokeStyle = '#475569';
      }
      ctx.lineWidth = 1.5;
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.strokeRect(r.x, r.y, r.w, r.h);
    }

    // Goal
    if (level.goal) {
      const g = level.goal;
      const grad = ctx.createRadialGradient(g.x, g.y, 4, g.x, g.y, g.r);
      grad.addColorStop(0, 'rgba(52,211,153,0.45)');
      grad.addColorStop(1, 'rgba(16,185,129,0.06)');
      ctx.fillStyle = grad;
      ctx.beginPath(); ctx.arc(g.x, g.y, g.r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.arc(g.x, g.y, g.r, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#6ee7b7';
      ctx.font = 'bold 11px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(g.label || 'GOAL', g.x, g.y + 4);
      ctx.textAlign = 'left';
    }
  }

  // =========================================================================
  // 1. PULSE — Soft-Body Muscle Creature Builder
  // =========================================================================
  const pulse = {
    id: 'pulse',
    name: '1. PULSE',
    subtitle: 'Soft-Body Muscle Locomotion',
    principle: 'Less is More + Fusing Over Failing: 1 bone & 2 anti-phase muscles fuse automatically into walking, hopping, or inchworm creatures.',
    maxTicks: 540,
    tools: [
      { code: 'B', name: 'Bone Strut', kind: 'line', color: '#e2e8f0', desc: 'Elastic structural bone; endpoints within 22px fuse into shared joints.' },
      { code: 'A', name: 'Phase-A Muscle', kind: 'line', color: '#fb7185', desc: 'Contracts first half-beat, expands second half-beat.' },
      { code: 'C', name: 'Phase-B Muscle', kind: 'line', color: '#38bdf8', desc: 'Opposite phase to A — pair A + C for alternating stride!' }
    ],
    levels: [
      {
        title: 'First Steps',
        hint: 'Attach bones & alternating A/C muscles to the gold Core Heart to walk right into the Goal.',
        buildZone: { x: 40, y: 210, w: 230, h: 215 },
        core: { x: 150, y: 375 },
        goal: { x: 650, y: 385, r: 46 },
        obstacles: [{ x: 0, y: 425, w: 800, h: 55 }]
      },
      {
        title: 'The Staircase',
        hint: 'Build taller arches or vaulting legs to haul the Core Heart up two stone steps.',
        buildZone: { x: 35, y: 190, w: 220, h: 235 },
        core: { x: 145, y: 375 },
        goal: { x: 690, y: 295, r: 44 },
        obstacles: [
          { x: 0, y: 425, w: 800, h: 55 },
          { x: 340, y: 385, w: 460, h: 40 },
          { x: 510, y: 345, w: 290, h: 40 }
        ]
      },
      {
        title: 'Lava Hopper',
        hint: 'Leap or bridge across the sunken hazard trench to reach the sanctuary platform.',
        buildZone: { x: 35, y: 180, w: 225, h: 225 },
        core: { x: 145, y: 355 },
        goal: { x: 675, y: 355, r: 46 },
        obstacles: [
          { x: 0, y: 405, w: 340, h: 75 },
          { x: 340, y: 452, w: 150, h: 28, hazard: true },
          { x: 490, y: 405, w: 310, h: 75 }
        ]
      }
    ],
    initState(level, parts) {
      const nodes = [{ x: level.core.x, y: level.core.y, vx: 0, vy: 0, isCore: true }];
      const links = [];
      const findOrAddNode = (rawX, rawY) => {
        const [x, y] = clampToZone(rawX, rawY, level.buildZone);
        for (let i = 0; i < nodes.length; i++) {
          if (hypot(nodes[i].x - x, nodes[i].y - y) <= 22) return i;
        }
        nodes.push({ x, y, vx: 0, vy: 0, isCore: false });
        return nodes.length - 1;
      };
      for (const p of parts) {
        const i1 = findOrAddNode(p.x1, p.y1);
        const i2 = findOrAddNode(p.x2, p.y2);
        if (i1 === i2) continue;
        const rest = Math.max(18, hypot(nodes[i1].x - nodes[i2].x, nodes[i1].y - nodes[i2].y));
        links.push({ type: p.type, a: i1, b: i2, rest, curTarget: rest });
      }
      // Forgiving rule: if player drew parts near Core without touching within 22px, auto-tether nearest node to Core!
      if (nodes.length > 1 && !links.some(l => l.a === 0 || l.b === 0)) {
        let best = 1, bestD = Infinity;
        for (let i = 1; i < nodes.length; i++) {
          const d = hypot(nodes[i].x - nodes[0].x, nodes[i].y - nodes[0].y);
          if (d < bestD) { bestD = d; best = i; }
        }
        links.push({ type: 'B', a: 0, b: best, rest: Math.max(18, bestD), curTarget: Math.max(18, bestD) });
      }
      const d0 = hypot(nodes[0].x - level.goal.x, nodes[0].y - level.goal.y);
      return { tick: 0, nodes, links, solved: false, dead: false, closestDist: d0, startDist: d0, trail: [] };
    },
    step(st, level) {
      st.tick++;
      const phase = st.tick * 0.16;
      for (const n of st.nodes) {
        n.vy += 0.28;
        n.vx *= 0.988;
        n.vy *= 0.988;
        n.x += n.vx;
        n.y += n.vy;
        n.onGround = false;
      }
      for (let iter = 0; iter < 5; iter++) {
        for (const l of st.links) {
          let mult = 1;
          if (l.type === 'A') mult = 1 + 0.32 * Math.sin(phase);
          else if (l.type === 'C') mult = 1 + 0.32 * Math.sin(phase + Math.PI);
          const target = l.rest * mult;
          l.curTarget = target;
          const na = st.nodes[l.a], nb = st.nodes[l.b];
          const dx = nb.x - na.x, dy = nb.y - na.y;
          const d = Math.sqrt(dx * dx + dy * dy) || 0.001;
          const diff = (d - target) / d * 0.42;
          na.x += dx * diff; na.y += dy * diff;
          nb.x -= dx * diff; nb.y -= dy * diff;
          na.vx += dx * diff * 0.22; na.vy += dy * diff * 0.22;
          nb.vx -= dx * diff * 0.22; nb.vy -= dy * diff * 0.22;
        }
      }
      for (const n of st.nodes) {
        const rad = n.isCore ? 12 : 7;
        n.x = clamp(n.x, rad, W - rad);
        if (n.y < rad) { n.y = rad; n.vy = Math.abs(n.vy) * 0.3; }
        for (const r of level.obstacles) {
          const hit = resolveCircleRect(n, rad, r, 0.15);
          if (hit) {
            if (r.hazard && n.isCore) st.dead = true;
            if (hit === 'top') {
              n.onGround = true;
              // Biological paw grip: downward load grips strongly, upward lift glides cleanly
              n.vx *= (n.vy >= -0.2 ? 0.35 : 0.92);
            }
          }
        }
      }
      const core = st.nodes[0];
      if (st.tick % 4 === 0) st.trail.push([core.x, core.y]);
      const dist = hypot(core.x - level.goal.x, core.y - level.goal.y);
      if (dist < st.closestDist) st.closestDist = dist;
      if (!st.dead && dist <= level.goal.r) st.solved = true;
      st.finalPos = [Math.round(core.x), Math.round(core.y)];
    },
    render(ctx, st, level, parts, isRunning) {
      drawBaseArena(ctx, level, isRunning);
      if (!isRunning) {
        // Preview raw parts + core
        for (const p of parts) {
          const tool = this.tools.find(t => t.code === p.type);
          ctx.strokeStyle = tool ? tool.color : '#fff';
          ctx.lineWidth = p.type === 'B' ? 4 : 5;
          ctx.beginPath(); ctx.moveTo(p.x1, p.y1); ctx.lineTo(p.x2, p.y2); ctx.stroke();
        }
        ctx.fillStyle = '#fbbf24';
        ctx.beginPath(); ctx.arc(level.core.x, level.core.y, 12, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#fef08a'; ctx.lineWidth = 2; ctx.stroke();
        return;
      }
      if (st.trail.length > 1) {
        ctx.strokeStyle = 'rgba(251,191,36,0.28)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        st.trail.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.stroke();
      }
      for (const l of st.links) {
        const na = st.nodes[l.a], nb = st.nodes[l.b];
        ctx.strokeStyle = l.type === 'A' ? '#fb7185' : l.type === 'C' ? '#38bdf8' : '#e2e8f0';
        ctx.lineWidth = l.type === 'B' ? 4 : 6;
        ctx.beginPath(); ctx.moveTo(na.x, na.y); ctx.lineTo(nb.x, nb.y); ctx.stroke();
      }
      for (const n of st.nodes) {
        ctx.fillStyle = n.isCore ? (st.dead ? '#ef4444' : '#fbbf24') : (n.onGround ? '#34d399' : '#94a3b8');
        ctx.beginPath(); ctx.arc(n.x, n.y, n.isCore ? 12 : 6, 0, Math.PI * 2); ctx.fill();
      }
    }
  };

  // =========================================================================
  // 2. ORBIT — Vector-Field Astrodynamics Slingshot
  // =========================================================================
  const orbit = {
    id: 'orbit',
    name: '2. ORBIT',
    subtitle: 'Gravity & Vortex Slingshot',
    principle: 'Mental Models Over Math: Pull, push, and swirl fields turn complex N-body differential equations into intuitive orbital art.',
    maxTicks: 480,
    tools: [
      { code: 'A', name: 'Attractor Star', kind: 'point', color: '#fbbf24', desc: 'Pulls the comet probe inward with inverse-square gravity.' },
      { code: 'R', name: 'Plasma Repulsor', kind: 'point', color: '#f43f5e', desc: 'Pushes the probe away — great for cushions & bank deflections.' },
      { code: 'V', name: 'Swirl Vortex', kind: 'point', color: '#a78bfa', desc: 'Adds counter-clockwise orbital whip around tight corners.' }
    ],
    levels: [
      {
        title: 'Eclipse Curve',
        hint: 'Bend the comet probe around the central monolith into the emerald Warp Gate.',
        buildZone: { x: 130, y: 40, w: 540, h: 400 },
        launch: { x: 80, y: 240, vx: 3.8, vy: 0 },
        goal: { x: 720, y: 240, r: 42 },
        obstacles: [{ x: 370, y: 135, w: 60, h: 210 }]
      },
      {
        title: 'Thread the Needle',
        hint: 'Slingshot up through the high gap and drop down behind the red plasma barrier.',
        buildZone: { x: 110, y: 35, w: 570, h: 410 },
        launch: { x: 75, y: 370, vx: 4.0, vy: -0.4 },
        goal: { x: 710, y: 360, r: 42 },
        obstacles: [
          { x: 330, y: 170, w: 45, h: 310, hazard: true },
          { x: 520, y: 0, w: 45, h: 270 }
        ]
      },
      {
        title: 'S-Bend Nebula',
        hint: 'Weave an S-curve or multi-orbit transfer past alternating hazard cores.',
        buildZone: { x: 110, y: 30, w: 580, h: 420 },
        launch: { x: 70, y: 110, vx: 3.6, vy: 0.3 },
        goal: { x: 725, y: 375, r: 42 },
        obstacles: [
          { x: 260, y: 0, w: 44, h: 280, hazard: true },
          { x: 495, y: 200, w: 44, h: 280, hazard: true }
        ]
      }
    ],
    initState(level, parts) {
      const wells = parts.map(p => {
        const [x, y] = clampToZone(p.x, p.y, level.buildZone);
        return { type: p.type, x, y };
      });
      const probe = { x: level.launch.x, y: level.launch.y, vx: level.launch.vx, vy: level.launch.vy };
      const d0 = hypot(probe.x - level.goal.x, probe.y - level.goal.y);
      return { tick: 0, wells, probe, bounces: 0, dead: false, solved: false, closestDist: d0, startDist: d0, trail: [[probe.x, probe.y]] };
    },
    step(st, level) {
      if (st.dead || st.solved) return;
      st.tick++;
      const p = st.probe;
      for (const w of st.wells) {
        const dx = w.x - p.x, dy = w.y - p.y;
        const r2 = dx * dx + dy * dy + 1100;
        const d = Math.sqrt(r2);
        if (w.type === 'A') {
          const f = 1450 / r2;
          p.vx += (dx / d) * f; p.vy += (dy / d) * f;
        } else if (w.type === 'R') {
          const f = 1350 / r2;
          p.vx -= (dx / d) * f; p.vy -= (dy / d) * f;
        } else if (w.type === 'V') {
          // Counter-clockwise swirl + mild capture pull
          const f = 1250 / r2;
          p.vx += (dy / d) * f + (dx / d) * f * 0.22;
          p.vy += (-dx / d) * f + (dy / d) * f * 0.22;
        }
      }
      const sp = hypot(p.vx, p.vy);
      if (sp > 9.5) { p.vx = (p.vx / sp) * 9.5; p.vy = (p.vy / sp) * 9.5; }
      p.x += p.vx; p.y += p.vy;
      if (st.tick % 2 === 0) st.trail.push([p.x, p.y]);

      // Forgiving arena bounds: gentle bounce off outer frame up to 5 times
      if (p.x < 8 || p.x > W - 8) { p.vx = -p.vx * 0.75; p.x = clamp(p.x, 8, W - 8); st.bounces++; }
      if (p.y < 8 || p.y > H - 8) { p.vy = -p.vy * 0.75; p.y = clamp(p.y, 8, H - 8); st.bounces++; }

      for (const r of level.obstacles) {
        const hit = resolveCircleRect(p, 8, r, 0.72);
        if (hit) {
          if (r.hazard || ++st.bounces > 6) st.dead = true;
        }
      }
      const dist = hypot(p.x - level.goal.x, p.y - level.goal.y);
      if (dist < st.closestDist) st.closestDist = dist;
      if (!st.dead && dist <= level.goal.r) st.solved = true;
      st.finalPos = [Math.round(p.x), Math.round(p.y)];
    },
    render(ctx, st, level, parts, isRunning) {
      drawBaseArena(ctx, level, isRunning, 'FIELD DEPLOYMENT ZONE');
      // Launch indicator
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(level.launch.x, level.launch.y);
      ctx.lineTo(level.launch.x + level.launch.vx * 11, level.launch.y + level.launch.vy * 11);
      ctx.stroke();
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath(); ctx.arc(level.launch.x, level.launch.y, 7, 0, Math.PI * 2); ctx.fill();

      const list = isRunning ? st.wells : parts.map(p => ({ type: p.type, x: p.x, y: p.y }));
      for (const w of list) {
        const col = w.type === 'A' ? '#fbbf24' : w.type === 'R' ? '#f43f5e' : '#a78bfa';
        ctx.strokeStyle = col + '44';
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(w.x, w.y, 38, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.arc(w.x, w.y, 10, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 11px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(w.type, w.x, w.y + 4);
        ctx.textAlign = 'left';
      }
      if (isRunning) {
        if (st.trail.length > 1) {
          ctx.strokeStyle = st.dead ? 'rgba(244,63,94,0.55)' : 'rgba(56,189,248,0.75)';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          st.trail.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
          ctx.stroke();
        }
        ctx.fillStyle = st.dead ? '#ef4444' : '#f8fafc';
        ctx.beginPath(); ctx.arc(st.probe.x, st.probe.y, 8, 0, Math.PI * 2); ctx.fill();
      }
    }
  };

  // =========================================================================
  // 3. SPORE — Cellular Mycelium & Ballistic Spore Ecology
  // =========================================================================
  const spore = {
    id: 'spore',
    name: '3. SPORE',
    subtitle: 'Living Cellular Growth & Pods',
    principle: 'Build the Seed, Watch It Live: Plant a tiny 3-cell genome in soil and watch emergent stalks, acid mold, and bursting spore pods colonize the cavern.',
    maxTicks: 480,
    tools: [
      { code: 'S', name: 'Mycelium Stem', kind: 'point', color: '#4ade80', desc: 'Grows upward & forward into woody arches; feeds adjacent pods.' },
      { code: 'P', name: 'Ballistic Pod', kind: 'point', color: '#f472b6', desc: 'Pressurizes and bursts airborne daughter seeds across wide chasms!' },
      { code: 'X', name: 'Acid Mold', kind: 'point', color: '#facc15', desc: 'Dissolves brown limestone barriers into high-energy growth bursts.' }
    ],
    levels: [
      {
        title: 'Chasm Bloom',
        hint: 'Combine Stems (S) and a Spore Pod (P) on the cliff ledge to fling living seeds across the void.',
        buildZone: { x: 40, y: 220, w: 200, h: 160 },
        goal: { x: 650, y: 330, r: 48 },
        obstacles: [
          { x: 0, y: 380, w: 260, h: 100 },
          { x: 260, y: 450, w: 240, h: 30, hazard: true },
          { x: 500, y: 380, w: 300, h: 100 }
        ]
      },
      {
        title: 'Limestone Crust',
        hint: 'Use Acid Mold (X) + Stems/Pods to eat through the floor-to-ceiling brown limestone wall blocking the shrine.',
        buildZone: { x: 40, y: 240, w: 200, h: 160 },
        goal: { x: 640, y: 320, r: 46 },
        obstacles: [
          { x: 0, y: 400, w: 800, h: 80 },
          { x: 320, y: 0, w: 80, h: 400, destructible: true }
        ]
      },
      {
        title: 'Sky Canopy',
        hint: 'Dissolve the limestone ceiling plug with Acid Mold (X) and burst a Pod (P) onto the high hanging garden.',
        buildZone: { x: 40, y: 250, w: 190, h: 160 },
        goal: { x: 670, y: 170, r: 46 },
        obstacles: [
          { x: 0, y: 210, w: 250, h: 30 },
          { x: 0, y: 410, w: 320, h: 70 },
          { x: 250, y: 210, w: 70, h: 200, destructible: true },
          { x: 320, y: 452, w: 480, h: 28, hazard: true },
          { x: 520, y: 220, w: 280, h: 32 }
        ]
      }
    ],
    initState(level, parts) {
      const CW = 40, CH = 24, CS = 20;
      // 0=empty, 1=wall, 2=hazard, 3=limestone, 4=stem, 5=pod, 6=acid
      const grid = new Uint8Array(CW * CH);
      const energy = new Uint8Array(CW * CH);
      for (const r of level.obstacles) {
        const x0 = clamp(Math.floor(r.x / CS), 0, CW), x1 = clamp(Math.ceil((r.x + r.w) / CS), 0, CW);
        const y0 = clamp(Math.floor(r.y / CS), 0, CH), y1 = clamp(Math.ceil((r.y + r.h) / CS), 0, CH);
        const val = r.hazard ? 2 : r.destructible ? 3 : 1;
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) grid[y * CW + x] = val;
      }
      const seeds = [];
      for (const p of parts) {
        const [cx, cy] = clampToZone(p.x, p.y, level.buildZone);
        const gx = clamp(Math.floor(cx / CS), 1, CW - 2);
        const gy = clamp(Math.floor(cy / CS), 1, CH - 2);
        const idx = gy * CW + gx;
        if (grid[idx] >= 1 && grid[idx] <= 3) continue;
        grid[idx] = p.type === 'S' ? 4 : p.type === 'P' ? 5 : 6;
        energy[idx] = p.type === 'S' ? 7 : p.type === 'P' ? 6 : 12;
        seeds.push([gx, gy]);
      }
      let d0 = hypot(level.buildZone.x + level.buildZone.w / 2 - level.goal.x, level.buildZone.y + level.buildZone.h / 2 - level.goal.y);
      for (const [gx, gy] of seeds) d0 = Math.min(d0, hypot(gx * CS + 10 - level.goal.x, gy * CS + 10 - level.goal.y));
      return { tick: 0, CW, CH, CS, grid, energy, flyers: [], rng: makeRng(level.goal.x * 31 + parts.length), solved: false, closestDist: d0, startDist: d0, finalPos: [0, 0] };
    },
    step(st, level) {
      if (st.solved) return;
      st.tick++;
      const { CW, CH, CS, grid, energy } = st;

      // Update airborne ballistic spores & acid globules
      for (let i = st.flyers.length - 1; i >= 0; i--) {
        const f = st.flyers[i];
        f.vy += 0.14;
        f.x += f.vx; f.y += f.vy;
        const d = hypot(f.x - level.goal.x, f.y - level.goal.y);
        if (d < st.closestDist) { st.closestDist = d; st.finalPos = [Math.round(f.x), Math.round(f.y)]; }
        if (d <= level.goal.r) { st.solved = true; return; }
        if (f.x < 4 || f.x >= W - 4 || f.y >= H - 4) { st.flyers.splice(i, 1); continue; }
        if (f.y < 4) { f.y = 4; f.vy = Math.abs(f.vy) * 0.4; }
        const gx = Math.floor(f.x / CS), gy = Math.floor(f.y / CS);
        const idx = gy * CW + gx;
        const cell = grid[idx];
        if (cell === 2) { st.flyers.splice(i, 1); continue; }
        if (cell === 3 && f.kind === 'acid') {
          grid[idx] = 6; energy[idx] = 12;
          st.flyers.splice(i, 1);
          continue;
        }
        if (cell === 1 || cell === 3 || cell === 4) {
          // Land in previous open cell and sprout!
          const px = clamp(Math.floor((f.x - f.vx) / CS), 1, CW - 2);
          const py = clamp(Math.floor((f.y - f.vy) / CS), 1, CH - 2);
          const pidx = py * CW + px;
          if (grid[pidx] === 0) {
            grid[pidx] = f.kind === 'acid' ? 6 : (f.hasPod ? 5 : 4);
            energy[pidx] = f.kind === 'acid' ? 11 : 9;
          }
          st.flyers.splice(i, 1);
        }
      }

      // Cellular growth step every 6 ticks
      if (st.tick % 6 !== 0) return;
      const changes = [];
      for (let y = 1; y < CH - 1; y++) {
        for (let x = 1; x < CW - 1; x++) {
          const idx = y * CW + x;
          const c = grid[idx];
          if (c < 4) continue;
          const cx = x * CS + 10, cy = y * CS + 10;
          const d = hypot(cx - level.goal.x, cy - level.goal.y);
          if (d < st.closestDist) { st.closestDist = d; st.finalPos = [cx, cy]; }
          if (d <= level.goal.r) { st.solved = true; return; }

          const e = energy[idx];
          if (e === 0) continue;

          if (c === 4) {
            // Stem: energizes adjacent Pods/Acid and grows woody stalks (requires Pod P to launch airborne spores!)
            for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
              const adj = (y + dy) * CW + (x + dx);
              if (grid[adj] === 5) energy[adj] = Math.min(15, energy[adj] + 3);
              if (grid[adj] === 6) energy[adj] = Math.min(14, energy[adj] + 1);
            }
            const dirs = [[1, -1], [0, -1], [1, 0], [-1, -1]];
            const pick = dirs[(x + y + (st.tick / 6 | 0)) % dirs.length];
            const nx = x + pick[0], ny = y + pick[1];
            const nidx = ny * CW + nx;
            if (grid[nidx] === 0 && e > 1) {
              changes.push([nidx, 4, e - 1]);
              energy[idx] = Math.max(0, e - 2);
            }
          } else if (c === 5) {
            // Ballistic Pod: charges up and bursts 3 spores!
            let boost = 1;
            if (grid[idx - 1] === 4 || grid[idx + 1] === 4 || grid[idx + CW] === 4) boost = 2;
            const ne = e + boost;
            if (ne >= 10) {
              const dirBias = grid[idx + 1] === 4 ? -1 : 1;
              const hasAcid = grid[idx - 1] === 6 || grid[idx + 1] === 6 || grid[idx + CW] === 6 || grid[idx - CW] === 6;
              st.flyers.push(
                { x: cx, y: cy - 6, vx: dirBias * 4.4, vy: -4.2, hasPod: false, kind: hasAcid ? 'acid' : 'spore' },
                { x: cx, y: cy - 6, vx: dirBias * 5.6, vy: -3.1, hasPod: true, kind: 'spore' },
                { x: cx, y: cy - 6, vx: dirBias * 3.1, vy: -5.3, hasPod: false, kind: 'spore' }
              );
              changes.push([idx, 4, 4]); // spent pod hardens into living stem
            } else {
              energy[idx] = ne;
            }
          } else if (c === 6) {
            // Acid Mold: crawls toward & dissolves limestone (3), releasing spores & rich energy
            let ate = false;
            for (const [dx, dy] of [[1, 0], [0, -1], [0, 1], [-1, 0], [1, -1]]) {
              const nx = x + dx, ny = y + dy, nidx = ny * CW + nx;
              if (grid[nidx] === 3) {
                changes.push([nidx, 6, 12]);
                // Exothermic burst launches an acid-tipped spore rightward!
                st.flyers.push({ x: cx + 8, y: cy - 4, vx: 4.5, vy: -2.8, hasPod: true, kind: 'spore' });
                ate = true;
              }
            }
            if (!ate && e > 1) {
              const nidx = y * CW + (x + 1);
              if (grid[nidx] === 0 && (grid[nidx + CW] !== 0 || grid[idx + CW] !== 0)) {
                changes.push([nidx, 6, e - 1]);
              }
              energy[idx] = e - 1;
            }
          }
        }
      }
      for (const [i, val, en] of changes) { grid[i] = val; energy[i] = en; }
    },
    render(ctx, st, level, parts, isRunning) {
      drawBaseArena(ctx, level, isRunning, 'FERTILE SOIL ZONE');
      if (!isRunning) {
        for (const p of parts) {
          const tool = this.tools.find(t => t.code === p.type);
          ctx.fillStyle = tool ? tool.color : '#fff';
          ctx.beginPath(); ctx.arc(p.x, p.y, 9, 0, Math.PI * 2); ctx.fill();
        }
        return;
      }
      const { CW, CH, CS, grid } = st;
      // Redraw dynamic limestone & cells cleanly over arena
      for (let y = 0; y < CH; y++) {
        for (let x = 0; x < CW; x++) {
          const c = grid[y * CW + x];
          if (c === 0 || c === 1 || c === 2) continue;
          // Erase dissolved limestone by drawing background first when cell changed
          if (c === 3) {
            ctx.fillStyle = '#5c4d35'; ctx.fillRect(x * CS + 1, y * CS + 1, CS - 2, CS - 2);
          } else if (c === 4) {
            ctx.fillStyle = '#4ade80'; ctx.fillRect(x * CS + 3, y * CS + 3, CS - 6, CS - 6);
          } else if (c === 5) {
            ctx.fillStyle = '#f472b6';
            ctx.beginPath(); ctx.arc(x * CS + 10, y * CS + 10, 8, 0, Math.PI * 2); ctx.fill();
          } else if (c === 6) {
            ctx.fillStyle = '#facc15'; ctx.fillRect(x * CS + 2, y * CS + 2, CS - 4, CS - 4);
          }
        }
      }
      // Clear dissolved limestone rects visually
      for (const r of level.obstacles) {
        if (!r.destructible) continue;
        const x0 = Math.floor(r.x / CS), x1 = Math.ceil((r.x + r.w) / CS);
        const y0 = Math.floor(r.y / CS), y1 = Math.ceil((r.y + r.h) / CS);
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
          if (grid[y * CW + x] === 0) {
            ctx.fillStyle = '#0b1020'; ctx.fillRect(x * CS, y * CS, CS, CS);
          }
        }
      }
      for (const f of st.flyers) {
        ctx.fillStyle = f.kind === 'acid' ? '#fde047' : '#f9a8d4';
        ctx.beginPath(); ctx.arc(f.x, f.y, 4.5, 0, Math.PI * 2); ctx.fill();
      }
    }
  };

  // =========================================================================
  // 4. SWARM — Autonomous Shepherd Drones & Flocking Boids
  // =========================================================================
  const swarm = {
    id: 'swarm',
    name: '4. SWARM',
    subtitle: 'Shepherd Drones & Flocking AI',
    principle: 'Manipulate the Agents, Not Static Walls: Launch autonomous Scout, Pulse, and Shield drones from the Hive to herd 18 flocking boids safely home.',
    maxTicks: 500,
    tools: [
      { code: 'S', name: 'Scout Drone', kind: 'line', color: '#38bdf8', desc: 'Drag to aim launch velocity; bounces off walls & leaves an attractive trail.' },
      { code: 'B', name: 'Boost Drone', kind: 'line', color: '#fb923c', desc: 'Periodically pulses a kinetic shockwave pushing nearby boids forward/up.' },
      { code: 'G', name: 'Guard Drone', kind: 'line', color: '#34d399', desc: 'Flies out and anchors near hazards/walls as a protective repelling shield.' }
    ],
    levels: [
      {
        title: 'Siren Reef',
        hint: 'Without guidance, the flock drifts straight into the red laser reef. Bank a Scout (S) or plant a Guard (G)!',
        buildZone: { x: 35, y: 150, w: 185, h: 180 },
        hive: { x: 110, y: 240 },
        goal: { x: 690, y: 240, r: 52, label: '6 BOIDS' },
        obstacles: [
          { x: 0, y: 0, w: 800, h: 24 },
          { x: 0, y: 456, w: 800, h: 24 },
          { x: 360, y: 155, w: 50, h: 170, hazard: true }
        ]
      },
      {
        title: 'Ricochet Canyon',
        hint: 'Bank a Scout drone off the angled canyon corridors to pied-piper the swarm through the upper pass.',
        buildZone: { x: 35, y: 250, w: 185, h: 180 },
        hive: { x: 110, y: 345 },
        goal: { x: 695, y: 120, r: 50, label: '6 BOIDS' },
        obstacles: [
          { x: 0, y: 0, w: 800, h: 22 },
          { x: 0, y: 458, w: 800, h: 22 },
          { x: 310, y: 170, w: 45, h: 290 },
          { x: 520, y: 22, w: 45, h: 250, hazard: true }
        ]
      },
      {
        title: 'Twin Furnaces',
        hint: 'Use Guards to shield the furnaces and Scouts/Boosters to thread 6 boids into the sanctuary.',
        buildZone: { x: 35, y: 160, w: 180, h: 160 },
        hive: { x: 105, y: 240 },
        goal: { x: 705, y: 240, r: 50, label: '6 BOIDS' },
        obstacles: [
          { x: 0, y: 0, w: 800, h: 22 },
          { x: 0, y: 458, w: 800, h: 22 },
          { x: 300, y: 22, w: 50, h: 235, hazard: true },
          { x: 490, y: 223, w: 50, h: 235, hazard: true }
        ]
      }
    ],
    initState(level, parts) {
      const drones = parts.map(p => {
        const [x, y] = clampToZone(p.x1, p.y1, level.buildZone);
        let dx = p.x2 - p.x1, dy = p.y2 - p.y1;
        if (hypot(dx, dy) < 6) { dx = 45; dy = 0; }
        const sp = p.type === 'S' ? 4.4 : p.type === 'B' ? 2.6 : 5.0;
        const len = hypot(dx, dy);
        return { type: p.type, x, y, vx: (dx / len) * sp, vy: (dy / len) * sp, anchored: false, pulseRing: 0 };
      });
      const d0 = hypot(level.hive.x - level.goal.x, level.hive.y - level.goal.y);
      return { tick: 0, drones, scents: [], boids: [], saved: 0, rng: makeRng(9001 + level.goal.y), solved: false, closestDist: d0, startDist: d0, finalPos: [level.hive.x, level.hive.y] };
    },
    step(st, level) {
      if (st.solved) return;
      st.tick++;
      // Spawn 18 boids over first 54 ticks
      if (st.tick <= 54 && st.tick % 3 === 1) {
        const a = (st.rng() - 0.5) * 0.7;
        st.boids.push({ x: level.hive.x, y: level.hive.y + (st.rng() - 0.5) * 24, vx: Math.cos(a) * 2.2, vy: Math.sin(a) * 2.2, alive: true, done: false });
      }
      // Step drones
      for (const d of st.drones) {
        if (d.pulseRing > 0) d.pulseRing += 4;
        if (d.pulseRing > 85) d.pulseRing = 0;
        if (!d.anchored) {
          d.x += d.vx; d.y += d.vy;
          if (d.x < 14 || d.x > W - 14) { d.vx = -d.vx; d.x = clamp(d.x, 14, W - 14); }
          if (d.y < 30 || d.y > H - 30) { d.vy = -d.vy; d.y = clamp(d.y, 30, H - 30); }
          for (const r of level.obstacles) {
            if (d.type === 'G' && ptInRect(d.x, d.y, r, 34)) {
              d.anchored = true; d.vx = 0; d.vy = 0;
            } else if (!r.hazard) {
              resolveCircleRect(d, 9, r, 0.95);
            }
          }
          if (d.type === 'G' && st.tick > 75) { d.anchored = true; }
        }
        if (d.type === 'S' && st.tick % 4 === 0) {
          st.scents.push({ x: d.x, y: d.y, vx: d.vx, vy: d.vy, age: 0 });
          if (st.scents.length > 140) st.scents.shift();
        }
        if (d.type === 'B' && st.tick % 38 === 10) {
          d.pulseRing = 8;
          for (const b of st.boids) {
            if (!b.alive || b.done) continue;
            const dist = hypot(b.x - d.x, b.y - d.y);
            if (dist < 120) {
              b.vx += (d.vx || 2.5) * 0.9;
              b.vy += (d.vy || -1.5) * 0.9;
            }
          }
        }
      }
      for (const s of st.scents) s.age++;

      // Step boids
      for (const b of st.boids) {
        if (!b.alive || b.done) continue;
        // Mild natural drift eastward + flocking
        let ax = 0.035, ay = 0;
        let cx = 0, cy = 0, cnt = 0;
        for (const o of st.boids) {
          if (o === b || !o.alive || o.done) continue;
          const dx = o.x - b.x, dy = o.y - b.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < 3200 && d2 > 0) {
            cx += o.x; cy += o.y; cnt++;
            if (d2 < 320) { ax -= dx * 0.018; ay -= dy * 0.018; }
            ax += o.vx * 0.012; ay += o.vy * 0.012;
          }
        }
        if (cnt > 0) { ax += ((cx / cnt) - b.x) * 0.004; ay += ((cy / cnt) - b.y) * 0.004; }

        // Follow freshest nearby Scout pheromone breadcrumb + drone itself
        let bestScore = 0, tx = 0, ty = 0, tvx = 0, tvy = 0;
        for (const s of st.scents) {
          const d = hypot(s.x - b.x, s.y - b.y);
          if (d < 175) {
            const sc = (175 - d) + s.age * 0.35;
            if (sc > bestScore) { bestScore = sc; tx = s.x; ty = s.y; tvx = s.vx; tvy = s.vy; }
          }
        }
        for (const d of st.drones) {
          if (d.type === 'S') {
            const dist = hypot(d.x - b.x, d.y - b.y);
            if (dist < 210) { ax += ((d.x - b.x) / (dist + 1)) * 0.28; ay += ((d.y - b.y) / (dist + 1)) * 0.28; }
          } else if (d.type === 'G') {
            const dx = b.x - d.x, dy = b.y - d.y;
            const dist = hypot(dx, dy);
            if (dist < 95 && dist > 0) {
              const push = (95 - dist) / 95 * 0.85;
              ax += (dx / dist) * push; ay += (dy / dist) * push;
            }
          }
        }
        if (bestScore > 0) {
          const d = hypot(tx - b.x, ty - b.y) + 1;
          ax += ((tx - b.x) / d) * 0.26 + tvx * 0.045;
          ay += ((ty - b.y) / d) * 0.26 + tvy * 0.045;
        }

        b.vx += ax; b.vy += ay;
        const sp = hypot(b.vx, b.vy);
        if (sp > 3.6) { b.vx = (b.vx / sp) * 3.6; b.vy = (b.vy / sp) * 3.6; }
        else if (sp < 1.5 && sp > 0) { b.vx = (b.vx / sp) * 1.5; b.vy = (b.vy / sp) * 1.5; }
        b.x += b.vx; b.y += b.vy;

        if (b.x < 8 || b.x > W - 8) { b.vx = -b.vx; b.x = clamp(b.x, 8, W - 8); }
        if (b.y < 28 || b.y > H - 28) { b.vy = -b.vy; b.y = clamp(b.y, 28, H - 28); }
        for (const r of level.obstacles) {
          if (r.hazard) {
            if (ptInRect(b.x, b.y, r, 4)) b.alive = false;
          } else {
            resolveCircleRect(b, 5, r, 0.8);
          }
        }
        if (!b.alive) continue;
        const gd = hypot(b.x - level.goal.x, b.y - level.goal.y);
        if (gd < st.closestDist) { st.closestDist = gd; st.finalPos = [Math.round(b.x), Math.round(b.y)]; }
        if (gd <= level.goal.r) {
          b.done = true;
          st.saved++;
          if (st.saved >= 6) { st.solved = true; st.closestDist = 0; return; }
        }
      }
      // Encode remaining boids needed into closestDist when >=1 boid reached goal so AI solver hill-climbs cleanly
      if (st.saved > 0 && !st.solved) {
        st.closestDist = Math.min(st.closestDist, (6 - st.saved) * 6);
      }
    },
    render(ctx, st, level, parts, isRunning) {
      drawBaseArena(ctx, level, isRunning, 'HIVE LAUNCH ZONE');
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath(); ctx.arc(level.hive.x, level.hive.y, 10, 0, Math.PI * 2); ctx.fill();

      if (!isRunning) {
        for (const p of parts) {
          const tool = this.tools.find(t => t.code === p.type);
          ctx.strokeStyle = tool ? tool.color : '#fff';
          ctx.lineWidth = 3;
          ctx.beginPath(); ctx.moveTo(p.x1, p.y1); ctx.lineTo(p.x2, p.y2); ctx.stroke();
          ctx.fillStyle = ctx.strokeStyle;
          ctx.beginPath(); ctx.arc(p.x1, p.y1, 7, 0, Math.PI * 2); ctx.fill();
        }
        return;
      }
      for (const s of st.scents) {
        ctx.fillStyle = 'rgba(56,189,248,0.28)';
        ctx.beginPath(); ctx.arc(s.x, s.y, 3, 0, Math.PI * 2); ctx.fill();
      }
      for (const d of st.drones) {
        const col = d.type === 'S' ? '#38bdf8' : d.type === 'B' ? '#fb923c' : '#34d399';
        if (d.type === 'G') {
          ctx.strokeStyle = 'rgba(52,211,153,0.3)';
          ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(d.x, d.y, 88, 0, Math.PI * 2); ctx.stroke();
        }
        if (d.pulseRing > 0) {
          ctx.strokeStyle = 'rgba(251,146,60,0.5)';
          ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(d.x, d.y, d.pulseRing, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.arc(d.x, d.y, 8, 0, Math.PI * 2); ctx.fill();
      }
      for (const b of st.boids) {
        if (!b.alive) continue;
        ctx.fillStyle = b.done ? '#34d399' : '#fde047';
        ctx.beginPath(); ctx.arc(b.x, b.y, 4.5, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = '#6ee7b7';
      ctx.font = 'bold 12px monospace';
      ctx.fillText(`SAVED: ${st.saved}/6`, level.goal.x - 32, level.goal.y + 22);
    }
  };

  // =========================================================================
  // 5. WAVE — 2D Acoustic Wave Interference & Phased-Array Beamforming
  // =========================================================================
  const wave = {
    id: 'wave',
    name: '5. WAVE',
    subtitle: '2D Wave Interference & Lenses',
    principle: 'Emergent Physics Without Equations: Place 2 wave dots slightly apart and real phased-array beamforming & lens focusing emerge automatically.',
    maxTicks: 340,
    tools: [
      { code: 'E', name: 'Wave Emitter', kind: 'point', color: '#22d3ee', desc: 'Radiates coherent sine ripples; pair emitters to steer constructive beams!' },
      { code: 'L', name: 'Acoustic Lens', kind: 'point', color: '#c084fc', desc: 'Slows wave speed in a disc, refracting and focusing energy to a hotspot.' },
      { code: 'M', name: 'Mirror Baffle', kind: 'line', color: '#f8fafc', desc: 'Reflects wave fronts around sound-absorbing dark walls.' }
    ],
    levels: [
      {
        title: 'Focal Point',
        hint: 'Place Emitters (E) in the left source strip, then focus or bounce waves past the pillar with a Lens (L) or Mirror (M)!',
        buildZone: { x: 40, y: 50, w: 510, h: 380 },
        emitterMaxX: 230,
        goal: { x: 675, y: 240, r: 34, label: 'RESONATE' },
        threshold: 24,
        obstacles: [{ x: 350, y: 155, w: 36, h: 170 }]
      },
      {
        title: 'Periscope Echo',
        hint: 'Emitters launch on the left; angle Mirror Baffles (M) or Lenses (L) to bounce waves around the dark acoustic wall!',
        buildZone: { x: 40, y: 40, w: 560, h: 400 },
        emitterMaxX: 235,
        goal: { x: 675, y: 345, r: 34, label: 'RESONATE' },
        threshold: 15,
        obstacles: [
          { x: 295, y: 135, w: 38, h: 345 }
        ]
      },
      {
        title: 'Quiet Sanctuary',
        hint: 'Steer constructive wave energy into the top green Crystal WITHOUT overloading the bottom red Fragile Decoy!',
        buildZone: { x: 40, y: 40, w: 520, h: 400 },
        emitterMaxX: 240,
        goal: { x: 675, y: 140, r: 34, label: 'RESONATE' },
        threshold: 22,
        obstacles: [{ x: 635, y: 315, w: 72, h: 72, hazard: true }]
      }
    ],
    initState(level, parts) {
      const GW = 100, GH = 60, GS = 8;
      const u = new Float32Array(GW * GH);
      const uPrev = new Float32Array(GW * GH);
      const c2 = new Float32Array(GW * GH).fill(0.34);
      const damp = new Float32Array(GW * GH).fill(0.994);
      const wall = new Uint8Array(GW * GH);

      // Sponge border so edges don't artificially flood the room
      for (let y = 0; y < GH; y++) {
        for (let x = 0; x < GW; x++) {
          const edge = Math.min(x, y, GW - 1 - x, GH - 1 - y);
          if (edge < 5) damp[y * GW + x] = 0.86 + edge * 0.025;
        }
      }
      for (const r of level.obstacles) {
        if (r.hazard) continue; // fragile crystal monitors energy instead of absorbing
        const x0 = clamp(Math.floor(r.x / GS), 0, GW), x1 = clamp(Math.ceil((r.x + r.w) / GS), 0, GW);
        const y0 = clamp(Math.floor(r.y / GS), 0, GH), y1 = clamp(Math.ceil((r.y + r.h) / GS), 0, GH);
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) damp[y * GW + x] = 0.55;
      }

      const emitters = [], lenses = [], mirrors = [];
      for (const p of parts) {
        if (p.type === 'E') {
          if (emitters.length >= 4) continue;
          const eZone = { x: level.buildZone.x, y: level.buildZone.y, w: (level.emitterMaxX || 240) - level.buildZone.x, h: level.buildZone.h };
          const [cx, cy] = clampToZone(p.x, p.y, eZone);
          emitters.push({ gx: clamp(Math.round(cx / GS), 3, GW - 4), gy: clamp(Math.round(cy / GS), 3, GH - 4), x: cx, y: cy });
        } else if (p.type === 'L') {
          const [cx, cy] = clampToZone(p.x, p.y, level.buildZone);
          lenses.push({ x: cx, y: cy });
          const gx0 = Math.round(cx / GS), gy0 = Math.round(cy / GS);
          for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) {
            if (dx * dx + dy * dy <= 36) {
              const x = gx0 + dx, y = gy0 + dy;
              if (x > 1 && x < GW - 2 && y > 1 && y < GH - 2) c2[y * GW + x] = 0.13;
            }
          }
        } else if (p.type === 'M') {
          const [x1, y1] = clampToZone(p.x1, p.y1, level.buildZone);
          const [x2, y2] = clampToZone(p.x2, p.y2, level.buildZone);
          mirrors.push({ x1, y1, x2, y2 });
          const steps = Math.max(2, Math.ceil(hypot(x2 - x1, y2 - y1) / 4));
          for (let s = 0; s <= steps; s++) {
            const gx = clamp(Math.round((x1 + (x2 - x1) * (s / steps)) / GS), 1, GW - 2);
            const gy = clamp(Math.round((y1 + (y2 - y1) * (s / steps)) / GS), 1, GH - 2);
            wall[gy * GW + gx] = 1;
            if (gx + 1 < GW - 1) wall[gy * GW + gx + 1] = 1;
          }
        }
      }
      return { tick: 0, GW, GH, GS, u, uPrev, c2, damp, wall, emitters, lenses, mirrors, charge: 0, hazardCharge: 0, dead: false, solved: false, closestDist: 100, startDist: 100, finalPos: [level.goal.x, level.goal.y] };
    },
    step(st, level) {
      if (st.solved || st.dead) return;
      st.tick++;
      const { GW, GH, GS, u, uPrev, c2, damp, wall } = st;
      const uNext = new Float32Array(GW * GH);

      // Normalize total source power by sqrt(N) so phased coherence beats raw spam!
      const amp = st.emitters.length ? (2.1 / Math.sqrt(st.emitters.length)) * Math.sin(st.tick * 0.38) : 0;
      for (const e of st.emitters) u[e.gy * GW + e.gx] += amp;

      for (let y = 1; y < GH - 1; y++) {
        const row = y * GW;
        for (let x = 1; x < GW - 1; x++) {
          const i = row + x;
          if (wall[i]) { uNext[i] = 0; continue; }
          const lap = u[i - 1] + u[i + 1] + u[i - GW] + u[i + GW] - 4 * u[i];
          uNext[i] = (2 * u[i] - uPrev[i] + c2[i] * lap) * damp[i];
        }
      }
      st.uPrev.set(u);
      st.u.set(uNext);

      // Measure resonance in Goal Crystal
      const gx = Math.round(level.goal.x / GS), gy = Math.round(level.goal.y / GS);
      let eSum = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const v = uNext[(gy + dy) * GW + (gx + dx)] || 0;
        eSum += v * v;
      }
      st.charge = Math.max(0, st.charge * 0.992 + eSum * 0.42);

      // Check fragile decoy hazard if present
      for (const r of level.obstacles) {
        if (!r.hazard) continue;
        const hx = Math.round((r.x + r.w / 2) / GS), hy = Math.round((r.y + r.h / 2) / GS);
        let hSum = 0;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const v = uNext[(hy + dy) * GW + (hx + dx)] || 0;
          hSum += v * v;
        }
        st.hazardCharge = st.hazardCharge * 0.992 + hSum * 0.42;
        if (st.hazardCharge > level.threshold * 0.72) st.dead = true;
      }

      const pct = clamp(st.charge / level.threshold, 0, 1);
      st.closestDist = Math.round((1 - pct) * 100);
      if (!st.dead && st.charge >= level.threshold) { st.solved = true; st.closestDist = 0; }
    },
    render(ctx, st, level, parts, isRunning) {
      drawBaseArena(ctx, level, isRunning, 'OPTICAL / ACOUSTIC BENCH');
      if (level.emitterMaxX) {
        ctx.save();
        ctx.strokeStyle = 'rgba(34,211,238,0.35)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(level.emitterMaxX, level.buildZone.y); ctx.lineTo(level.emitterMaxX, level.buildZone.y + level.buildZone.h); ctx.stroke();
        ctx.fillStyle = 'rgba(34,211,238,0.6)'; ctx.font = '10px monospace';
        ctx.fillText('EMITTER STRIP (E)', level.buildZone.x + 8, level.buildZone.y + 30);
        ctx.restore();
      }
      if (isRunning) {
        const { GW, GH, GS, u } = st;
        for (let y = 1; y < GH - 1; y++) {
          for (let x = 1; x < GW - 1; x++) {
            const v = u[y * GW + x];
            if (Math.abs(v) < 0.04) continue;
            const a = clamp(Math.abs(v) * 0.45, 0, 0.85);
            ctx.fillStyle = v > 0 ? `rgba(34,211,238,${a})` : `rgba(232,121,249,${a})`;
            ctx.fillRect(x * GS, y * GS, GS, GS);
          }
        }
      }
      const list = isRunning
        ? [...st.emitters.map(e => ({ type: 'E', x: e.x, y: e.y })), ...st.lenses.map(l => ({ type: 'L', x: l.x, y: l.y })), ...st.mirrors.map(m => ({ type: 'M', ...m }))]
        : parts;
      for (const p of list) {
        if (p.type === 'E') {
          ctx.fillStyle = '#22d3ee';
          ctx.beginPath(); ctx.arc(p.x, p.y, 7, 0, Math.PI * 2); ctx.fill();
        } else if (p.type === 'L') {
          ctx.fillStyle = 'rgba(192,132,252,0.22)';
          ctx.strokeStyle = '#c084fc'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(p.x, p.y, 46, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        } else if (p.type === 'M') {
          ctx.strokeStyle = '#f8fafc'; ctx.lineWidth = 5;
          ctx.beginPath(); ctx.moveTo(p.x1, p.y1); ctx.lineTo(p.x2, p.y2); ctx.stroke();
        }
      }
      if (isRunning) {
        const pct = Math.min(100, Math.round((st.charge / level.threshold) * 100));
        ctx.fillStyle = '#6ee7b7';
        ctx.font = 'bold 12px monospace';
        ctx.fillText(`${pct}%`, level.goal.x - 14, level.goal.y + 20);
      }
    }
  };

  // =========================================================================
  // 6. CYBER — Braitenberg Wire-Delay Neural Pod Pilot
  // =========================================================================
  const cyber = {
    id: 'cyber',
    name: '6. CYBER',
    subtitle: 'Braitenberg Neural-Wire Pilot',
    principle: 'Wire Length IS Timing: Connect sensors & pacemaker pulses to thrusters with excitatory/inhibitory wires — loops become autonomous brains!',
    maxTicks: 540,
    tools: [
      { code: 'W', name: 'Signal Wire', kind: 'line', color: '#4ade80', desc: 'Carries sparks from left pin/neuron to right pin/neuron; length sets delay!' },
      { code: 'I', name: 'Inhibitor Wire', kind: 'line', color: '#f43f5e', desc: 'Arriving red spark mutes the target node/thruster for 24 ticks.' },
      { code: 'N', name: 'Relay Neuron', kind: 'point', color: '#facc15', desc: 'Repeats incoming sparks to all outgoing wires — build oscillator loops!' }
    ],
    pins: {
      inputs: [
        { id: 'beat', label: 'BEAT', x: 66, y: 110 },
        { id: 'wall', label: 'WALL>', x: 66, y: 205 },
        { id: 'floor', label: 'FLOORv', x: 66, y: 300 },
        { id: 'high', label: 'GOAL^', x: 66, y: 395 }
      ],
      outputs: [
        { id: 'up', label: 'THRUST^', x: 244, y: 145 },
        { id: 'right', label: 'THRUST>', x: 244, y: 265 },
        { id: 'left', label: '<BRAKE', x: 244, y: 385 }
      ]
    },
    levels: [
      {
        title: 'Hover Hop',
        hint: 'Wire BEAT or FLOORv on the left Brain Board to THRUST^ and THRUST> so the pod hops across the pit!',
        buildZone: { x: 24, y: 55, w: 262, h: 385 },
        pod: { x: 355, y: 365 },
        goal: { x: 725, y: 355, r: 40 },
        obstacles: [
          { x: 300, y: 0, w: 12, h: 480 },
          { x: 312, y: 405, w: 135, h: 75 },
          { x: 447, y: 452, w: 165, h: 28, hazard: true },
          { x: 612, y: 405, w: 188, h: 75 }
        ]
      },
      {
        title: 'Cliff Reflex',
        hint: 'Use WALL> sensor to trigger THRUST^ (and optionally inhibit THRUST>) so the pod climbs over the monolith!',
        buildZone: { x: 24, y: 55, w: 262, h: 385 },
        pod: { x: 355, y: 375 },
        goal: { x: 725, y: 375, r: 40 },
        obstacles: [
          { x: 300, y: 0, w: 12, h: 480 },
          { x: 312, y: 415, w: 488, h: 65 },
          { x: 520, y: 220, w: 46, h: 195 }
        ]
      },
      {
        title: 'Ceiling Hangar',
        hint: 'Navigate under the low ceiling overhang, then climb up onto the high docking shelf using sensors & wire delays.',
        buildZone: { x: 24, y: 55, w: 262, h: 385 },
        pod: { x: 355, y: 375 },
        goal: { x: 725, y: 135, r: 40 },
        obstacles: [
          { x: 300, y: 0, w: 12, h: 480 },
          { x: 312, y: 415, w: 488, h: 65 },
          { x: 455, y: 0, w: 45, h: 270 },
          { x: 645, y: 185, w: 155, h: 26 }
        ]
      }
    ],
    initState(level, parts) {
      const nodes = [
        ...this.pins.inputs.map(p => ({ ...p, kind: 'in', mute: 0, cool: 0 })),
        ...this.pins.outputs.map(p => ({ ...p, kind: 'out', mute: 0, cool: 0, active: 0 }))
      ];
      for (const p of parts) {
        if (p.type === 'N') {
          const [x, y] = clampToZone(p.x, p.y, level.buildZone);
          nodes.push({ id: 'n' + nodes.length, kind: 'neuron', x, y, mute: 0, cool: 0 });
        }
      }
      const nearestNode = (x, y) => {
        let best = -1, bestD = 48; // generous snap radius
        for (let i = 0; i < nodes.length; i++) {
          const d = hypot(nodes[i].x - x, nodes[i].y - y);
          if (d < bestD) { bestD = d; best = i; }
        }
        return best;
      };
      const wires = [];
      for (const p of parts) {
        if (p.type !== 'W' && p.type !== 'I') continue;
        let a = nearestNode(p.x1, p.y1), b = nearestNode(p.x2, p.y2);
        if (a < 0 || b < 0 || a === b) continue;
        // Auto-orient if drawn backwards from output -> input! ("Fusing over failing")
        if (nodes[a].kind === 'out' || nodes[b].kind === 'in') { const t = a; a = b; b = t; }
        const delay = Math.max(4, Math.round(hypot(nodes[b].x - nodes[a].x, nodes[b].y - nodes[a].y) / 6));
        wires.push({ type: p.type, from: a, to: b, delay, sparks: [] });
      }
      const pod = { x: level.pod.x, y: level.pod.y, vx: 0, vy: 0 };
      const d0 = hypot(pod.x - level.goal.x, pod.y - level.goal.y);
      return { tick: 0, nodes, wires, pod, dead: false, solved: false, closestDist: d0, startDist: d0, trail: [] };
    },
    step(st, level) {
      if (st.solved || st.dead) return;
      st.tick++;
      const { nodes, wires, pod } = st;
      for (const n of nodes) {
        if (n.mute > 0) n.mute--;
        if (n.cool > 0) n.cool--;
        if (n.active > 0) n.active--;
      }

      // Evaluate sensors
      const fireNode = (idx) => {
        const n = nodes[idx];
        if (n.mute > 0 || n.cool > 0) return;
        n.cool = 8;
        for (const w of wires) if (w.from === idx) w.sparks.push(0);
      };

      if (st.tick % 24 === 2) fireNode(0); // BEAT
      // WALL> ahead raycast (105px ahead)
      const wallAhead = level.obstacles.some(r => r.x > 305 && !r.hazard && pod.x + 105 >= r.x && pod.x <= r.x + r.w && pod.y + 12 >= r.y && pod.y - 12 <= r.y + r.h);
      if (wallAhead && st.tick % 8 === 0) fireNode(1);
      // FLOORv below (within 52px of floor/hazard below)
      const floorBelow = level.obstacles.some(r => pod.x >= r.x - 6 && pod.x <= r.x + r.w + 6 && r.y >= pod.y && r.y - pod.y <= 56);
      if ((floorBelow || pod.vy > 2.4) && st.tick % 8 === 0) fireNode(2);
      // GOAL^ above pod
      if (level.goal.y < pod.y - 25 && st.tick % 10 === 0) fireNode(3);

      // Advance sparks along wires
      for (const w of wires) {
        for (let i = w.sparks.length - 1; i >= 0; i--) {
          w.sparks[i]++;
          if (w.sparks[i] >= w.delay) {
            w.sparks.splice(i, 1);
            const target = nodes[w.to];
            if (w.type === 'I') {
              target.mute = 24;
              target.active = 0;
            } else if (target.mute === 0) {
              if (target.kind === 'out') target.active = 12;
              else if (target.kind === 'neuron') fireNode(w.to);
            }
          }
        }
      }

      // Pod physics
      const outUp = nodes.find(n => n.id === 'up');
      const outRight = nodes.find(n => n.id === 'right');
      const outLeft = nodes.find(n => n.id === 'left');
      pod.vy += 0.22;
      if (outUp.active > 0 && outUp.mute === 0) pod.vy -= 0.56;
      if (outRight.active > 0 && outRight.mute === 0) pod.vx += 0.34;
      if (outLeft.active > 0 && outLeft.mute === 0) pod.vx -= 0.34;
      pod.vx *= 0.965; pod.vy *= 0.975;
      pod.x += pod.vx; pod.y += pod.vy;

      pod.x = clamp(pod.x, 326, W - 16);
      if (pod.y < 16) { pod.y = 16; pod.vy = Math.abs(pod.vy) * 0.3; }
      if (pod.y > H - 14) { pod.y = H - 14; pod.vy = 0; }
      for (const r of level.obstacles) {
        const hit = resolveCircleRect(pod, 13, r, 0.25);
        if (hit) {
          if (r.hazard) st.dead = true;
          if (hit === 'top') pod.vx *= 0.82;
        }
      }
      if (st.tick % 3 === 0) st.trail.push([pod.x, pod.y]);
      const dist = hypot(pod.x - level.goal.x, pod.y - level.goal.y);
      if (dist < st.closestDist) st.closestDist = dist;
      if (!st.dead && dist <= level.goal.r) st.solved = true;
      st.finalPos = [Math.round(pod.x), Math.round(pod.y)];
    },
    render(ctx, st, level, parts, isRunning) {
      drawBaseArena(ctx, level, isRunning, 'BRAIN CIRCUIT BOARD');
      // Draw wires & pins
      const nodes = isRunning ? st.nodes : [
        ...this.pins.inputs.map(p => ({ ...p, kind: 'in' })),
        ...this.pins.outputs.map(p => ({ ...p, kind: 'out' })),
        ...parts.filter(p => p.type === 'N').map(p => ({ kind: 'neuron', x: p.x, y: p.y }))
      ];
      if (!isRunning) {
        for (const p of parts) {
          if (p.type === 'N') continue;
          ctx.strokeStyle = p.type === 'I' ? '#f43f5e' : '#4ade80';
          ctx.lineWidth = 3;
          ctx.beginPath(); ctx.moveTo(p.x1, p.y1); ctx.lineTo(p.x2, p.y2); ctx.stroke();
        }
      } else {
        for (const w of st.wires) {
          const a = nodes[w.from], b = nodes[w.to];
          ctx.strokeStyle = w.type === 'I' ? 'rgba(244,63,94,0.65)' : 'rgba(74,222,128,0.65)';
          ctx.lineWidth = 2.5;
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
          for (const sp of w.sparks) {
            const t = sp / w.delay;
            ctx.fillStyle = w.type === 'I' ? '#fda4af' : '#bbf7d0';
            ctx.beginPath(); ctx.arc(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, 4.5, 0, Math.PI * 2); ctx.fill();
          }
        }
      }
      for (const n of nodes) {
        ctx.fillStyle = n.kind === 'in' ? '#38bdf8' : n.kind === 'out' ? (n.active > 0 ? '#4ade80' : '#64748b') : '#facc15';
        ctx.beginPath(); ctx.arc(n.x, n.y, 9, 0, Math.PI * 2); ctx.fill();
        if (n.label) {
          ctx.fillStyle = '#cbd5e1'; ctx.font = '10px monospace';
          ctx.fillText(n.label, n.kind === 'in' ? n.x - 36 : n.x - 18, n.y - 13);
        }
      }
      // Draw Pod in arena
      const pod = isRunning ? st.pod : level.pod;
      if (isRunning && st.trail.length > 1) {
        ctx.strokeStyle = 'rgba(56,189,248,0.3)'; ctx.lineWidth = 2;
        ctx.beginPath(); st.trail.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
      }
      ctx.fillStyle = (isRunning && st.dead) ? '#ef4444' : '#e2e8f0';
      ctx.beginPath(); ctx.arc(pod.x, pod.y, 13, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2.5; ctx.stroke();
      if (isRunning) {
        const up = st.nodes.find(n => n.id === 'up'), rt = st.nodes.find(n => n.id === 'right'), lt = st.nodes.find(n => n.id === 'left');
        ctx.fillStyle = '#fb923c';
        if (up.active > 0) { ctx.beginPath(); ctx.arc(pod.x, pod.y + 16, 5, 0, Math.PI * 2); ctx.fill(); }
        if (rt.active > 0) { ctx.beginPath(); ctx.arc(pod.x - 16, pod.y, 5, 0, Math.PI * 2); ctx.fill(); }
        if (lt.active > 0) { ctx.beginPath(); ctx.arc(pod.x + 16, pod.y, 5, 0, Math.PI * 2); ctx.fill(); }
      }
    }
  };

  // =========================================================================
  // 7. ALCHEMY — Thermodynamic Water / Steam Phase-Change Foundry
  // =========================================================================
  const alchemy = {
    id: 'alchemy',
    name: '7. ALCHEMY',
    subtitle: 'Phase-Change Steam & Water Engine',
    principle: 'Everyday Mental Models: Fire boils water into buoyant steam that floats UP past walls; frost condenses it back into liquid rain!',
    maxTicks: 540,
    tools: [
      { code: 'F', name: 'Ember Boiler', kind: 'point', color: '#fb923c', desc: 'Boils falling blue Water into buoyant rising white Steam.' },
      { code: 'C', name: 'Frost Condenser', kind: 'point', color: '#38bdf8', desc: 'Cools rising Steam back into heavy liquid Water droplets.' },
      { code: 'P', name: 'Chute / Baffle', kind: 'line', color: '#cbd5e1', desc: 'Guides falling water downhill AND channels rising steam along its underside!' }
    ],
    levels: [
      {
        title: 'Geyser Lift',
        hint: 'Water starts low and cannot flow uphill! Boil it into rising Steam (F), clear the wall, and condense (C) into the Chalice.',
        buildZone: { x: 60, y: 35, w: 660, h: 395 },
        spring: { x: 145, y: 265 },
        goal: { x: 635, y: 220, r: 44, label: '12 DROPS' },
        obstacles: [
          { x: 80, y: 395, w: 260, h: 30 },
          { x: 350, y: 155, w: 42, h: 325 }
        ]
      },
      {
        title: 'Cloud Bridge',
        hint: 'Pipes max out at 165px! Boil the waterfall into Steam (F), drift across the lava chasm, and condense (C) into the basin.',
        buildZone: { x: 60, y: 35, w: 660, h: 395 },
        spring: { x: 130, y: 250 },
        goal: { x: 655, y: 345, r: 44, label: '12 DROPS' },
        obstacles: [
          { x: 70, y: 395, w: 165, h: 30 },
          { x: 235, y: 450, w: 350, h: 30, hazard: true },
          { x: 360, y: 220, w: 36, h: 230 }
        ]
      },
      {
        title: 'Distillery Tower',
        hint: 'Boil water past the stone ceiling overhang, guide the steam high right, and condense rain into the sky chalice!',
        buildZone: { x: 60, y: 30, w: 680, h: 405 },
        spring: { x: 150, y: 305 },
        goal: { x: 655, y: 145, r: 44, label: '12 DROPS' },
        obstacles: [
          { x: 80, y: 415, w: 280, h: 30 },
          { x: 80, y: 215, w: 210, h: 26 },
          { x: 430, y: 175, w: 36, h: 305 }
        ]
      }
    ],
    initState(level, parts) {
      const fires = [], colds = [], pipes = [];
      for (const p of parts) {
        if (p.type === 'F') { const [x, y] = clampToZone(p.x, p.y, level.buildZone); fires.push({ x, y }); }
        else if (p.type === 'C') { const [x, y] = clampToZone(p.x, p.y, level.buildZone); colds.push({ x, y }); }
        else if (p.type === 'P') {
          const [x1, y1] = clampToZone(p.x1, p.y1, level.buildZone);
          let [x2, y2] = clampToZone(p.x2, p.y2, level.buildZone);
          const len = hypot(x2 - x1, y2 - y1);
          if (len > 165) { x2 = Math.round(x1 + ((x2 - x1) / len) * 165); y2 = Math.round(y1 + ((y2 - y1) / len) * 165); }
          if (len >= 8) pipes.push({ x1, y1, x2, y2 });
        }
      }
      const d0 = hypot(level.spring.x - level.goal.x, level.spring.y - level.goal.y);
      return { tick: 0, fires, colds, pipes, drops: [], collected: 0, rng: makeRng(777 + level.goal.x), solved: false, closestDist: d0, startDist: d0, finalPos: [level.spring.x, level.spring.y] };
    },
    step(st, level) {
      if (st.solved) return;
      st.tick++;
      if (st.tick % 4 === 1 && st.drops.length < 130) {
        st.drops.push({ x: level.spring.x + (st.rng() - 0.5) * 10, y: level.spring.y, vx: 0.45 + (st.rng() - 0.5) * 0.4, vy: 1.2, state: 'water' });
      }
      for (let i = st.drops.length - 1; i >= 0; i--) {
        const d = st.drops[i];
        // Thermal reactions
        for (const f of st.fires) {
          if (hypot(d.x - f.x, d.y - f.y) < 38) {
            d.state = 'steam';
            d.vy -= 0.45;
            d.vx += (d.x >= f.x ? 0.14 : -0.08);
          }
        }
        for (const c of st.colds) {
          if (hypot(d.x - c.x, d.y - c.y) < 42 && d.state === 'steam') {
            d.state = 'water';
            d.vy = Math.max(0.8, d.vy);
          }
        }
        if (d.state === 'water') {
          d.vy += 0.19;
        } else {
          d.vy -= 0.14; // buoyant rising steam!
          d.vx += 0.025; // gentle rightward thermal draft
        }
        d.vx *= 0.985; d.vy *= 0.985;
        d.x += d.vx; d.y += d.vy;

        // Pipe / Chute deflection + smooth sliding along segment!
        for (const p of st.pipes) {
          const hit = distToSegment(d.x, d.y, p.x1, p.y1, p.x2, p.y2);
          if (hit.d < 8) {
            const len = hypot(p.x2 - p.x1, p.y2 - p.y1) || 1;
            const tx = (p.x2 - p.x1) / len, ty = (p.y2 - p.y1) / len;
            let nx = -ty, ny = tx;
            if ((d.x - hit.cx) * nx + (d.y - hit.cy) * ny < 0) { nx = -nx; ny = -ny; }
            d.x = hit.cx + nx * 8.2;
            d.y = hit.cy + ny * 8.2;
            const vn = d.vx * nx + d.vy * ny;
            if (vn < 0) { d.vx -= 1.15 * vn * nx; d.vy -= 1.15 * vn * ny; }
            // Guide flow smoothly along the slope direction matching gravity/buoyancy
            const gravDot = (d.state === 'water' ? 1 : -1) * ty;
            const dir = gravDot >= 0 ? 1 : -1;
            d.vx += tx * dir * 0.22;
            d.vy += ty * dir * 0.22;
          }
        }

        // Obstacles & bounds
        if (d.y < 10) { d.y = 10; d.vy = Math.abs(d.vy) * 0.2; d.vx += 0.15; }
        if (d.x < 6 || d.x > W - 6 || d.y > H - 4) { st.drops.splice(i, 1); continue; }
        let vaporized = false;
        for (const r of level.obstacles) {
          if (r.hazard && ptInRect(d.x, d.y, r, 3)) { vaporized = true; break; }
          const side = resolveCircleRect(d, 4.5, r, 0.2);
          if (side === 'top' && d.state === 'water') d.vx += 0.08;
          if (side === 'bottom' && d.state === 'steam') d.vx += 0.16;
        }
        if (vaporized) { st.drops.splice(i, 1); continue; }

        // Only liquid WATER counts inside the Chalice (steam close to chalice guides heuristic at penalty)
        const gd = hypot(d.x - level.goal.x, d.y - level.goal.y);
        const effDist = d.state === 'water' ? gd : gd + 55;
        if (effDist < st.closestDist) { st.closestDist = effDist; st.finalPos = [Math.round(d.x), Math.round(d.y)]; }
        if (d.state === 'water' && gd <= level.goal.r) {
          st.collected++;
          st.drops.splice(i, 1);
          if (st.collected >= 12) { st.solved = true; st.closestDist = 0; return; }
        }
      }
      if (st.collected > 0 && !st.solved) st.closestDist = Math.min(st.closestDist, (12 - st.collected) * 3);
    },
    render(ctx, st, level, parts, isRunning) {
      drawBaseArena(ctx, level, isRunning, 'ALCHEMY APPARATUS ZONE');
      // Spring spout
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(level.spring.x - 10, level.spring.y - 8, 20, 10);

      const list = isRunning
        ? [...st.fires.map(f => ({ type: 'F', ...f })), ...st.colds.map(c => ({ type: 'C', ...c })), ...st.pipes.map(p => ({ type: 'P', ...p }))]
        : parts;
      for (const p of list) {
        if (p.type === 'F' || p.type === 'C') {
          const col = p.type === 'F' ? '#fb923c' : '#38bdf8';
          ctx.fillStyle = col + '28';
          ctx.beginPath(); ctx.arc(p.x, p.y, 38, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = col;
          ctx.beginPath(); ctx.arc(p.x, p.y, 10, 0, Math.PI * 2); ctx.fill();
        } else {
          ctx.strokeStyle = '#cbd5e1'; ctx.lineWidth = 6; ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(p.x1, p.y1); ctx.lineTo(p.x2, p.y2); ctx.stroke();
        }
      }
      if (isRunning) {
        for (const d of st.drops) {
          ctx.fillStyle = d.state === 'water' ? '#3b82f6' : 'rgba(224,242,254,0.78)';
          ctx.beginPath(); ctx.arc(d.x, d.y, d.state === 'water' ? 4 : 6, 0, Math.PI * 2); ctx.fill();
        }
        ctx.fillStyle = '#6ee7b7'; ctx.font = 'bold 12px monospace';
        ctx.fillText(`${st.collected}/12`, level.goal.x - 18, level.goal.y + 22);
      }
    }
  };

  // =========================================================================
  // 8. RUNE — Spatial Multi-Stage Spellweaver
  // =========================================================================
  const rune = {
    id: 'rune',
    name: '8. RUNE',
    subtitle: 'Spatial Multi-Stage Spellweaver',
    principle: 'Combinatorial Magic (Noita-style): 3 glyphs on a spatial ring compose into boomerangs, spirals, and wall-detonating cluster payloads!',
    maxTicks: 320,
    tools: [
      { code: 'S', name: 'Spark Bolt', kind: 'point', color: '#38bdf8', desc: 'Fires an arcane bolt from the Pedestal through this glyph (distance = speed).' },
      { code: 'C', name: 'Curve Modifier', kind: 'point', color: '#e879f9', desc: 'Imparts continuous boomerang spin & pull based on offset from Pedestal.' },
      { code: 'T', name: 'Split Trigger', kind: 'point', color: '#fbbf24', desc: 'On wall impact or timer apex, bursts bolts into 3 sub-bolts aimed via T!' }
    ],
    levels: [
      {
        title: 'Boomerang Pillar',
        hint: 'Place a Spark (S) aimed past the pillar and a Curve (C) glyph to bend the bolt around into the Rune Core!',
        buildZone: { x: 30, y: 120, w: 240, h: 240 },
        caster: { x: 150, y: 240 },
        goal: { x: 660, y: 240, r: 38, label: '3 HITS' },
        obstacles: [{ x: 400, y: 135, w: 54, h: 210 }]
      },
      {
        title: 'Bunker Alcove',
        hint: 'The target hides inside a stone L-bunker! Combine Spark (S) + Split Trigger (T) (+ Curve) to burst around the back wall.',
        buildZone: { x: 30, y: 120, w: 240, h: 240 },
        caster: { x: 150, y: 240 },
        goal: { x: 585, y: 265, r: 36, label: '3 HITS' },
        obstacles: [
          { x: 495, y: 170, w: 36, h: 200 },
          { x: 495, y: 170, w: 185, h: 34 }
        ]
      },
      {
        title: 'Double Lock',
        hint: 'Weave a spiral or multi-bolt split burst that slips past the hazard shield and lands 3 hits on the Core.',
        buildZone: { x: 30, y: 120, w: 240, h: 240 },
        caster: { x: 150, y: 240 },
        goal: { x: 690, y: 145, r: 36, label: '3 HITS' },
        obstacles: [
          { x: 360, y: 0, w: 40, h: 250, hazard: true },
          { x: 545, y: 190, w: 40, h: 290 }
        ]
      }
    ],
    initState(level, parts) {
      const sparks = [], curves = [], triggers = [];
      for (const p of parts) {
        const [x, y] = clampToZone(p.x, p.y, level.buildZone);
        if (p.type === 'S') sparks.push({ x, y });
        else if (p.type === 'C') curves.push({ x, y });
        else if (p.type === 'T') triggers.push({ x, y });
      }
      // Forgiving rule: if player placed Curve/Trigger without a Spark, auto-provide a default eastward Spark!
      if (sparks.length === 0 && (curves.length > 0 || triggers.length > 0)) {
        sparks.push({ x: level.caster.x + 65, y: level.caster.y });
      }
      const d0 = hypot(level.caster.x - level.goal.x, level.caster.y - level.goal.y);
      return { tick: 0, sparks, curves, triggers, bolts: [], hits: 0, solved: false, closestDist: d0, startDist: d0, finalPos: [level.caster.x, level.caster.y] };
    },
    step(st, level) {
      if (st.solved) return;
      st.tick++;
      const cx = level.caster.x, cy = level.caster.y;

      // Cast spell volley every 52 ticks
      if (st.tick % 52 === 1 && st.sparks.length > 0) {
        let curl = 0, pullX = 0, pullY = 0;
        for (const c of st.curves) {
          curl += (c.y - cy) * 0.00055;
          pullX += (c.x - cx) * 0.0006;
          pullY += (c.y - cy) * 0.0006;
        }
        for (const s of st.sparks) {
          let dx = s.x - cx, dy = s.y - cy;
          const d = hypot(dx, dy);
          if (d < 4) { dx = 50; dy = 0; }
          const speed = clamp(3.8 + d * 0.045, 4.0, 8.6);
          const len = hypot(dx, dy) || 1;
          st.bolts.push({
            x: cx, y: cy,
            vx: (dx / len) * speed, vy: (dy / len) * speed,
            curl, pullX, pullY, stage: 0, age: 0, trail: [[cx, cy]]
          });
        }
      }

      const spawnTriggerBurst = (b) => {
        if (b.stage > 0 || st.triggers.length === 0) return;
        for (const t of st.triggers) {
          let dx = t.x - cx, dy = t.y - cy;
          if (hypot(dx, dy) < 4) { dx = 40; dy = 0; }
          const baseAng = Math.atan2(dy, dx);
          for (const spread of [-0.36, 0, 0.36]) {
            const a = baseAng + spread;
            st.bolts.push({
              x: b.x - b.vx * 0.8, y: b.y - b.vy * 0.8,
              vx: Math.cos(a) * 6.4, vy: Math.sin(a) * 6.4,
              curl: b.curl * 0.7, pullX: b.pullX, pullY: b.pullY,
              stage: 1, age: 0, trail: [[b.x, b.y]]
            });
          }
        }
      };

      for (let i = st.bolts.length - 1; i >= 0; i--) {
        const b = st.bolts[i];
        b.age++;
        // Apply Curve rotation + field pull
        const cos = Math.cos(b.curl), sin = Math.sin(b.curl);
        const nvx = b.vx * cos - b.vy * sin + b.pullX;
        const nvy = b.vx * sin + b.vy * cos + b.pullY;
        b.vx = nvx; b.vy = nvy;
        b.x += b.vx; b.y += b.vy;
        if (b.age % 2 === 0) b.trail.push([b.x, b.y]);

        // Timed trigger detonation if Trigger distance sets fuse time
        if (b.stage === 0 && st.triggers.length > 0) {
          const fuse = Math.round(26 + hypot(st.triggers[0].x - cx, st.triggers[0].y - cy) * 0.65);
          if (b.age === fuse) {
            spawnTriggerBurst(b);
            st.bolts.splice(i, 1);
            continue;
          }
        }

        const gd = hypot(b.x - level.goal.x, b.y - level.goal.y);
        if (gd < st.closestDist) { st.closestDist = gd; st.finalPos = [Math.round(b.x), Math.round(b.y)]; }
        if (gd <= level.goal.r) {
          st.hits++;
          st.bolts.splice(i, 1);
          if (st.hits >= 3) { st.solved = true; st.closestDist = 0; return; }
          continue;
        }

        if (b.x < 0 || b.x > W || b.y < 0 || b.y > H || b.age > 170) {
          st.bolts.splice(i, 1); continue;
        }
        let hitWall = false, hitHazard = false;
        for (const r of level.obstacles) {
          if (ptInRect(b.x, b.y, r, 3)) {
            hitWall = true;
            if (r.hazard) hitHazard = true;
            break;
          }
        }
        if (hitWall) {
          if (!hitHazard) spawnTriggerBurst(b); // hazards fizzle bolts; stone walls detonate Trigger payloads!
          st.bolts.splice(i, 1);
        }
      }
      if (st.hits > 0 && !st.solved) st.closestDist = Math.min(st.closestDist, (3 - st.hits) * 4);
    },
    render(ctx, st, level, parts, isRunning) {
      drawBaseArena(ctx, level, isRunning, 'ARCANE RUNE RING');
      // Rune circle around caster
      ctx.strokeStyle = 'rgba(232,121,249,0.32)';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(level.caster.x, level.caster.y, 100, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath(); ctx.arc(level.caster.x, level.caster.y, 8, 0, Math.PI * 2); ctx.fill();

      const glyphs = isRunning
        ? [...st.sparks.map(g => ({ type: 'S', ...g })), ...st.curves.map(g => ({ type: 'C', ...g })), ...st.triggers.map(g => ({ type: 'T', ...g }))]
        : parts;
      for (const g of glyphs) {
        const col = g.type === 'S' ? '#38bdf8' : g.type === 'C' ? '#e879f9' : '#fbbf24';
        ctx.strokeStyle = col + '55'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(level.caster.x, level.caster.y); ctx.lineTo(g.x, g.y); ctx.stroke();
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.arc(g.x, g.y, 9, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#0f172a'; ctx.font = 'bold 10px monospace'; ctx.textAlign = 'center';
        ctx.fillText(g.type, g.x, g.y + 3.5); ctx.textAlign = 'left';
      }
      if (isRunning) {
        for (const b of st.bolts) {
          ctx.strokeStyle = b.stage === 0 ? 'rgba(56,189,248,0.75)' : 'rgba(251,191,36,0.85)';
          ctx.lineWidth = 2.5;
          ctx.beginPath(); b.trail.forEach(([x, y], idx) => (idx ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
          ctx.fillStyle = b.stage === 0 ? '#e0f2fe' : '#fef08a';
          ctx.beginPath(); ctx.arc(b.x, b.y, 5, 0, Math.PI * 2); ctx.fill();
        }
        ctx.fillStyle = '#6ee7b7'; ctx.font = 'bold 12px monospace';
        ctx.fillText(`HITS: ${st.hits}/3`, level.goal.x - 24, level.goal.y + 22);
      }
    }
  };

  // =========================================================================
  // 9. SLING — Counterweight & Snap-Cord Trebuchet Kinetics
  // =========================================================================
  const sling = {
    id: 'sling',
    name: '9. SLING',
    subtitle: 'Counterweight & Snap-Cord Trebuchet',
    principle: 'Midpoint Fusing + Spectacle: Draw ONE beam across the Fulcrum Pin, hang a heavy Counterweight & Snap-Cord, and launch a real trebuchet!',
    maxTicks: 460,
    tools: [
      { code: 'R', name: 'Rigid Beam', kind: 'line', color: '#e2e8f0', desc: 'Stiff lever arm; drawing across the Fulcrum Pin automatically pivots there!' },
      { code: 'W', name: 'Heavy Weight', kind: 'point', color: '#f59e0b', desc: '14x mass counterweight — snaps to nearest beam node and drops with huge torque.' },
      { code: 'S', name: 'Snap-Cord', kind: 'line', color: '#f43f5e', desc: 'Sling rope that whips the Payload Orb and auto-releases near peak launch arc!' }
    ],
    levels: [
      {
        title: 'Castle Wall',
        hint: 'Draw a Rigid Beam (R) across the cyan Fulcrum Pin, attach a Heavy Weight (W) on one side, and link the other side to the green Payload Orb with a Snap-Cord (S)!',
        buildZone: { x: 40, y: 130, w: 280, h: 285 },
        pivots: [{ x: 180, y: 270 }],
        payload: { x: 120, y: 385 },
        goal: { x: 665, y: 365, r: 48 },
        obstacles: [
          { x: 0, y: 415, w: 800, h: 65 },
          { x: 420, y: 245, w: 42, h: 170 }
        ]
      },
      {
        title: 'High Keep',
        hint: 'Whip a high-angle trebuchet arc onto the elevated fortress tower!',
        buildZone: { x: 40, y: 120, w: 280, h: 295 },
        pivots: [{ x: 185, y: 255 }],
        payload: { x: 115, y: 385 },
        goal: { x: 675, y: 205, r: 46 },
        obstacles: [
          { x: 0, y: 415, w: 580, h: 65 },
          { x: 580, y: 255, w: 220, h: 225 }
        ]
      },
      {
        title: 'Twin Fulcrum Relay',
        hint: 'Use either or both Fulcrum Pins to thread a shot under the sky arch and over the moat wall!',
        buildZone: { x: 35, y: 115, w: 300, h: 300 },
        pivots: [{ x: 155, y: 275 }, { x: 255, y: 235 }],
        payload: { x: 105, y: 385 },
        goal: { x: 690, y: 355, r: 46 },
        obstacles: [
          { x: 0, y: 415, w: 800, h: 65 },
          { x: 445, y: 0, w: 40, h: 195 },
          { x: 445, y: 315, w: 40, h: 100 }
        ]
      }
    ],
    initState(level, parts) {
      const nodes = [];
      for (const pv of level.pivots) {
        nodes.push({ x: pv.x, y: pv.y, px: pv.x, py: pv.y, mass: 1e6, pinned: true, isPayload: false, isWeight: false });
      }
      const payloadIdx = nodes.length;
      nodes.push({ x: level.payload.x, y: level.payload.y, px: level.payload.x, py: level.payload.y, mass: 1.0, pinned: false, isPayload: true, isWeight: false });

      const findOrAdd = (rawX, rawY, snapR = 22) => {
        const [x, y] = clampToZone(rawX, rawY, level.buildZone);
        for (let i = 0; i < nodes.length; i++) {
          if (hypot(nodes[i].x - x, nodes[i].y - y) <= snapR) return i;
        }
        nodes.push({ x, y, px: x, py: y, mass: 1.2, pinned: false, isPayload: false, isWeight: false });
        return nodes.length - 1;
      };

      const rods = [], cords = [];
      let pinnedAnyBeam = false;
      const beamRecords = [];
      for (const p of parts) {
        if (p.type === 'R') {
          const [x1, y1] = clampToZone(p.x1, p.y1, level.buildZone);
          const [x2, y2] = clampToZone(p.x2, p.y2, level.buildZone);
          const i1 = findOrAdd(x1, y1);
          const i2 = findOrAdd(x2, y2);
          if (i1 === i2) continue;
          const rest = hypot(nodes[i1].x - nodes[i2].x, nodes[i1].y - nodes[i2].y);
          rods.push({ a: i1, b: i2, rest, visible: true });
          beamRecords.push({ i1, i2 });
          if (nodes[i1].pinned || nodes[i2].pinned) pinnedAnyBeam = true;

          // Midpoint Pivot Fusing: if segment passes within 34px of a Fulcrum Pin, lock both ends to that pin so the single beam pivots rigidly!
          for (let pi = 0; pi < level.pivots.length; pi++) {
            if (i1 === pi || i2 === pi) continue;
            const seg = distToSegment(nodes[pi].x, nodes[pi].y, nodes[i1].x, nodes[i1].y, nodes[i2].x, nodes[i2].y);
            if (seg.d <= 34) {
              rods.push({ a: i1, b: pi, rest: Math.max(12, hypot(nodes[i1].x - nodes[pi].x, nodes[i1].y - nodes[pi].y)), visible: false });
              rods.push({ a: i2, b: pi, rest: Math.max(12, hypot(nodes[i2].x - nodes[pi].x, nodes[i2].y - nodes[pi].y)), visible: false });
              pinnedAnyBeam = true;
            }
          }
        }
      }
      // Forgiving rule: if player drew beams near the fulcrum without hitting within 34px, brace the closest beam to the nearest pivot!
      if (!pinnedAnyBeam && beamRecords.length > 0) {
        let bestB = beamRecords[0], bestPi = 0, bestD = Infinity;
        for (const br of beamRecords) {
          for (let pi = 0; pi < level.pivots.length; pi++) {
            const seg = distToSegment(nodes[pi].x, nodes[pi].y, nodes[br.i1].x, nodes[br.i1].y, nodes[br.i2].x, nodes[br.i2].y);
            if (seg.d < bestD) { bestD = seg.d; bestB = br; bestPi = pi; }
          }
        }
        rods.push({ a: bestB.i1, b: bestPi, rest: Math.max(12, hypot(nodes[bestB.i1].x - nodes[bestPi].x, nodes[bestB.i1].y - nodes[bestPi].y)), visible: false });
        rods.push({ a: bestB.i2, b: bestPi, rest: Math.max(12, hypot(nodes[bestB.i2].x - nodes[bestPi].x, nodes[bestB.i2].y - nodes[bestPi].y)), visible: false });
      }

      const nearestBeamNode = (x, y, maxR = 65) => {
        let best = -1, bestD = maxR;
        for (let i = level.pivots.length + 1; i < nodes.length; i++) {
          const d = hypot(nodes[i].x - x, nodes[i].y - y);
          if (d < bestD) { bestD = d; best = i; }
        }
        return best;
      };

      let payloadTethered = false;
      for (const p of parts) {
        if (p.type === 'W') {
          let idx = nearestBeamNode(p.x, p.y, 65);
          if (idx < 0) idx = findOrAdd(p.x, p.y, 28);
          if (!nodes[idx].pinned && !nodes[idx].isPayload) {
            nodes[idx].mass += 18;
            nodes[idx].isWeight = true;
          }
        } else if (p.type === 'S') {
          const d1Pay = hypot(p.x1 - level.payload.x, p.y1 - level.payload.y);
          const d2Pay = hypot(p.x2 - level.payload.x, p.y2 - level.payload.y);
          let a, b;
          if (!payloadTethered || Math.min(d1Pay, d2Pay) <= 75) {
            const farX = d1Pay < d2Pay ? p.x2 : p.x1;
            const farY = d1Pay < d2Pay ? p.y2 : p.y1;
            a = nearestBeamNode(farX, farY, 120);
            if (a < 0) {
              const [cx, cy] = clampToZone(farX, farY, level.buildZone);
              nodes.push({ x: cx, y: cy, px: cx, py: cy, mass: 1.2, pinned: false, isPayload: false, isWeight: false });
              a = nodes.length - 1;
            }
            b = payloadIdx;
            payloadTethered = true;
          } else {
            a = findOrAdd(p.x1, p.y1, 28);
            b = findOrAdd(p.x2, p.y2, 28);
          }
          if (a !== b) {
            cords.push({ a, b, rest: Math.max(20, hypot(nodes[a].x - nodes[b].x, nodes[a].y - nodes[b].y)), snapped: false });
          }
        }
      }
      const d0 = hypot(level.payload.x - level.goal.x, level.payload.y - level.goal.y);
      return { tick: 0, nodes, rods, cords, payloadIdx, solved: false, closestDist: d0, startDist: d0, trail: [] };
    },
    step(st, level) {
      if (st.solved) return;
      st.tick++;
      // Position-Based Verlet integration for rock-solid rigid lever & counterweight torque!
      for (const n of st.nodes) {
        if (n.pinned) continue;
        const damp = n.isPayload ? 0.997 : 0.993;
        const grav = n.isWeight ? 0.56 : n.isPayload ? 0.17 : 0.28;
        const vx = (n.x - n.px) * damp;
        const vy = (n.y - n.py) * damp + grav;
        n.px = n.x; n.py = n.y;
        n.x += vx; n.y += vy;
      }

      for (let iter = 0; iter < 8; iter++) {
        for (const r of st.rods) {
          const na = st.nodes[r.a], nb = st.nodes[r.b];
          const dx = nb.x - na.x, dy = nb.y - na.y;
          const d = Math.sqrt(dx * dx + dy * dy) || 0.001;
          const err = (d - r.rest) / d;
          const wa = na.pinned ? 0 : 1 / na.mass;
          const wb = nb.pinned ? 0 : 1 / nb.mass;
          const wSum = wa + wb;
          if (wSum === 0) continue;
          na.x += dx * err * (wa / wSum);
          na.y += dy * err * (wa / wSum);
          nb.x -= dx * err * (wb / wSum);
          nb.y -= dy * err * (wb / wSum);
        }
        for (const c of st.cords) {
          if (c.snapped) continue;
          const na = st.nodes[c.a], nb = st.nodes[c.b];
          const dx = nb.x - na.x, dy = nb.y - na.y;
          const d = Math.sqrt(dx * dx + dy * dy) || 0.001;
          if (d <= c.rest) continue; // rope only pulls taut, doesn't push!
          const err = (d - c.rest) / d;
          const wa = na.pinned ? 0 : 1 / na.mass;
          const wb = nb.pinned ? 0 : 1 / nb.mass;
          const wSum = wa + wb;
          if (wSum === 0) continue;
          na.x += dx * err * (wa / wSum) * 0.85;
          na.y += dy * err * (wa / wSum) * 0.85;
          nb.x -= dx * err * (wb / wSum) * 0.85;
          nb.y -= dy * err * (wb / wSum) * 0.85;
        }
      }

      // Check auto-release snap condition on Snap-Cords attached to Payload!
      const pay = st.nodes[st.payloadIdx];
      const pvx = pay.x - pay.px, pvy = pay.y - pay.py;
      for (const c of st.cords) {
        if (c.snapped) continue;
        if ((c.a === st.payloadIdx || c.b === st.payloadIdx) && st.tick > 12) {
          const anchor = st.nodes[c.a === st.payloadIdx ? c.b : c.a];
          const speed = hypot(pvx, pvy);
          // Release near top of whip arc when payload is whipping fast eastward & upward!
          if (pvx > 4.6 && pvy < -2.2 && (speed > 7.8 || pay.y < anchor.y - 12)) {
            c.snapped = true;
          }
        }
      }

      // Terrain collision
      for (const n of st.nodes) {
        if (n.pinned) continue;
        const rad = n.isPayload ? 11 : n.isWeight ? 13 : 6;
        if (!n.isPayload) {
          if (n.y > 406) n.y = 406;
          if (n.x < 12) n.x = 12;
          continue;
        }
        if (n.x < 12) { n.x = 12; n.px = 12 + Math.abs(n.x - n.px) * 0.4; }
        if (n.y > H - 12) { n.y = H - 12; n.py = n.y; }
        for (const r of level.obstacles) {
          const obj = { x: n.x, y: n.y, vx: n.x - n.px, vy: n.y - n.py };
          const hit = resolveCircleRect(obj, rad, r, 0.45);
          if (hit) {
            n.x = obj.x; n.y = obj.y;
            n.px = n.x - obj.vx * (hit === 'top' ? 0.92 : 0.85);
            n.py = n.y - obj.vy;
          }
        }
      }

      if (st.tick % 2 === 0 && pay.x < W + 40) st.trail.push([pay.x, pay.y]);
      const dist = hypot(pay.x - level.goal.x, pay.y - level.goal.y);
      if (dist < st.closestDist) st.closestDist = dist;
      if (dist <= level.goal.r) st.solved = true;
      st.finalPos = [Math.round(pay.x), Math.round(pay.y)];
    },
    render(ctx, st, level, parts, isRunning) {
      drawBaseArena(ctx, level, isRunning, 'TREBUCHET RIG ZONE');
      // Draw Fulcrum Pins
      for (const pv of level.pivots) {
        ctx.fillStyle = '#22d3ee';
        ctx.beginPath(); ctx.arc(pv.x, pv.y, 9, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#0891b2'; ctx.lineWidth = 2; ctx.stroke();
      }
      if (!isRunning) {
        for (const p of parts) {
          if (p.type === 'W') {
            ctx.fillStyle = '#f59e0b';
            ctx.beginPath(); ctx.arc(p.x, p.y, 13, 0, Math.PI * 2); ctx.fill();
          } else {
            ctx.strokeStyle = p.type === 'R' ? '#e2e8f0' : '#f43f5e';
            ctx.lineWidth = p.type === 'R' ? 5 : 2.5;
            ctx.beginPath(); ctx.moveTo(p.x1, p.y1); ctx.lineTo(p.x2, p.y2); ctx.stroke();
          }
        }
        ctx.fillStyle = '#34d399';
        ctx.beginPath(); ctx.arc(level.payload.x, level.payload.y, 11, 0, Math.PI * 2); ctx.fill();
        return;
      }
      if (st.trail.length > 1) {
        ctx.strokeStyle = 'rgba(52,211,153,0.45)'; ctx.lineWidth = 2.5;
        ctx.beginPath(); st.trail.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
      }
      for (const r of st.rods) {
        if (!r.visible) continue;
        const na = st.nodes[r.a], nb = st.nodes[r.b];
        ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 5;
        ctx.beginPath(); ctx.moveTo(na.x, na.y); ctx.lineTo(nb.x, nb.y); ctx.stroke();
      }
      for (const c of st.cords) {
        if (c.snapped) continue;
        const na = st.nodes[c.a], nb = st.nodes[c.b];
        ctx.strokeStyle = '#f43f5e'; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.moveTo(na.x, na.y); ctx.lineTo(nb.x, nb.y); ctx.stroke();
      }
      for (const n of st.nodes) {
        if (n.pinned) continue;
        ctx.fillStyle = n.isPayload ? '#34d399' : n.isWeight ? '#f59e0b' : '#94a3b8';
        ctx.beginPath(); ctx.arc(n.x, n.y, n.isPayload ? 11 : n.isWeight ? 13 : 5, 0, Math.PI * 2); ctx.fill();
      }
    }
  };

  const GAMES = [pulse, orbit, spore, swarm, wave, cyber, alchemy, rune, sling];
  const GAME_MAP = Object.fromEntries(GAMES.map(g => [g.id, g]));

  // =========================================================================
  // Headless Deterministic Runner & AI URL Mutation Solver
  // =========================================================================
  function simulate(gameId, levelIdx, solOrParts, maxTicksOverride) {
    const game = GAME_MAP[gameId];
    if (!game) throw new Error(`Unknown game: ${gameId}`);
    const lIdx = clamp(Number(levelIdx) || 0, 0, game.levels.length - 1);
    const level = game.levels[lIdx];
    const parts = typeof solOrParts === 'string' ? parseSol(solOrParts, game) : (solOrParts || []);
    const sol = serializeSol(parts);
    const st = game.initState(level, parts);
    const limit = maxTicksOverride || game.maxTicks;
    while (st.tick < limit && !st.solved && !st.dead) {
      game.step(st, level);
    }
    const startD = Math.max(1, st.startDist || 100);
    const progress = st.solved ? 1 : clamp(1 - st.closestDist / startD, 0, 0.99);
    return {
      game: gameId,
      level: lIdx + 1,
      solved: Boolean(st.solved),
      dead: Boolean(st.dead),
      ticks: st.tick,
      partsCount: parts.length,
      closestDist: Math.round(st.closestDist * 10) / 10,
      progress: Math.round(progress * 1000) / 1000,
      finalPos: st.finalPos || [0, 0],
      sol
    };
  }

  function getLevelSpec(gameId, levelIdx) {
    const game = GAME_MAP[gameId];
    if (!game) return null;
    const lIdx = clamp(Number(levelIdx) || 0, 0, game.levels.length - 1);
    const lv = game.levels[lIdx];
    return {
      game: game.id,
      name: game.name,
      subtitle: game.subtitle,
      principle: game.principle,
      level: lIdx + 1,
      title: lv.title,
      hint: lv.hint,
      arena: { width: W, height: H },
      buildZone: lv.buildZone,
      goal: lv.goal,
      obstacles: lv.obstacles,
      fixtures: {
        core: lv.core, launch: lv.launch, hive: lv.hive,
        pod: lv.pod, spring: lv.spring, caster: lv.caster,
        pivots: lv.pivots, payload: lv.payload,
        pins: game.pins
      },
      tools: game.tools.map(t => ({
        code: t.code,
        name: t.name,
        syntax: t.kind === 'line' ? `${t.code}:x1,y1,x2,y2` : `${t.code}:x,y`,
        desc: t.desc
      })),
      urlTemplate: `?game=${game.id}&level=${lIdx + 1}&sol=<PARTS_SEPARATED_BY_SEMICOLON>&run=1`
    };
  }

  // Generic evolutionary URL solver (uses ONLY public level spec + simulate() telemetry!)
  function randomPart(game, z, rng) {
    const tool = game.tools[Math.floor(rng() * game.tools.length)];
    const rx = () => Math.round(z.x + 8 + rng() * (z.w - 16));
    const ry = () => Math.round(z.y + 8 + rng() * (z.h - 16));
    if (tool.kind === 'point') return { type: tool.code, x: rx(), y: ry() };
    return { type: tool.code, x1: rx(), y1: ry(), x2: rx(), y2: ry() };
  }

  function mutateParts(game, z, baseParts, rng, scale = 45) {
    const next = baseParts.map(p => ({ ...p }));
    const op = rng();
    if ((op < 0.25 || next.length === 0) && next.length < 7) {
      next.push(randomPart(game, z, rng));
    } else if (op < 0.42 && next.length > 1) {
      next.splice(Math.floor(rng() * next.length), 1);
    } else {
      const p = next[Math.floor(rng() * next.length)];
      if (rng() < 0.15) {
        const nt = game.tools[Math.floor(rng() * game.tools.length)];
        if ((nt.kind === 'line') === (p.x1 !== undefined)) p.type = nt.code;
      }
      const j = () => Math.round((rng() - 0.5) * 2 * scale);
      if (p.x1 !== undefined) {
        if (rng() < 0.7) { p.x1 = clamp(p.x1 + j(), z.x + 4, z.x + z.w - 4); p.y1 = clamp(p.y1 + j(), z.y + 4, z.y + z.h - 4); }
        if (rng() < 0.7) { p.x2 = clamp(p.x2 + j(), z.x + 4, z.x + z.w - 4); p.y2 = clamp(p.y2 + j(), z.y + 4, z.y + z.h - 4); }
      } else {
        p.x = clamp(p.x + j(), z.x + 4, z.x + z.w - 4);
        p.y = clamp(p.y + j(), z.y + 4, z.y + z.h - 4);
      }
    }
    return next;
  }

  function aiSolveStepGen(gameId, levelIdx, pop, rng) {
    const game = GAME_MAP[gameId];
    const z = game.levels[levelIdx].buildZone;
    if (!pop || !pop.length) {
      pop = [];
      for (let i = 0; i < 28; i++) {
        const cnt = 1 + Math.floor(rng() * 5);
        const pts = [];
        for (let k = 0; k < cnt; k++) pts.push(randomPart(game, z, rng));
        const res = simulate(gameId, levelIdx, pts);
        pop.push({ pts, res });
      }
    } else {
      const children = [];
      for (let i = 0; i < 8; i++) {
        const parent = pop[i % Math.min(6, pop.length)];
        for (let c = 0; c < 3; c++) {
          const pts = mutateParts(game, z, parent.pts, rng, c === 0 ? 22 : 65);
          children.push({ pts, res: simulate(gameId, levelIdx, pts) });
        }
      }
      // Fresh immigrants to escape local minima
      for (let i = 0; i < 4; i++) {
        const cnt = 2 + Math.floor(rng() * 5);
        const pts = [];
        for (let k = 0; k < cnt; k++) pts.push(randomPart(game, z, rng));
        children.push({ pts, res: simulate(gameId, levelIdx, pts) });
      }
      pop = pop.concat(children);
    }
    pop.sort((a, b) => {
      if (a.res.solved !== b.res.solved) return a.res.solved ? -1 : 1;
      if (a.res.solved) return (a.res.partsCount * 15 + a.res.ticks) - (b.res.partsCount * 15 + b.res.ticks);
      return a.res.closestDist - b.res.closestDist;
    });
    return pop.slice(0, 10);
  }

  return { W, H, GAMES, GAME_MAP, parseSol, serializeSol, simulate, getLevelSpec, aiSolveStepGen, makeRng };
});
