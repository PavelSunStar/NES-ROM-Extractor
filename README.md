# NES ROM Extractor

Browser laboratory for analyzing NES ROMs and documenting resources and game
behavior for a future native ESP32-S3 workflow. Use ROMs and assets you own or
have permission to analyze. No ROMs are included or uploaded by the app.

## Run

Open the GitHub Pages version, or serve this directory:

```sh
python3 -m http.server 8000
```

Then open http://localhost:8000. JSNES 3.1.0 loads from unpkg; the app needs an
internet connection for that dependency. ROM files are processed locally and
may be remembered in IndexedDB. You can turn off remembering in the ROM tab.

## Current functionality

- ROM: iNES metadata, length validation, SHA-256, mapper, mirroring.
- Emulator: playback, pause, one-frame advance, reset, keyboard and touch controls.
- CHR: currently mapped PPU patterns (including CHR RAM/bank changes).
- Sprites: heuristic OAM grouping, single slots or manually selected slot ranges; exact rendered-pixel deduplication, 2×–16× preview, filters, user-defined groups, per-frame review status and group animation. Observations and groups are saved locally in IndexedDB by ROM SHA-256 (up to 300 observations per ROM). Preview trimming is non-destructive; visible observations may be multi-selected and assigned manually. Visual similarity suggestions compare size, mask and palette (not object identity). Group sequences and per-frame durations can be edited. Newly captured OAM pieces can be split into separate observations; legacy composites support rectangular crops only, unless a later capture supplies matching piece data. Animation uses the user-defined sequence, not original game timing.
- Tilemap: horizontal nametable visualization and stitched observed columns; manual
  visual-class tagging per ROM. This is not a full level parser.
- RAM: compare two manually captured 2 KB internal RAM snapshots.
- Review: record resource/logic hypotheses, attach observations, confirm, reject,
  edit, reopen; notes are stored per ROM SHA-256 and downloadable as JSON.

## Limitations

This is a research prototype, not an automatic converter. Sprite grouping and
semantic tags are hypotheses, and the map tool is currently designed for
horizontal scrolling. Full deterministic replay, static code inference, audio
event analysis, native clone comparison and C++ export for ESP32-S3 are not
implemented. Cartridge support depends on JSNES; NES 2.0 headers are currently
rejected explicitly.

Original authors: Pavel (author, final decisions) and Muse (research, design, checks).

## Smoke test (optional)

The application itself needs no build or installation. To run the automated
browser smoke test with the real JSNES package and a synthetic NROM program
(no commercial ROM or assets):

```sh
npm install --no-save playwright jsnes@3.1.0
npx playwright install chromium
node tests/smoke.cjs
```

Set `SCREENSHOT_DIR` to an optional directory for desktop and mobile captures.
