"use strict";
// Просмотр графики CHR прямо из ROM: две pattern table по 256 тайлов 8x8.
(() => {
  const panel = document.getElementById("chrPanel");
  const info = document.getElementById("chrInfo");
  const tileInfo = document.getElementById("chrTileInfo");
  const paletteSel = document.getElementById("chrPalette");
  const tables = [document.getElementById("chrTable0"), document.getElementById("chrTable1")];

  // Цвета NES по индексам палитры (приближение стандартной палитры)
  const NES_COLORS = {
    0x0F: "#000000", 0x00: "#757575", 0x10: "#BCBCBC", 0x30: "#FFFFFF",
    0x22: "#5C94FC", 0x16: "#E45C10", 0x27: "#FFCF9C", 0x18: "#AC7C00",
    0x2A: "#80D010", 0x0A: "#007800", 0x06: "#A80020", 0x17: "#FC9838",
  };
  const PALETTES = {
    gray: ["#101418", "#5A6572", "#A8B3BF", "#F2F5F8"],
    mario: [NES_COLORS[0x22], NES_COLORS[0x16], NES_COLORS[0x27], NES_COLORS[0x18]],
    sprite: [NES_COLORS[0x22], NES_COLORS[0x16], NES_COLORS[0x17], NES_COLORS[0x06]],
  };

  let chr = null; // Uint8Array CHR-данных

  function parseChr(bytes) {
    if (!bytes || bytes.length < 16) return null;
    const prgSize = bytes[4] * 16384;
    const chrSize = bytes[5] * 8192;
    const trainer = (bytes[6] & 0x04) ? 512 : 0;
    const offset = 16 + trainer + prgSize;
    if (chrSize === 0) return { chrRam: true };
    return { data: bytes.subarray(offset, offset + chrSize), size: chrSize };
  }

  function drawTable(canvas, tableIndex) {
    const ctx = canvas.getContext("2d");
    const pal = PALETTES[paletteSel.value];
    const img = ctx.createImageData(128, 128);
    const base = tableIndex * 4096;
    for (let tile = 0; tile < 256; tile++) {
      const tx = (tile % 16) * 8, ty = Math.floor(tile / 16) * 8;
      const off = base + tile * 16;
      for (let y = 0; y < 8; y++) {
        const plane0 = chr[off + y] || 0;
        const plane1 = chr[off + y + 8] || 0;
        for (let x = 0; x < 8; x++) {
          const bit = 7 - x;
          const v = ((plane0 >> bit) & 1) | (((plane1 >> bit) & 1) << 1);
          const hex = pal[v];
          const i = ((ty + y) * 128 + tx + x) * 4;
          img.data[i] = parseInt(hex.slice(1, 3), 16);
          img.data[i + 1] = parseInt(hex.slice(3, 5), 16);
          img.data[i + 2] = parseInt(hex.slice(5, 7), 16);
          img.data[i + 3] = 255;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  function render() {
    const bytes = window.Emulator && Emulator.romBytes;
    const parsed = parseChr(bytes);
    if (!parsed) { info.textContent = "ROM ещё не загружена"; return; }
    if (parsed.chrRam) { info.textContent = "CHR RAM: графика создаётся игрой во время работы, в ROM её нет"; return; }
    chr = parsed.data;
    info.textContent = "CHR " + (parsed.size / 1024) + " КБ · " + (parsed.size / 16) + " тайлов";
    drawTable(tables[0], 0);
    drawTable(tables[1], 1);
  }

  tables.forEach((canvas, tableIndex) => {
    canvas.addEventListener("click", (e) => {
      if (!chr) return;
      const rect = canvas.getBoundingClientRect();
      const x = Math.floor((e.clientX - rect.left) / rect.width * 16);
      const y = Math.floor((e.clientY - rect.top) / rect.height * 16);
      const tile = y * 16 + x;
      const addr = tableIndex * 0x1000 + tile * 16;
      tileInfo.textContent = "тайл $" + tile.toString(16).toUpperCase().padStart(2, "0") +
        " · PPU $" + addr.toString(16).toUpperCase().padStart(4, "0") +
        " · таблица " + tableIndex;
    });
  });
  paletteSel.addEventListener("change", render);

  // CHR рисуется сразу, как только ROM доступна (в т.ч. восстановленная по умолчанию)
  let renderedFor = null;
  setInterval(() => {
    const name = window.Emulator && Emulator.loadedName;
    if (name && name !== renderedFor) { renderedFor = name; render(); }
  }, 400);
  render();
})();
