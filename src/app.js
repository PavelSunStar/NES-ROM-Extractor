"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const el = (tag, text, cls) => { const node = document.createElement(tag); if (text != null) node.textContent = text; if (cls) node.className = cls; return node; };
  const report = (message, level = "") => { $("console").textContent = message; $("console").dataset.level = level; };
  const hex = (n, width = 2) => "$" + n.toString(16).toUpperCase().padStart(width, "0");
  let romHash = null, loading = false, notes = [], shotA = null, shotB = null, noteFrame = null;
  let storageWarning = false;

  function parseRom(buffer) {
    const b = new Uint8Array(buffer);
    if (b.length < 16 || b[0] !== 0x4e || b[1] !== 0x45 || b[2] !== 0x53 || b[3] !== 0x1a) throw new Error("Нет корректного заголовка iNES.");
    if ((b[7] & 12) === 8) throw new Error("Формат NES 2.0 пока не поддерживается лабораторией.");
    const prg = b[4] * 16384, chr = b[5] * 8192, trainer = b[6] & 4 ? 512 : 0;
    if (!prg || b.length < 16 + trainer + prg + chr) throw new Error("ROM повреждена или обрезана.");
    return { prg, chr, trainer, mapper: (b[6] >> 4) | (b[7] & 0xf0),
      mirroring: b[6] & 8 ? "four-screen" : b[6] & 1 ? "vertical" : "horizontal" };
  }

  function navigate(tab) {
    if (!$("tab-" + tab)) return;
    document.querySelectorAll(".tab").forEach(button => {
      const active = button.dataset.tab === tab;
      button.classList.toggle("active", active);
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
    });
    document.querySelectorAll(".tab-page").forEach(page => { page.hidden = page.id !== "tab-" + tab; });
    window.dispatchEvent(new CustomEvent("nes:tab", { detail: tab }));
  }
  function focusGame() {
    if (window.Emulator?.loadedName) $("screen").focus({ preventScroll: true });
  }
  const screenSizeKey = "nes-extractor:screen-size";
  const sizeButtons = [...document.querySelectorAll("[data-screen-size]")];
  function setScreenSize(size, save = true) {
    if (!["compact", "large", "max"].includes(size)) size = "large";
    $("workspace").dataset.emulatorSize = size;
    sizeButtons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.screenSize === size)));
    if (save) {
      try { localStorage.setItem(screenSizeKey, size); } catch {}
    }
  }
  let savedScreenSize = "large";
  try { savedScreenSize = localStorage.getItem(screenSizeKey) || "large"; } catch {}
  setScreenSize(savedScreenSize, false);
  sizeButtons.forEach(button => button.addEventListener("click", e => {
    setScreenSize(button.dataset.screenSize);
    if (e.detail > 0) focusGame();
  }));
  $("toolsTabs").addEventListener("click", e => {
    const button = e.target.closest("[data-tab]");
    if (!button) return;
    navigate(button.dataset.tab);
    // Pointer navigation should leave the game keyboard active. Keyboard-only
    // navigation retains focus in the tablist for accessible arrow navigation.
    if (e.detail > 0) focusGame();
  });
  document.addEventListener("click", e => {
    const button = e.target.closest("button");
    // Restore only focus left on a pointer-clicked button; never override a
    // form field focused by its action (for instance a hypothesis editor).
    if (e.detail > 0 && button && document.activeElement === button &&
        !button.closest("#noteForm, .note-card")) focusGame();
  });
  $("toolsTabs").addEventListener("keydown", e => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    const tabs = [...$("toolsTabs").querySelectorAll(".tab")], index = tabs.indexOf(e.target);
    if (index < 0) return;
    e.preventDefault();
    const next = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : (index + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    navigate(tabs[next].dataset.tab); tabs[next].focus();
  });
  document.querySelectorAll("[data-navigate]").forEach(b => b.addEventListener("click", () => navigate(b.dataset.navigate)));
  navigate("chr");

  function updateState() {
    const emu = window.Emulator, loaded = !!emu?.loadedName;
    $("runStatus").textContent = loaded ? (emu.running ? "Запущен" : "Пауза") : "Ожидание";
    $("runStatus").classList.toggle("running", loaded && emu.running);
    $("playBtn").textContent = emu?.running ? "Пауза" : "Пуск";
    $("frameLabel").textContent = loaded ? String(emu.frameNumber) : "—";
    $("inputLabel").textContent = loaded ? emu.inputLabel : "NONE";
    for (const id of ["playBtn", "stepBtn", "resetBtn", "captureSprites", "captureA", "captureB"]) $(id).disabled = !loaded || loading;
    $("stepBtn").disabled = !loaded || loading || emu.running;
    $("saveNote").disabled = !romHash || loading;
    $("dropHint").hidden = loaded;
    $("romStatusDot").classList.toggle("loaded", loaded);
    for (const b of document.querySelectorAll("[data-key]")) {
      b.disabled = !loaded || loading;
      b.classList.toggle("pressed", !!emu?.isPressed(b.dataset.key));
    }
  }
  window.addEventListener("nes:state", updateState);
  $("playBtn").addEventListener("click", e => { window.Emulator?.toggle(); updateState(); if (e.detail) $("screen").focus(); });
  $("stepBtn").addEventListener("click", () => { window.Emulator?.step(); updateState(); });
  $("resetBtn").addEventListener("click", () => {
    try {
      window.Emulator?.reset();
      resetResearch();
      updateState(); report("Эмулятор перезапущен; временные снимки очищены.", "ok");
    } catch (error) { report("Ошибка сброса: " + error.message, "error"); }
  });
  document.querySelectorAll("[data-key]").forEach(b => {
    const key = b.dataset.key;
    b.addEventListener("pointerdown", event => {
      if (b.disabled) return;
      event.preventDefault();
      b.setPointerCapture(event.pointerId);
      window.Emulator?.setKey(key, true, "touch:" + event.pointerId);
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) b.addEventListener(type, event => {
      window.Emulator?.setKey(key, false, "touch:" + event.pointerId);
    });
  });
  function resetResearch() {
    shotA = shotB = null; renderRam();
    document.querySelectorAll("[data-note]").forEach(b => b.disabled = true);
    window.dispatchEvent(new CustomEvent("nes:reset-research", { detail: { hash: romHash } }));
  }
  const ready = import("./emulator.js?v=34").catch(error => {
    report("Не удалось загрузить JSNES: " + error.message + ". Проверь подключение к интернету и открой страницу через HTTP(S).", "error");
    return null;
  });
  async function loadBuffer(name, buffer, remember) {
    const info = parseRom(buffer);
    if (!window.crypto?.subtle) throw new Error("SHA-256 доступен только в безопасном контексте (HTTPS или localhost).");
    const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", buffer))].map(b => b.toString(16).padStart(2, "0")).join("");
    if (!window.Emulator) throw new Error("JSNES не загружен.");
    window.Emulator.load(name, buffer);
    romHash = hash;
    $("romName").textContent = name;
    $("romMeta").textContent = "Mapper " + info.mapper + " · PRG " + info.prg / 1024 + " КБ · CHR " + (info.chr ? info.chr / 1024 + " КБ" : "RAM");
    $("romInfo").textContent = [
      "Файл: " + name, "Размер: " + buffer.byteLength + " байт",
      "PRG: " + info.prg / 1024 + " КБ", "CHR: " + (info.chr ? info.chr / 1024 + " КБ" : "RAM"),
      "Mapper: " + info.mapper, "Mirroring: " + info.mirroring, "Trainer: " + (info.trainer ? "да" : "нет"), "SHA-256: " + hash
    ].join("\n");
    $("reviewContext").textContent = "Проект " + hash.slice(0, 12) + "…";
    clearForm(); loadNotes(); resetResearch();
    if (remember) {
      try { await window.Emulator.saveDefault(name, buffer); }
      catch (error) { report("ROM открыта, но не удалось сохранить её в IndexedDB: " + error.message, "error"); return; }
    }
    report("ROM открыта локально. " + (remember ? "Файл сохранён в этом браузере." : "Файл не сохранялся повторно."), "ok");
  }
  async function openFile(file) {
    if (!file || loading) return;
    loading = true; updateState(); $("openRomBtn").disabled = true;
    try {
      await ready;
      if (!window.Emulator) throw new Error("Ядро эмулятора не загрузилось.");
      const remember = $("rememberRom").checked;
      await loadBuffer(file.name, await file.arrayBuffer(), remember);
      $("screen").focus();
      if (!remember) {
        try { await window.Emulator.forgetDefault(); }
        catch (error) { report("ROM открыта, но не удалось удалить ранее сохранённую: " + error.message, "error"); }
      }
    } catch (error) { report("Не удалось открыть ROM: " + error.message, "error"); }
    finally { loading = false; updateState(); $("openRomBtn").disabled = false; $("romFile").value = ""; }
  }
  $("openRomBtn").addEventListener("click", () => $("romFile").click());
  $("romFile").addEventListener("change", e => openFile(e.target.files[0]));
  const dropZone = $("dropZone");
  $("screen").addEventListener("pointerdown", () => $("screen").focus());
  dropZone.addEventListener("dragover", e => { e.preventDefault(); dropZone.classList.add("drag"); });
  dropZone.addEventListener("dragleave", () => dropZone.classList.remove("drag"));
  dropZone.addEventListener("drop", e => { e.preventDefault(); dropZone.classList.remove("drag"); openFile(e.dataTransfer.files[0]); });
  $("forgetRom").addEventListener("click", async () => {
    await ready;
    try {
      if (!window.Emulator) throw new Error("Эмулятор недоступен.");
      await window.Emulator.forgetDefault();
      report("Сохранённая ROM удалена; открытая ROM остаётся в памяти до перезагрузки.", "ok");
    } catch (error) { report("Ошибка удаления: " + error.message, "error"); }
  });
  try { $("rememberRom").checked = localStorage.getItem("nes-extractor:remember-rom") !== "false"; } catch {}
  $("rememberRom").addEventListener("change", async () => {
    try { localStorage.setItem("nes-extractor:remember-rom", String($("rememberRom").checked)); } catch {}

    await ready;
    try {
      if (!window.Emulator) throw new Error("Эмулятор недоступен.");
      if (!$("rememberRom").checked) await window.Emulator.forgetDefault();
      else if (romHash) await window.Emulator.saveDefault(window.Emulator.loadedName, window.Emulator.romBytes.slice().buffer);
      report($("rememberRom").checked ? "Автосохранение включено." : "Автосохранение выключено, сохранённая ROM удалена.", "ok");
    } catch (error) { report("Ошибка изменения настройки: " + error.message, "error"); }
  });

  function captureRam(which) {
    const ram = window.Emulator?.snapshotRam();
    if (!ram) return;
    const snapshot = { frame: window.Emulator.frameNumber, input: window.Emulator.inputLabel, ram };
    if (which === "A") shotA = snapshot; else shotB = snapshot;
    renderRam();
  }
  function renderRam() {
    const description = s => s ? "Кадр " + s.frame + " · " + s.input : "Не записано";
    $("snapshotA").textContent = description(shotA);
    $("snapshotB").textContent = description(shotB);
    $("ramRows").replaceChildren();
    if (!shotA || !shotB) { $("ramInfo").textContent = "Запиши оба состояния, чтобы увидеть изменившиеся байты."; return; }
    const frag = document.createDocumentFragment();
    let count = 0;
    for (let address = 0; address < shotA.ram.length; address++) {
      const a = shotA.ram[address], b = shotB.ram[address];
      if (a === b) continue;
      count++;
      const tr = el("tr");
      for (const value of [hex(address, 4), hex(a), hex(b), String(b - a)]) tr.append(el("td", value));
      const td = el("td"), button = el("button", "+ Проверить", "btn");
      button.type = "button";
      button.addEventListener("click", () => queueNote("logic", "RAM " + hex(address, 4),
        "A: кадр " + shotA.frame + " (" + shotA.input + "), " + hex(a) + "\nB: кадр " + shotB.frame + " (" + shotB.input + "), " + hex(b) + "\nНазначение адреса требует проверки.", shotB.frame));
      td.append(button); tr.append(td); frag.append(tr);
    }
    $("ramRows").append(frag);
    $("ramInfo").textContent = "Изменилось " + count + " из " + shotA.ram.length + " байт";
  }
  $("captureA").addEventListener("click", () => captureRam("A"));
  $("captureB").addEventListener("click", () => captureRam("B"));
  $("clearRam").addEventListener("click", () => { shotA = shotB = null; renderRam(); });

  const noteKey = () => "nes-extractor:notes:" + romHash;
  const statuses = { pending: "На проверке", confirmed: "Подтверждено", rejected: "Отклонено" };
  const kinds = { resource: "Ресурс", logic: "Логика" };
  function loadNotes() {
    notes = []; storageWarning = false;
    if (romHash) {
      try {
        const saved = JSON.parse(localStorage.getItem(noteKey()) || "[]");
        if (Array.isArray(saved)) notes = saved.filter(n => n && typeof n.title === "string" && typeof n.evidence === "string" && Object.hasOwn(statuses, n.status) && Object.hasOwn(kinds, n.kind));
      } catch { storageWarning = true; }
    }
    renderNotes();
  }
  function persistNotes() {
    try { localStorage.setItem(noteKey(), JSON.stringify(notes)); storageWarning = false; }
    catch { storageWarning = true; report("Не удалось сохранить заметки локально. Скачай JSON перед закрытием.", "error"); }
    renderNotes();
  }
  function renderNotes() {
    const pending = notes.filter(n => n.status === "pending").length;
    const confirmed = notes.filter(n => n.status === "confirmed").length;
    $("pendingBadge").textContent = pending;
    $("reviewCounts").textContent = "На проверке: " + pending + " · подтверждено: " + confirmed + " · отклонено: " + (notes.length - pending - confirmed);
    $("exportNotes").disabled = !notes.length;
    const list = $("notesList"), filter = $("reviewFilter").value;
    list.replaceChildren();
    if (storageWarning) list.append(el("p", "Хранилище недоступно — сохрани JSON перед закрытием.", "dim"));
    const visible = notes.filter(n => filter === "all" || n.status === filter);
    if (!visible.length) list.append(el("p", romHash ? "Нет наблюдений в этой категории." : "Заметки привязаны к SHA-256 открытой ROM.", "dim"));
    for (const note of visible) {
      const card = el("article", null, "note-card"), head = el("header"), title = el("div");
      title.append(el("h4", note.title), el("div", kinds[note.kind] + " · кадр " + (note.frame ?? "—"), "dim mono"));
      head.append(title, el("span", statuses[note.status], "note-status " + note.status));
      card.append(head, el("p", note.evidence || "Без дополнительных доказательств."));
      const actions = el("div", null, "toolbar");
      for (const [status, label] of [["confirmed", "Подтвердить"], ["rejected", "Отклонить"], ["pending", "Вернуть на проверку"]]) {
        if (note.status === status) continue;
        const btn = el("button", label, "btn" + (status === "confirmed" ? " primary" : ""));
        btn.addEventListener("click", () => { note.status = status; note.updatedAt = new Date().toISOString(); persistNotes(); });
        actions.append(btn);
      }
      const edit = el("button", "Изменить", "btn subtle");
      edit.addEventListener("click", () => {
        if ($("noteTitle").value && !confirm("Заменить текущий черновик?")) return;
        queueNote(note.kind, note.title, note.evidence, note.frame, true);
        $("noteForm").dataset.edit = note.id; $("saveNote").textContent = "Сохранить изменения"; $("cancelNote").hidden = false;
      });
      const remove = el("button", "Удалить", "btn danger");
      remove.addEventListener("click", () => { if (confirm("Удалить наблюдение «" + note.title + "»?")) { notes = notes.filter(n => n.id !== note.id); if ($("noteForm").dataset.edit === note.id) clearForm(); persistNotes(); } });
      actions.append(edit, remove); card.append(actions); list.append(card);
    }
  }
  function clearForm() { $("noteForm").reset(); delete $("noteForm").dataset.edit; noteFrame = null; $("saveNote").textContent = "Добавить гипотезу"; $("cancelNote").hidden = true; }
  function queueNote(kind, title, evidence, frame = window.Emulator?.frameNumber, replace = false) {
    if (!romHash) return;
    if (!replace && $("noteTitle").value && !confirm("Заменить текущий черновик?")) return;
    clearForm(); $("noteKind").value = kind; $("noteTitle").value = title.slice(0, 160); $("noteEvidence").value = evidence.slice(0, 4000); noteFrame = frame;
    navigate("review"); $("noteTitle").focus(); $("noteTitle").scrollIntoView({ block: "nearest" });
  }
  document.querySelectorAll("[data-note]").forEach(b => b.addEventListener("click", () => {
    const evidence = $(b.dataset.note).textContent;
    queueNote(b.dataset.kind, evidence, evidence, b.dataset.frame == null ? window.Emulator.frameNumber : Number(b.dataset.frame));
  }));
  $("noteForm").addEventListener("submit", e => {
    e.preventDefault(); if (!romHash) return;
    const title = $("noteTitle").value.trim(); if (!title) return;
    const existing = notes.find(n => n.id === $("noteForm").dataset.edit);
    const data = { kind: $("noteKind").value, title, evidence: $("noteEvidence").value.trim(), frame: noteFrame ?? window.Emulator.frameNumber,
      status: "pending", updatedAt: new Date().toISOString() };
    if (existing) Object.assign(existing, data);
    else notes.unshift({ id: crypto.randomUUID(), createdAt: new Date().toISOString(), ...data });
    clearForm(); persistNotes();
  });
  $("cancelNote").addEventListener("click", clearForm);
  $("reviewFilter").addEventListener("change", renderNotes);
  $("exportNotes").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify({ version: 1, romSha256: romHash, notes }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob), a = el("a");
    a.href = url; a.download = "nes-notes-" + romHash.slice(0, 12) + ".json"; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  updateState(); renderRam(); renderNotes();
  (async () => {
    loading = true; updateState(); $("openRomBtn").disabled = true;
    try {
      await ready;
      if (!window.Emulator) return;
      const saved = $("rememberRom").checked ? await window.Emulator.readDefault() : null;
      if (saved) await loadBuffer(saved.name, saved.data, false);
      else report("Готово. Открой локальную ROM формата iNES.", "ok");
    } catch (error) { report("Не удалось восстановить ROM: " + error.message + ". Можно открыть файл вручную.", "error"); }
    finally { loading = false; updateState(); $("openRomBtn").disabled = false; }
  })();
})();
