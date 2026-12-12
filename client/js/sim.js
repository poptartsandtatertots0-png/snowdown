// SNOWDOWN shared movement simulation (client prediction).
// MUST stay in sync with server/sim.rb — same constants, same step order.
export const R = 0.5, G = 22.0, JUMP = 8.0, WALK = 6.0, SPRINT = 9.5, RUNNER_BONUS = 0.9, STEP = 0.45;
export const SLIDE_SPEED = 13.5, SLIDE_TIME = 0.65, SLIDE_CD = 1.1;
export const STAM_MAX = 100, STAM_DRAIN = 24, STAM_REGEN = 20;
export const BALL_G = 12.0, BALL_R = 0.22;
export const DT = 1 / 30;

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function onIce(m, x, z) {
  for (const c of m.ice) if ((x - c.x) ** 2 + (z - c.z) ** 2 < c.r * c.r) return true;
  return false;
}

export function groundH(m, x, z, limit) {
  let gh = 0;
  for (const o of m.obs) {
    if (o.h > limit || o.h <= gh) continue;
    if (o.t === 'b') {
      if (Math.abs(x - o.x) > o.hw + 0.1 || Math.abs(z - o.z) > o.hd + 0.1) continue;
    } else if ((x - o.x) ** 2 + (z - o.z) ** 2 > (o.r + 0.1) ** 2) continue;
    gh = o.h;
  }
  return gh;
}

export function collide(p, m) {
  for (let it = 0; it < 2; it++) {
    for (const o of m.obs) {
      if (o.h <= p.y + STEP) continue;
      let nx, nz, pen;
      if (o.t === 'b') {
        const cx = clamp(p.x, o.x - o.hw, o.x + o.hw), cz = clamp(p.z, o.z - o.hd, o.z + o.hd);
        const dx = p.x - cx, dz = p.z - cz, d2 = dx * dx + dz * dz;
        if (d2 >= R * R) continue;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2); nx = dx / d; nz = dz / d; pen = R - d;
        } else {
          const ox = o.hw - Math.abs(p.x - o.x), oz = o.hd - Math.abs(p.z - o.z);
          if (ox < oz) { nx = p.x >= o.x ? 1 : -1; nz = 0; pen = ox + R; }
          else { nz = p.z >= o.z ? 1 : -1; nx = 0; pen = oz + R; }
        }
      } else {
        const dx = p.x - o.x, dz = p.z - o.z, rr = o.r + R, d2 = dx * dx + dz * dz;
        if (d2 >= rr * rr) continue;
        const d = Math.sqrt(d2);
        if (d < 1e-6) { nx = 1; nz = 0; } else { nx = dx / d; nz = dz / d; }
        pen = rr - d;
      }
      p.x += nx * pen; p.z += nz * pen;
      const vn = p.vx * nx + p.vz * nz;
      if (vn < 0) { p.vx -= vn * nx; p.vz -= vn * nz; }
    }
  }
  const lim = m.L - R;
  p.x = clamp(p.x, -lim, lim);
  p.z = clamp(p.z, -lim, lim);
}

// p: {x,y,z,vx,vy,vz,yaw,grounded,stam,stamCd,slideT,slideCd,perk,carry,frozen}
export function step(p, inp, m, dt) {
  p.yaw = inp.yaw;
  let mx = 0, mz = 0, sprint = false, jump = false, slide = false, scoop = false;
  if (!p.frozen) {
    mx = clamp(inp.mx, -1, 1); mz = clamp(inp.mz, -1, 1);
    const l = Math.hypot(mx, mz);
    if (l > 1) { mx /= l; mz /= l; }
    sprint = !!inp.sp; jump = !!inp.j; slide = !!inp.sl; scoop = !!inp.sc;
  }
  const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
  const dx = -sy * mz + cy * mx;
  const dz = -cy * mz - sy * mx;

  const scooping = scoop && p.grounded;
  p.scooping = scooping;
  const sprinting = sprint && mz > 0.2 && p.stam > 1 && !scooping;
  p.sprinting = sprinting;
  if (sprinting) {
    p.stam -= STAM_DRAIN * (p.perk === 'runner' ? 0.65 : 1.0) * dt;
    if (p.stam < 0) p.stam = 0;
    p.stamCd = 0.8;
  } else if (p.stamCd > 0) p.stamCd -= dt;
  else p.stam = Math.min(STAM_MAX, p.stam + STAM_REGEN * dt);
  let speed = sprinting ? SPRINT + (p.perk === 'runner' ? RUNNER_BONUS : 0) : WALK;
  if (p.carry) speed *= 0.85;
  if (scooping) speed = 0;

  if (p.slideCd > 0) p.slideCd -= dt;
  const hs = Math.hypot(p.vx, p.vz);
  if (slide && p.grounded && p.slideT <= 0 && p.slideCd <= 0 && hs > 3 && !scooping) {
    p.vx = (p.vx / hs) * SLIDE_SPEED; p.vz = (p.vz / hs) * SLIDE_SPEED;
    p.slideT = SLIDE_TIME; p.slideCd = SLIDE_CD;
  }
  const ice = p.grounded && onIce(m, p.x, p.z);
  if (p.slideT > 0) {
    p.slideT -= dt;
    const f = 1 - 1.4 * dt;
    p.vx *= f; p.vz *= f;
    p.vx += dx * 4 * dt; p.vz += dz * 4 * dt;
  } else {
    const k = p.grounded ? (ice ? 1.8 : 14.0) : 3.0;
    if (ice) speed *= 1.1;
    const a = Math.min(1, k * dt);
    p.vx += (dx * speed - p.vx) * a;
    p.vz += (dz * speed - p.vz) * a;
  }
  if (jump && p.grounded && !scooping) { p.vy = JUMP; p.grounded = false; }
  p.vy -= G * dt;
  p.y += p.vy * dt;
  p.x += p.vx * dt;
  p.z += p.vz * dt;
  collide(p, m);
  const gh = groundH(m, p.x, p.z, p.y + STEP);
  if (p.y <= gh) { p.y = gh; if (p.vy < 0) p.vy = 0; p.grounded = true; }
  else p.grounded = false;
}

export function solvePitch(dist, dy, v, g = BALL_G) {
  const v2 = v * v;
  const disc = v2 * v2 - g * (g * dist * dist + 2 * dy * v2);
  if (disc < 0 || dist < 1e-3) return null;
  return Math.atan((v2 - Math.sqrt(disc)) / (g * dist));
}
export const throwSpeed = (c) => 20 + 14 * c;

// throw origin, identical to server do_throw
export function throwOrigin(p, yaw) {
  const sy = Math.sin(yaw), cy = Math.cos(yaw);
  return { x: p.x - sy * 0.45 + cy * 0.35, y: p.y + 1.55, z: p.z - cy * 0.45 - sy * 0.35 };
}
