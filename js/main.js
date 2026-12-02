/**
 * Main entry point for the Molecular Evolution Simulator
 * Handles initialization, game loop, and UI event bindings
 */

import { CONFIG } from './config.js';
import { state, updateStats, addAgent } from './state.js';
import { SimulationEngine } from './engine/simEngine.js';

// Core modules
import { generateRandomGenome, cloneGenome, mutateGenome } from './core/genome.js';
import { createAgent } from './core/agent.js';
import { getPhylogenyData } from './core/phylogeny.js';
import { getScenario } from './scenarios/presets.js';

// Systems (manual event injection only; tick loop is owned by SimulationEngine)
import { triggerEvent, EVENT_TYPES, triggerCatastrophe } from './systems/events.js';

// Rendering
import { createRenderer } from './rendering/renderer.js';
import { getAgentColor } from './rendering/agentRenderer.js';
import * as EvolutionaryViz from './rendering/evolutionaryVisualizationManager.js';

// UI
import { initGraphs, updateGraphs } from './ui/graphs.js';
import {
    renderEmergentOrderChart,
    renderMullerPlot,
    exportTelemetryCSV,
    buildTelemetryJSON
} from './ui/phylogenyView.js';
import { calculateEvolutionaryStats } from './ui/evolutionStatsPanel.js';

// Performance
import { AdaptiveQuality } from './utils/performance.js';

// History and Save/Load
import { HistoryManager, downloadSaveFile, loadSaveFile, AutoSaveManager } from './utils/history.js';
import { random } from './utils/rng.js';

/**
 * Main simulation class
 */
class Simulation {
    constructor() {
        this.canvas = null;
        this.ctx = null;
        this.renderer = null;
        this.engine = null;
        this.spatialHash = null;
        this.rafId = null;
        this.lastTime = 0;
        this.accumulator = 0;
        this.frameCount = 0;
        this.fpsTime = 0;
        this.graphRenderers = null;
        this.adaptiveQuality = new AdaptiveQuality();
        this.graphUpdateCounter = 0;
        this.uiUpdateCounter = 0;
        this.historyManager = new HistoryManager();
        this.autoSaveManager = new AutoSaveManager(5); // Auto-save every 5 minutes
        this.turboMode = false;
        this.followSelected = false;
        this.framesSinceRender = 0;
        this.updateCount = 0;

        // Bind methods
        this.loop = this.loop.bind(this);
        this.handleResize = this.handleResize.bind(this);
    }

    /**
     * Initialize the simulation
     */
    async init() {
        console.log('Initializing Molecular Evolution Simulator...');

        // Get canvas
        this.canvas = document.getElementById('simulation-canvas');
        if (!this.canvas) {
            throw new Error('Canvas element not found');
        }
        this.ctx = this.canvas.getContext('2d');

        // Set up canvas size
        this.handleResize();
        window.addEventListener('resize', this.handleResize);

        // Create renderer
        this.renderer = createRenderer(this.canvas);

        // Initialize deterministic headless simulation engine
        this.engine = new SimulationEngine({
            seed: CONFIG.DEFAULT_SEED,
            onHistoryTick: () => {
                this.historyManager.update();
            }
        });
        this.engine.init();
        this.spatialHash = this.engine.spatialHash;

        // Set up UI event listeners
        this.setupUIListeners();

        // Set up input handlers
        this.setupInputHandlers();

        // Initialize graphs
        this.graphRenderers = initGraphs();

        // Initialize evolutionary visualizations (clean microscope view by default)
        EvolutionaryViz.initializeEvolutionaryVisualizations();

        // Mark as running
        state.running = true;
        state.paused = true;

        console.log(`Simulation initialized (seed=${this.engine.seed}, agents=${state.agents.length})`);

        // Update UI & initial charts
        this.updateUI();
        this.updateLabCharts();

        // Start the loop
        this.startLoop();
    }

