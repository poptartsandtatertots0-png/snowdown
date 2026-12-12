# SNOWDOWN shared simulation (server side).
# MUST stay in sync with client/js/sim.js — same constants, same step order.

module Sim
  R          = 0.5    # player radius
  G          = 22.0   # gravity
  JUMP       = 8.0
  WALK       = 6.0
  SPRINT     = 9.5
  RUNNER_BONUS = 0.9
  STEP       = 0.45   # step-up height
  SLIDE_SPEED = 13.5
  SLIDE_TIME = 0.65
  SLIDE_CD   = 1.1
  STAM_MAX   = 100.0
  STAM_DRAIN = 24.0
  STAM_REGEN = 20.0
  BALL_G     = 12.0
  BALL_R     = 0.22

  module_function

  def clamp(v, a, b)
    v < a ? a : (v > b ? b : v)
  end

  def on_ice?(m, x, z)
    m[:ice].any? { |c| (x - c[:x])**2 + (z - c[:z])**2 < c[:r]**2 }
  end

  def ground_h(m, x, z, limit)
    gh = 0.0
    m[:obs].each do |o|
      next if o[:h] > limit || o[:h] <= gh
      if o[:t] == 'b'
        next if (x - o[:x]).abs > o[:hw] + 0.1 || (z - o[:z]).abs > o[:hd] + 0.1
      else
        next if (x - o[:x])**2 + (z - o[:z])**2 > (o[:r] + 0.1)**2
      end
      gh = o[:h]
    end
    gh
  end

  def collide(p, m)
    2.times do
      m[:obs].each do |o|
        next if o[:h] <= p.y + STEP
        if o[:t] == 'b'
          cx = clamp(p.x, o[:x] - o[:hw], o[:x] + o[:hw])
          cz = clamp(p.z, o[:z] - o[:hd], o[:z] + o[:hd])
          dx = p.x - cx; dz = p.z - cz
          d2 = dx * dx + dz * dz
          next if d2 >= R * R
          if d2 > 1e-8
            d = Math.sqrt(d2); nx = dx / d; nz = dz / d; pen = R - d
          else
            # centre inside box: push out along the shallowest axis
            ox = o[:hw] - (p.x - o[:x]).abs; oz = o[:hd] - (p.z - o[:z]).abs
            if ox < oz
              nx = p.x >= o[:x] ? 1.0 : -1.0; nz = 0.0; pen = ox + R
            else
              nz = p.z >= o[:z] ? 1.0 : -1.0; nx = 0.0; pen = oz + R
            end
          end
        else
          dx = p.x - o[:x]; dz = p.z - o[:z]
          rr = o[:r] + R
          d2 = dx * dx + dz * dz
          next if d2 >= rr * rr
          d = Math.sqrt(d2)
          if d < 1e-6 then nx = 1.0; nz = 0.0 else nx = dx / d; nz = dz / d end
          pen = rr - d
        end
        p.x += nx * pen; p.z += nz * pen
        vn = p.vx * nx + p.vz * nz
        if vn < 0
          p.vx -= vn * nx; p.vz -= vn * nz
        end
      end
    end
    lim = m[:L] - R
    p.x = clamp(p.x, -lim, lim)
    p.z = clamp(p.z, -lim, lim)
  end

  # inp: hash with 'mx','mz','yaw','sp','j','sl','sc'
  def step(p, inp, m, dt)
    p.yaw = inp['yaw'].to_f
    mx = 0.0; mz = 0.0; sprint = false; jump = false; slide = false; scoop = false
    unless p.frozen
      mx = clamp(inp['mx'].to_f, -1.0, 1.0); mz = clamp(inp['mz'].to_f, -1.0, 1.0)
      l = Math.hypot(mx, mz)
      if l > 1 then mx /= l; mz /= l end
      sprint = inp['sp'] ? true : false
      jump = inp['j'] ? true : false
      slide = inp['sl'] ? true : false
      scoop = inp['sc'] ? true : false
    end
    sy = Math.sin(p.yaw); cy = Math.cos(p.yaw)
    dx = -sy * mz + cy * mx
    dz = -cy * mz - sy * mx

    scooping = scoop && p.grounded
    p.scooping = scooping
    sprinting = sprint && mz > 0.2 && p.stam > 1 && !scooping
    p.sprinting = sprinting
    if sprinting
      p.stam -= STAM_DRAIN * (p.perk == 'runner' ? 0.65 : 1.0) * dt
      p.stam = 0.0 if p.stam < 0
      p.stam_cd = 0.8
    elsif p.stam_cd > 0
      p.stam_cd -= dt
    else
      p.stam = [STAM_MAX, p.stam + STAM_REGEN * dt].min
    end
    speed = sprinting ? SPRINT + (p.perk == 'runner' ? RUNNER_BONUS : 0.0) : WALK
    speed *= 0.85 if p.carry
    speed = 0.0 if scooping

    p.slide_cd -= dt if p.slide_cd > 0
    hs = Math.hypot(p.vx, p.vz)
    if slide && p.grounded && p.slide_t <= 0 && p.slide_cd <= 0 && hs > 3 && !scooping
      p.vx = p.vx / hs * SLIDE_SPEED; p.vz = p.vz / hs * SLIDE_SPEED
      p.slide_t = SLIDE_TIME; p.slide_cd = SLIDE_CD
    end
    ice = p.grounded && on_ice?(m, p.x, p.z)
    if p.slide_t > 0
      p.slide_t -= dt
      f = 1.0 - 1.4 * dt
      p.vx *= f; p.vz *= f
      p.vx += dx * 4.0 * dt; p.vz += dz * 4.0 * dt
    else
      k = p.grounded ? (ice ? 1.8 : 14.0) : 3.0
      speed *= 1.1 if ice
      a = [1.0, k * dt].min
      p.vx += (dx * speed - p.vx) * a
      p.vz += (dz * speed - p.vz) * a
    end

    if jump && p.grounded && !scooping
      p.vy = JUMP; p.grounded = false
    end
    p.vy -= G * dt
    p.y += p.vy * dt
    p.x += p.vx * dt
    p.z += p.vz * dt
    collide(p, m)
    gh = ground_h(m, p.x, p.z, p.y + STEP)
    if p.y <= gh
      p.y = gh
      p.vy = 0.0 if p.vy < 0
      p.grounded = true
    else
      p.grounded = false
    end
  end

  # Ballistic: pitch to hit (dx horizontal, dy vertical) at speed v. Returns nil if unreachable.
  def solve_pitch(dist, dy, v, g = BALL_G)
    v2 = v * v
    disc = v2 * v2 - g * (g * dist * dist + 2 * dy * v2)
    return nil if disc < 0 || dist < 1e-3
    Math.atan((v2 - Math.sqrt(disc)) / (g * dist))
  end

  def throw_speed(charge)
    20.0 + 14.0 * charge
  end
end
