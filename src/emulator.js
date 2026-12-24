import NES from "https://unpkg.com/jsnes@3.1.0/src/nes.js";
import Controller from "https://unpkg.com/jsnes@3.1.0/src/controller.js";

// JSNES 3.1.0 (Apache-2.0). No ROM is distributed with the laboratory.
window.Emulator = (() => {
  let nes = null, running = false, raf = null, loadedName = null, romBytes = null, frameNumber = 0;
  const canvas = document.getElementById("screen"), ctx = canvas.getContext("2d");
  const image = ctx.createImageData(256, 240), pixels = new Uint32Array(image.data.buffer);
  const state = () => window.dispatchEvent(new Event("nes:state"));
  function onFrame(frameBuffer) {
    for (let i = 0; i < frameBuffer.length; i++) pixels[i] = 0xff000000 | frameBuffer[i];
    ctx.putImageData(image, 0, 0);
  }

  function idb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open("nes-rom-extractor", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("roms");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error("IndexedDB заблокирована другой вкладкой."));
    });
  }
  async function transaction(mode, action) {
    const db = await idb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction("roms", mode), request = action(tx.objectStore("roms"));
        tx.oncomplete = () => resolve(request.result);
        tx.onerror = () => reject(tx.error || request.error || new Error("Ошибка IndexedDB"));
        tx.onabort = () => reject(tx.error || new Error("Операция IndexedDB отменена"));
      });
    } finally { db.close(); }
  }

  // Existing audio playback: only the loaded ROM is played through JSNES.
  let audioCtx = null, gain = null, nextAudio = 0, leftBuf = [], rightBuf = [];
  const sources = new Set();
  function onAudioSample(left, right) { if (running) { leftBuf.push(left); rightBuf.push(right); } }
  function stopAudio() {
    for (const source of sources) { try { source.stop(); } catch {} }
    sources.clear(); leftBuf = []; rightBuf = []; nextAudio = 0;
  }
  function flushAudio() {
    if (!audioCtx || audioCtx.state !== "running" || !leftBuf.length) { leftBuf = []; rightBuf = []; return; }
    const now = audioCtx.currentTime;
    if (nextAudio - now > 0.18) { leftBuf = []; rightBuf = []; return; }
    const buffer = audioCtx.createBuffer(2, leftBuf.length, nes.opts.sampleRate || audioCtx.sampleRate);
    buffer.copyToChannel(Float32Array.from(leftBuf), 0);
    buffer.copyToChannel(Float32Array.from(rightBuf), 1);
    const node = audioCtx.createBufferSource();
    node.buffer = buffer; node.connect(gain); sources.add(node);
    node.onended = () => sources.delete(node);
    nextAudio = Math.max(nextAudio, now + 0.035);
    node.start(nextAudio); nextAudio += buffer.duration;
    leftBuf = []; rightBuf = [];
  }
  function ensureAudio() {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return 48000;
    try {
      if (!audioCtx) {
        audioCtx = new C(); gain = audioCtx.createGain(); gain.gain.value = 0.65; gain.connect(audioCtx.destination);
      }
      if (audioCtx.state !== "running") audioCtx.resume().catch(() => {});
      return audioCtx.sampleRate;
    } catch { return 48000; }
  }
  window.addEventListener("pointerdown", ensureAudio);
  window.addEventListener("keydown", ensureAudio);

  const STEP = 1000 / 60.098;
  let previous = 0, accumulator = 0;
  const MASK_BITS = { BUTTON_A: 1, BUTTON_B: 2, BUTTON_SELECT: 4, BUTTON_START: 8,
    BUTTON_UP: 16, BUTTON_DOWN: 32, BUTTON_LEFT: 64, BUTTON_RIGHT: 128 };
  let frameHook = null;
  function inputMask() {
    let mask = 0;
    for (const name of activeKeys()) mask |= MASK_BITS[name] || 0;
    return mask;
  }
  function tick() {
    const mask = inputMask();
    nes.frame(); frameNumber++;
    if (frameHook) frameHook(mask);
    window.dispatchEvent(new CustomEvent("nes:frame", { detail: frameNumber }));
  }
  function fail(error) {
    running = false; cancelAnimationFrame(raf); stopAudio(); state();
    const console = document.getElementById("console");
    console.textContent = "Ошибка эмуляции: " + error.message; console.dataset.level = "error";
  }
  function loop(t) {
    if (!running) return;
    if (!previous) previous = t;
    accumulator += Math.min(t - previous, 100); previous = t;
    let frames = 0;
    try {
      while (accumulator >= STEP && frames < 3) { tick(); accumulator -= STEP; frames++; }
      if (frames === 3) accumulator = 0;
      if (frames) { flushAudio(); state(); }
      raf = requestAnimationFrame(loop);
    } catch (error) { fail(error); }
  }
  function run() { previous = 0; accumulator = 0; cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); }
  function start(name, buffer) {
    // Don't discard a previously working emulator if the next ROM is rejected.
    const next = new NES({ onFrame, onAudioSample, sampleRate: ensureAudio() });
    next.loadROM(new Uint8Array(buffer));
    cancelAnimationFrame(raf); stopAudio(); releaseAll();
    nes = next; loadedName = name; romBytes = new Uint8Array(buffer); frameNumber = 0;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    running = true; run(); state();
  }

  const KEYS = {
    ArrowUp: "BUTTON_UP", ArrowDown: "BUTTON_DOWN", ArrowLeft: "BUTTON_LEFT", ArrowRight: "BUTTON_RIGHT",
    KeyZ: "BUTTON_B", KeyX: "BUTTON_A", Enter: "BUTTON_START", ShiftRight: "BUTTON_SELECT", ShiftLeft: "BUTTON_SELECT"
  };
  const names = { BUTTON_UP: "UP", BUTTON_DOWN: "DOWN", BUTTON_LEFT: "LEFT", BUTTON_RIGHT: "RIGHT", BUTTON_A: "A", BUTTON_B: "B", BUTTON_START: "START", BUTTON_SELECT: "SELECT" };
  const held = new Map();
  function activeKeys() { return new Set([...held.values()].map(code => KEYS[code])); }
  function setKey(code, down, source = "keyboard:" + code) {
    if (!nes || !KEYS[code]) return;
    const before = activeKeys();
    if (down) held.set(source, code); else held.delete(source);
    const after = activeKeys();
    for (const name of before) if (!after.has(name)) nes.buttonUp(1, Controller[name]);
    for (const name of after) if (!before.has(name)) nes.buttonDown(1, Controller[name]);
    state();
  }
  function releaseAll() {
    const before = activeKeys(); held.clear();
    if (nes) for (const name of before) nes.buttonUp(1, Controller[name]);
    state();
  }
  const editing = e => !!e.target?.closest?.("input, textarea, select, button, summary, [contenteditable], [role=tab], a");
  window.addEventListener("keydown", e => {
    if (e.code === "Escape") { releaseAll(); return; }
    if (!nes || !KEYS[e.code] || e.defaultPrevented || editing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    // Prevent browser scrolling for held direction keys as well as the first press.
    e.preventDefault();
    if (!e.repeat) setKey(e.code, true);
  });
  window.addEventListener("keyup", e => {
    if (!held.has("keyboard:" + e.code)) return;
    if (!editing(e)) e.preventDefault();
    setKey(e.code, false);
  });
  window.addEventListener("blur", releaseAll);
  document.addEventListener("visibilitychange", () => { if (document.hidden) releaseAll(); });

  function patternSnapshot() {
    const ppu = nes.ppu;
    if (!ppu?.vramMem) return null;
    return Uint8Array.from(ppu.vramMem.slice(0, 0x2000));
  }
  function paletteSnapshot() {
    const ppu = nes.ppu;
    // JSNES exposes converted colors; tolerate separate palette arrays in its PPU.
    if (ppu.palColors?.length >= 32) return Uint32Array.from(ppu.palColors).slice(0, 32);
    if (ppu.imgPalette?.length >= 16 && ppu.sprPalette?.length >= 16) return Uint32Array.from([...ppu.imgPalette, ...ppu.sprPalette]);
    return null;
  }

  return {
    load: start,
    saveDefault: (name, data) => transaction("readwrite", store => store.put({ name, data }, "default")),
    readDefault: () => transaction("readonly", store => store.get("default")),
    forgetDefault: () => transaction("readwrite", store => store.delete("default")),
    reset() { if (nes) start(loadedName, romBytes.slice().buffer); },
    toggle() {
      if (!nes) return false;
      running = !running; if (running) { ensureAudio(); run(); } else { cancelAnimationFrame(raf); stopAudio(); }
      state(); return running;
    },
    step() {
      if (!nes || running) return false;
      try { tick(); state(); return true; } catch (error) { fail(error); return false; }
    },
    setKey, isPressed: code => activeKeys().has(KEYS[code]),
    inputMask,
    setFrameHook(fn) { frameHook = fn; },
    applyMask(mask) {
      if (!nes) return;
      held.clear();
      for (const [name, bit] of Object.entries(MASK_BITS)) {
        if (mask & bit) nes.buttonDown(1, Controller[name]); else nes.buttonUp(1, Controller[name]);
      }
      // Маска replay должна быть видна inputMask() в tick()
      for (const [code, name] of Object.entries(KEYS)) {
        if (mask & MASK_BITS[name]) held.set("replay:" + code, code);
      }
      state();
    },
    get loadedName() { return loadedName; },
    get romBytes() { return romBytes; },
    get running() { return running; },
    get frameNumber() { return frameNumber; },
    get inputLabel() { return [...activeKeys()].map(k => names[k]).join("+") || "NONE"; },
    snapshotRam() {
      if (!nes?.cpu?.mem) return null;
      return Uint8Array.from(nes.cpu.mem.slice(0, 0x800));
    },
    snapshotPatterns() {
      if (!nes) return null;
      const chr = patternSnapshot(), palColors = paletteSnapshot();
      return chr && palColors ? { chr, palColors, frame: frameNumber } : null;
    },
    snapshotTilemap() {
      if (!nes) return null;
      const ppu = nes.ppu, pattern = this.snapshotPatterns();
      if (!pattern) return null;
      const nt = new Uint8Array(0x1000);
      for (let i = 0; i < 0x1000; i++) nt[i] = ppu.vramMem[ppu.vramMirrorTable[0x2000 + i]];
      const t = ppu.vramTmpAddress;
      return { ...pattern, nt, bgPatternTable: ppu.f_bgPatternTable,
        scrollX: ((t >> 10) & 1) * 256 + (t & 31) * 8 + ppu.fineX,
        scrollY: ((t >> 11) & 1) * 240 + ((t >> 5) & 31) * 8 + ((t >> 12) & 7) };
    },
    snapshotSprites() {
      if (!nes) return null;
      const pattern = this.snapshotPatterns();
      if (!pattern) return null;
      return { ...pattern, oam: Uint8Array.from(nes.ppu.spriteMem), spriteSize: nes.ppu.f_spriteSize, spPatternTable: nes.ppu.f_spPatternTable };
    }
  };
})();
