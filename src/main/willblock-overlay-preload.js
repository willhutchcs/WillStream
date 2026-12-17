'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('willblockOverlay', {
  toggleOverride: (slotId) => ipcRenderer.invoke('willblock:toggle-override', slotId),
  returnToStream: (slotId) => ipcRenderer.invoke('willblock:return-to-stream', slotId),
  reportWrong: (slotId) => ipcRenderer.invoke('willblock:report-wrong', { slotId }),
  onState: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('willblock:overlay-state', listener);
    return () => ipcRenderer.removeListener('willblock:overlay-state', listener);
  },
  onSampleSaved: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('willblock:sample-saved', listener);
    return () => ipcRenderer.removeListener('willblock:sample-saved', listener);
  },
});
