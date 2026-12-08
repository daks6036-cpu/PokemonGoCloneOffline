'use strict';
/**
 * Pokémon GO Clone (Offline) — web port.
 * Zero-dependency HTTP server: static client + JSON API backed by SQLite.
 *
 *   PORT=3000 HOST=0.0.0.0 npm start
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const auth = require('./lib/auth');
const game = require('./lib/game');
const { db, DB_FILE } = require('./lib/db');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const VERSION = require('./package.json').version;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.webmanifest': 'application/manifest+json',
  '.map': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.svg', '.webmanifest', '.map']);

function json(res, status, payload, headers = {}) {
  const body = Buffer.from(JSON.stringify(payload));
  const acceptsGzip = /gzip/.test(res.req.headers['accept-encoding'] || '');
  const out = acceptsGzip && body.length > 1024 ? zlib.gzipSync(body) : body;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': out.length,
    'Cache-Control': 'no-store',
    ...(out !== body ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}),
    ...headers,
  });
  res.end(out);
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new game.ApiError(413, 'CORPO_GRANDE', 'Request body too large.'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new game.ApiError(400, 'JSON_INVALIDO', 'Malformed JSON body.'));
      }
    });
    req.on('error', reject);
  });
}

/* ------------------------------------------------------------------ */
/* static files                                                       */
/* ------------------------------------------------------------------ */

function sendFile(req, res, filePath, stat) {
  const ext = path.extname(filePath).toLowerCase();
  const etag = `W/"${stat.size.toString(16)}-${stat.mtimeMs.toString(16)}"`;

  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ETag: etag });
    res.end();
    return;
  }

  const immutable = filePath.startsWith(path.join(PUBLIC_DIR, 'assets')) ||
    filePath.startsWith(path.join(PUBLIC_DIR, 'vendor'));
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    ETag: etag,
    'Cache-Control': immutable ? 'public, max-age=604800' : 'public, max-age=0, must-revalidate',
    'X-Content-Type-Options': 'nosniff',
  };

  const wantsGzip = COMPRESSIBLE.has(ext) && /gzip/.test(req.headers['accept-encoding'] || '');
  if (wantsGzip && stat.size > 1024) {
    const body = zlib.gzipSync(fs.readFileSync(filePath));
    res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', 'Content-Length': body.length, Vary: 'Accept-Encoding' });
    res.end(req.method === 'HEAD' ? undefined : body);
    return;
  }

  res.writeHead(200, { ...headers, 'Content-Length': stat.size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(filePath).pipe(res);
}

function serveStatic(req, res, urlPath) {
  let rel;
  try {
    rel = decodeURIComponent(urlPath.split('?')[0]);
  } catch {
    return json(res, 400, { error: 'CAMINHO_INVALIDO', message: 'Malformed URL.' });
  }
  if (rel === '/' || rel === '') rel = '/index.html';
  const safe = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(PUBLIC_DIR, safe);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    return json(res, 403, { error: 'PROIBIDO', message: 'Forbidden.' });
  }
  fs.stat(filePath, (err, stat) => {
    if (!err && stat.isFile()) return sendFile(req, res, filePath, stat);
    if (!err && stat.isDirectory()) {
      return serveStatic(req, res, path.posix.join(rel, 'index.html'));
    }
    // SPA fallback (client uses hash routing, but keep deep links working)
    if (!path.extname(rel)) {
      const index = path.join(PUBLIC_DIR, 'index.html');
      return fs.stat(index, (e2, s2) => {
        if (e2) return json(res, 404, { error: 'NAO_ENCONTRADO', message: 'Not found.' });
        sendFile(req, res, index, s2);
      });
    }
    return json(res, 404, { error: 'NAO_ENCONTRADO', message: 'Not found.' });
  });
}

/* ------------------------------------------------------------------ */
/* API helpers                                                        */
/* ------------------------------------------------------------------ */

function publicUser(login) {
  const row = db.prepare('SELECT login, nome, sexo, foto, dtCadastro, temSessao FROM usuario WHERE login = ?').get(login);
  if (!row) return null;
  return {
    login: row.login,
    nome: row.nome,
    sexo: row.sexo,
    foto: row.foto,
    dtCadastro: row.dtCadastro,
    temSessao: row.temSessao,
    convidado: row.login.startsWith('guest_'),
    avatar: row.sexo === 'M' ? '/assets/img/trainer-m.webp' : '/assets/img/trainer-f.webp',
    avatarPequeno: row.sexo === 'M' ? '/assets/img/male_profile.png' : '/assets/img/female_profile.png',
  };
}

