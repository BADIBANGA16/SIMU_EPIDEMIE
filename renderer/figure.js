// Export des figures pour le mémoire : rendu hors écran à une taille physique (cm), une résolution (dpi)
// et une taille de texte (pt) données, puis écriture de la résolution dans le PNG pour que Word
// l'insère directement à la bonne taille.
/* global Chart */

const PX_PAR_PT = 96 / 72;

/** Formats prédéfinis : dimensions en cm et taille de texte conseillée. */
export const FORMATS = {
  memoire: { libelle: 'Mémoire – pleine largeur (16 × 10 cm)', largeur: 16, hauteur: 10, police: 10 },
  demi: { libelle: 'Mémoire – demi-largeur (8 × 6,5 cm)', largeur: 8, hauteur: 6.5, police: 8 },
  diapo: { libelle: 'Diapositive 16:9 (25,4 × 14,3 cm)', largeur: 25.4, hauteur: 14.3, police: 14 },
};

/** Dimensions en pixels d'une figure. */
export function dimensionsPx({ largeurCm, hauteurCm, dpi }) {
  return { largeur: Math.round((largeurCm / 2.54) * dpi), hauteur: Math.round((hauteurCm / 2.54) * dpi) };
}

/**
 * Dessine la configuration Chart.js dans un canvas hors écran et renvoie le PNG en base64.
 * La mise en page (taille des textes, marges) dépend de la taille en cm ; le dpi ne change que la netteté.
 */
export function rendreFigure(config, { largeurCm, hauteurCm, dpi, taillePt }) {
  // Taille CSS choisie pour que le canvas fasse exactement les pixels attendus (Chart.js arrondit vers le bas).
  const { largeur, hauteur } = dimensionsPx({ largeurCm, hauteurCm, dpi });
  const ratio = dpi / 96;
  const conteneur = document.createElement('div');
  Object.assign(conteneur.style, {
    position: 'fixed', left: '-100000px', top: '0',
    width: `${(largeur + 0.5) / ratio}px`, height: `${(hauteur + 0.5) / ratio}px`,
  });
  const canvas = document.createElement('canvas');
  conteneur.append(canvas);
  document.body.append(conteneur);

  const police = taillePt * PX_PAR_PT;
  const sauvegarde = { taille: Chart.defaults.font.size, titre: Chart.defaults.plugins.title.font };
  Chart.defaults.font.size = police;
  Chart.defaults.plugins.title.font = { size: police * 1.15, weight: '600' };
  const options = config.options ?? (config.options = {});
  Object.assign(options, { responsive: true, maintainAspectRatio: false, animation: false, devicePixelRatio: ratio });

  let graph;
  try {
    graph = new Chart(canvas, config);
    return graph.toBase64Image('image/png', 1).split(',')[1];
  } finally {
    graph?.destroy();
    conteneur.remove();
    Chart.defaults.font.size = sauvegarde.taille;
    Chart.defaults.plugins.title.font = sauvegarde.titre;
  }
}

// ------------------------------------------------------------------ résolution du PNG (bloc pHYs)
const TABLE_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(octets) {
  let c = 0xffffffff;
  for (const o of octets) c = TABLE_CRC[(c ^ o) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const versOctets = (b64) => Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
function versBase64(octets) {
  let s = '';
  for (let i = 0; i < octets.length; i += 0x8000) s += String.fromCharCode(...octets.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Ajoute (ou remplace) le bloc pHYs du PNG : Word et LibreOffice insèrent alors l'image à sa taille réelle. */
export function ajouterResolutionPng(base64, dpi) {
  const png = versOctets(base64);
  const vue = new DataView(png.buffer);
  // Retire un éventuel bloc pHYs existant.
  const blocs = [];
  for (let pos = 8; pos < png.length;) {
    const longueur = vue.getUint32(pos);
    const type = String.fromCharCode(...png.subarray(pos + 4, pos + 8));
    if (type !== 'pHYs') blocs.push(png.subarray(pos, pos + 12 + longueur));
    pos += 12 + longueur;
  }
  const ppm = Math.round(dpi / 0.0254); // pixels par mètre
  const phys = new Uint8Array(21);
  const v = new DataView(phys.buffer);
  v.setUint32(0, 9);
  phys.set([0x70, 0x48, 0x59, 0x73], 4); // « pHYs »
  v.setUint32(8, ppm); v.setUint32(12, ppm); phys[16] = 1; // unité : mètre
  v.setUint32(17, crc32(phys.subarray(4, 17)));
  // Le bloc pHYs doit précéder les données (IDAT) : on l'insère juste après IHDR.
  const morceaux = [png.subarray(0, 8), blocs[0], phys, ...blocs.slice(1)];
  const sortie = new Uint8Array(morceaux.reduce((s, m) => s + m.length, 0));
  let o = 0;
  for (const m of morceaux) { sortie.set(m, o); o += m.length; }
  return versBase64(sortie);
}
