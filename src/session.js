"use strict";
// Запись сеанса: ввод масками по кадрам + изменения RAM/OAM + хеш RAM.
// Replay с ресета применяет те же маски и сверяет хеши — первое расхождение видно сразу.
(() => {
  const $ = (id) => document.getElementById(id);
  const info = $("sessionInfo");
  let session = null, recording = false, replaying = false;
  let prevRam = null, prevOam = null;

  function hash(bytes) {
    let h = 0x811c9dc5;
    for (const b of bytes) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, "0");
  }
  function diff(prev, cur) {
    const out = [];
    for (let i = 0; i < cur.length; i++) if (prev[i] !== cur[i]) out.push([i, cur[i]]);
    return out;
  }
  const b64 = (bytes) => btoa(String.fromCharCode(...bytes));

  function onFrame(mask) {
    if (!recording || !session) return;
    const ram = Emulator.snapshotRam();
    const oam = Emulator.snapshotSprites()?.oam;
    if (!ram) return;
    if (!prevRam) {
      session.initialRam = b64(ram);
      session.initialOam = oam ? b64(oam) : null;
    }
    session.frames.push({
      input: mask,
      ramHash: hash(ram),
      ramChanges: prevRam ? diff(prevRam, ram) : [],
      oamChanges: prevOam && oam ? diff(prevOam, oam) : [],
    });
    prevRam = ram; prevOam = oam;
    if (session.frames.length % 30 === 0) {
      info.textContent = "● Запись: " + session.frames.length + " кадров (" +
        (session.frames.length / 60).toFixed(1) + " с). Играй, потом «Стоп».";
    }
  }

  function waitEmulator() {
    return new Promise((resolve) => {
      const check = () => window.Emulator ? resolve() : setTimeout(check, 100);
      check();
    });
  }

  waitEmulator().then(() => {
    Emulator.setFrameHook(onFrame);

    $("recordSession").addEventListener("click", () => {
      if (!Emulator.loadedName) { info.textContent = "Сначала открой ROM."; return; }
      session = { format: "nes-session", version: 1, romName: Emulator.loadedName,
        recordedAt: new Date().toISOString(), frames: [] };
      prevRam = null; prevOam = null;
      Emulator.reset();
      recording = true;
      $("recordSession").disabled = true;
      $("stopSession").disabled = false;
      $("replaySession").disabled = true;
      $("exportSession").disabled = true;
      info.textContent = "● Запись с ресета: играй, потом «Стоп».";
    });

    $("stopSession").addEventListener("click", () => {
      recording = false;
      $("recordSession").disabled = false;
      $("stopSession").disabled = true;
      const n = session?.frames.length || 0;
      $("replaySession").disabled = !n;
      $("exportSession").disabled = !n;
      info.textContent = "Записано кадров: " + n + " (" + (n / 60).toFixed(1) +
        " с). Теперь replay проверит детерминированность.";
    });

    $("exportSession").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(session)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "nes-session.json";
      a.click();
      URL.revokeObjectURL(a.href);
    });

    $("replaySession").addEventListener("click", async () => {
      if (!session?.frames.length || replaying) return;
      replaying = true;
      $("replaySession").disabled = true;
      Emulator.reset();
      if (Emulator.running) Emulator.toggle(); // пауза: шагаем вручную
      let divergence = -1;
      for (let i = 0; i < session.frames.length; i++) {
        Emulator.applyMask(session.frames[i].input);
        Emulator.step();
        const ram = Emulator.snapshotRam();
        if (ram && hash(ram) !== session.frames[i].ramHash) { divergence = i; break; }
        if (i % 10 === 9) {
          info.textContent = "▶ Replay: кадр " + (i + 1) + " из " + session.frames.length + "…";
          await new Promise((r) => setTimeout(r, 16));
        }
      }
      Emulator.applyMask(0);
      replaying = false;
      $("replaySession").disabled = false;
      info.textContent = divergence === -1
        ? "✔ Replay сошёлся по всем " + session.frames.length + " кадрам: RAM совпала по хешам."
        : "✘ Расхождение на кадре " + divergence + ": RAM replay не совпала с записью.";
    });
  });
})();