/* ------------------------------------------------------------------ */
/* guest trainers                                                     */
/* ------------------------------------------------------------------ */

/** Creates a throw-away trainer so the game starts with no sign-in step. */
function createGuestTrainer() {
  let login;
  do {
    login = `guest_${crypto.randomBytes(5).toString('hex')}`;
  } while (db.prepare('SELECT 1 FROM usuario WHERE login = ?').get(login));

  const nome = `Trainer ${crypto.randomInt(1000, 10000)}`;
  const sexo = crypto.randomInt(0, 2) === 0 ? 'M' : 'F';
  // Guests get an unguessable password: unlike a real account they can never be
  // signed into by name, they only live in the browser session that created them.
  const senha = auth.hashPassword(crypto.randomBytes(24).toString('hex'));

  db.prepare(`INSERT INTO usuario (login, senha, nome, sexo, foto, dtCadastro, temSessao)
              VALUES (?, ?, ?, ?, '', ?, 'SIM')`)
    .run(login, senha, nome, sexo, game.formatDate());

  return { login, token: auth.createSession(login) };
}

function parseBrDate(value) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})$/.exec(String(value || ''));
  if (!m) return null;
  return new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +m[6]);
}

/** Drops abandoned guest trainers (no session, no captures, older than 12 h). */
function pruneGuests() {
  const cutoff = Date.now() - 12 * 60 * 60 * 1000;
  const guests = db.prepare("SELECT login, dtCadastro FROM usuario WHERE login GLOB 'guest_*'").all();
  let removed = 0;
  for (const guest of guests) {
    const created = parseBrDate(guest.dtCadastro);
    if (!created || created.getTime() > cutoff) continue;
    const sessions = db.prepare('SELECT COUNT(*) AS n FROM sessao WHERE login = ?').get(guest.login).n;
    const captures = db.prepare('SELECT COUNT(*) AS n FROM pokemonusuario WHERE login = ?').get(guest.login).n;
    if (sessions > 0 || captures > 0) continue;
    db.prepare('DELETE FROM usuario WHERE login = ?').run(guest.login);
    removed += 1;
  }
  if (removed) console.log(`[guests] pruned ${removed} abandoned guest trainer(s)`);
}

function bearerToken(req) {
  const header = req.headers.authorization || '';
  const match = /^Bearer\s+([A-Za-z0-9._-]+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

function cookieToken(req) {
  const cookies = auth.parseCookies(req.headers.cookie);
  return cookies[auth.COOKIE_NAME] || null;
}

/**
 * Sessions work with either an `Authorization: Bearer <token>` header or the
 * HttpOnly cookie. Tokens are the fallback that keeps the game working when the
 * page runs inside an iframe where cookies are blocked (third-party cookie
 * policies), which otherwise caused an endless "please sign in" loop.
 */
function currentLogin(req) {
  const bearer = bearerToken(req);
  if (bearer) {
    const login = auth.getSessionLogin(bearer);
    if (login) return login;
  }
  return auth.getSessionLogin(cookieToken(req));
}

function requireLogin(req) {
  const login = currentLogin(req);
  if (!login) throw new game.ApiError(401, 'NAO_AUTENTICADO', 'Session missing or expired.');
  return login;
}

function validateCredentials(body) {
  const nome = String(body.nome ?? '').trim();
  const login = String(body.login ?? '').trim();
  const senha = String(body.senha ?? '');
  const sexo = body.sexo === 'F' ? 'F' : 'M';

  if (!nome || nome.length > 50) {
    throw new game.ApiError(400, 'NOME_INVALIDO', 'Enter a name with up to 50 characters.');
  }
  if (!login || login.length > 45 || !/^[\w.\-@ ]+$/.test(login)) {
    throw new game.ApiError(400, 'LOGIN_INVALIDO', 'Enter a username with up to 45 characters (letters, numbers, . _ - @).');
  }
  if (!senha || senha.length > 45) {
    throw new game.ApiError(400, 'SENHA_INVALIDA', 'Enter a password with up to 45 characters.');
  }
  if (senha.length < 3) {
    throw new game.ApiError(400, 'SENHA_CURTA', 'The password must have at least 3 characters.');
  }
  return { nome, login, senha, sexo };
}

/* ------------------------------------------------------------------ */
/* routes                                                             */
/* ------------------------------------------------------------------ */

const routes = [];
function route(method, pattern, handler) {
  routes.push({ method, pattern, handler });
}

/* Simple in-memory rate limiter for the auth endpoints. */
const buckets = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets) if (bucket.reset < now) buckets.delete(key);
}, 60 * 1000).unref();

