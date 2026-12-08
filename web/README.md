# Pokémon GO Clone — Web Port

A **full working web port** of the [Pokémon GO Clone (Offline)](../README.md) Android app, running as a
real client/server game. It is not a mock-up: every feature of the Android app is implemented and
playable in the browser, and trainers/captures are persisted in a SQLite database on the server.

```
Open  →  trainer is created automatically  →  map with live spawns  →  AR capture  →  Pokédex / profile
```

**No sign-in required.** The first page load creates a guest trainer on the server and drops you
straight into the world. Optional named accounts still exist for people who want a fixed username:

```text
Profile → "Use an existing trainer account"   (sign in)
Profile → "Start a brand new trainer"          (fresh guest)
Login screen → "Play now — no sign-in needed"
```

Abandoned guest trainers (no session, no captures, older than 12 h) are pruned automatically.

## What was ported

| Android app (Java) | Web port |
| --- | --- |
| `CadastrarActivity`, `LoginActivity`, `Usuario`, `ControladoraFachadaSingleton.loginUser/cadastrarUser` | `POST /api/register`, `POST /api/login`, scrypt-hashed passwords, HTTP-only session cookie **plus bearer-token fallback** (works when the page is embedded in an iframe and cookies are blocked) |
| `SplashActivity` + `abertura2.ogg` | Animated splash screen with the original loading GIF and intro sound |
| `MapActivity` — 300 m spawn radius, 6 common / 3 uncommon / 1 rare (+ legendary rule), redraw every minute, 150 m battle radius, trainer avatar, D-pad | Leaflet map with satellite/street layers, server-side spawn engine (`lib/game.js`), live distance labels, walking controls, GPS support |
| `CapturaActivity` — camera background, gyroscope movement, drag the Pokémon, throw the Poké Ball, explosion, 3 shakes, success sound | `js/capture.js`: `getUserMedia` camera preview, `deviceorientation` parallax (plus drag), physical ball throw with collision detection, explosion/shake/success sequence |
| `BancoDadosSingleton` (SQLite, 151 Pokémon, 18 types, 218 type relations) | Same schema on the server, seeded from `data/seed.json` extracted from the Android SQL scripts |
| `PokedexActivity` / `AdapterPokedex` — 151 entries, `???` for uncaught | Pokédex grid with search, rarity filters, silhouettes for uncaught Pokémon, per-species counts |
| `DetalhesPokedexActivity` — photo, number, types with official colors, capture count, “locais” | Pokémon detail page with type chips in official colors and link to capture locations |
| `MapCapturasActivity` — markers for captured Pokémon | Capture map with every capture pin, per-species view from the detail page |
| `PerfilActivity` — avatar by gender, registration date, capture count, logout confirmation | Profile with avatar, stats, rarity breakdown, Pokédex progress, sign-out |
| `res/raw` music and sound effects | Original `ogg`/`wav` files, per-screen music (map theme, battle theme, menu theme) and SFX with a mute toggle |
| `res/drawable` sprites/photos | All 151 photos (optimized to WebP) and icons served from `public/assets` |

Additional web-only quality-of-life: nearby-Pokémon list, keyboard walking, tile-layer switch,
responsive layout, installable PWA manifest, and a small JSON API.

## Requirements

* **Node.js 22.5+** — the server uses the built-in `node:sqlite` module, so there are **zero npm
  dependencies**. Nothing to `npm install`.
* A modern browser. Geolocation and camera require **HTTPS** (or `localhost`); without them the game
  falls back to walking mode and a painted AR scene.

## Run locally

```bash
cd web
npm start                 # http://localhost:3000
# or:
PORT=8080 HOST=0.0.0.0 node --no-warnings server.js
```

The database is created automatically at `web/data/pokemon.db` (override with `DATA_DIR` or `DB_FILE`).

Open the URL, create a trainer, allow location, and start catching.

## Deploy to a server

### Docker (recommended)

```bash
cd web
docker build -t pokemon-go-clone .
docker run -d --name pokemon-go \
  -p 3000:3000 \
  -v pokemon_data:/data \
  --restart unless-stopped \
  pokemon-go-clone
```

`docker compose up -d` works too — see `docker-compose.yml`. The SQLite database lives in the
`/data` volume, so containers can be recreated without losing trainers or captures.

### Plain VPS (systemd example)

```ini
[Unit]
Description=Pokemon GO Clone web port
After=network.target

[Service]
WorkingDirectory=/opt/pokemon-go-clone/web
ExecStart=/usr/bin/node --no-warnings server.js
Environment=PORT=3000 HOST=127.0.0.1 DATA_DIR=/var/lib/pokemon-go
Restart=always
User=pokemon

[Install]
WantedBy=multi-user.target
```

