// Map + environment rendering: themed sky, lighting, props, weather, particles, footprints, objectives.
import * as THREE from 'three';
import { mat } from './character.js';

export const THEMES = {
  village: { skyTop: '#5d8fd0', skyBot: '#fde2c2', fog: '#e7ecf3', fogD: [40, 150], sun: '#ffe2b8', sunI: 2.4, amb: '#b9cdf0', ambI: 1.1, sunPos: [60, 45, -40], ground: '#f4f8ff', night: false },
  lake: { skyTop: '#7f9bb8', skyBot: '#e6edf3', fog: '#d9e3ec', fogD: [25, 120], sun: '#e8f1ff', sunI: 1.6, amb: '#c4d4e6', ambI: 1.4, sunPos: [-40, 70, 30], ground: '#eef4fb', night: false },
  xmas: { skyTop: '#070d24', skyBot: '#243762', fog: '#1a2a4d', fogD: [30, 120], sun: '#9fbaff', sunI: 0.9, amb: '#3a4f88', ambI: 1.0, sunPos: [-30, 60, -50], ground: '#d8e4fa', night: true },
  station: { skyTop: '#2f7fd8', skyBot: '#e6f3ff', fog: '#e4f0fb', fogD: [50, 170], sun: '#ffffff', sunI: 2.8, amb: '#bcd8f5', ambI: 1.2, sunPos: [50, 80, 40], ground: '#f7fbff', night: false },
  forest: { skyTop: '#a9b9d2', skyBot: '#f6d2b8', fog: '#dbe3ec', fogD: [18, 95], sun: '#ffd6b0', sunI: 1.7, amb: '#c8d2e4', ambI: 1.3, sunPos: [-60, 30, 50], ground: '#eef3fa', night: false },
};

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

function canvasTex(w, h, draw, repeat) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat); }
  t.anisotropy = 4;
  return t;
}

const snowTex = () => canvasTex(256, 256, (c, w, h) => {
  c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h);
  const r = rng(7);
  for (let i = 0; i < 2600; i++) {
    const v = 225 + r() * 30;
    c.fillStyle = `rgba(${v - 12},${v - 4},${v + 10},${0.25 + r() * 0.3})`;
    c.beginPath(); c.arc(r() * w, r() * h, 0.5 + r() * 3.5, 0, 7); c.fill();
  }
  for (let i = 0; i < 160; i++) { c.fillStyle = 'rgba(255,255,255,0.95)'; c.fillRect(r() * w, r() * h, 1, 1); }
}, 40);

export class World {
  constructor(renderer, quality) {
    this.renderer = renderer;
    this.quality = quality;
    this.scene = new THREE.Scene();
    this.dyn = new THREE.Group();
    this.scene.add(this.dyn);
    this.time = 0;
    this.blinkers = [];
    this.smoke = [];
  }

