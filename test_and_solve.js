// Headless Test Suite, AI URL-Solver Benchmark & CLI Verifier for Contraption Labs
'use strict';
const fs = require('fs');
const path = require('path');
const Engine = require('./mechanics.js');

// CLI mode: node test_and_solve.js --verify "?game=orbit&level=1&sol=A:360,90"
if (process.argv[2] === '--verify') {
  const raw = process.argv[3] || '';
  const q = raw.includes('?') ? raw.slice(raw.indexOf('?')) : (raw.startsWith('game=') ? '?' + raw : raw);
  const params = new URLSearchParams(q);
  const game = params.get('game');
  const level = Math.max(1, Number(params.get('level') || 1)) - 1;
  const sol = params.get('sol') || '';
  const res = Engine.simulate(game, level, sol);
  console.log(JSON.stringify(res));
  process.exit(res.solved ? 0 : 1);
}

const t0 = Date.now();
let failures = 0;
const benchmarks = [];

for (const g of Engine.GAMES) {
  for (let li = 0; li < g.levels.length; li++) {
    const emptyRes = Engine.simulate(g.id, li, '');
    if (emptyRes.solved) {
      console.error(`[FAIL] ${g.id} L${li + 1} solved with EMPTY solution!`);
      failures++;
    }

    // Run generic AI URL evolutionary search (up to 45 generations, 3 restarts if needed)
    let best = null;
    const altSolutions = [];
    for (let seedTry = 0; seedTry < 3; seedTry++) {
      const rng = Engine.makeRng(1000 + li * 97 + seedTry * 7919 + g.id.charCodeAt(0) * 31);
      let pop = null;
      for (let gen = 0; gen < 55; gen++) {
        pop = Engine.aiSolveStepGen(g.id, li, pop, rng);
        for (const cand of pop) {
          if (cand.res.solved && !altSolutions.some(s => s.partsCount === cand.res.partsCount && Math.abs(s.ticks - cand.res.ticks) < 12)) {
            altSolutions.push(cand.res);
          }
        }
        if (pop[0].res.solved && gen > 12 && altSolutions.length >= 2) break;
      }
      if (!best || (pop[0].res.solved && !best.solved) || (pop[0].res.solved && pop[0].res.ticks < best.ticks)) {
        best = pop[0].res;
      }
      if (best.solved && altSolutions.length >= 2) break;
    }

    // Determinism check: re-simulate solely from URL string
    const replay = Engine.simulate(g.id, li, best.sol);
    if (replay.solved !== best.solved || replay.ticks !== best.ticks || replay.closestDist !== best.closestDist) {
      console.error(`[FAIL] Determinism mismatch on ${g.id} L${li + 1}:`, best, replay);
      failures++;
    }

    if (!best.solved) {
      console.log(`[UNSOLVED] ${g.id.padEnd(8)} L${li + 1} (${g.levels[li].title.padEnd(20)}) -> closestDist=${best.closestDist} pos=${JSON.stringify(best.finalPos)} sol=${best.sol}`);
      failures++;
    } else {
      console.log(`[SOLVED]   ${g.id.padEnd(8)} L${li + 1} (${g.levels[li].title.padEnd(20)}) -> ${String(best.ticks).padStart(3)} ticks | ${best.partsCount} parts | alts=${altSolutions.length} | sol=${best.sol}`);
      benchmarks.push({
        game: g.id,
        level: li + 1,
        player: 'URL-EvoBot',
        ticks: best.ticks,
        parts: best.partsCount,
        sol: best.sol,
        verifiedAt: '2026-12-16T00:00:00Z'
      });
    }
  }
}

console.log(`\nCompleted 27 levels in ${Date.now() - t0}ms | Failures: ${failures}`);
if (failures === 0) {
  fs.writeFileSync(path.join(__dirname, 'seed_solutions.json'), JSON.stringify(benchmarks, null, 2));
}
process.exit(failures ? 1 : 0);
