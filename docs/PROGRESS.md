# Molecular Evolution Simulator - Development Progress

**Last Updated:** 2026-01-03
**Server:** `npx serve -l 3333` (port 3333, since 3000 was in use)

---

## Completed Phases

### Phase 1: Foundation ✅
- `index.html` - Canvas and UI panel layout
- `css/styles.css` - Dark theme styling
- `js/config.js` - All configuration parameters
- `js/state.js` - Global state management
- `js/main.js` - Main simulation class with game loop
- `js/utils/math.js` - Vector operations, random functions
- `js/utils/spatial.js` - SpatialHash class for collision queries

### Phase 2: Core Entities ✅
- `js/core/genome.js` - Full genome system (nodes, links, motors, sensors, metabolism, social, HGT, viral susceptibility), mutation, crossover
- `js/core/agent.js` - Agent creation, body construction from genome
- `js/core/population.js` - Population management utilities
- `js/core/species.js` - Species tracking, color generation, genetic distance

### Phase 3: Basic Physics ✅
- `js/systems/physics.js` - Complete physics engine:
  - Spring force calculation (Hooke's law + damping)
  - Motor oscillation driving link target lengths
  - Collision detection via spatial hash
  - Boundary handling
  - Sensor updates
- `js/workers/physicsWorker.js` - Web Worker for parallel physics (created but not actively used yet)

### Phase 4: Basic Rendering ✅
- `js/rendering/renderer.js` - Main renderer with layer system, camera transforms
- `js/rendering/agentRenderer.js` - Agent drawing (nodes, links, motors, selection)
- `js/rendering/environmentRenderer.js` - Environment overlays, resource visualization

### Phase 5: Environment ✅
- `js/systems/environment.js` - Full environment system:
  - Resource grids (chemical_A, chemical_B, light, organic_matter)
  - Temperature cycles with sinusoidal variation
  - Viscosity effects based on temperature
  - Resource consumption and regeneration
  - Gradient calculation for chemotaxis
  - Toxic zones
  - Agent feeding/metabolism

### Phase 6: Basic Evolution ✅
- `js/systems/evolution.js` - Evolution system:
  - Fitness calculation (energy, survival, offspring, distance, cooperation, symbiosis, immunity)
  - Tournament selection
  - Asexual reproduction (clone + mutate)
  - Sexual reproduction (crossover + mutate)
  - Death processing with organic matter release
  - Population culling

### Phase 7: UI Basics ✅
- `js/ui/panels.js` - Reusable panel components
- `js/ui/controls.js` - Control handlers and keyboard shortcuts

### Phase 8: Competition ✅
- `js/systems/competition.js` - Resource competition, territorial behavior, combat, flee mechanics

### Phase 9: Cooperation ✅
- `js/systems/cooperation.js` - Kin detection, cooperative links, resource sharing, coordinated movement

### Phase 10: Symbiosis ✅
- `js/systems/symbiosis.js` - Cross-species bonds, benefit types (energy, protection, mobility, sensing, digestion)

### Phase 11: Plasmids and HGT ✅
- `js/core/plasmid.js` - Plasmid structure and operations
- `js/systems/hgt.js` - Horizontal gene transfer (conjugation, transformation)

### Phase 12: Viruses ✅
- `js/core/virus.js` - Virus structure and lifecycle stages
- `js/systems/viral.js` - Viral lifecycle (infection, lytic/lysogenic cycles, transduction)

### Phase 13-14: Immunity ✅
- `js/systems/immunity.js` - CRISPR immunity system, memory formation, inheritance

### Phase 15: Novel Genes ✅
- `js/utils/genetics.js` - Gene functionality evaluation, novel gene generation, gene application

### Phase 16: Advanced UI ✅
- `js/ui/graphs.js` - Population timeline, species diversity, fitness distribution, energy distribution charts

### Phase 17: Events and Catastrophes ✅
- `js/systems/events.js` - Event system with:
  - Temperature spikes/drops
  - Resource blooms/depletion
  - Viral outbreaks
  - Toxic blooms
  - Meteor strikes
  - Mutation waves

### Phase 18: Performance Optimization ✅
- `js/utils/performance.js` - Performance utilities:
  - ObjectPool for reusable objects
  - PerformanceMonitor for timing code sections
  - AdaptiveQuality for dynamic quality adjustment
  - BatchProcessor for batch operations
  - FrameRateLimiter
  - ArrayUtils for memory-efficient operations
  - Visibility culling functions

### Phase 19: Save/Load ✅
- `js/utils/history.js` - Complete save/load system:
  - SimulationSnapshot for history tracking
  - HistoryManager for population/fitness/species history
  - Full state serialization (agents, viruses, DNA fragments, environment)
  - Relationship preservation (cooperative links, symbiotic bonds)
  - AutoSaveManager with localStorage support
  - downloadSaveFile and loadSaveFile functions

### Phase 20: Polish ✅
- Parameter adjustment panel (mutation rate, reproduction threshold, catastrophe rate)
- Manual injection buttons (agents, viruses, resources, catastrophe)
- Keyboard shortcuts help panel
- Toast notification system
- UI improvements and styling

---

## File Structure (Complete)

```
molecular-evolution/
├── index.html
├── PROGRESS.md (this file)
├── css/
│   └── styles.css
├── js/
│   ├── main.js
│   ├── config.js
│   ├── state.js
│   ├── core/
│   │   ├── genome.js
│   │   ├── agent.js
│   │   ├── population.js
│   │   ├── species.js
│   │   ├── plasmid.js
│   │   └── virus.js
│   ├── systems/
│   │   ├── physics.js
│   │   ├── environment.js
│   │   ├── evolution.js
│   │   ├── competition.js
│   │   ├── cooperation.js
│   │   ├── symbiosis.js
│   │   ├── hgt.js
│   │   ├── viral.js
│   │   ├── immunity.js
│   │   └── events.js
│   ├── rendering/
│   │   ├── renderer.js
│   │   ├── agentRenderer.js
│   │   └── environmentRenderer.js
│   ├── ui/
│   │   ├── panels.js
│   │   ├── controls.js
│   │   └── graphs.js
│   ├── utils/
│   │   ├── math.js
│   │   ├── spatial.js
│   │   ├── genetics.js
│   │   ├── performance.js
│   │   └── history.js
│   └── workers/
│       └── physicsWorker.js
└── specs/
    └── molecular-evolution-spec.md
```

---

## How to Run

1. Start the server: `npx serve -l 3333` (or any available port)
2. Open http://localhost:3333/ in browser
3. Press Space or click Play to start the simulation

---

## Features

### Agents
- Soft-body physics with spring-mass-damper dynamics
- Genome-based body structure (nodes, links, motors, sensors)
- Metabolism and energy management
- Reproduction (asexual cloning, sexual crossover)
- Species identification via genetic markers

### Social Systems
- Kin recognition and cooperation
- Cooperative links for resource sharing
- Cross-species symbiotic bonds
- Territorial behavior and combat

### Genetic Systems
- Mutation during reproduction
- Horizontal gene transfer via plasmids
- Viral infection and gene transduction
- CRISPR-based adaptive immunity
- Novel gene generation and expression

### Environment
- Resource grids with regeneration
- Temperature cycles affecting metabolism
- Toxic zones
- Random events and catastrophes

### UI Features
- Real-time statistics and graphs
- Entity selection and inspection
- Adjustable parameters
- Save/load functionality
- Keyboard shortcuts

---

## Known Issues / Notes

- Physics Web Worker created but not integrated (main thread handles physics; scheduled for Sprint 4)
- Large populations (500+) may cause performance drops (hot-path optimization scheduled for Sprints 2 & 4)
- Auto-save uses localStorage (now uses compact v2.0.0 packed environment format)

---

## 100x Upgrade Progress

### Sprint 1 — Foundation Repair, Deterministic Kernel & Test Harness ✅
- **Deterministic PRNG:** Added `js/utils/rng.js` (serializable Mulberry32) and routed all 324 `Math.random()` call sites across `js/` through seeded `random()`.
- **Headless Engine:** Extracted DOM-free `SimulationEngine` (`js/engine/simEngine.js`) shared by browser `main.js` and Node tests/CLI, with clean module-level resets and mid-tick alive cache refresh after evolution steps.
- **P0/P1 Bug Fixes:**
  - Fixed 60×/sec Canvas `ctx.save()` leak and separated world-space overlays from screen-space HUD (clean microscope default).
  - Fixed live Status Tab UI updates (`updateUI()` in render loop + populated `value-resources` / `gauge-resources`).
  - Fixed `reset()` and `loadState()` killing `requestAnimationFrame` (`startLoop()` with single-loop guard).
  - Fixed `competition.js` reading `genome.social.aggression` (`undefined` → `NaN` velocities) and switched push/flee forces to `applyImpulseToAgent`.
  - Fixed duplicate `CONFIG.MAX_SPEED` (split into `PHYSICS_MAX_SPEED` and `SIM_MAX_SPEED`), duplicate `state.generation++`, O(N²) `calculateRarityBonus`, `+` speed hotkey cap, and added missing `toggle-predation` checkbox.
- **Lossless Save/Load v2.0.0:** Upgraded `js/utils/history.js` to preserve food, hotspots, corpses, seasons/weather, zones/barriers, `RingBuffer`/`Map` agent state, exact body physics, and RNG state for bit-exact post-load continuation.
- **Automated Verification:** Added zero-dependency `package.json`, `scripts/check-syntax.js`, `tests/*.test.js` (`node --test`), and headless Chrome CDP `scripts/browser-smoke.js`.

### Sprint 2 — Anisotropic Hydrodynamics, Sensorimotor Control & Closed-Loop Molecular Ecology ✅
- **Physically Grounded Fluid Motility (`js/systems/physics.js`):** Replaced isotropic mass-proportional drag (which violated Purcell's Scallop Theorem) with slender-body anisotropic link drag (`c_normal > c_tangent`), evolvable `fin_drag` & `drag_asymmetry`, surface-area + quadratic node drag, and zero-allocation scalar inner loops. Verified passive 0-motor blobs stay stationary (`< 3 px`), while bilateral swimmers cruise `185 px` in 500 ticks.
- **Closed-Loop Sensorimotor Steering & Quorum Sensing (`js/systems/physics.js`, `js/systems/environment.js`):** Fixed broken `chemical` gradient lookup, added a diffusing `Float32Array` pheromone `signalGrid`, and wired directional vectors from all 7 sensor types into motor kinesis & chemotactic steering.
- **Primordial-to-Complex Emergence (`js/core/genome.js`, `js/core/population.js`, `js/engine/simEngine.js`):** Added `generatePrimordialGenome()` (3-node lower-order proto-cells, 0 sensors, 0 CRISPR memories, 3 founder clades, seeded ancestral plasmids) plus `computeOrderMetrics()` tracking structural complexity, sensor-motor coupling, motility, trophic entropy, immunity, and composite `orderIndex` (climbing ~3× over 5,000 ticks).
- **Revived & Wired All Dormant Biology:**
  - Fixed newborn teleportation bug in `asexualReproduction` & `sexualReproduction` so kin colonies and spatial clades emerge naturally.
  - Fixed `virus.js` missing `state` import (hidden since day 1), fixed `viral.js` `dt` scaling & `MAX_VIRUSES` burst cap, and connected `viral.js` ↔ 4-layer `immunity.js` (`checkImmunity`, `formCRISPRMemoryFromEncounter`, `inheritImmunity`).
  - Wired `releaseDNAFragments` on death + calibrated `hgt.js` conjugation & free-DNA transformation.
  - Fixed `symbiosis.js` schema mismatch (`symbiosis.willingness`, clade check, `applyImpulseToAgent` tethering) and `cooperation.js` / `predation.js` soft-body impulses.
  - Wired previously orphaned `metapopulation.js`, `coevolution.js` (Red Queen sex bonus), `epistasis.js`, `population-genetics.js`, `immunityRenderer.js`, and `plasmidRenderer.js`; pruned dead legacy UI stubs (`controls.js`, `panels.js`).
- **Verification:** Added `tests/physics-motility.test.js` and `tests/emergence-ecology.test.js` (12/12 passing + headless Chrome smoke test passing).

### Sprint 3 — Interactive Scientific Lab UI: Phylogeny, Experiment Presets & Genome Lab ✅
- **Phylogeny & Muller Plot (`js/core/phylogeny.js`, `js/ui/phylogenyView.js`):** Real-time clade ancestry tracking, speciation event logging, lossless save/load persistence, stacked Muller clade-wave visualization, and live **Emergent Order Trajectory** chart (Order Index, Swim Speed, Sensorimotor Coupling).
- **Curated Scientific Scenarios (`js/scenarios/presets.js`):** Added 5 isolated experiment presets (*Primordial Soup*, *Red Queen Viral Arms Race*, *Archipelago Allopatric Speciation*, *Trophic Cascade & Predation*, *Toxin Crisis & Plasmid Rescue*) with clean baseline config reset and seed input in the Control tab.
- **Genome Lab & Lab Telemetry (`index.html`, `css/styles.css`, `js/main.js`):** Added live Emergent Order & Population Genetics stats in Status tab, upgraded Selected Agent inspector with live speed/coupling/CRISPR/plasmid telemetry + interactive **Clone**, **Mutate**, and **Follow** camera actions, added View-tab overlay quick-toggles, wired `evolutionStatsPanel.js`, and added one-click **CSV / JSON Telemetry Export**.
- **Verification:** Added `tests/sprint3-lab.test.js` and expanded `scripts/browser-smoke.js` (14/14 passing + headless Chrome Lab UI smoke green).

### Sprint 4 — Performance Engine, Headless CLI Experiment Runner & Deployment Readiness ✅
- **Hot-Path Performance (~2× Speedup, >1,000 UPS):**
  - Rewrote `js/utils/spatial.js` with packed 32-bit integer cell keys, plain per-cell arrays, and zero-allocation half-space collision pair iteration (eliminating ~10k string allocations & UUID pair-key sorts per tick).
  - Fixed unbounded `state.nutrients` accumulation in `js/systems/corpse.js` (bounded pool with organic-matter grid recycling + fast squared-distance absorption + deterministic reset & v2.0.0 save/load).
- **Headless CLI Experiment Runner (`cli/run-experiment.js`, `npm run sim`):** Supports single runs, multi-seed sweeps, `--scenario all`, formatted emergent-order summary tables, CSV/JSON telemetry exports, and browser-loadable v2.0.0 snapshot exports.
- **Deployment & Verification:** Added `vercel.json`, `tests/sprint4-cli-perf.test.js`, updated `README.md`, and verified all 16 automated tests + lint + headless Chrome smoke test.

---

## Keyboard Shortcuts

- `Space` - Play/Pause
- `+/-` - Speed up/down
- `Ctrl+R` - Reset simulation
- `Mouse wheel` - Zoom
- `Click + Drag` - Pan camera
- `Click` - Select agent

---

## Development Complete

All 20 phases have been implemented. The simulator is fully functional with:
- Evolutionary dynamics
- Social behaviors (cooperation, symbiosis, competition)
- Genetic mechanisms (HGT, viruses, immunity)
- Environmental events
- Full save/load support
- Interactive UI with real-time graphs
