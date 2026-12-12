// Procedural winter characters with cosmetics + animation.
import * as THREE from 'three';

export const TEAM_COLORS = { r: '#ff4d5e', b: '#3d8bff', f: null };

const geo = {
  torso: new THREE.CylinderGeometry(0.33, 0.4, 0.78, 14),
  ring: new THREE.TorusGeometry(0.37, 0.07, 8, 18),
  head: new THREE.SphereGeometry(0.27, 18, 14),
  eye: new THREE.SphereGeometry(0.035, 8, 6),
  cheek: new THREE.SphereGeometry(0.05, 8, 6),
  arm: new THREE.CylinderGeometry(0.1, 0.09, 0.5, 8),
  glove: new THREE.SphereGeometry(0.11, 10, 8),
  hips: new THREE.CylinderGeometry(0.34, 0.3, 0.3, 12),
  leg: new THREE.CylinderGeometry(0.12, 0.11, 0.5, 8),
  boot: new THREE.BoxGeometry(0.22, 0.18, 0.34),
  scarf: new THREE.TorusGeometry(0.22, 0.075, 8, 18),
  scarfTail: new THREE.BoxGeometry(0.12, 0.34, 0.05),
  ball: new THREE.SphereGeometry(0.16, 12, 10),
  ice: new THREE.BoxGeometry(1.25, 2.1, 1.25),
  pom: new THREE.SphereGeometry(0.08, 8, 6),
  beanie: new THREE.SphereGeometry(0.285, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2),
  brim: new THREE.CylinderGeometry(0.29, 0.29, 0.08, 16),
  cone: new THREE.ConeGeometry(0.25, 0.5, 14),
  topBrim: new THREE.CylinderGeometry(0.38, 0.38, 0.03, 18),
  topBody: new THREE.CylinderGeometry(0.22, 0.24, 0.42, 16),
  flap: new THREE.BoxGeometry(0.1, 0.22, 0.16),
  antler: new THREE.CylinderGeometry(0.025, 0.035, 0.32, 6),
  crownSpike: new THREE.ConeGeometry(0.06, 0.2, 4),
  goggleBand: new THREE.TorusGeometry(0.275, 0.03, 6, 20),
  lens: new THREE.BoxGeometry(0.15, 0.1, 0.05),
  fur: new THREE.TorusGeometry(0.29, 0.07, 8, 18),
  shadow: new THREE.CircleGeometry(0.55, 20),
  teamRing: new THREE.RingGeometry(0.58, 0.68, 28),
};

const matCache = new Map();
export function mat(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshStandardMaterial({ color, roughness: 0.75, ...opts }));
  return matCache.get(key);
}
const shadowMat = new THREE.MeshBasicMaterial({ color: 0x223355, transparent: true, opacity: 0.22, depthWrite: false });
const iceMat = new THREE.MeshPhysicalMaterial({ color: 0xbfe9ff, transparent: true, opacity: 0.55, roughness: 0.08, metalness: 0.1, emissive: 0x3a7bb0, emissiveIntensity: 0.25 });

function mesh(g, m, x = 0, y = 0, z = 0) {
  const o = new THREE.Mesh(g, m);
  o.position.set(x, y, z);
  o.castShadow = true;
  return o;
}

export class Character {
  constructor(look = {}, team = 'f', name = '', isMe = false) {
    this.root = new THREE.Group();
    this.look = look;
    this.team = team;
    this.name = name;
    this.isMe = isMe;
    this.phase = Math.random() * 10;
    this.throwAnim = 0;
    this.emote = null; this.emoteT = 0;
    this.hitFlash = 0;
    this.build();
  }