Put nginx/Caddy in front and terminate TLS — geolocation and camera only work on HTTPS origins:

```nginx
server {
  server_name poke.example.com;
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  }
  listen 443 ssl;
  # ssl_certificate ... (use certbot)
}
```

Environment variables:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `HOST` | `0.0.0.0` | Bind address |
| `DATA_DIR` | `web/data` | Directory for the SQLite database |
| `DB_FILE` | `$DATA_DIR/pokemon.db` | Explicit database path |
| `LOG_REQUESTS` | unset | Set to `1` to log API requests |

Health check: `GET /api/health` → `{"status":"ok", ...}`.

## API

All JSON. Authentication accepts an `Authorization: Bearer <token>` header (returned as `token` by
`guest`/`register`/`login`, stored by the client) or the `pgo_session` cookie — `health`, `config`,
`guest`, `register` and `login` need no session. The token is what keeps the game authenticated when the page
runs inside an iframe where third-party cookies are blocked.

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Status, version, trainer/capture counters |
| `GET` | `/api/config` | Radii, refresh interval, category map |
| `POST` | `/api/register` | `{nome, login, senha, sexo}` → creates trainer, returns session `token` |
| `POST` | `/api/guest` | Starts a guest trainer → `{user, stats, token}` (no body) |
| `POST` | `/api/login` | `{login, senha}` → `{user, stats, token}` + session cookie |
| `POST` | `/api/logout` | Destroys the session |
| `GET` | `/api/me` | Current trainer and stats |
| `GET` | `/api/pokedex` | All 151 Pokémon with per-trainer capture counts |
| `GET` | `/api/pokemon/:id` | Pokémon details + capture history |
| `GET` | `/api/captures[?pokemonId=]` | Capture locations for the map |
| `GET` | `/api/spawns?lat=&lng=` | Draws/returns the current spawn round (60 s TTL) |
| `POST` | `/api/catch` | `{spawnId, lat, lng}` → validates distance and stores the capture |
| `GET` | `/api/stats` | Trainer statistics |

Server-side validation: spawns belong to the trainer’s current round, must not already be caught,
must be within 150 m, and coordinates must be plausible. Auth endpoints are rate limited.

## Layout

```
web/
├── server.js              HTTP server: static files + JSON API (no dependencies)
├── lib/
│   ├── db.js              SQLite schema + seed (same tables as the Android app)
│   ├── auth.js            scrypt password hashing, sessions, cookies
│   └── game.js            pokédex queries, spawn engine, capture rules
├── data/seed.json         151 Pokémon, 18 types, 218 type relations (extracted from the APK source)
├── public/
│   ├── index.html         app shell
│   ├── css/style.css      design system and screens
│   ├── js/{api,audio,ui,map,capture,app}.js
│   ├── assets/img         sprites (WebP photos, PNG icons), trainer avatars, sounds
│   └── vendor/leaflet     Leaflet 1.9.4 (vendored, no CDN required)
├── Dockerfile
└── docker-compose.yml
```

Client routing is hash based (`#/map`, `#/capture/<spawnId>`, `#/pokedex/25`, …), so any static host
in front of the API works.

## Notes and differences

* Spawns, catches and accounts are handled by the server, so progress survives reloads, devices and
  browser restarts — unlike the original, which kept everything in on-device SQLite.
* Sessions use a bearer token first and a cookie second, and the game never requires signing in: a
  guest trainer is created on first load and silently recreated if a session is rejected, so no
  screen can get stuck asking for credentials.
* The original redraws spawns every **1 minute** (`intervaloEntreSorteiosEmMinutos = 1` in
  `MapActivity`); the README of the Android project mentions 3 minutes. The port follows the code.
* AR capture uses the browser camera plus device-motion parallax instead of the native
  camera/gyroscope APIs; drag-to-move and the ball-throw physics mirror `CapturaActivity`.
* No Google Maps API key is needed: Leaflet renders Esri satellite imagery + OSM street tiles.
  If tiles cannot be reached, the map stays functional (markers, distances, catching).
* Test/dev data: delete `web/data/pokemon.db` to reset every trainer and capture (Pokémon data is
  re-seeded automatically).

## Credits

Original Android game by Lucas Vegi (UFV) — see the repository README. Pokémon is a brand owned by
Nintendo / Creatures / Game Freak; Pokémon GO was developed by Niantic. This project is didactic and
not distributed commercially.
