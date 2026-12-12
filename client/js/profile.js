// Player profile: name, cosmetics, loadout, settings and progression (localStorage).
const KEY = 'snowdown_profile_v1';

export const COSMETICS = {
  hat: [
    { id: 'beanie', name: 'Beanie', lvl: 1 },
    { id: 'trapper', name: 'Trapper', lvl: 1 },
    { id: 'none', name: 'No Hat', lvl: 1 },
    { id: 'santa', name: 'Santa Hat', lvl: 2 },
    { id: 'helmet', name: 'Ski Helmet', lvl: 3 },
    { id: 'tophat', name: 'Frost Top Hat', lvl: 5 },
    { id: 'antlers', name: 'Reindeer Antlers', lvl: 7 },
    { id: 'crown', name: 'Ice Crown', lvl: 10 },
  ],
  style: [
    { id: 'puffer', name: 'Puffer Jacket', lvl: 1 },
    { id: 'parka', name: 'Fur Parka', lvl: 2 },
    { id: 'vest', name: 'Sport Vest', lvl: 4 },
  ],
  accent: ['#ffffff', '#ffd166', '#9be7ff', '#c3f584', '#ffb3c7', '#222b3a', '#b388ff', '#ff9f1c'],
  scarf: ['#ff5d73', '#ffd166', '#7bdff2', '#b388ff', '#ffffff', '#2ec4b6', '#222b3a', '#f72585'],
  gloves: ['#333a4d', '#e63946', '#457b9d', '#f1faee', '#ffb703', '#2a9d8f'],
  boots: ['#3b2f2f', '#222222', '#5c4033', '#8d99ae', '#e9c46a'],
  skin: ['#f5d0b5', '#f2c7a5', '#e0ac8b', '#c68863', '#8d5a3b', '#5e3b26'],
  color: ['#4cc9f0', '#ff7b54', '#7bd389', '#ffd166', '#b388ff', '#f72585', '#ffffff', '#2b2d42'],
  goggles: [
    { id: false, name: 'None', lvl: 1 },
    { id: true, name: 'Snow Goggles', lvl: 3 },
  ],
  emotes: [
    { id: 'wave', name: 'Wave', icon: '👋', lvl: 1 },
    { id: 'laugh', name: 'Laugh', icon: '😂', lvl: 1 },
    { id: 'dance', name: 'Dance', icon: '🕺', lvl: 2 },
    { id: 'flex', name: 'Flex', icon: '💪', lvl: 4 },
    { id: 'cool', name: 'Chill', icon: '😎', lvl: 6 },
    { id: 'snow', name: 'Snow Angel', icon: '❄️', lvl: 8 },
  ],
};

export const PERKS = [
  { id: 'pitcher', name: 'Pitcher', icon: '⚾', desc: 'Faster throw recovery. Throw again 33% sooner.' },
  { id: 'packer', name: 'Packer', icon: '🧤', desc: 'Scoop snow 40% faster and carry 6 snowballs.' },
  { id: 'runner', name: 'Runner', icon: '👟', desc: 'Faster sprint that drains 35% less stamina.' },
];

export const MAP_INFO = {
  village: { name: 'Mountain Village', desc: 'Cozy alpine streets, chimney smoke and golden light.' },
  lake: { name: 'Frozen Lake', desc: 'A slippery sheet of ice ringed by rocks and pines.' },
  xmas: { name: 'Christmas Village', desc: 'Twinkling lights under a starry night sky.' },
  station: { name: 'Arctic Station', desc: 'Research domes and cargo crates in polar daylight.' },
  forest: { name: 'Pine Forest', desc: 'Dense misty woods with log forts and frozen ponds.' },
};

export const MODE_INFO = {
  tdm: { name: 'Team Deathmatch', short: 'TDM', desc: 'Freeze the enemy team. First to the score limit wins.', icon: '⚔️' },
  ctf: { name: 'Capture the Flag', short: 'CTF', desc: 'Steal their flag and bring it home while yours is safe.', icon: '🚩' },
  dom: { name: 'Snowball Domination', short: 'DOM', desc: 'Hold the A, B and C snow forts to earn points.', icon: '🏰' },
  ffa: { name: 'Free For All', short: 'FFA', desc: 'Every snowballer for themself. Most freezes wins.', icon: '🌨️' },
};

const defaults = () => ({
  name: 'Snowballer' + Math.floor(100 + Math.random() * 900),
  look: { hat: 'beanie', style: 'puffer', accent: '#ffffff', scarf: '#ff5d73', gloves: '#333a4d', boots: '#3b2f2f', skin: '#f2c7a5', color: '#4cc9f0', goggles: false },
  perk: 'pitcher',
  emote: 'wave',
  xp: 0,
  stats: { matches: 0, wins: 0, kills: 0, caps: 0 },
  settings: { master: 0.8, music: 0.45, sfx: 0.9, sens: 1.0, invertY: false, quality: 'auto', fps: false, shake: true, touchLayout: 'right' },
});

export const profile = (() => {
  let p = defaults();
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s) p = { ...p, ...s, look: { ...p.look, ...s.look }, settings: { ...p.settings, ...s.settings }, stats: { ...p.stats, ...s.stats } };
  } catch { /* fresh profile */ }
  if (!localStorage.getItem(KEY)) localStorage.setItem(KEY, JSON.stringify(p));
  return p;
})();

export function save() { localStorage.setItem(KEY, JSON.stringify(profile)); }

export function levelInfo(xp = profile.xp) {
  let lvl = 1, need = 500, rest = xp;
  while (rest >= need) { rest -= need; lvl++; need = 500 + (lvl - 1) * 150; }
  return { lvl, cur: rest, need };
}

export function unlocked(item) { return !item.lvl || levelInfo().lvl >= item.lvl; }

export function awardMatch({ kills, caps, win, score }) {
  const before = levelInfo().lvl;
  const xp = 100 + kills * 25 + caps * 60 + (win ? 200 : 0) + Math.floor(score / 20);
  profile.xp += xp;
  profile.stats.matches++;
  profile.stats.kills += kills;
  profile.stats.caps += caps;
  if (win) profile.stats.wins++;
  save();
  const after = levelInfo().lvl;
  const unlocks = [];
  if (after > before) {
    for (const k of ['hat', 'style', 'goggles', 'emotes'])
      for (const it of COSMETICS[k]) if (it.lvl > before && it.lvl <= after) unlocks.push(it.name);
  }
  return { xp, levelUp: after > before, lvl: after, unlocks };
}

export function isMobile() {
  return matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
}

export function qualityLevel() {
  const q = profile.settings.quality;
  if (q !== 'auto') return q;
  return isMobile() ? 'low' : 'high';
}
