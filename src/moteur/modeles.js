// Modèles compartimentaux de propagation de la COVID-19.
// Unité de temps : le jour. Effectifs en nombre d'individus.

const P = (cle, symbole, libelle, defaut, mini, maxi, pas = 0.001, decimales = 4) =>
  ({ cle, symbole, libelle, defaut, mini, maxi, pas, decimales });
const C = (cle, libelle, couleur, initial = 0) => ({ cle, libelle, couleur, initial });

// ---------------------------------------------------------------- SIR
const SIR = {
  cle: 'sir',
  nom: 'SIR (Kermack et McKendrick)',
  description: 'Susceptibles → Infectés → Retirés. Modèle de base, population fermée.',
  compartiments: [
    C('S', 'Susceptibles', '#2a6fdb'),
    C('I', 'Infectés', '#d1495b', 0.0001),
    C('R', 'Retirés', '#3c9d5d'),
  ],
  parametres: [
    P('beta', 'β', 'Taux de transmission (par jour)', 0.25, 0, 3),
    P('gamma', 'γ', 'Taux de rétablissement (1/durée contagieuse)', 0.1, 0.001, 1),
  ],
  derivees(y, p) {
    const [S, I] = y;
    const N = y[0] + y[1] + y[2];
    const inf = p.beta * S * I / N;
    return [-inf, inf - p.gamma * I, p.gamma * I];
  },
  incidence: (y, p) => p.beta * y[0] * y[1] / (y[0] + y[1] + y[2]),
  r0: (p) => p.beta / p.gamma,
  infectieux: ['I'],
  deces: null,
  fluxConfirmes: null,
};

// ---------------------------------------------------------------- SEIR
const SEIR = {
  cle: 'seir',
  nom: 'SEIR',
  description: "Ajoute un compartiment d'exposés (incubation) au modèle SIR.",
  compartiments: [
    C('S', 'Susceptibles', '#2a6fdb'),
    C('E', 'Exposés', '#f4a259'),
    C('I', 'Infectés', '#d1495b', 0.0001),
    C('R', 'Retirés', '#3c9d5d'),
  ],
  parametres: [
    P('beta', 'β', 'Taux de transmission (par jour)', 0.25, 0, 3),
    P('sigma', 'σ', "Taux de sortie d'incubation (1/5,2 jours)", 0.192, 0.01, 2),
    P('gamma', 'γ', 'Taux de rétablissement (1/durée contagieuse)', 0.1, 0.001, 1),
  ],
  derivees(y, p) {
    const [S, E, I] = y;
    const N = y[0] + y[1] + y[2] + y[3];
    const inf = p.beta * S * I / N;
    return [-inf, inf - p.sigma * E, p.sigma * E - p.gamma * I, p.gamma * I];
  },
  incidence: (y, p) => p.beta * y[0] * y[2] / (y[0] + y[1] + y[2] + y[3]),
  r0: (p) => p.beta / p.gamma,
  infectieux: ['I'],
  deces: null,
  fluxConfirmes: null,
};

// ---------------------------------------------------------------- SEH1H2RD corrigé
export function r0Seh1h2rd(p) {
  const eta = p.eta ?? 0;
  const kappa = p.kappa ?? 1;
  const a = p.alpha1 + p.alpha2 + eta;
  const k1 = p.delta + p.phi1 + p.eps1 + eta;
  const k2 = p.phi2 + p.eps2 + eta;
  // R0 = rayon spectral de F·V⁻¹ (van den Driessche et Watmough, 2002), forme fermée
  return p.beta / a * (p.alpha1 / k1 + kappa * (p.alpha2 * k1 + p.delta * p.alpha1) / (k1 * k2));
}

const COMP_SEH = [
  C('S', 'Susceptibles', '#2a6fdb'),
  C('E', 'Exposés', '#f4a259'),
  C('H1', 'Infectieux non hospitalisés', '#d1495b', 0.0001),
  C('H2', 'Infectieux hospitalisés', '#8e44ad'),
  C('R', 'Retirés (guéris)', '#3c9d5d'),
  C('D', 'Décédés', '#333333'),
];

