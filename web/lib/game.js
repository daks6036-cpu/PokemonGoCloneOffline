'use strict';
/**
 * Game rules, ported from Model/ControladoraFachadaSingleton.java,
 * Model/Usuario.java and Controller/MapActivity.java.
 *
 * - Pokémon spawn in a 300 m radius around the trainer (MapActivity: radiusInKm = 0.3)
 * - Each round draws 6 common / 3 uncommon / 1 rare Pokémon
 *   (5 common when a legendary also appears) - ControladoraFachadaSingleton.sorteiaAparecimentos
 * - A trainer must be within 150 m to battle/catch (distanciaMinimaParaBatalhar)
 * - Spawns are re-drawn every minute (intervaloEntreSorteiosEmMinutos)
 * - Legendaries use the original odd/even time + random criteria
 */
const crypto = require('crypto');
const { db } = require('./db');

const SPAWN_RADIUS_KM = 0.3;
const REFRESH_MS = 60 * 1000;
const REGEN_DISTANCE_M = 120;
const BATTLE_RADIUS_M = 150;

class ApiError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra || {};
  }
}

/* ------------------------------------------------------------------ */
/* helpers                                                            */
/* ------------------------------------------------------------------ */

function pad(n) {
  return String(n).padStart(2, '0');
}

