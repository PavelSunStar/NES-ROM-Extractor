"use strict";
// Generic OAM observations, local user annotations and heuristic composition.
(() => {
  const $ = id => document.getElementById(id);
  const library = $("spritesLibrary"), note = document.querySelector('[data-note="spritePreviewInfo"]');
  const LIMIT = 300, statuses = { pending: "Не проверено", confirmed: "Подтверждено", rejected: "Отклонено" };
  let frames = [], groups = [], current = null, view = "*", playing = null, nextId = 1;
  let hash = "", loading = false, generation = 0, saveTimer = null, writeQueue = Promise.resolve();
  let dbPromise, lastAdded = 0;
  const seen = new Map(), cards = new Map(), marked = new Set(), suggested = new Map();
  const trimCache = new WeakMap(), signatureCache = new WeakMap();
  let timelineSignature = "", splitFrame = null;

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
    const data = { version: 1, nextId, groups: groups.map(g => ({ ...g, sequence: [...(g.sequence || [])] })), frames: frames.map(f => ({ ...f })) };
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
    return (seen.get(fingerprint(f)) || []).find(other => f.pixels.every((p, i) => p === other.pixels[i]));
  }
  function remove(f) {
    const key = fingerprint(f), bucket = seen.get(key).filter(x => x !== f);
    if (bucket.length) seen.set(key, bucket); else seen.delete(key);
    cards.delete(f.id); marked.delete(f.id); suggested.delete(f.id); frames = frames.filter(x => x !== f);
    syncSequences();
  }
  function visibleFrames() {
    const size = $("spriteSizeFilter").value, status = $("spriteStatusFilter").value;
    const items=groupOf(view)?groupFrames(view):frames;
    return items.filter(f => (view === "*" || f.group === view)
      && (!$("spriteCandidatesOnly").checked || marked.has(f.id) || suggested.has(f.id))
      && (size === "all" || (size === "single" ? f.slots.length === 1 : f.slots.length > 1))
      && (status === "all" || f.status === status)
      && (!$("spriteHideTiny").checked || f.opaque > 8));
  }
  function groupOf(id) { return groups.find(g => g.id === id); }
  function syncSequences() {
    for (const g of groups) {
      const members = frames.filter(f => f.group === g.id).map(f => f.id);
      const old = [...new Set(g.sequence || [])].filter(id => members.includes(id));
      g.sequence = [...old, ...members.filter(id => !old.includes(id))];
    }
  }
  function groupFrames(id) {
    const g = groupOf(id);
    return g ? (g.sequence || []).map(id => frames.find(f => f.id === id)).filter(Boolean) : [];
  }
  function animateFrames() {
    const visible = new Set(visibleFrames());
    return current && current.group ? groupFrames(current.group).filter(f => visible.has(f)) : [];
  }
  function stopAnimation() {
    clearTimeout(playing); playing = null;
    $("playSprites").textContent = "▶ Анимация";
  }
  function trimBounds(f) {
    if (trimCache.has(f)) return trimCache.get(f);
    let x = f.w, y = f.h, right = 0, bottom = 0;
    for (let j = 0; j < f.h; j++) for (let i = 0; i < f.w; i++) {
      if (!f.pixels[j*f.w+i]) continue;
      x = Math.min(x,i); y = Math.min(y,j); right = Math.max(right,i+1); bottom = Math.max(bottom,j+1);
    }
    const b = right ? { x, y, w: right-x, h: bottom-y } : { x: 0, y: 0, w: f.w, h: f.h };
    trimCache.set(f,b); return b;
  }
  function fullBounds(f) { return {x:0,y:0,w:f.w,h:f.h}; }
  function pictureBounds(f) { return $("spriteTrim").checked ? trimBounds(f) : fullBounds(f); }
  function unionBounds(items) {
    const b = items.map(pictureBounds);
    const x = Math.min(...b.map(r=>r.x)), y = Math.min(...b.map(r=>r.y));
    return {x,y,w:Math.max(...b.map(r=>r.x+r.w))-x,h:Math.max(...b.map(r=>r.y+r.h))-y};
  }
  function draw(canvas, f, b = fullBounds(f)) {
    canvas.width = b.w; canvas.height = b.h;
    const ctx = canvas.getContext("2d"), image = ctx.createImageData(b.w,b.h);
    for (let y=0;y<b.h;y++) for (let x=0;x<b.w;x++) {
      const sx=x+b.x, sy=y+b.y;
      if (sx<0 || sy<0 || sx>=f.w || sy>=f.h) continue;
      const c=f.pixels[sy*f.w+sx], i=(y*b.w+x)*4;
      image.data[i]=c&255; image.data[i+1]=(c>>>8)&255; image.data[i+2]=(c>>>16)&255; image.data[i+3]=c>>>24;
    }
    ctx.putImageData(image,0,0);
  }
  function thumbnail(canvas,f,scale=3) {
    const b=pictureBounds(f); draw(canvas,f,b);
    canvas.style.width=b.w*scale+"px"; canvas.style.height=b.h*scale+"px";
  }
  function label(f) {
    const ranges = [];
    for (const slot of f.slots) {
      const last = ranges[ranges.length - 1];
      if (last && last[1] + 1 === slot) last[1] = slot;
      else ranges.push([slot, slot]);
    }
    return f.w + "×" + f.h + (f.region ? " · область исходного наблюдения №"+f.region.parentId+" · исходные слоты " : " · слоты ") + ranges.map(([a,b]) => a === b ? a : a + "–" + b).join(", ");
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
      ? "Настроенный порядок группы; при воспроизведении учитываются фильтры."
      : "Для анимации назначь одной группе два или более видимых кадра.";
    if (!f) {
      preview.width = preview.height = 16;
      preview.style.width = preview.style.height = "64px";
      $("spritePreviewInfo").textContent = "Нет выбранного наблюдения.";
      $("spriteAssignGroup").value = "";
      $("spriteReviewStatus").value = "pending";
      delete note.dataset.frame;
    } else {
      const b = playing && animation.length ? unionBounds(animation) : pictureBounds(f);
      draw(preview,f,b);
      preview.style.width=b.w*zoom+"px"; preview.style.height=b.h*zoom+"px";
      const trimmed = trimBounds(f);
      $("spritePreviewInfo").textContent = (visible.indexOf(f)+1)+"/"+visible.length+" · "+label(f)+
        (f.w!==trimmed.w || f.h!==trimmed.h ? " · видимое "+trimmed.w+"×"+trimmed.h : "")+
        " · "+f.opaque+" непрозр. пикс. · кадр "+f.frame;
      $("spriteAssignGroup").value = f.group;
      $("spriteReviewStatus").value = f.status;
      note.dataset.frame = f.frame;
    }
    for (const [id, card] of cards) {
      const selected = !!f && id === f.id;
      card.classList.toggle("selected", selected);
      card.setAttribute("aria-pressed", String(selected));
    }
    updateBatch();
    renderTimeline();
    renderSplit();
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
    const batch = $("spriteBatchGroup"), target = batch.value;
    const placeholder=new Option("Выбрать группу","?",true,true); placeholder.disabled=true;
    batch.replaceChildren(placeholder,new Option("Без группы", ""));
    for (const g of groups) batch.add(new Option(g.name,g.id));
    if ([...batch.options].some(o=>o.value===target)) batch.value=target;
    $("spriteCreateGroup").textContent = marked.size || current ? "Из выбранного" : "Создать группу";
  }
  function makeCard(f) {
    let card = cards.get(f.id);
    if (!card) {
      card = document.createElement("figure"); card.className = "sprite-card";
      card.tabIndex = 0; card.setAttribute("role", "button");
      const canvas = document.createElement("canvas"), cap = document.createElement("figcaption"), status = document.createElement("span");
      thumbnail(canvas,f);
      const check=document.createElement("input"), score=document.createElement("span");
      check.type="checkbox"; check.className="sprite-mark"; check.setAttribute("aria-label","Выбрать наблюдение "+f.id);
      check.onclick=e=>e.stopPropagation();
      check.onkeydown=e=>e.stopPropagation();
      check.onchange=()=>{ if(check.checked) marked.add(f.id); else marked.delete(f.id); if($("spriteCandidatesOnly").checked) render(); else updateBatch(); };
      score.className="sprite-score";
      cap.textContent = f.w + "×" + f.h + " · " + f.slots.length + " сл.";
      status.className = "sprite-card-status";
      card.append(check, score, canvas, cap, status); cards.set(f.id, card);
      const choose = () => { stopAnimation(); current = f; updatePreview(); };
      card.onclick = choose;
      card.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(); } };
    }
    card.dataset.id = f.id;
    card.dataset.status = f.status;
    card.lastElementChild.textContent = statuses[f.status];
    card.title = label(f) + " · " + groupName(f.group) + " · " + statuses[f.status];
    return card;
  }
  function render() {
    syncSequences();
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
  function delay(f) { return f.duration || Number($("spriteSpeed").value); }
  function schedule() {
    const candidates=animateFrames();
    if(candidates.length<2) { stopAnimation(); updatePreview(); return; }
    playing=setTimeout(()=>{
      move(1,animateFrames());
      if(playing) schedule();
    },delay(current));
  }
  function play() {
    if (animateFrames().length < 2) return;
    schedule(); $("playSprites").textContent = "⏸ Стоп"; updatePreview();
  }
  $("playSprites").onclick = () => { if (playing) { stopAnimation(); updatePreview(); } else play(); };
  $("spriteSpeed").onchange = () => { if (playing) { stopAnimation(); play(); } else renderTimeline(); };
  $("spriteZoom").onchange = updatePreview;
  $("spriteTrim").onchange = () => {
    cards.forEach((card,id)=>{ const f=frames.find(f=>f.id===id); if(f) thumbnail(card.querySelector("canvas"),f); });
    timelineSignature=""; splitFrame=null; updatePreview();
  };
  for (const id of ["spriteSizeFilter", "spriteStatusFilter", "spriteHideTiny", "spriteCandidatesOnly"]) $(id).onchange = () => { stopAnimation(); render(); };
  $("spriteCreateGroup").onclick = () => {
    const input = $("spriteGroupName"), name = input.value.trim();
    if (!hash || loading || !name) return;
    if (groups.some(g => g.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      $("spriteCaptureMessage").textContent = "Группа с таким названием уже есть."; return;
    }
    if (groups.length >= LIMIT) return;
    const id = "g" + nextId++;
    groups.push({ id, name, sequence: [] });
    const selection = marked.size ? frames.filter(f=>marked.has(f.id)) : current ? [current] : [];
    selection.forEach(f=>f.group=id); marked.clear(); suggested.clear(); $("spriteCandidatesOnly").checked=false;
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
    frames = []; seen.clear(); cards.clear(); marked.clear(); suggested.clear(); $("spriteCandidatesOnly").checked=false; current = null; lastAdded = 0;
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
  function combineParts(parts, frame, partsFrame = frame) {
    const b=bounds(parts), pixels=new Uint32Array(b.w*b.h);
    const sorted=[...parts].sort((a,b)=>a.slot-b.slot);
    for(const p of [...sorted].reverse()) for(let y=0;y<p.h;y++) for(let x=0;x<8;x++) {
      const c=p.pixels[y*8+x];
      if(c) pixels[(p.y-b.y+y)*b.w+p.x-b.x+x]=c;
    }
    let opaque=0; for(const c of pixels) if(c) opaque++;
    return {w:b.w,h:b.h,pixels,opaque,slots:sorted.map(p=>p.slot),frame,group:"",status:"pending",
      parts:sorted.map(p=>({...p,x:p.x-b.x,y:p.y-b.y})),partsFrame};
  }
  function compose(snap, g, b) {
    const parts=g.map(p=>{
      const pixels=new Uint32Array(8*p.h);
      const bank=snap.spriteSize?p.tile&1:snap.spPatternTable, tile=snap.spriteSize?p.tile&254:p.tile;
      for(let py=0;py<p.h;py++) {
        const off=bank*4096+(tile+(py>>3))*16+(py&7), lo=snap.chr[off]||0, hi=snap.chr[off+8]||0;
        for(let px=0;px<8;px++) {
          const bit=7-px,v=((lo>>bit)&1)|(((hi>>bit)&1)<<1);
          if(!v) continue;
          const dx=p.attr&64?7-px:px, dy=p.attr&128?p.h-1-py:py;
          pixels[dy*8+dx]=0xff000000|(snap.palColors[16+(p.attr&3)*4+v]&0xffffff);
        }
      }
      return {slot:p.slot,x:p.x-b.x,y:p.y-b.y,w:8,h:p.h,pixels};
    });
    return combineParts(parts,snap.frame);
  }
  function addObservations(candidates) {
    const added=[]; let enriched=0;
    for(const f of candidates) {
      if(!f.opaque) continue;
      const existing=duplicate(f);
      if(existing) {
        // Only attach a new actual OAM observation when the full image and slots match.
        // Its capture frame is explicitly tracked separately from the legacy composite.
        if(!existing.parts && !existing.region && f.parts && existing.slots.join(",")===f.slots.join(",")) {
          existing.parts=f.parts; existing.partsFrame=f.partsFrame; enriched++;
          if(existing===current) splitFrame=null;
        }
        continue;
      }
      if(frames.length>=LIMIT) continue;
      f.id=nextId++; frames.push(f); register(f); added.push(f);
    }
    if(added.length||enriched) save();
    return {added,enriched};
  }
  function capture(auto = false) {
    if (loading || !hash) return;
    if (frames.length >= LIMIT) {
      if(!auto) $("spriteCaptureMessage").textContent="Библиотека заполнена. Удали ненужные наблюдения.";
      return;
    }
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
    const observations = [];
    for (const g of candidates) {
      const b = bounds(g);
      if (b.w > 128 || b.h > 128) {
        $("spriteCaptureMessage").textContent = "Слоты слишком далеко друг от друга (макс. 128×128)."; continue;
      }
      observations.push(compose(snap,g,b));
    }
    const {added,enriched}=addObservations(observations);
    if (added.length || enriched) {
      lastAdded = added.length;
      if (!auto) {
        const visible = visibleFrames(), f = added.find(x => visible.includes(x));
        if (f) current = f;
      }
      render(); save();
    }
    if (!auto) $("spriteCaptureMessage").textContent = added.length || enriched ? "Добавлено: "+added.length+(enriched?" · уточнён состав: "+enriched:"")+"."
      : "Новых изображений нет: пустые и точные дубликаты пропущены.";
  }
  function updateBatch() {
    const visible=visibleFrames(), hidden=marked.size-visible.filter(f=>marked.has(f.id)).length;
    $("spriteMarkedCount").textContent="Выбрано "+marked.size+(hidden?" ("+hidden+" скрыто фильтрами)":"");
    $("spriteFindSimilar").disabled=!current||loading;
    $("spriteSelectAll").disabled=!visible.length;
    $("spriteDeselectAll").disabled=!marked.size;
    $("spriteBatchAssign").disabled=!marked.size||loading||$("spriteBatchGroup").value==="?";
    $("spriteCreateGroup").textContent=marked.size?"Группа из "+marked.size:current?"Из выбранного":"Создать группу";
    for(const [id,card] of cards) {
      card.classList.toggle("marked",marked.has(id)); card.classList.toggle("suggested",suggested.has(id));
      card.querySelector(".sprite-mark").checked=marked.has(id);
      card.querySelector(".sprite-score").textContent=suggested.has(id)?Math.round(suggested.get(id)*100)+"%":"";
    }
  }
  function signature(f) {
    if(signatureCache.has(f)) return signatureCache.get(f);
    const b=trimBounds(f), mask=new Float32Array(64), cells=new Uint16Array(64), colors=new Map();
    for(let y=0;y<b.h;y++) for(let x=0;x<b.w;x++) {
      const i=Math.min(7,Math.floor(y*8/b.h))*8+Math.min(7,Math.floor(x*8/b.w));
      cells[i]++;
      const p=f.pixels[(y+b.y)*f.w+x+b.x];
      if(!p) continue;
      mask[i]++;
      const color=p&0xffffff; colors.set(color,(colors.get(color)||0)+1/f.opaque);
    }
    for(let i=0;i<64;i++) if(cells[i]) mask[i]/=cells[i];
    const value={b,mask,colors}; signatureCache.set(f,value); return value;
  }
  function similarity(a,b) {
    const p=signature(a),q=signature(b);
    const size=(Math.min(p.b.w,q.b.w)/Math.max(p.b.w,q.b.w)+Math.min(p.b.h,q.b.h)/Math.max(p.b.h,q.b.h))/2;
    let intersect=0,union=0,flipIntersect=0,flipUnion=0,color=0;
    for(let i=0;i<64;i++) {
      const mirrored=(i&56)+(7-(i&7));
      intersect+=Math.min(p.mask[i],q.mask[i]); union+=Math.max(p.mask[i],q.mask[i]);
      flipIntersect+=Math.min(p.mask[i],q.mask[mirrored]); flipUnion+=Math.max(p.mask[i],q.mask[mirrored]);
    }
    for(const [c,n] of p.colors) color+=Math.min(n,q.colors.get(c)||0);
    const shape=Math.max(union?intersect/union:0,flipUnion?flipIntersect/flipUnion:0);
    const slot=a.slots.length && b.slots.length ? Math.min(a.slots.length,b.slots.length)/Math.max(a.slots.length,b.slots.length):0;
    return .28*size+.36*shape+.26*color+.10*slot;
  }
  $("spriteFindSimilar").onclick=()=>{
    if(!current) return;
    stopAnimation();
    const anchor=current;
    marked.clear(); suggested.clear(); marked.add(anchor.id);
    // Compare visual shape, palette and size only. Do not infer identity or assign automatically.
    const options=frames.filter(f=>f!==anchor&&!f.group&&f.status!=="rejected"&&
      (!$("spriteHideTiny").checked||f.opaque>8)).map(f=>({f,score:similarity(anchor,f)}))
      .filter(x=>x.score>=.68).sort((a,b)=>b.score-a.score).slice(0,20);
    for(const {f,score} of options) { marked.add(f.id); suggested.set(f.id,score); }
    view="*"; $("spriteSizeFilter").value="all"; $("spriteStatusFilter").value="all"; $("spriteCandidatesOnly").checked=true;
    $("spriteSimilarInfo").textContent=options.length
      ? "Предложено "+options.length+" похожих кадров. Проценты — эвристическая оценка внешнего сходства, не вероятность. Сними лишние отметки перед назначением."
      : "Похожих свободных кадров не найдено. Можно отметить другие вручную.";
    render();
    if(anchor.group) $("spriteBatchGroup").value=anchor.group;
    updateBatch();
  };
  $("spriteSelectAll").onclick=()=>{ visibleFrames().forEach(f=>marked.add(f.id)); updateBatch(); };
  $("spriteDeselectAll").onclick=()=>{
    marked.clear(); suggested.clear(); $("spriteCandidatesOnly").checked=false; render();
    $("spriteSimilarInfo").textContent="Выбор снят. Можно снова отметить кадры или найти похожие.";
  };
  $("spriteBatchGroup").onchange=updateBatch;
  $("spriteBatchAssign").onclick=()=>{
    if(!marked.size) return;
    const id=$("spriteBatchGroup").value;
    if(id==="?"||(id&&!groupOf(id))) return;
    const selected=frames.filter(f=>marked.has(f.id));
    selected.forEach(f=>f.group=id);
    marked.clear(); suggested.clear(); $("spriteCandidatesOnly").checked=false; stopAnimation(); render(); save();
    $("spriteSimilarInfo").textContent="Назначено наблюдений: "+selected.length+" · "+groupName(id)+".";
  };

  function showTimelineFrame(f) {
    stopAnimation();
    if(!visibleFrames().includes(f)) {
      view=f.group||"*";
      $("spriteSizeFilter").value=$("spriteStatusFilter").value="all";
      $("spriteHideTiny").checked=false; $("spriteCandidatesOnly").checked=false;
      current=f; render();
    } else { current=f; updatePreview(); }
  }
  function renderTimeline() {
    const id=current?.group || (groupOf(view)?view:""), g=groupOf(id), items=groupFrames(id);
    $("spriteTimelineInfo").textContent=g?groupName(id)+" · "+items.length+" кадр.":"Выбери кадр группы";
    const list=$("spriteTimelineList");
    // Never rebuild input controls on each animation tick or autocollect frame.
    const sig=JSON.stringify([id,$("spriteSpeed").value,$("spriteTrim").checked,items.map(f=>[f.id,f.duration||0])]);
    if(sig!==timelineSignature) {
      timelineSignature=sig; list.replaceChildren();
      if(!items.length) { const p=document.createElement("p"); p.className="dim"; p.textContent="Назначь наблюдения одной группе, чтобы настроить последовательность."; list.append(p); }
      for(const [index,f] of items.entries()) {
        const row=document.createElement("div"); row.className="sprite-timeline-row"; row.dataset.id=f.id;
        const choose=document.createElement("button"), canvas=document.createElement("canvas"), caption=document.createElement("span");
        choose.type="button"; choose.className="btn sprite-sequence-frame"; thumbnail(canvas,f,2);
        caption.textContent=(index+1)+". Кадр "+f.frame; choose.append(canvas,caption); choose.onclick=()=>showTimelineFrame(f);
        const field=document.createElement("label"), input=document.createElement("input");
        field.className="sprite-label"; field.textContent="мс"; input.type="number"; input.min="40"; input.max="3000"; input.step="1";
        input.value=f.duration||""; input.placeholder=$("spriteSpeed").value; input.setAttribute("aria-label","Длительность кадра "+(index+1)+", мс");
        input.onchange=()=>{
          if(input.value==="") delete f.duration;
          else f.duration=Math.max(40,Math.min(3000,Math.round(Number(input.value)||Number($("spriteSpeed").value))));
          stopAnimation(); timelineSignature=""; updatePreview(); save();
        };
        field.append(input);
        const arrows=document.createElement("div"); arrows.className="sprite-sequence-arrows";
        for(const [d,txt] of [[-1,"↑"],[1,"↓"]]) {
          const btn=document.createElement("button"); btn.type="button"; btn.className="btn"; btn.textContent=txt;
          btn.setAttribute("aria-label",d<0?"Передвинуть кадр раньше":"Передвинуть кадр позже");
          btn.disabled=index+d<0||index+d>=items.length;
          btn.onclick=()=>{
            stopAnimation(); const seq=g.sequence, i=seq.indexOf(f.id); if(i+d<0||i+d>=seq.length) return;
            [seq[i],seq[i+d]]=[seq[i+d],seq[i]]; timelineSignature=""; render(); save();
          };
          arrows.append(btn);
        }
        row.append(choose,field,arrows); list.append(row);
      }
    }
    for(const r of list.querySelectorAll(".sprite-timeline-row")) r.classList.toggle("active",Number(r.dataset.id)===current?.id);
  }

  function rectBounds() {
    if(!current) return null;
    const [x,y,w,h]=["X","Y","W","H"].map(k=>Number($("spriteRect"+k).value));
    if(![x,y,w,h].every(Number.isInteger)||x<0||y<0||w<1||h<1||x+w>current.w||y+h>current.h) return null;
    return {x,y,w,h};
  }
  function outline(canvas,f,rects) {
    // Scale the guide itself so it stays visible even on 1px-wide selections.
    const raw=document.createElement("canvas"); draw(raw,f);
    const scale=4; canvas.width=f.w*scale; canvas.height=f.h*scale;
    const ctx=canvas.getContext("2d"); ctx.imageSmoothingEnabled=false;
    ctx.drawImage(raw,0,0,canvas.width,canvas.height);
    ctx.strokeStyle="#70dbc0"; ctx.lineWidth=1.5;
    for(const b of rects) ctx.strokeRect(b.x*scale+.75,b.y*scale+.75,Math.max(1,b.w*scale-1.5),Math.max(1,b.h*scale-1.5));
  }
  function drawPartMap(f) {
    const chosen=new Set([...$("spriteParts").querySelectorAll("input:checked")].map(el=>Number(el.value)));
    outline($("spritePartMap"),f,f.parts.filter(p=>chosen.has(p.slot)));
  }
  function updateRect() {
    const b=rectBounds(), canvas=$("spriteRectPreview");
    $("spriteExtractRect").disabled=!b||frames.length>=LIMIT;
    if(current) outline($("spriteRectSource"),current,b?[b]:[]);
    if(!b) { canvas.width=canvas.height=1; canvas.style.width=canvas.style.height="1px"; return; }
    draw(canvas,current,b); canvas.style.width=b.w*4+"px"; canvas.style.height=b.h*4+"px";
  }
  let dragStart=null;
  function rectPoint(e) {
    const r=$("spriteRectSource").getBoundingClientRect();
    return {x:Math.max(0,Math.min(current.w-1,Math.floor((e.clientX-r.left)/r.width*current.w))),
      y:Math.max(0,Math.min(current.h-1,Math.floor((e.clientY-r.top)/r.height*current.h)))};
  }
  function dragRect(e) {
    if(!dragStart||current!==dragStart.frame) return;
    const p=rectPoint(e), a=dragStart;
    for(const [k,v] of [["X",Math.min(a.x,p.x)],["Y",Math.min(a.y,p.y)],["W",Math.abs(p.x-a.x)+1],["H",Math.abs(p.y-a.y)+1]]) $("spriteRect"+k).value=v;
    updateRect();
  }
  $("spriteRectSource").onpointerdown=e=>{
    if(!current||e.button!==0) return; e.preventDefault();
    dragStart={...rectPoint(e),frame:current}; e.currentTarget.setPointerCapture(e.pointerId); dragRect(e);
  };
  $("spriteRectSource").onpointermove=dragRect;
  $("spriteRectSource").onpointerup=e=>{dragRect(e);dragStart=null;};
  $("spriteRectSource").onlostpointercapture=()=>{dragStart=null;};
  function renderSplit() {
    const panel=$("spriteSplitPanel"), f=current;
    $("spriteSplitInfo").textContent=f?(f.parts?f.parts.length+" слотов":"Область изображения"):"Выбери наблюдение";
    if(!panel.open) return;
    if(splitFrame===f && f!==null) {
      const checked=$("spriteParts").querySelectorAll("input:checked").length;
      if(f.parts) drawPartMap(f);
      $("spriteExtractParts").disabled=!checked||frames.length>=LIMIT;
      $("spriteExtractEach").disabled=!checked||frames.length>=LIMIT;
      $("spriteExtractRect").disabled=!rectBounds()||frames.length>=LIMIT;
      return;
    }
    splitFrame=f; const list=$("spriteParts"); list.replaceChildren();
    $("spriteSplitMessage").textContent="";
    $("spritePartsActions").hidden=!f?.parts;
    $("spritePartMapBox").hidden=!f?.parts;
    $("spriteRectEditor").hidden=!f||!!f.parts;
    $("spriteSplitHelp").textContent=!f?"Выбери наблюдение в библиотеке.":f.parts
      ?"Отметь исходные слоты, чтобы создать новые наблюдения. Исходное сохранится."+(f.partsFrame!==f.frame?" Состав подтверждён повторным захватом в кадре "+f.partsFrame+".":"")
      :"Для старого наблюдения сохранено только составное изображение. Выдели прямоугольную область мышью или числовыми полями. Скрытые слои OAM восстановить нельзя.";
    if(!f) return;
    if(f.parts) {
      for(const p of f.parts) {
        const item=document.createElement("label"), check=document.createElement("input"), canvas=document.createElement("canvas"), text=document.createElement("span");
        item.className="sprite-part"; check.type="checkbox"; check.value=p.slot;
        check.setAttribute("aria-label","Слот "+p.slot); check.onchange=()=>renderSplit();
        draw(canvas,p); canvas.style.width=8*4+"px"; canvas.style.height=p.h*4+"px";
        text.textContent="Слот "+p.slot+" · "+p.x+","+p.y; item.append(check,canvas,text); list.append(item);
      }
      $("spriteExtractParts").disabled=$("spriteExtractEach").disabled=true;
      drawPartMap(f);
    } else {
      const b=trimBounds(f);
      for(const [k,v,max] of [["X",b.x,f.w-1],["Y",b.y,f.h-1],["W",b.w,f.w],["H",b.h,f.h]]) {
        const el=$("spriteRect"+k); el.value=v; el.max=max;
      }
      updateRect();
    }
  }
  $("spriteSplitPanel").ontoggle=()=>{
    if($("spriteSplitPanel").open) { stopAnimation(); splitFrame=null; updatePreview(); }
  };
  for(const key of ["X","Y","W","H"]) $("spriteRect"+key).oninput=updateRect;
  function splitAdd(candidates) {
    const {added,enriched}=addObservations(candidates);
    if(added.length||enriched) { lastAdded=added.length; render(); save(); }
    $("spriteSplitMessage").textContent=added.length?"Создано новых наблюдений: "+added.length+". Они в группе «Без группы». Исходное не изменено."
      :"Новые наблюдения не добавлены: пустая область, точные дубликаты или лимит библиотеки.";
  }
  function extractParts(each) {
    if(!current?.parts) return;
    const chosen=new Set([...$("spriteParts").querySelectorAll("input:checked")].map(el=>Number(el.value)));
    const parts=current.parts.filter(p=>chosen.has(p.slot)); if(!parts.length) return;
    const targets=each?parts.map(p=>[p]):[parts];
    splitAdd(targets.map(p=>combineParts(p,current.partsFrame??current.frame)));
  }
  $("spriteExtractParts").onclick=()=>extractParts(false);
  $("spriteExtractEach").onclick=()=>extractParts(true);
  $("spriteExtractRect").onclick=()=>{
    const f=current,b=rectBounds(); if(!f||!b) return;
    const pixels=new Uint32Array(b.w*b.h); let opaque=0;
    for(let y=0;y<b.h;y++) for(let x=0;x<b.w;x++) {
      const p=f.pixels[(y+b.y)*f.w+x+b.x]; pixels[y*b.w+x]=p; if(p) opaque++;
    }
    splitAdd([{w:b.w,h:b.h,pixels,opaque,slots:[...f.slots],frame:f.frame,group:"",status:"pending",
      region:{parentId:f.id,x:b.x,y:b.y}}]);
  };
  $("captureSprites").onclick = () => capture(false);
  window.addEventListener("nes:reset-research", async e => {
    const key = e.detail?.hash || "";
    stopAnimation();
    if (key && key === hash) { render(); return; }
    flush();
    const gen = ++generation;
    hash = key; loading = !!key; frames = []; groups = []; seen.clear(); cards.clear(); marked.clear(); suggested.clear(); splitFrame=null; timelineSignature="";
    current = null; view = "*"; nextId = 1; lastAdded = 0; $("spriteCandidatesOnly").checked=false;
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
