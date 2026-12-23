"use strict";
// NES ROM Extractor — дизайн-макет главного экрана.
// Настоящее: загрузка ROM, разбор заголовка iNES, SHA-256.
// Демонстрационное: сеанс, события временной шкалы, экран.

const $ = (id) => document.getElementById(id);
const log = (msg) => { $("console").innerHTML = '<span class="ok">●</span> ' + msg; };

// --- Конвейер этапов ---
$("pipeline").addEventListener("click", (e) => {
  const btn = e.target.closest(".step");
  if (!btn) return;
  document.querySelectorAll(".step").forEach((s) => s.classList.toggle("active", s === btn));
  log("Этап: " + btn.textContent.trim());
});

// --- Демо-сеанс: события на временной шкале ---
const EVENTS = [
  { frame: 2,   kind: "",     text: "START нажат" },
  { frame: 122, kind: "",     text: "уровень 1-1 загружен, камера x=0" },
  { frame: 180, kind: "",     text: "бег вправо, player.x растёт" },
  { frame: 242, kind: "warn", text: "прыжок RIGHT+A" },
  { frame: 285, kind: "bad",  text: "первое расхождение клона (демо)" },
];
const TOTAL = 300;
const timeline = $("timeline");
for (const ev of EVENTS) {
  const el = document.createElement("div");
  el.className = "ev " + ev.kind;
  el.style.left = (ev.frame / TOTAL * 100) + "%";
  el.title = "кадр " + ev.frame + ": " + ev.text;
  timeline.appendChild(el);
}
const playhead = document.createElement("div");
playhead.className = "playhead";
timeline.appendChild(playhead);

function inputAt(frame) {
  if (frame < 2) return "NONE";
  if (frame < 4) return "START";
  if (frame < 122) return "NONE";
  if (frame < 242) return "RIGHT";
  if (frame < 272) return "RIGHT+A";
  return "RIGHT";
}

function showFrame(frame) {
  $("frameLabel").textContent = "кадр " + frame + " / " + TOTAL;
  $("inputLabel").textContent = "ввод: " + inputAt(frame);
  playhead.style.left = (frame / TOTAL * 100) + "%";
  const ev = [...EVENTS].reverse().find((e) => e.frame <= frame);
  $("eventInfo").textContent = ev
    ? "кадр " + ev.frame + "\n" + ev.text + "\nввод: " + inputAt(frame)
    : "Прогрев: игра ещё не стартовала.";
  drawDemo(frame);
}
$("frameSlider").addEventListener("input", (e) => showFrame(+e.target.value));

let playing = false, timer = null;
$("playBtn").addEventListener("click", () => {
  if (window.Emulator && Emulator.loadedName) {
    $("playBtn").textContent = Emulator.toggle() ? "⏸" : "▶";
    return;
  }
  playing = !playing;
  $("playBtn").textContent = playing ? "⏸" : "▶";
  clearInterval(timer);
  if (playing) timer = setInterval(() => {
    let f = +$("frameSlider").value + 1;
    if (f > TOTAL) { f = 0; }
    $("frameSlider").value = f;
    showFrame(f);
  }, 33);
});

// --- Демо-экран: небо, земля, бегущий квадратик-герой ---
function drawDemo(frame) {
  const ctx = $("screen").getContext("2d");
  ctx.fillStyle = "#5c94fc"; ctx.fillRect(0, 0, 256, 240);
  ctx.fillStyle = "#c84c0c"; ctx.fillRect(0, 208, 256, 32);
  ctx.fillStyle = "#00a800";
  for (let x = -((frame * 2) % 64); x < 256; x += 64) ctx.fillRect(x, 176, 32, 32);
  const jump = frame >= 242 && frame < 272 ? Math.sin((frame - 242) / 30 * Math.PI) * 48 : 0;
  ctx.fillStyle = "#e7402e";
  ctx.fillRect(56, 192 - jump, 16, 16);
  ctx.fillStyle = "#fff";
  ctx.font = "8px monospace";
  ctx.fillText("DEMO", 8, 14);
}
showFrame(0);

// --- Настоящая загрузка ROM ---
async function sha256(buf) {
  const hash = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function loadRom(file) {
  const buf = await file.arrayBuffer();
  const b = new Uint8Array(buf);
  if (b.length < 16 || b[0] !== 0x4e || b[1] !== 0x45 || b[2] !== 0x53 || b[3] !== 0x1a) {
    log("Это не NES ROM: нет заголовка iNES.");
    return;
  }
  const prg = b[4] * 16, chr = b[5] * 8;
  const mapper = (b[6] >> 4) | (b[7] & 0xf0);
  const mirroring = (b[6] & 8) ? "four-screen" : (b[6] & 1) ? "vertical" : "horizontal";
  const hash = await sha256(buf);
  $("dropHint").style.display = "none";
  $("romInfo").classList.remove("dim");
  $("romInfo").textContent =
    "файл: " + file.name + "\n" +
    "размер: " + b.length + " байт\n" +
    "PRG: " + prg + " КБ, CHR: " + chr + " КБ\n" +
    "mapper: " + mapper + ", зеркало: " + mirroring + "\n" +
    "SHA-256: " + hash;
  $("projectTree").innerHTML =
    "<li>▦ " + file.name + "</li>" +
    "<li class='dim'>mapper " + mapper + " · PRG " + prg + " КБ · CHR " + chr + " КБ</li>";
  log("ROM загружена локально. SHA-256 зафиксирован, файл никуда не отправлялся.");
  if (window.Emulator) {
    await Emulator.load(file.name, buf);
    $("playBtn").textContent = "⏸";
    log("Эмулятор запущен: " + file.name + ". ROM сохранена в этом браузере и будет запускаться по умолчанию.");
  }
}

// ROM по умолчанию: восстанавливаем сохранённую в этом браузере
if (window.Emulator) {
  Emulator.restoreDefault().then((name) => {
    if (name) {
      $("dropHint").style.display = "none";
      $("playBtn").textContent = "⏸";
      $("projectTree").innerHTML = "<li>▦ " + name + "</li><li class='dim'>ROM по умолчанию из этого браузера</li>";
      log("Запущена ROM по умолчанию: " + name);
    }
  });
}

$("romFile").addEventListener("change", (e) => {
  if (e.target.files[0]) loadRom(e.target.files[0]);
});
const dz = $("dropZone");
dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("drag"); });
dz.addEventListener("dragleave", () => dz.classList.remove("drag"));
dz.addEventListener("drop", (e) => {
  e.preventDefault(); dz.classList.remove("drag");
  const f = e.dataTransfer.files[0];
  if (f) loadRom(f);
});
