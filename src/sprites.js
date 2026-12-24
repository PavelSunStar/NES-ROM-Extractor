"use strict";
// Сборка метаспрайтов из OAM живой игры: соседние 8x8/8x16 кусочки
// группируются в целых персонажей и складываются в библиотеку.
(() => {
  const library = document.getElementById("spritesLibrary");
  const info = document.getElementById("spritesInfo");
  const seen = new Set();
  const frames = [];
  const $ = id => document.getElementById(id);
  const note = document.querySelector('[data-note="spritePreviewInfo"]');
  const LIMIT = 300;
  let current = -1, playing = null;

  function stopAnimation() {
    clearInterval(playing); playing = null;
    $("playSprites").textContent = "▶ Анимация";
  }
  function showFrame(i) {
    const preview = $("spritePreview");
    for (const id of ["prevSprite", "nextSprite", "deleteSprite", "playSprites"]) $(id).disabled = !frames.length;
    note.disabled = !frames.length;
    if (!frames.length) {
      current = -1; stopAnimation();
      preview.width = 16; preview.height = 32;
      preview.style.width = "48px";
      $("spritePreviewInfo").textContent = "Пока пусто.";
      return;
    }
    current = (i + frames.length) % frames.length;
    const f = frames[current];
    preview.width = f.canvas.width; preview.height = f.canvas.height;
    preview.style.width = Math.min(f.canvas.width * 4, 240) + "px";
    preview.getContext("2d").drawImage(f.canvas, 0, 0);
    $("spritePreviewInfo").textContent = "Наблюдение " + (current + 1) + "/" + frames.length + " · " + f.label + " · кадр " + f.frame;
    note.dataset.frame = f.frame;
    library.querySelectorAll(".sprite-card").forEach((c, idx) => {
      c.classList.toggle("selected", idx === current);
      c.setAttribute("aria-pressed", String(idx === current));
    });
  }
  function clearLibrary() {
    seen.clear(); frames.length = 0; library.replaceChildren();
    info.textContent = "Библиотека очищена."; showFrame(0);
  }
  $("prevSprite").addEventListener("click", () => showFrame(current - 1));
  $("nextSprite").addEventListener("click", () => showFrame(current + 1));
  $("deleteSprite").addEventListener("click", () => {
    if (current < 0) return;
    const [removed] = frames.splice(current, 1);
    seen.delete(removed.key); removed.card.remove();
    info.textContent = "В библиотеке: " + frames.length;
    showFrame(Math.max(0, Math.min(current, frames.length - 1)));
  });
  $("playSprites").addEventListener("click", () => {
    if (playing) stopAnimation();
    else if (frames.length) {
      playing = setInterval(() => showFrame(current + 1), 180);
      $("playSprites").textContent = "⏸ Стоп";
    }
  });

  function visibleSprites(snap) {
    const h = snap.spriteSize ? 16 : 8;
    const out = [];
    for (let i = 0; i < 64; i++) {
      const y = snap.oam[i * 4], tile = snap.oam[i * 4 + 1];
      const attr = snap.oam[i * 4 + 2], x = snap.oam[i * 4 + 3];
      if (y >= 239) continue; // спрятанный спрайт
      out.push({ slot: i, x, y: y + 1, tile, attr, h });
    }
    return out;
  }

  // Группировка: кусочки одного объекта идут подряд по слотам OAM
  // и касаются краями. Чужие объекты рядом не склеиваем.
  function groupSprites(sprites) {
    const sorted = [...sprites].sort((a, b) => a.slot - b.slot);
    const groups = [];
    let current = null, lastSlot = -2;
    for (const s of sorted) {
      const near = current && current.some((g) =>
        Math.abs(g.x - s.x) <= 8 && Math.abs(g.y - s.y) <= Math.max(g.h, s.h));
      if (current && near && s.slot === lastSlot + 1) {
        current.push(s);
      } else {
        current = [s];
        groups.push(current);
      }
      lastSlot = s.slot;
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
          const dy = oy + (flipY ? piece.h - 1 - (t.dy + y) : t.dy + y);
          ctx.fillRect(dx, dy, 1, 1);
        }
      }
    }
  }

  function capture(auto = false) {
    const snap = window.Emulator && Emulator.snapshotSprites();
    if (!snap) return;
    const chr = snap.chr;
    let groups = groupSprites(visibleSprites(snap));
    const focus = document.getElementById("focusMode").value;
    if (focus === "mario") {
      // Необязательный фильтр по начальному слоту OAM.
      groups = groups.filter((g) => Math.min(...g.map((p) => p.slot)) === 1 && g.length > 1).slice(0, 1);
    } else if (focus === "enemies") {
      // Необязательный фильтр по слотам, без предположения о типах объектов.
      groups = groups.filter((g) => Math.min(...g.map((p) => p.slot)) >= 9 && g.length > 1);
    }
    let added = 0;
    for (const group of groups) {
      const minX = Math.min(...group.map((g) => g.x));
      const minY = Math.min(...group.map((g) => g.y));
      const w = Math.max(...group.map((g) => g.x)) - minX + 8;
      const h = Math.max(...group.map((g) => g.y + g.h)) - minY;
      if (frames.length >= LIMIT) break;
      // Preserve actual image data, not just OAM tile IDs (banks and palettes may change).
      const key = group.map(g => {
        const bank = snap.spriteSize ? g.tile & 1 : snap.spPatternTable;
        const tile = snap.spriteSize ? g.tile & 0xFE : g.tile;
        const off = bank * 4096 + tile * 16;
        const pal = 16 + (g.attr & 3) * 4;
        return [g.x - minX, g.y - minY, g.h, g.attr & 0xE3,
          ...chr.slice(off, off + (g.h === 16 ? 32 : 16)), ...snap.palColors.slice(pal, pal + 4)].join(",");
      }).join(";");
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
      cap.textContent = w + "×" + h + " · кусочков: " + group.length + " · слоты " + Math.min(...group.map((g) => g.slot)) + "–" + Math.max(...group.map((g) => g.slot));
      card.append(canvas, cap);
      const frame = { canvas, card, key, label: cap.textContent, frame: snap.frame };
      card.tabIndex = 0; card.setAttribute("role", "button");
      const choose = () => showFrame(frames.indexOf(frame));
      card.addEventListener("click", choose);
      card.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(); } });
      library.append(card); seen.add(key); frames.push(frame);
      if (current < 0 || !auto) showFrame(frames.length - 1);
      added++;
    }
    info.textContent = "В библиотеке: " + seen.size + " / " + LIMIT +
      (added ? " (+" + added + " новых)" : "") + (frames.length >= LIMIT ? " · лимит; очисти или удали кадры" : "");
  }

  $("captureSprites").addEventListener("click", () => capture(false));
  $("clearSprites").addEventListener("click", clearLibrary);
  window.addEventListener("nes:reset-research", clearLibrary);
  window.addEventListener("nes:frame", e => {
    if ($("autoSprites").checked && !$("tab-sprites").hidden && (!window.Emulator.running || e.detail % 4 === 0)) capture(true);
  });
  window.addEventListener("nes:tab", e => { if (e.detail === "sprites" && $("autoSprites").checked) capture(true); });
  showFrame(0);
})();
