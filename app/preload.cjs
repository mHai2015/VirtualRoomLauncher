"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("launcher", {
  ready: () => ipcRenderer.invoke("room:ready"),
  state: () => ipcRenderer.invoke("room:state"),
  action: (name, id = "", value = null) => ipcRenderer.invoke("room:action", name, id, value)
});
