// Unified input: keyboard + mouse (pointer lock) and touch (virtual joystick, look-drag, buttons).
import { profile, isMobile } from './profile.js';

export class Input {
  constructor(canvas, hooks) {
    this.canvas = canvas;
    this.hooks = hooks; // {onEmote, onScoreboard(bool), onPause, onTeam}
    this.keys = new Set();
    this.yaw = 0; this.pitch = 0.05;
    this.jumpEdge = false; this.slideEdge = false;
    this.mouseDown = false; this.chargeStart = 0; this.released = false;
    this.touch = { mx: 0, mz: 0, sprint: false, scoop: false };
    this.active = false;
    this.mobile = isMobile();
    this.bindDesktop();
    this.bindTouch();
  }

  get sens() { return profile.settings.sens; }

  look(dx, dy, k) {
    this.yaw -= dx * k * this.sens;
    this.pitch -= dy * k * this.sens * (profile.settings.invertY ? -1 : 1);
    this.pitch = Math.max(-0.9, Math.min(1.1, this.pitch));
  }

  bindDesktop() {
    const c = this.canvas;
    addEventListener('keydown', (e) => {
      if (!this.active || e.target.tagName === 'INPUT') return;
      if (e.code === 'Tab') { e.preventDefault(); this.hooks.onScoreboard(true); return; }
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'Space') { this.jumpEdge = true; e.preventDefault(); }
      if (e.code === 'KeyC' || e.code === 'ControlLeft') this.slideEdge = true;
      if (e.code === 'KeyB' || e.code === 'KeyG') this.hooks.onEmote();
      if (/^Digit[1-6]$/.test(e.code)) this.hooks.onEmote(+e.code.slice(5) - 1);
      if (e.code === 'KeyM') this.hooks.onTeam?.();
    });
    addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'Tab') this.hooks.onScoreboard(false);
    });
    c.addEventListener('mousedown', (e) => {
      if (!this.active || this.mobile) return;
      if (document.pointerLockElement !== c && !this.noLock) {
        try {
          const p = c.requestPointerLock?.();
          if (p && p.catch) p.catch(() => { this.noLock = true; });
        } catch { this.noLock = true; }
        if (!this.noLock) return;
      }
      if (e.button === 0) { this.mouseDown = true; this.chargeStart = performance.now(); }
      if (e.button === 2) this.keys.add('Mouse2');
      this.dragX = e.clientX; this.dragY = e.clientY;
    });
    addEventListener('mouseup', (e) => {
      if (e.button === 0 && this.mouseDown) { this.mouseDown = false; this.released = true; }
      if (e.button === 2) this.keys.delete('Mouse2');
    });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('mousemove', (e) => {
      if (!this.active) return;
      if (document.pointerLockElement === c) this.look(e.movementX, e.movementY, 0.0022);
      else if (this.noLock && e.buttons) {
        // fallback when pointer lock is unavailable: drag to aim
        this.look(e.clientX - this.dragX, e.clientY - this.dragY, 0.004);
        this.dragX = e.clientX; this.dragY = e.clientY;
      }
    });
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement === c) this.wasLocked = true;
      else if (this.active && !this.mobile && this.wasLocked) this.hooks.onPause?.();
    });
    addEventListener('blur', () => { this.keys.clear(); this.mouseDown = false; });
  }

  bindTouch() {
    const root = document.getElementById('touch');
    if (!root) return;
    const stick = document.getElementById('stick'), knob = document.getElementById('knob');
    let stickId = null, sx = 0, sy = 0, lookId = null, lx = 0, ly = 0;
    const R = 56;
    const zoneL = document.getElementById('zone-move'), zoneR = document.getElementById('zone-look');
    zoneL.addEventListener('pointerdown', (e) => {
      if (stickId !== null) return;
      stickId = e.pointerId; sx = e.clientX; sy = e.clientY;
      stick.style.left = sx + 'px'; stick.style.top = sy + 'px'; stick.classList.add('on');
      zoneL.setPointerCapture(e.pointerId);
    });
    zoneL.addEventListener('pointermove', (e) => {
      if (e.pointerId !== stickId) return;
      let dx = e.clientX - sx, dy = e.clientY - sy;
      const d = Math.hypot(dx, dy);
      if (d > R) { dx *= R / d; dy *= R / d; }
      knob.style.transform = `translate(${dx}px,${dy}px)`;
      this.touch.mx = dx / R; this.touch.mz = -dy / R;
      // push the stick to the edge to auto-sprint
      this.touch.autoSprint = d > R * 1.35 && -dy > Math.abs(dx);
    });
    const endStick = (e) => {
      if (e.pointerId !== stickId) return;
      stickId = null; this.touch.mx = this.touch.mz = 0; this.touch.autoSprint = false;
      knob.style.transform = ''; stick.classList.remove('on');
    };
    zoneL.addEventListener('pointerup', endStick); zoneL.addEventListener('pointercancel', endStick);
    zoneR.addEventListener('pointerdown', (e) => { if (lookId === null) { lookId = e.pointerId; lx = e.clientX; ly = e.clientY; zoneR.setPointerCapture(e.pointerId); } });
    zoneR.addEventListener('pointermove', (e) => {
      if (e.pointerId !== lookId) return;
      this.look(e.clientX - lx, e.clientY - ly, 0.0055);
      lx = e.clientX; ly = e.clientY;
    });
    const endLook = (e) => { if (e.pointerId === lookId) lookId = null; };
    zoneR.addEventListener('pointerup', endLook); zoneR.addEventListener('pointercancel', endLook);

    // buttons. The throw button also steers the camera while held (thumb drag = aim)
    const btn = (id, down, up) => {
      const el = document.getElementById(id);
      let pid = null, bx = 0, by = 0;
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault(); e.stopPropagation(); pid = e.pointerId; bx = e.clientX; by = e.clientY;
        el.setPointerCapture(e.pointerId); el.classList.add('down'); down?.();
      });
      el.addEventListener('pointermove', (e) => {
        if (e.pointerId !== pid || id !== 'b-throw') return;
        this.look(e.clientX - bx, e.clientY - by, 0.0045); bx = e.clientX; by = e.clientY;
      });
      const end = (e) => { if (e.pointerId !== pid) return; pid = null; el.classList.remove('down'); up?.(); };
      el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
    };
    btn('b-throw', () => { this.mouseDown = true; this.chargeStart = performance.now(); }, () => { if (this.mouseDown) { this.mouseDown = false; this.released = true; } });
    btn('b-jump', () => { this.jumpEdge = true; });
    btn('b-slide', () => { this.slideEdge = true; });
    btn('b-sprint', () => { this.touch.sprint = !this.touch.sprint; document.getElementById('b-sprint').classList.toggle('lit', this.touch.sprint); });
    btn('b-scoop', () => { this.touch.scoop = true; }, () => { this.touch.scoop = false; });
    btn('b-emote', () => this.hooks.onEmote());
    btn('b-score', () => this.hooks.onScoreboard(true), () => this.hooks.onScoreboard(false));
    btn('b-pause', () => this.hooks.onPause?.());
  }

  charge() {
    if (!this.mouseDown) return 0;
    const t = (performance.now() - this.chargeStart) / 1000;
    return Math.min(1, t / 0.75);
  }

  // Produce one tick of movement input
  sample() {
    const k = this.keys;
    let mx = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    let mz = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    mx += this.touch.mx; mz += this.touch.mz;
    const inp = {
      mx, mz, yaw: this.yaw,
      sp: k.has('ShiftLeft') || k.has('ShiftRight') || this.touch.sprint || this.touch.autoSprint,
      j: this.jumpEdge, sl: this.slideEdge,
      sc: k.has('KeyE') || k.has('KeyR') || this.touch.scoop,
    };
    this.jumpEdge = false; this.slideEdge = false;
    return inp;
  }

  setActive(a) {
    this.active = a;
    if (!a) { this.keys.clear(); this.mouseDown = false; this.touch.mx = this.touch.mz = 0; }
  }
}
