"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const tables = [$("chrTable0"), $("chrTable1")];
  const gray = [0x181410, 0x72655a, 0xbfb3a8, 0xf8f5f2];
  let last = null, selected = null;
  const note = document.querySelector('[data-note="chrTileInfo"]');
  const hex = (n, width) => "$" + n.toString(16).toUpperCase().padStart(width, "0");

  function drawTable(canvas, tableIndex, snap) {
    const ctx = canvas.getContext("2d"), image = ctx.createImageData(128, 128);
    const mode = $("chrPalette").value;
    const pal = mode === "gray" ? gray : snap.palColors.slice(mode === "sprite" ? 16 : 0, mode === "sprite" ? 20 : 4);
    for (let tile = 0; tile < 256; tile++) {
      const tx = (tile % 16) * 8, ty = (tile >> 4) * 8, off = tableIndex * 4096 + tile * 16;
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
        const bit = 7 - x, v = ((snap.chr[off + y] >> bit) & 1) | (((snap.chr[off + y + 8] >> bit) & 1) << 1);
        const c = pal[v], i = ((ty + y) * 128 + tx + x) * 4;
        image.data[i] = c & 255; image.data[i + 1] = (c >> 8) & 255; image.data[i + 2] = (c >> 16) & 255; image.data[i + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    if (selected?.table === tableIndex) {
      ctx.strokeStyle = "#70dbc0"; ctx.lineWidth = 1;
      ctx.strokeRect((selected.tile % 16) * 8 + .5, (selected.tile >> 4) * 8 + .5, 7, 7);
    }
  }
  function render() {
    if ($("tab-chr").hidden) return;
    const snap = window.Emulator?.snapshotPatterns();
    if (!snap) return;
    last = snap;
    $("chrInfo").textContent = "PPU в реальном времени · 512 тайлов · кадр " + snap.frame;
    tables.forEach((canvas, index) => drawTable(canvas, index, snap));
  }
  tables.forEach((canvas, table) => canvas.addEventListener("click", e => {
    if (!last) return;
    const r = canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(15, Math.floor((e.clientX - r.left) * 16 / r.width)));
    const y = Math.max(0, Math.min(15, Math.floor((e.clientY - r.top) * 16 / r.height)));
    const tile = y * 16 + x, addr = table * 4096 + tile * 16;
    selected = { table, tile };
    $("chrTileInfo").textContent = "PPU " + hex(addr, 4) + " · тайл " + hex(tile, 2) + " · кадр " + last.frame;
    note.disabled = false; note.dataset.frame = last.frame;
    tables.forEach((c, i) => drawTable(c, i, last));
  }));
  $("chrPalette").addEventListener("change", render);
  window.addEventListener("nes:frame", e => { if (!window.Emulator.running || e.detail % 6 === 0) render(); });
  window.addEventListener("nes:tab", e => { if (e.detail === "chr") render(); });
  window.addEventListener("nes:reset-research", () => {
    last = selected = null; note.disabled = true;
    $("chrTileInfo").textContent = "Выбери тайл на таблице.";
    tables.forEach(c => c.getContext("2d").clearRect(0, 0, c.width, c.height));
    render();
  });
})();
