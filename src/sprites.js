"use strict";
// Сборка метаспрайтов из OAM живой игры: соседние 8x8/8x16 кусочки
// группируются в целых персонажей и складываются в библиотеку.
(() => {
  const library = document.getElementById("spritesLibrary");
  const info = document.getElementById("spritesInfo");
  const seen = new Map(); // ключ раскладки -> карточка

  function chrData() {
    const bytes = window.Emulator && Emulator.romBytes;
    if (!bytes) return null;
    const prg = bytes[4] * 16384, chrSize = bytes[5] * 8192;
    const trainer = (bytes[6] & 0x04) ? 512 : 0;
    return bytes.subarray(16 + trainer + prg, 16 + trainer + prg + chrSize);
  }

  function visibleSprites(snap) {
    const h = snap.spriteSize ? 16 : 8;
    const out = [];
    for (let i = 0; i < 64; i++) {
      const y = snap.oam[i * 4], tile = snap.oam[i * 4 + 1];
      const attr = snap.oam[i * 4 + 2], x = snap.oam[i * 4 + 3];
      if (y >= 240) continue; // спрятанный спрайт
      out.push({ slot: i, x, y: y + 1, tile, attr, h });
    }
    return out;
  }

  // Группировка: кусочки, касающиеся друг друга, — один метаспрайт
  function groupSprites(sprites) {
    const groups = [];
    const used = new Set();
    for (const s of sprites) {
      if (used.has(s.slot)) continue;
      const group = [s]; used.add(s.slot);
      let grew = true;
      while (grew) {
        grew = false;
        for (const o of sprites) {
          if (used.has(o.slot)) continue;
          const near = group.some((g) =>
            Math.abs(g.x - o.x) <= 8 && Math.abs(g.y - o.y) <= Math.max(g.h, o.h));
          if (near) { group.push(o); used.add(o.slot); grew = true; }
        }
      }
      groups.push(group);
    }
    return groups;
  }

  function drawPiece(ctx, chr, snap, piece, ox, oy) {
    const tiles = snap.spriteSize
      ? [{ table: piece.tile & 1, tile: piece.tile & 0xFE, dy: 0 },
         { table: piece.tile & 1, tile: (piece.tile & 0xFE) + 1, dy: 8 }]
      : [{ table: snap.spPatternTable, tile: piece.tile, dy: 0 }];
    const flipX = piece.attr & 0x40, flipY = piece.attr & 0x80;
    const palBase = 16 + (piece.attr & 3) * 4;
    for (const t of tiles) {
      const off = t.table * 4096 + t.tile * 16;
      for (let y = 0; y < 8; y++) {
        const p0 = chr[off + y] || 0, p1 = chr[off + y + 8] || 0;
        for (let x = 0; x < 8; x++) {
          const bit = 7 - x;
          const v = ((p0 >> bit) & 1) | (((p1 >> bit) & 1) << 1);
          if (!v) continue;
          const c = snap.palColors[palBase + v];
          // palColors хранит цвет как BGR — меняем красный и синий местами
          const rgb = ((c & 0xFF) << 16) | (c & 0xFF00) | ((c >> 16) & 0xFF);
          ctx.fillStyle = "#" + rgb.toString(16).padStart(6, "0");
          const dx = ox + (flipX ? 7 - x : x);
          const dy = oy + t.dy + (flipY ? (piece.h - 1 - (t.dy + y)) : y) - (flipY ? t.dy : 0);
          ctx.fillRect(dx, flipY ? oy + (piece.h - 1 - (t.dy + y)) : dy, 1, 1);
        }
      }
    }
  }

  function capture() {
    const snap = window.Emulator && Emulator.snapshotSprites();
    const chr = chrData();
    if (!snap || !chr) return;
    const groups = groupSprites(visibleSprites(snap));
    let added = 0;
    for (const group of groups) {
      const minX = Math.min(...group.map((g) => g.x));
      const minY = Math.min(...group.map((g) => g.y));
      const w = Math.max(...group.map((g) => g.x)) - minX + 8;
      const h = Math.max(...group.map((g) => g.y + g.h)) - minY;
      const key = group
        .map((g) => [g.x - minX, g.y - minY, g.tile, g.attr & 0xC3].join(","))
        .sort().join(";");
      if (seen.has(key)) continue;
      const scale = 3;
      const canvas = document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      canvas.style.width = w * scale + "px"; canvas.style.height = h * scale + "px";
      const ctx = canvas.getContext("2d");
      for (const piece of group) drawPiece(ctx, chr, snap, piece, piece.x - minX, piece.y - minY);
      const card = document.createElement("figure");
      card.className = "sprite-card";
      const cap = document.createElement("figcaption");
      cap.textContent = w + "×" + h + " · кусочков: " + group.length;
      card.append(canvas, cap);
      library.append(card);
      seen.set(key, card);
      added++;
    }
    info.textContent = "в библиотеке: " + seen.size + " метаспрайтов" +
      (added ? " (+" + added + " новых)" : "");
  }

  document.getElementById("captureSprites").addEventListener("click", capture);
  document.getElementById("clearSprites").addEventListener("click", () => {
    seen.clear(); library.innerHTML = ""; info.textContent = "библиотека очищена";
  });
  setInterval(() => {
    if (document.getElementById("autoSprites").checked &&
        !document.getElementById("tab-sprites").hidden) capture();
  }, 700);
})();
