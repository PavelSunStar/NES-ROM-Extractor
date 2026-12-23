# NES ROM Extractor

Extract graphics, maps, logic and sound from a NES ROM and rebuild the game
natively for ESP32-S3 — no emulator, no ROM in the final build.

Browser laboratory, no installation: open `index.html` or the GitHub Pages
version. ROM files are opened locally and never uploaded. ROM files are
never committed to this repository.

## Pipeline

1. **ROM** — metadata, SHA-256, mapper.
2. **Sessions** — recorded input scenarios, RAM/OAM/PPU/APU per frame, A/B and NONE comparison.
3. **Resources** — CHR, metasprites, maps, palettes, sound as events.
4. **Semantics** — named variables, logic rules, hypotheses with evidence.
5. **Clone** — deterministic JS preview compared against the original.
6. **Export** — readable C++ for ESP32-S3 (VGA_esp32s3), memory/frame budget, loss report.

## Status

Design prototype of the main screen. ROM loading and iNES header parsing are
real; sessions and the game screen are demonstrational.

Authors: Pavel (author, final decisions) and Muse (research, design, checks).
