#!/usr/bin/env ruby
# SNOWDOWN server: static file host + WebSocket + authoritative 30 Hz game loop.
# Pure Ruby standard library (works with the Ruby 2.6 that ships with macOS).
#   ruby server/server.rb            -> http://localhost:8080
#   PORT=9000 ruby server/server.rb
require 'socket'
require 'digest/sha1'
require 'base64'
require "json"
$stdout.sync = true # unbuffered logs (Railway / Docker)
require_relative 'game'

PORT = (ENV['PORT'] || 8080).to_i
ROOT = File.expand_path('../client', __dir__)
TICK_RATE = 30
DT = 1.0 / TICK_RATE
WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'.freeze
MIME = { '.html' => 'text/html; charset=utf-8', '.js' => 'text/javascript; charset=utf-8',
         '.css' => 'text/css; charset=utf-8', '.json' => 'application/json', '.svg' => 'image/svg+xml',
         '.png' => 'image/png', '.ico' => 'image/x-icon', '.webmanifest' => 'application/manifest+json' }.freeze

$rooms = {}   # code => Room
$tokens = {}  # token => [room, player]

class Conn
  attr_reader :io
  attr_accessor :player, :room, :name, :look, :perk, :closed

  def initialize(io)
    @io = io
    @in = String.new(encoding: Encoding::BINARY)
    @out = String.new(encoding: Encoding::BINARY)
    @ws = false
    @closed = false
    @close_after_flush = false
    @frag = nil
    @msg_budget = 120.0
    @name = 'Player'; @look = {}; @perk = 'pitcher'
  end

  def want_write?
    !@out.empty?
  end

  def on_readable
    data = @io.read_nonblock(65_536, exception: false)
    return if data == :wait_readable
    return close if data.nil?
    @in << data
    @ws ? parse_frames : parse_http
  rescue IOError, SystemCallError
    close
  end

  def flush
    return if @out.empty?
    n = @io.write_nonblock(@out, exception: false)
    return if n == :wait_writable
    @out = @out.byteslice(n..-1)
    close if @out.empty? && @close_after_flush
  rescue IOError, SystemCallError
    close
  end

  def close
    return if @closed
    @closed = true
    @io.close rescue nil
    on_disconnect if @ws
  end

  # ------------------------------------------------------------ HTTP
  def parse_http
    idx = @in.index("\r\n\r\n")
    if idx.nil?
      close if @in.bytesize > 16_384
      return
    end
    head = @in.byteslice(0, idx).force_encoding('UTF-8')
    @in = @in.byteslice(idx + 4..-1)
    lines = head.split("\r\n")
    method, path, = lines.shift.to_s.split(' ')
    headers = {}
    lines.each { |l| k, v = l.split(':', 2); headers[k.strip.downcase] = v.to_s.strip if k }
    if headers['upgrade'].to_s.downcase == 'websocket' && headers['sec-websocket-key']
      accept = Base64.strict_encode64(Digest::SHA1.digest(headers['sec-websocket-key'] + WS_GUID))
      @out << "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: #{accept}\r\n\r\n"
      @ws = true
      parse_frames unless @in.empty?
      return
    end
    serve_file(method, path.to_s)
  end

  def serve_file(method, path)
    path = path.split('?').first.to_s
    if path == "/health"
      body = JSON.generate(ok: true, rooms: $rooms.size, players: $rooms.values.sum { |r| r.humans.size })
      @out << "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: #{body.bytesize}\r\nConnection: close\r\n\r\n#{body}"
      @close_after_flush = true
      return
    end
    if (mm = path.match(%r{\A/map/(\w+)\.json\z}))
      body = JSON.generate(MapGen.build(mm[1]))
      @out << "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: #{body.bytesize}\r\nConnection: close\r\n\r\n#{body}"
      @close_after_flush = true
      return
    end
    path = '/index.html' if path == '/' || path.empty?
    path = path.gsub('%20', ' ')
    full = File.expand_path(File.join(ROOT, path))
    if !full.start_with?(ROOT + File::SEPARATOR) || !File.file?(full)
      body = 'Not found'
      @out << "HTTP/1.1 404 Not Found\r\nContent-Type: text/plain\r\nContent-Length: #{body.bytesize}\r\nConnection: close\r\n\r\n#{body}"
    else
      body = File.binread(full)
      type = MIME[File.extname(full)] || 'application/octet-stream'
      @out << "HTTP/1.1 200 OK\r\nContent-Type: #{type}\r\nContent-Length: #{body.bytesize}\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n"
      @out << body if method != 'HEAD'
    end
    @close_after_flush = true
  end

  # ------------------------------------------------------------ WebSocket
  def parse_frames
    loop do
      return if @in.bytesize < 2
      b1 = @in.getbyte(0); b2 = @in.getbyte(1)
      fin = (b1 & 0x80) != 0
      op = b1 & 0x0f
      len = b2 & 0x7f
      off = 2
      if len == 126
        return if @in.bytesize < 4
        len = @in.byteslice(2, 2).unpack1('n'); off = 4
      elsif len == 127
        return if @in.bytesize < 10
        hi, lo = @in.byteslice(2, 8).unpack('NN'); len = (hi << 32) | lo; off = 10
      end
      return close if len > 1_000_000
      masked = (b2 & 0x80) != 0
      need = off + (masked ? 4 : 0) + len
      return if @in.bytesize < need
      payload = @in.byteslice(off + (masked ? 4 : 0), len)
      if masked
        mask = @in.byteslice(off, 4).bytes
        bytes = payload.bytes
        bytes.each_index { |i| bytes[i] ^= mask[i & 3] }
        payload = bytes.pack('C*')
      end
      @in = @in.byteslice(need..-1)
      case op
      when 0
        (@frag ||= String.new(encoding: Encoding::BINARY)) << payload
        if fin
          msg = @frag; @frag = nil; on_message(msg)
        end
      when 1
        if fin then on_message(payload) else @frag = payload.dup end
      when 8
        send_frame('', 8)
        @close_after_flush = true
        flush
        return
      when 9
        send_frame(payload, 10)
      end
    end
  end

  def send_frame(str, op = 1)
    return if @closed
    s = str.b
    len = s.bytesize
    hdr = if len < 126 then [0x80 | op, len].pack('CC')
          elsif len < 65_536 then [0x80 | op, 126, len].pack('CCn')
          else [0x80 | op, 127, len >> 32, len & 0xffffffff].pack('CCNN') end
    @out << hdr << s
  end

  def send_text(str)
    # slow consumer protection: drop snapshots rather than buffering unboundedly
    return if @out.bytesize > 512_000 && str.start_with?('{"t":"s"')
    send_frame(str, 1)
  end

  def send_json(h)
    send_text(JSON.generate(h))
  end

  # ------------------------------------------------------------ protocol
  def on_message(raw)
    @msg_budget = [@msg_budget + 0, 0].max
    msg = JSON.parse(raw.force_encoding('UTF-8')) rescue nil
    return unless msg.is_a?(Hash)
    case msg['t']
    when 'in'
      @room&.queue_input(@player, msg) if @player
    when 'ping'
      @player.ping = msg['rtt'].to_i if @player && msg['rtt']
      send_json(t: 'pong', c: msg['c'], s: now_s.round(4))
    when 'hello'
      @name = sanitize_name(msg['name'])
      @look = msg['look'].is_a?(Hash) ? msg['look'].first(16).to_h.transform_values { |v| v.is_a?(String) ? v[0, 24] : v == true } : {}
      @perk = %w[pitcher packer runner].include?(msg['perk']) ? msg['perk'] : 'pitcher'
      if msg['token'] && (entry = $tokens[msg['token']]) && $rooms[entry[0].code].equal?(entry[0])
        room, pl = entry
        pl.conn&.close_silently(self)
        attach(room, pl)
        room.instance_variable_get(:@events) << { t: 'msg', s: "#{pl.name} reconnected" }
        room.instance_variable_set(:@roster_dirty, true)
        send_json(t: 'welcome', resumed: true)
      else
        send_json(t: 'welcome', resumed: false, stats: lobby_stats)
      end
    when 'quick'
      leave_room
      mode = MODES.include?(msg['mode']) ? msg['mode'] : 'tdm'
      bots = msg.key?('bots') ? !!msg['bots'] : true
      room = $rooms.values.select { |r| r.mode == mode && r.joinable? && r.state == 'playing' && r.settings[:bots] == bots }
                   .max_by { |r| r.humans.size }
      room ||= create_room({ 'mode' => mode, 'bots' => bots, 'difficulty' => msg['difficulty'] || 'normal' }, false)
      join(room)
    when 'create'
      leave_room
      opts = msg['opts'].is_a?(Hash) ? msg['opts'] : {}
      join(create_room(opts, true))
    when 'join'
      code = msg['code'].to_s.upcase.strip
      room = $rooms[code]
      if room.nil? then send_json(t: 'error', msg: "Room #{code} not found")
      elsif room.humans.size >= MAX_HUMANS then send_json(t: 'error', msg: 'Room is full')
      else leave_room; join(room) end
    when 'team'
      @room&.set_team(@player, msg['team'].to_s)
    when 'emote'
      @room&.handle_emote(@player, msg['e'])
    when 'leave'
      leave_room
    when 'stats'
      send_json(t: 'stats', stats: lobby_stats)
    end
  end

  def close_silently(newer)
    return if newer.equal?(self)
    @room = nil; @player = nil
    close
  end

  def lobby_stats
    { rooms: $rooms.size, players: $rooms.values.sum { |r| r.humans.size } }
  end

  def sanitize_name(n)
    s = n.to_s.gsub(/[^\p{L}\p{N} _\-\.]/, '').strip[0, 16]
    s.empty? ? "Snowball#{rand(1000)}" : s
  end

  def create_room(opts, priv)
    alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'.chars
    code = nil
    loop { code = Array.new(5) { alphabet.sample }.join; break unless $rooms[code] }
    $rooms[code] = Room.new(code, opts, priv)
  end

  def join(room)
    pl = Player.new(Room.new_id, @name, nil)
    pl.look = @look
    pl.perk = @perk
    pl.apply_perk
    room.add_human(pl)
    $tokens[pl.token] = [room, pl]
    attach(room, pl)
  end

  def attach(room, pl)
    @room = room; @player = pl
    pl.conn = self
    pl.dc_at = nil
    pl.inputs.clear
    room.send_joined(pl)
  end

  def leave_room
    return unless @room && @player
    $tokens.delete(@player.token)
    @player.conn = nil
    @room.remove(@player)
    @room = nil; @player = nil
  end

  def on_disconnect
    return unless @room && @player
    if @player.conn.equal?(self)
      @player.conn = nil
      @player.dc_at = now_s
      @room.instance_variable_set(:@roster_dirty, true)
    end
  end
