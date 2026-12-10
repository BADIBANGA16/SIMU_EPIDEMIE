# Simulateur COVID-19 – modèle SEH1H2RD (version Electron)

Application desktop (Windows, Linux, macOS) écrite en JavaScript avec Electron. Elle accompagne le TFC
« Développement et implémentation d'un modèle mathématique pour la simulation de la propagation de la
COVID-19 » et reprend toutes les fonctions de la version Python (PySide6), avec les mêmes résultats.

![Évolution de l'épidémie avec mesures barrières et dépistage renforcé](captures/1_evolution.png)

## Fonctions

- 4 modèles : **SEH1H2RD corrigé**, **SEH1H2RD original** (valeurs du tableau 2 du TFC initial, pour
  comparer), **SEIR** et **SIR**.
- Recalcul immédiat à chaque changement de paramètre (champ numérique ou curseur) : R0, pic des
  infectieux, jour du pic, pic des hospitalisés, décès, létalité, taux d'attaque.
- Scénarios : mesures barrières (β réduit de x % entre deux dates) et dépistage gratuit ou renforcé
  (δ multiplié à partir d'une date). La courbe sans intervention s'affiche en pointillés et chaque
  indicateur montre l'écart par rapport à elle (« −50 % vs réf. »).
- Onglets : évolution, répartition (camembert jour par jour), Rt effectif, analyse de sensibilité,
  calibration de β sur les données OMS, équations du modèle.
- Exports : résultats en CSV (séparateur « ; », virgule décimale pour Excel en français), graphique en
  PNG (toujours sur fond blanc, avec légende), scénario en JSON (boutons en haut à droite ou menu Fichier).
- Thème clair ou sombre : suit Windows par défaut, ou au choix dans **Affichage → Thème**.

| Analyse de sensibilité | Calibration (données synthétiques) |
| --- | --- |
| ![Sensibilité de R0 à chaque paramètre](captures/2_sensibilite.png) | ![Calibration de β](captures/3_calibration.png) |

![Mode sombre](captures/4_mode_sombre.png)

### Raccourcis

| Raccourci | Action |
| --- | --- |
| Ctrl+1 à Ctrl+6 | Changer d'onglet |
| Ctrl+O / Ctrl+S | Ouvrir / enregistrer un scénario (JSON) |
| Ctrl+E | Exporter les résultats (CSV) |
| Ctrl+Maj+E | Exporter le graphique affiché (PNG) |
| Double-clic sur un curseur | Revenir à la valeur par défaut du paramètre |

## Installation et lancement (Windows)

1. Installer **Node.js 20 ou plus récent** (version LTS) depuis https://nodejs.org.
2. Récupérer le projet :
   ```
   git clone https://github.com/BADIBANGA16/SIMU_EPIDEMIE.git
   ```
   (ou « Code → Download ZIP » sur GitHub).
3. Double-cliquer sur `lancer.bat`. La première fois, il télécharge Electron (environ 100 Mo), puis
   ouvre l'application.

En ligne de commande : `npm install` puis `npm start`.

## Créer l'installateur Windows (.exe)

Double-cliquer sur `construire_exe.bat`. Il lance d'abord les tests (la construction s'arrête s'ils
échouent), puis crée dans `dist\` :

- un **installateur** (`Simulateur COVID-19 SEH1H2RD Setup 1.0.0.exe`) ;
- une **version portable** qui se lance sans installation (utile sur clé USB).

La construction doit se faire sous Windows (ou avec Wine sous Linux).

## Tests

```
npm test
```

Les 13 tests vérifient : conservation de la population, R0 (formule = rayon spectral de F·V⁻¹),
R0 ≈ 61,3 avec les valeurs du tableau 2, taille finale du SIR, résultats identiques à la version Python
(pic au jour 103, environ 22 518 décès ; scénario S1 : pic au jour 187), effet des interventions,
sensibilité, calibration (retrouve un β connu), lecture du fichier OMS (y compris les champs entre
guillemets) et calcul de Rt avec le même N que la force d'infection de chaque modèle.

## Données OMS

Télécharger `WHO-COVID-19-global-data.csv` sur le tableau de bord COVID-19 de l'OMS, puis dans l'onglet
« Calibration (OMS) » : Charger un CSV → choisir la RDC (code CD) → date de début et durée →
Calibrer β → Appliquer au modèle.

## Organisation du code

| Fichier | Rôle |
| --- | --- |
| `main.cjs` | Processus principal : fenêtre, menu, thème, boîtes de dialogue fichiers |
| `preload.cjs` | Pont sécurisé entre l'interface et le processus principal |
| `src/moteur/modeles.js` | Modèles : compartiments, paramètres, équations, R0 |
| `src/moteur/simulation.js` | Runge-Kutta 4 (pas de 0,05 jour), scénarios, indicateurs, sensibilité, calibration (Nelder-Mead) |
| `src/moteur/donnees.js` | Lecture du CSV OMS ou d'un CSV simple |
| `renderer/` | Interface (HTML, CSS, JavaScript), icône et Chart.js (licence MIT) |
| `tests/moteur.test.js` | Tests automatiques (`node --test`) |

Le moteur de calcul n'utilise aucune bibliothèque externe : il fonctionne aussi hors ligne.
