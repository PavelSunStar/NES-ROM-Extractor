import NES from "https://unpkg.com/jsnes@3.1.0/src/nes.js";
import Controller from "https://unpkg.com/jsnes@3.1.0/src/controller.js";
// Эмулятор NES на JSNES 3.1.0 (Apache-2.0, https://github.com/bfirsh/jsnes) — та же версия, что в VGA-NES-Studio.
// ROM не входит в репозиторий: пользователь открывает свой файл,
// он сохраняется в IndexedDB этого браузера и подгружается по умолчанию.
window.Emulator = (() => {
  let nes = null, running = false, raf = null, loadedName = null, romBytes = null;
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

  // --- Звук: как в VGA-NES-Studio (nes-preview.mjs) ---
  // Сэмплы копятся за кадр и планируются кусочками BufferSource.
  let audioCtx = null, gain = null, nextAudio = 0;
  let leftBuf = [], rightBuf = [];
  function onAudioSample(left, right) {
    if (running) { leftBuf.push(left); rightBuf.push(right); }
  }
  function flushAudio() {
    if (!audioCtx || audioCtx.state !== "running" || !leftBuf.length) {
      leftBuf = []; rightBuf = []; return;
    }
    const now = audioCtx.currentTime;
    if (nextAudio - now > 0.18) { leftBuf = []; rightBuf = []; return; }
    const buffer = audioCtx.createBuffer(2, leftBuf.length, nes.opts.sampleRate || audioCtx.sampleRate);
    buffer.copyToChannel(Float32Array.from(leftBuf), 0);
    buffer.copyToChannel(Float32Array.from(rightBuf), 1);
    const node = audioCtx.createBufferSource();
    node.buffer = buffer; node.connect(gain);
    nextAudio = Math.max(nextAudio, now + 0.035);
    node.start(nextAudio); nextAudio += buffer.duration;
    leftBuf = []; rightBuf = [];
  }
  function ensureAudio() {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return 48000;
    if (!audioCtx) {
      audioCtx = new C();
      gain = audioCtx.createGain(); gain.gain.value = 0.65;
      gain.connect(audioCtx.destination);
    }
    if (audioCtx.state !== "running") audioCtx.resume();
    return audioCtx.sampleRate;
  }
  // Браузер разрешает звук только после жеста пользователя
  window.addEventListener("pointerdown", ensureAudio);
  window.addEventListener("keydown", ensureAudio);

  // Цикл с аккумулятором: ровно 60.098 кадра/сек, без рывков от джиттера rAF
  const STEP = 1000 / 60.098;
  let previous = 0, accumulator = 0;
  function loop(t) {
    if (!running) return;
    if (!previous) previous = t;
    accumulator += Math.min(t - previous, 100);
    previous = t;
    let frames = 0;
    while (accumulator >= STEP && frames < 3) {
      nes.frame();
      accumulator -= STEP;
      frames++;
    }
    if (frames === 3) accumulator = 0;
    if (frames) flushAudio();
    raf = requestAnimationFrame(loop);
  }
  function run() {
    previous = 0; accumulator = 0;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(loop);
  }

  function start(name, buf) {
    nes = new NES({ onFrame, onAudioSample, sampleRate: ensureAudio() });
    nes.loadROM(new Uint8Array(buf));
    loadedName = name;
    romBytes = new Uint8Array(buf);
    running = true;
    run();
  }

  const KEYS = {
    ArrowUp: "BUTTON_UP", ArrowDown: "BUTTON_DOWN",
    ArrowLeft: "BUTTON_LEFT", ArrowRight: "BUTTON_RIGHT",
    KeyZ: "BUTTON_B", KeyX: "BUTTON_A",
    Enter: "BUTTON_START", ShiftRight: "BUTTON_SELECT", ShiftLeft: "BUTTON_SELECT",
  };
  const pressed = new Set();
  function releaseAll() {
    if (!nes) return;
    for (const code of pressed) nes.buttonUp(1, Controller[KEYS[code]]);
    pressed.clear();
  }
  for (const [type, method] of [["keydown", "buttonDown"], ["keyup", "buttonUp"]]) {
    window.addEventListener(type, (e) => {
      if (e.code === "Escape") { releaseAll(); return; }
      if (!nes || !KEYS[e.code]) return;
      e.preventDefault();
      if (type === "keydown") pressed.add(e.code); else pressed.delete(e.code);
      nes[method](1, Controller[KEYS[e.code]]);
    });
  }
  // Если окно потеряло фокус, keyup может не прийти — отпускаем всё сами
  window.addEventListener("blur", releaseAll);
  document.addEventListener("visibilitychange", () => { if (document.hidden) releaseAll(); });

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
      if (running) run();
      return running;
    },
    get loadedName() { return loadedName; },
    get romBytes() { return romBytes; },
    snapshotTilemap() {
      if (!nes) return null;
      const ppu = nes.ppu;
      const nt = new Uint8Array(0x1000);
      for (let i = 0; i < 0x1000; i++) nt[i] = ppu.vramMem[ppu.vramMirrorTable[0x2000 + i]];
      const t = ppu.vramTmpAddress;
      return {
        nt, palColors: Uint32Array.from(ppu.palColors),
        bgPatternTable: ppu.f_bgPatternTable,
        scrollX: ((t >> 10) & 1) * 256 + (t & 31) * 8 + ppu.fineX,
        scrollY: ((t >> 11) & 1) * 240 + ((t >> 5) & 31) * 8 + ((t >> 12) & 7),
      };
    },
    snapshotSprites() {
      if (!nes) return null;
      return {
        oam: Uint8Array.from(nes.ppu.spriteMem),
        palColors: Uint32Array.from(nes.ppu.palColors),
        spriteSize: nes.ppu.f_spriteSize,
        spPatternTable: nes.ppu.f_spPatternTable,
      };
    },
    get running() { return running; },
  };
})();

// ROM по умолчанию запускается сама при открытии страницы
window.Emulator.restoreDefault().then((name) => {
  if (!name) return;
  const hint = document.getElementById("dropHint");
  if (hint) hint.style.display = "none";
  document.getElementById("playBtn").textContent = "⏸";
  document.getElementById("projectTree").innerHTML =
    "<li>▦ " + name + "</li><li class='dim'>ROM по умолчанию из этого браузера</li>";
  const logEl = document.getElementById("consoleLog");
  if (logEl) logEl.innerHTML += "<div>Запущена ROM по умолчанию: " + name + "</div>";
});