  build() {
    const L = this.look;
    const teamCol = TEAM_COLORS[this.team] || L.color || '#4cc9f0';
    const accent = L.accent || '#ffffff';
    const jacket = mat(teamCol).clone(); // unique: used for hit flash
    const accentM = mat(accent);
    const pants = mat('#2b3345');
    const skin = mat(L.skin || '#f2c7a5', { roughness: 0.6 });
    const glove = mat(L.gloves || '#333a4d');
    const boot = mat(L.boots || '#3b2f2f');
    const scarf = mat(L.scarf || '#ff5d73');
    this.jacketMat = jacket;

    const body = (this.body = new THREE.Group());
    this.root.add(body);
    const sh = new THREE.Mesh(geo.shadow, shadowMat);
    sh.rotation.x = -Math.PI / 2; sh.position.y = 0.02;
    this.root.add(sh);
    this.shadow = sh;
    if (this.team !== 'f' && !this.isMe) {
      const tr = new THREE.Mesh(geo.teamRing, new THREE.MeshBasicMaterial({ color: teamCol, transparent: true, opacity: 0.55, depthWrite: false }));
      tr.rotation.x = -Math.PI / 2; tr.position.y = 0.03;
      this.root.add(tr);
    }

    // legs
    this.legs = [];
    for (const s of [-1, 1]) {
      const piv = new THREE.Group();
      piv.position.set(0.16 * s, 0.68, 0);
      piv.add(mesh(geo.leg, pants, 0, -0.25, 0));
      const b = mesh(geo.boot, boot, 0, -0.56, -0.05);
      piv.add(b);
      body.add(piv);
      this.legs.push(piv);
    }
    body.add(mesh(geo.hips, pants, 0, 0.72, 0));
    const torso = mesh(geo.torso, jacket, 0, 1.12, 0);
    body.add(torso);
    // jacket style
    const style = L.style || 'puffer';
    if (style === 'puffer') {
      for (const y of [0.88, 1.12, 1.36]) {
        const r = mesh(geo.ring, y === 1.12 ? accentM : jacket, 0, y, 0);
        r.rotation.x = Math.PI / 2; r.scale.set(y === 1.36 ? 0.9 : 1.02, y === 1.36 ? 0.9 : 1.02, 1);
        body.add(r);
      }
    } else if (style === 'parka') {
      const hem = mesh(geo.ring, accentM, 0, 0.76, 0); hem.rotation.x = Math.PI / 2; hem.scale.set(1.08, 1.08, 1.2);
      body.add(hem);
      const zip = mesh(new THREE.BoxGeometry(0.04, 0.7, 0.02), accentM, 0, 1.12, -0.39);
      body.add(zip);
    } else {
      const stripe = mesh(new THREE.BoxGeometry(0.8, 0.1, 0.82), accentM, 0, 1.2, 0);
      stripe.scale.set(0.95, 1, 0.95);
      body.add(stripe);
    }

    // arms (pivot at shoulder)
    this.arms = [];
    const sleeve = style === 'vest' ? accentM : jacket;
    for (const s of [-1, 1]) {
      const piv = new THREE.Group();
      piv.position.set(0.44 * s, 1.4, 0);
      piv.add(mesh(geo.arm, sleeve, 0, -0.25, 0));
      piv.add(mesh(geo.glove, glove, 0, -0.52, 0));
      body.add(piv);
      this.arms.push(piv);
    }
    // held snowball in right glove
    this.held = mesh(geo.ball, mat('#ffffff', { roughness: 0.9 }), 0, -0.6, -0.08);
    this.arms[1].add(this.held);

    // scarf
    const sc = mesh(geo.scarf, scarf, 0, 1.5, 0); sc.rotation.x = Math.PI / 2;
    body.add(sc);
    const tail = mesh(geo.scarfTail, scarf, 0.12, 1.32, -0.25); tail.rotation.x = 0.25;
    body.add(tail);
    this.scarfTail = tail;

    // head
    const head = (this.head = new THREE.Group());
    head.position.y = 1.78;
    body.add(head);
    head.add(mesh(geo.head, skin));
    const eyeM = mat('#1b1b2f', { roughness: 0.3 });
    head.add(mesh(geo.eye, eyeM, -0.09, 0.04, -0.24));
    head.add(mesh(geo.eye, eyeM, 0.09, 0.04, -0.24));
    const cheekM = mat('#ff9aa2', { roughness: 0.8 });
    head.add(mesh(geo.cheek, cheekM, -0.15, -0.05, -0.2));
    head.add(mesh(geo.cheek, cheekM, 0.15, -0.05, -0.2));
    if (style === 'parka') {
      const fur = mesh(geo.fur, mat('#f3eee6', { roughness: 1 }), 0, 0, 0.02);
      head.add(fur);
    }
    if (L.goggles) {
      const band = mesh(geo.goggleBand, mat('#222'), 0, 0.1, 0); band.rotation.x = Math.PI / 2;
      head.add(band);
      const lensM = mat('#ffb347', { metalness: 0.6, roughness: 0.15, emissive: '#663300', emissiveIntensity: 0.3 });
      head.add(mesh(geo.lens, lensM, -0.09, 0.1, -0.25));
      head.add(mesh(geo.lens, lensM, 0.09, 0.1, -0.25));
    }
    this.buildHat(head, L.hat || 'beanie', teamCol, accent);

    // ice block for frozen state
    this.ice = new THREE.Mesh(geo.ice, iceMat);
    this.ice.position.y = 1.0;
    this.ice.visible = false;
    this.root.add(this.ice);

    // name tag
    if (!this.isMe) {
      this.tagCanvas = document.createElement('canvas');
      this.tagCanvas.width = 256; this.tagCanvas.height = 72;
      this.tagTex = new THREE.CanvasTexture(this.tagCanvas);
      this.tagTex.colorSpace = THREE.SRGBColorSpace;
      this.tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tagTex, depthTest: false, transparent: true }));
      this.tag.scale.set(2.0, 0.56, 1);
      this.tag.position.y = 2.65;
      this.tag.renderOrder = 10;
      this.root.add(this.tag);
      this.drawTag(100);
    }
  }

  buildHat(head, hat, teamCol, accent) {
    const g = new THREE.Group();
    head.add(g);
    if (hat === 'beanie') {
      const m = mat(accent === '#ffffff' ? teamCol : accent);
      g.add(mesh(geo.beanie, m, 0, 0.02, 0));
      g.add(mesh(geo.brim, mat('#ffffff'), 0, 0.04, 0));
      g.add(mesh(geo.pom, mat('#ffffff'), 0, 0.33, 0));
    } else if (hat === 'trapper') {
      const m = mat('#7a5230');
      g.add(mesh(geo.beanie, m, 0, 0.02, 0));
      const fm = mat('#efe6d8', { roughness: 1 });
      g.add(mesh(geo.flap, fm, -0.26, -0.06, 0));
      g.add(mesh(geo.flap, fm, 0.26, -0.06, 0));
      g.add(mesh(geo.brim, fm, 0, 0.05, 0));
    } else if (hat === 'santa') {
      const c = mesh(geo.cone, mat('#d62828'), 0.04, 0.33, 0.05); c.rotation.z = -0.35;
      g.add(c);
      g.add(mesh(geo.brim, mat('#ffffff'), 0, 0.12, 0));
      g.add(mesh(geo.pom, mat('#ffffff'), 0.16, 0.55, 0.05));
    } else if (hat === 'tophat') {
      const m = mat('#1d2233', { roughness: 0.4 });
      g.add(mesh(geo.topBrim, m, 0, 0.18, 0));
      g.add(mesh(geo.topBody, m, 0, 0.39, 0));
      const band = mesh(new THREE.CylinderGeometry(0.245, 0.245, 0.07, 16), mat('#7bdff2', { emissive: '#2a6f86', emissiveIntensity: 0.6 }), 0, 0.23, 0);
      g.add(band);
    } else if (hat === 'helmet') {
      const m = mat(teamCol, { metalness: 0.3, roughness: 0.35 });
      const h = mesh(new THREE.SphereGeometry(0.31, 16, 10, 0, Math.PI * 2, 0, Math.PI / 1.8), m, 0, 0.0, 0.02);
      g.add(h);
      g.add(mesh(new THREE.BoxGeometry(0.05, 0.05, 0.5), mat('#ffffff'), 0, 0.3, 0.02));
    } else if (hat === 'antlers') {
      g.add(mesh(geo.beanie, mat('#8b5a2b'), 0, 0.01, 0));
      for (const s of [-1, 1]) {
        const a = mesh(geo.antler, mat('#c8a165'), 0.16 * s, 0.35, 0); a.rotation.z = -0.5 * s;
        const b = mesh(geo.antler, mat('#c8a165'), 0.28 * s, 0.48, -0.02); b.rotation.z = 0.3 * s; b.scale.y = 0.6;
        g.add(a, b);
      }
      g.add(mesh(geo.pom, mat('#ff2244', { emissive: '#aa0011', emissiveIntensity: 0.6 }), 0, -0.02, -0.29));
    } else if (hat === 'crown') {
      const m = mat('#bfefff', { metalness: 0.5, roughness: 0.1, emissive: '#4fb3e8', emissiveIntensity: 0.5, transparent: true, opacity: 0.9 });
      g.add(mesh(new THREE.CylinderGeometry(0.24, 0.26, 0.1, 10, 1, true), m, 0, 0.24, 0));
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        g.add(mesh(geo.crownSpike, m, Math.sin(a) * 0.23, 0.36, Math.cos(a) * 0.23));
      }
    }
  }

  drawTag(hp, teamColor) {
    if (!this.tagCanvas) return;
    const c = this.tagCanvas.getContext('2d');
    c.clearRect(0, 0, 256, 72);
    const col = teamColor || TEAM_COLORS[this.team] || '#ffffff';
    c.font = '700 30px "Fredoka", "Trebuchet MS", sans-serif';
    c.textAlign = 'center';
    c.lineWidth = 6;
    c.strokeStyle = 'rgba(10,20,40,0.75)';
    c.strokeText(this.name, 128, 32);
    c.fillStyle = col;
    c.fillText(this.name, 128, 32);
    c.fillStyle = 'rgba(10,20,40,0.6)';
    c.fillRect(58, 46, 140, 12);
    c.fillStyle = hp > 50 ? '#7cf2c6' : hp > 25 ? '#ffd166' : '#ff5d73';
    c.fillRect(60, 48, 136 * Math.max(0, hp) / 100, 8);
    this.tagTex.needsUpdate = true;
    this.lastTagHp = hp;
  }

  // st: {speed, grounded, sliding, scooping, frozen, charge, sprint, hp, ammo, carry}
  update(dt, st, camPos) {
    this.phase += dt * (st.speed > 0.5 ? 2.2 + st.speed * 0.9 : 0);
    const walk = Math.min(1, st.speed / 6);
    const sw = Math.sin(this.phase) * 0.8 * walk;
    this.ice.visible = !!st.frozen;
    this.hitFlash = Math.max(0, this.hitFlash - dt * 4);
    this.jacketMat.emissive?.setRGB(this.hitFlash * 0.8, this.hitFlash * 0.8, this.hitFlash);
    if (this.tag) {
      const hpq = Math.ceil(st.hp / 5) * 5;
      if (hpq !== this.lastTagHp) this.drawTag(hpq);
      const d = camPos ? camPos.distanceTo(this.root.position) : 0;
      this.tag.visible = !st.frozen && (st.showTag !== false) && d < 60;
    }
    if (st.frozen) {
      this.body.rotation.set(0, 0, 0);
      return;
    }
    const b = this.body;
    let lean = 0, bob = Math.abs(Math.cos(this.phase)) * 0.06 * walk;
    let legA = sw, armA = -sw * 0.9;
    let armR = armA, armL = -armA;
    let armRz = 0, armLz = 0;

    if (!st.grounded) { legA = 0.5; bob = 0; armR = -0.6; armL = -0.6; }
    if (st.sliding) { lean = -0.5; legA = 1.0; armR = -1.2; armL = -1.2; bob = -0.25; }
    if (st.scooping) {
      lean = 0.8; armR = 1.0 + Math.sin(performance.now() / 120) * 0.3; armL = 1.0 - Math.sin(performance.now() / 120) * 0.3; bob = -0.18;
    }
    if (st.sprint && st.grounded && !st.sliding) lean = 0.22;
    // charging wind-up / throw follow-through
    if (st.charge > 0.01) { armR = 3.0 + st.charge * 0.8; armRz = -0.2; lean -= 0.05; }
    if (this.throwAnim > 0) {
      this.throwAnim -= dt;
      const k = this.throwAnim / 0.3;
      armR = 0.6 + k * 3.0; armRz = 0;
      lean += 0.25 * (1 - k);
    }
    // emotes
    if (this.emote) {
      this.emoteT += dt;
      const t = this.emoteT;
      if (this.emote === 'wave') { armR = Math.PI - 0.2; armRz = Math.sin(t * 12) * 0.4 - 0.3; }
      else if (this.emote === 'dance') { b.rotation.y = Math.sin(t * 8) * 0.5; armR = 2.5 + Math.sin(t * 8); armL = 2.5 - Math.sin(t * 8); bob = Math.abs(Math.sin(t * 8)) * 0.2; legA = Math.sin(t * 8) * 0.5; }
      else if (this.emote === 'laugh') { lean = 0.2 + Math.sin(t * 25) * 0.08; armR = -0.3; armL = -0.3; armRz = 0.8; armLz = -0.8; }
      else if (this.emote === 'flex') { armR = Math.PI / 2; armL = Math.PI / 2; armRz = -1.3; armLz = 1.3; bob = 0.05; }
      else if (this.emote === 'cool') { armR = 0.9; armL = 0.9; armRz = 1.0; armLz = -1.0; lean = -0.1; }
      else if (this.emote === 'snow') { armRz = -1.2 - Math.sin(t * 6) * 0.5; armLz = 1.2 + Math.sin(t * 6) * 0.5; armR = 0; armL = 0; }
      if (t > 2.2) { this.emote = null; b.rotation.y = 0; }
    }
    b.rotation.x = lerp(b.rotation.x, -lean * 0.6, Math.min(1, dt * 12));
    b.position.y = lerp(b.position.y, bob, Math.min(1, dt * 14));
    this.legs[0].rotation.x = legA; this.legs[1].rotation.x = -legA;
    if (st.sliding) { this.legs[0].rotation.x = 1.1; this.legs[1].rotation.x = 0.9; }
    this.arms[1].rotation.x = lerp(this.arms[1].rotation.x, armR, Math.min(1, dt * 18));
    this.arms[0].rotation.x = lerp(this.arms[0].rotation.x, armL, Math.min(1, dt * 18));
    this.arms[1].rotation.z = lerp(this.arms[1].rotation.z, armRz, Math.min(1, dt * 14));
    this.arms[0].rotation.z = lerp(this.arms[0].rotation.z, armLz, Math.min(1, dt * 14));
    this.scarfTail.rotation.x = 0.25 + walk * 0.6 + Math.sin(this.phase * 0.5) * 0.1;
    this.held.visible = st.ammo > 0 || st.charge > 0.01;
  }

  playEmote(e) { this.emote = e; this.emoteT = 0; }
  flash() { this.hitFlash = 1; }

  dispose() {
    if (this.tagTex) this.tagTex.dispose();
    this.root.removeFromParent();
  }
}

function lerp(a, b, t) { return a + (b - a) * t; }
