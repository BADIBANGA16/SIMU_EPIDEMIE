// Interface du simulateur (processus de rendu Electron).
import { MODELES, defauts } from '../src/moteur/modeles.js';
import {
  INDICATEURS_SENSIBILITE, calibrer, indicateurs, infectieux, scenarioVide, sensibilite, serie, simuler, tableau,
} from '../src/moteur/simulation.js';
import { charger, fenetre, paysDisponibles } from '../src/moteur/donnees.js';

/* global Chart */
const $ = (id) => document.getElementById(id);
const fmt = (x, d = 0) => Number(x).toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });
const dateFr = (ms) => new Date(ms).toLocaleDateString('fr-FR', { timeZone: 'UTC' });

// Fond du graphique (blanc à l'export PNG, quel que soit le thème) et zones d'intervention.
Chart.register({
  id: 'fond',
  beforeDraw(c) {
    const { ctx, width, height } = c;
    ctx.save(); ctx.fillStyle = T().fond; ctx.fillRect(0, 0, width, height); ctx.restore();
  },
});
Chart.register({
  id: 'zones',
  beforeDatasetsDraw(c, _a, opts) {
    const zones = opts?.zones || [];
    if (!zones.length || !c.scales.x) return;
    const { ctx, chartArea: ca, scales: { x } } = c;
    ctx.save();
    for (const z of zones) {
      const x0 = Math.max(x.getPixelForValue(z.debut), ca.left);
      if (z.fin === undefined) {
        ctx.strokeStyle = z.couleur; ctx.setLineDash([3, 3]); ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(x0, ca.top); ctx.lineTo(x0, ca.bottom); ctx.stroke();
      } else {
        const x1 = Math.min(x.getPixelForValue(z.fin), ca.right);
        ctx.fillStyle = z.couleur; ctx.fillRect(x0, ca.top, x1 - x0, ca.bottom - ca.top);
      }
    }
    ctx.restore();
  },
});
Chart.register({
  id: 'ligneV',
  afterDatasetsDraw(c, _a, opts) {
    if (opts?.valeur === undefined || !c.scales.x) return;
    const { ctx, chartArea: ca } = c;
    const xp = c.scales.x.getPixelForValue(opts.valeur);
    ctx.save(); ctx.strokeStyle = T().encre; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(xp, ca.top); ctx.lineTo(xp, ca.bottom); ctx.stroke(); ctx.restore();
  },
});

const etat = {
  resultat: null, reference: null, serie: null, texteCsv: null, calibration: null,
  graphiques: {},
  // Graphiques dont la légende est masquée à l'écran (les puces en tiennent lieu) mais incluse à l'export PNG.
  legendeExport: new Set(['cEvolution']),
  fabriques: {},      // id du canvas -> fonction qui construit la configuration Chart.js
  themeForce: null,   // 'clair' pendant un export PNG
  populationPrecedente: null, // pour recalculer les effectifs initiaux par défaut quand N change
};

// ------------------------------------------------------------------ thème des graphiques
// Mêmes valeurs que les variables CSS de styles.css (clair / sombre).
const THEMES = {
  clair: {
    fond: '#ffffff', texte: '#5e6457', titre: '#171a12', grille: '#eceee6', encre: '#171a12', doux: '#8e9486',
    zone: 'rgba(163, 230, 53, 0.12)', depistage: '#4d7c0f', infoFond: 'rgba(23, 26, 18, 0.94)', infoTexte: '#ffffff',
  },
  sombre: {
    fond: '#0f110d', texte: '#a3aa98', titre: '#ecf0e4', grille: '#232920', encre: '#ecf0e4', doux: '#737a69',
    zone: 'rgba(200, 240, 49, 0.09)', depistage: '#c8f031', infoFond: 'rgba(236, 240, 228, 0.96)', infoTexte: '#0f110d',
  },
};
const mqSombre = window.matchMedia('(prefers-color-scheme: dark)');
const themeActif = () => etat.themeForce ?? (mqSombre.matches ? 'sombre' : 'clair');
const T = () => THEMES[themeActif()];
// Les décès sont tracés à l'encre (noir en clair, blanc cassé en sombre).
const couleur = (c) => (c.cle === 'D' ? T().encre : c.couleur);
const couleurCss = (c) => (c.cle === 'D' ? 'var(--texte)' : c.couleur);

function appliquerThemeGraphiques() {
  const t = T();
  Object.assign(Chart.defaults, { color: t.texte, borderColor: t.grille });
  Chart.defaults.plugins.title.color = t.titre;
  Object.assign(Chart.defaults.plugins.tooltip, { backgroundColor: t.infoFond, titleColor: t.infoTexte, bodyColor: t.infoTexte });
}

Chart.defaults.font.family = '"Segoe UI", system-ui, sans-serif';
Chart.defaults.font.size = 12;
Chart.defaults.animation = false;
Chart.defaults.locale = 'fr-FR';
Chart.defaults.maintainAspectRatio = false;
Chart.defaults.plugins.title.font = { size: 13, weight: '600' };
Chart.defaults.plugins.legend.labels.boxWidth = 14;
Chart.defaults.plugins.legend.labels.boxHeight = 3;
Object.assign(Chart.defaults.plugins.tooltip, { padding: 10, cornerRadius: 6, boxPadding: 4, titleMarginBottom: 6 });
appliquerThemeGraphiques();

const ONGLETS = ['evolution', 'repartition', 'rt', 'sensibilite', 'donnees', 'equations'];

// ------------------------------------------------------------------ barre d'état
function statut(texte, type = 'info') {
  $('txtStatut').textContent = texte;
  $('statut').className = type === 'info' ? '' : type;
  if (type !== 'info') $('duree').textContent = '';
}

