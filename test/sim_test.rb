# Headless bot-vs-bot matches in every mode using a fake clock (no network, no browser).
require_relative '../server/game'
$fake = 0.0
def now_s; $fake; end
ok = true
%w[tdm ctf dom ffa].each do |mode|
  r = Room.new('T', { 'mode' => mode, 'map' => MAP_IDS.sample, 'difficulty' => 'hard' }, true)
  r.add_human(Player.new(1, 'tester', nil))
  r.start_match
  9000.times { $fake += 1.0 / 30; r.tick(1.0 / 30) } # 5 simulated minutes
  th = r.players.sum(&:throws); hits = r.players.sum(&:hits); kills = r.players.sum(&:kills)
  puts "#{mode.ljust(4)} #{r.settings[:map].ljust(8)} score=#{r.instance_variable_get(:@score)} throws=#{th} hits=#{hits} kills=#{kills} caps=#{r.players.sum(&:caps)}"
  ok &&= th > 50 && hits > 0
end
puts ok ? 'SIM TEST PASSED' : 'SIM TEST FAILED'
exit(ok ? 0 : 1)
