# SNOWDOWN authoritative game rooms: players, snowballs, modes, bots.
require 'json'
require 'securerandom'
require_relative 'sim'
require_relative 'maps'

def now_s
  Process.clock_gettime(Process::CLOCK_MONOTONIC) - $t_start
end
$t_start = Process.clock_gettime(Process::CLOCK_MONOTONIC)

SEND_EVERY = 2 # snapshots at 15 Hz (sim runs at 30 Hz)
$tokens ||= {}
MAX_HP = 100.0
RESPAWN_T = 3.5
PROT_T = 1.6
REGEN_DELAY = 5.0
REGEN_RATE = 12.0
MAX_HUMANS = 12
MODES = %w[tdm ctf dom ffa].freeze
MAP_IDS = MapGen::MAPS.keys.freeze
DEFAULT_LIMIT = { 'tdm' => 30, 'ctf' => 3, 'dom' => 150, 'ffa' => 15 }.freeze
DIFF = {
  'easy'   => { err: 0.11, react: 0.75, rate: 1.7, dodge: 0.1, range: 30 },
  'normal' => { err: 0.055, react: 0.45, rate: 1.05, dodge: 0.3, range: 38 },
  'hard'   => { err: 0.022, react: 0.25, rate: 0.7, dodge: 0.55, range: 46 }
}.freeze
BOT_NAMES = ['Frosty', 'Blizzard Bob', 'Ice Cube', 'Snowpea', 'Sleetwood', 'Flurry', 'Mittens',
             'Avalanche', 'Polar Pete', 'Chilly Willy', 'Yeti Spaghetti', 'Snowbert', 'Hailey',
             'Frostbite', 'Permafrosty', 'Slushie', 'Tundra Tim', 'Iceberg Ivy', 'Glacier Gus', 'Powder'].freeze
HATS = %w[beanie trapper santa tophat helmet crown antlers none].freeze

class Player
  attr_accessor :id, :token, :name, :look, :perk, :team, :bot, :conn,
                :x, :y, :z, :vx, :vy, :vz, :yaw, :grounded, :stam, :stam_cd,
                :slide_t, :slide_cd, :scooping, :sprinting, :scoop_t,
                :ammo, :max_ammo, :hp, :frozen, :frozen_t, :prot, :last_hit_t, :throw_cd,
                :carry, :kills, :deaths, :caps, :score, :hits, :throws,
                :inputs, :last_in, :ack, :charge, :dc_at, :reveal_t, :ping, :ai, :emote_cd, :last_attacker

  def initialize(id, name, team, bot: false)
    @id = id; @name = name; @team = team; @bot = bot
    @token = SecureRandom.hex(12)
    @look = {}; @perk = 'pitcher'
    @x = @y = @z = @vx = @vy = @vz = 0.0
    @yaw = 0.0; @grounded = true
    @stam = Sim::STAM_MAX; @stam_cd = 0.0
    @slide_t = 0.0; @slide_cd = 0.0
    @scooping = false; @sprinting = false; @scoop_t = 0.0
    @ammo = 3; @max_ammo = 5
    @hp = MAX_HP; @frozen = false; @frozen_t = 0.0; @prot = 0.0
    @last_hit_t = -99.0; @throw_cd = 0.0
    @carry = nil
    @kills = @deaths = @caps = @score = @hits = @throws = 0
    @inputs = []; @last_in = nil; @ack = 0; @charge = 0.0
    @dc_at = nil; @reveal_t = 0.0; @ping = 0
    @ai = nil; @emote_cd = 0.0; @last_attacker = nil
  end

  def apply_perk
    @max_ammo = @perk == 'packer' ? 6 : 5
    @ammo = [@ammo, @max_ammo].min
  end

  def flags
    f = 0
    f |= 1 if @frozen
    f |= 2 if @grounded
    f |= 4 if @scooping
    f |= 8 if @slide_t > 0
    f |= 16 if @sprinting
    f |= 32 if @prot > 0
    f |= 64 if @reveal_t > 0
    f
  end

  def me_state
    { x: @x.round(3), y: @y.round(3), z: @z.round(3), vx: @vx.round(3), vy: @vy.round(3), vz: @vz.round(3),
      g: @grounded, st: @stam.round(2), sc: @stam_cd.round(3), sd: @slide_cd.round(3), sT: @slide_t.round(3),
      hp: @hp.round, am: @ammo, mam: @max_ammo, fr: @frozen, frT: @frozen_t.round(2), pr: @prot.round(2),
      cr: @carry, tcd: @throw_cd.round(2), ack: @ack, sct: @scoop_t.round(2) }
  end
end

