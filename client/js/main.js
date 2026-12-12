// App shell: menus, screens, customization preview, networking glue.
import * as THREE from 'three';
import { Net } from './net.js';
import { Game } from './game.js';
import { audio } from './audio.js';
import { Character } from './character.js';
import { profile, save, levelInfo, unlocked, awardMatch, COSMETICS, PERKS, MAP_INFO, MODE_INFO, isMobile } from './profile.js';
import { esc, TC } from './hud.js';

const $ = (id) => document.getElementById(id);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const MAP_BG = {
  village: 'linear-gradient(160deg,#5d8fd0,#fde2c2)', lake: 'linear-gradient(160deg,#7f9bb8,#cfe7f5)', xmas: 'linear-gradient(160deg,#070d24,#3b2a6a 60%,#c0392b)',
  station: 'linear-gradient(160deg,#2f7fd8,#e6f3ff)', forest: 'linear-gradient(160deg,#2e6b4a,#f6d2b8)',
};
const MODE_BG = {
  tdm: 'linear-gradient(140deg,#ff4d5e 0%,#7a3cff 55%,#3d8bff 100%)', ctf: 'linear-gradient(140deg,#ff9f1c,#ff4d5e)',
  dom: 'linear-gradient(140deg,#2ec4b6,#3d8bff)', ffa: 'linear-gradient(140deg,#a78bfa,#f72585)',
};

if (isMobile()) document.body.classList.add('touch');

// ------------------------------------------------------------ state
const net = new Net();
let screen = 's-main';
let returnTo = 's-main';
let quickMode = 'tdm';
let qDiff = 'normal';
let createOpts = { mode: 'tdm', map: 'village', time: 6, limit: 30, bots: true, botFill: 4, difficulty: 'normal' };
let inMatch = false;
let pendingJoin = false;
let lastEnd = null;
let endTimer = null;

const game = new Game(net, {
  onPause: () => openPause(),
  onTeamPicker: () => openTeamPicker(),
  level: () => levelInfo().lvl,
});

// ------------------------------------------------------------ navigation
function show(id) {
  $$('.screen').forEach((s) => s.classList.toggle('on', s.id === id));
  screen = id;
  if (id === 's-custom') preview.start(); else preview.stop();
  if (id === 's-main') refreshProfile();
}
function overlay(id, on) { $(id).classList.toggle('on', on); }

document.addEventListener('click', (e) => {
  const go = e.target.closest('[data-go]');
  if (go) { audio.init(); audio.play('click'); show(go.dataset.go); }
});
document.addEventListener('pointerover', (e) => { if (e.target.closest?.('.btn,.mode-card,.map-card,.item,.sw,.perk,.team-card') && !isMobile()) audio.play('hover'); });
document.addEventListener('pointerdown', () => audio.init(), { once: false });

function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('on'), 2600);
}

// ------------------------------------------------------------ menu snowflakes (2D)
(() => {
  const c = $('flakes'), ctx = c.getContext('2d');
  const flakes = Array.from({ length: 90 }, () => ({ x: Math.random(), y: Math.random(), r: 0.6 + Math.random() * 2.4, s: 0.02 + Math.random() * 0.05, w: Math.random() * 6 }));
  const fit = () => { c.width = innerWidth * devicePixelRatio; c.height = innerHeight * devicePixelRatio; };
  fit(); addEventListener('resize', fit);
  const loop = (t) => {
    requestAnimationFrame(loop);
    if (inMatch) return;
    ctx.clearRect(0, 0, c.width, c.height);
    for (const f of flakes) {
      f.y += f.s * 0.016 * 3; if (f.y > 1.02) { f.y = -0.02; f.x = Math.random(); }
      const x = (f.x + Math.sin(t / 1600 + f.w) * 0.01) * c.width, y = f.y * c.height;
      ctx.globalAlpha = 0.35 + f.r / 5;
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(x, y, f.r * devicePixelRatio, 0, 7); ctx.fill();
    }
  };
  requestAnimationFrame(loop);
})();

