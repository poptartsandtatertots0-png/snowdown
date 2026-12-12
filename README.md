# ❄️ SNOWDOWN

**Real-time 3D multiplayer snowball fighting in the browser, on desktop and mobile.**

Two teams, five snowy maps and four game modes. The server owns the game state, and optional AI bots fill empty slots. There's nothing to install: the server runs on the Ruby that ships with macOS, and the client is plain ES modules plus Three.js.

## Quick start

```bash
ruby server/server.rb
```

Then open **http://localhost:8080**. The server also prints a `Network:` URL. Open that on a phone on the same Wi-Fi to play together.

Set a different port with `PORT=9000 ruby server/server.rb`.

> Requirements: Ruby ≥ 2.6 (stdlib only) and a modern browser with WebGL. The client loads Three.js and Google Fonts from CDNs.

## Features

### Gameplay
- Third-person movement with **client-side prediction plus server reconciliation**, so your own movement feels instant.
- **Charge-to-throw** ballistic snowballs. The aim solver hits exactly what's under the crosshair, and a dotted arc previews the flight path.
- **Ammo system:** hold `E` to scoop snow (max 5, or 6 with the Packer perk). Freezing someone gives you a bonus snowball.
- Sprint with stamina, jump, **slide** while running, and slippery **ice patches**.
- 100 HP. Hits deal 30–52 damage depending on charge, with a **+40% headshot** bonus. A frozen player turns into an ice block and respawns after 3.5 s with brief spawn protection. Health regenerates out of combat.
- Hit markers, frost damage vignette, directional damage indicators, kill feed, banners and screen shake.

### Game modes
| Mode | Goal |
|---|---|
| **Team Deathmatch** | Freeze enemies; first team to the limit wins |
| **Capture the Flag** | Steal the enemy flag and return it while yours is home. Dropped flags auto-return |
| **Snowball Domination** | Hold capture points A / B / C to tick score |
| **Free For All** | Everyone vs everyone |

Match duration (2–20 min) and score limit are configurable for private rooms.

### Multiplayer
- Authoritative 30 Hz server simulation, with snapshots at 15 Hz and **interpolation** for remote players.
- **Quick Match** matchmaking per mode, **private rooms** with 5-letter codes, invite links (`/?room=CODE`), and in-game team switching.
- **Reconnection:** refresh or lose connection and you rejoin the same match (45 s grace).
- Live scoreboard with ping, plus slow-client protection.

### Bots
Bots can be turned on or off per room, with a team-size fill and three difficulties: Easy, Normal and Hard. They:
- Navigate around obstacles and recover when stuck
- Lead their throws and dodge incoming snowballs
- Focus fire on the same target
- Play attacker or defender roles to carry, defend and return flags, and capture or hold points

Real players replace bots automatically.

### Maps
**Mountain Village** · **Frozen Lake** · **Christmas Village** · **Arctic Station** · **Pine Forest**

Each map has its own sky, lighting and fog. They include instanced pine forests, houses with chimney smoke and glowing windows, snow forts, snowmen, ice crystals, twinkling lights, and a giant Christmas tree. Footprints stay in the snow, and the weather changes during the match. Maps are point-symmetric, so both teams get a fair layout.

### UI
- Frosted-glass ice UI covering the main menu, play/mode select, private room setup, join by code, matchmaking, **3D character customization**, loadout (perks and emotes), settings, how-to-play, team select, pause, and victory/defeat screens with XP.
- The main menu background is a live 3D flyover of a map.
- **Progression:** XP and levels unlock hats (Santa, Top Hat, Antlers, Ice Crown…), jackets, goggles and emotes.
- **Minimap:** rotating, showing teammates, enemies (only when close or revealed by throwing), flags and capture points.

### Mobile
- Floating joystick (push far to auto-sprint), drag anywhere on the right to look, and a Throw button that also aims while held.
- Jump, Slide, Scoop, Sprint, Emote, Scoreboard and Menu buttons.
- Safe-area aware and landscape-first, with a rotate hint in portrait. Quality auto-drops to Low on touch devices.

### Audio
Everything is synthesized with Web Audio, with no audio files: throws, impacts, freezes, footsteps (positional), wind ambience that follows the weather, a gentle procedural music loop, UI clicks and victory/defeat jingles.

## Controls

| Action | Keyboard / mouse | Touch |
|---|---|---|
| Move | `WASD` | Left joystick |
| Aim | Mouse (click to lock) | Drag right side |
| Throw | Hold & release LMB | Hold & release ❄ |
| Scoop snow | Hold `E` | Scoop |
| Sprint / Jump / Slide | `Shift` / `Space` / `C` | Buttons |
| Scoreboard / Team / Emotes | `Tab` / `M` / `B`, `1–6` | ☷ / menu / 😀 |
| Menu | `Esc` | ☰ |

## Project layout

```
server/
  server.rb   HTTP static server + WebSocket (RFC 6455) + 30 Hz loop
  game.rb     Rooms, players, snowballs, modes, matchmaking, bot AI
  sim.rb      Movement physics (mirrored in client/js/sim.js)
  maps.rb     Deterministic symmetric map generator (5 themes)
client/
  index.html  All screens + HUD markup
  css/style.css
  js/main.js       Menus / screens / net glue
  js/game.js       Prediction, interpolation, camera, events
  js/world.js      Environment, props, weather, particles, footprints
  js/character.js  Procedural characters + animation + cosmetics
  js/hud.js        HUD + minimap + scoreboard
  js/input.js      Keyboard/mouse + touch controls
  js/audio.js      Synthesized audio
  js/net.js        WebSocket client, reconnection, clock sync
  js/profile.js    Cosmetics, perks, XP, settings (localStorage)
```

`server/sim.rb` and `client/js/sim.js` must stay in sync. They are the same movement step, run on the server for authority and on the client for prediction.

## Testing

A headless bot-vs-bot match runs every mode with a fake clock (no browser needed):

```bash
ruby test/sim_test.rb
```

And a two-client real-network multiplayer test (server must be running):

```bash
ruby test/multiplayer_test.rb
```

## Deploy as a website on Railway

The whole site is one service: the Ruby server serves the web pages **and** runs the real-time game, all on one URL.

1. On [railway.com](https://railway.com), choose **New Project → Deploy from GitHub repo** and pick this repo.
2. Railway builds from the included `Dockerfile`. `railway.json` sets the start command and a `/health` health check.
3. Open the service's **Settings → Networking → Generate Domain**. That gives you a public `https://…up.railway.app` address, which is your website.
4. Share that link. Players can open it on any desktop or phone. WebSockets use `wss://` automatically over HTTPS.

Notes:
- Leave **replicas at 1**. Game rooms live in server memory, so players must all reach the same instance.
- Railway sets `PORT` automatically, and the server reads it.
- To use your own domain, add it under **Networking → Custom Domain** and point a CNAME at Railway.
- Redeploying restarts the server and ends matches in progress. Players can simply rejoin.

## Deploying elsewhere

Any host that can run `ruby server/server.rb` (or the Dockerfile) and expose the port works. WebSockets connect on the same origin at `/ws`. To point the client at a different server, use `?server=wss://host/ws`.