function resultatCal(contenu, type = '', html = false) {
  const el = $('resCal');
  el[html ? 'innerHTML' : 'textContent'] = contenu;
  el.className = `resultat ${type}`;
}

// ------------------------------------------------------------------ construction du panneau
function remplirModeles() {
  for (const m of Object.values(MODELES)) $('modele').add(new Option(m.nom, m.cle));
  for (const [k, v] of Object.entries(INDICATEURS_SENSIBILITE)) $('indicateur').add(new Option(v, k));
}

const modele = () => MODELES[$('modele').value];

function majRemplissage(curseur) {
  const min = +curseur.min; const max = +curseur.max;
  const pct = max > min ? (100 * (+curseur.value - min)) / (max - min) : 0;
  curseur.style.setProperty('--remplissage', `${Math.min(Math.max(pct, 0), 100)}%`);
}

function blocParametre(p) {
  const bloc = document.createElement('div');
  bloc.className = 'param';
  bloc.innerHTML = `<div class="entete">
      <span class="sym">${p.symbole}</span><span class="lib">${p.libelle}</span>
      <button type="button" class="raz" title="Valeur par défaut : ${String(p.defaut).replace('.', ',')}" aria-label="Rétablir ${p.symbole}">↺</button>
      <input type="number" step="${p.pas}" min="${p.mini}" max="${p.maxi}" value="${p.defaut}" data-cle="${p.cle}" aria-label="${p.symbole} – ${p.libelle}">
    </div>
    <input type="range" step="${p.pas}" min="${p.mini}" max="${p.maxi}" value="${p.defaut}" tabindex="-1" aria-hidden="true">`;
  const nombre = bloc.querySelector('input[type=number]');
  const curseur = bloc.querySelector('input[type=range]');
  const marquer = () => {
    bloc.classList.toggle('modifie', nombre.value !== '' && Number(nombre.value) !== p.defaut);
    const v = Number(nombre.value);
    const hors = nombre.value === '' || v < p.mini || v > p.maxi;
    nombre.classList.toggle('horsBornes', hors);
    nombre.title = hors ? `Valeur hors de la plage prévue (${p.mini} à ${p.maxi})${nombre.value === '' ? ' : champ vide, 0 utilisé' : ''}` : '';
    majRemplissage(curseur);
  };
  nombre.addEventListener('input', () => { curseur.value = nombre.value; marquer(); planifier(); });
  curseur.addEventListener('input', () => {
    nombre.value = (+curseur.value).toFixed(p.decimales).replace(/\.?0+$/, '') || '0';
    marquer(); planifier();
  });
  const retablir = () => { nombre.value = p.defaut; nombre.dispatchEvent(new Event('input')); };
  curseur.addEventListener('dblclick', retablir);
  bloc.querySelector('.raz').addEventListener('click', retablir);
  marquer();
  return bloc;
}

function choisirModele() {
  const m = modele();
  $('description').textContent = m.description;
  $('parametres').replaceChildren(...m.parametres.map(blocParametre));

  const N = +$('population').value;
  etat.populationPrecedente = N;
  $('initiaux').replaceChildren(...m.compartiments.filter((c) => c.cle !== 'S').map((c) => {
    const l = document.createElement('label');
    l.className = 'ligne';
    l.innerHTML = `<span><b>${c.cle}</b> – ${c.libelle}</span> <input type="number" min="0" step="10" value="${Math.round(c.initial * N)}" data-comp="${c.cle}">`;
    l.querySelector('input').addEventListener('input', planifier);
    return l;
  }));

  $('cases').replaceChildren(...m.compartiments.map((c) => {
    const l = document.createElement('label');
    l.className = 'puce';
    l.style.setProperty('--c', couleurCss(c));
    l.title = c.libelle;
    l.innerHTML = `<input type="checkbox" data-courbe="${c.cle}" ${c.cle !== 'S' || m.compartiments.length <= 4 ? 'checked' : ''}><span class="pastille"></span>${c.libelle}`;
    l.querySelector('input').addEventListener('change', tracerEvolution);
    return l;
  }));

  const aDelta = 'delta' in defauts(m);
  $('depistage').disabled = !aDelta;
  $('aideDepistage').textContent = aDelta ? 'Accès au dépistage : δ multiplié' : 'Indisponible : ce modèle n\'a pas de paramètre δ';
  $('calibrer').title = m.fluxConfirmes ? '' : 'Choisissez un modèle SEH1H2RD pour calibrer.';
  majEtapes();
  majInterventions();
  $('txtEquations').innerHTML = equationsHtml(m);
  construireCartes(m);
  lancer();
}

// Cartes : [id, titre, info-bulle, couleur]
function construireCartes(m) {
  const cInf = m.compartiments.find((c) => c.cle === m.infectieux[0]).couleur;
  const cartes = [
    ['R0', 'R0', 'Nombre de reproduction de base : infections causées par un infectieux dans une population entièrement susceptible.', '#d1495b'],
    ['pic', 'Pic des infectieux', 'Maximum des infectieux simultanés, en % de la population.', cInf],
    ['jourPic', 'Jour du pic', 'Jour où le nombre d\'infectieux est maximal.', '#f4a259'],
    ...(m.compartiments.some((c) => c.cle === 'H2') ? [['hosp', 'Pic hospitalisés','Maximum de H2 (infectieux hospitalisés) simultanés.', '#8e44ad']] : []),
    ...(m.deces ? [
      ['deces', 'Décès COVID', 'Décès COVID cumulés à la fin de la simulation.', 'var(--texte)'],
      ['letalite', 'Létalité', 'Décès / nombre total d\'infections.', 'var(--texte)'],
    ] : []),
    ['attaque', 'Infectés cumulés', 'Taux d\'attaque : part de la population infectée au moins une fois.', '#3c9d5d'],
  ];
  $('cartes').replaceChildren(...cartes.map(([id, titre, aide, couleur]) => {
    const d = document.createElement('div');
    d.className = 'carte';
    d.title = aide;
    d.style.setProperty('--couleur', couleur);
    d.innerHTML = `<div class="titre">${titre}</div><div class="valeur" id="carte-${id}">–</div><div class="ecart" id="ecart-${id}"></div>`;
    return d;
  }));
}