function rateLimit(req, name, max = 30, windowMs = 10 * 60 * 1000) {
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
    req.socket.remoteAddress || 'unknown';
  const key = `${name}:${ip}`;
  const now = Date.now();
  let bucket = buckets.get(key);
  if (!bucket || bucket.reset < now) {
    bucket = { count: 0, reset: now + windowMs };
    buckets.set(key, bucket);
  }
  bucket.count += 1;
  if (bucket.count > max) {
    throw new game.ApiError(429, 'MUITAS_TENTATIVAS',
      'Too many attempts. Please wait a few minutes and try again.');
  }
}

function cookieOptions(req) {
  const secure = req.headers['x-forwarded-proto'] === 'https' || Boolean(req.socket.encrypted);
  return { secure };
}

route('GET', /^\/api\/health$/, async (req, res) => {
  json(res, 200, {
    status: 'ok',
    version: VERSION,
    pokemon: game.pokemonList().length,
    trainers: db.prepare('SELECT COUNT(*) AS n FROM usuario').get().n,
    captures: db.prepare('SELECT COUNT(*) AS n FROM pokemonusuario').get().n,
    uptimeSegundos: Math.round(process.uptime()),
  });
});

route('GET', /^\/api\/config$/, async (req, res) => {
  json(res, 200, {
    version: VERSION,
    battleRadius: game.BATTLE_RADIUS_M,
    spawnRadiusKm: 0.3,
    refreshSeconds: 60,
    categories: { C: 'common', I: 'uncommon', R: 'rare', L: 'legendary' },
  });
});

route('POST', /^\/api\/guest$/, async (req, res) => {
  rateLimit(req, 'guest', 60);
  const guest = createGuestTrainer();
  game.clearSpawns(guest.login);
  console.log(`[guest] started ${guest.login}`);
  json(res, 201, {
    user: publicUser(guest.login),
    stats: game.trainerStats(guest.login),
    token: guest.token,
    convidado: true,
  }, { 'Set-Cookie': auth.sessionCookie(guest.token, cookieOptions(req)) });
});

route('POST', /^\/api\/register$/, async (req, res) => {
  rateLimit(req, 'register', 20);
  const body = await readBody(req);
  const { nome, login, senha, sexo } = validateCredentials(body);
  const exists = db.prepare('SELECT 1 FROM usuario WHERE login = ?').get(login);
  if (exists) {
    throw new game.ApiError(409, 'USUARIO_EXISTE', 'This username is already taken. Pick another one.');
  }
  db.prepare(`INSERT INTO usuario (login, senha, nome, sexo, foto, dtCadastro, temSessao)
              VALUES (?, ?, ?, ?, ?, ?, 'SIM')`)
    .run(login, auth.hashPassword(senha), nome, sexo, '', game.formatDate());
  const token = auth.createSession(login);
  game.clearSpawns(login);
  json(res, 201, {
    user: publicUser(login),
    stats: game.trainerStats(login),
    token,
  }, { 'Set-Cookie': auth.sessionCookie(token, cookieOptions(req)) });
});

route('POST', /^\/api\/login$/, async (req, res) => {
  rateLimit(req, 'login', 40);
  const body = await readBody(req);
  const login = String(body.login ?? '').trim();
  const senha = String(body.senha ?? '');
  if (!login || !senha) {
    throw new game.ApiError(400, 'CAMPOS_OBRIGATORIOS', 'Enter your username and password.');
  }
  const row = db.prepare('SELECT login, senha FROM usuario WHERE login = ?').get(login);
  if (!row || !auth.verifyPassword(senha, row.senha)) {
    throw new game.ApiError(401, 'CREDENCIAIS_INVALIDAS', 'Invalid username and/or password!');
  }
  const token = auth.createSession(row.login);
  game.clearSpawns(row.login);
  json(res, 200, {
    user: publicUser(row.login),
    stats: game.trainerStats(row.login),
    token,
  }, { 'Set-Cookie': auth.sessionCookie(token, cookieOptions(req)) });
});

