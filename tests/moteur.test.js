import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MODELES, defauts, r0Seh1h2rd } from '../src/moteur/modeles.js';
import { calibrer, indicateurs, scenarioVide, sensibilite, serie, simuler } from '../src/moteur/simulation.js';
import { charger, paysDisponibles } from '../src/moteur/donnees.js';

const M = MODELES.seh1h2rd;
const proche = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} ≉ ${b} (±${tol})`);

test('population conservée sans naissances', () => {
  const r = simuler(M, defauts(M), 1e6, 300);
  for (let k = 0; k < r.t.length; k++) {
    const tot = r.y.reduce((s, c) => s + c[k], 0);
    proche(tot, 1e6, 1e-3, `jour ${k}`);
  }
});

test('R0 de référence ≈ 2,47 et égal au rayon spectral', () => {
  const p = defauts(M);
  proche(M.r0(p), 2.4683, 1e-3);
  // vérification indépendante : F·V⁻¹ calculé numériquement (V triangulaire inférieure)
  const a = p.alpha1 + p.alpha2 + p.eta; const k1 = p.delta + p.phi1 + p.eps1 + p.eta; const k2 = p.phi2 + p.eps2 + p.eta;
  const vinv = [[1 / a, 0, 0], [p.alpha1 / (a * k1), 1 / k1, 0], [(p.alpha2 * k1 + p.delta * p.alpha1) / (a * k1 * k2), p.delta / (k1 * k2), 1 / k2]];
  const f = [0, p.beta, p.beta * p.kappa];
  const fv11 = f[0] * vinv[0][0] + f[1] * vinv[1][0] + f[2] * vinv[2][0];
  proche(M.r0(p), fv11, 1e-12);
});

test('R0 avec les valeurs du tableau 2 du TFC initial ≈ 61,31', () => {
  proche(MODELES.seh1h2rd_tfc.r0(defauts(MODELES.seh1h2rd_tfc)), 61.31, 0.01);
});

test('taille finale du SIR (R0 = 2,5 → 0,8926)', () => {
  const r = simuler(MODELES.sir, { beta: 0.25, gamma: 0.1 }, 1e6, 600, { I: 1 });
  const R = serie(r, 'R');
  proche(R[R.length - 1] / 1e6, 0.8926, 0.002);
});

test('résultats identiques à la version Python (scénario de référence)', () => {
  const ind = indicateurs(simuler(M, defauts(M), 1e6, 365, { H1: 100 }));
  assert.equal(ind.jourPic, 103);
  proche(ind.picPourcent, 18.85, 0.05);
  proche(ind.deces, 22518, 50);
  proche(ind.tauxAttaque, 89.2, 0.1);
});

test('mesures barrières : pic plus bas ; dépistage : R0 plus bas', () => {
  const p = defauts(M);
  const base = indicateurs(simuler(M, p, 1e6, 365));
  const sc = { ...scenarioVide(), mesuresActives: true, mesuresDebut: 20, mesuresFin: 365, mesuresEfficacite: 0.5 };
  assert.ok(indicateurs(simuler(M, p, 1e6, 365, {}, sc)).picInfectieux < base.picInfectieux);
  assert.ok(r0Seh1h2rd({ ...p, delta: p.delta * 3 }) < r0Seh1h2rd(p));
});

test('scénario S1 identique à la version Python (pic au jour 187)', () => {
  const sc = { ...scenarioVide(), mesuresActives: true, mesuresDebut: 30, mesuresFin: 150, mesuresEfficacite: 0.4 };
  const ind = indicateurs(simuler(M, defauts(M), 1e6, 540, { H1: 100 }, sc));
  assert.equal(ind.jourPic, 187);
  proche(ind.deces, 21695, 50);
});

test('sensibilité : β est le paramètre le plus influent sur R0', () => {
  const res = sensibilite(M, defauts(M), 1e5, 200, {}, scenarioVide(), 'R0');
  assert.equal(res[0].cle, 'beta');
});

test('calibration : retrouve β = 0,35 sur des données synthétiques', () => {
  const vrai = simuler(M, { ...defauts(M), beta: 0.35 }, 1e6, 80, { H1: 50 });
  const lignes = ['date,cumulative_cases', ...vrai.cumulConfirmes.map((c, k) => {
    const d = new Date(Date.UTC(2020, 2, 10 + k)).toISOString().slice(0, 10);
    return `${d},${(c + 100).toFixed(3)}`;
  })];
  const s = charger(lignes.join('\n'));
  const cal = calibrer(M, defauts(M), 1e6, s.cas);
  proche(cal.beta, 0.35, 0.35 * 0.03);
});

test('fichier OMS hebdomadaire : filtrage par pays et interpolation', () => {
  const l = ['Date_reported,Country_code,Country,WHO_region,New_cases,Cumulative_cases,New_deaths,Cumulative_deaths'];
  for (const k of [0, 7, 14]) {
    const d = new Date(Date.UTC(2020, 2, 1 + k)).toISOString().slice(0, 10);
    l.push(`${d},CD,Democratic Republic of the Congo,AFRO,0,${k * 10},0,${k}`);
    l.push(`${d},FR,France,EURO,0,${k * 100},0,${k}`);
  }
  const txt = l.join('\n');
  assert.equal(paysDisponibles(txt).length, 2);
  const s = charger(txt, 'CD');
  assert.equal(s.dates.length, 15);
  assert.equal(s.cas[14], 140);
  assert.equal(s.cas[7], 70);
  assert.equal(s.cas[3], 30);
});

test('CSV : guillemets doublés dans un champ entre guillemets', () => {
  const txt = 'Date_reported,Country_code,Country,WHO_region,New_cases,Cumulative_cases,New_deaths,Cumulative_deaths\n'
    + '2020-03-01,XX,"Pays ""test"", région",AFRO,0,5,0,0\n2020-03-02,XX,"Pays ""test"", région",AFRO,0,9,0,1';
  assert.deepEqual(paysDisponibles(txt), [['XX', 'Pays "test", région']]);
  assert.equal(charger(txt, 'XX').cas[1], 9);
});

test('Rt utilise le même N que la force d\'infection (décédés inclus pour le modèle original)', () => {
  for (const m of [MODELES.seh1h2rd, MODELES.seh1h2rd_tfc]) {
    const p = defauts(m);
    const r = simuler(m, p, 1e5, 200);
    const k = 150;
    const N = r.y.reduce((s, c, i) => (m.compartiments[i].cle === 'D' && !m.nInclutDeces ? s : s + c[k]), 0);
    proche(r.rt[k], m.r0(p) * serie(r, 'S')[k] / N, 1e-9, m.cle);
  }
});

test('tous les modèles tournent avec un scénario actif', () => {
  for (const m of Object.values(MODELES)) {
    const r = simuler(m, defauts(m), 10000, 200, {}, { ...scenarioVide(), mesuresActives: true });
    assert.equal(r.t.length, 201);
    assert.ok(r.y.flat().every(Number.isFinite));
    assert.ok(indicateurs(r).R0 > 0);
  }
});