const parametres = () => Object.fromEntries([...document.querySelectorAll('#parametres input[type=number]')]
  .map((i) => [i.dataset.cle, Number(i.value) || 0]));
const initiaux = () => Object.fromEntries([...document.querySelectorAll('#initiaux input')]
  .map((i) => [i.dataset.comp, Number(i.value) || 0]));
function scenario() {
  return {
    mesuresActives: $('mesures').checked,
    mesuresDebut: +$('mDebut').value,
    mesuresFin: +$('mFin').value,
    mesuresEfficacite: +$('mEff').value / 100,
    depistageActif: $('depistage').checked && !$('depistage').disabled,
    depistageDebut: +$('dDebut').value,
    depistageFacteur: +$('dFac').value,
  };
}

function majInterventions() {
  const mes = $('mesures').checked;
  const dep = $('depistage').checked && !$('depistage').disabled;
  $('fsMesures').disabled = !mes;
  $('fsDepistage').disabled = !dep;
  $('blocMesures').classList.toggle('on', mes);
  $('blocDepistage').classList.toggle('on', dep);
}

function majResumes() {
  $('resumePop').textContent = `N = ${fmt(+$('population').value)} · ${fmt(+$('jours').value)} j`;
  const sc = scenario();
  const actifs = [sc.mesuresActives && 'mesures', sc.depistageActif && 'dépistage'].filter(Boolean);
  $('resumeSc').textContent = actifs.length === 2 ? '2 actifs' : actifs[0] ?? 'aucun';
  $('resumeSc').classList.toggle('actif', actifs.length > 0);
  const nbMod = document.querySelectorAll('#parametres .param.modifie').length;
  $('resumeParam').textContent = nbMod ? `${nbMod} modifié${nbMod > 1 ? 's' : ''}` : 'par défaut';
  $('resumeParam').classList.toggle('actif', nbMod > 0);
  const ini = Object.entries(initiaux()).filter(([, v]) => v > 0);
  $('resumeIni').textContent = ini.length ? ini.map(([k, v]) => `${k} = ${fmt(v)}`).join(', ') : 'aucun';
}

/** Quand N change, les effectifs initiaux restés à leur valeur par défaut (proportionnelle à N) suivent ;
 *  ceux saisis à la main sont conservés. */
function majInitiauxSelonN() {
  const ancien = etat.populationPrecedente; const N = +$('population').value;
  if (!(N >= 100)) return;
  if (ancien) {
    for (const c of modele().compartiments) {
      const champ = document.querySelector(`#initiaux input[data-comp="${c.cle}"]`);
      if (champ && c.initial > 0 && +champ.value === Math.round(c.initial * ancien)) champ.value = Math.round(c.initial * N);
    }
  }
  etat.populationPrecedente = N;
}

// ------------------------------------------------------------------ calcul
let minuterie = null;
function planifier() { clearTimeout(minuterie); minuterie = setTimeout(lancer, 120); }

function marquerInvalide(el, message) {
  el.classList.add('invalide');
  el.title = message;
}

function lancer() {
  majResumes();
  // Résultats estompés tant qu'une saisie bloque le calcul ; retiré dès qu'un calcul réussit.
  document.body.classList.add('perime');
  document.querySelectorAll('.invalide').forEach((el) => { el.classList.remove('invalide'); el.removeAttribute('title'); });
  const m = modele(); const p = parametres(); const sc = scenario();
  const N = +$('population').value; const jours = Math.max(10, Math.round(+$('jours').value));
  const ini = initiaux();

  if (!(N >= 100)) {
    marquerInvalide($('population'), 'Au moins 100 individus.');
    statut('La population totale doit être d\'au moins 100 individus.', 'erreur');
    return;
  }
  if (Object.values(ini).reduce((a, b) => a + b, 0) >= N) {
    document.querySelectorAll('#initiaux input').forEach((i) => { if (+i.value > 0) marquerInvalide(i, 'La somme dépasse N.'); });
    $('initiaux').closest('details').open = true;
    statut('Les effectifs initiaux dépassent la population totale : réduisez-les ou augmentez N.', 'erreur');
    return;
  }
  if (sc.mesuresActives && sc.mesuresFin <= sc.mesuresDebut) {
    marquerInvalide($('mFin'), 'La fin doit être après le début.');
  }

  const t0 = performance.now();
  try {
    etat.resultat = simuler(m, p, N, jours, ini, sc);
    etat.reference = (sc.mesuresActives || sc.depistageActif) ? simuler(m, p, N, jours, ini) : null;
  } catch (e) {
    statut(`Erreur : ${e.message}`, 'erreur');
    return;
  }
  const duree = performance.now() - t0;
  document.body.classList.remove('perime');
  majCartes();
  $('jour').max = jours;
  majRemplissage($('jour'));
  tracerEvolution();
  tracerRepartition();
  tracerRt();
  const avert = $('mFin').classList.contains('invalide') ? ' – attention : la fin des mesures précède leur début' : '';
  statut(`${m.nom} · ${fmt(jours)} jours · N = ${fmt(N)}${avert}`);
  $('duree').textContent = `calcul : ${fmt(duree)} ms`;
}

function carte(id, texte, alerte) {
  const el = $(`carte-${id}`);
  if (!el) return;
  el.textContent = texte;
  el.className = `valeur${alerte === undefined ? '' : alerte ? ' alerte' : ' ok'}`;
}

const SUFFIXE_REF = ' <small title="Écart par rapport à la simulation de référence, sans intervention (courbes en pointillés)">vs réf.</small>';

