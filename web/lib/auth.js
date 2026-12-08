'use strict';
/** Password hashing + cookie sessions (no external dependencies). */
const crypto = require('crypto');
const { db } = require('./db');

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days, same spirit as the app's "temSessao" flag
const COOKIE_NAME = 'pgo_session';

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(password, stored) {
  try {
    const [kind, saltHex, hashHex] = String(stored).split('$');
    if (kind !== 'scrypt') return false;
    const expected = Buffer.from(hashHex, 'hex');
    const actual = crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), expected.length);
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function createSession(login) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  db.prepare('INSERT INTO sessao (token, login, criadaEm, expiraEm) VALUES (?, ?, ?, ?)')
    .run(token, login, now, now + SESSION_TTL_MS);
  db.prepare("UPDATE usuario SET temSessao = 'SIM' WHERE login = ?").run(login);
  return token;
}

function getSessionLogin(token) {
  if (!token) return null;
  const row = db.prepare('SELECT login, expiraEm FROM sessao WHERE token = ?').get(token);
  if (!row) return null;
  if (row.expiraEm < Date.now()) {
    db.prepare('DELETE FROM sessao WHERE token = ?').run(token);
    return null;
  }
  return row.login;
}

function destroySession(token) {
  if (!token) return;
  const row = db.prepare('SELECT login FROM sessao WHERE token = ?').get(token);
  db.prepare('DELETE FROM sessao WHERE token = ?').run(token);
  if (row) {
    const left = db.prepare('SELECT COUNT(*) AS n FROM sessao WHERE login = ?').get(row.login).n;
    if (left === 0) db.prepare("UPDATE usuario SET temSessao = 'NAO' WHERE login = ?").run(row.login);
  }
}

function pruneSessions() {
  db.prepare('DELETE FROM sessao WHERE expiraEm < ?').run(Date.now());
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    if (!k) continue;
    out[k] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function sessionCookie(token, { maxAgeMs = SESSION_TTL_MS, secure = false } = {}) {
  // HTTPS origins may be embedded in an iframe (preview panels, dashboards), so
  // the cookie must be SameSite=None to be sent on cross-site subrequests.
  // SameSite=None is only valid together with Secure, hence the http fallback.
  const sameSite = secure ? 'None' : 'Lax';
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=${sameSite}; ` +
    `Max-Age=${Math.floor(maxAgeMs / 1000)}` + (secure ? '; Secure' : '');
}

function clearCookie() {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

module.exports = {
  COOKIE_NAME,
  hashPassword,
  verifyPassword,
  createSession,
  getSessionLogin,
  destroySession,
  pruneSessions,
  parseCookies,
  sessionCookie,
  clearCookie,
};