  build(map) {
    const S = this.scene;
    while (S.children.length) S.remove(S.children[0]);
    this.dyn = new THREE.Group(); S.add(this.dyn);
    this.blinkers = []; this.smoke = [];
    this.map = map;
    const th = (this.theme = THEMES[map.id] || THEMES.village);
    const hi = this.quality === 'high';
    S.fog = new THREE.Fog(th.fog, th.fogD[0], th.fogD[1]);
    S.background = new THREE.Color(th.fog);

    // sky dome
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: new THREE.Color(th.skyTop) }, bot: { value: new THREE.Color(th.skyBot) }, night: { value: th.night ? 1 : 0 } },
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0);} ',
      fragmentShader: `uniform vec3 top; uniform vec3 bot; uniform float night; varying vec3 vP;
        float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,45.164)))*43758.5453); }
        void main(){ float y = clamp(vP.y*1.4+0.1,0.0,1.0); vec3 c = mix(bot, top, pow(y,0.7));
          if(night>0.5){ vec3 q = floor(vP*320.0); float s = step(0.9965, h(q)); c += s*vec3(0.9,0.95,1.0)*smoothstep(0.05,0.4,vP.y);}
          gl_FragColor = vec4(c,1.0);} `,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(400, 32, 16), skyMat);
    sky.renderOrder = -1;
    S.add(sky);
    this.sky = sky;

    // lights
    S.add(new THREE.HemisphereLight(th.amb, '#ffffff', th.ambI));
    const sun = new THREE.DirectionalLight(th.sun, th.sunI);
    sun.position.set(...th.sunPos);
    if (hi) {
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      const sc = sun.shadow.camera;
      sc.left = sc.bottom = -70; sc.right = sc.top = 70; sc.near = 1; sc.far = 250;
      sun.shadow.bias = -0.0006;
      sun.shadow.normalBias = 0.04;
    }
    S.add(sun);
    this.sun = sun;

    // ground
    const L = map.L;
    const gsize = L * 2 + 260;
    const gg = new THREE.PlaneGeometry(gsize, gsize, 80, 80);
    const pos = gg.attributes.position;
    const r = rng(map.L * 13);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i);
      const edge = Math.max(Math.abs(x), Math.abs(y)) - (L + 4);
      let h = 0;
      if (edge > 0) h = edge * 0.18 + Math.sin(x * 0.07) * Math.cos(y * 0.06) * Math.min(edge, 30) * 0.25 + r() * 0.5;
      pos.setZ(i, h);
    }
    gg.computeVertexNormals();
    const ground = new THREE.Mesh(gg, new THREE.MeshStandardMaterial({ color: th.ground, map: snowTex(), roughness: 0.92 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    S.add(ground);

    // ice patches
    for (const c of map.ice) {
      const ice = new THREE.Mesh(new THREE.CircleGeometry(c.r, 48), new THREE.MeshPhysicalMaterial({
        color: '#9fd8f5', roughness: 0.05, metalness: 0.2, clearcoat: 1, transparent: true, opacity: 0.85 }));
      ice.rotation.x = -Math.PI / 2; ice.position.set(c.x, 0.02, c.z); ice.receiveShadow = true;
      S.add(ice);
      const cracks = new THREE.Mesh(new THREE.RingGeometry(c.r - 0.4, c.r, 48), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.6 }));
      cracks.rotation.x = -Math.PI / 2; cracks.position.set(c.x, 0.03, c.z);
      S.add(cracks);
    }

    // boundary: snow banks + fence posts
    const bankM = mat('#f7fbff', { roughness: 1 });
    const bankG = new THREE.SphereGeometry(1, 10, 8);
    const nBank = Math.floor(L * 8 / 3);
    const banks = new THREE.InstancedMesh(bankG, bankM, nBank);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3();
    for (let i = 0; i < nBank; i++) {
      const t = (i / nBank) * 4; const side = Math.floor(t); const f = (t - side) * 2 - 1;
      const e = L + 1.2;
      const px = side === 0 ? f * e : side === 1 ? e : side === 2 ? -f * e : -e;
      const pz = side === 0 ? -e : side === 1 ? f * e : side === 2 ? e : -f * e;
      v.set(px, 0, pz); sc.set(2 + r() * 1.2, 0.8 + r() * 0.8, 2 + r() * 1.2);
      m4.compose(v, q, sc); banks.setMatrixAt(i, m4);
    }
    banks.receiveShadow = true;
    S.add(banks);

    // props
    this.trees = [];
    for (const o of map.obs) this.addProp(o);
    // decorative forest ring outside the arena
    for (let i = 0; i < (hi ? 140 : 70); i++) {
      const a = r() * Math.PI * 2, d = L + 8 + r() * 45;
      this.trees.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, h: 7 + r() * 6, y: Math.max(0, (d - L - 4) * 0.18) });
    }
    this.buildTrees();
    // distant mountains
    const mtnM = new THREE.MeshStandardMaterial({ color: th.night ? '#5f6f99' : '#c9d6e8', roughness: 1, flatShading: true });
    const capM = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, flatShading: true });
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2 + r() * 0.2, d = 230 + r() * 60, h = 50 + r() * 70;
      const m = new THREE.Mesh(new THREE.ConeGeometry(h * 0.9, h, 6), mtnM);
      m.position.set(Math.cos(a) * d, h / 2 - 5, Math.sin(a) * d);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(h * 0.36, h * 0.4, 6), capM);
      cap.position.y = h * 0.3;
      m.add(cap);
      S.add(m);
    }

    this.buildSnowfall();
    this.buildParticles();
    this.buildFootprints();
    this.buildObjectives(map);
    this.buildBalls();
  }

  addProp(o) {
    const S = this.scene;
    const g = new THREE.Group();
    g.position.set(o.x, 0, o.z);
    const snow = mat('#fbfdff', { roughness: 0.95 });
    const add = (geom, m, x, y, z, rx = 0, ry = 0, rz = 0) => {
      const me = new THREE.Mesh(geom, m); me.position.set(x, y, z); me.rotation.set(rx, ry, rz);
      me.castShadow = true; me.receiveShadow = true; g.add(me); return me;
    };
    const night = this.theme.night;
    const k = o.k;
    const seed = rng(Math.abs(Math.round(o.x * 31 + o.z * 17)) + 1);
    if (k === 'tree') { this.trees.push({ x: o.x, z: o.z, h: o.h, y: 0 }); return; }
    if (k === 'house' || k === 'cabin') {
      const w = o.hw * 2, d = o.hd * 2, wallH = k === 'cabin' ? 2.6 : 3.2;
      const woods = ['#8c5a3c', '#a0522d', '#c97b4a', '#6d4c41', '#d9a066', '#b35c44', '#5b7fa3', '#7a8f5c'];
      const wall = mat(woods[Math.floor(seed() * woods.length)]);
      add(new THREE.BoxGeometry(w, wallH, d), wall, 0, wallH / 2, 0);
      const along = o.hw >= o.hd; // ridge along longer side
      const span = along ? d : w, len = along ? w : d;
      const roofH = o.h - wallH;
      const slope = Math.hypot(span / 2 + 0.3, roofH);
      const ang = Math.atan2(roofH, span / 2 + 0.3);
      for (const s of [-1, 1]) {
        const geom = new THREE.BoxGeometry(along ? len + 0.6 : 0.28, 0.28, along ? slope : len + 0.6);
        const gm = along ? [ang * s, 0, 0] : [0, 0, -ang * s];
        const off = (span / 4 + 0.08) * s;
        const roof = add(geom, snow, along ? 0 : off, wallH + roofH / 2 + 0.1, along ? off : 0, ...gm);
        if (!along) roof.geometry = new THREE.BoxGeometry(slope, 0.28, len + 0.6);
      }
      // gables
      const tri = new THREE.Shape([new THREE.Vector2(-span / 2, 0), new THREE.Vector2(span / 2, 0), new THREE.Vector2(0, roofH)]);
      const tg = new THREE.ShapeGeometry(tri);
      for (const s of [-1, 1]) {
        const m = add(tg, wall, along ? (len / 2) * s : 0, wallH, along ? 0 : (len / 2) * s, 0, along ? Math.PI / 2 : 0, 0);
        m.material = wall.clone(); m.material.side = THREE.DoubleSide;
      }
      add(new THREE.BoxGeometry(0.7, 1.6, 0.7), mat('#7d6e66'), (along ? len : span) * 0.2, o.h - 0.2, 0.3);
      add(new THREE.BoxGeometry(0.8, 0.15, 0.8), snow, (along ? len : span) * 0.2, o.h + 0.65, 0.3);
      this.smoke.push({ x: o.x + (along ? len : span) * 0.2, y: o.h + 0.8, z: o.z + 0.3 });
      // windows + door on all sides
      const winM = mat('#ffd98a', { emissive: '#ffb347', emissiveIntensity: night ? 1.6 : 0.5 });
      const frame = mat('#3e2c23');
      for (const s of [-1, 1]) {
        add(new THREE.BoxGeometry(0.9, 0.8, 0.06), winM, -w * 0.22, wallH * 0.58, (d / 2 + 0.02) * s);
        add(new THREE.BoxGeometry(0.9, 0.8, 0.06), winM, w * 0.22, wallH * 0.58, (d / 2 + 0.02) * s);
        add(new THREE.BoxGeometry(0.06, 0.8, 0.9), winM, (w / 2 + 0.02) * s, wallH * 0.58, 0);
      }
      add(new THREE.BoxGeometry(1.0, 1.8, 0.08), frame, 0, 0.9, -d / 2 - 0.03);
      if (night || this.map.id === 'xmas') {
        // string lights along the eaves
        const cols = ['#ff4d5e', '#ffd166', '#7cf2c6', '#3d8bff'];
        for (let i = 0; i < 10; i++) {
          const f = i / 9 - 0.5;
          const bulb = add(new THREE.SphereGeometry(0.09, 6, 4), mat(cols[i % 4], { emissive: cols[i % 4], emissiveIntensity: 2 }), f * w, wallH + 0.05, -d / 2 - 0.12);
          this.blinkers.push(bulb);
        }
      }
      // snow drift around base
      add(new THREE.BoxGeometry(w + 0.5, 0.25, d + 0.5), snow, 0, 0.1, 0);
    } else if (k === 'fort') {
      const w = o.hw * 2, d = o.hd * 2;
      add(new THREE.BoxGeometry(w, o.h, d), mat('#eef5ff', { roughness: 1 }), 0, o.h / 2, 0);
      const n = Math.max(2, Math.round(Math.max(w, d) / 0.9));
      for (let i = 0; i < n; i++) {
        const f = (i + 0.5) / n - 0.5;
        add(new THREE.SphereGeometry(0.42, 8, 6), snow, w > d ? f * w : 0, o.h, w > d ? 0 : f * d).scale.set(1, 0.55, 1);
      }
    } else if (k === 'rock') {
      add(new THREE.DodecahedronGeometry(o.r, 0), mat('#7d8796', { flatShading: true }), 0, o.h * 0.45, 0).scale.set(1, o.h / o.r, 1);
      add(new THREE.SphereGeometry(o.r * 0.85, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), snow, 0, o.h * 0.75, 0).scale.set(1, 0.4, 1);
    } else if (k === 'snowman') {
      const sm = mat('#ffffff', { roughness: 0.9 });
      add(new THREE.SphereGeometry(0.75, 16, 12), sm, 0, 0.65, 0);
      add(new THREE.SphereGeometry(0.55, 16, 12), sm, 0, 1.5, 0);
      add(new THREE.SphereGeometry(0.38, 16, 12), sm, 0, 2.1, 0);
      add(new THREE.ConeGeometry(0.07, 0.4, 8), mat('#ff8c1a'), 0, 2.1, -0.52, -Math.PI / 2);
      const coal = mat('#1d1d1d');
      for (const s of [-1, 1]) add(new THREE.SphereGeometry(0.05, 6, 4), coal, 0.13 * s, 2.2, -0.33);
      for (let i = 0; i < 3; i++) add(new THREE.SphereGeometry(0.06, 6, 4), coal, 0, 1.3 + i * 0.2, -0.52);
      add(new THREE.CylinderGeometry(0.3, 0.3, 0.05, 14), coal, 0, 2.4, 0);
      add(new THREE.CylinderGeometry(0.2, 0.22, 0.35, 14), coal, 0, 2.6, 0);
      add(new THREE.TorusGeometry(0.4, 0.08, 6, 14), mat('#e63946'), 0, 1.8, 0, Math.PI / 2);
      g.rotation.y = seed() * 6.28;
    } else if (k === 'lamp') {
      add(new THREE.CylinderGeometry(0.08, 0.12, 4, 8), mat('#2b2d42', { metalness: 0.6, roughness: 0.4 }), 0, 2, 0);
      const lm = mat('#fff2c4', { emissive: '#ffcc66', emissiveIntensity: night ? 3 : 1.2 });
      add(new THREE.BoxGeometry(0.45, 0.55, 0.45), lm, 0, 4.1, 0);
      add(new THREE.ConeGeometry(0.42, 0.3, 4), snow, 0, 4.55, 0, 0, Math.PI / 4);
      if (night && this.quality !== 'low') {
        const pl = new THREE.PointLight('#ffbe6b', 12, 14, 2);
        pl.position.y = 3.8; g.add(pl);
      }
    } else if (k === 'crate') {
      add(new THREE.BoxGeometry(o.hw * 2, o.h, o.hd * 2), mat('#a8743f'), 0, o.h / 2, 0);
      add(new THREE.BoxGeometry(o.hw * 2 + 0.04, 0.12, o.hd * 2 + 0.04), mat('#6e4a26'), 0, o.h * 0.5, 0);
      add(new THREE.BoxGeometry(o.hw * 2 + 0.05, 0.14, o.hd * 2 + 0.05), snow, 0, o.h + 0.05, 0);
    } else if (k === 'well') {
      add(new THREE.CylinderGeometry(o.r, o.r + 0.1, o.h, 18), mat('#8d99ae', { flatShading: true }), 0, o.h / 2, 0);
      add(new THREE.CylinderGeometry(o.r - 0.3, o.r - 0.3, 0.05, 18), mat('#9fd8f5', { roughness: 0.05 }), 0, o.h - 0.1, 0);
      for (const s of [-1, 1]) add(new THREE.CylinderGeometry(0.08, 0.08, 2.2, 6), mat('#6d4c41'), o.r * 0.8 * s, o.h + 1.1, 0);
      add(new THREE.ConeGeometry(o.r + 0.4, 1.1, 4), snow, 0, o.h + 2.6, 0, 0, Math.PI / 4);
    } else if (k === 'hut') {
      const cols = ['#e63946', '#3d8bff', '#ffb703', '#2a9d8f'];
      add(new THREE.BoxGeometry(o.hw * 2, o.h - 0.4, o.hd * 2), mat(cols[Math.floor(seed() * 4)]), 0, (o.h - 0.4) / 2, 0);
      add(new THREE.ConeGeometry(o.hw * 1.6, 0.8, 4), snow, 0, o.h, 0, 0, Math.PI / 4);
      add(new THREE.BoxGeometry(0.6, 1.3, 0.05), mat('#3e2c23'), 0, 0.65, -o.hd - 0.02);
    } else if (k === 'ice') {
      const im = new THREE.MeshPhysicalMaterial({ color: '#aee6ff', roughness: 0.05, transmission: 0.3, transparent: true, opacity: 0.85, emissive: '#3c8dbc', emissiveIntensity: 0.35, flatShading: true });
      for (let i = 0; i < 4; i++) {
        const h = o.h * (0.5 + seed() * 0.5);
        add(new THREE.ConeGeometry(o.r * (0.35 + seed() * 0.3), h, 5), im, (seed() - 0.5) * o.r, h / 2, (seed() - 0.5) * o.r, (seed() - 0.5) * 0.5, 0, (seed() - 0.5) * 0.5);
      }
    } else if (k === 'present') {
      const cols = ['#e63946', '#2a9d8f', '#ffb703', '#7b2cbf', '#3d8bff'];
      const c = cols[Math.floor(seed() * cols.length)];
      add(new THREE.BoxGeometry(o.hw * 2, o.h, o.hd * 2), mat(c), 0, o.h / 2, 0);
      const rb = mat('#fff3b0', { emissive: '#8a6d00', emissiveIntensity: 0.2 });
      add(new THREE.BoxGeometry(o.hw * 2 + 0.02, o.h + 0.02, 0.15), rb, 0, o.h / 2, 0);
      add(new THREE.BoxGeometry(0.15, o.h + 0.02, o.hd * 2 + 0.02), rb, 0, o.h / 2, 0);
      add(new THREE.TorusGeometry(0.15, 0.05, 6, 12), rb, 0, o.h + 0.1, 0);
    } else if (k === 'cane') {
      const t = canvasTex(64, 64, (c) => { c.fillStyle = '#fff'; c.fillRect(0, 0, 64, 64); c.fillStyle = '#e63946'; for (let i = -64; i < 128; i += 16) { c.beginPath(); c.moveTo(i, 0); c.lineTo(i + 8, 0); c.lineTo(i + 72, 64); c.lineTo(i + 64, 64); c.fill(); } });
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1, 4);
      const cm = new THREE.MeshStandardMaterial({ map: t, roughness: 0.4 });
      add(new THREE.CylinderGeometry(0.18, 0.18, o.h, 10), cm, 0, o.h / 2, 0);
      add(new THREE.TorusGeometry(0.35, 0.18, 8, 12, Math.PI), cm, 0.35, o.h, 0);
    } else if (k === 'xtree') {
      add(new THREE.CylinderGeometry(0.5, 0.7, 2, 10), mat('#5d3a1a'), 0, 1, 0);
      const green = mat('#1f6f43', { flatShading: true });
      const cols = ['#ff4d5e', '#ffd166', '#7cf2c6', '#3d8bff', '#ff9ff3'];
      for (let i = 0; i < 4; i++) {
        const r = 4.2 - i * 0.9, y = 2.2 + i * 2.1;
        add(new THREE.ConeGeometry(r, 3.4, 12), green, 0, y + 1.5, 0);
        add(new THREE.ConeGeometry(r * 0.75, 1.2, 12), snow, 0, y + 2.6, 0);
        for (let j = 0; j < 9; j++) {
          const a = (j / 9) * 6.28 + i;
          const c = cols[(i + j) % cols.length];
          const b = add(new THREE.SphereGeometry(0.18, 8, 6), mat(c, { emissive: c, emissiveIntensity: 1.8 }), Math.cos(a) * r * 0.8, y + 0.5, Math.sin(a) * r * 0.8);
          this.blinkers.push(b);
        }
      }
      const star = add(new THREE.OctahedronGeometry(0.6), mat('#ffe066', { emissive: '#ffcc00', emissiveIntensity: 3 }), 0, 11.4, 0);
      this.star = star;
      if (this.quality !== 'low') { const pl = new THREE.PointLight('#ffcf7a', 40, 30, 2); pl.position.y = 6; g.add(pl); }
    } else if (k === 'dome') {
      add(new THREE.SphereGeometry(o.r, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), mat('#e9eef5', { metalness: 0.3, roughness: 0.4 }), 0, 0, 0).scale.y = o.h / o.r;
      add(new THREE.TorusGeometry(o.r, 0.15, 6, 32), mat('#ff6b35'), 0, 0.3, 0, Math.PI / 2);
      add(new THREE.BoxGeometry(1.4, 2.2, 1.0), mat('#c7d0dc'), 0, 1.1, -o.r + 0.2);
      add(new THREE.BoxGeometry(0.9, 1.8, 0.05), mat('#2b2d42'), 0, 0.9, -o.r - 0.31);
      const beacon = add(new THREE.SphereGeometry(0.2, 8, 6), mat('#ff3344', { emissive: '#ff0000', emissiveIntensity: 2 }), 0, o.h + 0.1, 0);
      this.blinkers.push(beacon);
    } else if (k === 'container') {
      const cols = ['#e76f51', '#2a6f97', '#e9c46a', '#588157'];
      const cm = mat(cols[Math.floor(seed() * 4)], { metalness: 0.4, roughness: 0.55 });
      add(new THREE.BoxGeometry(o.hw * 2, o.h, o.hd * 2), cm, 0, o.h / 2, 0);
      const long = o.hw > o.hd;
      for (let i = -5; i <= 5; i++) add(new THREE.BoxGeometry(long ? 0.08 : o.hw * 2 + 0.06, o.h - 0.2, long ? o.hd * 2 + 0.06 : 0.08), cm, long ? i * o.hw / 5.5 : 0, o.h / 2, long ? 0 : i * o.hd / 5.5);
      add(new THREE.BoxGeometry(o.hw * 2 + 0.05, 0.15, o.hd * 2 + 0.05), snow, 0, o.h + 0.07, 0);
    } else if (k === 'tower') {
      const tm = mat('#d9dde3', { metalness: 0.6, roughness: 0.4 });
      for (const [x, z] of [[-0.6, -0.6], [0.6, -0.6], [-0.6, 0.6], [0.6, 0.6]]) add(new THREE.CylinderGeometry(0.07, 0.1, o.h, 6), tm, x * 0.8, o.h / 2, z * 0.8);
      for (let y = 1; y < o.h; y += 1.6) add(new THREE.BoxGeometry(1.1, 0.06, 1.1), mat('#ff6b35'), 0, y, 0);
      add(new THREE.CylinderGeometry(0.6, 0.6, 0.1, 16), tm, 0, o.h, 0);
      const dish = add(new THREE.SphereGeometry(0.9, 16, 8, 0, Math.PI * 2, 0, Math.PI / 3), tm, 0, o.h + 0.6, 0, -0.7);
      dish.material = tm.clone(); dish.material.side = THREE.DoubleSide;
      this.blinkers.push(add(new THREE.SphereGeometry(0.22, 8, 6), mat('#ff2233', { emissive: '#ff0000', emissiveIntensity: 3 }), 0, o.h + 1.4, 0));
    } else if (k === 'log') {
      const len = Math.max(o.hw, o.hd) * 2;
      const along = o.hw > o.hd;
      const lm = mat('#6b4423');
      for (let i = 0; i < 2; i++) add(new THREE.CylinderGeometry(0.25, 0.27, len, 10), lm, 0, 0.25 + i * 0.42, (i - 0.5) * 0.12, along ? 0 : Math.PI / 2, 0, along ? Math.PI / 2 : 0);
      add(new THREE.BoxGeometry(along ? len - 0.2 : 0.4, 0.12, along ? 0.4 : len - 0.2), snow, 0, o.h + 0.02, 0);
    } else {
      // generic fallback
      if (o.t === 'b') add(new THREE.BoxGeometry(o.hw * 2, o.h, o.hd * 2), snow, 0, o.h / 2, 0);
      else add(new THREE.CylinderGeometry(o.r, o.r, o.h, 12), snow, 0, o.h / 2, 0);
    }
    S.add(g);
  }

  buildTrees() {
    const n = this.trees.length;
    const trunkG = new THREE.CylinderGeometry(0.18, 0.28, 1, 7);
    const coneG = new THREE.ConeGeometry(1, 1, 9);
    const trunk = new THREE.InstancedMesh(trunkG, mat('#5d3a1a'), n);
    const greens = [0, 1, 2].map(() => new THREE.InstancedMesh(coneG, mat('#2e6b4a', { flatShading: true }), n));
    const snows = [0, 1, 2].map(() => new THREE.InstancedMesh(coneG, mat('#f8fbff', { flatShading: true }), n));
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
    const e = new THREE.Euler();
    this.trees.forEach((t, i) => {
      const H = t.h, r = rng(i * 97 + 3);
      q.setFromEuler(e.set(0, r() * 6.28, 0));
      p.set(t.x, t.y + H * 0.1, t.z); s.set(1, H * 0.2, 1);
      m4.compose(p, q, s); trunk.setMatrixAt(i, m4);
      for (let j = 0; j < 3; j++) {
        const rad = (2.3 - j * 0.6) * (H / 8), hh = H * 0.36;
        const y = t.y + H * 0.18 + j * H * 0.24;
        p.set(t.x, y + hh / 2, t.z); s.set(rad, hh, rad);
        m4.compose(p, q, s); greens[j].setMatrixAt(i, m4);
        p.set(t.x, y + hh * 0.72, t.z); s.set(rad * 0.62, hh * 0.5, rad * 0.62);
        m4.compose(p, q, s); snows[j].setMatrixAt(i, m4);
      }
    });
    for (const im of [trunk, ...greens, ...snows]) { im.castShadow = true; im.receiveShadow = true; this.scene.add(im); }
  }

  buildSnowfall() {
    const N = this.quality === 'high' ? 6000 : this.quality === 'med' ? 3000 : 1400;
    const g = new THREE.BufferGeometry();
    const a = new Float32Array(N * 3), sd = new Float32Array(N);
    for (let i = 0; i < N; i++) { a[i * 3] = Math.random() * 80; a[i * 3 + 1] = Math.random() * 40; a[i * 3 + 2] = Math.random() * 80; sd[i] = Math.random(); }
    g.setAttribute('position', new THREE.BufferAttribute(a, 3));
    g.setAttribute('seed', new THREE.BufferAttribute(sd, 1));
    this.snowU = { time: { value: 0 }, cam: { value: new THREE.Vector3() }, dens: { value: 1 }, px: { value: this.renderer.getPixelRatio() } };
    const m = new THREE.ShaderMaterial({
      uniforms: this.snowU, transparent: true, depthWrite: false,
      vertexShader: `uniform float time; uniform vec3 cam; uniform float dens; uniform float px; attribute float seed; varying float vA;
        void main(){ vec3 p = position; float t = time;
          p.y -= t*(1.2+seed*1.6); p.x += t*(0.8+0.6*sin(seed*20.0)) + sin(t*0.9+seed*40.0)*0.8; p.z += cos(t*0.7+seed*30.0)*0.8;
          vec3 box = vec3(80.0,40.0,80.0); vec3 o = cam - box*0.5; o.y = cam.y - 12.0;
          p = mod(p - o, box) + o;
          vA = step(seed, dens);
          vec4 mv = modelViewMatrix*vec4(p,1.0); gl_Position = projectionMatrix*mv;
          gl_PointSize = (2.0+seed*3.0)*px*(30.0/ -mv.z); }`,
      fragmentShader: `varying float vA; void main(){ vec2 c = gl_PointCoord-0.5; float d = length(c); if(d>0.5||vA<0.5) discard; gl_FragColor = vec4(1.0,1.0,1.0,(1.0-d*2.0)*0.9);} `,
    });
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false;
    this.scene.add(pts);
  }

  buildParticles() {
    const N = 900;
    this.pN = N; this.pI = 0;
    this.pPos = new Float32Array(N * 3); this.pVel = new Float32Array(N * 3); this.pLife = new Float32Array(N);
    this.pCol = new Float32Array(N * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.pCol, 3));
    this.pGeo = g;
    const tex = canvasTex(32, 32, (c) => { const gr = c.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = gr; c.fillRect(0, 0, 32, 32); });
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.35, map: tex, transparent: true, depthWrite: false, vertexColors: true }));
    pts.frustumCulled = false;
    this.scene.add(pts);
    for (let i = 0; i < N; i++) this.pPos[i * 3 + 1] = -100;
  }

  burst(x, y, z, n = 18, color = [1, 1, 1], spd = 4) {
    for (let k = 0; k < n; k++) {
      const i = this.pI = (this.pI + 1) % this.pN;
      this.pPos.set([x, y, z], i * 3);
      const a = Math.random() * 6.28, u = Math.random() * 2 - 1, s = spd * (0.4 + Math.random() * 0.8);
      const h = Math.sqrt(1 - u * u);
      this.pVel.set([Math.cos(a) * h * s, Math.abs(u) * s + 1.5, Math.sin(a) * h * s], i * 3);
      this.pCol.set(color, i * 3);
      this.pLife[i] = 0.5 + Math.random() * 0.6;
    }
  }

  buildFootprints() {
    const N = 320;
    const tex = canvasTex(32, 64, (c) => { c.fillStyle = 'rgba(120,150,190,0.55)'; c.beginPath(); c.ellipse(16, 22, 10, 16, 0, 0, 7); c.fill(); c.beginPath(); c.ellipse(16, 50, 8, 10, 0, 0, 7); c.fill(); });
    const fm = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.55 });
    this.fp = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.22, 0.4), fm, N);
    this.fp.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.fpI = 0; this.fpN = N;
    const m4 = new THREE.Matrix4().makeTranslation(0, -100, 0);
    for (let i = 0; i < N; i++) this.fp.setMatrixAt(i, m4);
    this.fp.frustumCulled = false;
    this.scene.add(this.fp);
    this._fq = new THREE.Quaternion(); this._fe = new THREE.Euler(); this._fm = new THREE.Matrix4(); this._fv = new THREE.Vector3(); this._fs = new THREE.Vector3(1, 1, 1);
  }

  footprint(x, y, z, yaw, side) {
    const i = this.fpI = (this.fpI + 1) % this.fpN;
    const ox = Math.cos(yaw) * 0.14 * side, oz = -Math.sin(yaw) * 0.14 * side;
    this._fq.setFromEuler(this._fe.set(-Math.PI / 2, 0, yaw, 'YXZ'));
    this._fe.set(-Math.PI / 2, 0, 0);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2));
    this._fv.set(x + ox, y + 0.035, z + oz);
    this._fm.compose(this._fv, q, this._fs);
    this.fp.setMatrixAt(i, this._fm);
    this.fp.instanceMatrix.needsUpdate = true;
  }

  buildBalls() {
    const g = new THREE.SphereGeometry(0.2, 12, 10);
    const m = mat('#ffffff', { roughness: 0.85, emissive: '#cfe8ff', emissiveIntensity: 0.25 });
    this.ballPool = [];
    for (let i = 0; i < 64; i++) {
      const b = new THREE.Mesh(g, m); b.visible = false; b.castShadow = true;
      this.scene.add(b); this.ballPool.push(b);
    }
    // aim arc
    const ag = new THREE.BufferGeometry();
    ag.setAttribute('position', new THREE.BufferAttribute(new Float32Array(40 * 3), 3));
    this.arc = new THREE.Line(ag, new THREE.LineDashedMaterial({ color: '#ffffff', dashSize: 0.4, gapSize: 0.3, transparent: true, opacity: 0.8, depthTest: false }));
    this.arc.frustumCulled = false; this.arc.visible = false; this.arc.renderOrder = 5;
    this.scene.add(this.arc);
    this.arcEnd = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.45, 24), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.8, depthTest: false, side: THREE.DoubleSide }));
    this.arcEnd.rotation.x = -Math.PI / 2; this.arcEnd.visible = false; this.arcEnd.renderOrder = 5;
    this.scene.add(this.arcEnd);
  }

  buildObjectives(map) {
    this.flagObjs = {};
    this.pointObjs = [];
    for (const t of ['r', 'b']) {
      const col = t === 'r' ? '#ff4d5e' : '#3d8bff';
      const g = new THREE.Group();
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.2, 8), mat('#dfe6ee', { metalness: 0.7, roughness: 0.3 }));
      pole.position.y = 1.6; g.add(pole);
      const cg = new THREE.PlaneGeometry(1.4, 0.9, 10, 4);
      cg.translate(0.7, 0, 0);
      const cloth = new THREE.Mesh(cg, new THREE.MeshStandardMaterial({ color: col, side: THREE.DoubleSide, emissive: col, emissiveIntensity: 0.35 }));
      cloth.position.y = 2.7; g.add(cloth);
      const glow = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 6, 20, 1, true), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide }));
      glow.position.y = 3; g.add(glow);
      g.visible = false;
      this.scene.add(g);
      const base = new THREE.Mesh(new THREE.RingGeometry(2.0, 2.6, 40), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.6, depthWrite: false }));
      base.rotation.x = -Math.PI / 2; base.position.set(map.flags[t][0], 0.04, map.flags[t][1]); base.visible = false;
      this.scene.add(base);
      this.flagObjs[t] = { g, cloth, base, cg, orig: cg.attributes.position.array.slice() };
    }
    map.points.forEach(([x, z], i) => {
      const g = new THREE.Group(); g.position.set(x, 0, z);
      const ring = new THREE.Mesh(new THREE.RingGeometry(4.7, 5.0, 48), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2; ring.position.y = 0.05; g.add(ring);
      const fill = new THREE.Mesh(new THREE.CircleGeometry(4.7, 48), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.12, depthWrite: false }));
      fill.rotation.x = -Math.PI / 2; fill.position.y = 0.04; g.add(fill);
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 30, 12, 1, true), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide }));
      beam.position.y = 15; g.add(beam);
      const c = document.createElement('canvas'); c.width = c.height = 128;
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
      const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
      spr.scale.set(2.4, 2.4, 1); spr.position.y = 5; spr.renderOrder = 8; g.add(spr);
      g.visible = false;
      this.scene.add(g);
      this.pointObjs.push({ g, ring, fill, beam, c, tex, letter: 'ABC'[i], last: '' });
    });
  }

  drawPointLabel(po, owner, prog) {
    const key = owner + Math.round(prog * 20);
    if (po.last === key) return;
    po.last = key;
    const c = po.c.getContext('2d');
    c.clearRect(0, 0, 128, 128);
    const col = owner === 'r' ? '#ff4d5e' : owner === 'b' ? '#3d8bff' : '#ffffff';
    c.fillStyle = 'rgba(10,20,40,0.55)'; c.beginPath(); c.arc(64, 64, 56, 0, 7); c.fill();
    c.lineWidth = 10; c.strokeStyle = prog < 0 ? '#ff4d5e' : '#3d8bff';
    c.beginPath(); c.arc(64, 64, 50, -Math.PI / 2, -Math.PI / 2 + Math.abs(prog) * Math.PI * 2); c.stroke();
    c.fillStyle = col; c.font = '800 64px Fredoka, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(po.letter, 64, 68);
    po.tex.needsUpdate = true;
  }

  updateObjectives(mode, snap, dt) {
    const ctf = mode === 'ctf', dom = mode === 'dom';
    for (const t of ['r', 'b']) {
      const fo = this.flagObjs[t];
      fo.g.visible = ctf; fo.base.visible = ctf;
      if (!ctf || !snap?.fl) continue;
      const f = snap.fl.find((q) => q.tm === t);
      if (!f) continue;
      fo.g.position.set(f.x, f.c ? 1.0 : 0, f.z);
      fo.g.scale.setScalar(f.c ? 0.7 : 1);
      // waving cloth
      const p = fo.cg.attributes.position, o = fo.orig;
      for (let i = 0; i < p.count; i++) {
        const x = o[i * 3];
        p.setZ(i, Math.sin(x * 4 - this.time * 6) * 0.12 * x);
      }
      p.needsUpdate = true;
    }
    this.pointObjs.forEach((po, i) => {
      po.g.visible = dom;
      if (!dom || !snap?.pt) return;
      const pt = snap.pt[i];
      const col = pt.o === 'r' ? '#ff4d5e' : pt.o === 'b' ? '#3d8bff' : '#ffffff';
      po.ring.material.color.set(col); po.fill.material.color.set(col); po.beam.material.color.set(col);
      po.ring.rotation.z += dt * 0.3;
      this.drawPointLabel(po, pt.o, pt.pr);
    });
  }

  update(dt, camPos, weather) {
    this.time += dt;
    this.snowU.time.value = this.time;
    this.snowU.cam.value.copy(camPos);
    this.snowU.dens.value = 0.25 + weather * 0.75;
    this.sky.position.copy(camPos);
    if (this.scene.fog && this.theme) {
      const f = this.theme.fogD;
      this.scene.fog.far = f[1] * (1.15 - weather * 0.35);
      this.scene.fog.near = f[0] * (1.1 - weather * 0.3);
    }
    // particles
    const P = this.pPos, V = this.pVel, Lf = this.pLife;
    for (let i = 0; i < this.pN; i++) {
      if (Lf[i] <= 0) continue;
      Lf[i] -= dt;
      V[i * 3 + 1] -= 12 * dt;
      P[i * 3] += V[i * 3] * dt; P[i * 3 + 1] += V[i * 3 + 1] * dt; P[i * 3 + 2] += V[i * 3 + 2] * dt;
      if (P[i * 3 + 1] < 0.05) { P[i * 3 + 1] = 0.05; V[i * 3] *= 0.5; V[i * 3 + 2] *= 0.5; V[i * 3 + 1] = 0; }
      if (Lf[i] <= 0) P[i * 3 + 1] = -100;
    }
    this.pGeo.attributes.position.needsUpdate = true;
    this.pGeo.attributes.color.needsUpdate = true;
    // chimney smoke + blinking lights
    if (Math.random() < dt * 6) {
      for (const s of this.smoke) if (Math.random() < 0.4) { this.burst(s.x, s.y, s.z, 1, [0.85, 0.88, 0.92], 0.3); const i = this.pI; this.pVel[i * 3 + 1] = 2.5; this.pLife[i] = 2.5; }
    }
    this.blinkers.forEach((b, i) => { b.material.emissiveIntensity = 1.2 + Math.sin(this.time * 3 + i * 1.7) * 1.0; });
    if (this.star) this.star.rotation.y += dt;
    if (this.sun.castShadow) {
      const th = this.theme.sunPos;
      this.sun.position.set(camPos.x + th[0], th[1], camPos.z + th[2]);
      this.sun.target.position.set(camPos.x, 0, camPos.z);
      this.sun.target.updateMatrixWorld();
    }
  }

  // analytic raycast vs map obstacles + ground. Returns distance t.
  raycast(o, d, maxT) {
    let best = maxT;
    if (d.y < -1e-4) { const t = -o.y / d.y; if (t > 0 && t < best) best = t; }
    for (const ob of this.map.obs) {
      let t;
      if (ob.t === 'b') t = rayBox(o, d, ob.x - ob.hw, 0, ob.z - ob.hd, ob.x + ob.hw, ob.h, ob.z + ob.hd);
      else t = rayCyl(o, d, ob.x, ob.z, ob.k === 'tree' ? ob.r * 1.4 : ob.r, ob.h);
      if (t != null && t > 0 && t < best) best = t;
    }
    return best;
  }
}

