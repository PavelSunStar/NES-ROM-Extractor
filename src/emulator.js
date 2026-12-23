"use strict";
// Эмулятор NES на JSNES (MIT, https://github.com/bfirsh/jsnes).
// ROM не входит в репозиторий: пользователь открывает свой файл,
// он сохраняется в IndexedDB этого браузера и подгружается по умолчанию.
window.Emulator = (() => {
  let nes = null, running = false, raf = null, loadedName = null;
  const canvas = document.getElementById("screen");
  const ctx = canvas.getContext("2d");
  const image = ctx.createImageData(256, 240);
  const pixels = new Uint32Array(image.data.buffer);

  function onFrame(frameBuffer) {
    for (let i = 0; i < frameBuffer.length; i++) {
      pixels[i] = 0xff000000 | frameBuffer[i];
    }
    ctx.putImageData(image, 0, 0);
  }

  function toBinaryString(buf) {
    const bytes = new Uint8Array(buf);
    let out = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return out;
  }

  // --- IndexedDB: ROM по умолчанию на этом компьютере ---
  function idb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open("nes-rom-extractor", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("roms");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function saveDefault(name, buf) {
    const db = await idb();
    return new Promise((resolve) => {
      const tx = db.transaction("roms", "readwrite");
      tx.objectStore("roms").put({ name, data: buf }, "default");
      tx.oncomplete = resolve;
    });
  }
  async function loadDefault() {
    try {
      const db = await idb();
      return await new Promise((resolve) => {
        const req = db.transaction("roms").objectStore("roms").get("default");
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    } catch { return null; }
  }

  function start(name, buf) {
    nes = new jsnes.NES({ onFrame, onAudioSample: () => {} });
    nes.loadROM(toBinaryString(buf));
    loadedName = name;
    running = true;
    cancelAnimationFrame(raf);
    let last = 0;
    const loop = (t) => {
      if (!running) return;
      if (t - last >= 1000 / 60) { nes.frame(); last = t; }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
  }

  const KEYS = {
    ArrowUp: "BUTTON_UP", ArrowDown: "BUTTON_DOWN",
    ArrowLeft: "BUTTON_LEFT", ArrowRight: "BUTTON_RIGHT",
    KeyZ: "BUTTON_B", KeyX: "BUTTON_A",
    Enter: "BUTTON_START", ShiftRight: "BUTTON_SELECT", ShiftLeft: "BUTTON_SELECT",
  };
  for (const [type, method] of [["keydown", "buttonDown"], ["keyup", "buttonUp"]]) {
    window.addEventListener(type, (e) => {
      if (!nes || !KEYS[e.code]) return;
      e.preventDefault();
      nes[method](1, jsnes.Controller[KEYS[e.code]]);
    });
  }

  return {
    async load(name, buf) {
      start(name, buf);
      await saveDefault(name, buf);
    },
    async restoreDefault() {
      const saved = await loadDefault();
      if (saved) { start(saved.name, saved.data); return saved.name; }
      return null;
    },
    toggle() {
      if (!nes) return false;
      running = !running;
      if (running) {
        let last = 0;
        const loop = (t) => {
          if (!running) return;
          if (t - last >= 1000 / 60) { nes.frame(); last = t; }
          raf = requestAnimationFrame(loop);
        };
        raf = requestAnimationFrame(loop);
      }
      return running;
    },
    get loadedName() { return loadedName; },
    get running() { return running; },
  };
})();
