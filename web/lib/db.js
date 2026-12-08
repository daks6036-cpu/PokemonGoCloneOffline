'use strict';
/**
 * SQLite persistence layer.
 *
 * Mirrors the schema of the Android app (Util/BancoDadosSingleton.java):
 *   pokemon, tipo, pokemontipo, usuario, pokemonusuario
 * plus a `sessao` table used by the web port to keep login sessions.
 *
 * Uses the SQLite engine that ships with Node (node:sqlite), so the server has
 * no third-party dependencies at all.
 */
const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const DB_FILE = process.env.DB_FILE || path.join(DATA_DIR, 'pokemon.db');
const SEED_FILE = path.join(__dirname, '..', 'data', 'seed.json');

fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });

const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS pokemon (
  idPokemon INTEGER PRIMARY KEY,
  nome      TEXT NOT NULL,
  categoria TEXT NOT NULL,
  foto      TEXT NOT NULL,
  icone     TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tipo (
  idTipo INTEGER PRIMARY KEY,
  nome   TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pokemontipo (
  idPokemon INTEGER NOT NULL,
  idTipo    INTEGER NOT NULL,
  PRIMARY KEY (idPokemon, idTipo),
  CONSTRAINT fk_pokemontipo_pokemon FOREIGN KEY (idPokemon) REFERENCES pokemon (idPokemon),
  CONSTRAINT fk_pokemontipo_tipo    FOREIGN KEY (idTipo)    REFERENCES tipo (idTipo)
);
CREATE TABLE IF NOT EXISTS usuario (
  login      TEXT PRIMARY KEY,
  senha      TEXT NOT NULL,
  nome       TEXT NOT NULL,
  sexo       TEXT NOT NULL,
  foto       TEXT,
  dtCadastro TEXT NOT NULL,
  temSessao  TEXT NOT NULL DEFAULT 'NAO'
);
CREATE TABLE IF NOT EXISTS pokemonusuario (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  login     TEXT NOT NULL,
  idPokemon INTEGER NOT NULL,
  latitude  REAL NOT NULL,
  longitude REAL NOT NULL,
  dtCaptura TEXT NOT NULL,
  dtISO     TEXT NOT NULL,
  CONSTRAINT fk_usuariopokemon_login   FOREIGN KEY (login)     REFERENCES usuario (login),
  CONSTRAINT fk_usuariopokemon_pokemon FOREIGN KEY (idPokemon) REFERENCES pokemon (idPokemon)
);
CREATE INDEX IF NOT EXISTS idx_pokemonusuario_login ON pokemonusuario (login);
CREATE TABLE IF NOT EXISTS sessao (
  token     TEXT PRIMARY KEY,
  login     TEXT NOT NULL,
  criadaEm  INTEGER NOT NULL,
  expiraEm  INTEGER NOT NULL,
  CONSTRAINT fk_sessao_usuario FOREIGN KEY (login) REFERENCES usuario (login) ON DELETE CASCADE
);
`;

db.exec(SCHEMA);

/** Populate pokemon / tipo / pokemontipo from the data extracted out of the Android app. */
function seed() {
  const count = db.prepare('SELECT COUNT(*) AS n FROM pokemon').get().n;
  if (count > 0) return;
  const seedData = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
  const insP = db.prepare('INSERT INTO pokemon (idPokemon, nome, categoria, foto, icone) VALUES (?, ?, ?, ?, ?)');
  const insT = db.prepare('INSERT INTO tipo (idTipo, nome) VALUES (?, ?)');
  const insPT = db.prepare('INSERT INTO pokemontipo (idPokemon, idTipo) VALUES (?, ?)');
  db.exec('BEGIN');
  try {
    for (const p of seedData.pokemon) {
      insP.run(p.idPokemon, p.nome, p.categoria, `/assets/img/p${p.idPokemon}.webp`, `/assets/img/i${p.idPokemon}.png`);
    }
    for (const t of seedData.tipos) insT.run(t.idTipo, t.nome);
    for (const pt of seedData.pokemontipo) insPT.run(pt.idPokemon, pt.idTipo);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  console.log('[db] seeded 151 Pokémon, 18 types');
}
seed();

module.exports = { db, DB_FILE };
