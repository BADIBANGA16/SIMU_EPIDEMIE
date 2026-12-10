import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32 } from 'node:zlib';

import { FORMATS, ajouterResolutionPng, dimensionsPx } from '../renderer/figure.js';

// PNG 1 × 1 pixel (IHDR, IDAT, IEND), sans bloc pHYs.
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function blocs(base64) {
  const png = Buffer.from(base64, 'base64');
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], 'signature PNG');
  const liste = [];
  for (let pos = 8; pos < png.length;) {
    const longueur = png.readUInt32BE(pos);
    const type = png.toString('latin1', pos + 4, pos + 8);
    const donnees = png.subarray(pos + 8, pos + 8 + longueur);
    const crc = png.readUInt32BE(pos + 8 + longueur);
    assert.equal(crc, crc32(png.subarray(pos + 4, pos + 8 + longueur)), `CRC du bloc ${type}`);
    liste.push({ type, donnees });
    pos += 12 + longueur;
  }
  return liste;
}

test('PNG : bloc pHYs ajouté juste après IHDR, avec la résolution demandée', () => {
  const b = blocs(ajouterResolutionPng(PNG_1PX, 300));
  assert.deepEqual(b.map((x) => x.type), ['IHDR', 'pHYs', 'IDAT', 'IEND']);
  const phys = b[1].donnees;
  assert.equal(phys.readUInt32BE(0), 11811); // 300 dpi = 11 811 pixels par mètre
  assert.equal(phys.readUInt32BE(4), 11811);
  assert.equal(phys[8], 1); // unité : mètre
});

test('PNG : un bloc pHYs existant est remplacé, pas dupliqué', () => {
  const b = blocs(ajouterResolutionPng(ajouterResolutionPng(PNG_1PX, 150), 600));
  assert.equal(b.filter((x) => x.type === 'pHYs').length, 1);
  assert.equal(b.find((x) => x.type === 'pHYs').donnees.readUInt32BE(0), 23622);
});

test('dimensions en pixels des formats prédéfinis', () => {
  assert.deepEqual(dimensionsPx({ largeurCm: FORMATS.memoire.largeur, hauteurCm: FORMATS.memoire.hauteur, dpi: 300 }), { largeur: 1890, hauteur: 1181 });
  assert.deepEqual(dimensionsPx({ largeurCm: 2.54, hauteurCm: 2.54, dpi: 600 }), { largeur: 600, hauteur: 600 });
});