function ecart(id, texte, classe = '', suffixe = '') {
  const el = $(`ecart-${id}`);
  if (!el) return;
  el.textContent = texte;
  if (suffixe) el.insertAdjacentHTML('beforeend', suffixe);
  el.className = `ecart ${classe}`;
}

/** Variation relative par rapport à la simulation sans intervention ; une baisse est une amélioration. */
function ecartRelatif(id, v, ref) {
  if (!ref) return false;
  const d = 100 * (v - ref) / ref;
  if (Math.abs(d) < 0.05) { ecart(id, 'inchangé', '', SUFFIXE_REF); return true; }
  ecart(id, `${d > 0 ? '+' : '−'}${fmt(Math.abs(d), Math.abs(d) < 10 ? 1 : 0)} %`, d < 0 ? 'mieux' : 'pire', SUFFIXE_REF);
  return true;
}

function majCartes() {
  const ind = indicateurs(etat.resultat);
  const ref = etat.reference ? indicateurs(etat.reference) : null;

  carte('R0', fmt(ind.R0, 2), ind.R0 > 1);
  ecart('R0', ind.R0 > 1 ? 'épidémie possible' : 'pas d\'épidémie', ind.R0 > 1 ? 'pire' : 'mieux');

  carte('pic', `${fmt(ind.picPourcent, 1)} %`);
  if (!ecartRelatif('pic', ind.picInfectieux, ref?.picInfectieux)) ecart('pic', `${fmt(ind.picInfectieux)} pers.`);

  carte('jourPic', `jour ${fmt(ind.jourPic)}`);
  if (ref) {
    const d = ind.jourPic - ref.jourPic;
    ecart('jourPic', d === 0 ? 'inchangé' : `${d > 0 ? 'retardé de' : 'avancé de'} ${fmt(Math.abs(d))} j`, d > 0 ? 'mieux' : d < 0 ? 'pire' : '');
  } else ecart('jourPic', '');

  if (ind.picHospitalises !== undefined) {
    carte('hosp', fmt(ind.picHospitalises));
    if (!ecartRelatif('hosp', ind.picHospitalises, ref?.picHospitalises)) ecart('hosp', `au jour ${fmt(ind.jourPicHospitalises)}`);
  }
  if (ind.deces !== undefined) {
    carte('deces', fmt(ind.deces));
    if (!ecartRelatif('deces', ind.deces, ref?.deces)) ecart('deces', 'en fin de simulation');
    carte('letalite', `${fmt(ind.letalite, 2)} %`);
    if (!ecartRelatif('letalite', ind.letalite, ref?.letalite)) ecart('letalite', 'décès / infectés');
  }
  carte('attaque', `${fmt(ind.tauxAttaque, 1)} %`);
  if (!ecartRelatif('attaque', ind.totalInfections, ref?.totalInfections)) ecart('attaque', `${fmt(ind.totalInfections)} pers.`);
}

// ------------------------------------------------------------------ graphiques
function graphique(id, fabrique) {
  etat.fabriques[id] = fabrique;
  return creerGraphique(id);
}

function creerGraphique(id) {
  etat.graphiques[id]?.destroy();
  etat.graphiques[id] = new Chart($(id), etat.fabriques[id]());
  return etat.graphiques[id];
}

// Évolution, répartition et Rt sont recalculés par leur fonction de tracé (couleurs des séries comprises).
const RETRACER = { cEvolution: () => tracerEvolution(), cRepartition: () => tracerRepartition(), cRt: () => tracerRt() };
function reconstruireGraphique(id) {
  if (RETRACER[id]) RETRACER[id](); else creerGraphique(id);
  return etat.graphiques[id];
}

function changerTheme() {
  appliquerThemeGraphiques();
  Object.keys(etat.fabriques).forEach(reconstruireGraphique);
}

function zonesInterventions(sc) {
  const z = [];
  if (sc.mesuresActives) z.push({ debut: sc.mesuresDebut, fin: sc.mesuresFin, couleur: T().zone });
  if (sc.depistageActif) z.push({ debut: sc.depistageDebut, couleur: T().depistage });
  return z;
}

const axeTemps = (max) => ({ type: 'linear', min: 0, max, title: { display: true, text: 'Temps (jours)' }, grid: { display: false } });
const points = (t, v, k = 1) => t.map((x, i) => ({ x, y: v[i] * k }));

function tracerEvolution() {
  const r = etat.resultat;
  if (!r) return;
  const pct = $('pct').checked; const k = pct ? 100 / r.population : 1;
  const coches = new Set([...document.querySelectorAll('[data-courbe]:checked')].map((i) => i.dataset.courbe));
  const ds = [];
  for (const c of r.modele.compartiments) {
    if (!coches.has(c.cle)) continue;
    ds.push({ label: c.libelle, data: points(r.t, serie(r, c.cle), k), borderColor: couleur(c), backgroundColor: couleur(c), borderWidth: 2, pointRadius: 0, pointHoverRadius: 3 });
    if (etat.reference && $('reference').checked && !['S', 'R'].includes(c.cle)) {
      ds.push({ label: `${c.libelle} (sans intervention)`, data: points(r.t, serie(etat.reference, c.cle), k), borderColor: couleur(c), borderDash: [6, 4], borderWidth: 1.2, pointRadius: 0, pointHoverRadius: 0, sansLegende: true });
    }
  }
  const sc = r.scenario;
  const legendes = [];
  if (sc.mesuresActives) legendes.push(`zone citron : mesures barrières (β −${fmt(sc.mesuresEfficacite * 100)} %)`);
  if (sc.depistageActif) legendes.push(`trait vertical pointillé : début du dépistage renforcé (δ ×${fmt(sc.depistageFacteur, 1)})`);
  if (etat.reference && $('reference').checked) legendes.push('pointillés : sans intervention (réf.)');
  const titreY = pct ? '% de la population' : "Nombre d'individus";
  graphique('cEvolution', () => ({
    type: 'line',
    data: { datasets: ds },
    options: {
      parsing: false,
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: axeTemps(r.t[r.t.length - 1]),
        y: $('log').checked
          ? { type: 'logarithmic', min: pct ? 1e-4 : 1, title: { display: true, text: titreY } }
          : { min: 0, title: { display: true, text: titreY }, ticks: { callback: (v) => fmt(v) } },
      },
      plugins: {
        title: { display: true, text: r.modele.nom },
        subtitle: { display: legendes.length > 0, text: legendes.join(' · '), padding: { bottom: 8 } },
        legend: { display: false, labels: { filter: (it, d) => !d.datasets[it.datasetIndex].sansLegende } },
        tooltip: {
          callbacks: { title: (it) => `Jour ${it[0].parsed.x}`, label: (it) => ` ${it.dataset.label} : ${fmt(it.parsed.y, pct ? 2 : 0)}${pct ? ' %' : ''}` },
        },
        zones: { zones: zonesInterventions(sc) },
      },
    },
  }));
}

