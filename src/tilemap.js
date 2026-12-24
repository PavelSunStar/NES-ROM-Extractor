"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const canvas = $("tilemapCanvas"), stitched = $("stitchedCanvas"), track = $("stitchedTrack");
  const note = document.querySelector('[data-note="tilemapClick"]');
  const columns = new Map(), SEM_COLORS = { solid: [232,179,75], question: [255,140,0], coin: [255,220,0],
    pipe: [60,200,90], hazard: [230,60,60], background: [90,110,140] };
  const SEM_NAMES = { solid: "твёрдый", question: "интерактивный блок", coin: "предмет", pipe: "переход", hazard: "опасность", background: "фон" };
  let last = null, hash = null, worldX = null, prevScrollX = null, maxCol = -1, capacity = 256, semantics = {};
  const BLOCK = 256, MAX_WIDTH = 16384;
  const rgba = c => [c & 255, (c >> 8) & 255, (c >> 16) & 255];
  const hex = n => "$" + n.toString(16).toUpperCase().padStart(2, "0");

  function cell(snap, table, x, y) {
    const tile = snap.nt[table * 0x400 + y * 32 + x];
    const attr = snap.nt[table * 0x400 + 0x3c0 + (y >> 2) * 8 + (x >> 2)];
    const pal = (attr >> (((y & 2) ? 4 : 0) + ((x & 2) ? 2 : 0))) & 3;
    const off = snap.bgPatternTable * 4096 + tile * 16;
    const bytes = snap.chr.slice(off, off + 16);
    const colors = [snap.palColors[0], ...snap.palColors.slice(pal * 4 + 1, pal * 4 + 4)];
    // Include the live pattern and colors: equal tile numbers may refer to different graphics.
    const key = [snap.bgPatternTable, tile, ...bytes, ...colors].join(",");
    return { tile, pal, bytes, colors, key };
  }
  function drawCell(img, data, dx, dy, overlay) {
    const colors = data.colors.map(rgba);
    const tint = overlay && SEM_COLORS[semantics[data.key]];
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const bit = 7 - x, v = ((data.bytes[y] >> bit) & 1) | (((data.bytes[y + 8] >> bit) & 1) << 1);
      const c = colors[v], i = ((dy + y) * img.width + dx + x) * 4;
      for (let k = 0; k < 3; k++) img.data[i + k] = tint ? (c[k] + tint[k]) >> 1 : c[k];
      img.data[i + 3] = 255;
    }
  }
  function render(snap) {
    const ctx = canvas.getContext("2d"), img = ctx.createImageData(512, 240), overlay = $("semanticOverlay").checked;
    for (let table = 0; table < 2; table++) for (let y = 0; y < 30; y++) for (let x = 0; x < 32; x++) {
      drawCell(img, cell(snap, table, x, y), table * 256 + x * 8, y * 8, overlay);
    }
    ctx.putImageData(img, 0, 0);
    const sx = ((snap.scrollX % 512) + 512) % 512;
    ctx.strokeStyle = "#70dbc0"; ctx.lineWidth = 2;
    ctx.strokeRect(sx, 1, 256, 238);
    if (sx + 256 > 512) ctx.strokeRect(sx - 512, 1, 256, 238);
    $("tilemapInfo").textContent = "Две горизонтальные nametable · X=" + snap.scrollX + " Y=" + snap.scrollY + " · кадр " + snap.frame;
  }

  function displaySize() {
    const zoom = Number($("mapZoom").value) || 1;
    stitched.style.width = capacity * zoom + "px";
    stitched.style.height = 240 * zoom + "px";
    track.style.width = Math.max(256, (maxCol + 1) * 8) * zoom + "px";
    track.style.height = 240 * zoom + "px";
  }
  function drawColumn(index) {
    const data = columns.get(index); if (!data) return;
    const ctx = stitched.getContext("2d"), img = ctx.createImageData(8, 240);
    const first = $("hideHud").checked ? 4 : 0, overlay = $("semanticOverlay").checked;
    for (let y = 0; y < 30; y++) {
      if (y >= first) drawCell(img, data[y], 0, y * 8, overlay);
      else {
        const c = rgba(data[y].colors[0]);
        for (let i = y * 256; i < (y + 1) * 256; i += 4) {
          img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; img.data[i + 3] = 255;
        }
      }
    }
    ctx.putImageData(img, index * 8, 0);
  }
  function resetMap() {
    columns.clear(); worldX = prevScrollX = null; maxCol = -1; capacity = 256;
    stitched.width = capacity; displaySize(); $("stitchedInfo").textContent = "Карта сброшена. Собираются видимые колонки.";
  }
  function stitch(snap) {
    if (prevScrollX === null) worldX = snap.scrollX;
    else {
      let delta = snap.scrollX - prevScrollX;
      if (delta > 256) delta -= 512; if (delta < -256) delta += 512;
      if (Math.abs(delta) > 64) { resetMap(); worldX = snap.scrollX; }
      else worldX += delta;
    }
    prevScrollX = snap.scrollX;
    const dirty = [];
    const visibleCount = Math.ceil(((snap.scrollX % 8) + 256) / 8);
    for (let col = 0; col < visibleCount; col++) {
      const index = Math.floor((worldX + col * 8) / 8);
      if (index < 0 || index * 8 >= MAX_WIDTH) continue;
      const src = ((snap.scrollX + col * 8) % 512 + 512) % 512;
      const data = Array.from({ length: 30 }, (_, y) => cell(snap, src >= 256 ? 1 : 0, (src % 256) >> 3, y));
      const old = columns.get(index);
      if (!old || data.some((v, i) => v.key !== old[i].key)) {
        columns.set(index, data); maxCol = Math.max(maxCol, index); dirty.push(index);
      }
    }
    const width = (maxCol + 1) * 8;
    if (width > capacity) {
      capacity = Math.ceil(width / BLOCK) * BLOCK;
      stitched.width = capacity; // Reallocate only in blocks and redraw captured columns.
      for (const index of columns.keys()) drawColumn(index);
    } else for (const index of dirty) drawColumn(index);
    displaySize();
    $("stitchedInfo").textContent = "Колонок: " + columns.size + " · ширина " + width + " px · горизонтальная карта" +
      (width >= MAX_WIDTH ? " · достигнут предел 16 384 px" : "");
  }
  function capture() {
    if ($("tab-tilemap").hidden || !$("tilemapAuto").checked) return;
    const snap = window.Emulator?.snapshotTilemap();
    if (!snap) return;
    last = snap; render(snap); stitch(snap);
  }
  function refreshOverlay() {
    if (last) render(last);
    for (const key of columns.keys()) drawColumn(key);
  }
  function showCounts() {
    const counts = {};
    for (const cls of Object.values(semantics)) if (SEM_NAMES[cls]) counts[cls] = (counts[cls] || 0) + 1;
    $("semanticInfo").textContent = Object.entries(counts).map(([k, n]) => SEM_NAMES[k] + ": " + n).join(" · ") || "Классы не назначены";
  }
  function save() {
    if (!hash) return;
    try { localStorage.setItem("nes-extractor:semantics:" + hash, JSON.stringify(semantics)); }
    catch { $("console").textContent = "Не удалось сохранить разметку в локальном хранилище."; $("console").dataset.level = "error"; }
    showCounts();
  }
  canvas.addEventListener("click", e => {
    if (!last || !hash) return;
    const r = canvas.getBoundingClientRect();
    const px = Math.max(0, Math.min(511, Math.floor((e.clientX - r.left) * 512 / r.width)));
    const py = Math.max(0, Math.min(239, Math.floor((e.clientY - r.top) * 240 / r.height)));
    const table = px >= 256 ? 1 : 0, tx = (px % 256) >> 3, ty = py >> 3;
    const data = cell(last, table, tx, ty), cls = $("semanticClass").value;
    if (cls === "none") delete semantics[data.key]; else semantics[data.key] = cls;
    save(); refreshOverlay();
    $("tilemapClick").textContent = "Nametable " + table + " · клетка " + tx + "," + ty + " · тайл " + hex(data.tile) +
      " · палитра " + data.pal + " · кадр " + last.frame + " → " + (SEM_NAMES[cls] || "класс снят");
    note.disabled = false; note.dataset.frame = last.frame;
  });
  $("hideHud").addEventListener("change", refreshOverlay);
  $("semanticOverlay").addEventListener("change", refreshOverlay);
  $("mapZoom").addEventListener("change", displaySize);
  $("tilemapAuto").addEventListener("change", capture);
  $("resetStitched").addEventListener("click", () => { resetMap(); capture(); });
  window.addEventListener("nes:frame", e => { if (!window.Emulator.running || e.detail % 12 === 0) capture(); });
  window.addEventListener("nes:tab", e => { if (e.detail === "tilemap") capture(); });
  window.addEventListener("nes:reset-research", e => {
    hash = e.detail.hash; last = null; semantics = {};
    try {
      const stored = JSON.parse(localStorage.getItem("nes-extractor:semantics:" + hash) || "{}");
      if (stored && typeof stored === "object" && !Array.isArray(stored)) semantics = stored;
    } catch {}
    canvas.getContext("2d").clearRect(0, 0, 512, 240);
    $("tilemapInfo").textContent = "Текущая область видеопамяти.";
    $("tilemapClick").textContent = "Клик по тайлу — назначение класса. Это гипотеза.";
    note.disabled = true; resetMap(); showCounts(); capture();
  });
  displaySize(); showCounts();
})();
