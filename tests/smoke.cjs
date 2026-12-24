const { chromium } = require('playwright');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const jsnesPackage = process.env.JSNES_DIR || path.resolve(path.dirname(require.resolve('jsnes')), '..');
const screenshots = process.env.SCREENSHOT_DIR;
if (screenshots) fs.mkdirSync(screenshots, {recursive:true});
const screenshot = async (page, name, fullPage = false) => {
  if (screenshots) await page.screenshot({path:path.join(screenshots,name), fullPage});
};
const server = http.createServer((req, res) => {
  const relative = new URL(req.url, 'http://localhost').pathname === '/' ? '/index.html' : new URL(req.url, 'http://localhost').pathname;
  const file = path.resolve(root, '.' + relative);
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  const type = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
  res.writeHead(200, {'Content-Type': type}); res.end(fs.readFileSync(file));
});
function testRom() {
  const rom = Buffer.alloc(16 + 16384 + 8192);
  rom.set([0x4e, 0x45, 0x53, 0x1a, 1, 1, 1], 0);
  // A synthetic NROM program: increment a RAM byte continuously. No game content.
  const code = [
    0x78, 0xd8, 0xa2, 0xff, 0x9a, 0xa9, 0x00, 0x85, 0x00, 0x8d, 0x00, 0x20, 0x8d, 0x01, 0x20,
    0xa9, 0x3f, 0x8d, 0x06, 0x20, 0xa9, 0x00, 0x8d, 0x06, 0x20,
    0xa9, 0x0f, 0x8d, 0x07, 0x20, 0xa9, 0x21, 0x8d, 0x07, 0x20,
    0xa9, 0x30, 0x8d, 0x07, 0x20, 0xa9, 0x16, 0x8d, 0x07, 0x20,
    0xa9, 0x00, 0x8d, 0x05, 0x20, 0x8d, 0x05, 0x20, 0xa9, 0x0a, 0x8d, 0x01, 0x20,
  ];
  const loop = 0x8000 + code.length;
  code.push(0xe6, 0x00, 0x4c, loop & 255, loop >> 8);
  rom.set(code, 16);
  for (let i=0x3ffa; i<0x4000; i+=2) rom.set([0x00,0x80], 16+i);
  for (let y=0;y<8;y++) rom[16+16384+y] = y%2 ? 0x55 : 0xaa;
  return rom;
}
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? {
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--no-sandbox','--disable-gpu','--no-zygote','--use-gl=angle','--use-angle=swiftshader','--disable-software-rasterizer']
  } : {});
  try {
    const context = await browser.newContext({viewport:{width:1440,height:900}, acceptDownloads:true});
    await context.route('https://unpkg.com/jsnes@3.1.0/**', async route => {
      const file = path.join(jsnesPackage, new URL(route.request().url()).pathname.split('/jsnes@3.1.0/')[1]);
      await route.fulfill({status:200, headers:{'Access-Control-Allow-Origin':'*','Content-Type':'text/javascript'},body:fs.readFileSync(file)});
    });
    const page = await context.newPage();
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.goto('http://127.0.0.1:'+port);
    await page.waitForFunction(() => window.Emulator && !document.getElementById('openRomBtn').disabled);
    await screenshot(page,'desktop-empty.png');
    await page.locator('#romFile').setInputFiles({name:'<synthetic>.nes',mimeType:'application/octet-stream',buffer:testRom()});
    await page.waitForFunction(() => window.Emulator.frameNumber > 5 && !document.getElementById('openRomBtn').disabled);
    assert.equal(await page.locator('#romName').innerText(), '<synthetic>.nes');
    await page.locator('#playBtn').click();
    let frame = await page.evaluate(() => Emulator.frameNumber);
    await page.locator('#stepBtn').click();
    assert.equal(await page.evaluate(() => Emulator.frameNumber),frame+1);
    // The size control must enlarge the rendered game without resetting it.
    assert.equal(await page.locator('#workspace').getAttribute('data-emulator-size'), 'large');
    const large = await page.locator('#screen').boundingBox();
    assert.ok(large.height > 400, 'Large game screen should use more desktop height');
    await page.locator('[data-screen-size="compact"]').click();
    const compact = await page.locator('#screen').boundingBox();
    assert.ok(large.height > compact.height * 1.35);
    await page.locator('[data-screen-size="max"]').click();
    const maximum = await page.locator('#screen').boundingBox();
    assert.ok(maximum.height > large.height);
    assert.equal(await page.evaluate(() => Emulator.frameNumber),frame+1);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'screen');
    await page.locator('[data-screen-size="large"]').click();
    assert.equal(await page.locator('[data-screen-size="large"]').getAttribute('aria-pressed'),'true');
    await page.locator('#screen').click(); await page.keyboard.down('ArrowRight');
    assert.match(await page.locator('#inputLabel').innerText(),/RIGHT/);
    await page.keyboard.up('ArrowRight'); assert.equal(await page.locator('#inputLabel').innerText(),'NONE');
    // Pointer-clicked tools must not swallow gameplay keys.
    await page.locator('#nav-tilemap').click();
    assert.equal(await page.evaluate(()=>document.activeElement.id), 'screen');
    await page.keyboard.down('ArrowRight'); await page.keyboard.down('z');
    assert.match(await page.locator('#inputLabel').innerText(),/RIGHT/);
    assert.match(await page.locator('#inputLabel').innerText(),/B/);
    await page.keyboard.up('z'); await page.keyboard.up('ArrowRight');
    assert.equal(await page.locator('#inputLabel').innerText(),'NONE');
    await page.locator('#resetStitched').click();
    assert.equal(await page.evaluate(()=>document.activeElement.id), 'screen');
    await page.keyboard.down('ArrowLeft');
    assert.match(await page.locator('#inputLabel').innerText(),/LEFT/);
    await page.keyboard.up('ArrowLeft');
    // Keyboard-only tab navigation remains accessible.
    await page.locator('#nav-tilemap').focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('#nav-session').getAttribute('aria-selected'),'true');
    assert.equal(await page.locator('#inputLabel').innerText(),'NONE');
    await page.locator('#nav-chr').click();
    await page.locator('#chrTable0').click({position:{x:10,y:10}});
    await page.locator('[data-note="chrTileInfo"]').click();
    await page.locator('#noteTitle').fill('CHK test resource');
    await page.locator('#saveNote').click();
    assert.equal(await page.locator('#pendingBadge').innerText(),'1');
    await page.getByRole('button',{name:'Подтвердить',exact:true}).click();
    assert.equal(await page.locator('.note-status').innerText(),'Подтверждено');
    await page.locator('#nav-session').click();
    await page.locator('#captureA').click();
    await page.locator('#stepBtn').click();
    await page.locator('#captureB').click();
    assert.ok(await page.locator('#ramRows tr').count()>0, 'RAM should differ after stepping');
    await page.locator('#ramRows button').first().click();
    await page.locator('#saveNote').click();
    assert.equal(await page.locator('.note-card').count(),2);
    const downloadPromise=page.waitForEvent('download'); await page.locator('#exportNotes').click();
    const download = await downloadPromise;
    assert.ok(download.suggestedFilename().endsWith('.json'));
    await screenshot(page,'desktop-review.png');
    await page.locator('#nav-tilemap').click();
    await page.locator('#tilemapCanvas').click({position:{x:16,y:16}});
    assert.ok(!(await page.locator('[data-note="tilemapClick"]').isDisabled()));
    await page.locator('#mapZoom').selectOption('2');
    assert.equal(await page.locator('#stitchedTrack').evaluate(e=>e.clientHeight),480);
    await screenshot(page,'desktop-map.png');
    await page.locator('#nav-sprites').click(); await page.locator('#captureSprites').click();
    const spriteCount = await page.locator('.sprite-card').count();
    assert.ok(spriteCount > 0);
    await page.locator('#deleteSprite').click();
    assert.equal(await page.locator('.sprite-card').count(), spriteCount - 1);
    await page.locator('#clearSprites').click();
    assert.ok(await page.locator('#deleteSprite').isDisabled());
    await page.locator('#nav-review').click();
    await page.locator('.note-card').first().getByRole('button',{name:'Изменить'}).click();
    await page.locator('#cancelNote').click();
    assert.equal(await page.locator('#noteTitle').inputValue(), '');
    // Test valid state survives a truncated ROM and restore works once.
    await page.locator('#romFile').setInputFiles({name:'bad.nes',mimeType:'application/octet-stream',buffer:Buffer.from([1,2,3])});
    await page.waitForFunction(()=>document.getElementById('console').dataset.level==='error');
    assert.equal(await page.locator('#romName').innerText(),'<synthetic>.nes');
    await page.reload(); await page.waitForFunction(()=>window.Emulator?.loadedName === '<synthetic>.nes' && !document.getElementById('openRomBtn').disabled);
    await page.locator('#nav-review').click(); assert.equal(await page.locator('.note-card').count(),2);
    await page.setViewportSize({width:390,height:844}); await page.locator('#nav-chr').click();
    await screenshot(page,'mobile.png',true);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth),'mobile horizontal overflow');
    await page.locator('#nav-inspector').click();
    await page.locator('#rememberRom').uncheck();
    await page.waitForFunction(()=>document.getElementById('console').textContent.includes('выключено'));
    await page.reload();
    await page.waitForFunction(()=>window.Emulator && !document.getElementById('openRomBtn').disabled);
    assert.equal(await page.locator('#romName').innerText(),'ROM не открыта');
    assert.ok(!(await page.locator('#rememberRom').isChecked()));
    assert.deepEqual(errors,[]);
    console.log('PASS: load, controls, live CHR, RAM compare, review, JSON, map zoom, invalid ROM, restore, mobile width; no page errors.');
  } finally { await browser.close(); server.close(); }
})().catch(err=>{console.error(err); server.close(); process.exitCode=1;});