function tracerRepartition() {
  const r = etat.resultat;
  if (!r) return;
  const k = Math.min(+$('jour').value, r.t.length - 1);
  $('lblJour').textContent = fmt(k);
  majRemplissage($('jour'));
  const vals = r.y.map((s) => s[k]);
  const tot = vals.reduce((a, b) => a + b, 0);
  graphique('cRepartition', () => ({
    type: 'pie',
    data: {
      labels: r.modele.compartiments.map((c, i) => `${c.libelle} : ${fmt(vals[i])} (${fmt(100 * vals[i] / tot, 1)} %)`),
      datasets: [{ data: vals, backgroundColor: r.modele.compartiments.map(couleur), borderColor: T().fond, borderWidth: 2 }],
    },
    options: {
      plugins: {
        title: { display: true, text: `Répartition de la population au jour ${k}` },
        legend: { position: 'right', labels: { boxWidth: 12, boxHeight: 12, padding: 12 } },
        tooltip: { callbacks: { label: (it) => ` ${it.label}` } },
      },
    },
  }));
}

function tracerRt() {
  const r = etat.resultat;
  if (!r) return;
  const ds = [{ label: 'Rt avec scénario', data: points(r.t, r.rt), borderColor: '#d1495b', backgroundColor: '#d1495b', borderWidth: 2, pointRadius: 0 }];
  if (etat.reference && $('reference').checked) ds.push({ label: 'Sans intervention', data: points(r.t, etat.reference.rt), borderColor: T().doux, backgroundColor: T().doux, borderDash: [6, 4], borderWidth: 1.2, pointRadius: 0 });
  ds.push({ label: 'Seuil Rt = 1', data: [{ x: 0, y: 1 }, { x: r.t[r.t.length - 1], y: 1 }], borderColor: T().encre, backgroundColor: T().encre, borderWidth: 1, pointRadius: 0 });
  graphique('cRt', () => ({
    type: 'line',
    data: { datasets: ds },
    options: {
      parsing: false,
      interaction: { mode: 'index', intersect: false },
      scales: { x: axeTemps(r.t[r.t.length - 1]), y: { min: 0, title: { display: true, text: 'Rt' } } },
      plugins: {
        zones: { zones: zonesInterventions(r.scenario) },
        tooltip: { callbacks: { title: (it) => `Jour ${it[0].parsed.x}`, label: (it) => ` ${it.dataset.label} : ${fmt(it.parsed.y, 2)}` } },
      },
    },
  }));
}

function lancerSensibilite() {
  const ind = $('indicateur').value; const v = +$('variation').value / 100;
  if (!(v > 0 && v < 1)) { marquerInvalide($('variation'), 'Entre 1 et 90 %.'); statut('La variation doit être comprise entre 1 et 90 %.', 'erreur'); return; }
  $('variation').classList.remove('invalide');
  statut('Analyse de sensibilité en cours…', 'occupe');
  $('lancerSens').disabled = true;
  setTimeout(() => {
    let res;
    const t0 = performance.now();
    try {
      res = sensibilite(modele(), parametres(), +$('population').value, +$('jours').value, initiaux(), scenario(), ind, v);
    } catch (e) {
      statut(e.message, 'erreur');
      return;
    } finally {
      $('lancerSens').disabled = false;
    }
    $('videSens').classList.add('cache');
    const sym = Object.fromEntries(modele().parametres.map((p) => [p.cle, p.symbole]));
    const base = res.length ? res[0].base : 0;
    const pc = fmt(v * 100);
    graphique('cSens', () => ({
      type: 'bar',
      data: {
        labels: res.map((x) => sym[x.cle]),
        datasets: [
          { label: `paramètre −${pc} %`, data: res.map((x) => [x.base, x.moins]), backgroundColor: '#2a6fdb', borderRadius: 3, barPercentage: 0.9, categoryPercentage: 0.7, grouped: false },
          { label: `paramètre +${pc} %`, data: res.map((x) => [x.base, x.plus]), backgroundColor: '#d1495b', borderRadius: 3, barPercentage: 0.9, categoryPercentage: 0.7, grouped: false },
        ],
      },
      options: {
        indexAxis: 'y',
        scales: {
          x: { beginAtZero: false, title: { display: true, text: INDICATEURS_SENSIBILITE[ind] } },
          y: { grid: { display: false }, ticks: { font: { weight: '600', size: 13 }, color: T().titre } },
        },
        plugins: {
          title: { display: true, text: `Sensibilité : ±${pc} % sur chaque paramètre (base = ${fmt(base, 2)})` },
          legend: { labels: { boxHeight: 12, boxWidth: 12 } },
          ligneV: { valeur: base },
          tooltip: { callbacks: { label: (it) => ` ${it.dataset.label} : ${fmt(it.raw[1], 2)}` } },
        },
      },
    }));
    statut(`Analyse de sensibilité terminée (${res.length} paramètres).`);
    $('duree').textContent = `calcul : ${fmt((performance.now() - t0) / 1000, 1)} s`;
  }, 20);
}