end

# ------------------------------------------------------------------ main loop
server = TCPServer.new('0.0.0.0', PORT)
conns = {}
ips = Socket.ip_address_list.select { |a| a.ipv4? && !a.ipv4_loopback? }.map(&:ip_address)
puts "❄  SNOWDOWN server running"
puts "   Local:   http://localhost:#{PORT}"
ips.each { |ip| puts "   Network: http://#{ip}:#{PORT}   (phones on the same Wi-Fi)" }
$stdout.flush

next_tick = now_s
%w[INT TERM].each { |sig| trap(sig) { puts "\nshutting down (#{sig})"; exit } }
loop do
  timeout = [next_tick - now_s, 0].max
  reads = [server] + conns.keys
  writes = conns.values.select(&:want_write?).map(&:io)
  r, w, = IO.select(reads, writes, nil, timeout)
  (r || []).each do |io|
    if io == server
      sock = server.accept_nonblock(exception: false)
      next if sock == :wait_readable
      sock.setsockopt(Socket::IPPROTO_TCP, Socket::TCP_NODELAY, 1) rescue nil
      conns[sock] = Conn.new(sock)
    else
      begin
        conns[io]&.on_readable
      rescue StandardError => e
        warn "conn error: #{e.class}: #{e.message}\n  #{e.backtrace.first(3).join("\n  ")}"
        conns[io]&.close
      end
    end
  end
  (w || []).each { |io| conns[io]&.flush }
  conns.delete_if { |_, c| c.closed }

  steps = 0
  while now_s >= next_tick && steps < 5
    $rooms.each_value do |room|
      begin
        room.tick(DT)
      rescue StandardError => e
        warn "room #{room.code} tick error: #{e.class}: #{e.message}\n  #{e.backtrace.first(4).join("\n  ")}"
      end
    end
    $rooms.delete_if { |_, room| room.players.none? { |p| !p.bot } }
    next_tick += DT
    steps += 1
  end
  next_tick = now_s if now_s - next_tick > 0.5 # don't spiral after a stall
  conns.each_value(&:flush)
  conns.delete_if { |_, c| c.closed }
end
