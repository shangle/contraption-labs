# Contraption Labs — 9 Emergent Social Game Prototypes

Inspired by Colin Northway & Andy Moore's GDC postmortem (*The Design & Business Behind The Original Fantastic Contraption*), **Contraption Labs** explores **9 distinct non-vehicle game mechanics** built around *Fantastic Contraption*'s core principles:

1. **Less is More:** Strictly **3 primitives** per game—complexity emerges from combination, not bloated menus.
2. **Build the Active System, Not Static Ramps:** Assemble living organisms, orbital fields, cellular spores, drone swarms, phased wave arrays, Braitenberg brains, phase-change boilers, spell rings, or counterweight trebuchets—then press **Play**.
3. **Mental Models & Fusing Over Failing:** Zero "Invalid Placement!" popups; nearby joints auto-fuse, midpoints auto-pivot, and messy inputs always simulate.
4. **Pride-Based Social Virality (URL-Encoded Contraptions):** Every solution lives directly in a human- and AI-readable URL (`?game=sling&level=1&sol=R:105,310,255,230;W:255,230;S:105,310,120,385&run=1`).
5. **AI-Playable by URL:** Navigating to `?game=<id>&level=<n>&sol=<DSL>&run=1` deterministically evaluates the solution on load, updating `document.title`, `#ai-telemetry`, and `window.CONTRAPTION_AI`.

## Headless Verification & AI Solver CLI

```bash
# Run evolutionary AI URL solver across all 9 mechanics x 3 levels (27 levels)
node test_and_solve.js

# Verify any single URL solution deterministically
node test_and_solve.js --verify "?game=sling&level=1&sol=R:105,310,255,230;W:255,230;S:105,310,120,385"
```
