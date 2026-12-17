'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('willstreamChatOverlay', {
  hideChat: () => ipcRenderer.invoke('chat:set-enabled', false),
  onMessages: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('chat:overlay-data', listener);
    return () => ipcRenderer.removeListener('chat:overlay-data', listener);
  },
});