/** Same format the Android app stores: dd/mm/yyyy HH:MM:SS */
function formatDate(d = new Date()) {
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function distanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (v) => (v * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function validCoords(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng) &&
    lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

/* ------------------------------------------------------------------ */
/* pokédex                                                            */
/* ------------------------------------------------------------------ */

const allPokemonCache = (() => {
  const rows = db.prepare(`
    SELECT p.idPokemon, p.nome, p.categoria, p.foto, p.icone, t.nome AS tipo, t.idTipo
    FROM pokemon p
    JOIN pokemontipo pt ON pt.idPokemon = p.idPokemon
    JOIN tipo t ON t.idTipo = pt.idTipo
    ORDER BY p.idPokemon, t.idTipo
  `).all();
  const byId = new Map();
  for (const r of rows) {
    let p = byId.get(r.idPokemon);
    if (!p) {
      p = {
        id: r.idPokemon,
        nome: r.nome,
        categoria: r.categoria,
        foto: r.foto,
        icone: r.icone,
        tipos: [],
      };
      byId.set(r.idPokemon, p);
    }
    p.tipos.push({ id: r.idTipo, nome: r.tipo });
  }
  return byId;
})();

function getPokemon(id) {
  return allPokemonCache.get(Number(id)) || null;
}

function pokemonList() {
  return [...allPokemonCache.values()].sort((a, b) => a.id - b.id);
}

/** All 151 Pokémon annotated with how many times `login` caught them. */
function pokedexFor(login) {
  const counts = new Map();
  for (const row of db.prepare(`
    SELECT idPokemon, COUNT(*) AS n, MAX(dtISO) AS last
    FROM pokemonusuario WHERE login = ? GROUP BY idPokemon
  `).all(login)) {
    counts.set(row.idPokemon, row);
  }
  return pokemonList().map((p) => {
    const c = counts.get(p.id);
    return {
      ...p,
      capturados: c ? c.n : 0,
      ultimaCaptura: c ? c.last : null,
    };
  });
}

function trainerStats(login) {
  const totals = db.prepare(`
    SELECT COUNT(*) AS total, COUNT(DISTINCT idPokemon) AS unicos, MAX(dtISO) AS ultima
    FROM pokemonusuario WHERE login = ?
  `).get(login);
  const byCategory = {};
  for (const row of db.prepare(`
    SELECT p.categoria AS cat, COUNT(*) AS n, COUNT(DISTINCT p.idPokemon) AS unicos
    FROM pokemonusuario pu JOIN pokemon p ON p.idPokemon = pu.idPokemon
    WHERE pu.login = ? GROUP BY p.categoria
  `).all(login)) {
    byCategory[row.cat] = { total: row.n, unicos: row.unicos };
  }
  const totalPossivel = allPokemonCache.size;
  return {
    totalCapturas: totals.total,
    especiesUnicas: totals.unicos,
    ultimaCaptura: totals.ultima,
    porCategoria: byCategory,
    totalEspecies: totalPossivel,
    progresso: Math.round((totals.unicos / totalPossivel) * 1000) / 10,
  };
}

function capturesFor(login, pokemonId) {
  const sql = `
    SELECT pu.id, pu.idPokemon, pu.latitude, pu.longitude, pu.dtCaptura, pu.dtISO,
           p.nome, p.icone, p.foto, p.categoria
    FROM pokemonusuario pu JOIN pokemon p ON p.idPokemon = pu.idPokemon
    WHERE pu.login = ? ${pokemonId ? 'AND pu.idPokemon = ?' : ''}
    ORDER BY pu.dtISO DESC
  `;
  const params = pokemonId ? [login, Number(pokemonId)] : [login];
  return db.prepare(sql).all(...params).map((r) => ({
    id: r.id,
    pokemon: {
      id: r.idPokemon,
      nome: r.nome,
      icone: r.icone,
      foto: r.foto,
      categoria: r.categoria,
    },
    latitude: r.latitude,
    longitude: r.longitude,
    dtCaptura: r.dtCaptura,
    dtISO: r.dtISO,
  }));
}

/* ------------------------------------------------------------------ */
/* spawn engine                                                       */
/* ------------------------------------------------------------------ */

const spawnStates = new Map(); // login -> state

function randomInt(minInclusive, maxExclusive) {
  return Math.floor(Math.random() * (maxExclusive - minInclusive)) + minInclusive;
}

function randomInRange(min, max) {
  return Math.random() * (max - min) + min;
}

function pickByCategory(categoria) {
  const pool = pokemonList().filter((p) => p.categoria === categoria);
  return pool[randomInt(0, pool.length)];
}

function makeSpawn(categoria, lat, lng) {
  const p = pickByCategory(categoria);
  return {
    id: crypto.randomUUID(),
    pokemon: p,
    lat,
    lng,
    caught: false,
  };
}

/**
 * Draws a new round of Pokémon. Mirrors `sorteiaAparecimentos`:
 * legendaries are drawn when two random numbers and the current minute+second
 * satisfy the original parity rule, and then only 5 commons appear.
 */
function generateRound(login, lat, lng, previous) {
  const kmInLongitudeDegree = 111.320 * Math.cos((lat / 180) * Math.PI);
  const deltaLat = SPAWN_RADIUS_KM / 111.1;
  const deltaLong = SPAWN_RADIUS_KM / Math.abs(kmInLongitudeDegree || 1);
  const minLat = lat - deltaLat;
  const maxLat = lat + deltaLat;
  const minLng = lng - deltaLong;
  const maxLng = lng + deltaLong;

  const randomPoint = () => ({
    lat: randomInRange(minLat, maxLat),
    lng: randomInRange(minLng, maxLng),
  });

  const now = new Date();
  const n1 = randomInt(1, 101);
  const n2 = randomInt(1, 101);
  const somaMinSeg = now.getMinutes() + now.getSeconds();
  const lastLegend = previous ? previous.lastLegendAt : 0;
  const legendCooldownOver = Date.now() - lastLegend > 4 * 60 * 1000;

  let legendary = false;
  if (legendCooldownOver && n1 % 2 === 0 && n2 % 2 === 0 && somaMinSeg % 2 !== 0) {
    legendary = true;
  }

  const spawns = [];
  const totalComuns = legendary ? 5 : 6;

  if (legendary) {
    const pt = randomPoint();
    spawns.push(makeSpawn('L', pt.lat, pt.lng));
  }
  for (let i = 0; i < totalComuns; i++) {
    const pt = randomPoint();
    spawns.push(makeSpawn('C', pt.lat, pt.lng));
  }
  for (let i = 0; i < 3; i++) {
    const pt = randomPoint();
    spawns.push(makeSpawn('I', pt.lat, pt.lng));
  }
  {
    const pt = randomPoint();
    spawns.push(makeSpawn('R', pt.lat, pt.lng));
  }

  console.log(`[spawn] ${login}: ${spawns.length} Pokémon drawn` +
    (legendary ? ' (legendary appeared!)' : ''));

  return {
    lat,
    lng,
    createdAt: Date.now(),
    expiresAt: Date.now() + REFRESH_MS,
    spawns,
    lastLegendAt: legendary ? Date.now() : lastLegend,
  };
}

function serializeSpawn(spawn, originLat, originLng, expiresAt) {
  return {
    id: spawn.id,
    pokemon: spawn.pokemon,
    lat: spawn.lat,
    lng: spawn.lng,
    distancia: Math.round(distanceMeters(originLat, originLng, spawn.lat, spawn.lng)),
    expiraEm: expiresAt,
  };
}

function getSpawns(login, lat, lng) {
  if (!validCoords(lat, lng)) {
    throw new ApiError(400, 'COORDENADAS_INVALIDAS', 'Invalid latitude/longitude.');
  }
  const now = Date.now();
  let state = spawnStates.get(login);
  const moved = state ? distanceMeters(state.lat, state.lng, lat, lng) : Infinity;

  if (!state || now > state.expiresAt || moved > REGEN_DISTANCE_M) {
    const next = generateRound(login, lat, lng, state);
    // Keep the previous round briefly so a capture started just before the
    // redraw still succeeds (the AR throw takes a few seconds).
    if (state) {
      next.previous = state.spawns;
      next.previousAt = Date.now();
    }
    state = next;
    spawnStates.set(login, state);
  }

  return {
    raioMetros: BATTLE_RADIUS_M,
    expiraEm: state.expiresAt,
    servidorAgora: now,
    aparecimentos: state.spawns
      .filter((s) => !s.caught)
      .map((s) => serializeSpawn(s, lat, lng, state.expiresAt)),
  };
}

function catchPokemon(login, spawnId, lat, lng) {
  if (!validCoords(lat, lng)) {
    throw new ApiError(400, 'COORDENADAS_INVALIDAS', 'Invalid latitude/longitude.');
  }
  const state = spawnStates.get(login);
  if (!state) {
    throw new ApiError(409, 'SEM_APARECIMENTOS', 'No Pokémon have appeared yet. Refresh the map.');
  }
  let spawn = state.spawns.find((s) => s.id === spawnId);
  if (!spawn && state.previous && Date.now() - state.previousAt < 120000) {
    // Grace period: the round was redrawn while the trainer was throwing the ball.
    spawn = state.previous.find((s) => s.id === spawnId && !s.caught);
  }
  if (!spawn) {
    throw new ApiError(404, 'NAO_ENCONTRADO', 'This Pokémon is no longer on the map.');
  }
  if (spawn.caught) {
    throw new ApiError(409, 'JA_CAPTURADO', 'This Pokémon has already been caught.');
  }
  const dist = distanceMeters(lat, lng, spawn.lat, spawn.lng);
  if (dist > BATTLE_RADIUS_M) {
    throw new ApiError(409, 'LONGE_DEMAIS',
      `You are ${Math.round(dist)} m away from ${spawn.pokemon.nome}. ` +
      `Move at least ${Math.round(dist - BATTLE_RADIUS_M)} m closer!`, { distancia: Math.round(dist) });
  }

  const before = db.prepare('SELECT COUNT(*) AS n FROM pokemonusuario WHERE login = ? AND idPokemon = ?')
    .get(login, spawn.pokemon.id).n;

  const dt = new Date();
  db.prepare(`INSERT INTO pokemonusuario (login, idPokemon, latitude, longitude, dtCaptura, dtISO)
              VALUES (?, ?, ?, ?, ?, ?)`)
    .run(login, spawn.pokemon.id, spawn.lat, spawn.lng, formatDate(dt), dt.toISOString());

  spawn.caught = true;

  return {
    pokemon: spawn.pokemon,
    primeiraVez: before === 0,
    capturados: before + 1,
    latitude: spawn.lat,
    longitude: spawn.lng,
    dtCaptura: formatDate(dt),
  };
}

/** Forget cached rounds (used on logout so the next trainer gets fresh spawns). */
function clearSpawns(login) {
  spawnStates.delete(login);
}

module.exports = {
  ApiError,
  BATTLE_RADIUS_M,
  distanceMeters,
  formatDate,
  getPokemon,
  pokemonList,
  pokedexFor,
  trainerStats,
  capturesFor,
  getSpawns,
  catchPokemon,
  clearSpawns,
  validCoords,
};