// ------------------------------------------------------------ profile card
const nameInput = $('name-input');
nameInput.value = profile.name;
nameInput.addEventListener('change', () => {
  profile.name = nameInput.value.replace(/[^\p{L}\p{N} _\-.]/gu, '').trim().slice(0, 16) || profile.name;
  nameInput.value = profile.name; save(); sendHello();
});
function refreshProfile() {
  const li = levelInfo();
  $('lvl-num').textContent = li.lvl;
  $('lvl-ring').style.setProperty('--p', li.cur / li.need);
  $('xp-fill').style.width = (li.cur / li.need) * 100 + '%';
  $('xp-text').textContent = `${li.cur} / ${li.need} XP`;
  $('st-matches').textContent = profile.stats.matches;
  $('st-wins').textContent = profile.stats.wins;
  $('st-kills').textContent = profile.stats.kills;
  $('st-caps').textContent = profile.stats.caps;
}
refreshProfile();
$('foot-hint').textContent = isMobile() ? 'Best in landscape' : 'Invite friends with a private room code';

// ------------------------------------------------------------ play menu
function buildModes() {
  const g = $('mode-grid');
  g.innerHTML = '';
  for (const [id, m] of Object.entries(MODE_INFO)) {
    const b = document.createElement('button');
    b.className = 'mode-card' + (id === quickMode ? ' on' : '');
    b.style.setProperty('--bg', MODE_BG[id]);
    b.innerHTML = `<span class="mi">${m.icon}</span><span class="tagm">${m.short}</span><b>${m.name}</b><small>${m.desc}</small>`;
    b.onclick = () => { quickMode = id; audio.play('click'); buildModes(); };
    g.appendChild(b);
  }
  $('quick-sub').textContent = MODE_INFO[quickMode].name;
}
buildModes();
function segment(id, cur, cb) {
  const el = $(id);
  $$('button', el).forEach((b) => {
    b.classList.toggle('on', b.dataset.v === cur);
    b.onclick = () => { $$('button', el).forEach((x) => x.classList.toggle('on', x === b)); audio.play('click'); cb(b.dataset.v); };
  });
}
segment('q-diff', qDiff, (v) => (qDiff = v));
$('btn-quick').onclick = () => {
  startMatchmaking('Finding a match', `${MODE_INFO[quickMode].name} · ${$('q-bots').checked ? 'bots fill empty slots' : 'humans only'}`);
  net.send({ t: 'quick', mode: quickMode, bots: $('q-bots').checked, difficulty: qDiff });
};

// create room
const LIMITS = { tdm: [5, 100, 30], ctf: [1, 10, 3], dom: [50, 400, 150], ffa: [5, 50, 15] };
function buildMaps() {
  const g = $('map-grid');
  g.innerHTML = '';
  for (const [id, m] of Object.entries(MAP_INFO)) {
    const b = document.createElement('button');
    b.className = 'map-card' + (createOpts.map === id ? ' on' : '');
    b.style.setProperty('--bg', MAP_BG[id]);
    b.innerHTML = `<b>${m.name}</b><small>${m.desc}</small>`;
    b.onclick = () => { createOpts.map = id; audio.play('click'); buildMaps(); game.preview(id); };
    g.appendChild(b);
  }
}
buildMaps();
function applyLimits() {
  const [mn, mx, def] = LIMITS[createOpts.mode];
  const r = $('c-limit'); r.min = mn; r.max = mx; r.value = def; createOpts.limit = def;
  $('c-limit-v').textContent = def;
}
segment('c-mode', createOpts.mode, (v) => { createOpts.mode = v; applyLimits(); updateFill(); });
segment('c-diff', createOpts.difficulty, (v) => (createOpts.difficulty = v));
$('c-time').oninput = (e) => { createOpts.time = +e.target.value; $('c-time-v').textContent = e.target.value + ' min'; };
$('c-limit').oninput = (e) => { createOpts.limit = +e.target.value; $('c-limit-v').textContent = e.target.value; };
const updateFill = () => { $('c-fill-v').textContent = createOpts.mode === 'ffa' ? `${createOpts.botFill * 2} players` : `${createOpts.botFill}v${createOpts.botFill}`; };
$('c-fill').oninput = (e) => { createOpts.botFill = +e.target.value; updateFill(); };
$('c-bots').onchange = (e) => (createOpts.bots = e.target.checked);
$('btn-create').onclick = () => {
  startMatchmaking('Creating room', `${MODE_INFO[createOpts.mode].name} on ${MAP_INFO[createOpts.map].name}`);
  net.send({ t: 'create', opts: createOpts });
};