const SEH1H2RD = {
  cle: 'seh1h2rd',
  nom: 'SEH1H2RD corrigé (TFC)',
  description: 'S → E → H1 (infectieux non hospitalisés) / H2 (hospitalisés) → R ou D. Version cohérente : '
    + 'mortalité naturelle η, transmission réduite κ des hospitalisés, N = population vivante.',
  compartiments: COMP_SEH,
  parametres: [
    P('beta', 'β', 'Taux de transmission (par jour)', 0.42, 0, 3),
    P('kappa', 'κ', 'Transmission relative des hospitalisés (0 à 1)', 0.1, 0, 1, 0.01, 2),
    P('alpha1', 'α1', 'Passage E → H1 (non dépistés)', 0.154, 0, 2),
    P('alpha2', 'α2', 'Passage E → H2 (dépistés)', 0.038, 0, 2),
    P('delta', 'δ', 'Passage H1 → H2 (accès au dépistage)', 0.05, 0, 1),
    P('phi1', 'φ1', 'Guérison des H1', 0.10, 0, 1),
    P('phi2', 'φ2', 'Guérison des H2', 0.071, 0, 1),
    P('eps1', 'ε1', 'Mortalité COVID des H1', 0.003, 0, 0.5, 0.0001, 5),
    P('eps2', 'ε2', 'Mortalité COVID des H2 (mieux soignés)', 0.0015, 0, 0.5, 0.0001, 5),
    P('mu', 'μ', 'Taux de recrutement (naissances, par jour)', 0, 0, 0.01, 0.00001, 6),
    P('eta', 'η', 'Mortalité naturelle (par jour)', 0, 0, 0.01, 0.00001, 6),
  ],
  derivees(y, p) {
    const [S, E, H1, H2, R] = y;
    const N = S + E + H1 + H2 + R; // population vivante
    const eta = p.eta;
    const inf = p.beta * S * (H1 + p.kappa * H2) / N;
    const k1 = p.delta + p.phi1 + p.eps1;
    const k2 = p.phi2 + p.eps2;
    return [
      p.mu * N - inf - eta * S,
      inf - (p.alpha1 + p.alpha2 + eta) * E,
      p.alpha1 * E - (k1 + eta) * H1,
      p.alpha2 * E + p.delta * H1 - (k2 + eta) * H2,
      p.phi1 * H1 + p.phi2 * H2 - eta * R,
      p.eps1 * H1 + p.eps2 * H2,
    ];
  },
  incidence: (y, p) => p.beta * y[0] * (y[2] + p.kappa * y[3]) / (y[0] + y[1] + y[2] + y[3] + y[4]),
  r0: r0Seh1h2rd,
  infectieux: ['H1', 'H2'],
  deces: 'D',
  fluxConfirmes: (y, p) => p.alpha2 * y[1] + p.delta * y[2],
};

// ---------------------------------------------------------------- SEH1H2RD original du TFC
const SEH1H2RD_TFC = {
  cle: 'seh1h2rd_tfc',
  nom: 'SEH1H2RD original (valeurs du tableau 2)',
  description: 'Équations et valeurs du tableau 2 du TFC initial, sans correction, pour comparer. '
    + 'R0 affiché = valeur correcte (≈ 61), pas celle de la page 25.',
  compartiments: COMP_SEH,
  parametres: [
    P('beta', 'β', 'Taux de contacts', 1.5, 0, 3),
    P('alpha1', 'α1', 'Progression E → H1', 0.928, 0, 2),
    P('alpha2', 'α2', 'Progression E → H2', 0.072, 0, 2),
    P('delta', 'δ', 'Changement H1 → H2', 0.006, 0, 1),
    P('phi1', 'φ1', 'Guérison H1', 0.02, 0, 1),
    P('phi2', 'φ2', 'Guérison H2', 0.02, 0, 1),
    P('eps1', 'ε1', 'Mortalité H1', 0.005, 0, 0.5, 0.0001, 5),
    P('eps2', 'ε2', 'Mortalité H2', 0.003, 0, 0.5, 0.0001, 5),
    P('mu', 'μ', 'Taux de recrutement', 0.0004, 0, 0.01, 0.00001, 6),
  ],
  derivees(y, p) {
    const [S, E, H1, H2] = y;
    const N = y.reduce((a, b) => a + b, 0); // le TFC initial inclut les décédés dans N
    const inf = p.beta * S * (H1 + H2) / N;
    return [
      p.mu * N - inf,
      inf - (p.alpha1 + p.alpha2) * E,
      p.alpha1 * E - (p.delta + p.phi1 + p.eps1) * H1,
      p.alpha2 * E + p.delta * H1 - (p.phi2 + p.eps2) * H2,
      p.phi1 * H1 + p.phi2 * H2,
      p.eps1 * H1 + p.eps2 * H2,
    ];
  },
  incidence: (y, p) => p.beta * y[0] * (y[2] + y[3]) / y.reduce((a, b) => a + b, 0),
  r0: (p) => r0Seh1h2rd({ ...p, kappa: 1, eta: 0 }),
  infectieux: ['H1', 'H2'],
  deces: 'D',
  nInclutDeces: true, // N du TFC initial = S + E + H1 + H2 + R + D (utilisé aussi pour Rt)
  fluxConfirmes: (y, p) => p.alpha2 * y[1] + p.delta * y[2],
};

export const MODELES = {
  [SEH1H2RD.cle]: SEH1H2RD,
  [SEH1H2RD_TFC.cle]: SEH1H2RD_TFC,
  [SEIR.cle]: SEIR,
  [SIR.cle]: SIR,
};

export const defauts = (m) => Object.fromEntries(m.parametres.map((p) => [p.cle, p.defaut]));
export const indexDe = (m, cle) => m.compartiments.findIndex((c) => c.cle === cle);