function rayBox(o, d, x0, y0, z0, x1, y1, z1) {
  let tmin = -Infinity, tmax = Infinity;
  for (const [p, v, a, b] of [[o.x, d.x, x0, x1], [o.y, d.y, y0, y1], [o.z, d.z, z0, z1]]) {
    if (Math.abs(v) < 1e-9) { if (p < a || p > b) return null; continue; }
    let ta = (a - p) / v, tb = (b - p) / v;
    if (ta > tb) [ta, tb] = [tb, ta];
    tmin = Math.max(tmin, ta); tmax = Math.min(tmax, tb);
    if (tmin > tmax) return null;
  }
  return tmin > 0 ? tmin : (tmax > 0 ? 0.001 : null);
}

function rayCyl(o, d, cx, cz, r, h) {
  const ox = o.x - cx, oz = o.z - cz;
  const a = d.x * d.x + d.z * d.z;
  if (a < 1e-9) return null;
  const b = 2 * (ox * d.x + oz * d.z), c = ox * ox + oz * oz - r * r;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const s = Math.sqrt(disc);
  for (const t of [(-b - s) / (2 * a), (-b + s) / (2 * a)]) {
    if (t <= 0) continue;
    const y = o.y + d.y * t;
    if (y >= 0 && y <= h) return t;
  }
  if (c < 0 && o.y >= 0 && o.y <= h) return 0.001;
  return null;
}