// join
const codeIn = $('join-code');
codeIn.addEventListener('input', () => (codeIn.value = codeIn.value.toUpperCase().replace(/[^A-Z0-9]/g, '')));
const doJoin = (code) => {
  code = (code || codeIn.value).toUpperCase();
  if (code.length !== 5) { toast('Room codes have 5 characters'); return; }
  startMatchmaking('Joining room', code);
  net.send({ t: 'join', code });
};
$('btn-join').onclick = () => doJoin();
codeIn.addEventListener('keydown', (e) => e.key === 'Enter' && doJoin());

function startMatchmaking(title, sub) {
  audio.init();
  $('mm-title').textContent = title;
  $('mm-sub').textContent = sub;
  returnTo = screen;
  pendingJoin = true;
  show('s-match');
  if (!net.open) $('mm-sub').textContent = 'Connecting to server…';
}
$('btn-cancel-mm').onclick = () => { pendingJoin = false; net.leave(); show(returnTo === 's-match' ? 's-play' : returnTo); };

// ------------------------------------------------------------ customization
const TABS = [['hat', 'Hats'], ['style', 'Jackets'], ['accent', 'Trim'], ['scarf', 'Scarf'], ['gloves', 'Gloves'], ['boots', 'Boots'], ['goggles', 'Goggles'], ['skin', 'Skin'], ['color', 'FFA Color']];
const HAT_ICON = { beanie: '🧢', trapper: '🪖', none: '🙂', santa: '🎅', helmet: '⛑️', tophat: '🎩', antlers: '🦌', crown: '👑' };
let custTab = 'hat';
function buildCustom() {
  const tabs = $('cust-tabs');
  tabs.innerHTML = '';
  for (const [id, n] of TABS) {
    const b = document.createElement('button');
    b.textContent = n; b.className = id === custTab ? 'on' : '';
    b.onclick = () => { custTab = id; audio.play('click'); buildCustom(); };
    tabs.appendChild(b);
  }
  const body = $('cust-body');
  const list = COSMETICS[custTab];
  const L = profile.look;
  if (typeof list[0] === 'string') {
    body.innerHTML = '<div class="swatches"></div>';
    for (const c of list) {
      const s = document.createElement('button');
      s.className = 'sw' + (L[custTab] === c ? ' on' : '');
      s.style.setProperty('--c', c);
      s.onclick = () => { L[custTab] = c; save(); audio.play('click'); buildCustom(); preview.rebuild(); sendHello(); };
      body.firstChild.appendChild(s);
    }
  } else {
    body.innerHTML = '<div class="items"></div>';
    for (const it of list) {
      const ok = unlocked(it);
      const b = document.createElement('button');
      b.className = 'item' + (L[custTab] === it.id ? ' on' : '') + (ok ? '' : ' locked');
      b.dataset.lvl = `LVL ${it.lvl}`;
      const ico = custTab === 'hat' ? HAT_ICON[it.id] : custTab === 'style' ? '🧥' : it.id ? '🥽' : '🚫';
      b.innerHTML = `<span class="ico">${ok ? ico : '🔒'}</span>${it.name}`;
      b.onclick = () => {
        if (!ok) { toast(`Unlocks at level ${it.lvl}`); return; }
        L[custTab] = it.id; save(); audio.play('click'); buildCustom(); preview.rebuild(); sendHello();
      };
      body.firstChild.appendChild(b);
    }
  }
}
buildCustom();

