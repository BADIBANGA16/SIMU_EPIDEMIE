// Pont sécurisé entre l'interface et le processus principal.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  enregistrer: (options) => ipcRenderer.invoke('fichier:enregistrer', options),
  ouvrir: (options) => ipcRenderer.invoke('fichier:ouvrir', options),
  surMenu: (rappel) => ipcRenderer.on('menu', (_evt, action) => rappel(action)),
});
