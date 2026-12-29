(function () {
  const KEY = {
    RIGHT: 0xae, LEFT: 0xac, UP: 0xad, DOWN: 0xaf,
    STRAFE_L: 0xa0, STRAFE_R: 0xa1,
    USE: 0xa2, FIRE: 0xa3,
    ESC: 27, ENTER: 13, TAB: 9, BACKSPACE: 0x7f,
    RSHIFT: 0xb6, RALT: 0xb8,
  };

  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d", { alpha: false });
  const frameCanvas = document.createElement("canvas");
  frameCanvas.width = 320;
  frameCanvas.height = 200;
  const frameCtx = frameCanvas.getContext("2d", { alpha: false });
  const statusEl = document.getElementById("status");
  const overlay = document.getElementById("overlay");
  const overlayCopy = document.getElementById("overlay-copy");
  const errorEl = document.getElementById("error");
  const playBtn = document.getElementById("play-btn");
  const freedoomBtn = document.getElementById("freedoom-btn");
  const wadInput = document.getElementById("wad-input");

  const held = new Set();
  const touchHeld = new Set();
  let module = null;
  let running = false;
  let lastTic = -1;
  let timeOffset = 0;
  let weaponIndex = 2;
  let controllerActive = false;
  let menuOpen = false;
  let image = frameCtx.createImageData(320, 200);
  let pixels = new Uint32Array(image.data.buffer);
  let syncTimer = 0;

  function showError(message) {
    errorEl.style.display = "block";
    errorEl.textContent = message;
    overlay.classList.remove("hidden");
  }

  function setStatus(text, ready) {
    statusEl.textContent = text;
    statusEl.classList.toggle("ready", !!ready);
  }

  function keyDown(code) {
    if (!module || held.has(code)) return;
    held.add(code);
    module._dg_key(1, code);
  }

  function keyUp(code) {
    if (!module || !held.has(code)) return;
    held.delete(code);
    module._dg_key(0, code);
  }

  function tapKey(code) {
    keyDown(code);
    setTimeout(function () { keyUp(code); }, 60);
  }

  function releaseAll() {
    Array.from(held).forEach(keyUp);
    touchHeld.clear();
  }

  function syncKeys(next) {
    const wanted = new Set(next);
    held.forEach(function (code) {
      if (!wanted.has(code) && !touchHeld.has(code) && !keyboardHeld.has(code) && !padHeld.has(code)) {
        keyUp(code);
      }
    });
  }

  const keyboardHeld = new Set();
  const padHeld = new Set();

  function refreshHeld() {
    const wanted = new Set();
    touchHeld.forEach(function (c) { wanted.add(c); });
    keyboardHeld.forEach(function (c) { wanted.add(c); });
    padHeld.forEach(function (c) { wanted.add(c); });
    Array.from(held).forEach(function (code) {
      if (!wanted.has(code)) keyUp(code);
    });
    wanted.forEach(function (code) { keyDown(code); });
  }

  function cycleWeapon(dir) {
    weaponIndex += dir;
    if (weaponIndex < 1) weaponIndex = 7;
    if (weaponIndex > 7) weaponIndex = 1;
    tapKey(48 + weaponIndex);
  }

  // --- persistence for a user-supplied WAD ---
  function openDb() {
    return new Promise(function (resolve, reject) {
      const req = indexedDB.open("pocket-doom", 1);
      req.onupgradeneeded = function () {
        req.result.createObjectStore("files");
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  async function idbSet(key, value) {
    const db = await openDb();
    return new Promise(function (resolve, reject) {
      const tx = db.transaction("files", "readwrite");
      tx.objectStore("files").put(value, key);
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error); };
    });
  }

  async function idbGet(key) {
    const db = await openDb();
    return new Promise(function (resolve, reject) {
      const tx = db.transaction("files", "readonly");
      const req = tx.objectStore("files").get(key);
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  async function idbDel(key) {
    const db = await openDb();
    return new Promise(function (resolve, reject) {
      const tx = db.transaction("files", "readwrite");
      tx.objectStore("files").delete(key);
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error); };
    });
  }

  function looksLikeWad(bytes) {
    if (!bytes || bytes.length < 12) return false;
    const id = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    return id === "IWAD" || id === "PWAD";
  }

  async function loadActiveWad() {
    const custom = await idbGet("custom-wad");
    if (custom && custom.bytes && looksLikeWad(new Uint8Array(custom.bytes))) {
      freedoomBtn.hidden = false;
      overlayCopy.textContent = "Using " + (custom.name || "your WAD") + " from this device. The file is not uploaded.";
      return { name: custom.name || "custom.wad", bytes: new Uint8Array(custom.bytes), custom: true };
    }
    const response = await fetch(assetUrl("game/freedoom1.wad"));
    if (!response.ok) throw new Error("Could not load Freedoom data.");
    const buffer = await response.arrayBuffer();
    return { name: "freedoom1.wad", bytes: new Uint8Array(buffer), custom: false };
  }

  function ensureDir(fs, dir) {
    const parts = dir.split("/").filter(Boolean);
    let current = "";
    parts.forEach(function (part) {
      current += "/" + part;
      try { fs.mkdir(current); } catch (e) {}
    });
  }

  function collectSaveFiles(fs) {
    const out = {};
    function walk(dir) {
      let entries = [];
      try { entries = fs.readdir(dir); } catch (e) { return; }
      entries.forEach(function (name) {
        if (name === "." || name === "..") return;
        const path = (dir === "/" ? "" : dir) + "/" + name;
        let stat;
        try { stat = fs.stat(path); } catch (e) { return; }
        if (fs.isDir(stat.mode)) walk(path);
        else if (/\.(dsg|cfg)$/i.test(name) || path.indexOf(".savegame") !== -1) {
          out[path] = fs.readFile(path);
        }
      });
    }
    walk("/");
    return out;
  }

  function persistSaves() {
    if (!module || !module.FS) return;
    const files = collectSaveFiles(module.FS);
    const stored = {};
    Object.keys(files).forEach(function (path) {
      stored[path] = files[path].buffer.slice(files[path].byteOffset, files[path].byteOffset + files[path].byteLength);
    });
    idbSet("saves", stored).catch(function (err) {
      console.warn("Save sync failed", err);
    });
  }

  function syncCanvasSize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const w = Math.max(320, Math.round(rect.width * dpr));
    const h = Math.max(200, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }

  function drawFrame(ptr) {
    if (!module || !module.HEAPU8) return;
    const heap = module.HEAPU8;
    const src = new Uint32Array(heap.buffer, ptr, 320 * 200);
    for (let i = 0; i < 320 * 200; i++) {
      const p = src[i];
      pixels[i] = 0xff000000 | ((p & 0xff) << 16) | (p & 0xff00) | ((p >>> 16) & 0xff);
    }
    frameCtx.putImageData(image, 0, 0);
    syncCanvasSize();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(frameCanvas, 0, 0, canvas.width, canvas.height);
  }

  function gameNow() {
    return performance.now() - timeOffset;
  }

  function tickLoop() {
    if (!running || !module) return;
    requestAnimationFrame(tickLoop);
    pollGamepad();
    updateMenuFlag();
    const tic = Math.floor(gameNow() / (1000 / 35));
    if (tic === lastTic) return;
    lastTic = tic;
    try {
      module._doomgeneric_Tick();
    } catch (err) {
      running = false;
      showError("The game stopped: " + (err && err.message ? err.message : err));
    }
  }

  function updateMenuFlag() {
    if (!module || !module._dg_menu_active) return;
    const open = !!module._dg_menu_active();
    if (open !== menuOpen) {
      menuOpen = open;
      document.body.classList.toggle("menu-open", menuOpen);
      releaseTouchControls();
    }
  }

  async function startEngine() {
    if (module) return;
    setStatus("Loading game…", false);
    const wad = await loadActiveWad();
    const saved = (await idbGet("saves")) || {};
    window.DoomAudio.unlock();

    const boot = {
      wad: wad.bytes,
      saves: saved,
    };

    const moduleConfig = {
      locateFile: function (path) { return assetUrl("engine/" + path); },
      arguments: ["-iwad", "/game.wad"],
      print: function () {},
      printErr: function (text) { console.warn(text); },
      dgNow: gameNow,
      dgDraw: function (ptr) { drawFrame(ptr); },
      getModule: function () { return module; },
      preRun: [function (mod) {
        module = mod;
        mod.FS.writeFile("/game.wad", boot.wad);
        Object.keys(boot.saves).forEach(function (path) {
          const slash = path.lastIndexOf("/");
          if (slash > 0) ensureDir(mod.FS, path.slice(0, slash));
          mod.FS.writeFile(path, new Uint8Array(boot.saves[path]));
        });
      }],
    };
    window.DoomAudio.attach(moduleConfig);

    module = await createDoomModule(moduleConfig);
    // main() already ran doomgeneric_Create during module startup.
    running = true;
    lastTic = -1;
    tickLoop();
    syncTimer = setInterval(persistSaves, 4000);
    overlay.classList.add("hidden");
    setStatus(navigator.onLine ? "Playing" : "Offline", !navigator.onLine);
    if (window.PocketDoomOfflineReady) {
      setStatus("Ready for offline play", true);
    }
  }

  // IDBFS is inside the emscripten module, not a global. Patch preRun to use Module.FS.
  // The factory exposes FS on the module object after init, but preRun runs before the
  // returned promise resolves. Emscripten calls preRun with the module, and FS is also
  // assigned onto that module before preRun. We mount using mod.FS.

  async function beginPlay() {
    playBtn.disabled = true;
    errorEl.style.display = "none";
    try {
      window.DoomAudio.unlock();
      await startEngine();
    } catch (err) {
      playBtn.disabled = false;
      showError(err && err.message ? err.message : String(err));
    }
  }

  playBtn.addEventListener("click", beginPlay);

  wadInput.addEventListener("change", async function () {
    const file = wadInput.files && wadInput.files[0];
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      if (!looksLikeWad(bytes)) throw new Error("That file is not a Doom WAD.");
      await idbSet("custom-wad", { name: file.name, bytes: buffer });
      location.reload();
    } catch (err) {
      showError(err && err.message ? err.message : String(err));
    }
  });

  freedoomBtn.addEventListener("click", async function () {
    await idbDel("custom-wad");
    location.reload();
  });

  // --- keyboard ---
  const KEYMAP = {
    ArrowLeft: KEY.LEFT, ArrowRight: KEY.RIGHT, ArrowUp: KEY.UP, ArrowDown: KEY.DOWN,
    KeyA: KEY.LEFT, KeyD: KEY.RIGHT, KeyW: KEY.UP, KeyS: KEY.DOWN,
    ControlLeft: KEY.FIRE, ControlRight: KEY.FIRE,
    Space: KEY.USE,
    ShiftLeft: KEY.RSHIFT, ShiftRight: KEY.RSHIFT,
    AltLeft: KEY.RALT, AltRight: KEY.RALT,
    Escape: KEY.ESC, Enter: KEY.ENTER, Tab: KEY.TAB, Backspace: KEY.BACKSPACE,
    Comma: KEY.STRAFE_L, Period: KEY.STRAFE_R,
  };

  function doomKeyFromEvent(e) {
    if (KEYMAP[e.code]) return KEYMAP[e.code];
    if (e.code.startsWith("Digit") && e.code.length === 6) return e.code.charCodeAt(5);
    if (e.key && e.key.length === 1) {
      const c = e.key.toLowerCase().charCodeAt(0);
      if (c >= 32 && c < 127) return c;
    }
    if (e.code.startsWith("F") && e.code.length <= 3) {
      const n = Number(e.code.slice(1));
      if (n >= 1 && n <= 12) return n === 11 ? 0xd7 : n === 12 ? 0xd8 : 0x80 + 0x3a + n;
    }
    return 0;
  }

  window.addEventListener("keydown", function (e) {
    if (e.repeat) {
      if (["Tab", "Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) e.preventDefault();
      return;
    }
    const code = doomKeyFromEvent(e);
    if (!code) return;
    if (overlay.classList.contains("hidden")) e.preventDefault();
    keyboardHeld.add(code);
    refreshHeld();
  });

  window.addEventListener("keyup", function (e) {
    const code = doomKeyFromEvent(e);
    if (!code) return;
    keyboardHeld.delete(code);
    refreshHeld();
  });

  // --- touch sticks and buttons ---
  const sticks = {
    move: { id: null, cx: 0, cy: 0, knob: document.getElementById("move-knob") },
    look: { id: null, cx: 0, cy: 0, knob: document.getElementById("look-knob") },
  };

  function releaseTouchControls() {
    touchHeld.clear();
    sticks.move.id = null;
    sticks.look.id = null;
    sticks.move.knob.style.transform = "translate(0px, 0px)";
    sticks.look.knob.style.transform = "translate(0px, 0px)";
    refreshHeld();
  }

  function setStickVisual(stick, dx, dy) {
    const max = 42;
    const len = Math.hypot(dx, dy) || 1;
    const scale = Math.min(1, max / len);
    stick.knob.style.transform = "translate(" + (dx * scale) + "px, " + (dy * scale) + "px)";
  }

  function applyMoveStick(dx, dy) {
    const dead = 16;
    const codes = [];
    if (menuOpen) {
      if (dy < -dead) codes.push(KEY.UP);
      if (dy > dead) codes.push(KEY.DOWN);
      if (dx < -dead) codes.push(KEY.LEFT);
      if (dx > dead) codes.push(KEY.RIGHT);
    } else {
      if (dy < -dead) codes.push(KEY.UP);
      if (dy > dead) codes.push(KEY.DOWN);
      if (dx < -dead) codes.push(KEY.STRAFE_L);
      if (dx > dead) codes.push(KEY.STRAFE_R);
    }
    ["move-up", "move-down", "move-left", "move-right"].forEach(function () {});
    // Replace previous stick codes by rebuilding touchHeld from buttons + sticks.
    stickCodes.move = codes;
    rebuildTouchHeld();
  }

  function applyLookStick(dx, dy) {
    const dead = 14;
    const codes = [];
    if (menuOpen) {
      if (dx < -dead) codes.push(KEY.LEFT);
      if (dx > dead) codes.push(KEY.RIGHT);
      if (dy < -dead) codes.push(KEY.UP);
      if (dy > dead) codes.push(KEY.DOWN);
    } else {
      if (dx < -dead) codes.push(KEY.LEFT);
      if (dx > dead) codes.push(KEY.RIGHT);
    }
    stickCodes.look = codes;
    rebuildTouchHeld();
  }

  const stickCodes = { move: [], look: [] };
  const buttonCodes = new Set();

  function rebuildTouchHeld() {
    touchHeld.clear();
    stickCodes.move.forEach(function (c) { touchHeld.add(c); });
    stickCodes.look.forEach(function (c) { touchHeld.add(c); });
    buttonCodes.forEach(function (c) { touchHeld.add(c); });
    refreshHeld();
  }

  function bindStick(zone, name) {
    zone.addEventListener("pointerdown", function (e) {
      e.preventDefault();
      try { zone.setPointerCapture(e.pointerId); } catch (err) {}
      const rect = zone.getBoundingClientRect();
      sticks[name].id = e.pointerId;
      sticks[name].cx = rect.left + rect.width / 2;
      sticks[name].cy = rect.top + rect.height / 2;
      const dx = e.clientX - sticks[name].cx;
      const dy = e.clientY - sticks[name].cy;
      setStickVisual(sticks[name], dx, dy);
      if (name === "move") applyMoveStick(dx, dy);
      else applyLookStick(dx, dy);
      noteTouch();
    });
    zone.addEventListener("pointermove", function (e) {
      if (sticks[name].id !== e.pointerId) return;
      e.preventDefault();
      const dx = e.clientX - sticks[name].cx;
      const dy = e.clientY - sticks[name].cy;
      setStickVisual(sticks[name], dx, dy);
      if (name === "move") applyMoveStick(dx, dy);
      else applyLookStick(dx, dy);
    });
    function end(e) {
      if (sticks[name].id !== e.pointerId) return;
      sticks[name].id = null;
      setStickVisual(sticks[name], 0, 0);
      stickCodes[name] = [];
      rebuildTouchHeld();
    }
    zone.addEventListener("pointerup", end);
    zone.addEventListener("pointercancel", end);
  }

  bindStick(document.getElementById("move-zone"), "move");
  bindStick(document.getElementById("look-zone"), "look");

  const HOLD = {
    fire: KEY.FIRE,
    use: KEY.USE,
    run: KEY.RSHIFT,
    "menu-up": KEY.UP,
    "menu-down": KEY.DOWN,
    "menu-left": KEY.LEFT,
    "menu-right": KEY.RIGHT,
  };

  document.querySelectorAll("[data-hold]").forEach(function (btn) {
    const action = btn.getAttribute("data-hold");
    function down(e) {
      e.preventDefault();
      btn.classList.add("held");
      buttonCodes.add(HOLD[action]);
      rebuildTouchHeld();
      noteTouch();
    }
    function up(e) {
      e.preventDefault();
      btn.classList.remove("held");
      buttonCodes.delete(HOLD[action]);
      rebuildTouchHeld();
    }
    btn.addEventListener("pointerdown", down);
    btn.addEventListener("pointerup", up);
    btn.addEventListener("pointercancel", up);
    btn.addEventListener("pointerleave", function (e) {
      if (btn.classList.contains("held")) up(e);
    });
  });

  document.querySelectorAll("[data-tap]").forEach(function (btn) {
    btn.addEventListener("pointerdown", function (e) {
      e.preventDefault();
      noteTouch();
      const action = btn.getAttribute("data-tap");
      if (action === "weapon") cycleWeapon(1);
      else if (action === "prevweapon") cycleWeapon(-1);
      else if (action === "map") tapKey(KEY.TAB);
      else if (action === "menu") tapKey(KEY.ESC);
      else if (action === "enter") tapKey(KEY.ENTER);
      else if (action === "back") tapKey(menuOpen ? KEY.ESC : KEY.BACKSPACE);
    });
  });

  function noteTouch() {
    if (controllerActive) {
      controllerActive = false;
      document.body.classList.remove("controller-active");
    }
  }

  // --- gamepad ---
  const padPrev = {};

  function pollGamepad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let pad = null;
    for (let i = 0; i < pads.length; i++) {
      if (pads[i]) { pad = pads[i]; break; }
    }
    if (!pad) {
      if (padHeld.size) {
        padHeld.clear();
        refreshHeld();
      }
      return;
    }

    const ax = pad.axes[0] || 0;
    const ay = pad.axes[1] || 0;
    const rx = pad.axes[2] || 0;
    const dead = 0.35;
    const next = new Set();
    const pressed = function (i) { return pad.buttons[i] && pad.buttons[i].pressed; };

    const activeNow = Math.abs(ax) > dead || Math.abs(ay) > dead || Math.abs(rx) > dead ||
      pad.buttons.some(function (b) { return b.pressed; });
    if (activeNow && !controllerActive) {
      controllerActive = true;
      document.body.classList.add("controller-active");
      releaseTouchControls();
    }

    updateMenuFlag();

    if (menuOpen) {
      if (ay < -dead || pressed(12)) next.add(KEY.UP);
      if (ay > dead || pressed(13)) next.add(KEY.DOWN);
      if (ax < -dead || pressed(14)) next.add(KEY.LEFT);
      if (ax > dead || pressed(15)) next.add(KEY.RIGHT);
      if (pressed(0)) next.add(KEY.ENTER);
      if (pressed(1)) next.add(KEY.ESC);
      if (pressed(9)) next.add(KEY.ESC);
    } else {
      if (ay < -dead) next.add(KEY.UP);
      if (ay > dead) next.add(KEY.DOWN);
      if (ax < -dead) next.add(KEY.STRAFE_L);
      if (ax > dead) next.add(KEY.STRAFE_R);
      if (rx < -dead || pressed(14)) next.add(KEY.LEFT);
      if (rx > dead || pressed(15)) next.add(KEY.RIGHT);
      if (pressed(12)) next.add(KEY.UP);
      if (pressed(13)) next.add(KEY.DOWN);
      if (pressed(7) || pressed(5)) next.add(KEY.FIRE);
      if (pressed(0)) next.add(KEY.USE);
      if (pressed(6) || pressed(4)) next.add(KEY.RSHIFT);
      if (pressed(9)) next.add(KEY.ESC);
      if (pressed(8)) next.add(KEY.TAB);

      const weaponNext = pressed(2) || pressed(3);
      const weaponPrev = pressed(1);
      if (weaponNext && !padPrev.weaponNext) cycleWeapon(1);
      if (weaponPrev && !padPrev.weaponPrev) cycleWeapon(-1);
      padPrev.weaponNext = weaponNext;
      padPrev.weaponPrev = weaponPrev;
    }

    padHeld.clear();
    next.forEach(function (c) { padHeld.add(c); });
    refreshHeld();
  }

  function restoreStatus() {
    if (window.PocketDoomOfflineReady) setStatus(navigator.onLine ? "Ready for offline play" : "Offline — ready to play", true);
    else setStatus(running ? "Playing" : "Caching for offline play…", false);
  }

  window.addEventListener("gamepadconnected", function () {
    setStatus("Controller connected", true);
    setTimeout(restoreStatus, 1800);
  });
  window.addEventListener("gamepaddisconnected", function () {
    controllerActive = false;
    document.body.classList.remove("controller-active");
    padHeld.clear();
    refreshHeld();
    setStatus("Controller disconnected", false);
    setTimeout(restoreStatus, 1800);
  });

  // Resolve every asset against the folder that contains this page, so a
  // GitHub Pages subpath such as /pocket-doom/ still finds the engine and WAD.
  function appRootUrl() {
    const url = new URL(location.href);
    let path = url.pathname;
    const last = path.split("/").pop();
    if (!path.endsWith("/")) {
      if (last && last.indexOf(".") !== -1) path = path.slice(0, path.lastIndexOf("/") + 1);
      else path += "/";
    }
    url.pathname = path;
    url.search = "";
    url.hash = "";
    return url;
  }

  const APP_ROOT = appRootUrl();

  function assetUrl(path) {
    return new URL(path, APP_ROOT).href;
  }

  // --- layout, viewport, gestures ---
  function fitViewport() {
    const h = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    document.documentElement.style.setProperty("--vh", h + "px");
    canvas.style.width = "";
    canvas.style.height = "";

    const landscape = window.matchMedia("(orientation: landscape)").matches;
    if (landscape) {
      const app = document.getElementById("app");
      const styles = getComputedStyle(app);
      const padX = parseFloat(styles.paddingLeft) + parseFloat(styles.paddingRight);
      const padY = parseFloat(styles.paddingTop) + parseFloat(styles.paddingBottom);
      const contentW = Math.max(240, app.clientWidth - padX);
      const contentH = Math.max(160, app.clientHeight - padY);
      const topbar = document.getElementById("topbar").getBoundingClientRect().height;
      const availH = Math.max(140, contentH - topbar);
      const minLeft = 108;
      const minRight = 168;
      let gameH = availH;
      let gameW = gameH * 4 / 3;
      let left = (contentW - gameW) / 2;
      let right = left;
      if (left < minLeft || right < minRight) {
        left = minLeft;
        right = minRight;
        gameW = Math.max(160, contentW - left - right);
        gameH = gameW * 3 / 4;
        if (gameH > availH) {
          gameH = availH;
          gameW = gameH * 4 / 3;
          const leftover = Math.max(0, contentW - gameW);
          left = Math.max(100, leftover * 0.4);
          right = Math.max(148, leftover - left);
        }
      }
      // Keep the 4:3 view inside the center column even if the rails take the leftover.
      const center = Math.max(160, contentW - left - right);
      if (gameW > center) {
        gameW = center;
        gameH = gameW * 3 / 4;
      }
      if (gameH > availH) {
        gameH = availH;
        gameW = gameH * 4 / 3;
      }
      document.documentElement.style.setProperty("--left-rail", Math.floor(left) + "px");
      document.documentElement.style.setProperty("--right-rail", Math.floor(right) + "px");
      canvas.style.width = Math.floor(gameW) + "px";
      canvas.style.height = Math.floor(gameH) + "px";
    }

    syncCanvasSize();
  }

  window.addEventListener("resize", fitViewport);
  window.addEventListener("orientationchange", function () {
    setTimeout(fitViewport, 50);
    setTimeout(fitViewport, 250);
  });
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", fitViewport);
  }
  fitViewport();

  ["gesturestart", "gesturechange", "gestureend"].forEach(function (name) {
    document.addEventListener(name, function (e) { e.preventDefault(); }, { passive: false });
  });
  document.addEventListener("touchmove", function (e) {
    if (e.target.closest && e.target.closest("#overlay")) return;
    e.preventDefault();
  }, { passive: false });
  document.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  document.addEventListener("dblclick", function (e) { e.preventDefault(); });

  window.addEventListener("pagehide", persistSaves);
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") persistSaves();
  });

  // --- service worker / offline ---
  window.PocketDoomOfflineReady = false;

  function markOfflineReady() {
    window.PocketDoomOfflineReady = true;
    setStatus("Ready for offline play", true);
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register(assetUrl("sw.js"), { scope: APP_ROOT.pathname }).then(function (reg) {
      function check() {
        if (navigator.serviceWorker.controller) {
          caches.open("pocket-doom-v6").then(function (cache) {
            cache.keys().then(function (keys) {
              if (keys.length >= 8) markOfflineReady();
            });
          });
        }
      }
      navigator.serviceWorker.ready.then(check);
      navigator.serviceWorker.addEventListener("controllerchange", check);
      if (reg.active && !navigator.serviceWorker.controller) {
        // First visit: wait until the worker claims the page and finishes caching.
      }
    }).catch(function (err) {
      setStatus("Offline cache unavailable", false);
      console.warn(err);
    });

    navigator.serviceWorker.addEventListener("message", function (event) {
      if (event.data && event.data.type === "offline-ready") markOfflineReady();
    });
  } else {
    setStatus("Offline play needs a service worker", false);
  }

  window.addEventListener("online", function () {
    if (window.PocketDoomOfflineReady) setStatus("Ready for offline play", true);
  });
  window.addEventListener("offline", function () {
    setStatus(window.PocketDoomOfflineReady ? "Offline — ready to play" : "Offline", true);
  });

  // If a custom WAD is already stored, say so on the start card.
  idbGet("custom-wad").then(function (custom) {
    if (custom && custom.name) {
      freedoomBtn.hidden = false;
      overlayCopy.textContent = "Ready to play " + custom.name + " from this device. The file stays local.";
    }
  }).catch(function () {});

  // Expose a small hook for browser verification.
  window.PocketDoom = {
    keyDown: keyDown,
    keyUp: keyUp,
    tapKey: tapKey,
    isRunning: function () { return running; },
    menuOpen: function () { return menuOpen; },
    injectPad: function (partial) {
      window.__fakePad = partial;
    },
  };

  // Allow tests to feed a fake standard gamepad.
  const nativeGetGamepads = navigator.getGamepads ? navigator.getGamepads.bind(navigator) : null;
  navigator.getGamepads = function () {
    if (window.__fakePad) return [window.__fakePad];
    return nativeGetGamepads ? nativeGetGamepads() : [];
  };
})();
