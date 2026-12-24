"use strict";
// Tilemap: две логические nametable из PPU рядом, с настоящими палитрами
// по атрибутам и рамкой видимого экрана по скроллу.
(() => {
  const canvas = document.getElementById("tilemapCanvas");
  const info = document.getElementById("tilemapInfo");
  const clickInfo = document.getElementById("tilemapClick");
  let last = null;

  function chrData() {
    const bytes = window.Emulator && Emulator.romBytes;
    if (!bytes) return null;
    const prg = bytes[4] * 16384, chrSize = bytes[5] * 8192;
    const trainer = (bytes[6] & 0x04) ? 512 : 0;
    return bytes.subarray(16 + trainer + prg, 16 + trainer + prg + chrSize);
  }

  function colorCss(c) {
    const rgb = ((c & 0xFF) << 16) | (c & 0xFF00) | ((c >> 16) & 0xFF);
    return "#" + rgb.toString(16).padStart(6, "0");
  }

  function render() {
    const snap = window.Emulator && Emulator.snapshotTilemap();
    const chr = chrData();
    if (!snap || !chr) return;
    last = snap;
    const ctx = canvas.getContext("2d");
    for (let table = 0; table < 2; table++) {
      const base = table * 0x400;
      for (let ty = 0; ty < 30; ty++) {
        for (let tx = 0; tx < 32; tx++) {
          const tile = snap.nt[base + ty * 32 + tx];
          const attr = snap.nt[base + 0x3C0 + (ty >> 2) * 8 + (tx >> 2)];
          const shift = ((ty & 2) ? 4 : 0) + ((tx & 2) ? 2 : 0);
          const pal = (attr >> shift) & 3;
          const off = snap.bgPatternTable * 4096 + tile * 16;
          for (let y = 0; y < 8; y++) {
            const p0 = chr[off + y] || 0, p1 = chr[off + y + 8] || 0;
            for (let x = 0; x < 8; x++) {
              const bit = 7 - x;
              const v = ((p0 >> bit) & 1) | (((p1 >> bit) & 1) << 1);
              ctx.fillStyle = colorCss(snap.palColors[v ? pal * 4 + v : 0]);
              ctx.fillRect(table * 256 + tx * 8 + x, ty * 8 + y, 1, 1);
            }
          }
        }
      }
    }
    // Рамка видимого экрана 256x240 по скроллу (с переносом через край)
    ctx.strokeStyle = "#e8b34b"; ctx.lineWidth = 2;
    const sx = snap.scrollX % 512, sy = Math.min(snap.scrollY % 480, 239);
    ctx.strokeRect(sx, Math.min(sy, 0), 256, 240);
    if (sx + 256 > 512) ctx.strokeRect(sx - 512, 0, 256, 240);
    info.textContent = "скролл X=" + snap.scrollX + " Y=" + snap.scrollY +
      " · фоновая таблица CHR " + snap.bgPatternTable;
  }

  canvas.addEventListener("click", (e) => {
    if (!last) return;
    const r = canvas.getBoundingClientRect();
    const px = Math.floor((e.clientX - r.left) / r.width * 512);
    const py = Math.floor((e.clientY - r.top) / r.height * 240);
    const table = px >= 256 ? 1 : 0;
    const tx = (px % 256) >> 3, ty = py >> 3;
    const tile = last.nt[table * 0x400 + ty * 32 + tx];
    clickInfo.textContent = "nametable " + table + " · клетка " + tx + "," + ty +
      " · тайл $" + tile.toString(16).toUpperCase().padStart(2, "0");
  });

  setInterval(() => {
    if (document.getElementById("tilemapAuto").checked &&
        !document.getElementById("tab-tilemap").hidden) render();
  }, 500);
})();