route('POST', /^\/api\/logout$/, async (req, res) => {
  const candidates = [bearerToken(req), cookieToken(req)].filter(Boolean);
  const logins = new Set(candidates.map((token) => auth.getSessionLogin(token)).filter(Boolean));
  for (const token of candidates) auth.destroySession(token);
  for (const login of logins) game.clearSpawns(login);
  json(res, 200, { ok: true }, { 'Set-Cookie': auth.clearCookie() });
});

route('GET', /^\/api\/me$/, async (req, res) => {
  const login = requireLogin(req);
  json(res, 200, {
    user: publicUser(login),
    stats: game.trainerStats(login),
  });
});

route('GET', /^\/api\/pokedex$/, async (req, res) => {
  const login = requireLogin(req);
  const pokedex = game.pokedexFor(login);
  json(res, 200, {
    pokedex,
    stats: game.trainerStats(login),
  });
});

route('GET', /^\/api\/pokemon\/(\d+)$/, async (req, res, params) => {
  const login = requireLogin(req);
  const id = Number(params[0]);
  const pokemon = game.getPokemon(id);
  if (!pokemon) throw new game.ApiError(404, 'NAO_ENCONTRADO', 'Pokémon not found.');
  const capturas = game.capturesFor(login, id);
  json(res, 200, {
    pokemon: {
      ...pokemon,
      capturados: capturas.length,
      ultimaCaptura: capturas[0] ? capturas[0].dtISO : null,
    },
    capturas,
  });
});

route('GET', /^\/api\/captures$/, async (req, res) => {
  const login = requireLogin(req);
  const url = new URL(req.url, 'http://localhost');
  const pokemonId = url.searchParams.get('pokemonId');
  json(res, 200, { capturas: game.capturesFor(login, pokemonId || null) });
});

route('GET', /^\/api\/spawns$/, async (req, res) => {
  const login = requireLogin(req);
  const url = new URL(req.url, 'http://localhost');
  const lat = Number(url.searchParams.get('lat'));
  const lng = Number(url.searchParams.get('lng'));
  json(res, 200, game.getSpawns(login, lat, lng));
});

route('POST', /^\/api\/catch$/, async (req, res) => {
  const login = requireLogin(req);
  const body = await readBody(req);
  const capture = game.catchPokemon(login, String(body.spawnId || ''), Number(body.lat), Number(body.lng));
  json(res, 201, {
    captura: capture,
    stats: game.trainerStats(login),
  });
});

route('GET', /^\/api\/stats$/, async (req, res) => {
  const login = requireLogin(req);
  json(res, 200, game.trainerStats(login));
});

/* ------------------------------------------------------------------ */
/* server                                                             */
/* ------------------------------------------------------------------ */

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(self), microphone=()');

  const urlPath = (req.url || '/').split('?')[0];

  try {
    if (urlPath.startsWith('/api/')) {
      const method = req.method === 'HEAD' ? 'GET' : req.method;
      for (const r of routes) {
        if (r.method !== method) continue;
        const m = urlPath.match(r.pattern);
        if (!m) continue;
        await r.handler(req, res, m.slice(1));
        if (process.env.LOG_REQUESTS === '1') {
          console.log(`${req.method} ${urlPath} ${res.statusCode} ${Date.now() - started}ms`);
        }
        return;
      }
      return json(res, 404, { error: 'ROTA_NAO_ENCONTRADA', message: 'Unknown endpoint.' });
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return json(res, 405, { error: 'METODO_NAO_PERMITIDO', message: 'Method not allowed.' });
    }
    return serveStatic(req, res, urlPath);
  } catch (err) {
    if (err instanceof game.ApiError) {
      return json(res, err.status, { error: err.code, message: err.message, ...err.extra });
    }
    console.error('[server] unhandled error:', err);
    if (!res.headersSent) {
      return json(res, 500, { error: 'ERRO_INTERNO', message: 'Internal server error.' });
    }
    res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Pokémon GO Clone web port listening on http://${HOST}:${PORT}`);
  console.log(`Database: ${DB_FILE}`);
});

function shutdown(signal) {
  console.log(`\n[server] ${signal} received, shutting down...`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

setInterval(auth.pruneSessions, 60 * 60 * 1000).unref();
setInterval(pruneGuests, 6 * 60 * 60 * 1000).unref();
pruneGuests();

module.exports = server;