const preview = (() => {
  const canvas = $('preview3d');
  let renderer, scene, cam, ch, raf, team = 'b', rotY = 0.5, drag = null;
  const init = () => {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    scene = new THREE.Scene();
    cam = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
    cam.position.set(0, 1.5, 5.2); cam.lookAt(0, 1.1, 0);
    scene.add(new THREE.HemisphereLight('#dff1ff', '#335577', 1.6));
    const key = new THREE.DirectionalLight('#ffffff', 2.2); key.position.set(3, 5, 4); scene.add(key);
    const rim = new THREE.DirectionalLight('#7fd3ff', 2.5); rim.position.set(-4, 3, -4); scene.add(rim);
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.5, 0.15, 48), new THREE.MeshStandardMaterial({ color: '#eef6ff', roughness: 0.6 }));
    disc.position.y = -0.08; scene.add(disc);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.45, 0.03, 8, 64), new THREE.MeshBasicMaterial({ color: '#7fd3ff' }));
    ring.rotation.x = Math.PI / 2; scene.add(ring);
    canvas.addEventListener('pointerdown', (e) => { drag = e.clientX; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', (e) => { if (drag != null) { rotY += (e.clientX - drag) * 0.01; drag = e.clientX; } });
    canvas.addEventListener('pointerup', () => (drag = null));
    $$('.pv-team button').forEach((b) => (b.onclick = () => { team = b.dataset.pt; $$('.pv-team button').forEach((x) => x.classList.toggle('on', x === b)); rebuild(); }));
  };
  const rebuild = () => {
    if (!scene) return;
    if (ch) ch.dispose();
    ch = new Character(profile.look, team, '', true);
    scene.add(ch.root);
  };
  const loop = (t) => {
    raf = requestAnimationFrame(loop);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * renderer.getPixelRatio())) { renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); }
    if (drag == null) rotY += 0.006;
    ch.root.rotation.y = rotY + Math.PI;
    ch.update(0.016, { speed: 0, grounded: true, hp: 100, ammo: 1, charge: 0 });
    if (!ch.emote && Math.random() < 0.004) ch.playEmote(profile.emote);
    renderer.render(scene, cam);
  };
  return {
    start() { if (!renderer) init(); rebuild(); cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); },
    stop() { cancelAnimationFrame(raf); },
    rebuild,
  };
})();

// ------------------------------------------------------------ loadout
function buildLoadout() {
  const pg = $('perk-grid');
  pg.innerHTML = '';
  for (const p of PERKS) {
    const b = document.createElement('button');
    b.className = 'glass perk' + (profile.perk === p.id ? ' on' : '');
    b.innerHTML = `<span class="pi">${p.icon}</span><b>${p.name}</b><small>${p.desc}</small>`;
    b.onclick = () => { profile.perk = p.id; save(); audio.play('click'); buildLoadout(); sendHello(); };
    pg.appendChild(b);
  }
  const eg = $('emote-grid');
  eg.innerHTML = '';
  COSMETICS.emotes.forEach((e, i) => {
    const ok = unlocked(e);
    const b = document.createElement('button');
    b.className = 'item' + (profile.emote === e.id ? ' on' : '') + (ok ? '' : ' locked');
    b.dataset.lvl = `LVL ${e.lvl}`;
    b.innerHTML = `<span class="ico">${ok ? e.icon : '🔒'}</span>${e.name}<br><small class="muted">key ${i + 1}</small>`;
    b.onclick = () => { if (!ok) return toast(`Unlocks at level ${e.lvl}`); profile.emote = e.id; save(); audio.play('emote'); buildLoadout(); };
    eg.appendChild(b);
  });
}
buildLoadout();

// ------------------------------------------------------------ settings
$$('[data-set]').forEach((el) => {
  const k = el.dataset.set;
  const out = el.parentElement.querySelector('b');
  const fmt = () => out && (out.textContent = k === 'sens' ? (+el.value).toFixed(2) + '×' : Math.round(el.value * 100) + '%');
  if (el.type === 'checkbox') el.checked = !!profile.settings[k]; else { el.value = profile.settings[k]; fmt(); }
  el.addEventListener('input', () => {
    profile.settings[k] = el.type === 'checkbox' ? el.checked : +el.value;
    fmt(); save(); audio.applyVolumes();
  });
});
segment('set-quality', profile.settings.quality, (v) => { profile.settings.quality = v; save(); toast('Reload to apply graphics quality'); });
$('settings-back').onclick = () => { audio.play('click'); if (inMatch) { show(null); openPause(); } else show('s-main'); };