// ------------------------------------------------------------------ données et calibration
function majEtapes() {
  const m = modele();
  $('etape1').classList.toggle('fait', !!etat.serie);
  $('pays').disabled = !etat.serie || !$('pays').options.length || !$('pays').value;
  $('calibrer').disabled = !etat.serie || !m.fluxConfirmes;
  $('etape2').classList.toggle('fait', !!etat.calibration);
}

async function choisirFichierTexte(filtres, entree) {
  if (window.api) return window.api.ouvrir({ filtres });
  return new Promise((res) => {
    entree.onchange = async () => {
      const f = entree.files[0];
      entree.value = '';
      res(f ? { chemin: f.name, texte: await f.text() } : null);
    };
    entree.click();
  });
}

async function chargerCsv() {
  const f = await choisirFichierTexte([{ name: 'CSV', extensions: ['csv'] }], $('fichierCsv'));
  if (!f) return;
  try {
    etat.texteCsv = f.texte;
    const pays = paysDisponibles(f.texte);
    $('pays').replaceChildren();
    if (pays.length) {
      for (const [code, nom] of pays) $('pays').add(new Option(`${nom} (${code})`, code));
      $('pays').value = pays.some(([c]) => c === 'CD') ? 'CD' : pays[0][0];
    } else {
      $('pays').add(new Option('Fichier simple', ''));
    }
    choisirPays();
  } catch (e) {
    statut(`Lecture impossible : ${e.message}`, 'erreur');
    resultatCal(`Lecture impossible : ${e.message}`, 'erreur');
  }
}

function choisirPays() {
  if (!etat.texteCsv) return;
  etat.calibration = null;
  $('appliquer').disabled = true;
  $('etape3').classList.remove('fait');
  try {
    etat.serie = charger(etat.texteCsv, $('pays').value || 'CD');
  } catch (e) {
    etat.serie = null;
    resultatCal(e.message, 'erreur');
    majEtapes();
    return;
  }
  majEtapes();
  const s = etat.serie;
  const i0 = s.cas.findIndex((c) => c > 0);
  $('dateDebut').value = new Date(s.dates[Math.max(i0, 0)]).toISOString().slice(0, 10);
  resultatCal(`${s.pays} : ${fmt(s.dates.length)} jours du ${dateFr(s.dates[0])} au ${dateFr(s.dates[s.dates.length - 1])}, `
    + `${fmt(s.cas[s.cas.length - 1])} cas confirmés cumulés. Choisissez la période puis cliquez sur « Calibrer β ».`);
  $('videCal').classList.add('cache');
  graphique('cCal', () => ({
    type: 'line',
    data: { labels: s.dates.map(dateFr), datasets: [{ label: 'Cas confirmés cumulés', data: s.cas, borderColor: T().encre, backgroundColor: T().encre, borderWidth: 1.5, pointRadius: 0 }] },
    options: {
      interaction: { mode: 'index', intersect: false },
      plugins: { title: { display: true, text: `Cas confirmés – ${s.pays}` }, tooltip: { callbacks: { label: (it) => ` ${fmt(it.parsed.y)} cas` } } },
      scales: { x: { ticks: { maxTicksLimit: 12 }, grid: { display: false } }, y: { ticks: { callback: (v) => fmt(v) } } },
    },
  }));
  statut(`Données chargées : ${s.pays}.`);
}

function lancerCalibration() {
  if (!etat.serie) { statut("Chargez d'abord un fichier de données.", 'erreur'); return; }
  const [a, mo, j] = $('dateDebut').value.split('-').map(Number);
  statut('Calibration en cours…', 'occupe');
  $('calibrer').disabled = true;
  setTimeout(() => {
    let fen; let cal;
    const t0 = performance.now();
    try {
      fen = fenetre(etat.serie, Date.UTC(a, mo - 1, j), +$('fenetre').value);
      cal = calibrer(modele(), parametres(), +$('population').value, fen.cas);
    } catch (e) {
      statut(e.message, 'erreur');
      resultatCal(e.message, 'erreur');
      return;
    } finally {
      majEtapes();
    }
    etat.calibration = cal;
    majEtapes();
    $('appliquer').disabled = false;
    resultatCal(`<b>β calibré = ${fmt(cal.beta, 4)}</b> · infectieux initiaux ≈ ${fmt(cal.infectesInitiaux)} · `
      + `R0 correspondant = <b>${fmt(cal.r0, 2)}</b> · erreur quadratique moyenne = ${fmt(cal.rmse)} cas. `
      + 'Les autres paramètres sont gardés fixes : changez-les puis recalibrez pour tester leur effet.', 'ok', true);
    graphique('cCal', () => ({
      type: 'line',
      data: {
        labels: fen.dates.map(dateFr),
        datasets: [
          { label: 'Observé (OMS)', data: cal.observe, borderColor: T().encre, backgroundColor: T().encre, showLine: false, pointRadius: 2 },
          { label: 'Modèle calibré', data: cal.simule, borderColor: '#d1495b', backgroundColor: '#d1495b', borderWidth: 2, pointRadius: 0 },
        ],
      },
      options: {
        interaction: { mode: 'index', intersect: false },
        plugins: {
          title: { display: true, text: `Calibration sur ${fen.pays}` },
          tooltip: { callbacks: { label: (it) => ` ${it.dataset.label} : ${fmt(it.parsed.y)} cas` } },
        },
        scales: {
          x: { ticks: { maxTicksLimit: 12 }, grid: { display: false } },
          y: { title: { display: true, text: 'Cas cumulés (depuis le début)' }, ticks: { callback: (v) => fmt(v) } },
        },
      },
    }));
    statut('Calibration terminée.');
    $('duree').textContent = `calcul : ${fmt((performance.now() - t0) / 1000, 1)} s`;
  }, 20);
}

