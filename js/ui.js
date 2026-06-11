// Voxelcraft — UI module. Screen state machine (title / pause / settings /
// inventory), persisted settings, F3 debug panel. Owns its DOM and keyboard
// listeners; the game talks to it only through the hooks passed in.

import { BLOCK_DEFS, ALL_PLACEABLE, drawTileThumb } from './blocks.js';

export const UIState = Object.freeze({
  TITLE: 'TITLE',
  PLAYING: 'PLAYING',
  PAUSED: 'PAUSED',
  SETTINGS: 'SETTINGS',
  INVENTORY: 'INVENTORY',
});

const SETTINGS_KEY = 'voxelcraft.settings.v1';
const SETTINGS_DEFAULTS = Object.freeze({
  sensitivity: 1,
  fov: 75,
  renderDist: 160,
  volume: 70,
  viewBob: true,
});

const num = (v, d) => (Number.isFinite(+v) ? +v : d);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function loadSettings() {
  let raw = null;
  try {
    raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
  } catch { /* corrupt JSON or storage blocked: use defaults */ }
  const s = { ...SETTINGS_DEFAULTS, ...(raw || {}) };
  s.sensitivity = clamp(num(s.sensitivity, 1), 0.5, 2);
  s.fov = clamp(num(s.fov, 75), 60, 100);
  s.renderDist = clamp(num(s.renderDist, 160), 80, 240);
  s.volume = clamp(num(s.volume, 70), 0, 100);
  s.viewBob = s.viewBob !== false;
  return s;
}

export class UI {
  // hooks (all optional): onContinue(), onNewWorld(seedStringOrNull),
  // onResume(), onSettingsChanged(settings), onPickBlock(blockId),
  // lockPointer(), onStateChanged(state, prevState).
  constructor({ atlasCanvas = null, hasSave = false, hooks = {} } = {}) {
    this.hooks = hooks;
    this.state = UIState.TITLE;
    this.settings = loadSettings();
    this.debugVisible = false;

    const $ = (id) => document.getElementById(id);
    this.els = {
      title: $('overlay'),
      pause: $('screen-pause'),
      settings: $('screen-settings'),
      inventory: $('screen-inventory'),
      debug: $('debug'),
      seed: $('seed-input'),
      btnContinue: $('btn-continue'),
      confirm: $('pause-confirm'),
      invGrid: $('inventory-grid'),
    };

    this._bindMenus();
    this._bindSettings();
    this._buildInventory(atlasCanvas);
    document.addEventListener('keydown', (e) => this._onKeyDown(e));

    this.setHasSave(hasSave);
    this._applyState();
  }

  setState(next) {
    if (next === this.state) return;
    const prev = this.state;
    this.state = next;
    this._applyState();
    this.hooks.onStateChanged?.(next, prev);
  }

  // The integrator forwards every pointerlockchange here.
  onPointerLockChanged(locked) {
    if (locked) {
      if (this.state !== UIState.PLAYING) this.setState(UIState.PLAYING);
    } else if (this.state === UIState.PLAYING) {
      // Lost lock mid-game (Esc) -> pause. INVENTORY unlocks on purpose;
      // every other state is already an unlocked menu.
      this.setState(UIState.PAUSED);
    }
  }

  setHasSave(has) {
    this.els.btnContinue.classList.toggle('hidden', !has);
  }

  setDebugInfo(info) {
    if (!this.debugVisible) return;
    this.els.debug.textContent = Object.entries(info)
      .map(([k, v]) => `${k}: ${v}`)
      .join('\n');
  }

  // --- internals ----------------------------------------------------------

  _enterGame() {
    this.setState(UIState.PLAYING);
    this.hooks.lockPointer?.();
  }

  _closeInventory() {
    this.setState(UIState.PLAYING);
    this.hooks.lockPointer?.();
  }