// ------------------------------------------------------------ in-match overlays
function openPause() {
  if (!inMatch) return;
  game.pause(true);
  const r = game.room;
  $('pause-code').innerHTML = `Room <b>${r.code}</b><button id="copy-code" title="Copy invite link"><svg><use href="#i-copy"/></svg></button>`;
  $('copy-code').onclick = () => copyInvite(r.code);
  $('btn-team').style.display = game.mode === 'ffa' ? 'none' : '';
  overlay('s-pause', true);
}
function closePause() {
  overlay('s-pause', false);
  overlay('s-team', false);
  game.pause(false);
  if (!isMobile() && !game.input.noLock) { try { $('c').requestPointerLock?.()?.catch?.(() => (game.input.noLock = true)); } catch { game.input.noLock = true; } }
}
function copyInvite(code) {
  const url = `${location.origin}${location.pathname}?room=${code}`;
  navigator.clipboard?.writeText(url).then(() => toast('Invite link copied!'), () => toast(`Room code: ${code}`));
}
$('btn-resume').onclick = closePause;
$('btn-team').onclick = () => { overlay('s-pause', false); openTeamPicker(); };
$('btn-psettings').onclick = () => { overlay('s-pause', false); show('s-settings'); };
$('btn-leave').onclick = () => leaveMatch();
$('pause-btn').onclick = () => openPause();
document.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' && inMatch && $('s-pause').classList.contains('on')) closePause();
});

function openTeamPicker() {
  if (!inMatch || game.mode === 'ffa') return;
  game.pause(true);
  const ro = [...game.roster.values()];
  $('tc-r').textContent = `${ro.filter((p) => p.tm === 'r' && !p.b).length} players · ${ro.filter((p) => p.tm === 'r' && p.b).length} bots`;
  $('tc-b').textContent = `${ro.filter((p) => p.tm === 'b' && !p.b).length} players · ${ro.filter((p) => p.tm === 'b' && p.b).length} bots`;
  $$('.team-card').forEach((b) => b.classList.toggle('cur', b.dataset.team === game.myTeam));
  overlay('s-team', true);
}
$$('.team-card').forEach((b) => (b.onclick = () => {
  audio.play('click');
  if (b.dataset.team !== game.myTeam) net.send({ t: 'team', team: b.dataset.team });
  closePause();
}));
$('team-auto').onclick = () => closePause();

function leaveMatch() {
  net.leave();
  inMatch = false;
  clearInterval(endTimer);
  game.stop();
  document.body.classList.remove('ingame');
  ['s-pause', 's-team', 's-end'].forEach((id) => overlay(id, false));
  history.replaceState(null, '', location.pathname);
  show('s-main');
  game.preview(Object.keys(MAP_INFO)[Math.floor(Math.random() * 5)]);
}
$('btn-end-leave').onclick = leaveMatch;