function appliquerCalibration() {
  const cal = etat.calibration;
  if (!cal) return;
  const champ = document.querySelector('#parametres input[data-cle="beta"]');
  champ.value = cal.beta.toFixed(4);
  champ.dispatchEvent(new Event('input'));
  const ini = document.querySelector(`#initiaux input[data-comp="${modele().infectieux[0]}"]`);
  ini.value = Math.round(cal.infectesInitiaux);
  $('jours').value = Math.max(+$('jours').value, +$('fenetre').value);
  $('etape3').classList.add('fait');
  activerOnglet('evolution');
  lancer();
  statut(`Calibration appliquée : β = ${fmt(cal.beta, 4)}, ${fmt(cal.infectesInitiaux)} infectieux initiaux.`);
}

// ------------------------------------------------------------------ fichiers
async function enregistrerFichier(nomDefaut, filtres, contenu, base64 = false) {
  if (window.api) {
    const chemin = await window.api.enregistrer({ nomDefaut, filtres, contenu, base64 });
    if (chemin) statut(`Fichier enregistré : ${chemin}`);
    return;
  }
  const a = document.createElement('a');
  a.href = base64 ? `data:image/png;base64,${contenu}` : URL.createObjectURL(new Blob([contenu], { type: 'text/plain' }));
  a.download = nomDefaut;
  a.click();
}

function exporterCsv() {
  if (!etat.resultat) return;
  const { entetes, lignes } = tableau(etat.resultat);
  const texte = [entetes.join(';'), ...lignes.map((l) => l.map((v) => v.toFixed(4).replace('.', ',')).join(';'))].join('\r\n');
  enregistrerFichier('resultats_simulation.csv', [{ name: 'CSV', extensions: ['csv'] }], `﻿${texte}`);
}

function exporterPng() {
  const page = document.querySelector('.page.actif');
  const canvas = page?.querySelector('canvas');
  const g = canvas && Object.values(etat.graphiques).find((c) => c.canvas === canvas);
  if (!g) { statut('Cet onglet ne contient pas de graphique à exporter.', 'erreur'); return; }
  // Image toujours en thème clair (fond blanc), avec la légende masquée à l'écran (remplacée par les puces).
  const id = canvas.id;
  const sombre = themeActif() === 'sombre';
  const legende = etat.legendeExport.has(id);
  let graph = g;
  if (sombre) { etat.themeForce = 'clair'; appliquerThemeGraphiques(); graph = reconstruireGraphique(id); }
  if (legende) { graph.options.plugins.legend.display = true; graph.update('none'); }
  const image = graph.toBase64Image('image/png', 1).split(',')[1];
  if (sombre) { etat.themeForce = null; appliquerThemeGraphiques(); reconstruireGraphique(id); } else if (legende) {
    graph.options.plugins.legend.display = false; graph.update('none');
  }
  enregistrerFichier('graphique.png', [{ name: 'PNG', extensions: ['png'] }], image, true);
}

function etatScenario() {
  return {
    version: '1.0', modele: modele().cle, population: +$('population').value, jours: +$('jours').value,
    initiaux: initiaux(), parametres: parametres(), scenario: scenario(),
  };
}

function enregistrerScenario() {
  enregistrerFichier('scenario.json', [{ name: 'JSON', extensions: ['json'] }], JSON.stringify(etatScenario(), null, 2));
}

async function ouvrirScenario() {
  const f = await choisirFichierTexte([{ name: 'JSON', extensions: ['json'] }], $('fichierJson'));
  if (!f) return;
  try {
    const e = JSON.parse(f.texte);
    if (!MODELES[e.modele]) throw new Error('modèle inconnu');
    $('modele').value = e.modele;
    $('population').value = e.population;
    $('jours').value = e.jours;
    choisirModele();
    for (const [k, v] of Object.entries(e.parametres || {})) {
      const i = document.querySelector(`#parametres input[data-cle="${CSS.escape(k)}"]`);
      if (i) { i.value = v; i.dispatchEvent(new Event('input')); }
    }
    for (const [k, v] of Object.entries(e.initiaux || {})) {
      const i = document.querySelector(`#initiaux input[data-comp="${CSS.escape(k)}"]`);
      if (i) i.value = v;
    }
    const sc = { ...scenarioVide(), ...(e.scenario || {}) };
    $('mesures').checked = sc.mesuresActives; $('mDebut').value = sc.mesuresDebut; $('mFin').value = sc.mesuresFin;
    $('mEff').value = Math.round(sc.mesuresEfficacite * 100);
    $('depistage').checked = sc.depistageActif; $('dDebut').value = sc.depistageDebut; $('dFac').value = sc.depistageFacteur;
    majInterventions();
    lancer();
    statut(`Scénario ouvert : ${f.chemin}`);
  } catch (err) {
    statut(`Fichier invalide : ${err.message}`, 'erreur');
  }
}

