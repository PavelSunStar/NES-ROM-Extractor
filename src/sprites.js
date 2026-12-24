"use strict";
// Generic OAM observations, local user annotations and heuristic composition.
(() => {
  const $ = id => document.getElementById(id);
  const library = $("spritesLibrary"), note = document.querySelector('[data-note="spritePreviewInfo"]');
  const LIMIT = 300, statuses = { pending: "Не проверено", confirmed: "Подтверждено", rejected: "Отклонено" };
  let frames = [], groups = [], current = null, view = "*", playing = null, nextId = 1;
  let hash = "", loading = false, generation = 0, saveTimer = null, writeQueue = Promise.resolve();
  let dbPromise, lastAdded = 0;
  const seen = new Map(), cards = new Map();

  function database() {
    if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open("nes-extractor-sprite-observations", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("projects");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }
  async function readProject(key) {
    const db = await database();
    return new Promise((resolve, reject) => {
      const req = db.transaction("projects").objectStore("projects").get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  function flush() {
    if (!saveTimer) return;
    clearTimeout(saveTimer); saveTimer = null;
    if (!hash || loading) return;
    const key = hash, gen = generation;
    const data = { version: 1, nextId, groups: groups.map(g => ({ ...g })), frames: frames.map(f => ({ ...f })) };
    writeQueue = writeQueue.catch(() => {}).then(async () => {
      const db = await database();
      await new Promise((resolve, reject) => {
        const tx = db.transaction("projects", "readwrite");
        tx.objectStore("projects").put(data, key);
        tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
      });
      if (gen === generation && !saveTimer) $("spriteStorage").textContent = "Сохранено в этом браузере.";
    }).catch(() => {
      if (gen === generation) $("spriteStorage").textContent = "Не удалось сохранить. Наблюдения доступны до закрытия страницы.";
    });
  }
  function save() {
    if (!hash || loading) return;
    $("spriteStorage").textContent = "Сохранение…";
    if (!saveTimer) saveTimer = setTimeout(flush, 500);
  }
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });

  function fingerprint(f) {
    let n = 2166136261;
    for (const p of f.pixels) n = Math.imul(n ^ p, 16777619);
    return f.w + "x" + f.h + ":" + (n >>> 0);
  }
  function register(f) {
    const key = fingerprint(f);
    if (!seen.has(key)) seen.set(key, []);
    seen.get(key).push(f);
  }
  function duplicate(f) {
    return (seen.get(fingerprint(f)) || []).some(other => f.pixels.every((p, i) => p === other.pixels[i]));
  }
  function remove(f) {
    const key = fingerprint(f), bucket = seen.get(key).filter(x => x !== f);
    if (bucket.length) seen.set(key, bucket); else seen.delete(key);
    cards.delete(f.id); frames = frames.filter(x => x !== f);
  }
  function visibleFrames() {
    const size = $("spriteSizeFilter").value, status = $("spriteStatusFilter").value;
    return frames.filter(f => (view === "*" || f.group === view)
      && (size === "all" || (size === "single" ? f.slots.length === 1 : f.slots.length > 1))
      && (status === "all" || f.status === status)
      && (!$("spriteHideTiny").checked || f.opaque > 8));
  }
  function animateFrames() {
    return current && current.group ? visibleFrames().filter(f => f.group === current.group) : [];
  }
  function stopAnimation() {
    clearInterval(playing); playing = null;
    $("playSprites").textContent = "▶ Анимация";
  }
  function draw(canvas, f) {
    canvas.width = f.w; canvas.height = f.h;
    const ctx = canvas.getContext("2d"), image = ctx.createImageData(f.w, f.h);
    // JSNES palette values are packed BGR; write RGBA explicitly.
    for (let i = 0; i < f.pixels.length; i++) {
      const c = f.pixels[i];
      image.data.set([c & 255, (c >>> 8) & 255, (c >>> 16) & 255, c >>> 24], i * 4);
    }
    ctx.putImageData(image, 0, 0);
  }
  function label(f) {
    const ranges = [];
    for (const slot of f.slots) {
      const last = ranges[ranges.length - 1];
      if (last && last[1] + 1 === slot) last[1] = slot;
      else ranges.push([slot, slot]);
    }
    return f.w + "×" + f.h + " · слоты " + ranges.map(([a,b]) => a === b ? a : a + "–" + b).join(", ");
  }
  function updatePreview() {
    const visible = visibleFrames(), f = current;
    const preview = $("spritePreview"), zoom = Number($("spriteZoom").value);
    for (const id of ["deleteSprite", "spriteAssignGroup", "spriteReviewStatus"]) $(id).disabled = !f;
    note.disabled = !f;
    $("prevSprite").disabled = $("nextSprite").disabled = visible.length < 2;
    const animation = animateFrames();
    $("playSprites").disabled = animation.length < 2 && !playing;
    $("spriteAnimationInfo").textContent = animation.length >= 2
      ? "Кадры группы в порядке обнаружения, не исходный тайминг."
      : "Для анимации назначь одной группе два или более видимых кадра.";
    if (!f) {
      preview.width = preview.height = 16;
      preview.style.width = preview.style.height = "64px";
      $("spritePreviewInfo").textContent = "Нет выбранного наблюдения.";
      $("spriteAssignGroup").value = "";
      $("spriteReviewStatus").value = "pending";
      delete note.dataset.frame;
    } else {
      draw(preview, f);
      preview.style.width = f.w * zoom + "px";
      preview.style.height = f.h * zoom + "px";
      $("spritePreviewInfo").textContent = (visible.indexOf(f) + 1) + "/" + visible.length + " · " + label(f) + " · " + f.opaque + " непрозр. пикс. · кадр " + f.frame;
      $("spriteAssignGroup").value = f.group;
      $("spriteReviewStatus").value = f.status;
      note.dataset.frame = f.frame;
    }
    for (const [id, card] of cards) {
      const selected = !!f && id === f.id;
      card.classList.toggle("selected", selected);
      card.setAttribute("aria-pressed", String(selected));
    }
  }
  function groupName(id) { return groups.find(g => g.id === id)?.name || "Без группы"; }
  function renderGroups() {
    const list = $("spriteGroupList");
    list.replaceChildren();
    for (const g of [{ id: "*", name: "Все наблюдения" }, { id: "", name: "Без группы" }, ...groups]) {
      const b = document.createElement("button"), name = document.createElement("span"), count = document.createElement("span");
      b.type = "button"; b.className = "btn sprite-group" + (view === g.id ? " active" : "");
      b.setAttribute("aria-pressed", String(view === g.id));
      name.textContent = g.name; count.className = "sprite-group-count"; count.textContent = g.id === "*" ? frames.length : frames.filter(f => f.group === g.id).length;
      b.append(name, count); b.onclick = () => { stopAnimation(); view = g.id; render(); }; list.append(b);
    }
    const select = $("spriteAssignGroup");
    select.replaceChildren(new Option("Без группы", ""));
    for (const g of groups) select.add(new Option(g.name, g.id));
    $("spriteRemoveGroup").disabled = loading || !view || view === "*";
    $("spriteCreateGroup").disabled = loading || !hash;
    $("spriteCreateGroup").textContent = current ? "Из выбранного" : "Создать группу";
  }
  function makeCard(f) {
    let card = cards.get(f.id);
    if (!card) {
      card = document.createElement("figure"); card.className = "sprite-card";
      card.tabIndex = 0; card.setAttribute("role", "button");
      const canvas = document.createElement("canvas"), cap = document.createElement("figcaption"), status = document.createElement("span");
      draw(canvas, f); canvas.style.width = f.w * 3 + "px"; canvas.style.height = f.h * 3 + "px";
      cap.textContent = f.w + "×" + f.h + " · " + f.slots.length + " сл.";
      status.className = "sprite-card-status";
      card.append(canvas, cap, status); cards.set(f.id, card);
      const choose = () => { stopAnimation(); current = f; updatePreview(); };
      card.onclick = choose;
      card.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(); } };
    }
    card.dataset.status = f.status;
    card.lastElementChild.textContent = statuses[f.status];
    card.title = label(f) + " · " + groupName(f.group) + " · " + statuses[f.status];
    return card;
  }
  function render() {
    const visible = visibleFrames();
    if (!visible.includes(current)) current = visible[0] || null;
    if (playing && animateFrames().length < 2) stopAnimation();
    renderGroups();
    library.replaceChildren(...visible.map(makeCard));
    if (!visible.length) {
      const empty = document.createElement("p"); empty.className = "sprite-empty";
      empty.textContent = loading ? "Загрузка локальной библиотеки…" : frames.length ? "Нет наблюдений по выбранным фильтрам." : "Сними кадр или включи автосбор во время работы ROM.";
      library.append(empty);
    }
    $("spritesInfo").textContent = loading ? "Загрузка наблюдений…" : "В библиотеке: " + frames.length + " / " + LIMIT + (lastAdded ? " (+" + lastAdded + " новых)" : "") + (frames.length >= LIMIT ? " · лимит" : "");
    $("spriteVisibleCount").textContent = "Показано " + visible.length + " из " + frames.length;
    $("clearSprites").disabled = !frames.length || loading;
    updatePreview();
  }
  function move(delta, candidates = visibleFrames()) {
    if (!candidates.length) return;
    current = candidates[(candidates.indexOf(current) + delta + candidates.length) % candidates.length];
    updatePreview();
  }
  $("prevSprite").onclick = () => { stopAnimation(); move(-1); };
  $("nextSprite").onclick = () => { stopAnimation(); move(1); };
  function play() {
    if (animateFrames().length < 2) return;
    playing = setInterval(() => move(1, animateFrames()), Number($("spriteSpeed").value));
    $("playSprites").textContent = "⏸ Стоп";
  }
  $("playSprites").onclick = () => { if (playing) stopAnimation(); else play(); };
  $("spriteSpeed").onchange = () => { if (playing) { stopAnimation(); play(); } };
  $("spriteZoom").onchange = updatePreview;
  for (const id of ["spriteSizeFilter", "spriteStatusFilter", "spriteHideTiny"]) $(id).onchange = () => { stopAnimation(); render(); };
  $("spriteCreateGroup").onclick = () => {
    const input = $("spriteGroupName"), name = input.value.trim();
    if (!hash || loading || !name) return;
    if (groups.some(g => g.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      $("spriteCaptureMessage").textContent = "Группа с таким названием уже есть."; return;
    }
    if (groups.length >= LIMIT) return;
    const id = "g" + nextId++;
    groups.push({ id, name });
    if (current) { current.group = id; }
    view = id; input.value = ""; stopAnimation(); render(); save();
  };
  $("spriteGroupName").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); $("spriteCreateGroup").click(); } };
  $("spriteRemoveGroup").onclick = () => {
    if (!view || view === "*" || !confirm("Удалить группу? Её наблюдения останутся без группы.")) return;
    frames.forEach(f => { if (f.group === view) f.group = ""; });
    groups = groups.filter(g => g.id !== view); view = "*"; stopAnimation(); render(); save();
  };
  $("spriteAssignGroup").onchange = () => {
    if (!current) return;
    current.group = $("spriteAssignGroup").value; stopAnimation(); render(); save();
  };
  $("spriteReviewStatus").onchange = () => {
    if (!current) return;
    current.status = $("spriteReviewStatus").value; stopAnimation(); render(); save();
  };
  $("deleteSprite").onclick = () => {
    if (!current) return;
    const visible = visibleFrames(), index = visible.indexOf(current);
    remove(current); current = visibleFrames()[Math.max(0, Math.min(index, visibleFrames().length - 1))] || null; stopAnimation(); lastAdded = 0; render(); save();
  };
  $("clearSprites").onclick = () => {
    if (!frames.length || !confirm("Удалить все наблюдения этого ROM? Названия групп сохранятся.")) return;
    $("autoSprites").checked = false;
    frames = []; seen.clear(); cards.clear(); current = null; lastAdded = 0;
    stopAnimation(); render(); save();
  };
  $("focusMode").onchange = () => {
    $("spriteSlotsField").hidden = $("focusMode").value !== "manual";
    $("spriteCaptureMessage").textContent = "Сборка по OAM — гипотеза. Проверь состав наблюдения.";
  };

  function visibleSprites(snap) {
    const h = snap.spriteSize ? 16 : 8, out = [];
    for (let slot = 0; slot < 64; slot++) {
      const i = slot * 4, y = snap.oam[i];
      if (y < 239) out.push({ slot, x: snap.oam[i + 3], y: y + 1, tile: snap.oam[i + 1], attr: snap.oam[i + 2], h });
    }
    return out;
  }
  function bounds(g) {
    const x = Math.min(...g.map(p => p.x)), y = Math.min(...g.map(p => p.y));
    return { x, y, w: Math.max(...g.map(p => p.x + 8)) - x, h: Math.max(...g.map(p => p.y + p.h)) - y };
  }
  function groupSprites(sprites) {
    const groups = [];
    for (const s of sprites) {
      const g = groups[groups.length - 1];
      if (g && s.slot === g[g.length - 1].slot + 1 &&
          g.some(p => Math.abs(p.x - s.x) <= 8 && Math.abs(p.y - s.y) <= p.h &&
            (Math.abs(p.x - s.x) < 8 || Math.abs(p.y - s.y) < p.h))) {
        const b = bounds([...g, s]);
        if (b.w <= 48 && b.h <= 48) { g.push(s); continue; }
      }
      groups.push([s]);
    }
    return groups;
  }
  function parseSlots(text) {
    const set = new Set();
    if (!text.trim()) return null;
    for (const token of text.trim().split(/[,;\s]+/)) {
      const m = /^(\d+)(?:-(\d+))?$/.exec(token);
      if (!m) return null;
      const a = Number(m[1]), b = Number(m[2] ?? m[1]);
      if (a > b || a < 0 || b > 63) return null;
      for (let i = a; i <= b; i++) set.add(i);
    }
    return set;
  }
  function compose(snap, g, b) {
    const { w, h, x, y } = b, pixels = new Uint32Array(w * h);
    // Lower OAM index is visually in front when sprite pixels overlap.
    for (const p of [...g].reverse()) {
      const bank = snap.spriteSize ? p.tile & 1 : snap.spPatternTable;
      const tile = snap.spriteSize ? p.tile & 254 : p.tile;
      for (let py = 0; py < p.h; py++) {
        const off = bank * 4096 + (tile + (py >> 3)) * 16 + (py & 7);
        const lo = snap.chr[off] || 0, hi = snap.chr[off + 8] || 0;
        for (let px = 0; px < 8; px++) {
          const bit = 7 - px, v = ((lo >> bit) & 1) | (((hi >> bit) & 1) << 1);
          if (!v) continue;
          const dx = p.x - x + (p.attr & 64 ? 7 - px : px);
          const dy = p.y - y + (p.attr & 128 ? p.h - 1 - py : py);
          pixels[dy * w + dx] = 0xff000000 | (snap.palColors[16 + (p.attr & 3) * 4 + v] & 0xffffff);
        }
      }
    }
    let opaque = 0;
    for (const c of pixels) if (c) opaque++;
    return { w, h, pixels, opaque, slots: g.map(p => p.slot), frame: snap.frame, group: "", status: "pending" };
  }
  function capture(auto = false) {
    if (loading || !hash || frames.length >= LIMIT) return;
    const snap = window.Emulator && Emulator.snapshotSprites();
    if (!snap) return;
    const sprites = visibleSprites(snap), mode = $("focusMode").value;
    let candidates;
    if (mode === "manual") {
      const slots = parseSlots($("spriteSlots").value);
      if (!slots) { $("spriteCaptureMessage").textContent = "Укажи слоты 0–63, например 0-7, 12."; return; }
      const selected = sprites.filter(p => slots.has(p.slot));
      if (!selected.length) { $("spriteCaptureMessage").textContent = "Выбранные слоты сейчас скрыты."; return; }
      candidates = [selected];
    } else candidates = mode === "single" ? sprites.map(p => [p]) : groupSprites(sprites);
    const added = [];
    for (const g of candidates) {
      if (frames.length >= LIMIT) break;
      const b = bounds(g);
      if (b.w > 128 || b.h > 128) {
        $("spriteCaptureMessage").textContent = "Слоты слишком далеко друг от друга (макс. 128×128)."; continue;
      }
      const f = compose(snap, g, b);
      if (!f.opaque || duplicate(f)) continue;
      f.id = nextId++; frames.push(f); register(f); added.push(f);
    }
    if (added.length) {
      lastAdded = added.length;
      if (!auto) {
        const visible = visibleFrames(), f = added.find(x => visible.includes(x));
        if (f) current = f;
      }
      render(); save();
    }
    if (!auto) $("spriteCaptureMessage").textContent = added.length ? "Добавлено наблюдений: " + added.length + "."
      : "Новых изображений нет: пустые и точные дубликаты пропущены.";
  }
  $("captureSprites").onclick = () => capture(false);
  window.addEventListener("nes:reset-research", async e => {
    const key = e.detail?.hash || "";
    stopAnimation();
    if (key && key === hash) { render(); return; }
    flush();
    const gen = ++generation;
    hash = key; loading = !!key; frames = []; groups = []; seen.clear(); cards.clear();
    current = null; view = "*"; nextId = 1; lastAdded = 0;
    $("spriteStorage").textContent = key ? "Чтение локальной библиотеки…" : "Наблюдения хранятся локально.";
    render();
    if (!key) return;
    try {
      await writeQueue;
      const data = await readProject(key);
      if (gen !== generation) return;
      if (data?.version === 1) {
        frames = data.frames.slice(0, LIMIT); groups = data.groups.slice(0, LIMIT); nextId = data.nextId;
        frames.forEach(register);
      }
      $("spriteStorage").textContent = "Наблюдения хранятся в этом браузере.";
    } catch {
      if (gen !== generation) return;
      $("spriteStorage").textContent = "Локальное хранилище недоступно.";
    }
    if (gen !== generation) return;
    loading = false; render();
    if (!$("tab-sprites").hidden && $("autoSprites").checked) capture(true);
  });
  window.addEventListener("nes:frame", e => {
    if ($("autoSprites").checked && !$("tab-sprites").hidden &&
        (!window.Emulator.running || e.detail % Number($("spriteCaptureRate").value) === 0)) capture(true);
  });
  window.addEventListener("nes:tab", e => {
    if (e.detail === "sprites" && $("autoSprites").checked) capture(true);
    else stopAnimation();
  });
  render();
})();
