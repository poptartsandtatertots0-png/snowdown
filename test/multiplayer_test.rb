require 'socket'; require 'json'; require 'base64'; require 'securerandom'

class WS
  attr_reader :msgs
  def initialize(name)
    @s = TCPSocket.new('localhost', 8080)
    @s.write "GET /ws HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: #{Base64.strict_encode64(SecureRandom.bytes(16))}\r\nSec-WebSocket-Version: 13\r\n\r\n"
    buf = +''; buf << @s.readpartial(1024) until buf.include?("\r\n\r\n")
    @buf = buf.split("\r\n\r\n", 2)[1].b
    @msgs = []
    send(t: 'hello', name: name, look: { hat: 'santa' }, perk: 'pitcher')
  end
  def send(h)
    p = JSON.generate(h).b; mask = SecureRandom.bytes(4).bytes
    hdr = p.bytesize < 126 ? [0x81, 0x80 | p.bytesize].pack('CC') : [0x81, 0x80 | 126, p.bytesize].pack('CCn')
    @s.write hdr + mask.pack('C*') + p.bytes.each_with_index.map { |b, i| b ^ mask[i % 4] }.pack('C*')
  end
  def pump(t = 0.05)
    while IO.select([@s], nil, nil, t)
      @buf << @s.readpartial(65536)
      loop do
        break if @buf.bytesize < 2
        len = @buf.getbyte(1) & 0x7f; off = 2
        if len == 126 then break if @buf.bytesize < 4; len = @buf.byteslice(2, 2).unpack1('n'); off = 4
        elsif len == 127 then break if @buf.bytesize < 10; len = @buf.byteslice(2, 8).unpack1('Q>'); off = 10 end
        break if @buf.bytesize < off + len
        @msgs << JSON.parse(@buf.byteslice(off, len).force_encoding('UTF-8')) rescue nil
        @buf = @buf.byteslice(off + len..-1)
      end
      t = 0
    end
  end
  def wait_for(type, secs = 3)
    t0 = Time.now
    while Time.now - t0 < secs
      pump(0.05)
      m = @msgs.find { |x| x['t'] == type }
      return @msgs.delete(m) if m
    end
    nil
  end
end

a = WS.new('Alice'); b = WS.new('Bob')
a.send(t: 'create', opts: { mode: 'tdm', map: 'village', bots: false })
ja = a.wait_for('joined') or abort 'FAIL: A did not join'
code = ja['room']['code']
puts "A created private room #{code} (bots off), team #{ja['roster'].first['tm']}"
b.send(t: 'join', code: code)
jb = b.wait_for('joined') or abort 'FAIL: B did not join'
puts "B joined #{jb['room']['code']} — roster: #{jb['roster'].map { |p| "#{p['n']}(#{p['tm']})" }.join(', ')}"
b.send(t: 'join', code: 'ZZZZZ'); err = b.wait_for('error'); puts "bad code -> #{err && err['msg']}"

# B walks forward for 1s; A must see B move in snapshots
seq = 0
start = nil
30.times do
  seq += 1
  b.send(t: 'in', s: seq, mx: 0, mz: 1, yaw: 0.0, sp: false, j: false, sl: false, sc: false, ch: 0)
  b.pump(0.033); a.pump(0)
  snap = a.msgs.reverse.find { |m| m['t'] == 's' }
  if snap
    pb = snap['p'].find { |p| p[0] == jb['you'] }
    start ||= pb
  end
end
a.pump(0.2)
last = a.msgs.reverse.find { |m| m['t'] == 's' }['p'].find { |p| p[0] == jb['you'] }
moved = Math.hypot(last[1] - start[1], last[3] - start[3])
puts format('A sees B move %.2fm in ~1s (walk speed 6 m/s, expected ~5–6)', moved)

# B throws; A should receive the throw event
a.msgs.clear
b.send(t: 'in', s: seq + 1, mx: 0, mz: 0, yaw: 0.0, ch: 0, th: { p: 0.2, c: 0.5, cid: 1, y: 0.0 })
a.pump(0.4)
th = a.msgs.select { |m| m['t'] == 's' }.flat_map { |m| m['ev'] }.find { |e| e['t'] == 'th' }
puts th ? "A received B's snowball: id=#{th['id']} speed=#{Math.sqrt(th['vx']**2 + th['vy']**2 + th['vz']**2).round(1)} m/s" : 'FAIL: no throw event'
b.pump(0.2)
me = b.msgs.reverse.find { |m| m['t'] == 's' }['me']
puts "B's authoritative ammo after throw: #{me['am']} (started 3)"
puts(th && moved > 3 && me['am'] == 2 ? 'MULTIPLAYER TEST PASSED' : 'MULTIPLAYER TEST FAILED')
