// Moteur de simulation : intégration Runge-Kutta d'ordre 4, scénarios d'intervention,
// indicateurs, analyse de sensibilité et calibration sur des cas observés.
import { defauts, indexDe } from './modeles.js';

export const PAS = 0.05;            // pas d'intégration (jour) : 20 pas par jour
const PAS_PAR_JOUR = Math.round(1 / PAS);

export function scenarioVide() {
  return {
    mesuresActives: false, mesuresDebut: 30, mesuresFin: 150, mesuresEfficacite: 0.4,
    depistageActif: false, depistageDebut: 30, depistageFacteur: 3,
  };
}

/** Paramètres en vigueur au temps t, compte tenu des interventions. */
export function parametresA(t, p, sc) {
  const q = { ...p };
  if (sc.mesuresActives && t >= sc.mesuresDebut && t < sc.mesuresFin) q.beta = p.beta * (1 - sc.mesuresEfficacite);
  if (sc.depistageActif && t >= sc.depistageDebut && 'delta' in q) q.delta = p.delta * sc.depistageFacteur;
  return q;
}

export function conditionsInitiales(modele, population, initiaux = {}) {
  const y0 = modele.compartiments.map((c) => (c.cle === 'S' ? 0 : (initiaux[c.cle] ?? c.initial * population)));
  const autres = y0.reduce((a, b) => a + b, 0);
  y0[indexDe(modele, 'S')] = Math.max(population - autres, 0);
  return y0;
}

const ajoute = (a, b, h) => a.map((v, i) => v + h * b[i]);

/**
 * Simule le modèle sur `jours` jours. Renvoie les séries journalières.
 * Le vecteur intégré contient les compartiments + 2 cumuls (infections, cas confirmés).
 */
export function simuler(modele, parametres, population, jours, initiaux = {}, scenario = scenarioVide()) {
  const n = modele.compartiments.length;
  const y0 = conditionsInitiales(modele, population, initiaux);
  const dejaInfectes = modele.compartiments.reduce(
    (s, c, i) => (['S', 'R', 'D'].includes(c.cle) ? s : s + y0[i]), 0);
  let z = [...y0, dejaInfectes, 0];

  const f = (zz, p) => {
    const y = zz.slice(0, n);
    const dy = modele.derivees(y, p);
    return [...dy, modele.incidence(y, p), modele.fluxConfirmes ? modele.fluxConfirmes(y, p) : 0];
  };

  const t = [0];
  const series = [z.slice()];
  for (let jour = 0; jour < jours; jour++) {
    for (let k = 0; k < PAS_PAR_JOUR; k++) {
      const t0 = jour + k * PAS;
      // Les paramètres sont figés sur le pas : les dates d'intervention (entières) tombent sur la grille.
      const p = parametresA(t0 + 1e-9, parametres, scenario);
      const k1 = f(z, p);
      const k2 = f(ajoute(z, k1, PAS / 2), p);
      const k3 = f(ajoute(z, k2, PAS / 2), p);
      const k4 = f(ajoute(z, k3, PAS), p);
      z = z.map((v, i) => Math.max(v + PAS / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]), 0));
    }
    t.push(jour + 1);
    series.push(z.slice());
  }

  const y = modele.compartiments.map((_, i) => series.map((s) => s[i]));
  const cumulInfections = series.map((s) => s[n]);
  const cumulConfirmes = series.map((s) => s[n + 1]);
  const iS = indexDe(modele, 'S');
  const iD = modele.deces ? indexDe(modele, modele.deces) : -1;
  // Rt = R0(t)·S/N avec le même N que la force d'infection du modèle
  // (population vivante, sauf pour le modèle original du TFC qui compte aussi les décédés).
  const rt = t.map((tt, k) => {
    const N = series[k].slice(0, n).reduce((a, b, i) => (i === iD && !modele.nInclutDeces ? a : a + b), 0);
    return modele.r0(parametresA(tt, parametres, scenario)) * series[k][iS] / Math.max(N, 1e-12);
  });
  return { modele, t, y, cumulInfections, cumulConfirmes, rt, parametres: { ...parametres }, scenario, population };
}

export const serie = (r, cle) => r.y[indexDe(r.modele, cle)];
export const infectieux = (r) => r.t.map((_, k) => r.modele.infectieux.reduce((s, c) => s + serie(r, c)[k], 0));

const argmax = (a) => a.reduce((im, v, i) => (v > a[im] ? i : im), 0);

export function indicateurs(r) {
  const inf = infectieux(r);
  const iPic = argmax(inf);
  const total = r.cumulInfections[r.cumulInfections.length - 1];
  const ind = {
    R0: r.modele.r0(r.parametres),
    jourPic: r.t[iPic],
    picInfectieux: inf[iPic],
    picPourcent: 100 * inf[iPic] / r.population,
    totalInfections: total,
    tauxAttaque: 100 * total / r.population,
  };
  if (r.modele.deces) {
    const d = serie(r, r.modele.deces);
    ind.deces = d[d.length - 1];
    ind.letalite = 100 * ind.deces / Math.max(total, 1e-12);
  }
  if (r.modele.compartiments.some((c) => c.cle === 'H2')) {
    const h2 = serie(r, 'H2');
    const i2 = argmax(h2);
    ind.picHospitalises = h2[i2];
    ind.jourPicHospitalises = r.t[i2];
  }
  return ind;
}

export function tableau(r) {
  const entetes = ['jour', ...r.modele.compartiments.map((c) => c.cle), 'cumul_infections', 'cumul_confirmes', 'Rt'];
  const lignes = r.t.map((tt, k) => [tt, ...r.y.map((s) => s[k]), r.cumulInfections[k], r.cumulConfirmes[k], r.rt[k]]);
  return { entetes, lignes };
}

