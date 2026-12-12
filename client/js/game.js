// Core client: rendering, prediction/reconciliation, interpolation, snowballs, events.
import * as THREE from 'three';
import * as Sim from './sim.js';
import { World } from './world.js';
import { Character } from './character.js';
import { HUD, esc } from './hud.js';
import { Input } from './input.js';
import { audio } from './audio.js';
import { profile, qualityLevel, COSMETICS } from './profile.js';

const INTERP = 0.13;
const MODE_HINT = {
  tdm: 'Freeze enemies to score',
  ffa: 'Freeze everyone!',
  ctf: 'Grab the enemy flag and bring it home',
  dom: 'Capture and hold A · B · C',
};

export class Game {
  constructor(net, ui) {
    this.net = net;
    this.ui = ui; // callbacks into main.js: onEnd, onPause, onTeamPicker
    this.canvas = document.getElementById('c');
    this.quality = qualityLevel();
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: this.quality !== 'low', powerPreference: 'high-performance' }));
    r.setPixelRatio(Math.min(devicePixelRatio, this.quality === 'high' ? 2 : this.quality === 'med' ? 1.5 : 1));
    r.shadowMap.enabled = this.quality === 'high';
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    this.camera = new THREE.PerspectiveCamera(70, 1, 0.1, 900);
    this.world = new World(r, this.quality);
    this.hud = new HUD();
    this.input = new Input(this.canvas, {
      onEmote: (i) => this.emote(i),
      onScoreboard: (on) => { this.sbOpen = on; this.refreshScoreboard(); },
      onPause: () => this.playing && this.ui.onPause(),
      onTeam: () => this.playing && this.mode !== 'ffa' && this.ui.onTeamPicker(),
    });
    this.playing = false;
    this.previewing = false;
    this.chars = new Map();
    this.roster = new Map();
    this.snaps = [];
    this.balls = [];
    this.pending = [];
    this.seq = 0;
    this.cid = 0;
    this.acc = 0;
    this.visOff = new THREE.Vector3();
    this.shake = 0;
    this.fpsT = 0; this.fpsN = 0;
    this.last = performance.now();
    addEventListener('resize', () => this.resize());
    this.resize();
    this.bindNet();
    requestAnimationFrame((t) => this.frame(t));
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const mm = document.getElementById('minimap');
    const size = Math.min(w, h) < 500 ? 120 : 176;
    mm.width = mm.height = size * Math.min(2, devicePixelRatio);
    mm.style.width = mm.style.height = size + 'px';
  }

  // ---------------------------------------------------------------- menu preview
  async preview(mapId) {
    try {
      const res = await fetch(`/map/${mapId}.json`);
      const map = await res.json();
      if (this.playing) return;
      this.world.build(map);
      this.previewing = true;
      this.previewT = Math.random() * 10;
    } catch (e) { console.warn('preview failed', e); }
  }

  // ---------------------------------------------------------------- session
  start(msg) {
    this.previewing = false;
    this.playing = true;
    this.myId = msg.you;
    this.room = msg.room;
    this.mode = msg.room.mode;
    this.map = msg.map;
    this.world.build(msg.map);
    for (const c of this.chars.values()) c.dispose();
    this.chars.clear();
    this.roster.clear();
    for (const p of msg.roster) this.roster.set(p.i, p);
    this.snaps = [];
    this.balls.forEach((b) => (b.mesh.visible = false));
    this.balls = [];
    this.pending = [];
    this.lastSnap = null;
    const meR = this.roster.get(this.myId);
    this.me = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, grounded: true, stam: 100, stamCd: 0, slideT: 0, slideCd: 0, perk: profile.perk, carry: null, frozen: false, hp: 100, am: 3, mam: 5, sct: 0 };
    this.meServer = null;
    this.myTeam = meR ? meR.tm : 'f';
    this.hud.setup(this.mode, this.myTeam, this.room);
    this.hud.show(true);
    this.input.setActive(true);
    this.input.pitch = 0.05;
    this.spawnedOnce = false;
    this.ended = false;
    this.hud.banner(this.room.private ? `Room ${this.room.code}` : this.map.name, MODE_HINT[this.mode]);
    this.syncChars();
  }

  stop() {
    this.playing = false;
    this.input.setActive(false);
    this.hud.show(false);
    this.hud.scoreboard(false);
    for (const c of this.chars.values()) c.dispose();
    this.chars.clear();
    if (document.pointerLockElement) document.exitPointerLock();
  }

  pause(on) {
    this.input.setActive(!on && this.playing);
    if (on && document.pointerLockElement) document.exitPointerLock();
  }

  bindNet() {
    this.net.on('s', (m) => this.onSnap(m));
  }

  // ---------------------------------------------------------------- roster/characters
  syncChars() {
    for (const [id, p] of this.roster) {
      let c = this.chars.get(id);
      const sig = JSON.stringify(p.lk) + p.tm;
      if (c && c.sig !== sig) { c.dispose(); this.chars.delete(id); c = null; }
      if (!c) {
        c = new Character(p.lk || {}, p.tm, p.n + (p.b ? ' 🤖' : ''), id === this.myId);
        c.sig = sig;
        c.id = id;
        c.dist = 0; c.side = 1;
        this.world.scene.add(c.root);
        this.chars.set(id, c);
      }
    }
    for (const [id, c] of this.chars) if (!this.roster.has(id)) { c.dispose(); this.chars.delete(id); }
    const meR = this.roster.get(this.myId);
    if (meR && meR.tm !== this.myTeam) {
      this.myTeam = meR.tm;
      this.hud.setup(this.mode, this.myTeam, this.room);
      this.hud.banner(meR.tm === 'r' ? 'You joined RED' : 'You joined BLUE', '', meR.tm);
    }
  }

  // ---------------------------------------------------------------- snapshots
  onSnap(m) {
    if (!this.playing) return;
    if (m.ro) {
      this.roster.clear();
      for (const p of m.ro) this.roster.set(p.i, p);
      this.syncChars();
      this.refreshScoreboard();
    }
    const players = new Map();
    for (const a of m.p) players.set(a[0], { x: a[1], y: a[2], z: a[3], yaw: a[4], f: a[5], hp: a[6], carry: a[7], ch: a[8] });
    this.snaps.push({ st: m.st, players });
    while (this.snaps.length > 30) this.snaps.shift();
    this.lastSnap = m;
    this.reconcile(m.me);
    for (const ev of m.ev) this.onEvent(ev, m.st);
    this.hud.setScore(m, [...this.roster.values()], this.myId);
    audio.setWind(m.w);
  }

  reconcile(ms) {
    const me = this.me;
    const wasFrozen = me.frozen;
    const bx = me.x, by = me.y, bz = me.z;
    Object.assign(me, {
      x: ms.x, y: ms.y, z: ms.z, vx: ms.vx, vy: ms.vy, vz: ms.vz, grounded: ms.g, stam: ms.st, stamCd: ms.sc,
      slideCd: ms.sd, slideT: ms.sT, hp: ms.hp, am: ms.am, mam: ms.mam, frozen: ms.fr, carry: ms.cr, sct: ms.sct, frT: ms.frT, prot: ms.pr,
    });
    this.pending = this.pending.filter((i) => i.s > ms.ack);
    if (!me.frozen) for (const inp of this.pending) Sim.step(me, inp, this.map, Sim.DT);
    const err = new THREE.Vector3(bx - me.x, by - me.y, bz - me.z);
    if (!this.spawnedOnce || err.length() > 4 || wasFrozen !== me.frozen) {
      this.visOff.set(0, 0, 0);
      if (!this.spawnedOnce || (wasFrozen && !me.frozen)) {
        // face into the map on (re)spawn
        this.input.yaw = me.z < 0 ? Math.PI : 0;
        if (this.myTeam === 'f') this.input.yaw = Math.atan2(me.x, me.z);
        this.input.pitch = 0.05;
      }
      this.spawnedOnce = true;
    } else this.visOff.add(err);
    this.hud.frozen(me.frozen, ms.frT);
  }

  onEvent(ev, st) {
    const P = (id) => this.roster.get(id);
    const meId = this.myId;
    const myPos = this.me;
    const distTo = (x, z) => Math.hypot(x - myPos.x, z - myPos.z);
    const panOf = (x, z) => {
      const yaw = this.input.yaw;
      const rx = Math.cos(yaw), rz = -Math.sin(yaw);
      return ((x - myPos.x) * rx + (z - myPos.z) * rz) / Math.max(5, distTo(x, z));
    };
    switch (ev.t) {
      case 'th': {
        if (ev.o === meId) {
          const b = this.balls.find((q) => q.cid === ev.cid && q.own);
          if (b) b.sid = ev.id;
          return;
        }
        this.balls.push({ sid: ev.id, own: false, x0: ev.x, y0: ev.y, z0: ev.z, vx: ev.vx, vy: ev.vy, vz: ev.vz, t0: ev.t0, mesh: this.takeBall() });
        const c = this.chars.get(ev.o);
        if (c) c.throwAnim = 0.3;
        audio.play('throw', distTo(ev.x, ev.z), panOf(ev.x, ev.z));
        break;
      }
      case 'imp': case 'hit': {
        const b = this.balls.find((q) => q.sid === ev.id);
        if (b) { b.endT = st; b.end = [ev.x, ev.y, ev.z]; if (b.own) this.killBall(b); }
        else this.world.burst(ev.x, ev.y, ev.z, 14);
        if (ev.t === 'imp') { if (!b) audio.play('impact', distTo(ev.x, ev.z), panOf(ev.x, ev.z)); break; }
        const c = this.chars.get(ev.v);
        if (c) c.flash();
        this.world.burst(ev.x, ev.y, ev.z, 26, [1, 1, 1], 5);
        if (ev.v === meId) {
          const a = P(ev.a);
          const ac = a && this.lastSnap?.p.find((q) => q[0] === ev.a);
          let ang = null;
          if (ac) ang = Math.atan2(ac[1] - myPos.x, ac[3] - myPos.z) - Math.atan2(-Math.sin(this.input.yaw), -Math.cos(this.input.yaw));
          this.hud.damage(ev.d, ang == null ? null : -ang);
          if (profile.settings.shake) this.shake = Math.min(1, this.shake + 0.5);
          audio.play('hit');
        } else {
          audio.play('impact', distTo(ev.x, ev.z), panOf(ev.x, ev.z));
        }
        if (ev.a === meId) { this.hud.hitMarker(ev.hs, false); audio.play('hitmark'); }
        break;
      }
      case 'kill': {
        const a = P(ev.a), v = P(ev.v);
        const icon = ev.hs ? '🎯' : '❄️';
        this.hud.killFeed(ev.a ? `${this.hud.nameHtml(a)} <span class="ic">${icon}</span> ${this.hud.nameHtml(v)}` : `${this.hud.nameHtml(v)} <span class="ic">❄️</span> froze`,
          ev.a === meId ? 'mine' : ev.v === meId ? 'died' : '');
        const vc = this.chars.get(ev.v);
        if (vc) audio.play('freeze', distTo(vc.root.position.x, vc.root.position.z));
        if (ev.a === meId && ev.v !== meId) { this.hud.hitMarker(ev.hs, true); this.hud.banner(`FROZE ${v ? v.n : ''}`, ev.hs ? 'Headshot! +140' : '+100', 'kill'); }
        if (ev.v === meId) this.hud.banner('FROZEN SOLID', a ? `by ${a.n}` : '', 'dead');
        break;
      }
      case 'flag': {
        const p = P(ev.p);
        const mine = ev.tm === this.myTeam;
        const txt = { take: `${p ? p.n : '?'} took the ${ev.tm === 'r' ? 'RED' : 'BLUE'} flag`, drop: `${ev.tm === 'r' ? 'Red' : 'Blue'} flag dropped`, ret: `${ev.tm === 'r' ? 'Red' : 'Blue'} flag returned`, cap: `${p ? p.n : '?'} captured the ${ev.tm === 'r' ? 'RED' : 'BLUE'} flag!` }[ev.k];
        this.hud.killFeed(`🚩 ${esc(txt)}`, mine ? 'died' : 'mine');
        if (ev.k === 'cap') { this.hud.banner(mine ? 'FLAG LOST' : 'FLAG CAPTURED!', txt, mine ? 'dead' : 'kill'); audio.play('capture'); }
        else if (ev.k === 'take') { audio.play('flag'); if (ev.p === meId) this.hud.banner('YOU HAVE THE FLAG', 'Bring it home!', 'kill'); }
        break;
      }
      case 'dom': {
        const ours = ev.tm === this.myTeam;
        this.hud.killFeed(`🏰 ${ev.tm === 'r' ? 'Red' : 'Blue'} captured <b>${ev.n}</b>`, ours ? 'mine' : 'died');
        audio.play(ours ? 'capture' : 'flag');
        break;
      }
      case 'emo': {
        const c = this.chars.get(ev.p);
        if (c) { c.playEmote(ev.e); this.emoteBubble(c, ev.e); audio.play('emote', c === this.chars.get(meId) ? 0 : distTo(c.root.position.x, c.root.position.z)); }
        break;
      }
      case 'msg':
        this.hud.killFeed(`<span class="sys">${esc(ev.s)}</span>`, 'sys');
        break;
    }
  }

  emoteBubble(c, e) {
    const em = COSMETICS.emotes.find((x) => x.id === e);
    if (!em) return;
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.beginPath(); ctx.arc(64, 58, 50, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.moveTo(52, 100); ctx.lineTo(64, 124); ctx.lineTo(76, 100); ctx.fill();
    ctx.font = '60px serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(em.icon, 64, 62);
    const tex = new THREE.CanvasTexture(cv);
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
    s.scale.set(1.1, 1.1, 1); s.position.y = 3.4; s.renderOrder = 11;
    c.root.add(s);
    setTimeout(() => { s.removeFromParent(); tex.dispose(); }, 2300);
  }

  emote(i) {
    if (!this.playing) return;
    const unlockedEmotes = COSMETICS.emotes.filter((e) => !e.lvl || e.lvl <= this.ui.level());
    const e = i == null ? profile.emote : unlockedEmotes[i]?.id;
    if (e) this.net.send({ t: 'emote', e });
  }

  refreshScoreboard() {
    if (this.playing) this.hud.scoreboard(!!this.sbOpen, [...this.roster.values()], this.myId, this.mode, this.room);
  }

  // ---------------------------------------------------------------- snowballs
  takeBall() {
    const m = this.world.ballPool.find((b) => !b.visible);
    if (m) m.visible = true;
    return m;
  }

  killBall(b) {
    const pos = b.end || [b.mesh?.position.x, b.mesh?.position.y, b.mesh?.position.z];
    if (pos[0] != null) this.world.burst(pos[0], pos[1], pos[2], 16);
    if (b.mesh) b.mesh.visible = false;
    b.dead = true;
  }

  aimSolution(charge) {
    const cam = this.camera;
    const dir = new THREE.Vector3(); cam.getWorldDirection(dir);
    const o = cam.position;
    let t = this.world.raycast(o, dir, 120);
    // also aim at characters under the crosshair
    for (const [id, c] of this.chars) {
      if (id === this.myId) continue;
      const p = c.root.position;
      const cx = p.x - o.x, cy = p.y + 1.0 - o.y, cz = p.z - o.z;
      const along = cx * dir.x + cy * dir.y + cz * dir.z;
      if (along <= 0 || along > t) continue;
      const px = o.x + dir.x * along - p.x, py = o.y + dir.y * along - (p.y + 1.0), pz = o.z + dir.z * along - p.z;
      if (px * px + pz * pz < 0.36 && Math.abs(py) < 1.0) t = along;
    }
    const tx = o.x + dir.x * t, ty = o.y + dir.y * t, tz = o.z + dir.z * t;
    const me = this.me;
    const yaw0 = this.input.yaw;
    const org = Sim.throwOrigin(me, yaw0);
    const yaw = Math.atan2(-(tx - org.x), -(tz - org.z));
    const dist = Math.hypot(tx - org.x, tz - org.z);
    const v = Sim.throwSpeed(charge);
    let pitch = Sim.solvePitch(dist, ty - org.y, v);
    if (pitch == null) pitch = Math.min(0.78, this.input.pitch + 0.35);
    const y = Math.abs(((yaw - yaw0 + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI) < 0.6 ? yaw : yaw0;
    return { yaw: y, pitch, v, org };
  }

  // ---------------------------------------------------------------- tick
  fixedTick() {
    const me = this.me;
    const inp = this.input.sample();
    inp.s = ++this.seq;
    inp.ch = this.input.charge();
    if (this.input.released) {
      this.input.released = false;
      const charge = this.lastCharge || 0;
      if (!me.frozen && me.am > 0 && !(this.throwCd > 0) && this.lastSnap?.ms === 'playing') {
        const a = this.aimSolution(charge);
        const cid = ++this.cid;
        inp.th = { p: +a.pitch.toFixed(4), c: +charge.toFixed(3), cid, y: +a.yaw.toFixed(4) };
        const cp = Math.cos(a.pitch);
        const org = Sim.throwOrigin(me, a.yaw);
        this.balls.push({ own: true, cid, x0: org.x, y0: org.y, z0: org.z, vx: -Math.sin(a.yaw) * cp * a.v, vy: Math.sin(a.pitch) * a.v, vz: -Math.cos(a.yaw) * cp * a.v, lt0: performance.now() / 1000, mesh: this.takeBall() });
        me.am -= 1;
        this.throwCd = me.perk === 'pitcher' ? 0.28 : 0.42;
        const c = this.chars.get(this.myId); if (c) c.throwAnim = 0.3;
        audio.play('throw');
      }
    }
    this.lastCharge = inp.ch;
    if (this.throwCd > 0) this.throwCd -= Sim.DT;
    this.net.send({ t: 'in', ...inp });
    this.pending.push(inp);
    if (this.pending.length > 90) this.pending.shift();
    const wasG = me.grounded, slideBefore = me.slideT;
    if (!me.frozen) Sim.step(me, inp, this.map, Sim.DT);
    if (inp.j && wasG && !me.grounded) audio.play('jump');
    if (me.slideT > 0 && slideBefore <= 0) audio.play('slide');
    if (me.scooping && !this._scoopSnd) { audio.play('scoop'); this._scoopSnd = 0.5; }
    if (this._scoopSnd) this._scoopSnd = Math.max(0, this._scoopSnd - Sim.DT) || 0;
  }

  // ---------------------------------------------------------------- frame
  frame(t) {
    requestAnimationFrame((tt) => this.frame(tt));
    const dt = Math.min(0.1, (t - this.last) / 1000);
    this.last = t;
    if (this.playing && this.map) this.frameGame(dt);
    else if (this.previewing) this.framePreview(dt);
    else return;
    this.renderer.render(this.world.scene, this.camera);
    if (profile.settings.fps) {
      this.fpsN++; this.fpsT += dt;
      if (this.fpsT > 0.5) { document.getElementById('fps').textContent = Math.round(this.fpsN / this.fpsT) + ' FPS · ' + Math.round(this.net.rtt) + ' ms'; this.fpsN = 0; this.fpsT = 0; }
    }
    document.getElementById('fps').style.display = profile.settings.fps && this.playing ? 'block' : 'none';
  }

  framePreview(dt) {
    this.previewT += dt * 0.05;
    const L = this.world.map.L;
    const a = this.previewT;
    this.camera.position.set(Math.cos(a) * L * 0.95, 16 + Math.sin(a * 0.7) * 4, Math.sin(a) * L * 0.95);
    this.camera.lookAt(0, 3, 0);
    this.camera.fov = 55; this.camera.updateProjectionMatrix();
    this.world.update(dt, this.camera.position, 0.7);
  }

  frameGame(dt) {
    // fixed-step prediction
    this.acc += dt;
    let n = 0;
    while (this.acc >= Sim.DT && n < 5) { this.fixedTick(); this.acc -= Sim.DT; n++; }
    if (n === 5) this.acc = 0;
    this.visOff.multiplyScalar(Math.exp(-dt * 12));

    const me = this.me;
    const meVis = new THREE.Vector3(me.x + this.visOff.x, me.y + this.visOff.y, me.z + this.visOff.z);
    // camera
    const yaw = this.input.yaw, pitch = this.input.pitch;
    const charge = this.input.charge();
    const fwd = new THREE.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const pivot = meVis.clone().add(new THREE.Vector3(0, me.frozen ? 2.2 : 1.65, 0)).addScaledVector(right, me.frozen ? 0 : 0.62);
    let dist = me.frozen ? 7 : me.sprinting ? 4.6 : charge > 0 ? 3.3 : 4.0;
    const back = fwd.clone().negate();
    const hitT = this.world.raycast(pivot, back, dist + 0.3);
    dist = Math.max(0.6, Math.min(dist, hitT - 0.3));
    const camPos = pivot.clone().addScaledVector(back, dist);
    if (camPos.y < 0.4) camPos.y = 0.4;
    this.camPos = (this.camPos || camPos.clone()).lerp(camPos, Math.min(1, dt * 25));
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt * 2.5);
      const s = this.shake * 0.12;
      this.camPos.x += (Math.random() - 0.5) * s; this.camPos.y += (Math.random() - 0.5) * s;
    }
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camPos.clone().add(fwd));
    const targetFov = (me.sprinting ? 78 : charge > 0 ? 62 : 70) + (me.slideT > 0 ? 6 : 0);
    this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 8);
    this.camera.updateProjectionMatrix();

    // interpolated remote players
    const serverNow = this.net.serverNow();
    const rt = serverNow - INTERP;
    const S = this.snaps;
    let a = null, b = null;
    for (let i = S.length - 1; i >= 0; i--) if (S[i].st <= rt) { a = S[i]; b = S[i + 1] || S[i]; break; }
    if (!a && S.length) a = b = S[0];
    const k = a && b && b.st > a.st ? Math.min(1, (rt - a.st) / (b.st - a.st)) : 0;
    const playersForMap = [];
    for (const [id, c] of this.chars) {
      const r = this.roster.get(id);
      if (!r) continue;
      if (id === this.myId) {
        c.root.position.copy(meVis);
        c.root.rotation.y = yaw;
        const sp = Math.hypot(me.vx, me.vz);
        c.update(dt, { speed: me.grounded ? sp : 0, grounded: me.grounded, sliding: me.slideT > 0, scooping: me.scooping, frozen: me.frozen, charge, sprint: me.sprinting, hp: me.hp, ammo: me.am }, this.camPos);
        // hide own body if the camera is very close (e.g. against a wall)
        c.root.visible = dist > 1.0;
        this.footsteps(c, me.x, me.y, me.z, yaw, me.grounded && !me.frozen, dt, true);
        playersForMap.push({ me: true });
        continue;
      }
      const pa = a?.players.get(id), pb = b?.players.get(id) || pa;
      if (!pa) { c.root.visible = false; continue; }
      c.root.visible = true;
      const x = pa.x + (pb.x - pa.x) * k, y = pa.y + (pb.y - pa.y) * k, z = pa.z + (pb.z - pa.z) * k;
      const prev = c.root.position.clone();
      c.root.position.set(x, y, z);
      let dy = pb.yaw - pa.yaw; dy = ((dy + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
      c.root.rotation.y = pa.yaw + dy * k;
      const f = pb.f;
      const sp = dt > 0 ? Math.hypot(x - prev.x, z - prev.z) / dt : 0;
      c.vel = sp;
      c.update(dt, { speed: f & 2 ? Math.min(sp, 12) : 0, grounded: !!(f & 2), sliding: !!(f & 8), scooping: !!(f & 4), frozen: !!(f & 1), charge: pb.ch, sprint: !!(f & 16), hp: pb.hp, ammo: 1 }, this.camPos);
      this.footsteps(c, x, y, z, c.root.rotation.y, !!(f & 2) && !(f & 1), dt, false);
      playersForMap.push({ x, z, team: r.tm, frozen: !!(f & 1), revealed: !!(f & 64) || this.mode === 'ffa' && false });
    }

    // snowballs
    const nowL = performance.now() / 1000;
    for (const bl of this.balls) {
      if (bl.dead || !bl.mesh) continue;
      const tt = bl.own ? nowL - bl.lt0 : rt - bl.t0;
      if (tt < 0) { bl.mesh.visible = false; continue; }
      bl.mesh.visible = true;
      const x = bl.x0 + bl.vx * tt, y = bl.y0 + bl.vy * tt - 0.5 * Sim.BALL_G * tt * tt, z = bl.z0 + bl.vz * tt;
      bl.mesh.position.set(x, y, z);
      if (!bl.own && bl.endT != null && rt >= bl.endT) { this.killBall(bl); audio.play('impact', Math.hypot(x - me.x, z - me.z)); continue; }
      if (bl.own && (y < 0.05 || tt > 4 || this.pointBlocked(x, y, z))) { bl.end = [x, Math.max(0.1, y), z]; this.killBall(bl); audio.play('impact', Math.hypot(x - me.x, z - me.z)); continue; }
      if (tt > 6) this.killBall(bl);
    }
    this.balls = this.balls.filter((q) => !q.dead);

    // aim arc
    const arc = this.world.arc, end = this.world.arcEnd;
    if (charge > 0.01 && !me.frozen && me.am > 0) {
      const sol = this.aimSolution(charge);
      const pos = arc.geometry.attributes.position;
      const cp = Math.cos(sol.pitch);
      const vx = -Math.sin(sol.yaw) * cp * sol.v, vy = Math.sin(sol.pitch) * sol.v, vz = -Math.cos(sol.yaw) * cp * sol.v;
      let last = 0;
      for (let i = 0; i < 40; i++) {
        const tt = i * 0.05;
        const x = sol.org.x + vx * tt, y = sol.org.y + vy * tt - 0.5 * Sim.BALL_G * tt * tt, z = sol.org.z + vz * tt;
        if (i > 0 && (y < 0.05 || this.pointBlocked(x, y, z))) { for (let j = i; j < 40; j++) pos.setXYZ(j, x, Math.max(0.05, y), z); end.position.set(x, Math.max(0.06, y) + 0.02, z); break; }
        pos.setXYZ(i, x, y, z); last = i;
        end.position.set(x, 0.06, z);
      }
      pos.needsUpdate = true;
      arc.computeLineDistances();
      arc.visible = end.visible = true;
      arc.material.opacity = 0.35 + charge * 0.5;
    } else arc.visible = end.visible = false;

    this.world.updateObjectives(this.mode, this.lastSnap, dt);
    this.world.update(dt, this.camPos, this.lastSnap ? this.lastSnap.w : 0.6);

    // HUD
    me.perk = profile.perk;
    this.hud.updateVitals(me, charge, me.stam);
    this.hud.tick(dt, me);
    document.getElementById('crosshair').classList.toggle('charging', charge > 0.01);
    document.getElementById('crosshair').style.setProperty('--c', charge);
    if (this.lastSnap) {
      this.mmT = (this.mmT || 0) + dt;
      if (this.mmT > 1 / 20) { this.mmT = 0; this.hud.minimap(this.map, me, yaw, playersForMap, this.lastSnap, this.myTeam, this.mode); }
      this.hud.objective(this.objectiveText());
    }
  }

  objectiveText() {
    const s = this.lastSnap, me = this.me;
    if (this.mode === 'ctf' && s.fl) {
      if (me.carry) return '🚩 Return the flag to your base!';
      const own = s.fl.find((f) => f.tm === this.myTeam);
      if (own && own.c) return '⚠️ Enemy has your flag — freeze the carrier!';
      if (own && own.d) return '🚩 Your flag is dropped — touch it to return';
      return '';
    }
    if (this.mode === 'dom' && s.pt) {
      const p = s.pt.find((q) => Math.hypot(q.x - me.x, q.z - me.z) < 5);
      if (p) return p.o === this.myTeam ? `🏰 Holding ${p.n}` : `🏰 Capturing ${p.n} — ${Math.round(Math.abs(p.pr) * 100)}%`;
    }
    if (me.am === 0 && !me.frozen) return '';
    return '';
  }

  pointBlocked(x, y, z) {
    for (const o of this.map.obs) {
      if (y > o.h + 0.2) continue;
      if (o.t === 'b') { if (Math.abs(x - o.x) < o.hw + 0.2 && Math.abs(z - o.z) < o.hd + 0.2) return true; }
      else {
        let rr = o.r + 0.2;
        if ((o.k === 'tree' || o.k === 'xtree') && y > 1.2) rr *= 1 - 0.75 * y / o.h;
        if ((x - o.x) ** 2 + (z - o.z) ** 2 < rr * rr) return true;
      }
    }
    return false;
  }

  footsteps(c, x, y, z, yaw, grounded, dt, isMe) {
    if (!grounded) { c.lastFp = null; return; }
    if (c.lastFp) {
      const d = Math.hypot(x - c.lastFp[0], z - c.lastFp[1]);
      if (d < 0.75) return;
    }
    c.lastFp = [x, z];
    c.side = -c.side;
    if (y < 0.1) this.world.footprint(x, y, z, yaw, c.side);
    const dd = isMe ? 0 : Math.hypot(x - this.me.x, z - this.me.z);
    if (dd < 25) audio.play('step', dd * 1.6);
  }
}
