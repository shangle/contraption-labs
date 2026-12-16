// Contraption Labs — Interactive Canvas, Live URL Sync, AI Agent Interface & Gist/Sheets Leaderboard
(function () {
  'use strict';
  const E = window.ContraptionEngine;
  const GIST_ID = '8bbcad64031e07132037f7620feed98a';
  const REPO_SLUG = 'shangle/contraption-labs';
  const LS_SCORES = 'contraption_labs_scores_v1';
  const LS_SHEET = 'contraption_labs_sheet_url';

  const canvas = document.getElementById('arena');
  const ctx = canvas.getContext('2d');
  const solInput = document.getElementById('sol-input');
  const statusBanner = document.getElementById('status-banner');
  const telemetryEl = document.getElementById('ai-telemetry');
  const playBtn = document.getElementById('btn-play');
  const submitBox = document.getElementById('submit-box');

  let curGame = E.GAMES[0];
  let curLevelIdx = 0;
  let curToolIdx = 0;
  let parts = [];
  let simState = null;
  let isRunning = false;
  let aiTimer = null;
  let dragAction = null;
  let lastEval = null;
  let allScores = [];

  document.getElementById('gist-link').href = `https://gist.github.com/${GIST_ID}`;

  function buildShareUrl(solOverride, withRun = true) {
    const u = new URL(window.location.href.split('?')[0]);
    u.searchParams.set('game', curGame.id);
    u.searchParams.set('level', String(curLevelIdx + 1));
    const s = solOverride !== undefined ? solOverride : E.serializeSol(parts);
    if (s) u.searchParams.set('sol', s);
    if (withRun && s) u.searchParams.set('run', '1');
    return u.toString();
  }

  function syncUrlAndTelemetry() {
    const sol = E.serializeSol(parts);
    solInput.value = sol;
    const rel = `?game=${curGame.id}&level=${curLevelIdx + 1}` + (sol ? `&sol=${sol}` : '');
    try { window.history.replaceState(null, '', rel); } catch (_) {}

    // Instant deterministic evaluation (<5ms) so AI agents & DOM always see ground-truth result!
    lastEval = E.simulate(curGame.id, curLevelIdx, parts);
    const spec = E.getLevelSpec(curGame.id, curLevelIdx);
    const tag = lastEval.solved
      ? `[SOLVED ${lastEval.ticks}t ${lastEval.partsCount}p]`
      : (parts.length ? `[UNSOLVED dist=${lastEval.closestDist}]` : `[READY]`);
    document.title = `${tag} ${curGame.id.toUpperCase()} L${curLevelIdx + 1} — Contraption Labs`;
    telemetryEl.textContent = JSON.stringify({ result: lastEval, spec }, null, 2);

    if (lastEval.solved && isRunning && simState && simState.solved) {
      showSolvedBox(lastEval);
    }
  }

  function showSolvedBox(res) {
    submitBox.classList.add('visible');
    document.getElementById('win-summary').textContent =
      `✅ Solved in ${res.ticks} ticks with ${res.partsCount} part${res.partsCount === 1 ? '' : 's'}!`;
  }

  function stopSim() {
    isRunning = false;
    simState = null;
    playBtn.textContent = '▶ PLAY (Space)';
    playBtn.classList.remove('running');
    statusBanner.className = 'status-banner';
    statusBanner.textContent = 'EDIT MODE — Click/drag in Build Zone';
  }

  function startSim(instantEnd = false) {
    stopAiWatch();
    isRunning = true;
    const lv = curGame.levels[curLevelIdx];
    simState = curGame.initState(lv, parts);
    playBtn.textContent = '■ EDIT (Space)';
    playBtn.classList.add('running');
    submitBox.classList.remove('visible');
    syncUrlAndTelemetry();
    if (instantEnd) {
      while (simState.tick < curGame.maxTicks && !simState.solved && !simState.dead) {
        curGame.step(simState, lv);
      }
      updateRunBanner();
    }
  }

  function updateRunBanner() {
    if (!simState) return;
    if (simState.solved) {
      statusBanner.className = 'status-banner win';
      statusBanner.textContent = `SOLVED! ${simState.tick} ticks · ${parts.length} parts`;
      showSolvedBox({ ticks: simState.tick, partsCount: parts.length, sol: E.serializeSol(parts) });
    } else if (simState.dead || simState.tick >= curGame.maxTicks) {
      statusBanner.className = 'status-banner';
      statusBanner.textContent = `ENDED (${simState.tick}t) — Closest: ${Math.round(simState.closestDist)}px · Hit Space to Tweak`;
    } else {
      statusBanner.className = 'status-banner';
      statusBanner.textContent = `RUNNING · Tick ${simState.tick}/${curGame.maxTicks}`;
    }
  }

  // Render UI selectors
  function renderChrome() {
    const tabsEl = document.getElementById('game-tabs');
    tabsEl.innerHTML = '';
    for (const g of E.GAMES) {
      const btn = document.createElement('button');
      btn.className = 'game-tab' + (g.id === curGame.id ? ' active' : '');
      btn.innerHTML = `<span class="gt-name">${g.name}</span><span class="gt-sub">${g.subtitle}</span>`;
      btn.onclick = () => selectGame(g.id, 0, '');
      tabsEl.appendChild(btn);
    }

    const pillsEl = document.getElementById('level-pills');
    pillsEl.innerHTML = '';
    curGame.levels.forEach((lv, idx) => {
      const b = document.createElement('button');
      b.className = 'lvl-pill' + (idx === curLevelIdx ? ' active' : '');
      b.textContent = `L${idx + 1}: ${lv.title}`;
      b.onclick = () => selectGame(curGame.id, idx, '');
      pillsEl.appendChild(b);
    });

    document.getElementById('principle-text').innerHTML = `<b>FC Principle:</b> ${curGame.principle}`;
    document.getElementById('hint-text').textContent = `🎯 ${curGame.levels[curLevelIdx].hint}`;

    const toolsEl = document.getElementById('tool-buttons');
    toolsEl.innerHTML = '';
    curGame.tools.forEach((t, idx) => {
      const b = document.createElement('button');
      b.className = 'tool-btn' + (idx === curToolIdx ? ' active' : '');
      b.innerHTML = `<span class="swatch" style="background:${t.color}"></span>[${idx + 1}] ${t.name} (${t.code})`;
      b.onclick = () => {
        curToolIdx = idx;
        document.getElementById('tool-desc').textContent = `${t.name} (${t.kind === 'line' ? 'drag line' : 'click point'}): ${t.desc}`;
        renderChrome();
      };
      toolsEl.appendChild(b);
    });
    const activeTool = curGame.tools[curToolIdx] || curGame.tools[0];
    document.getElementById('tool-desc').textContent =
      `${activeTool.name} (${activeTool.kind === 'line' ? 'drag line' : 'click point'}): ${activeTool.desc}`;

    renderLeaderboard();
  }

  function selectGame(gameId, levelIdx, solStr, autoRun = false, fast = false) {
    stopAiWatch();
    curGame = E.GAME_MAP[gameId] || E.GAMES[0];
    curLevelIdx = Math.max(0, Math.min(curGame.levels.length - 1, Number(levelIdx) || 0));
    if (curToolIdx >= curGame.tools.length) curToolIdx = 0;
    parts = E.parseSol(solStr || '', curGame);
    stopSim();
    submitBox.classList.remove('visible');
    renderChrome();
    syncUrlAndTelemetry();
    if (autoRun && parts.length > 0) startSim(fast);
  }

  // Canvas Pointer Interaction (Forgiving drag-to-edit + click/drag-to-place + right-click delete)
  function canvasCoords(ev) {
    const r = canvas.getBoundingClientRect();
    return [
      Math.round(((ev.clientX - r.left) / r.width) * E.W),
      Math.round(((ev.clientY - r.top) / r.height) * E.H)
    ];
  }

  function deletePartAt(x, y) {
    let best = -1, bestD = 26;
    parts.forEach((p, idx) => {
      const d = p.x1 !== undefined
        ? Math.min(Math.hypot(p.x1 - x, p.y1 - y), Math.hypot(p.x2 - x, p.y2 - y), Math.hypot((p.x1 + p.x2) / 2 - x, (p.y1 + p.y2) / 2 - y))
        : Math.hypot(p.x - x, p.y - y);
      if (d < bestD) { bestD = d; best = idx; }
    });
    if (best >= 0) {
      parts.splice(best, 1);
      syncUrlAndTelemetry();
    }
  }

  canvas.addEventListener('contextmenu', e => {
    e.preventDefault();
    if (isRunning) stopSim();
    const [x, y] = canvasCoords(e);
    deletePartAt(x, y);
  });

  canvas.addEventListener('pointerdown', e => {
    if (e.button === 2) return;
    stopAiWatch();
    if (isRunning) stopSim(); // Zero-friction edit on click!
    const [x, y] = canvasCoords(e);
    if (e.shiftKey) { deletePartAt(x, y); return; }

    // Check if grabbing an existing part handle to tweak it
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      if (p.x1 !== undefined) {
        if (Math.hypot(p.x1 - x, p.y1 - y) <= 13) { dragAction = { mode: 'move1', part: p }; canvas.setPointerCapture(e.pointerId); return; }
        if (Math.hypot(p.x2 - x, p.y2 - y) <= 13) { dragAction = { mode: 'move2', part: p }; canvas.setPointerCapture(e.pointerId); return; }
      } else if (Math.hypot(p.x - x, p.y - y) <= 13) {
        dragAction = { mode: 'movePt', part: p }; canvas.setPointerCapture(e.pointerId); return;
      }
    }

    const tool = curGame.tools[curToolIdx];
    if (tool.kind === 'point') {
      const p = { type: tool.code, x, y };
      parts.push(p);
      dragAction = { mode: 'movePt', part: p };
      syncUrlAndTelemetry();
    } else {
      const p = { type: tool.code, x1: x, y1: y, x2: x, y2: y };
      parts.push(p);
      dragAction = { mode: 'drawLine', part: p };
    }
    canvas.setPointerCapture(e.pointerId);
  });

  canvas.addEventListener('pointermove', e => {
    if (!dragAction) return;
    const [x, y] = canvasCoords(e);
    const p = dragAction.part;
    if (dragAction.mode === 'movePt') { p.x = x; p.y = y; }
    else if (dragAction.mode === 'move1') { p.x1 = x; p.y1 = y; }
    else if (dragAction.mode === 'move2' || dragAction.mode === 'drawLine') { p.x2 = x; p.y2 = y; }
  });

  canvas.addEventListener('pointerup', () => {
    if (!dragAction) return;
    if (dragAction.mode === 'drawLine') {
      const p = dragAction.part;
      if (Math.hypot(p.x2 - p.x1, p.y2 - p.y1) < 10) p.x2 = p.x1 + 42;
    }
    dragAction = null;
    syncUrlAndTelemetry();
  });

  // Toolbar & Keyboard Controls
  playBtn.onclick = () => (isRunning ? stopSim() : startSim(false));
  document.getElementById('btn-undo').onclick = () => { stopSim(); parts.pop(); syncUrlAndTelemetry(); };
  document.getElementById('btn-clear').onclick = () => { stopSim(); parts = []; submitBox.classList.remove('visible'); syncUrlAndTelemetry(); };
  document.getElementById('btn-apply-sol').onclick = () => {
    parts = E.parseSol(solInput.value, curGame);
    startSim(false);
  };
  solInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') { parts = E.parseSol(solInput.value, curGame); startSim(false); }
  });

  window.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT') return;
    if (e.code === 'Space') { e.preventDefault(); isRunning ? stopSim() : startSim(false); }
    else if (e.key === '1' || e.key === '2' || e.key === '3') {
      const idx = Number(e.key) - 1;
      if (curGame.tools[idx]) { curToolIdx = idx; renderChrome(); }
    } else if (e.key.toLowerCase() === 'z') { stopSim(); parts.pop(); syncUrlAndTelemetry(); }
    else if (e.key.toLowerCase() === 'c') { stopSim(); parts = []; syncUrlAndTelemetry(); }
  });

  // Share, Demo & AI URL Solver Controls
  document.getElementById('btn-share').onclick = async () => {
    const url = buildShareUrl(undefined, true);
    try { await navigator.clipboard.writeText(url); } catch (_) {}
    const btn = document.getElementById('btn-share');
    btn.textContent = '✅ Copied URL!';
    setTimeout(() => { btn.textContent = '🔗 Share Solution URL'; }, 1600);
  };

  document.getElementById('btn-copy-ai').onclick = async () => {
    const spec = E.getLevelSpec(curGame.id, curLevelIdx);
    const base = window.location.href.split('?')[0];
    const prompt = [
      `Solve this Contraption Labs level purely by constructing a URL!`,
      `Base URL: ${base}?game=${curGame.id}&level=${curLevelIdx + 1}&sol=<YOUR_SOLUTION>&run=1`,
      `When you visit that URL, document.title and #ai-telemetry immediately report whether it SOLVED or closestDist in pixels.`,
      `Level Specification JSON:`,
      JSON.stringify(spec, null, 2)
    ].join('\n');
    try { await navigator.clipboard.writeText(prompt); } catch (_) {}
    const btn = document.getElementById('btn-copy-ai');
    btn.textContent = '✅ AI Prompt Copied!';
    setTimeout(() => { btn.textContent = '🤖 Copy AI Prompt'; }, 1800);
  };

  document.getElementById('btn-load-seed').onclick = () => {
    const match = allScores.find(s => s.game === curGame.id && Number(s.level) === curLevelIdx + 1);
    if (match) {
      parts = E.parseSol(match.sol, curGame);
      startSim(false);
    }
  };

  function stopAiWatch() {
    if (aiTimer) { clearInterval(aiTimer); aiTimer = null; }
    const b = document.getElementById('btn-ai-watch');
    b.textContent = '🤖 Watch AI Solve via URL';
  }

  document.getElementById('btn-ai-watch').onclick = () => {
    if (aiTimer) { stopAiWatch(); return; }
    stopSim();
    const btn = document.getElementById('btn-ai-watch');
    const rng = E.makeRng(Date.now() & 0xffffffff);
    let pop = null, gen = 0;
    btn.textContent = '⏹ Stop AI Search';
    aiTimer = setInterval(() => {
      gen++;
      pop = E.aiSolveStepGen(curGame.id, curLevelIdx, pop, rng);
      const best = pop[0];
      parts = best.pts.map(p => ({ ...p }));
      syncUrlAndTelemetry();
      statusBanner.className = 'status-banner';
      statusBanner.textContent = `🤖 AI URL Gen ${gen}: trying ?sol=${best.res.sol.slice(0, 34)}... (dist=${best.res.closestDist})`;
      if (best.res.solved || gen >= 65) {
        stopAiWatch();
        startSim(false);
      }
    }, 95);
  };

  // =========================================================================
  // Leaderboard: Public GitHub Gist + Verified Issues + Google Sheets + Local
  // =========================================================================
  function mergeVerifiedScores(entries) {
    let added = false;
    for (const raw of (entries || [])) {
      if (!raw || !E.GAME_MAP[raw.game] || !raw.sol) continue;
      const lvl = Number(raw.level) || 1;
      const key = `${raw.game}:${lvl}:${raw.sol}`;
      if (allScores.some(s => `${s.game}:${s.level}:${s.sol}` === key)) continue;
      // Deterministically verify every single score before admitting it!
      const check = E.simulate(raw.game, lvl - 1, raw.sol);
      if (!check.solved) continue;
      allScores.push({
        game: raw.game,
        level: lvl,
        player: String(raw.player || 'Anon').slice(0, 20),
        ticks: check.ticks,
        parts: check.partsCount,
        sol: check.sol
      });
      added = true;
    }
    if (added) renderLeaderboard();
  }

  function renderLeaderboard() {
    const tbody = document.getElementById('lb-body');
    const list = allScores
      .filter(s => s.game === curGame.id && s.level === curLevelIdx + 1)
      .sort((a, b) => a.ticks - b.ticks || a.parts - b.parts);

    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="4" style="color:var(--muted);">No verified URLs yet — be the first!</td></tr>`;
      return;
    }
    const minParts = Math.min(...list.map(s => s.parts));
    const minTicks = Math.min(...list.map(s => s.ticks));
    tbody.innerHTML = '';
    list.slice(0, 10).forEach(entry => {
      const tr = document.createElement('tr');
      const badges = [
        entry.ticks === minTicks ? '⚡' : '',
        entry.parts === minParts ? '🪶' : ''
      ].join('');
      tr.innerHTML = `
        <td>${escapeHtml(entry.player)} ${badges}</td>
        <td>${entry.ticks}t</td>
        <td>${entry.parts}p</td>
        <td><button class="remix-btn" style="padding:2px 7px; font-size:0.74rem;">▶ Remix</button></td>
      `;
      tr.querySelector('.remix-btn').onclick = () => {
        parts = E.parseSol(entry.sol, curGame);
        startSim(false);
      };
      tbody.appendChild(tr);
    });
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  async function loadAllLeaderboards() {
    try {
      const local = JSON.parse(localStorage.getItem(LS_SCORES) || '[]');
      mergeVerifiedScores(local);
    } catch (_) {}

    // 1. Local/Repo fallback JSON
    fetch('./contraption_leaderboard.json').then(r => r.ok ? r.json() : []).then(mergeVerifiedScores).catch(() => {});

    // 2. Live Public GitHub Gist
    fetch(`https://api.github.com/gists/${GIST_ID}`)
      .then(r => r.ok ? r.json() : null)
      .then(g => {
        const file = g && g.files && g.files['contraption_leaderboard.json'];
        if (file && file.content) mergeVerifiedScores(JSON.parse(file.content));
      }).catch(() => {});

    // 3. GitHub Verified Score Issues
    fetch(`https://api.github.com/repos/${REPO_SLUG}/issues?labels=verified-score&state=all&per_page=50`)
      .then(r => r.ok ? r.json() : [])
      .then(issues => {
        const parsed = [];
        for (const iss of issues) {
          const m = (iss.body || '').match(/```json\s*([\s\S]*?)```/);
          if (m) { try { parsed.push(JSON.parse(m[1])); } catch (_) {} }
        }
        mergeVerifiedScores(parsed);
      }).catch(() => {});

    // 4. Optional Google Sheets Apps Script Web App
    const sheetUrl = localStorage.getItem(LS_SHEET);
    if (sheetUrl) {
      document.getElementById('lb-source-tag').textContent = 'Live Gist + Sheets';
      fetch(sheetUrl).then(r => r.ok ? r.json() : []).then(mergeVerifiedScores).catch(() => {});
    }
  }

  document.getElementById('btn-submit-local').onclick = async () => {
    const check = E.simulate(curGame.id, curLevelIdx, parts);
    if (!check.solved) return;
    const player = (document.getElementById('player-name').value || 'Builder').trim().slice(0, 20);
    const entry = { game: curGame.id, level: curLevelIdx + 1, player, ticks: check.ticks, parts: check.partsCount, sol: check.sol };
    mergeVerifiedScores([entry]);
    try {
      const cur = JSON.parse(localStorage.getItem(LS_SCORES) || '[]');
      cur.push(entry);
      localStorage.setItem(LS_SCORES, JSON.stringify(cur));
    } catch (_) {}

    const sheetUrl = localStorage.getItem(LS_SHEET);
    if (sheetUrl) {
      fetch(sheetUrl, { method: 'POST', mode: 'no-cors', body: JSON.stringify(entry) }).catch(() => {});
    }
    document.getElementById('win-summary').textContent = sheetUrl
      ? '🎉 Saved & Posted to Google Spreadsheet!'
      : '🎉 Saved to Leaderboard! (Click "Verify on GitHub" to publish globally)';
  };

  document.getElementById('btn-submit-gh').onclick = () => {
    const check = E.simulate(curGame.id, curLevelIdx, parts);
    if (!check.solved) return;
    const player = (document.getElementById('player-name').value || 'Builder').trim().slice(0, 20);
    const url = buildShareUrl(check.sol, true);
    const payload = { game: curGame.id, level: curLevelIdx + 1, player, ticks: check.ticks, parts: check.partsCount, sol: check.sol };
    const title = `[SCORE] ${curGame.id} L${curLevelIdx + 1} - ${check.ticks}t ${check.partsCount}p by ${player}`;
    const body = `Automated URL Solution Verification Request:\n\nPlayable Replay: ${url}\n\n\`\`\`json\n${JSON.stringify(payload, null, 2)}\n\`\`\``;
    window.open(`https://github.com/${REPO_SLUG}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`, '_blank');
  };

  // Sheets Config Modal
  const modal = document.getElementById('sheets-modal');
  document.getElementById('btn-sheets-cfg').onclick = () => {
    document.getElementById('sheet-url-input').value = localStorage.getItem(LS_SHEET) || '';
    modal.showModal();
  };
  document.getElementById('btn-close-modal').onclick = () => modal.close();
  document.getElementById('btn-save-sheet').onclick = () => {
    const v = document.getElementById('sheet-url-input').value.trim();
    if (v) localStorage.setItem(LS_SHEET, v); else localStorage.removeItem(LS_SHEET);
    modal.close();
    loadAllLeaderboards();
  };

  // Main 60fps Canvas Loop
  function loop() {
    const lv = curGame.levels[curLevelIdx];
    if (isRunning && simState) {
      if (!simState.solved && !simState.dead && simState.tick < curGame.maxTicks) {
        curGame.step(simState, lv);
        updateRunBanner();
      }
      curGame.render(ctx, simState, lv, parts, true);
    } else {
      curGame.render(ctx, null, lv, parts, false);
    }
    requestAnimationFrame(loop);
  }

  // Expose Programmatic AI Interface on window.CONTRAPTION_AI
  window.CONTRAPTION_AI = {
    getSpec: () => E.getLevelSpec(curGame.id, curLevelIdx),
    trySol: (solStr, fast = true) => {
      parts = E.parseSol(solStr, curGame);
      startSim(fast);
      return lastEval;
    },
    autoSolve: (generations = 45) => {
      const rng = E.makeRng(42);
      let pop = null;
      for (let i = 0; i < generations; i++) pop = E.aiSolveStepGen(curGame.id, curLevelIdx, pop, rng);
      parts = pop[0].pts;
      startSim(true);
      return pop[0].res;
    }
  };

  // Boot from URL Query Parameters
  const qs = new URLSearchParams(window.location.search);
  const initGame = qs.get('game') || 'pulse';
  const initLvl = Math.max(1, Number(qs.get('level') || 1)) - 1;
  const initSol = qs.get('sol') || '';
  const shouldRun = Boolean(initSol) || qs.get('run') === '1';
  const isFast = qs.get('fast') === '1';

  loadAllLeaderboards();
  selectGame(initGame, initLvl, initSol, shouldRun, isFast);
  requestAnimationFrame(loop);
})();