// ---------------------------------------------------------------- sensibilité
export const INDICATEURS_SENSIBILITE = {
  R0: 'R0',
  picPourcent: 'Pic des infectieux (% population)',
  jourPic: 'Jour du pic',
  deces: 'Décès cumulés',
  tauxAttaque: "Taux d'attaque (%)",
};

/** Fait varier chaque paramètre non nul de ±variation ; trié par amplitude décroissante. */
export function sensibilite(modele, parametres, population, jours, initiaux, scenario, indicateur, variation = 0.2) {
  const base = indicateurs(simuler(modele, parametres, population, jours, initiaux, scenario));
  if (!(indicateur in base)) throw new Error(`Indicateur indisponible pour ce modèle : ${indicateur}`);
  const v0 = base[indicateur];
  const sortie = [];
  for (const p of modele.parametres) {
    if (parametres[p.cle] === 0) continue;
    const vals = [-1, 1].map((s) => {
      const q = { ...parametres, [p.cle]: parametres[p.cle] * (1 + s * variation) };
      return indicateurs(simuler(modele, q, population, jours, initiaux, scenario))[indicateur];
    });
    sortie.push({ cle: p.cle, base: v0, moins: vals[0], plus: vals[1] });
  }
  return sortie.sort((a, b) => Math.abs(b.plus - b.moins) - Math.abs(a.plus - a.moins));
}

// ---------------------------------------------------------------- calibration
/** Minimisation de Nelder-Mead (sans dérivées) avec bornes par projection. */
export function nelderMead(f, x0, bornes, { iterations = 300, tol = 1e-10 } = {}) {
  const proj = (x) => x.map((v, i) => Math.min(Math.max(v, bornes[i][0]), bornes[i][1]));
  const n = x0.length;
  let simplexe = [proj(x0)];
  for (let i = 0; i < n; i++) {
    const x = x0.slice();
    x[i] = x[i] !== 0 ? x[i] * 1.1 : 0.05;
    simplexe.push(proj(x));
  }
  let valeurs = simplexe.map(f);
  for (let it = 0; it < iterations; it++) {
    const ordre = valeurs.map((v, i) => i).sort((a, b) => valeurs[a] - valeurs[b]);
    simplexe = ordre.map((i) => simplexe[i]);
    valeurs = ordre.map((i) => valeurs[i]);
    if (Math.abs(valeurs[n] - valeurs[0]) < tol) break;
    const centre = Array.from({ length: n }, (_, j) => simplexe.slice(0, n).reduce((s, x) => s + x[j], 0) / n);
    const point = (c) => proj(centre.map((v, j) => v + c * (simplexe[n][j] - v)));
    const xr = point(-1); const fr = f(xr);
    if (fr < valeurs[0]) {
      const xe = point(-2); const fe = f(xe);
      if (fe < fr) { simplexe[n] = xe; valeurs[n] = fe; } else { simplexe[n] = xr; valeurs[n] = fr; }
    } else if (fr < valeurs[n - 1]) {
      simplexe[n] = xr; valeurs[n] = fr;
    } else {
      const xc = fr < valeurs[n] ? point(-0.5) : point(0.5);
      const fc = f(xc);
      if (fc < Math.min(fr, valeurs[n])) { simplexe[n] = xc; valeurs[n] = fc; } else {
        for (let i = 1; i <= n; i++) {
          simplexe[i] = proj(simplexe[i].map((v, j) => simplexe[0][j] + 0.5 * (v - simplexe[0][j])));
          valeurs[i] = f(simplexe[i]);
        }
      }
    }
  }
  const i0 = valeurs.indexOf(Math.min(...valeurs));
  return { x: simplexe[i0], valeur: valeurs[i0] };
}

/**
 * Ajuste β et le nombre initial d'infectieux pour que les cas confirmés cumulés simulés
 * (entrées dans H2) suivent les cas observés (moindres carrés sur l'échelle log).
 */
export function calibrer(modele, parametres, population, cumulObserve, scenario = scenarioVide()) {
  if (!modele.fluxConfirmes) throw new Error("Ce modèle n'a pas de compartiment de cas confirmés (choisissez SEH1H2RD).");
  const obs = cumulObserve.map((v) => v - cumulObserve[0]);
  const jours = obs.length - 1;
  if (jours < 10) throw new Error('Il faut au moins 10 jours de données.');
  const infect = modele.infectieux[0];
  const sim = (beta, logI0) => simuler(modele, { ...parametres, beta }, population, jours,
    { [infect]: 10 ** logI0 }, scenario);
  const cout = ([beta, logI0]) => {
    const r = sim(beta, logI0);
    return r.cumulConfirmes.reduce((s, c, k) => s + (Math.log1p(c) - Math.log1p(obs[k])) ** 2, 0);
  };
  const x0 = [parametres.beta, Math.log10(Math.max(obs[Math.min(5, jours)], 10))];
  const bornes = [[0.01, 3], [0, Math.log10(population / 10)]];
  let res = nelderMead(cout, x0, bornes);
  res = nelderMead(cout, res.x, bornes); // relance pour affiner
  const [beta, logI0] = res.x;
  const r = sim(beta, logI0);
  const rmse = Math.sqrt(r.cumulConfirmes.reduce((s, c, k) => s + (c - obs[k]) ** 2, 0) / obs.length);
  return {
    beta, infectesInitiaux: 10 ** logI0, r0: modele.r0({ ...parametres, beta }), rmse,
    simule: r.cumulConfirmes, observe: obs,
  };
}

export { defauts };
