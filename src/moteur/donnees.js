// Lecture des données observées (texte CSV déjà chargé).
// Formats acceptés :
// 1. Fichier OMS « WHO-COVID-19-global-data.csv » : Date_reported, Country_code, Country, WHO_region,
//    New_cases, Cumulative_cases, New_deaths, Cumulative_deaths. La RDC a le code « CD ».
// 2. CSV simple : une colonne date (AAAA-MM-JJ ou JJ/MM/AAAA) et une colonne de cas cumulés.

const JOUR_MS = 86400000;

function separateur(entete) {
  const compte = (c) => entete.split(c).length;
  return [',', ';', '\t'].sort((a, b) => compte(b) - compte(a))[0];
}

function decouper(ligne, sep) {
  const out = []; let cur = ''; let guill = false;
  for (let i = 0; i < ligne.length; i++) {
    const ch = ligne[i];
    if (ch === '"') {
      // « "" » à l'intérieur d'un champ entre guillemets = un guillemet littéral (RFC 4180)
      if (guill && ligne[i + 1] === '"') { cur += '"'; i++; } else guill = !guill;
    } else if (ch === sep && !guill) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

function lire(texte) {
  const lignes = texte.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  const sep = separateur(lignes[0]);
  const colonnes = decouper(lignes[0], sep);
  const rangs = lignes.slice(1).map((l) => {
    const v = decouper(l, sep);
    return Object.fromEntries(colonnes.map((c, i) => [c, v[i] ?? '']));
  });
  return { colonnes, rangs };
}

export function lireDate(txt) {
  const s = txt.trim().slice(0, 10);
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3]);
  m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (m) return Date.UTC(+m[3], +m[2] - 1, +m[1]);
  throw new Error(`Date illisible : ${txt}`);
}

const nombre = (t) => { const s = (t || '').replace(/\s/g, '').replace(',', '.'); return s ? Number(s) : 0; };

/** Liste [code, nom] des pays d'un fichier OMS ; vide pour un CSV simple. */
export function paysDisponibles(texte) {
  const { colonnes, rangs } = lire(texte);
  if (!colonnes.includes('Country_code')) return [];
  const vus = new Map();
  for (const r of rangs) if (!vus.has(r.Country_code)) vus.set(r.Country_code, r.Country);
  return [...vus.entries()].sort((a, b) => a[1].localeCompare(b[1]));
}

/** Renvoie { pays, dates (ms UTC), cas, deces } avec une valeur par jour (interpolation linéaire). */
export function charger(texte, codePays = 'CD') {
  let { colonnes, rangs } = lire(texte);
  const bas = Object.fromEntries(colonnes.map((c) => [c.toLowerCase(), c]));
  let pays; let cDate; let cCas; let cDec;
  if (colonnes.includes('Country_code')) {
    rangs = rangs.filter((r) => r.Country_code === codePays);
    if (!rangs.length) throw new Error(`Pays « ${codePays} » absent du fichier.`);
    pays = rangs[0].Country;
    [cDate, cCas, cDec] = ['Date_reported', 'Cumulative_cases', 'Cumulative_deaths'];
  } else {
    pays = 'Données importées';
    const premier = (noms) => noms.map((n) => bas[n]).find(Boolean);
    cDate = premier(['date', 'date_reported', 'jour']);
    cCas = premier(['cumulative_cases', 'cas_cumules', 'cumul', 'cas', 'cases']);
    cDec = premier(['cumulative_deaths', 'deces_cumules', 'deces']);
    if (!cDate || !cCas) throw new Error('Colonnes introuvables : il faut une colonne date et une colonne de cas cumulés.');
  }
  const points = rangs.filter((r) => r[cDate]).map((r) => [lireDate(r[cDate]), nombre(r[cCas]), cDec ? nombre(r[cDec]) : 0])
    .sort((a, b) => a[0] - b[0]);
  const d0 = points[0][0];
  const nb = Math.round((points[points.length - 1][0] - d0) / JOUR_MS) + 1;
  const interp = (col) => {
    const out = []; let j = 0;
    for (let k = 0; k < nb; k++) {
      const t = d0 + k * JOUR_MS;
      while (j < points.length - 2 && points[j + 1][0] < t) j++;
      const [ta, a] = [points[j][0], points[j][col]];
      const [tb, b] = points[j + 1] ? [points[j + 1][0], points[j + 1][col]] : [ta, a];
      const v = tb === ta ? a : a + (b - a) * Math.min(Math.max((t - ta) / (tb - ta), 0), 1);
      out.push(Math.max(v, out.length ? out[out.length - 1] : 0)); // cumul non décroissant
    }
    return out;
  };
  return {
    pays,
    dates: Array.from({ length: nb }, (_, k) => d0 + k * JOUR_MS),
    cas: interp(1),
    deces: cDec ? interp(2) : null,
  };
}

/** Extrait nbJours à partir de la date debut (ms UTC). */
export function fenetre(serie, debut, nbJours) {
  const idx = serie.dates.map((d, i) => [d, i]).filter(([d]) => d >= debut && d < debut + nbJours * JOUR_MS).map(([, i]) => i);
  if (!idx.length) throw new Error('Aucune donnée dans la période choisie.');
  const [a, b] = [idx[0], idx[idx.length - 1] + 1];
  return {
    pays: serie.pays, dates: serie.dates.slice(a, b), cas: serie.cas.slice(a, b),
    deces: serie.deces ? serie.deces.slice(a, b) : null,
  };
}
