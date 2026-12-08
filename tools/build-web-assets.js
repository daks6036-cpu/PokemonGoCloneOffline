#!/usr/bin/env node
/**
 * Regenerates web/public/assets from the Android resources:
 *   - res/drawable/p*.png  -> web/public/assets/img/p*.webp   (optimized photos)
 *   - res/drawable/i*.png  -> web/public/assets/img/i*.png    (map icons)
 *   - trainer avatars, backgrounds, explosion, loading GIF
 *   - res/raw/*            -> web/public/assets/sound/*
 *
 * Requires the optional `sharp` package:
 *   npm install --no-save sharp && node tools/build-web-assets.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

let sharp;
try {
  sharp = require('sharp');
} catch {
  console.error('This tool needs sharp:  npm install --no-save sharp');
  process.exit(1);
}

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'app/src/main/res/drawable');
const OUT = path.join(ROOT, 'web/public/assets/img');
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  for (let i = 1; i <= 151; i += 1) {
    await sharp(path.join(SRC, `p${i}.png`))
      .resize({ width: 760, height: 760, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82, alphaQuality: 90 })
      .toFile(path.join(OUT, `p${i}.webp`));
    fs.copyFileSync(path.join(SRC, `i${i}.png`), path.join(OUT, `i${i}.png`));
  }

  await sharp(path.join(SRC, 'male_grande.png'))
    .resize({ width: 720, withoutEnlargement: true }).webp({ quality: 86 })
    .toFile(path.join(OUT, 'trainer-m.webp'));
  await sharp(path.join(SRC, 'female_grande.png'))
    .resize({ width: 720, withoutEnlargement: true }).webp({ quality: 86 })
    .toFile(path.join(OUT, 'trainer-f.webp'));

  for (const file of ['male.png', 'female.png', 'male_profile.png', 'female_profile.png',
    'explosion.png', 'help.png', 'mapa_captura.png', 'pallet2.jpg']) {
    fs.copyFileSync(path.join(SRC, file), path.join(OUT, file));
  }
  fs.copyFileSync(path.join(ROOT, 'app/src/main/ic_launcher-web.png'), path.join(OUT, 'app-icon.png'));
  fs.copyFileSync(path.join(ROOT, 'app/src/main/assets/loading.gif'), path.join(OUT, 'loading.gif'));

  const soundOut = path.join(ROOT, 'web/public/assets/sound');
  fs.mkdirSync(soundOut, { recursive: true });
  for (const file of fs.readdirSync(path.join(ROOT, 'app/src/main/res/raw'))) {
    fs.copyFileSync(path.join(ROOT, 'app/src/main/res/raw', file), path.join(soundOut, file));
  }
  console.log('Web assets rebuilt from app/src/main/res');
})();
