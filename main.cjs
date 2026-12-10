// Processus principal Electron : fenêtre, protocole app:// et boîtes de dialogue fichiers.
const {
  app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeTheme, protocol, net, shell,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { readFileSync } = require('node:fs');
const { pathToFileURL } = require('node:url');

// Préférences (thème) conservées dans le dossier utilisateur de l'application.
const fichierPrefs = () => path.join(app.getPath('userData'), 'preferences.json');
function lirePrefs() {
  try { return JSON.parse(readFileSync(fichierPrefs(), 'utf8')); } catch { return {}; }
}
function ecrirePrefs(modif) {
  fs.writeFile(fichierPrefs(), JSON.stringify({ ...lirePrefs(), ...modif }, null, 2)).catch(() => {});
}
// Couleur de fond de la fenêtre avant le chargement de la page (évite un flash blanc en thème sombre).
const fondFenetre = () => (nativeTheme.shouldUseDarkColors ? '#0f110d' : '#ffffff');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

const RACINE = __dirname;

function creerFenetre() {
  const fen = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    title: 'Simulateur COVID-19 – modèle SEH1H2RD',
    backgroundColor: fondFenetre(),
    icon: path.join(RACINE, 'renderer', 'icone.png'),
    webPreferences: {
      preload: path.join(RACINE, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  fen.loadURL('app://local/renderer/index.html');
  fen.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  return fen;
}

function menu() {
  // Envoie l'action à la fenêtre active (et non à une fenêtre éventuellement fermée).
  const envoyer = (action) => (_item, fen) => {
    const cible = fen ?? BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    if (cible && !cible.isDestroyed()) cible.webContents.send('menu', action);
  };
  // Le thème change prefers-color-scheme dans la page, qui suit automatiquement.
  const theme = (valeur, label) => ({
    label,
    type: 'radio',
    checked: nativeTheme.themeSource === valeur,
    click: () => { nativeTheme.themeSource = valeur; ecrirePrefs({ theme: valeur }); },
  });
  return Menu.buildFromTemplate([
    {
      label: 'Fichier',
      submenu: [
        { label: 'Ouvrir un scénario…', accelerator: 'CmdOrCtrl+O', click: envoyer('ouvrir') },
        { label: 'Enregistrer le scénario…', accelerator: 'CmdOrCtrl+S', click: envoyer('enregistrer') },
        { type: 'separator' },
        { label: 'Exporter les résultats (CSV)…', accelerator: 'CmdOrCtrl+E', click: envoyer('csv') },
        { label: 'Exporter la figure (mémoire, diapositive)…', accelerator: 'CmdOrCtrl+Shift+E', click: envoyer('png') },
        { type: 'separator' },
        { label: 'Ajouter le scénario à la comparaison', accelerator: 'CmdOrCtrl+K', click: envoyer('comparer') },
        { type: 'separator' },
        { label: 'Quitter', role: 'quit' },
      ],
    },
    { label: 'Affichage', submenu: [{ label: 'Thème', submenu: [theme('system', 'Système'), theme('light', 'Clair'), theme('dark', 'Sombre')] }, { type: 'separator' }, { role: 'reload', label: 'Recharger' }, { role: 'toggleDevTools', label: 'Outils de développement' }, { type: 'separator' }, { role: 'zoomIn', label: 'Zoom avant' }, { role: 'zoomOut', label: 'Zoom arrière' }, { role: 'resetZoom', label: 'Taille réelle' }] },
    { label: 'Aide', submenu: [{ label: 'À propos', click: envoyer('apropos') }] },
  ]);
}

app.whenReady().then(() => {
  // Sert les fichiers de l'application sous app://local/… (permet les modules ES).
  protocol.handle('app', (req) => {
    const rel = decodeURIComponent(new URL(req.url).pathname);
    const cible = path.normalize(path.join(RACINE, rel));
    if (!cible.startsWith(RACINE + path.sep)) return new Response('Interdit', { status: 403 });
    return net.fetch(pathToFileURL(cible).toString());
  });

  ipcMain.handle('fichier:enregistrer', async (evt, { nomDefaut, filtres, contenu, base64 }) => {
    const fen = BrowserWindow.fromWebContents(evt.sender);
    const { canceled, filePath } = await dialog.showSaveDialog(fen, { defaultPath: nomDefaut, filters: filtres });
    if (canceled || !filePath) return null;
    await fs.writeFile(filePath, base64 ? Buffer.from(contenu, 'base64') : contenu, base64 ? undefined : 'utf8');
    return filePath;
  });

  // Copie d'une figure (PNG en base64) dans le presse-papiers.
  // Depuis Electron 45, le presse-papiers suit l'API web asynchrone (tableau de ClipboardItem).
  ipcMain.handle('presse-papiers:image', async (_evt, base64) => {
    const octets = Buffer.from(String(base64), 'base64');
    if (octets.length < 8 || octets.readUInt32BE(0) !== 0x89504e47) throw new Error('image PNG invalide');
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([octets], { type: 'image/png' }) })]);
    return true;
  });

  ipcMain.handle('fichier:ouvrir', async (evt, { filtres }) => {
    const fen = BrowserWindow.fromWebContents(evt.sender);
    const { canceled, filePaths } = await dialog.showOpenDialog(fen, { properties: ['openFile'], filters: filtres });
    if (canceled || !filePaths.length) return null;
    return { chemin: filePaths[0], texte: await fs.readFile(filePaths[0], 'utf8') };
  });

  const prefTheme = lirePrefs().theme;
  nativeTheme.themeSource = ['system', 'light', 'dark'].includes(prefTheme) ? prefTheme : 'system';
  nativeTheme.on('updated', () => BrowserWindow.getAllWindows().forEach((w) => w.setBackgroundColor(fondFenetre())));

  creerFenetre();
  Menu.setApplicationMenu(menu());
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) creerFenetre(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
