// In-game HUD (DOM) + minimap (canvas).
import { MODE_INFO } from './profile.js';

const $ = (id) => document.getElementById(id);
const TC = { r: '#ff4d5e', b: '#3d8bff', f: '#ffd166' };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export class HUD {
  constructor() {
    this.mm = $('minimap');
    this.mctx = this.mm.getContext('2d');
    this.feed = $('feed');
    this.lastAmmo = -1; this.lastMax = -1;
    this.dmg = 0;
    this.hitT = 0;
  }

  show(on) { $('hud').classList.toggle('on', on); }

  setup(mode, myTeam, settings) {
    this.mode = mode;
    this.team = myTeam;
    $('mode-tag').textContent = MODE_INFO[mode].name;
    $('score-bar').classList.toggle('ffa', mode === 'ffa');
    $('limit').textContent = mode === 'ffa' ? `First to ${settings.limit}` : `Goal ${settings.limit}`;
    this.feed.innerHTML = '';
    this.drawStatic = null;
  }

  updateVitals(me, charge, stam) {
    const hp = Math.max(0, me.hp);
    $('hp-fill').style.width = hp + '%';
    $('hp-fill').classList.toggle('low', hp <= 35);
    $('hp-num').textContent = Math.ceil(hp);
    $('st-fill').style.width = stam + '%';
    if (me.am !== this.lastAmmo || me.mam !== this.lastMax) {
      const box = $('ammo-balls');
      box.innerHTML = '';
      for (let i = 0; i < me.mam; i++) {
        const d = document.createElement('i');
        if (i < me.am) d.className = 'full';
        box.appendChild(d);
      }
      if (me.am > this.lastAmmo && this.lastAmmo >= 0) box.classList.add('pop'), setTimeout(() => box.classList.remove('pop'), 250);
      $('ammo-num').textContent = me.am;
      $('ammo-hint').classList.toggle('on', me.am === 0);
      this.lastAmmo = me.am; this.lastMax = me.mam;
    }
    const ch = $('charge');
    ch.classList.toggle('on', charge > 0.01);
    ch.style.setProperty('--c', charge);
    $('scoop-ring').classList.toggle('on', !!me.scooping);
    $('scoop-ring').style.setProperty('--c', Math.min(1, (me.sct || 0) / (me.perk === 'packer' ? 0.34 : 0.55)));
  }

  setScore(snap, roster, myId) {
    $('timer').textContent = fmtTime(snap.tl);
    $('timer').classList.toggle('hurry', snap.tl < 30);
    if (this.mode === 'ffa') {
      const sorted = [...roster].sort((a, b) => b.k - a.k);
      const me = roster.find((p) => p.i === myId);
      const rank = sorted.findIndex((p) => p.i === myId) + 1;
      $('sc-r').textContent = me ? me.k : 0;
      $('sc-b').textContent = sorted[0] ? sorted[0].k : 0;
      $('sc-r-l').textContent = `You · #${rank}`;
      $('sc-b-l').textContent = 'Leader';
    } else {
      $('sc-r').textContent = snap.sc.r; $('sc-b').textContent = snap.sc.b;
      $('sc-r-l').textContent = this.team === 'r' ? 'Red · You' : 'Red';
      $('sc-b-l').textContent = this.team === 'b' ? 'Blue · You' : 'Blue';
    }
  }

  killFeed(html, cls = '') {
    const d = document.createElement('div');
    d.className = 'kf ' + cls;
    d.innerHTML = html;
    this.feed.prepend(d);
    while (this.feed.children.length > 5) this.feed.lastChild.remove();
    setTimeout(() => d.classList.add('out'), 4500);
    setTimeout(() => d.remove(), 5000);
  }

  nameHtml(p) { return p ? `<b style="color:${TC[p.tm] || '#fff'}">${esc(p.n)}</b>` : '<b>???</b>'; }

  banner(text, sub = '', cls = '') {
    const b = $('banner');
    b.className = 'banner on ' + cls;
    b.innerHTML = `<div class="bt">${esc(text)}</div>${sub ? `<div class="bs">${esc(sub)}</div>` : ''}`;
    clearTimeout(this._bt);
    this._bt = setTimeout(() => b.classList.remove('on'), 2200);
  }

  hitMarker(head, kill) {
    const h = $('hitmark');
    h.className = 'on' + (head ? ' head' : '') + (kill ? ' kill' : '');
    clearTimeout(this._hm);
    this._hm = setTimeout(() => (h.className = ''), kill ? 420 : 200);
  }

  damage(amount, fromAngle) {
    this.dmg = Math.min(1, this.dmg + amount / 60);
    if (fromAngle != null) {
      const ind = document.createElement('div');
      ind.className = 'dmg-ind';
      ind.style.transform = `rotate(${fromAngle}rad)`;
      $('dmg-inds').appendChild(ind);
      setTimeout(() => ind.remove(), 900);
    }
  }

  tick(dt, me) {
    this.dmg = Math.max(0, this.dmg - dt * 0.7);
    const lowHp = me && me.hp < 35 ? 0.35 + Math.sin(performance.now() / 250) * 0.08 : 0;
    $('frost').style.opacity = Math.max(this.dmg, lowHp);
  }

  frozen(on, t) {
    $('frozen').classList.toggle('on', on);
    if (on) $('frozen-t').textContent = Math.max(0, t).toFixed(1);
  }

  objective(text) {
    const o = $('objective');
    o.textContent = text || '';
    o.classList.toggle('on', !!text);
  }

  // ---------------------------------------------------------------- minimap
  minimap(map, me, yaw, players, snap, myTeam, mode) {
    const c = this.mm, ctx = this.mctx;
    const W = c.width, H = c.height;
    const L = map.L;
    const s = (W / 2 - 6) / L;
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    ctx.translate(W / 2, H / 2);
    // background
    ctx.beginPath(); ctx.arc(0, 0, W / 2 - 2, 0, 7); ctx.clip();
    const grd = ctx.createRadialGradient(0, 0, 10, 0, 0, W / 2);
    grd.addColorStop(0, 'rgba(225,240,255,0.92)'); grd.addColorStop(1, 'rgba(170,200,235,0.92)');
    ctx.fillStyle = grd; ctx.fillRect(-W, -H, W * 2, H * 2);
    // rotate so that the player's view points up
    ctx.rotate(yaw);
    ctx.strokeStyle = 'rgba(40,70,120,0.55)'; ctx.lineWidth = 2;
    ctx.strokeRect(-L * s, -L * s, L * 2 * s, L * 2 * s);
    ctx.fillStyle = 'rgba(120,200,240,0.55)';
    for (const ic of map.ice) { ctx.beginPath(); ctx.arc(ic.x * s, ic.z * s, ic.r * s, 0, 7); ctx.fill(); }
    for (const o of map.obs) {
      ctx.fillStyle = o.k === 'tree' ? 'rgba(46,107,74,0.75)' : o.k === 'fort' || o.k === 'log' ? 'rgba(255,255,255,0.95)' : 'rgba(60,80,110,0.7)';
      if (o.t === 'b') ctx.fillRect((o.x - o.hw) * s, (o.z - o.hd) * s, o.hw * 2 * s, o.hd * 2 * s);
      else { ctx.beginPath(); ctx.arc(o.x * s, o.z * s, Math.max(1.2, o.r * s), 0, 7); ctx.fill(); }
    }
    const up = (x, z, draw) => { ctx.save(); ctx.translate(x * s, z * s); ctx.rotate(-yaw); draw(); ctx.restore(); };
    if (mode === 'ctf' && snap?.fl) {
      for (const t of ['r', 'b']) {
        const [hx, hz] = map.flags[t];
        ctx.strokeStyle = TC[t]; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(hx * s, hz * s, 2.6 * s, 0, 7); ctx.stroke();
      }
      for (const f of snap.fl) up(f.x, f.z, () => {
        ctx.fillStyle = TC[f.tm]; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(-3, 6); ctx.lineTo(-3, -7); ctx.lineTo(7, -3); ctx.lineTo(-3, 1); ctx.closePath(); ctx.fill(); ctx.stroke();
      });
    }
    if (mode === 'dom' && snap?.pt) {
      for (const p of snap.pt) {
        ctx.fillStyle = p.o ? TC[p.o] + 'aa' : 'rgba(255,255,255,0.7)';
        ctx.beginPath(); ctx.arc(p.x * s, p.z * s, 5 * s, 0, 7); ctx.fill();
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
        up(p.x, p.z, () => { ctx.fillStyle = '#10213d'; ctx.font = '800 11px Fredoka, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(p.n, 0, 1); });
      }
    }
    // players
    for (const p of players) {
      if (p.me) continue;
      const friend = myTeam !== 'f' && p.team === myTeam;
      // enemies are only visible when close or recently revealed (threw / got hit)
      const d = Math.hypot(p.x - me.x, p.z - me.z);
      if (!friend && !(d < 20 || p.revealed)) continue;
      ctx.fillStyle = p.frozen ? '#9fd8f5' : TC[p.team] || '#ffd166';
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(p.x * s, p.z * s, friend ? 3.5 : 4, 0, 7); ctx.fill(); ctx.stroke();
    }
    // me
    ctx.restore();
    ctx.save();
    ctx.translate(W / 2 + 0, H / 2);
    ctx.translate((me.x * Math.cos(yaw) - me.z * Math.sin(yaw)) * s, (me.x * Math.sin(yaw) + me.z * Math.cos(yaw)) * s);
    const cone = ctx.createRadialGradient(0, 0, 0, 0, 0, 34);
    cone.addColorStop(0, 'rgba(255,255,255,0.55)'); cone.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = cone; ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, 34, -Math.PI / 2 - 0.55, -Math.PI / 2 + 0.55); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#10213d'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, -7); ctx.lineTo(5.5, 6); ctx.lineTo(0, 3); ctx.lineTo(-5.5, 6); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
    // compass N
    ctx.save(); ctx.translate(W / 2, H / 2); ctx.rotate(yaw);
    ctx.fillStyle = '#10213d'; ctx.font = '800 11px Fredoka, sans-serif'; ctx.textAlign = 'center';
    ctx.translate(0, -(W / 2 - 12)); ctx.rotate(-yaw); ctx.fillText('N', 0, 4); ctx.restore();
  }

  scoreboard(on, roster, myId, mode, settings) {
    const sb = $('scoreboard');
    sb.classList.toggle('on', on);
    if (!on) return;
    const objName = mode === 'ctf' ? 'Caps' : mode === 'dom' ? 'Caps' : 'Hits';
    const row = (p) => `<tr class="${p.i === myId ? 'me' : ''}"><td><span class="dot" style="background:${TC[p.tm]}"></span>${esc(p.n)}${p.b ? ' <em>BOT</em>' : ''}${p.dc ? ' <em>…</em>' : ''}</td><td>${p.k}</td><td>${p.d}</td><td>${mode === 'tdm' || mode === 'ffa' ? '—' : p.c}</td><td>${p.s}</td><td>${p.b ? '—' : p.pg}</td></tr>`;
    const head = `<tr><th>Player</th><th>Freezes</th><th>Frozen</th><th>${objName}</th><th>Score</th><th>Ping</th></tr>`;
    const sorted = [...roster].sort((a, b) => b.s - a.s);
    let html = `<div class="sb-top"><span>${MODE_INFO[mode].name}</span><span>Room <b>${settings.code}</b>${settings.private ? ' · Private' : ''}</span></div>`;
    if (mode === 'ffa') html += `<table>${head}${sorted.map(row).join('')}</table>`;
    else for (const t of ['r', 'b']) html += `<div class="sb-team ${t}"><h3>${t === 'r' ? 'Team Red' : 'Team Blue'}</h3><table>${head}${sorted.filter((p) => p.tm === t).map(row).join('')}</table></div>`;
    html += `<div class="sb-hint">Share code <b>${settings.code}</b> so friends can join · <kbd>M</kbd> switch team</div>`;
    sb.innerHTML = html;
  }
}

export function fmtTime(s) {
  s = Math.max(0, Math.ceil(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
export { esc, TC };