// ------------------------------------------------------------------ équations
function equationsHtml(m) {
  const eqs = {
    sir: `dS/dt = − β·S·I / N
dI/dt =   β·S·I / N − γ·I
dR/dt =   γ·I

R0 = β / γ`,
    seir: `dS/dt = − β·S·I / N
dE/dt =   β·S·I / N − σ·E
dI/dt =   σ·E − γ·I
dR/dt =   γ·I

R0 = β / γ`,
    seh1h2rd: `N = S + E + H1 + H2 + R          (population vivante)
λ = β·(H1 + κ·H2) / N            (force d'infection)

dS/dt  = μ·N − λ·S − η·S
dE/dt  = λ·S − (α1 + α2 + η)·E
dH1/dt = α1·E − (δ + φ1 + ε1 + η)·H1
dH2/dt = α2·E + δ·H1 − (φ2 + ε2 + η)·H2
dR/dt  = φ1·H1 + φ2·H2 − η·R
dD/dt  = ε1·H1 + ε2·H2

k1 = δ + φ1 + ε1 + η      k2 = φ2 + ε2 + η

           β       ⎡ α1        α2·k1 + δ·α1 ⎤
R0 = ───────────── ⎢ ──  + κ · ──────────── ⎥
      α1 + α2 + η  ⎣ k1          k1 · k2    ⎦

Cas confirmés (pour la calibration) : flux entrant dans H2 = α2·E + δ·H1`,
    seh1h2rd_tfc: `Équations telles qu'écrites au chapitre III du TFC initial :
N = S + E + H1 + H2 + R + D

dS/dt  = μ·N − β·S·(H1 + H2) / N
dE/dt  = β·S·(H1 + H2) / N − (α1 + α2)·E
dH1/dt = α1·E − (δ + φ1 + ε1)·H1
dH2/dt = α2·E + δ·H1 − (φ2 + ε2)·H2
dR/dt  = φ1·H1 + φ2·H2
dD/dt  = ε1·H1 + ε2·H2

R0 correct (prochaine génération) ≈ 61,3 avec les valeurs du tableau 2.
La formule de la page 25 du TFC initial donne une valeur négative (−37,9)
à cause d'une erreur de signe dans la matrice V.`,
  }[m.cle];
  const lignes = m.parametres.map((p) => `<tr><td><b>${p.symbole}</b></td><td>${p.libelle}</td><td class="num">${String(p.defaut).replace('.', ',')}</td></tr>`).join('');
  return `<h2>${m.nom}</h2><p>${m.description}</p><pre>${eqs}</pre>
    <h3>Paramètres par défaut</h3>
    <table><tr><th>Symbole</th><th>Signification</th><th>Valeur</th></tr>${lignes}</table>
    <p class="aide">R0 calculé par la méthode de la prochaine génération (van den Driessche et Watmough, 2002).
    Résolution numérique : Runge-Kutta d'ordre 4, pas de 0,05 jour. Unité de temps : le jour.</p>`;
}

// ------------------------------------------------------------------ onglets et événements
function activerOnglet(nom) {
  document.querySelectorAll('#onglets [data-onglet]').forEach((b) => {
    b.classList.toggle('actif', b.dataset.onglet === nom);
    b.setAttribute('aria-selected', b.dataset.onglet === nom);
  });
  document.querySelectorAll('.page').forEach((p) => p.classList.toggle('actif', p.id === nom));
  Object.values(etat.graphiques).forEach((g) => g.resize());
}

function choisirUnite(unite) {
  $('pct').checked = unite === 'pct';
  document.querySelectorAll('[data-unite]').forEach((b) => b.classList.toggle('actif', b.dataset.unite === unite));
  tracerEvolution();
}

function allerAuPic() {
  if (!etat.resultat) return;
  $('jour').value = indicateurs(etat.resultat).jourPic;
  tracerRepartition();
}

function initialiser() {
  remplirModeles();
  $('modele').addEventListener('change', choisirModele);
  $('population').addEventListener('input', majInitiauxSelonN);
  for (const id of ['population', 'jours', 'mDebut', 'mFin', 'mEff', 'dDebut', 'dFac']) $(id).addEventListener('input', planifier);
  for (const id of ['mesures', 'depistage']) $(id).addEventListener('change', () => { majInterventions(); planifier(); });
  $('reference').addEventListener('change', () => { tracerEvolution(); tracerRt(); });
  document.querySelectorAll('[data-unite]').forEach((b) => b.addEventListener('click', () => choisirUnite(b.dataset.unite)));
  $('log').addEventListener('change', tracerEvolution);
  $('jour').addEventListener('input', tracerRepartition);
  $('allerPic').addEventListener('click', allerAuPic);
  $('defauts').addEventListener('click', () => {
    for (const p of modele().parametres) {
      const i = document.querySelector(`#parametres input[data-cle="${p.cle}"]`);
      i.value = p.defaut; i.dispatchEvent(new Event('input'));
    }
  });
  document.querySelectorAll('#onglets [data-onglet]').forEach((b) => b.addEventListener('click', () => activerOnglet(b.dataset.onglet)));
  $('lancerSens').addEventListener('click', lancerSensibilite);
  $('chargerCsv').addEventListener('click', chargerCsv);
  $('pays').addEventListener('change', choisirPays);
  $('calibrer').addEventListener('click', lancerCalibration);
  $('appliquer').addEventListener('click', appliquerCalibration);
  $('btnCsv').addEventListener('click', exporterCsv);
  $('btnPng').addEventListener('click', exporterPng);
  $('btnSave').addEventListener('click', enregistrerScenario);
  $('btnOpen').addEventListener('click', ouvrirScenario);
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && /^[1-6]$/.test(e.key)) {
      e.preventDefault();
      activerOnglet(ONGLETS[+e.key - 1]);
    }
  });
  window.api?.surMenu((action) => ({
    ouvrir: ouvrirScenario, enregistrer: enregistrerScenario, csv: exporterCsv, png: exporterPng,
    apropos: () => $('apropos').showModal(),
  })[action]?.());
  mqSombre.addEventListener('change', changerTheme);
  choisirModele();
}

initialiser();

// Accès pour les tests automatisés de l'interface.
window.__simulateur = { etat, changerTheme, lancer, lancerSensibilite, lancerCalibration, activerOnglet, choisirPays };