// ------------------------------------------------------------ net events
function sendHello() { net.send({ t: 'hello', name: profile.name, look: profile.look, perk: profile.perk }); }
net.connect({ name: profile.name, look: profile.look, perk: profile.perk });
net.on('open', () => {
  $('reconnect').classList.remove('on');
  $('online-text').textContent = 'Connected to server';
  $('online-text').previousElementSibling.classList.remove('off');
  if (pendingJoin && !inMatch && screen === 's-match') $('mm-sub').textContent = 'Connected. Joining…';
});
net.on('lost', () => {
  $('online-text').textContent = 'Server offline — retrying…';
  $('online-text').previousElementSibling.classList.add('off');
  if (inMatch) $('reconnect').classList.add('on');
});
net.on('welcome', (m) => {
  if (m.stats) $('online-text').textContent = `${m.stats.players} playing · ${m.stats.rooms} rooms`;
  if (inMatch && !m.resumed) { toast('Your match ended while you were away'); leaveMatch(); }
  // resend pending request after a reconnect during matchmaking
  if (!inMatch && pendingJoin && screen === 's-match') $('btn-cancel-mm').dataset.retry = '1';
});
net.on('stats', (m) => ($('online-text').textContent = `${m.stats.players} playing · ${m.stats.rooms} rooms`));
setInterval(() => !inMatch && net.send({ t: 'stats' }), 8000);
net.on('error', (m) => {
  toast(m.msg);
  if (screen === 's-match') { pendingJoin = false; show(returnTo || 's-play'); }
});
net.on('joined', (m) => {
  const first = !inMatch;
  pendingJoin = false;
  inMatch = true;
  lastEnd = null;
  clearInterval(endTimer);
  overlay('s-end', false);
  show(null);
  document.body.classList.add('ingame');
  $('rotate-hint').classList.add('show');
  game.start(m);
  history.replaceState(null, '', `?room=${m.room.code}`);
  if (first && m.room.private) toast(`Room ${m.room.code} — share the code with friends!`);
  if (first && m.room.mode !== 'ffa') setTimeout(() => inMatch && openTeamPicker(), 400);
  else if (!isMobile()) toast('Click to aim · hold Left Mouse to throw');
});
net.on('end', (m) => {
  if (!inMatch) return;
  lastEnd = m;
  game.pause(true);
  overlay('s-pause', false); overlay('s-team', false);
  const me = m.results.find((r) => r.i === game.myId);
  const win = m.mode === 'ffa' ? m.winner === game.myId : m.winner === game.myTeam;
  const draw = m.winner === 'draw';
  const title = $('end-title');
  title.textContent = draw ? 'DRAW' : win ? 'VICTORY' : 'DEFEAT';
  title.className = 'end-title' + (draw ? ' draw' : win ? '' : ' lose');
  title.style.animation = 'none'; void title.offsetWidth; title.style.animation = '';
  $('end-sub').textContent = m.mode === 'ffa'
    ? `${esc(m.results[0]?.n || '')} wins with ${m.results[0]?.k || 0} freezes`
    : `Red ${m.score.r} — ${m.score.b} Blue`;
  audio.play(win ? 'victory' : 'defeat');
  const rows = m.results.map((r) => `<tr class="${r.i === game.myId ? 'me' : ''}"><td><span class="dot" style="background:${TC[r.tm]}"></span>${esc(r.n)}${r.b ? ' <em>BOT</em>' : ''}</td><td>${r.k}</td><td>${r.d}</td><td>${r.c}</td><td>${r.s}</td></tr>`).join('');
  $('end-board').innerHTML = `<table><tr><th>Player</th><th>Freezes</th><th>Frozen</th><th>Obj</th><th>Score</th></tr>${rows}</table>`;
  const before = levelInfo();
  const aw = awardMatch({ kills: me?.k || 0, caps: me?.c || 0, win, score: me?.s || 0 });
  const after = levelInfo();
  $('end-xp-fill').style.width = (before.cur / before.need) * 100 + '%';
  setTimeout(() => {
    $('end-xp-fill').style.width = (aw.levelUp ? 100 : (after.cur / after.need) * 100) + '%';
    $('end-xp-text').textContent = `+${aw.xp} XP · Level ${after.lvl}${aw.levelUp ? ' — LEVEL UP!' : ''}`;
  }, 400);
  $('end-xp-text').textContent = `+${aw.xp} XP`;
  $('end-unlocks').innerHTML = aw.unlocks.map((u) => `<span class="unlock">🔓 ${esc(u)}</span>`).join('');
  overlay('s-end', true);
  let n = m.next;
  $('end-next').textContent = `Next match in ${n}`;
  endTimer = setInterval(() => { n--; $('end-next').textContent = n > 0 ? `Next match in ${n}` : 'Starting…'; if (n <= 3 && n > 0) audio.play('countdown'); }, 1000);
});

// ------------------------------------------------------------ boot
show('s-main');
game.preview(['village', 'xmas', 'lake', 'station', 'forest'][Math.floor(Math.random() * 5)]);
const roomParam = new URLSearchParams(location.search).get('room');
if (roomParam && !sessionStorage.getItem('sd_token')) {
  const tryJoin = () => (net.open ? doJoin(roomParam) : setTimeout(tryJoin, 200));
  tryJoin();
}
// resume an in-progress match after a page refresh
if (sessionStorage.getItem('sd_token')) net.wantRoom = true;

// debug handle for console inspection
window.__snowdown = { game, net };
