"use strict";
// Tilemap: две nametable из PPU + склейка полной карты уровня по скроллу.
// Рисуем через ImageData и только изменившиеся колонки, чтобы не тормозить эмулятор.
(() => {
  const canvas = document.getElementById("tilemapCanvas");
  const info = document.getElementById("tilemapInfo");
  const clickInfo = document.getElementById("tilemapClick");
  const stitched = document.getElementById("stitchedCanvas");
  const stitchedInfo = document.getElementById("stitchedInfo");
  let last = null;

  const columns = new Map();
  let worldX = null, prevScrollX = null, maxCol = 0, stitchedCapacity = 64;
  stitched.width = stitchedCapacity * 8;
  let forceRedraw = false;
  document.getElementById("hideHud").addEventListener("change", () => { forceRedraw = true; });
  document.getElementById("resetStitched").addEventListener("click", () => {
    columns.clear(); worldX = null; prevScrollX = null; maxCol = 0;
    stitched.getContext("2d").clearRect(0, 0, stitched.width, 240);
    stitchedInfo.textContent = "карта сброшена";
  });

  function chrData() {
    const bytes = window.Emulator && Emulator.romBytes;
    if (!bytes) return null;
    const prg = bytes[4] * 16384, chrSize = bytes[5] * 8192;
    const trainer = (bytes[6] & 0x04) ? 512 : 0;
    return bytes.subarray(16 + trainer + prg, 16 + trainer + prg + chrSize);
  }

  // palColors хранит BGR; для ImageData нужен RGBA
  function rgba(c) {
    return [c & 0xFF, (c >> 8) & 0xFF, (c >> 16) & 0xFF];
  }

  function drawTile(img, chr, snap, tile, pal, dx, dy, tint) {
    const off = snap.bgPatternTable * 4096 + tile * 16;
    const colors = [rgba(snap.palColors[0]), rgba(snap.palColors[pal * 4 + 1]),
      rgba(snap.palColors[pal * 4 + 2]), rgba(snap.palColors[pal * 4 + 3])];
    for (let y = 0; y < 8; y++) {
      const p0 = chr[off + y] || 0, p1 = chr[off + y + 8] || 0;
      let idx = ((dy + y) * img.width + dx) * 4;
      for (let x = 0; x < 8; x++) {
        const bit = 7 - x;
        const v = ((p0 >> bit) & 1) | (((p1 >> bit) & 1) << 1);
        let [r, g, b] = colors[v];
        if (tint) { r = (r + tint[0]) >> 1; g = (g + tint[1]) >> 1; b = (b + tint[2]) >> 1; }
        img.data[idx] = r; img.data[idx + 1] = g; img.data[idx + 2] = b; img.data[idx + 3] = 255;
        idx += 4;
      }
    }
  }

  function cellPal(snap, table, tx, ty) {
    const attr = snap.nt[table * 0x400 + 0x3C0 + (ty >> 2) * 8 + (tx >> 2)];
    return (attr >> (((ty & 2) ? 4 : 0) + ((tx & 2) ? 2 : 0))) & 3;
  }

  function render(snap, chr) {
    const ctx = canvas.getContext("2d");
    const img = ctx.createImageData(512, 240);
    for (let table = 0; table < 2; table++) {
      for (let ty = 0; ty < 30; ty++) {
        for (let tx = 0; tx < 32; tx++) {
          drawTile(img, chr, snap, snap.nt[table * 0x400 + ty * 32 + tx],
            cellPal(snap, table, tx, ty), table * 256 + tx * 8, ty * 8);
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    ctx.strokeStyle = "#e8b34b"; ctx.lineWidth = 2;
    const sx = ((snap.scrollX % 512) + 512) % 512;
    ctx.strokeRect(sx, 0, 256, 240);
    if (sx + 256 > 512) ctx.strokeRect(sx - 512, 0, 256, 240);
    info.textContent = "скролл X=" + snap.scrollX + " Y=" + snap.scrollY +
      " · фоновая таблица CHR " + snap.bgPatternTable;
  }

  function stitch(snap, chr) {
    if (prevScrollX === null) worldX = snap.scrollX;
    else {
      let delta = snap.scrollX - prevScrollX;
      if (delta > 256) delta -= 512;
      if (delta < -256) delta += 512;
      if (Math.abs(delta) > 64) {
        columns.clear(); worldX = snap.scrollX; maxCol = 0;
        stitched.getContext("2d").clearRect(0, 0, stitched.width, 240);
      } else worldX += delta;
    }
    prevScrollX = snap.scrollX;

    const dirty = [];
    for (let col = 0; col < 33; col++) {
      const worldCol = Math.floor((worldX + col * 8) / 8);
      if (worldCol < 0) continue;
      const srcPx = ((snap.scrollX + col * 8) % 512 + 512) % 512;
      const table = srcPx >= 256 ? 1 : 0;
      const tx = (srcPx % 256) >> 3;
      const tiles = new Uint8Array(30), pals = new Uint8Array(30);
      for (let ty = 0; ty < 30; ty++) {
        tiles[ty] = snap.nt[table * 0x400 + ty * 32 + tx];
        pals[ty] = cellPal(snap, table, tx, ty);
      }
      const old = columns.get(worldCol);
      if (!old || old.tiles.some((v, i) => v !== tiles[i] || old.pals[i] !== pals[i])) {
        columns.set(worldCol, { tiles, pals });
        if (worldCol > maxCol) maxCol = worldCol;
        dirty.push(worldCol);
      }
    }
    if (!dirty.length && !forceRedraw) return;

    // Растим холст с запасом и перерисовываем всё только при росте
    let redrawAll = false;
    if (maxCol + 1 > stitchedCapacity) {
      while (stitchedCapacity < maxCol + 1) stitchedCapacity *= 2;
      stitched.width = stitchedCapacity * 8;
      redrawAll = true;
    }
    stitched.style.width = (stitchedCapacity / (maxCol + 1) * 100) + "%";
    const ctx = stitched.getContext("2d");
    const toDraw = (redrawAll || forceRedraw) ? [...columns.keys()] : dirty; forceRedraw = false;
    for (const worldCol of toDraw) {
      const data = columns.get(worldCol);
      const img = ctx.createImageData(8, 240);
      const firstRow = document.getElementById("hideHud").checked ? 4 : 0;
      // Верхние строки — панель счёта, заливаем цветом неба
      const [sr, sg, sb] = rgba(snap.palColors[0]);
      for (let i = 0; i < firstRow * 8 * 8; i++) {
        img.data[i * 4] = sr; img.data[i * 4 + 1] = sg; img.data[i * 4 + 2] = sb; img.data[i * 4 + 3] = 255;
      }
      for (let ty = firstRow; ty < 30; ty++) {
        const overlay = document.getElementById("semanticOverlay").checked;
        drawTile(img, chr, snap, data.tiles[ty], data.pals[ty], 0, ty * 8,
          overlay ? SEM_COLORS[semantics[data.tiles[ty]]] : null);
      }
      ctx.putImageData(img, worldCol * 8, 0);
    }
    stitchedInfo.textContent = "собрано колонок: " + columns.size +
      " · ширина карты: " + (maxCol + 1) + " тайлов (" + ((maxCol + 1) * 8) + " px)";
  }

  // --- Семантика: класс по номеру тайла, хранится в браузере ---
  const SEM_COLORS = { solid: [232,179,75], question: [255,140,0], coin: [255,220,0],
    pipe: [60,200,90], hazard: [230,60,60], background: [90,110,140] };
  const SEM_NAMES = { solid: "твёрдый", question: "блок ?", coin: "монета",
    pipe: "труба", hazard: "опасность", background: "фон" };
  let semantics = {};
  try { semantics = JSON.parse(localStorage.getItem("tile-semantics") || "{}"); } catch {}
  function saveSemantics() {
    localStorage.setItem("tile-semantics", JSON.stringify(semantics));
    const counts = {};
    for (const v of Object.values(semantics)) counts[v] = (counts[v] || 0) + 1;
    document.getElementById("semanticInfo").textContent =
      Object.entries(counts).map(([k, n]) => SEM_NAMES[k] + ": " + n + " тайл.").join(" · ");
  }
  document.getElementById("semanticOverlay").addEventListener("change", () => { forceRedraw = true; });
  saveSemantics();

  canvas.addEventListener("click", (e) => {
    if (!last) return;
    const r = canvas.getBoundingClientRect();
    const px = Math.floor((e.clientX - r.left) / r.width * 512);
    const py = Math.floor((e.clientY - r.top) / r.height * 240);
    const table = px >= 256 ? 1 : 0;
    const tx = (px % 256) >> 3, ty = py >> 3;
    const tile = last.nt[table * 0x400 + ty * 32 + tx];
    const cls = document.getElementById("semanticClass").value;
    semantics[tile] = cls;
    saveSemantics();
    forceRedraw = true;
    clickInfo.textContent = "nametable " + table + " · клетка " + tx + "," + ty +
      " · тайл $" + tile.toString(16).toUpperCase().padStart(2, "0") +
      " → класс «" + SEM_NAMES[cls] + "» для всех таких тайлов";
  });

  setInterval(() => {
    if (!document.getElementById("tilemapAuto").checked ||
        document.getElementById("tab-tilemap").hidden) return;
    const snap = window.Emulator && Emulator.snapshotTilemap();
    const chr = chrData();
    if (!snap || !chr) return;
    last = snap;
    render(snap, chr);
    stitch(snap, chr);
  }, 400);
})();
