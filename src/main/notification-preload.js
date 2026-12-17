'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('willstreamNotification', {
  triggerAction: (payload) => ipcRenderer.invoke('notif:action', payload),
  moveHighlight: (payload) => ipcRenderer.invoke('notif:highlight', payload),
  reportHeight: (heightPx) => ipcRenderer.invoke('notif:resize', heightPx),
  onUpdate: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('notif:data', listener);
    return () => ipcRenderer.removeListener('notif:data', listener);
  },
});
