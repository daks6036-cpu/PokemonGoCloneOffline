#!/usr/bin/env node
/**
 * Extracts the game database (151 Pokémon, 18 types, type relations) from the
 * Android app's SQL script and writes web/data/seed.json.
 *
 *   node tools/extract-seed.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'app/src/main/java/teste/lucasvegi/pokemongooffline/Util/BancoDadosSingleton.java');
const OUT = path.join(ROOT, 'web/data/seed.json');

const source = fs.readFileSync(SRC, 'utf8');

function section(startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  if (start < 0) throw new Error(`Marker not found: ${startMarker}`);
  const end = source.indexOf(endMarker, start + 1);
  if (end < 0) throw new Error(`Marker not found: ${endMarker}`);
  return source.slice(start, end);
}

// (1, 'Bulbasaur', 'I', R.drawable.p1, R.drawable.i1)
const pokemon = [...section('INSERT INTO pokemon', 'CREATE TABLE tipo')
  .matchAll(/\((\d+), '((?:[^']|'')*)', '([CIRL])',/g)]
  .map((m) => ({ idPokemon: Number(m[1]), nome: m[2].replace(/''/g, "'"), categoria: m[3] }));

// (1, 'Normal')
const tipos = [...section('INSERT INTO tipo', 'CREATE TABLE pokemontipo')
  .matchAll(/\((\d+), '([A-Za-z]+)'\)/g)]
  .map((m) => ({ idTipo: Number(m[1]), nome: m[2] }));

// (16, 1)
const pokemontipo = [...section('INSERT INTO pokemontipo', 'CREATE TABLE usuario')
  .matchAll(/\((\d+), (\d+)\)/g)]
  .map((m) => ({ idPokemon: Number(m[1]), idTipo: Number(m[2]) }));

if (pokemon.length !== 151) throw new Error(`Expected 151 Pokémon, found ${pokemon.length}`);
if (tipos.length !== 18) throw new Error(`Expected 18 types, found ${tipos.length}`);

const typed = new Set(pokemontipo.map((r) => r.idPokemon));
const missing = pokemon.filter((p) => !typed.has(p.idPokemon)).map((p) => p.nome);
if (missing.length) throw new Error(`Pokémon without a type: ${missing.join(', ')}`);

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify({ pokemon, tipos, pokemontipo }, null, 1) + '\n');

const byCategory = pokemon.reduce((acc, p) => ({ ...acc, [p.categoria]: (acc[p.categoria] || 0) + 1 }), {});
console.log(`Wrote ${OUT}`);
console.log(`  ${pokemon.length} Pokémon (${Object.entries(byCategory).map(([k, v]) => `${k}:${v}`).join(', ')})`);
console.log(`  ${tipos.length} types, ${pokemontipo.length} type relations`);