  _applyState() {
    const s = this.state;
    this.els.title.classList.toggle('hidden', s !== UIState.TITLE);
    this.els.pause.classList.toggle('hidden', s !== UIState.PAUSED);
    this.els.settings.classList.toggle('hidden', s !== UIState.SETTINGS);
    this.els.inventory.classList.toggle('hidden', s !== UIState.INVENTORY);
    const menu = s === UIState.TITLE || s === UIState.PAUSED || s === UIState.SETTINGS;
    document.body.classList.toggle('ui-menu', menu);
    document.body.classList.toggle('ui-inv', s === UIState.INVENTORY);
    if (s !== UIState.PAUSED) this.els.confirm.classList.add('hidden');
  }

  _onKeyDown(e) {
    if (e.repeat || e.target instanceof HTMLInputElement) return;
    if (e.code === 'F3' || e.code === 'Backquote') {
      e.preventDefault();
      this.debugVisible = !this.debugVisible;
      this.els.debug.classList.toggle('hidden', !this.debugVisible);
    } else if (e.code === 'KeyE') {
      if (this.state === UIState.PLAYING) {
        // State first, so the pointerlockchange(false) that follows is not
        // mistaken for a pause.
        this.setState(UIState.INVENTORY);
        document.exitPointerLock();
      } else if (this.state === UIState.INVENTORY) {
        this._closeInventory();
      }
    } else if (e.code === 'Escape') {
      if (this.state === UIState.INVENTORY) this._closeInventory();
      else if (this.state === UIState.SETTINGS) this.setState(UIState.PAUSED);
    }
  }

  _bindMenus() {
    const on = (id, fn) => document.getElementById(id).addEventListener('click', fn);

    on('btn-continue', () => {
      this.hooks.onContinue?.();
      this._enterGame();
    });
    on('btn-new-world', () => {
      const seed = this.els.seed.value.trim();
      this.hooks.onNewWorld?.(seed || null);
      this._enterGame();
    });
    // Keep seed-field clicks from bubbling into any click-to-lock handler
    // left on the title screen.
    this.els.seed.addEventListener('click', (e) => e.stopPropagation());

    on('btn-resume', () => {
      this.hooks.onResume?.();
      this._enterGame();
    });
    on('btn-settings', () => this.setState(UIState.SETTINGS));
    on('btn-settings-back', () => this.setState(UIState.PAUSED));

    on('btn-pause-new', () => this.els.confirm.classList.remove('hidden'));
    on('btn-cancel-new', () => this.els.confirm.classList.add('hidden'));
    on('btn-confirm-new', () => {
      this.hooks.onNewWorld?.(null);
      this._enterGame();
    });
  }

  _bindSettings() {
    this._bindRange('set-sensitivity', 'sensitivity', (v) => v.toFixed(2));
    this._bindRange('set-fov', 'fov', String);
    this._bindRange('set-dist', 'renderDist', String);
    this._bindRange('set-volume', 'volume', String);

    const bob = document.getElementById('set-bob');
    const bobVal = document.getElementById('set-bob-val');
    const render = () => { bobVal.textContent = this.settings.viewBob ? 'on' : 'off'; };
    bob.checked = this.settings.viewBob;
    render();
    bob.addEventListener('change', () => {
      this.settings.viewBob = bob.checked;
      render();
      this._settingsChanged();
    });
  }

  _bindRange(id, key, fmt) {
    const el = document.getElementById(id);
    const val = document.getElementById(`${id}-val`);
    const render = () => { val.textContent = fmt(this.settings[key]); };
    el.value = this.settings[key];
    render();
    el.addEventListener('input', () => {
      this.settings[key] = +el.value;
      render();
      this._settingsChanged();
    });
  }

  _settingsChanged() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch { /* storage may be blocked; settings still apply this session */ }
    this.hooks.onSettingsChanged?.(this.settings);
  }

  _buildInventory(atlasCanvas) {
    for (const id of ALL_PLACEABLE) {
      const def = BLOCK_DEFS[id];
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'inv-cell';
      cell.title = def.name;
      const canvas = document.createElement('canvas');
      canvas.width = 40;
      canvas.height = 40;
      if (atlasCanvas) drawTileThumb(atlasCanvas, def.tiles[1], canvas);
      cell.appendChild(canvas);
      cell.addEventListener('click', () => {
        this.hooks.onPickBlock?.(id);
        this._closeInventory();
      });
      this.els.invGrid.appendChild(cell);
    }
  }
}
