// Keyboard input. Held keys produce a continuous control state; one-shot keys
// are delivered to onPress handlers. Held keys are cleared whenever the page
// loses focus so nothing stays "stuck" when you click away.

const HELD = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown']);
// Keys whose browser default (scrolling, button activation) must not fire while playing.
const BLOCK_DEFAULT = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'PageUp', 'PageDown', 'Home', 'End']);

export class Input {
  constructor(target = window) {
    this.down = new Set();
    this.handlers = [];
    this.lastBlur = 0;
    this._onKeyDown = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (BLOCK_DEFAULT.has(e.code) || HELD.has(e.code)) e.preventDefault();
      if (HELD.has(e.code)) this.down.add(e.code);
      if (!e.repeat) for (const h of this.handlers) h(e.code, e);
    };
    this._onKeyUp = (e) => {
      if (BLOCK_DEFAULT.has(e.code) || HELD.has(e.code)) e.preventDefault();
      this.down.delete(e.code);
    };
    this._onBlur = () => this.clear(true);
    target.addEventListener('keydown', this._onKeyDown, { passive: false });
    target.addEventListener('keyup', this._onKeyUp, { passive: false });
    window.addEventListener('blur', this._onBlur);
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.clear(true); });
  }

  clear(fromBlur = false) {
    this.down.clear();
    if (fromBlur) {
      this.lastBlur = performance.now();
      for (const h of this.handlers) h('__blur__', null);
    }
  }

  onPress(fn) { this.handlers.push(fn); }

  isDown(code) { return this.down.has(code); }

  state() {
    const d = this.down;
    return {
      pitch: (d.has('KeyW') ? 1 : 0) - (d.has('KeyS') ? 1 : 0),
      roll: (d.has('KeyD') ? 1 : 0) - (d.has('KeyA') ? 1 : 0),
      thrUp: d.has('ArrowUp'),
      thrDown: d.has('ArrowDown'),
    };
  }
}