    /**
     * Ensure a single requestAnimationFrame loop is active
     */
    startLoop() {
        if (this.rafId !== null) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
        }
        state.running = true;
        this.lastTime = performance.now();
        this.rafId = requestAnimationFrame(this.loop);
    }

    /**
     * Handle window resize
     */
    handleResize() {
        const container = document.getElementById('simulation-container');
        if (container) {
            this.canvas.width = container.clientWidth;
            this.canvas.height = container.clientHeight;
        }
        // Update renderer if it exists
        if (this.renderer) {
            this.renderer.handleResize();
            this.renderer.setLayerVisible('grid', CONFIG.DEBUG_DRAW_SPATIAL_GRID);
        }
    }

    /**
     * Main game loop
     */
    loop(currentTime) {
        if (!state.running) return;

        // Calculate delta time
        const deltaTime = currentTime - this.lastTime;
        this.lastTime = currentTime;

        // Update FPS counter
        this.frameCount++;
        this.fpsTime += deltaTime;
        if (this.fpsTime >= 1000) {
            state.fps = Math.round(this.frameCount * 1000 / this.fpsTime);
            this.frameCount = 0;
            this.fpsTime = 0;
            document.getElementById('fps-count').textContent = state.fps;

            // Show updates per second in turbo mode
            if (this.turboMode) {
                document.getElementById('ups-count').textContent = this.updateCount;
            }
            this.updateCount = 0;

            // Update adaptive quality based on FPS
            this.adaptiveQuality.update(state.fps);
        }

        // Update simulation if not paused
        if (!state.paused) {
            this.accumulator += deltaTime * state.speed;

            // Fixed timestep updates
            const fixedDt = CONFIG.DT * 1000; // Convert to ms

            // In turbo mode, allow more updates per frame
            const maxUpdatesPerFrame = this.turboMode ? 50 : 10;
            let updates = 0;

            while (this.accumulator >= fixedDt && updates < maxUpdatesPerFrame) {
                this.update(CONFIG.DT);
                this.accumulator -= fixedDt;
                this.updateCount++;
                updates++;
            }

            // Prevent accumulator from growing too large
            if (this.accumulator > fixedDt * maxUpdatesPerFrame) {
                this.accumulator = fixedDt * maxUpdatesPerFrame;
            }
        }

        // Render based on mode
        this.framesSinceRender++;
        const renderInterval = this.turboMode ? CONFIG.TURBO_RENDER_INTERVAL : 1;

        if (this.framesSinceRender >= renderInterval) {
            this.render();
            this.framesSinceRender = 0;
        }

        // Continue loop
        this.rafId = requestAnimationFrame(this.loop);
    }

    /**
     * Update simulation state (delegates deterministic core step to SimulationEngine)
     */
    update(dt) {
        this.engine.step(dt);

        // Update evolutionary visualizations (canvas-only overlays)
        EvolutionaryViz.updateEvolutionaryVisualizations();

        // Check for auto-save
        if (this.autoSaveManager.checkAutoSave()) {
            this.autoSaveManager.performAutoSave();
        }
    }

    /**
     * Render the simulation
     */
    render() {
        // Smooth camera tracking when Follow Selected is active
        if (this.followSelected && state.selectedEntity && state.selectedEntity.alive) {
            state.camera.x += (state.selectedEntity.position.x - state.camera.x) * 0.15;
            state.camera.y += (state.selectedEntity.position.y - state.camera.y) * 0.15;
        } else if (this.followSelected && (!state.selectedEntity || !state.selectedEntity.alive)) {
            this.followSelected = false;
        }

        // Use the renderer module
        this.renderer.render();

        // Render world-space evolutionary overlays (applyCameraTransform already calls ctx.save())
        this.renderer.applyCameraTransform();
        EvolutionaryViz.renderEvolutionaryVisualizations(this.ctx);
        this.ctx.restore();

        // Render screen-space evolutionary HUD outside camera transform
        EvolutionaryViz.renderEvolutionaryHUD(this.ctx);

        // Update live Status/Environment/Population UI smoothly (~4x/sec at 60fps)
        this.uiUpdateCounter++;
        const uiInterval = this.turboMode ? 2 : 15;
        if (this.uiUpdateCounter >= uiInterval) {
            this.uiUpdateCounter = 0;
            this.updateUI();
            this.updateSelectedPanel();
        }

        // Update graphs & Emergence/Phylogeny charts periodically
        this.graphUpdateCounter++;
        const graphInterval = this.turboMode ? CONFIG.TURBO_GRAPH_INTERVAL : 60;
        if (this.graphUpdateCounter >= graphInterval) {
            this.graphUpdateCounter = 0;
            updateGraphs(this.graphRenderers);
            this.updateLabCharts();
        }
    }

    /**
     * Update Emergent Order Trajectory & Phylogenetic Muller Plot canvases
     */
    updateLabCharts() {
        const orderCanvas = document.getElementById('graph-emergent-order');
        if (orderCanvas && this.engine) {
            renderEmergentOrderChart(orderCanvas, this.engine.emergenceHistory);
        }
        const mullerCanvas = document.getElementById('graph-muller-plot');
        if (mullerCanvas) {
            renderMullerPlot(mullerCanvas, getPhylogenyData());
        }
    }

    /**
     * Set up UI event listeners
     */
    setupUIListeners() {
        // Play/Pause button
        const playPauseBtn = document.getElementById('btn-play-pause');
        playPauseBtn?.addEventListener('click', () => {
            state.paused = !state.paused;
            this.updatePlayPauseButton();
        });

        // Step button
        const stepBtn = document.getElementById('btn-step');
        stepBtn?.addEventListener('click', () => {
            if (state.paused) {
                this.update(CONFIG.DT);
                this.render();
                this.updateUI();
            }
        });

        // Speed slider
        const speedSlider = document.getElementById('speed-slider');
        const speedValue = document.getElementById('speed-value');
        speedSlider?.addEventListener('input', (e) => {
            state.speed = parseFloat(e.target.value);
            speedValue.textContent = state.speed + 'x';
        });

        // Turbo mode button
        const turboBtn = document.getElementById('btn-turbo');
        turboBtn?.addEventListener('click', () => {
            this.turboMode = !this.turboMode;
            turboBtn.classList.toggle('active', this.turboMode);
            document.getElementById('ups-display').style.display = this.turboMode ? '' : 'none';

            // Auto-set high speed in turbo mode
            if (this.turboMode && state.speed < 8) {
                state.speed = 16;
                speedSlider.value = 16;
                speedValue.textContent = '16x';
            }
        });

        // Toggle panel button in overlay controls
        const togglePanelBtn = document.getElementById('btn-toggle-panel');
        togglePanelBtn?.addEventListener('click', () => {
            this.togglePanelVisibility();
        });

        // Panel toggle button on panel edge
        this.setupPanelToggle();

        // Collapse/Expand controls functionality
        this.setupControlsCollapse();

        // Overlay select
        const overlaySelect = document.getElementById('overlay-select');
        overlaySelect?.addEventListener('change', (e) => {
            state.overlayMode = e.target.value;
        });

        // Color mode select
        const colorModeSelect = document.getElementById('color-mode-select');
        colorModeSelect?.addEventListener('change', (e) => {
            state.agentColorMode = e.target.value;
        });

        // Reset button
        const resetBtn = document.getElementById('btn-reset');
        resetBtn?.addEventListener('click', () => {
            this.reset();
        });

        // Save button
        const saveBtn = document.getElementById('btn-save');
        saveBtn?.addEventListener('click', () => {
            this.saveState();
        });

        // Load button
        const loadBtn = document.getElementById('btn-load');
        loadBtn?.addEventListener('click', () => {
            document.getElementById('file-input')?.click();
        });

        // File input
        const fileInput = document.getElementById('file-input');
        fileInput?.addEventListener('change', (e) => {
            this.loadState(e.target.files[0]);
        });

        // Injection buttons
        document.getElementById('btn-inject-agents')?.addEventListener('click', () => {
            this.injectAgents(10);
        });

        document.getElementById('btn-inject-virus')?.addEventListener('click', () => {
            triggerEvent(EVENT_TYPES.VIRAL_OUTBREAK, { virusCount: 20 });
            this.showToast('Viral outbreak triggered!', 'warning');
        });

        document.getElementById('btn-inject-resources')?.addEventListener('click', () => {
            triggerEvent(EVENT_TYPES.RESOURCE_BLOOM);
            this.showToast('Resource bloom triggered!');
        });

        document.getElementById('btn-inject-catastrophe')?.addEventListener('click', () => {
            triggerCatastrophe(1);
            this.showToast('Catastrophe triggered!', 'error');
        });

        // Parameter sliders
        this.setupParameterSliders();

        // Environment controls
        this.setupEnvironmentControls();

        // Feature toggles
        this.setupFeatureToggles();

        // Tab navigation
        this.setupTabNavigation();

        // Collapsible panels
        this.setupCollapsiblePanels();

        // Season/weather controls
        this.setupSeasonWeatherControls();

        // Sprint 3 Scientific Lab controls (Scenarios, Seed, Overlays, Telemetry Export)
        this.setupLabControls();
    }

    /**
     * Wire Scientific Lab UI: Experiment Presets, Overlay Quick-Toggles, and Telemetry Export
     */
    setupLabControls() {
        const scenarioSelect = document.getElementById('scenario-select');
        const seedInput = document.getElementById('seed-input');
        const descEl = document.getElementById('scenario-description');
        const launchBtn = document.getElementById('btn-launch-scenario');

        scenarioSelect?.addEventListener('change', (e) => {
            const preset = getScenario(e.target.value);
            if (descEl) descEl.textContent = preset.description;
            if (seedInput) seedInput.value = preset.defaultSeed;
        });

        launchBtn?.addEventListener('click', () => {
            const scenarioId = scenarioSelect?.value || 'primordial-soup';
            const seed = parseInt(seedInput?.value, 10) || getScenario(scenarioId).defaultSeed;
            this.launchScenario(scenarioId, seed);
        });

        // Overlay quick-toggle buttons in View tab
        const overlayBindings = [
            { id: 'btn-viz-metapop', mode: EvolutionaryViz.VISUALIZATION_MODES.METAPOPULATION },
            { id: 'btn-viz-displace', mode: EvolutionaryViz.VISUALIZATION_MODES.CHARACTER_DISPLACEMENT },
            { id: 'btn-viz-niche', mode: EvolutionaryViz.VISUALIZATION_MODES.NICHE_CONSTRUCTION }
        ];
        for (const item of overlayBindings) {
            const btn = document.getElementById(item.id);
            btn?.addEventListener('click', () => {
                const res = EvolutionaryViz.toggleVisualization(item.mode);
                btn.classList.toggle('active', res.active);
            });
        }
        const hudBtn = document.getElementById('btn-viz-hud');
        hudBtn?.addEventListener('click', () => {
            const res = EvolutionaryViz.toggleStatistics();
            hudBtn.classList.toggle('active', res.statisticsVisible);
        });

        // Telemetry CSV & JSON export buttons
        document.getElementById('btn-export-csv')?.addEventListener('click', () => {
            this.exportTelemetry('csv');
        });
        document.getElementById('btn-export-json')?.addEventListener('click', () => {
            this.exportTelemetry('json');
        });
    }

    /**
     * Launch a curated scientific experiment preset with deterministic seed
     */
    launchScenario(scenarioId, seed) {
        const preset = getScenario(scenarioId);
        this.reset({ scenario: preset.id, seed });
        this.syncSlidersFromConfig();
        state.paused = false;
        this.updatePlayPauseButton();
        this.showToast(`Launched: ${preset.name} (seed ${this.engine.seed})`);
    }

    /**
     * Keep UI parameter sliders & feature toggles synchronized with CONFIG
     */
    syncSlidersFromConfig() {
        const pairs = [
            ['param-mutation-rate', 'value-mutation-rate', CONFIG.BASE_MUTATION_RATE],
            ['param-reproduction', 'value-reproduction', CONFIG.REPRODUCTION_ENERGY_THRESHOLD],
            ['param-catastrophe', 'value-catastrophe', CONFIG.CATASTROPHE_CHANCE],
            ['param-season-length', 'value-season-length', CONFIG.SEASON_LENGTH]
        ];
        for (const [sliderId, valId, val] of pairs) {
            const slider = document.getElementById(sliderId);
            const label = document.getElementById(valId);
            if (slider) slider.value = val;
            if (label) label.textContent = val;
        }
        const toggleMap = [
            ['toggle-viruses', CONFIG.ENABLE_VIRUSES],
            ['toggle-hgt', CONFIG.ENABLE_HGT],
            ['toggle-cooperation', CONFIG.ENABLE_COOPERATION],
            ['toggle-competition', CONFIG.ENABLE_COMPETITION],
            ['toggle-symbiosis', CONFIG.ENABLE_SYMBIOSIS],
            ['toggle-immunity', CONFIG.ENABLE_IMMUNITY],
            ['toggle-catastrophes', CONFIG.ENABLE_CATASTROPHES],
            ['toggle-mutations', CONFIG.ENABLE_MUTATIONS],
            ['toggle-predation', CONFIG.ENABLE_PREDATION],
            ['toggle-seasons', CONFIG.ENABLE_SEASONS],
            ['toggle-weather', CONFIG.ENABLE_WEATHER]
        ];
        for (const [id, checked] of toggleMap) {
            const el = document.getElementById(id);
            if (el) el.checked = !!checked;
        }
    }

    /**
     * Download CSV or JSON scientific telemetry report
     */
    exportTelemetry(format = 'csv') {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const scenario = this.engine?.scenarioId || 'sim';
        let content, mime, ext;
        if (format === 'json') {
            const payload = buildTelemetryJSON(this.engine);
            payload.evolutionaryStats = calculateEvolutionaryStats(state.agents, state.environment);
            content = JSON.stringify(payload, null, 2);
            mime = 'application/json';
            ext = 'json';
        } else {
            content = exportTelemetryCSV(this.engine?.emergenceHistory || []);
            mime = 'text/csv';
            ext = 'csv';
        }
        const blob = new Blob([content], { type: mime });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `molevo-${scenario}-seed${this.engine?.seed || 0}-${stamp}.${ext}`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        this.showToast(`Exported ${ext.toUpperCase()} telemetry!`);
    }

    /**
     * Clone or mutate-spawn the currently selected organism in Genome Lab
     */
    spawnFromSelected(mutate = false) {
        const src = state.selectedEntity;
        if (!src || !src.genome) return null;
        const genome = cloneGenome(src.genome);
        if (mutate) {
            mutateGenome(genome);
        }
        const angle = random() * Math.PI * 2;
        const x = Math.max(12, Math.min(CONFIG.WORLD_WIDTH - 12, src.position.x + Math.cos(angle) * 26));
        const y = Math.max(12, Math.min(CONFIG.WORLD_HEIGHT - 12, src.position.y + Math.sin(angle) * 26));
        const spawned = createAgent(genome, { position: { x, y } });
        spawned.energy = Math.max(60, src.energy * 0.8);
        addAgent(spawned);
        this.spatialHash.insert(spawned);
        this.updateUI();
        this.showToast(mutate ? 'Mutated offspring spawned!' : 'Organism cloned!');
        return spawned;
    }

    /**
     * Set up parameter adjustment sliders
     */
    setupParameterSliders() {
        const mutationSlider = document.getElementById('param-mutation-rate');
        const reproSlider = document.getElementById('param-reproduction');
        const catastropheSlider = document.getElementById('param-catastrophe');

        mutationSlider?.addEventListener('input', (e) => {
            CONFIG.BASE_MUTATION_RATE = parseFloat(e.target.value);
            document.getElementById('value-mutation-rate').textContent = e.target.value;
        });

        reproSlider?.addEventListener('input', (e) => {
            CONFIG.REPRODUCTION_ENERGY_THRESHOLD = parseFloat(e.target.value);
            document.getElementById('value-reproduction').textContent = e.target.value;
        });

        catastropheSlider?.addEventListener('input', (e) => {
            CONFIG.CATASTROPHE_CHANCE = parseFloat(e.target.value);
            document.getElementById('value-catastrophe').textContent = e.target.value;
        });

        // Initialize slider values from config
        if (mutationSlider) {
            mutationSlider.value = CONFIG.BASE_MUTATION_RATE;
            document.getElementById('value-mutation-rate').textContent = CONFIG.BASE_MUTATION_RATE;
        }
        if (reproSlider) {
            reproSlider.value = CONFIG.REPRODUCTION_ENERGY_THRESHOLD;
            document.getElementById('value-reproduction').textContent = CONFIG.REPRODUCTION_ENERGY_THRESHOLD;
        }
        if (catastropheSlider) {
            catastropheSlider.value = CONFIG.CATASTROPHE_CHANCE;
            document.getElementById('value-catastrophe').textContent = CONFIG.CATASTROPHE_CHANCE;
        }
    }

    /**
     * Set up environment control sliders
     */
    setupEnvironmentControls() {
        const tempSlider = document.getElementById('env-temperature');
        const viscSlider = document.getElementById('env-viscosity');
        const resSlider = document.getElementById('env-resources');

        tempSlider?.addEventListener('input', (e) => {
            const val = parseFloat(e.target.value);
            if (state.environment) {
                state.environment.temperature = val;
            }
            document.getElementById('value-env-temperature').textContent = val.toFixed(2);
        });

        viscSlider?.addEventListener('input', (e) => {
            const val = parseFloat(e.target.value);
            if (state.environment) {
                state.environment.viscosity = val;
            }
            document.getElementById('value-env-viscosity').textContent = val.toFixed(2);
        });

        resSlider?.addEventListener('input', (e) => {
            const val = parseFloat(e.target.value);
            CONFIG.RESOURCE_REGEN_BASE = val;
            document.getElementById('value-env-resources').textContent = val.toFixed(3);
        });

        // Initialize values from current state
        if (state.environment) {
            tempSlider.value = state.environment.temperature;
            document.getElementById('value-env-temperature').textContent = state.environment.temperature.toFixed(2);
            viscSlider.value = state.environment.viscosity;
            document.getElementById('value-env-viscosity').textContent = state.environment.viscosity.toFixed(2);
        }
        resSlider.value = CONFIG.RESOURCE_REGEN_BASE;
        document.getElementById('value-env-resources').textContent = CONFIG.RESOURCE_REGEN_BASE.toFixed(3);
    }

    /**
     * Set up feature toggle checkboxes
     */
    setupFeatureToggles() {
        const toggles = [
            { id: 'toggle-viruses', config: 'ENABLE_VIRUSES' },
            { id: 'toggle-hgt', config: 'ENABLE_HGT' },
            { id: 'toggle-cooperation', config: 'ENABLE_COOPERATION' },
            { id: 'toggle-competition', config: 'ENABLE_COMPETITION' },
            { id: 'toggle-symbiosis', config: 'ENABLE_SYMBIOSIS' },
            { id: 'toggle-immunity', config: 'ENABLE_IMMUNITY' },
            { id: 'toggle-catastrophes', config: 'ENABLE_CATASTROPHES' },
            { id: 'toggle-mutations', config: 'ENABLE_MUTATIONS' },
            { id: 'toggle-predation', config: 'ENABLE_PREDATION' }
        ];

        for (const toggle of toggles) {
            const checkbox = document.getElementById(toggle.id);
            if (!checkbox) continue;

            // Set initial state from config
            checkbox.checked = CONFIG[toggle.config];

            // Add change listener
            checkbox.addEventListener('change', (e) => {
                CONFIG[toggle.config] = e.target.checked;
                this.showToast(`${toggle.config.replace('ENABLE_', '')} ${e.target.checked ? 'enabled' : 'disabled'}`);
            });
        }
    }

    /**
     * Set up tab navigation
     */
    setupTabNavigation() {
        const tabButtons = document.querySelectorAll('.tab-btn');
        const tabContents = document.querySelectorAll('.tab-content');

        tabButtons.forEach(btn => {
            btn.addEventListener('click', () => {
                const targetTab = btn.dataset.tab;

                // Update button states
                tabButtons.forEach(b => b.classList.remove('active'));
                btn.classList.add('active');

                // Update content visibility
                tabContents.forEach(content => {
                    content.classList.remove('active');
                    if (content.id === `tab-${targetTab}`) {
                        content.classList.add('active');
                    }
                });
            });
        });
    }

    /**
     * Set up collapsible panel functionality
     */
    setupCollapsiblePanels() {
        const headers = document.querySelectorAll('.panel.collapsible .panel-header');

        headers.forEach(header => {
            header.addEventListener('click', () => {
                const panel = header.closest('.panel.collapsible');
                const icon = header.querySelector('.collapse-icon');

                panel.classList.toggle('collapsed');

                // Update icon
                if (panel.classList.contains('collapsed')) {
                    icon.textContent = '+';
                } else {
                    icon.textContent = '-';
                }
            });
        });
    }

    /**
     * Set up season and weather controls
     */
    setupSeasonWeatherControls() {
        const seasonToggle = document.getElementById('toggle-seasons');
        const weatherToggle = document.getElementById('toggle-weather');
        const seasonLengthSlider = document.getElementById('param-season-length');

        seasonToggle?.addEventListener('change', (e) => {
            CONFIG.ENABLE_SEASONS = e.target.checked;
            this.showToast(`Seasons ${e.target.checked ? 'enabled' : 'disabled'}`);
        });

        weatherToggle?.addEventListener('change', (e) => {
            CONFIG.ENABLE_WEATHER = e.target.checked;
            this.showToast(`Weather ${e.target.checked ? 'enabled' : 'disabled'}`);
        });

        seasonLengthSlider?.addEventListener('input', (e) => {
            CONFIG.SEASON_LENGTH = parseInt(e.target.value);
            document.getElementById('value-season-length').textContent = e.target.value;
        });

        // Initialize values
        if (seasonToggle) seasonToggle.checked = CONFIG.ENABLE_SEASONS;
        if (weatherToggle) weatherToggle.checked = CONFIG.ENABLE_WEATHER;
        if (seasonLengthSlider) {
            seasonLengthSlider.value = CONFIG.SEASON_LENGTH;
            document.getElementById('value-season-length').textContent = CONFIG.SEASON_LENGTH;
        }
    }

    /**
     * Inject new agents into the simulation
     */
    injectAgents(count) {
        for (let i = 0; i < count; i++) {
            const genome = generateRandomGenome();
            const agent = createAgent(genome, {
                position: {
                    x: random() * CONFIG.WORLD_WIDTH,
                    y: random() * CONFIG.WORLD_HEIGHT
                }
            });
            addAgent(agent);  // Use indexed helper for O(1) lookups
            this.spatialHash.insert(agent);
        }
        this.showToast(`Added ${count} agents!`);
    }

    /**
     * Set up input handlers for canvas interaction
     */
    setupInputHandlers() {
        let isDragging = false;
        let lastMouseX = 0;
        let lastMouseY = 0;

        // Mouse down
        this.canvas.addEventListener('mousedown', (e) => {
            if (e.button === 0) { // Left click
                isDragging = true;
                lastMouseX = e.clientX;
                lastMouseY = e.clientY;

                // Check for entity selection
                const worldPos = this.screenToWorld(e.clientX, e.clientY);
                this.selectEntityAt(worldPos.x, worldPos.y);
            }
        });

        // Mouse move
        this.canvas.addEventListener('mousemove', (e) => {
            if (isDragging) {
                const dx = e.clientX - lastMouseX;
                const dy = e.clientY - lastMouseY;

                state.camera.x -= dx / state.camera.zoom;
                state.camera.y -= dy / state.camera.zoom;

                lastMouseX = e.clientX;
                lastMouseY = e.clientY;
            } else {
                // Handle hover tooltip
                this.updateHoverTooltip(e);
            }
        });

        // Mouse up
        this.canvas.addEventListener('mouseup', () => {
            isDragging = false;
        });

        // Mouse leave
        this.canvas.addEventListener('mouseleave', () => {
            isDragging = false;
            this.hideTooltip();
        });

        // Mouse wheel for zoom
        this.canvas.addEventListener('wheel', (e) => {
            e.preventDefault();

            const zoomFactor = e.deltaY > 0 ? 0.9 : 1.1;
            const newZoom = state.camera.zoom * zoomFactor;

            state.camera.zoom = Math.max(CONFIG.CAMERA_ZOOM_MIN,
                Math.min(CONFIG.CAMERA_ZOOM_MAX, newZoom));
        });

        // Keyboard shortcuts
        document.addEventListener('keydown', (e) => {
            switch (e.code) {
                case 'Space':
                    e.preventDefault();
                    state.paused = !state.paused;
                    this.updatePlayPauseButton();
                    break;
                case 'Equal':
                case 'NumpadAdd':
                    state.speed = Math.min(CONFIG.SIM_MAX_SPEED, state.speed + 0.25);
                    document.getElementById('speed-slider').value = state.speed;
                    document.getElementById('speed-value').textContent = state.speed + 'x';
                    break;
                case 'Minus':
                case 'NumpadSubtract':
                    state.speed = Math.max(0.25, state.speed - 0.25);
                    document.getElementById('speed-slider').value = state.speed;
                    document.getElementById('speed-value').textContent = state.speed + 'x';
                    break;
                case 'KeyR':
                    if (e.ctrlKey) {
                        e.preventDefault();
                        this.reset();
                    }
                    break;
                case 'KeyH':
                    // Toggle panel visibility
                    e.preventDefault();
                    this.togglePanelVisibility();
                    break;
                case 'KeyT':
                    // Toggle turbo mode
                    this.turboMode = !this.turboMode;
                    const turboBtn = document.getElementById('btn-turbo');
                    turboBtn?.classList.toggle('active', this.turboMode);
                    document.getElementById('ups-display').style.display = this.turboMode ? '' : 'none';
                    if (this.turboMode && state.speed < 8) {
                        state.speed = 16;
                        document.getElementById('speed-slider').value = 16;
                        document.getElementById('speed-value').textContent = '16x';
                    }
                    this.showToast(`Turbo mode ${this.turboMode ? 'ON' : 'OFF'}`);
                    break;
                case 'KeyO':
                    // Cycle overlay mode
                    const modes = ['none', 'resources', 'temperature', 'species', 'viral', 'dna'];
                    const currentIndex = modes.indexOf(state.overlayMode);
                    const nextIndex = (currentIndex + 1) % modes.length;
                    state.overlayMode = modes[nextIndex];
                    const overlaySelect = document.getElementById('overlay-select');
                    if (overlaySelect) {
                        overlaySelect.value = state.overlayMode;
                    }
                    this.showToast(`Overlay: ${state.overlayMode}`);
                    break;
                case 'KeyC':
                    // Toggle overlay controls collapse
                    this.toggleOverlayControls();
                    break;

                // Evolutionary visualization toggles
                case 'KeyM':
                    // Toggle metapopulation view
                    const metaResult = EvolutionaryViz.toggleVisualization(EvolutionaryViz.VISUALIZATION_MODES.METAPOPULATION);
                    this.showToast(`Metapopulation: ${metaResult.active ? 'ON' : 'OFF'}`);
                    break;
                case 'KeyD':
                    // Toggle character displacement view
                    const dispResult = EvolutionaryViz.toggleVisualization(EvolutionaryViz.VISUALIZATION_MODES.CHARACTER_DISPLACEMENT);
                    this.showToast(`Character Displacement: ${dispResult.active ? 'ON' : 'OFF'}`);
                    break;
                case 'KeyN':
                    // Toggle niche construction view
                    const nicheResult = EvolutionaryViz.toggleVisualization(EvolutionaryViz.VISUALIZATION_MODES.NICHE_CONSTRUCTION);
                    this.showToast(`Niche Construction: ${nicheResult.active ? 'ON' : 'OFF'}`);
                    break;
                case 'KeyE':
                    // Toggle evolutionary mechanisms view
                    const evoResult = EvolutionaryViz.toggleVisualization(EvolutionaryViz.VISUALIZATION_MODES.EVOLUTIONARY_MECHANISMS);
                    this.showToast(`Evolutionary Mechanisms: ${evoResult.active ? 'ON' : 'OFF'}`);
                    break;
                case 'KeyI':
                    // Toggle evolutionary statistics panel
                    const statsResult = EvolutionaryViz.toggleStatistics();
                    this.showToast(`Evolution Stats: ${statsResult.statisticsVisible ? 'ON' : 'OFF'}`);
                    break;
                case 'KeyL':
                    // Show visualization legend
                    const legend = EvolutionaryViz.getVisualizationLegend();
                    console.log('Visualization Legend:', legend);
                    this.showToast('Legend printed to console (F12)');
                    break;
            }
        });
    }

    /**
     * Convert screen coordinates to world coordinates
     */
    screenToWorld(screenX, screenY) {
        return this.renderer.screenToWorld(screenX, screenY);
    }

    /**
     * Select entity at world position
     */
    selectEntityAt(x, y) {
        const nearby = this.spatialHash.queryWithDistance(x, y, 30);

        if (nearby.length > 0) {
            state.selectedEntity = nearby[0].entity;
            state.selectedType = 'agent';
            this.updateSelectedPanel();
        } else {
            state.selectedEntity = null;
            state.selectedType = null;
            this.updateSelectedPanel();
        }
    }

    /**
     * Update play/pause button state
     */
    updatePlayPauseButton() {
        const playIcon = document.querySelector('.icon-play');
        const pauseIcon = document.querySelector('.icon-pause');

        if (state.paused) {
            playIcon.style.display = '';
            pauseIcon.style.display = 'none';
        } else {
            playIcon.style.display = 'none';
            pauseIcon.style.display = '';
        }
    }

    /**
     * Update UI panels
     */
    updateUI() {
        updateStats();

        // Season and Weather display
        const seasonEl = document.getElementById('value-season');
        const weatherEl = document.getElementById('value-weather');

        if (seasonEl) {
            const season = state.currentSeason.charAt(0).toUpperCase() + state.currentSeason.slice(1);
            seasonEl.textContent = season;
            seasonEl.className = `stat-value season-${state.currentSeason}`;
        }

        if (weatherEl) {
            const weather = state.currentWeather.charAt(0).toUpperCase() + state.currentWeather.slice(1);
            weatherEl.textContent = weather;
            weatherEl.className = `stat-value weather-${state.currentWeather}`;
        }

        // Environment panel
        document.getElementById('value-temperature').textContent =
            state.environment?.temperature.toFixed(2) || '0.00';
        document.getElementById('gauge-temperature').style.width =
            (state.environment?.temperature * 100 || 50) + '%';

        document.getElementById('value-viscosity').textContent =
            state.environment?.viscosity.toFixed(2) || '0.00';
        document.getElementById('gauge-viscosity').style.width =
            (state.environment?.viscosity * 100 || 30) + '%';

        const resEl = document.getElementById('value-resources');
        const resGauge = document.getElementById('gauge-resources');
        if (resEl) {
            resEl.textContent = Math.round(state.stats.totalResources || 0);
        }
        if (resGauge) {
            resGauge.style.width = Math.round((state.stats.resourceFillRatio || 0) * 100) + '%';
        }

        // Population panel
        document.getElementById('value-total-agents').textContent = state.stats.totalAgents;
        document.getElementById('value-species-count').textContent = state.stats.speciesCount;
        document.getElementById('value-cooperating').textContent = state.stats.cooperatingCount;
        document.getElementById('value-symbiotic').textContent = state.stats.symbioticCount;
        document.getElementById('value-avg-plasmids').textContent = state.stats.avgPlasmids.toFixed(1);
        document.getElementById('value-infected').textContent = state.stats.infectedCount;
        document.getElementById('value-food-count').textContent = state.stats.foodCount;
        document.getElementById('value-dna-fragments').textContent = state.stats.dnaFragmentCount;
        document.getElementById('value-viral-load').textContent = state.stats.viralLoad;

        // Generation
        document.getElementById('generation-count').textContent = state.generation;

        // Emergent Order & Population Genetics live telemetry
        if (this.engine) {
            const summary = this.engine.getSummary();
            const orderEl = document.getElementById('value-order-index');
            if (orderEl) orderEl.textContent = summary.orderIndex.toFixed(2);
            const triadEl = document.getElementById('value-complexity-triad');
            if (triadEl) {
                triadEl.textContent = `${summary.avgNodes.toFixed(1)} / ${summary.avgMotors.toFixed(2)} / ${summary.avgSensors.toFixed(2)}`;
            }
            const coupEl = document.getElementById('value-sensor-coupling');
            if (coupEl) coupEl.textContent = `${(summary.sensorimotorCoupling * 100).toFixed(1)}%`;
            const spdEl = document.getElementById('value-avg-speed');
            if (spdEl) spdEl.textContent = `${summary.avgSpeed.toFixed(1)} px/s`;
            const crisprEl = document.getElementById('value-crispr-spacers');
            if (crisprEl) crisprEl.textContent = summary.crisprMemories;
            const cladeEl = document.getElementById('value-clades-count');
            if (cladeEl) cladeEl.textContent = `${summary.activeClades} / ${summary.totalClades}`;
            const popGenEl = document.getElementById('value-popgen-summary');
            if (popGenEl) popGenEl.textContent = `${summary.popGenEffectiveSize} / ${summary.popGenDiversity.toFixed(2)}`;
        }
    }

    /**
     * Update hover tooltip based on mouse position
     */
    updateHoverTooltip(e) {
        const tooltip = document.getElementById('canvas-tooltip');
        if (!tooltip) return;

        const rect = this.canvas.getBoundingClientRect();
        const mouseX = e.clientX - rect.left;
        const mouseY = e.clientY - rect.top;

        const worldPos = this.screenToWorld(e.clientX, e.clientY);

        // Check for virus under cursor
        const hoverRadius = 15 / state.camera.zoom;
        let foundEntity = null;

        // Check viruses first (smaller, harder to see)
        for (const virus of state.viruses) {
            const dx = virus.position.x - worldPos.x;
            const dy = virus.position.y - worldPos.y;
            const dist = Math.sqrt(dx * dx + dy * dy);
            if (dist < hoverRadius) {
                foundEntity = { type: 'virus', entity: virus };
                break;
            }
        }

        // Check DNA fragments
        if (!foundEntity) {
            for (const dna of state.dnaFragments) {
                const dx = dna.position.x - worldPos.x;
                const dy = dna.position.y - worldPos.y;
                const dist = Math.sqrt(dx * dx + dy * dy);
                if (dist < hoverRadius) {
                    foundEntity = { type: 'dna', entity: dna };
                    break;
                }
            }
        }

        // Check agents
        if (!foundEntity) {
            const nearby = this.spatialHash.queryWithDistance(worldPos.x, worldPos.y, 30);
            if (nearby.length > 0) {
                foundEntity = { type: 'agent', entity: nearby[0].entity };
            }
        }

        if (foundEntity) {
            this.showTooltipFor(foundEntity, mouseX, mouseY);
        } else {
            this.hideTooltip();
        }
    }

    /**
     * Show tooltip for a specific entity
     */
    showTooltipFor(found, mouseX, mouseY) {
        const tooltip = document.getElementById('canvas-tooltip');
        if (!tooltip) return;

        let html = '';

        switch (found.type) {
            case 'virus':
                const virus = found.entity;
                const freshness = Math.round((virus.lifespan / CONFIG.VIRUS_MAX_LIFESPAN) * 100);
                const freshnessLabel = freshness > 70 ? 'Fresh' : freshness > 30 ? 'Decaying' : 'Dying';
                const stageLabel = virus.stage === 'free' ? 'Free-floating' :
                                   virus.stage === 'attached' ? 'Attached to host' :
                                   virus.stage === 'lytic' ? 'Lytic (replicating)' :
                                   virus.stage === 'lysogenic' ? 'Lysogenic (dormant)' : virus.stage;
                html = `
                    <div class="tooltip-title">
                        <span class="tooltip-icon" style="background: #ff4444; opacity: ${freshness/100};"></span>
                        Virus (${freshnessLabel})
                    </div>
                    <div class="tooltip-desc">
                        Status: ${stageLabel}<br>
                        Integrity: ${freshness}%<br>
                        <em>Decays over time outside a host.</em>
                    </div>
                `;
                break;

            case 'dna':
                html = `
                    <div class="tooltip-title">
                        <span class="tooltip-icon" style="background: #ffff00;"></span>
                        DNA Fragment
                    </div>
                    <div class="tooltip-desc">
                        Free genetic material released from dead agents. Can be absorbed by living agents through transformation (horizontal gene transfer).
                    </div>
                `;
                break;

            case 'agent':
                const agent = found.entity;
                const status = agent.infection ? 'Infected' : 'Healthy';
                html = `
                    <div class="tooltip-title">
                        <span class="tooltip-icon" style="background: ${this.getAgentColorForTooltip(agent)};"></span>
                        Agent (Species ${String(agent.genome.species_marker).slice(0, 6)})
                    </div>
                    <div class="tooltip-desc">
                        Energy: ${agent.energy.toFixed(0)} | Age: ${agent.age}<br>
                        Status: ${status}
                    </div>
                `;
                break;
        }

        tooltip.innerHTML = html;
        tooltip.classList.add('visible');

        // Position tooltip
        tooltip.style.left = (mouseX + 15) + 'px';
        tooltip.style.top = (mouseY + 15) + 'px';
    }

    /**
     * Get agent color for tooltip
     */
    getAgentColorForTooltip(agent) {
        // Simple species-based color
        const marker = agent.genome.species_marker;
        const hue = (marker * 137.508) % 360;
        return `hsl(${hue}, 70%, 50%)`;
    }

    /**
     * Hide the tooltip
     */
    hideTooltip() {
        const tooltip = document.getElementById('canvas-tooltip');
        if (tooltip) {
            tooltip.classList.remove('visible');
        }
    }

    /**
     * Update season and weather display only (called frequently)
     */
    updateSeasonWeatherDisplay() {
        const seasonEl = document.getElementById('value-season');
        const weatherEl = document.getElementById('value-weather');

        if (seasonEl) {
            const season = state.currentSeason.charAt(0).toUpperCase() + state.currentSeason.slice(1);
            seasonEl.textContent = season;
            seasonEl.className = `stat-value season-${state.currentSeason}`;
        }

        if (weatherEl) {
            const weather = state.currentWeather.charAt(0).toUpperCase() + state.currentWeather.slice(1);
            weatherEl.textContent = weather;
            weatherEl.className = `stat-value weather-${state.currentWeather}`;
        }
    }

    /**
     * Update selected entity panel
     */
    updateSelectedPanel() {
        const content = document.getElementById('selected-content');
        if (!content) return;

        if (!state.selectedEntity) {
            content.innerHTML = '<div class="empty-state">Click an agent to inspect</div>';
            return;
        }

        const agent = state.selectedEntity;
        const speed = Math.hypot(agent.velocity?.x || 0, agent.velocity?.y || 0);
        const coupledMotors = agent.genome.motors.filter(
            m => m.sensor_modulation >= 0 && m.sensor_modulation < agent.genome.sensors.length
        ).length;
        const crisprCount = agent.genome.crispr?.memory?.length || 0;
        const avgFinAsym = agent.genome.links.length > 0
            ? agent.genome.links.reduce((s, l) => s + Math.abs(l.drag_asymmetry || 0), 0) / agent.genome.links.length
            : 0;

        content.innerHTML = `
            <div class="selected-header">
                <div class="selected-icon" style="background: ${getAgentColor(agent)}"></div>
                <div>
                    <div class="selected-title">Clade #${agent.genome.species_marker}</div>
                    <div class="selected-subtitle">Gen ${agent.genome.generation} • ${agent.genome.metabolism.primary_food}</div>
                </div>
            </div>
            <div class="stat-row">
                <span class="stat-label">Energy</span>
                <div class="gauge-container">
                    <div class="gauge-fill energy" style="width: ${Math.max(0, Math.min(100, agent.energy / agent.genome.metabolism.storage_capacity * 100))}%"></div>
                </div>
                <span class="stat-value">${agent.energy.toFixed(0)}</span>
            </div>
            <div class="stat-row">
                <span class="stat-label">Speed / Age</span>
                <span class="stat-value">${speed.toFixed(1)} px/s • ${agent.age}</span>
            </div>
            <div class="stat-row">
                <span class="stat-label">Efficiency / Fit</span>
                <span class="stat-value">${(agent.genome.metabolism.efficiency * 100).toFixed(0)}% • ${(agent.fitness || 0).toFixed(0)}</span>
            </div>
            <div class="subheader">Body &amp; Sensorimotor</div>
            <div class="stat-row">
                <span class="stat-label">Nodes / Links</span>
                <span class="stat-value">${agent.genome.nodes.length} / ${agent.genome.links.length}</span>
            </div>
            <div class="stat-row">
                <span class="stat-label">Motors (Coupled)</span>
                <span class="stat-value">${agent.genome.motors.length} (${coupledMotors})</span>
            </div>
            <div class="stat-row">
                <span class="stat-label">Sensors / Fin Asym</span>
                <span class="stat-value">${agent.genome.sensors.length} / ${avgFinAsym.toFixed(2)}</span>
            </div>
            <div class="subheader">Molecular Status</div>
            <div class="stat-row">
                <span class="stat-label">Infection</span>
                <span class="stat-value ${agent.infection ? 'status-danger' : 'status-healthy'}">
                    ${agent.infection ? agent.infection.stage : 'Healthy'}
                </span>
            </div>
            <div class="stat-row">
                <span class="stat-label">CRISPR / Plasmids</span>
                <span class="stat-value">${crisprCount} / ${agent.genome.hgt.plasmids.length}</span>
            </div>
            <div class="genome-lab-actions">
                <button id="btn-lab-clone" title="Spawn identical clone nearby">Clone</button>
                <button id="btn-lab-mutate" title="Spawn mutated offspring nearby">Mutate</button>
                <button id="btn-lab-follow" class="${this.followSelected ? 'active' : ''}" title="Lock camera on organism">${this.followSelected ? 'Following' : 'Follow'}</button>
            </div>
        `;

        document.getElementById('btn-lab-clone')?.addEventListener('click', () => this.spawnFromSelected(false));
        document.getElementById('btn-lab-mutate')?.addEventListener('click', () => this.spawnFromSelected(true));
        document.getElementById('btn-lab-follow')?.addEventListener('click', () => {
            this.followSelected = !this.followSelected;
            this.updateSelectedPanel();
        });
    }

    /**
     * Toggle panel visibility
     */
    togglePanelVisibility() {
        const uiPanel = document.getElementById('ui-panel');
        const toggleBtn = document.getElementById('btn-toggle-panel');
        const isHidden = uiPanel.classList.toggle('hidden');
        toggleBtn?.classList.toggle('active', isHidden);
        this.showToast(isHidden ? 'Panel hidden (H to show)' : 'Panel visible');
        return isHidden;
    }

    /**
     * Set up panel toggle button on panel edge
     */
    setupPanelToggle() {
        const panelToggle = document.getElementById('panel-toggle');
        if (!panelToggle) return;

        panelToggle.addEventListener('click', () => {
            this.togglePanelVisibility();
        });

        // Also set up the panel handle
        const panelHandle = document.querySelector('.panel-handle');
        if (panelHandle) {
            panelHandle.addEventListener('click', () => {
                this.togglePanelVisibility();
            });
        }
    }

    /**
     * Set up controls collapse/expand functionality
     */
    setupControlsCollapse() {
        const collapseBtn = document.getElementById('btn-collapse-controls');
        const expandBtn = document.getElementById('btn-expand-controls');
        const overlayControls = document.getElementById('overlay-controls');

        collapseBtn?.addEventListener('click', () => {
            overlayControls.classList.add('collapsed');
            expandBtn.style.display = '';
        });

        expandBtn?.addEventListener('click', () => {
            overlayControls.classList.remove('collapsed');
            expandBtn.style.display = 'none';
        });
    }

    /**
     * Toggle overlay controls visibility
     */
    toggleOverlayControls() {
        const overlayControls = document.getElementById('overlay-controls');
        const expandBtn = document.getElementById('btn-expand-controls');
        
        if (overlayControls.classList.contains('collapsed')) {
            overlayControls.classList.remove('collapsed');
            expandBtn.style.display = 'none';
        } else {
            overlayControls.classList.add('collapsed');
            expandBtn.style.display = '';
        }
    }

    /**
     * Reset simulation (preserves active rAF loop so canvas & controls stay live)
     */
    reset(options = {}) {
        this.engine.reset(options);
        this.spatialHash = this.engine.spatialHash;
        this.historyManager.clear();
        this.accumulator = 0;

        // Keep simulation paused after reset, while ensuring the render loop stays alive
        state.paused = true;
        this.updatePlayPauseButton();

        // Reset evolutionary visualizations
        EvolutionaryViz.resetEvolutionaryVisualizations();
        EvolutionaryViz.initializeEvolutionaryVisualizations();

        this.updateUI();
        this.updateSelectedPanel();
        updateGraphs(this.graphRenderers);
        this.updateLabCharts();
        this.startLoop();
    }

    /**
     * Save state to file
     */
    saveState() {
        try {
            downloadSaveFile();
            this.showToast('Simulation saved!');
        } catch (err) {
            console.error('Failed to save:', err);
            this.showToast('Failed to save simulation', 'error');
        }
    }

    /**
     * Load state from file
     */
    async loadState(file) {
        if (!file) return;

        try {
            state.paused = true;
            this.updatePlayPauseButton();

            // Clear spatial hash
            this.spatialHash.clear();

            // Load the save file
            await loadSaveFile(file, this.spatialHash);
            this.engine.seed = state.seed;
            this.accumulator = 0;

            // Keep paused after load, ensure render loop stays alive
            state.paused = true;
            this.updatePlayPauseButton();

            // Update UI & graphs
            this.updateUI();
            this.updateSelectedPanel();
            updateGraphs(this.graphRenderers);
            this.startLoop();
            this.showToast(`Loaded: Gen ${state.generation}, Tick ${state.tick}`);

            console.log('State loaded successfully');
        } catch (err) {
            console.error('Failed to load state:', err);
            this.showToast('Failed to load save file', 'error');
        }
    }

    /**
     * Show a toast notification
     */
    showToast(message, type = 'success') {
        const toast = document.createElement('div');
        toast.className = `toast toast-${type}`;
        toast.textContent = message;
        document.body.appendChild(toast);

        setTimeout(() => {
            toast.classList.add('fade-out');
            setTimeout(() => toast.remove(), 300);
        }, 2000);
    }
}

// Initialize on DOM ready
const simulation = new Simulation();

document.addEventListener('DOMContentLoaded', () => {
    simulation.init().catch(err => {
        console.error('Failed to initialize simulation:', err);
    });
});

// Export for debugging
window.simulation = simulation;
window.state = state;
window.CONFIG = CONFIG;
