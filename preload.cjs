// Pont sécurisé entre l'interface et le processus principal.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  enregistrer: (options) => ipcRenderer.invoke('fichier:enregistrer', options),
  ouvrir: (options) => ipcRenderer.invoke('fichier:ouvrir', options),
  copierImage: (base64) => ipcRenderer.invoke('presse-papiers:image', base64),
  surMenu: (rappel) => ipcRenderer.on('menu', (_evt, action) => rappel(action)),
});