class Room
  attr_reader :code, :private, :mode, :players, :map, :state, :host_id

  @@next_id = 1
  def self.new_id
    @@next_id += 1
  end

  def initialize(code, opts, private_room)
    @code = code
    @private = private_room
    @mode = MODES.include?(opts['mode']) ? opts['mode'] : 'tdm'
    @map_id = MAP_IDS.include?(opts['map']) ? opts['map'] : MAP_IDS.sample
    @time_limit = Sim.clamp((opts['time'] || 6).to_f, 2, 20) * 60
    lim = (opts['limit'] || DEFAULT_LIMIT[@mode]).to_i
    @score_limit = lim > 0 ? lim : DEFAULT_LIMIT[@mode]
    @bots_on = opts.key?('bots') ? !!opts['bots'] : true
    @bot_fill = Sim.clamp((opts['botFill'] || 4).to_i, 1, 8)
    @difficulty = DIFF.key?(opts['difficulty']) ? opts['difficulty'] : 'normal'
    @players = []
    @balls = []
    @events = []
    @tick_n = 0
    @ball_id = 0
    @focus = {}
    @roster_dirty = true
    @last_roster = 0.0
    @host_id = nil
    load_map
    start_match
  end

  def settings
    { mode: @mode, map: @map_id, time: (@time_limit / 60).round, limit: @score_limit,
      bots: @bots_on, botFill: @bot_fill, difficulty: @difficulty, private: @private, code: @code }
  end

  def load_map
    @map_data = MapGen.build(@map_id)
    @map = { L: @map_data[:L], obs: @map_data[:obs], ice: @map_data[:ice] }
  end

  def team_mode?
    @mode != 'ffa'
  end

  def humans
    @players.reject(&:bot)
  end

  def empty?
    humans.empty?
  end

  def joinable?
    !@private && humans.size < MAX_HUMANS
  end

  # ------------------------------------------------------------ match flow
  def start_match
    @state = 'playing'
    @t_end = now_s + @time_limit
    @end_t = nil
    @score = { 'r' => 0, 'b' => 0 }
    @dom_acc = 0.0
    @flags = {}
    %w[r b].each do |t|
      hx, hz = @map_data[:flags][t.to_sym]
      @flags[t] = { home: [hx, hz], x: hx.to_f, z: hz.to_f, carrier: nil, dropped: false, ret: 0.0 }
    end
    @points = @map_data[:points].each_with_index.map do |(x, z), i|
      { n: %w[A B C][i], x: x, z: z, owner: nil, prog: 0.0 }
    end
    @balls.clear
    @players.each do |p|
      p.kills = p.deaths = p.caps = p.score = p.hits = p.throws = 0
      p.carry = nil
      respawn(p)
    end
    @roster_dirty = true
  end

  def next_match
    unless @private
      others = MAP_IDS - [@map_id]
      @map_id = others.sample
      load_map
    end
    start_match
    @players.each { |p| send_joined(p) if p.conn }
    @events << { t: 'msg', s: "New match on #{@map_data[:name]}!" }
  end

  def end_match(winner)
    return unless @state == 'playing'
    @state = 'ended'
    @end_t = now_s + 12
    @flags.each_value { |f| f[:carrier] = nil }
    @players.each { |p| p.carry = nil }
    results = @players.sort_by { |p| -p.score }.map do |p|
      { i: p.id, n: p.name, tm: p.team, k: p.kills, d: p.deaths, c: p.caps, s: p.score, b: p.bot }
    end
    msg = { t: 'end', winner: winner, score: @score, results: results, next: 12, mode: @mode }
    broadcast(JSON.generate(msg))
  end

  # ------------------------------------------------------------ players
  def add_human(p)
    p.team = pick_team
    @players << p
    @host_id ||= p.id
    respawn(p)
    @events << { t: 'msg', s: "#{p.name} joined" }
    rebalance_bots
    @roster_dirty = true
  end

  def remove(p)
    @players.delete(p)
    drop_flag(p)
    @events << { t: 'msg', s: "#{p.name} left" } unless p.bot
    @host_id = humans.first&.id if @host_id == p.id
    rebalance_bots
    @roster_dirty = true
  end

  def pick_team
    return 'f' unless team_mode?
    r = humans.count { |p| p.team == 'r' }
    b = humans.count { |p| p.team == 'b' }
    if r == b
      rt = @players.count { |p| p.team == 'r' }
      bt = @players.count { |p| p.team == 'b' }
      return rt <= bt ? 'r' : 'b'
    end
    r < b ? 'r' : 'b'
  end

  def set_team(p, t)
    return unless team_mode? && %w[r b].include?(t) && p.team != t
    other = humans.count { |q| q.team == t }
    mine = humans.count { |q| q.team == p.team } - 1
    return if other > mine + 1
    drop_flag(p)
    p.team = t
    respawn(p)
    rebalance_bots
    @roster_dirty = true
  end

  def rebalance_bots
    bots = @players.select(&:bot)
    unless @bots_on
      bots.each { |b| @players.delete(b) }
      @roster_dirty = true unless bots.empty?
      return
    end
    if team_mode?
      %w[r b].each do |t|
        hum = humans.count { |p| p.team == t }
        tb = bots.select { |b| b.team == t }
        want = [@bot_fill - hum, 0].max
        while tb.size > want
          b = tb.pop; drop_flag(b); @players.delete(b)
        end
        while tb.size < want
          b = make_bot(t); tb << b
        end
      end
    else
      want = [@bot_fill * 2 - humans.size, 0].max
      fb = bots.dup
      while fb.size > want
        b = fb.pop; @players.delete(b)
      end
      while fb.size < want
        fb << make_bot('f')
      end
    end
    @roster_dirty = true
  end

  def make_bot(team)
    used = @players.map(&:name)
    name = (BOT_NAMES - used).sample || "Bot #{rand(100)}"
    b = Player.new(Room.new_id, name, team, bot: true)
    b.perk = %w[pitcher packer runner].sample
    b.look = { 'hat' => HATS[0..5].sample, 'style' => %w[puffer parka vest].sample,
               'accent' => %w[#ffffff #ffd166 #9be7ff #c3f584 #ffb3c7 #222b3a].sample,
               'scarf' => %w[#ff5d73 #ffd166 #7bdff2 #b388ff #ffffff].sample,
               'skin' => %w[#f5d0b5 #e0ac8b #c68863 #8d5a3b #f2c7a5].sample,
               'goggles' => rand < 0.4, 'gloves' => %w[#333a4d #e63946 #457b9d #f1faee].sample,
               'boots' => %w[#3b2f2f #222222 #5c4033].sample, 'color' => %w[#ff7b54 #7bd389 #ffd166 #b388ff #4cc9f0].sample }
    b.apply_perk
    b.ai = { think: 0.0, target: nil, react_until: 0.0, next_throw: 0.0, goal: nil, wander: nil,
             role: rand < 0.5 ? :att : :def, unstuck: 0.0, stuck_dir: nil, last_pos: [0, 0], stuck_check: 0.0,
             dodge_t: 0.0, dodge_dir: [0, 0], dodged: {}, strafe: rand < 0.5 ? 1 : -1, strafe_t: 0.0, charge_t: 0.0 }
    @players << b
    respawn(b)
    b
  end

  def respawn(p)
    pts = @map_data[:spawns][(p.team || 'f').to_sym]
    pts = @map_data[:spawns][:f] if pts.nil? || pts.empty?
    enemies = @players.select { |o| o != p && !o.frozen && enemy?(p, o) }
    best = pts.max_by do |sx, sz|
      d = enemies.map { |o| Math.hypot(o.x - sx, o.z - sz) }.min || 100
      d + rand * 4
    end
    p.x = best[0].to_f + rand * 0.6 - 0.3
    p.z = best[1].to_f + rand * 0.6 - 0.3
    p.y = 0.0
    p.vx = p.vy = p.vz = 0.0
    p.yaw = p.z < 0 ? Math::PI : 0.0
    p.yaw = Math.atan2(p.x, p.z) if p.team == 'f'
    p.hp = MAX_HP
    p.frozen = false
    p.prot = PROT_T
    p.stam = Sim::STAM_MAX
    p.ammo = [3, p.max_ammo].min
    p.slide_t = 0.0
    p.charge = 0.0
    p.last_attacker = nil
  end

  def enemy?(a, b)
    a.team == 'f' || a.team != b.team
  end

  # ------------------------------------------------------------ inputs
  def queue_input(p, inp)
    return if p.bot
    p.inputs << inp
    if p.inputs.size > 6
      dropped = p.inputs.shift(p.inputs.size - 3)
      th = dropped.map { |d| d['th'] }.compact.last
      p.inputs.first['th'] ||= th if th
    end
  end

  def handle_emote(p, e)
    return if p.emote_cd > 0
    p.emote_cd = 2.0
    @events << { t: 'emo', p: p.id, e: e.to_s[0, 12] }
  end

  # ------------------------------------------------------------ throwing
  def do_throw(p, yaw, pitch, charge, cid = nil)
    return false if p.frozen || p.ammo <= 0 || p.throw_cd > 0 || @state != 'playing'
    charge = Sim.clamp(charge.to_f, 0.0, 1.0)
    pitch = Sim.clamp(pitch.to_f, -0.9, 1.35)
    yaw = yaw.to_f
    p.ammo -= 1
    p.throws += 1
    p.throw_cd = p.perk == 'pitcher' ? 0.28 : 0.42
    p.prot = 0.0
    p.reveal_t = 2.0
    sy = Math.sin(yaw); cy = Math.cos(yaw)
    fx = -sy; fz = -cy; rx = cy; rz = -sy
    ox = p.x + fx * 0.45 + rx * 0.35
    oz = p.z + fz * 0.45 + rz * 0.35
    oy = p.y + 1.55
    sp = Sim.throw_speed(charge)
    cp = Math.cos(pitch)
    vx = fx * cp * sp
    vz = fz * cp * sp
    vy = Math.sin(pitch) * sp
    @ball_id += 1
    t0 = now_s
    b = { id: @ball_id, o: p.id, team: p.team, x0: ox, y0: oy, z0: oz, vx: vx, vy: vy, vz: vz, t0: t0,
          px: ox, py: oy, pz: oz, dmg: 30 + 22 * charge, cid: cid }
    @balls << b
    @events << { t: 'th', id: b[:id], o: p.id, cid: cid, x: ox.round(3), y: oy.round(3), z: oz.round(3),
                 vx: vx.round(3), vy: vy.round(3), vz: vz.round(3), t0: t0.round(4), c: charge.round(2) }
    true
  end

  def step_balls(now)
    l = @map[:L]
    @balls.reject! do |b|
      t = now - b[:t0]
      nx = b[:x0] + b[:vx] * t
      ny = b[:y0] + b[:vy] * t - 0.5 * Sim::BALL_G * t * t
      nz = b[:z0] + b[:vz] * t
      seg = Math.sqrt((nx - b[:px])**2 + (ny - b[:py])**2 + (nz - b[:pz])**2)
      n = [(seg / 0.3).ceil, 1].max
      done = false
      (1..n).each do |i|
        f = i.to_f / n
        x = b[:px] + (nx - b[:px]) * f
        y = b[:py] + (ny - b[:py]) * f
        z = b[:pz] + (nz - b[:pz]) * f
        if (hit = ball_hits_player(b, x, y, z))
          done = true; break
        end
        if y <= 0.05 || ball_hits_obstacle(x, y, z)
          @events << { t: 'imp', id: b[:id], x: x.round(2), y: [y, 0.05].max.round(2), z: z.round(2) }
          done = true; break
        end
        if x.abs > l + 6 || z.abs > l + 6 || t > 5
          done = true; break
        end
      end
      b[:px] = nx; b[:py] = ny; b[:pz] = nz
      done
    end
  end

  def ball_hits_obstacle(x, y, z)
    r = Sim::BALL_R
    @map[:obs].each do |o|
      next if y > o[:h] + r
      if o[:t] == 'b'
        return true if (x - o[:x]).abs < o[:hw] + r && (z - o[:z]).abs < o[:hd] + r
      else
        rr = o[:r] + r
        # trees / tall cones taper: shrink radius with height
        rr *= (1.0 - 0.75 * y / o[:h]) if %w[tree xtree].include?(o[:k]) && y > 1.2
        return true if (x - o[:x])**2 + (z - o[:z])**2 < rr * rr
      end
    end
    false
  end

  def ball_hits_player(b, x, y, z)
    @players.each do |p|
      next if p.id == b[:o]
      owner = @players.find { |q| q.id == b[:o] }
      next if owner && !enemy?(owner, p) && p.team != 'f'
      next if p.team != 'f' && p.team == b[:team]
      ly = Sim.clamp(y, p.y + 0.35, p.y + 1.55)
      d2 = (x - p.x)**2 + (y - ly)**2 + (z - p.z)**2
      next if d2 > 0.62 * 0.62
      if p.frozen || p.prot > 0
        @events << { t: 'imp', id: b[:id], x: x.round(2), y: y.round(2), z: z.round(2) }
        return p
      end
      head = y > p.y + 1.38
      dmg = b[:dmg] * (head ? 1.4 : 1.0)
      p.hp -= dmg
      p.last_hit_t = now_s
      p.last_attacker = b[:o]
      p.reveal_t = 1.5
      if owner
        owner.hits += 1
        owner.score += 10
      end
      @events << { t: 'hit', id: b[:id], a: b[:o], v: p.id, d: dmg.round, hs: head, x: x.round(2), y: y.round(2), z: z.round(2) }
      freeze(p, owner, head) if p.hp <= 0
      return p
    end
    nil
  end

  def freeze(p, killer, head)
    p.hp = 0
    p.frozen = true
    p.frozen_t = RESPAWN_T
    p.deaths += 1
    p.charge = 0.0
    drop_flag(p)
    if killer && killer != p
      killer.kills += 1
      killer.score += 100
      killer.ammo = [killer.ammo + 1, killer.max_ammo].min # reward: packed snow
      @score[killer.team] += 1 if @mode == 'tdm' && @score.key?(killer.team)
    end
    @events << { t: 'kill', a: killer&.id, v: p.id, hs: head }
    @roster_dirty = true
  end

  # ------------------------------------------------------------ objectives
  def drop_flag(p)
    return unless p.carry
    f = @flags[p.carry]
    if f
      f[:carrier] = nil; f[:dropped] = true; f[:ret] = 20.0
      f[:x] = p.x; f[:z] = p.z
      @events << { t: 'flag', k: 'drop', tm: p.carry, p: p.id }
    end
    p.carry = nil
  end

  def step_ctf(dt)
    @flags.each do |team, f|
      if f[:carrier]
        c = @players.find { |p| p.id == f[:carrier] }
        if c.nil? || c.frozen
          f[:carrier] = nil; f[:dropped] = true; f[:ret] = 20.0
        else
          f[:x] = c.x; f[:z] = c.z
        end
      elsif f[:dropped]
        f[:ret] -= dt
        if f[:ret] <= 0
          reset_flag(team)
          @events << { t: 'flag', k: 'ret', tm: team }
        end
      end
    end
    @players.each do |p|
      next if p.frozen
      @flags.each do |team, f|
        d = Math.hypot(p.x - f[:x], p.z - f[:z])
        if team != p.team
          if f[:carrier].nil? && d < 1.9 && p.carry.nil?
            f[:carrier] = p.id; f[:dropped] = false; p.carry = team
            p.score += 50
            @events << { t: 'flag', k: 'take', tm: team, p: p.id }
          end
        elsif f[:dropped] && d < 1.9
          reset_flag(team)
          p.score += 50
          @events << { t: 'flag', k: 'ret', tm: team, p: p.id }
        end
      end
      next unless p.carry
      own = @flags[p.team]
      hx, hz = own[:home]
      next unless own[:carrier].nil? && !own[:dropped] && Math.hypot(p.x - hx, p.z - hz) < 2.6
      @score[p.team] += 1
      p.caps += 1
      p.score += 300
      reset_flag(p.carry)
      @events << { t: 'flag', k: 'cap', tm: p.carry, p: p.id }
      p.carry = nil
      @roster_dirty = true
    end
  end

  def reset_flag(team)
    f = @flags[team]
    f[:carrier] = nil; f[:dropped] = false
    f[:x], f[:z] = f[:home]
  end

  def step_dom(dt)
    @points.each do |pt|
      cnt = { 'r' => 0, 'b' => 0 }
      @players.each do |p|
        next if p.frozen || !cnt.key?(p.team)
        cnt[p.team] += 1 if Math.hypot(p.x - pt[:x], p.z - pt[:z]) < 5.0
      end
      next if cnt['r'] > 0 && cnt['b'] > 0
      side = cnt['r'] > 0 ? -1 : (cnt['b'] > 0 ? 1 : 0)
      next if side.zero?
      rate = 0.3 * [cnt['r'] + cnt['b'], 3].min
      before = pt[:prog]
      pt[:prog] = Sim.clamp(pt[:prog] + side * rate * dt, -1.0, 1.0)
      pt[:owner] = nil if pt[:owner] && ((pt[:owner] == 'r' && pt[:prog] > 0) || (pt[:owner] == 'b' && pt[:prog] < 0))
      team = side < 0 ? 'r' : 'b'
      next unless pt[:prog].abs >= 1.0 && before.abs < 1.0
      pt[:owner] = team
      @events << { t: 'dom', n: pt[:n], tm: team }
      @players.each do |p|
        next unless p.team == team && !p.frozen && Math.hypot(p.x - pt[:x], p.z - pt[:z]) < 5.0
        p.score += 150; p.caps += 1
      end
      @roster_dirty = true
    end
    @dom_acc += dt
    while @dom_acc >= 1.0
      @dom_acc -= 1.0
      @points.each { |pt| @score[pt[:owner]] += 1 if pt[:owner] }
    end
  end

  def check_end(now)
    return unless @state == 'playing'
    if @mode == 'ffa'
      top = @players.max_by(&:kills)
      return end_match(top.id) if top && top.kills >= @score_limit
      if now >= @t_end
        return end_match(top&.id)
      end
    else
      %w[r b].each { |t| return end_match(t) if @score[t] >= @score_limit }
      if now >= @t_end
        w = @score['r'] == @score['b'] ? 'draw' : (@score['r'] > @score['b'] ? 'r' : 'b')
        end_match(w)
      end
    end
  end

  # ------------------------------------------------------------ tick
  def tick(dt)
    now = now_s
    @tick_n += 1
    if @state == 'ended'
      next_match if now >= @end_t
    end

    @players.each do |p|
      p.throw_cd -= dt if p.throw_cd > 0
      p.emote_cd -= dt if p.emote_cd > 0
      p.reveal_t -= dt if p.reveal_t > 0
      p.prot -= dt if p.prot > 0
      if p.frozen
        p.frozen_t -= dt
        respawn(p) if p.frozen_t <= 0
      elsif p.hp < MAX_HP && now - p.last_hit_t > REGEN_DELAY
        p.hp = [MAX_HP, p.hp + REGEN_RATE * dt].min
      end

      if p.bot
        inp = bot_input(p, dt, now)
      else
        inp = p.inputs.shift
        if inp
          p.ack = inp['s'].to_i
          p.last_in = inp
        else
          inp = p.last_in ? p.last_in.merge('j' => false, 'sl' => false, 'th' => nil) : nil
          inp = nil if p.conn.nil? # disconnected players stand still
        end
        inp ||= { 'mx' => 0, 'mz' => 0, 'yaw' => p.yaw }
        p.charge = Sim.clamp(inp['ch'].to_f, 0, 1)
      end
      Sim.step(p, inp, @map, dt)
      if p.scooping && !p.frozen && p.ammo < p.max_ammo
        p.scoop_t += dt
        need = p.perk == 'packer' ? 0.34 : 0.55
        if p.scoop_t >= need
          p.scoop_t = 0.0; p.ammo += 1
        end
      else
        p.scoop_t = 0.0
      end
      th = inp['th']
      if th.is_a?(Hash) && !p.bot
        ty = th["y"].is_a?(Numeric) ? th["y"].to_f : inp["yaw"].to_f
        dy = ((ty - p.yaw + Math::PI) % (2 * Math::PI)) - Math::PI
        ty = p.yaw if dy.abs > 0.7
        do_throw(p, ty, th["p"], th["c"], th["cid"])
      end
    end

    step_balls(now)
    if @state == 'playing'
      step_ctf(dt) if @mode == 'ctf'
      step_dom(dt) if @mode == 'dom'
      check_end(now)
    end

    # drop disconnected humans after grace period
    @players.select { |p| !p.bot && p.conn.nil? && p.dc_at && now - p.dc_at > 45 }.each do |p|
      $tokens.delete(p.token)
      remove(p)
    end

    broadcast_snapshot(now) if (@tick_n % SEND_EVERY).zero?
  end

  # ------------------------------------------------------------ net
  def roster
    @players.map do |p|
      { i: p.id, n: p.name, tm: p.team, b: p.bot, k: p.kills, d: p.deaths, c: p.caps, s: p.score,
        pg: p.ping, lk: p.look, pk: p.perk, dc: p.conn.nil? && !p.bot }
    end
  end

  def objective_state
    o = {}
    if @mode == 'ctf'
      o[:fl] = @flags.map { |t, f| { tm: t, x: f[:x].round(2), z: f[:z].round(2), c: f[:carrier], d: f[:dropped] } }
    elsif @mode == 'dom'
      o[:pt] = @points.map { |p| { n: p[:n], x: p[:x], z: p[:z], o: p[:owner], pr: p[:prog].round(3) } }
    end
    o
  end

  def broadcast_snapshot(now)
    ps = @players.map do |p|
      [p.id, p.x.round(2), p.y.round(2), p.z.round(2), p.yaw.round(3), p.flags, p.hp.round, p.carry, p.charge.round(2)]
    end
    common = { st: now.round(4), p: ps, ev: @events, sc: @score, tl: [(@t_end - now), 0].max.round(1),
               ms: @state, w: (0.55 + 0.45 * Math.sin(now / 47.0)).round(3) }.merge(objective_state)
    if @roster_dirty || now - @last_roster > 2.0
      common[:ro] = roster
      @roster_dirty = false
      @last_roster = now
    end
    body = JSON.generate(common)
    @events = []
    @players.each do |p|
      next unless p.conn
      p.conn.send_text('{"t":"s","me":' + JSON.generate(p.me_state) + ',' + body[1..-1])
    end
  end

  def broadcast(str)
    @players.each { |p| p.conn&.send_text(str) }
  end

  def send_joined(p)
    msg = { t: 'joined', you: p.id, token: p.token, room: settings, host: @host_id == p.id,
            map: @map_data, roster: roster, st: now_s.round(4), score_limit: @score_limit }
    p.conn&.send_text(JSON.generate(msg))
  end

  # ------------------------------------------------------------ bots
  def los?(ax, az, bx, bz, minh = 1.35)
    @map[:obs].each do |o|
      next if o[:h] < minh
      if o[:t] == 'b'
        return false if seg_aabb(ax, az, bx, bz, o[:x] - o[:hw], o[:z] - o[:hd], o[:x] + o[:hw], o[:z] + o[:hd])
      else
        return false if seg_circle(ax, az, bx, bz, o[:x], o[:z], o[:r] * 0.8)
      end
    end
    true
  end

  def path_free?(p, dx, dz, len)
    ex = p.x + dx * len; ez = p.z + dz * len
    l = @map[:L] - 1.0
    return false if ex.abs > l || ez.abs > l
    infl = Sim::R + 0.25
    @map[:obs].each do |o|
      next if o[:h] <= p.y + Sim::STEP
      if o[:t] == 'b'
        return false if seg_aabb(p.x, p.z, ex, ez, o[:x] - o[:hw] - infl, o[:z] - o[:hd] - infl, o[:x] + o[:hw] + infl, o[:z] + o[:hd] + infl)
      elsif seg_circle(p.x, p.z, ex, ez, o[:x], o[:z], o[:r] + infl)
        return false
      end
    end
    true
  end

  def seg_aabb(x1, z1, x2, z2, minx, minz, maxx, maxz)
    t0 = 0.0; t1 = 1.0
    [[x1, x2 - x1, minx, maxx], [z1, z2 - z1, minz, maxz]].each do |p, d, mn, mx|
      if d.abs < 1e-9
        return false if p < mn || p > mx
      else
        ta = (mn - p) / d; tb = (mx - p) / d
        ta, tb = tb, ta if ta > tb
        t0 = ta if ta > t0
        t1 = tb if tb < t1
        return false if t0 > t1
      end
    end
    true
  end

  def seg_circle(x1, z1, x2, z2, cx, cz, r)
    dx = x2 - x1; dz = z2 - z1
    l2 = dx * dx + dz * dz
    t = l2 < 1e-9 ? 0.0 : Sim.clamp(((cx - x1) * dx + (cz - z1) * dz) / l2, 0.0, 1.0)
    px = x1 + dx * t; pz = z1 + dz * t
    (px - cx)**2 + (pz - cz)**2 < r * r
  end

  def bot_goal(b, ai)
    case @mode
    when 'ctf'
      own = @flags[b.team]
      enemy_t = b.team == 'r' ? 'b' : 'r'
      ef = @flags[enemy_t]
      return own[:home] if b.carry
      return [own[:x], own[:z]] if own[:carrier] || own[:dropped] # chase carrier / return flag
      if ai[:role] == :def
        hx, hz = own[:home]
        ai[:guard] ||= [hx + rand(-8.0..8.0), hz + (hz < 0 ? 1 : -1) * rand(4.0..12.0)]
        return ai[:guard]
      end
      [ef[:x], ef[:z]]
    when 'dom'
      mine = @points.select { |p| p[:owner] == b.team }
      targets = @points.reject { |p| p[:owner] == b.team }
      if targets.empty? || (ai[:role] == :def && !mine.empty?)
        pt = (ai[:hold] ||= (mine.empty? ? @points : mine).sample)
        return [pt[:x] + Math.sin(now_s * 0.4 + b.id) * 3, pt[:z] + Math.cos(now_s * 0.4 + b.id) * 3]
      end
      pt = targets.min_by { |p| Math.hypot(p[:x] - b.x, p[:z] - b.z) + (p[:n] == 'B' ? -6 : 0) }
      [pt[:x], pt[:z]]
    else
      if ai[:wander].nil? || Math.hypot(ai[:wander][0] - b.x, ai[:wander][1] - b.z) < 4
        foes = @players.select { |o| o != b && !o.frozen && enemy?(b, o) }
        if !foes.empty? && rand < 0.6
          f = foes.min_by { |o| Math.hypot(o.x - b.x, o.z - b.z) }
          ai[:wander] = [f.x, f.z]
        else
          l = @map[:L] - 6
          ai[:wander] = [rand(-l..l), rand(-l..l)]
        end
      end
      ai[:wander]
    end
  end

  def bot_input(b, dt, now)
    ai = b.ai
    d = DIFF[@difficulty]
    inp = { 'mx' => 0.0, 'mz' => 0.0, 'yaw' => b.yaw, 'sp' => false, 'j' => false, 'sl' => false, 'sc' => false }
    return inp if b.frozen || @state != 'playing'

    ai[:think] -= dt
    if ai[:think] <= 0
      ai[:think] = 0.15 + rand * 0.12
      best = nil; bs = 1e9
      @players.each do |o|
        next if o == b || o.frozen || !enemy?(b, o)
        dd = Math.hypot(o.x - b.x, o.z - b.z)
        next if dd > d[:range] + 6
        next unless los?(b.x, b.z, o.x, o.z)
        s = dd - (@focus[b.team] == o.id ? 7 : 0) - (o.carry ? 15 : 0)
        if s < bs then bs = s; best = o end
      end
      if best && ai[:target] != best.id
        ai[:react_until] = now + d[:react] * (0.7 + rand * 0.6)
      end
      ai[:target] = best&.id
      @focus[b.team] = best.id if best && b.team != 'f'
      ai[:goal] = bot_goal(b, ai)
    end
    target = ai[:target] && @players.find { |o| o.id == ai[:target] && !o.frozen }
    goal = ai[:goal] || [b.x, b.z]

    # desired movement
    gx = goal[0] - b.x; gz = goal[1] - b.z
    gd = Math.hypot(gx, gz)
    wx = 0.0; wz = 0.0
    if gd > 1.5
      wx = gx / gd; wz = gz / gd
    end
    objective_focus = b.carry || (@mode == 'ctf' && ai[:role] == :att) || @mode == 'dom'
    if target
      tx = target.x - b.x; tz = target.z - b.z
      td = Math.hypot(tx, tz).clamp(0.01, 999)
      ux = tx / td; uz = tz / td
      ai[:strafe_t] -= dt
      if ai[:strafe_t] <= 0
        ai[:strafe] = -ai[:strafe]; ai[:strafe_t] = 0.8 + rand * 1.4
      end
      px = -uz * ai[:strafe]; pz = ux * ai[:strafe]
      want = td > 20 ? 1.0 : (td < 11 ? -0.7 : 0.0)
      cw = objective_focus ? 0.45 : 1.0
      wx = wx * (1 - cw) + (px * 0.8 + ux * want) * cw
      wz = wz * (1 - cw) + (pz * 0.8 + uz * want) * cw
    end

    # dodge incoming snowballs
    ai[:dodge_t] -= dt
    if ai[:dodge_t] <= 0
      @balls.each do |bl|
        next if bl[:team] == b.team && b.team != 'f'
        next if bl[:o] == b.id || ai[:dodged].key?(bl[:id])
        t = now - bl[:t0]
        bx = bl[:x0] + bl[:vx] * t; bz = bl[:z0] + bl[:vz] * t
        rx = b.x - bx; rz = b.z - bz
        sp = Math.hypot(bl[:vx], bl[:vz])
        next if sp < 1
        along = (rx * bl[:vx] + rz * bl[:vz]) / sp
        next if along < 0 || along > sp * 0.75
        perp = (rx * bl[:vz] - rz * bl[:vx]).abs / sp
        next if perp > 1.6
        ai[:dodged][bl[:id]] = true
        next unless rand < d[:dodge]
        s = (rx * bl[:vz] - rz * bl[:vx]) >= 0 ? 1 : -1
        ai[:dodge_dir] = [bl[:vz] / sp * s, -bl[:vx] / sp * s]
        ai[:dodge_t] = 0.45
        inp['j'] = rand < 0.3
        break
      end
      ai[:dodged].shift while ai[:dodged].size > 60
    end
    if ai[:dodge_t] > 0
      wx = ai[:dodge_dir][0]; wz = ai[:dodge_dir][1]
    end

    # ammo
    need_ammo = b.ammo.zero? || (b.ammo < 2 && target.nil?)
    near_foe = target && Math.hypot(target.x - b.x, target.z - b.z) < 9
    if need_ammo && !near_foe && ai[:dodge_t] <= 0 && !b.carry
      inp['sc'] = true
      wx = wz = 0.0
    end

    # steering around obstacles + stuck recovery
    wl = Math.hypot(wx, wz)
    if wl > 0.05
      wx /= wl; wz /= wl
      if ai[:unstuck] > 0
        ai[:unstuck] -= dt
        wx, wz = ai[:stuck_dir]
      else
        base = Math.atan2(wx, wz)
        [0, 0.5, -0.5, 1.0, -1.0, 1.5, -1.5, 2.2, -2.2].each do |off|
          a = base + off
          dx = Math.sin(a); dz = Math.cos(a)
          next unless path_free?(b, dx, dz, 2.4)
          wx = dx; wz = dz
          break
        end
      end
      ai[:stuck_check] -= dt
      if ai[:stuck_check] <= 0
        ai[:stuck_check] = 1.0
        moved = Math.hypot(b.x - ai[:last_pos][0], b.z - ai[:last_pos][1])
        if moved < 0.6 && !inp['sc']
          a = rand * Math::PI * 2
          ai[:stuck_dir] = [Math.sin(a), Math.cos(a)]
          ai[:unstuck] = 0.9
          inp['j'] = true
        end
        ai[:last_pos] = [b.x, b.z]
      end
    end

    # facing
    if target
      tx = target.x - b.x; tz = target.z - b.z
      yaw = Math.atan2(-tx, -tz)
    elsif wl > 0.05
      yaw = Math.atan2(-wx, -wz)
    else
      yaw = b.yaw
    end
    # turn rate limit for natural motion
    dyaw = (yaw - b.yaw + Math::PI) % (2 * Math::PI) - Math::PI
    yaw = b.yaw + Sim.clamp(dyaw, -7 * dt, 7 * dt)
    inp['yaw'] = yaw

    # world -> local move
    sy = Math.sin(yaw); cy = Math.cos(yaw)
    inp['mz'] = wx * -sy + wz * -cy
    inp['mx'] = wx * cy + wz * -sy
    if target.nil? && gd > 12 && b.stam > 30
      inp['sp'] = true
    elsif b.carry && b.stam > 5
      inp['sp'] = true
    end
    inp['sl'] = ai[:dodge_t] > 0.3 && b.sprinting && rand < 0.3

    # throwing
    if target && now >= ai[:react_until] && b.ammo > 0 && b.throw_cd <= 0 && now >= ai[:next_throw] && dyaw.abs < 0.5
      dist = Math.hypot(target.x - b.x, target.z - b.z)
      if dist < d[:range]
        charge = Sim.clamp((dist - 8) / 24.0, 0.0, 1.0)
        if ai[:charge_t] < charge * 0.7
          ai[:charge_t] += dt
          b.charge = Sim.clamp(ai[:charge_t] / 0.7, 0, 1)
        else
          aim_throw(b, target, charge, d)
          ai[:charge_t] = 0.0
          b.charge = 0.0
          ai[:next_throw] = now + d[:rate] * (0.7 + rand * 0.6)
        end
      end
    else
      b.charge = 0.0 if ai[:charge_t].zero?
    end
    inp
  end

  def aim_throw(b, t, charge, d)
    sp = Sim.throw_speed(charge)
    ox = b.x; oz = b.z; oy = b.y + 1.55
    px = t.x; pz = t.z
    tof = 0.0
    2.times do
      px = t.x + t.vx * tof
      pz = t.z + t.vz * tof
      dist = Math.hypot(px - ox, pz - oz)
      tof = dist / (sp * 0.92)
    end
    dist = Math.hypot(px - ox, pz - oz)
    dy = (t.y + 1.0) - oy
    pitch = Sim.solve_pitch(dist, dy, sp) || 0.7
    yaw = Math.atan2(-(px - ox), -(pz - oz))
    g = lambda { (rand + rand + rand - 1.5) * 0.8 }
    do_throw(b, yaw + g.call * d[:err], pitch + g.call * d[:err] * 0.8, charge)
  end
end
