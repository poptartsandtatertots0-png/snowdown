# SNOWDOWN map generator. Maps are point-symmetric (red at -z, blue at +z) so both
# teams get an identical layout. The server is the single source of truth: the full map
# (obstacles, ice, objectives, spawns) is sent to clients on join.

class MapGen
  MAPS = {
    'village' => { name: 'Mountain Village', L: 55, seed: 11 },
    'lake'    => { name: 'Frozen Lake',      L: 55, seed: 23 },
    'xmas'    => { name: 'Christmas Village', L: 50, seed: 37 },
    'station' => { name: 'Arctic Station',   L: 55, seed: 41 },
    'forest'  => { name: 'Pine Forest',      L: 50, seed: 53 }
  }.freeze

  def self.build(id)
    id = 'village' unless MAPS[id]
    new(id).generate
  end

  def initialize(id)
    @id = id
    cfg = MAPS[id]
    @name = cfg[:name]
    @l = cfg[:L]
    @rng = Random.new(cfg[:seed])
    @obs = []
    @clear = []
    @ice = []
  end

  def rnd(a, b) a + @rng.rand * (b - a) end

  def box(k, x, z, hw, hd, h, rot = 0) { t: 'b', k: k, x: x.round(2), z: z.round(2), hw: hw.round(2), hd: hd.round(2), h: h.round(2), rot: rot } end
  def cyl(k, x, z, r, h) { t: 'c', k: k, x: x.round(2), z: z.round(2), r: r.round(2), h: h.round(2) } end
  def rad(o) o[:t] == 'c' ? o[:r] : Math.hypot(o[:hw], o[:hd]) end

  def clear_zone(x, z, r)
    @clear << [x, z, r]
    @clear << [-x, -z, r] unless x.zero? && z.zero?
  end

  def free?(o, gap)
    r = rad(o); x = o[:x]; z = o[:z]
    return false if x.abs > @l - 1.5 - r || z.abs > @l - 1.5 - r
    @clear.each { |cx, cz, cr| return false if Math.hypot(x - cx, z - cz) < r + cr }
    @obs.each { |q| return false if Math.hypot(x - q[:x], z - q[:z]) < r + rad(q) + gap }
    return false if Math.hypot(x, z) < r + gap * 0.5 + 0.5 # don't overlap own mirror
    true
  end

  def put(o, mirror = true)
    @obs << o
    return unless mirror
    m = o.dup; m[:x] = -o[:x]; m[:z] = -o[:z]
    @obs << m
  end

  # Place n mirrored pairs in the red half (z < 0). Block yields (x,z) -> obstacle
  def place(n, gap: 2.2, rmin: 0, rmax: 999, tries: 400)
    placed = 0
    tries.times do
      break if placed >= n
      x = rnd(-@l, @l); z = rnd(-@l, 0)
      d = Math.hypot(x, z)
      next if d < rmin || d > rmax
      o = yield(x, z)
      next unless o && free?(o, gap)
      put(o); placed += 1
    end
  end

  def house(x, z, k = 'house')
    hw = rnd(3.3, 4.3); hd = rnd(2.8, 3.5)
    rot = @rng.rand < 0.5 ? 1 : 0
    hw, hd = hd, hw if rot == 1
    box(k, x, z, hw, hd, k == 'cabin' ? 3.6 : 4.6, rot)
  end

  def fort(x, z)
    if @rng.rand < 0.5 then box('fort', x, z, rnd(2.0, 3.2), 0.5, 1.15, 0)
    else box('fort', x, z, 0.5, rnd(2.0, 3.2), 1.15, 1) end
  end

  def tree(x, z) cyl('tree', x, z, 0.85, rnd(6.5, 9.0)) end
  def rock(x, z) cyl('rock', x, z, rnd(0.9, 1.9), rnd(0.8, 1.6)) end

  def common_zones
    @fy = @l - 6
    clear_zone(0, -@fy, 9)          # base + flag
    clear_zone(-16, -24, 5.5)       # domination point A (C mirrored)
  end

  def generate
    common_zones
    send("gen_#{@id}")
    fy = @fy
    spawns_r = []
    [-9, -4.5, 0, 4.5, 9].each { |x| spawns_r << [x, -(@l - 2.5)]; spawns_r << [x, -(@l - 9.5)] }
    spawns_b = spawns_r.map { |x, z| [-x, -z] }
    ffa = []
    400.times do
      break if ffa.size >= 16
      x = rnd(-@l + 4, @l - 4); z = rnd(-@l + 4, @l - 4)
      probe = cyl('probe', x, z, 1.5, 1)
      next unless @obs.all? { |q| Math.hypot(x - q[:x], z - q[:z]) > 1.5 + rad(q) + 1 }
      next unless ffa.all? { |a, b| Math.hypot(x - a, z - b) > 14 }
      next if @ice.any? { |c| Math.hypot(x - c[:x], z - c[:z]) < c[:r] }
      ffa << [x.round(1), z.round(1)] if probe
    end
    {
      id: @id, name: @name, L: @l,
      obs: @obs, ice: @ice,
      flags: { r: [0, -fy], b: [0, fy] },
      points: [[-16, -24], [0, 0], [16, 24]],
      spawns: { r: spawns_r, b: spawns_b, f: ffa }
    }
  end

  # ---------------------------------------------------------------- themes
  def gen_village
    clear_zone(0, 0, 3.5)
    put(cyl('well', 0, 0, 1.4, 1.1), false)
    place(6, gap: 4.0) { |x, z| house(x, z) }
    place(7, gap: 2.4) { |x, z| fort(x, z) }
    place(18, gap: 2.2) { |x, z| tree(x, z) }
    place(4, gap: 2.0) { |x, z| cyl('lamp', x, z, 0.2, 4.0) }
    place(3, gap: 2.0) { |x, z| cyl('snowman', x, z, 0.75, 2.2) }
    place(4, gap: 2.0) { |x, z| box('crate', x, z, 0.7, 0.7, 1.3) }
    place(4, gap: 2.0) { |x, z| rock(x, z) }
  end

  def gen_lake
    @ice << { x: 0, z: 0, r: 21 }
    put(box('hut', 0, 0, 1.4, 1.4, 2.4), false)
    place(3, gap: 3, rmax: 17) { |x, z| box('hut', x, z, 1.4, 1.4, 2.4) }
    place(4, gap: 3, rmin: 5, rmax: 18) { |x, z| cyl('ice', x, z, rnd(0.8, 1.2), rnd(2.4, 4.0)) }
    place(4, gap: 3, rmin: 5, rmax: 18) { |x, z| fort(x, z) }
    place(9, gap: 2.0, rmin: 21.5, rmax: 30) { |x, z| rock(x, z) }
    place(3, gap: 4, rmin: 28) { |x, z| house(x, z, 'cabin') }
    place(16, gap: 2.2, rmin: 28) { |x, z| tree(x, z) }
    place(3, gap: 2.4, rmin: 26) { |x, z| fort(x, z) }
    place(2, gap: 2.0, rmin: 24) { |x, z| cyl('snowman', x, z, 0.75, 2.2) }
  end

  def gen_xmas
    clear_zone(0, 0, 4.5)
    put(cyl('xtree', 0, 0, 2.6, 11.0), false)
    place(6, gap: 1.6, rmin: 4, rmax: 9) { |x, z| box('present', x, z, rnd(0.45, 0.7), rnd(0.45, 0.7), rnd(0.8, 1.2)) }
    place(6, gap: 4.0, rmin: 12) { |x, z| house(x, z) }
    place(6, gap: 2.4) { |x, z| fort(x, z) }
    place(8, gap: 2.2, rmin: 14) { |x, z| tree(x, z) }
    place(6, gap: 2.0) { |x, z| cyl('lamp', x, z, 0.2, 4.0) }
    place(4, gap: 2.0) { |x, z| cyl('snowman', x, z, 0.75, 2.2) }
    place(5, gap: 1.8) { |x, z| cyl('cane', x, z, 0.25, 2.6) }
    place(3, gap: 2.0) { |x, z| box('present', x, z, 0.6, 0.6, 1.0) }
  end

  def gen_station
    clear_zone(0, 0, 3)
    put(cyl('tower', 0, 0, 0.9, 12), false)
    place(3, gap: 4.0, rmin: 10) { |x, z| cyl('dome', x, z, rnd(3.4, 4.4), 3.8) }
    place(5, gap: 2.8) do |x, z|
      @rng.rand < 0.5 ? box('container', x, z, 3.0, 1.25, 2.6, 0) : box('container', x, z, 1.25, 3.0, 2.6, 1)
    end
    place(8, gap: 2.0) { |x, z| box('crate', x, z, 0.7, 0.7, 1.3) }
    place(6, gap: 2.4) { |x, z| fort(x, z) }
    place(4, gap: 2.0) { |x, z| cyl('ice', x, z, rnd(0.8, 1.2), rnd(2.4, 3.6)) }
    place(4, gap: 2.0) { |x, z| rock(x, z) }
    place(3, gap: 2.0) { |x, z| cyl('lamp', x, z, 0.2, 4.0) }
    @ice << { x: -30, z: 8, r: 6 }
    @ice << { x: 30, z: -8, r: 6 }
  end

  def gen_forest
    clear_zone(0, 0, 3.5)
    put(rock(0, 0), false)
    place(34, gap: 2.3) { |x, z| tree(x, z) }
    place(8, gap: 2.0) { |x, z| rock(x, z) }
    place(6, gap: 2.4) do |x, z|
      @rng.rand < 0.5 ? box('log', x, z, 2.3, 0.45, 0.9, 0) : box('log', x, z, 0.45, 2.3, 0.9, 1)
    end
    place(1, gap: 4.0, rmin: 15) { |x, z| house(x, z, 'cabin') }
    place(2, gap: 2.0) { |x, z| cyl('snowman', x, z, 0.75, 2.2) }
    @ice << { x: 14, z: -6, r: 5 }
    @ice << { x: -14, z: 6, r: 5 }
  end
end
