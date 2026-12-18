"use strict";

// All privileged calls are provided by the isolated Electron preload.
if (!window.launcher) document.body.textContent = "Open VirtualRoom Launcher from the desktop application.";
