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
    // Seed a genuine v35 schema (composite only, no sequence/parts/duration).
    const oldHash=require('node:crypto').createHash('sha256').update(testRom()).digest('hex');
    await page.evaluate(async hash=>{
      const db=await new Promise((resolve,reject)=>{
        const req=indexedDB.open('nes-extractor-sprite-observations',1);
        req.onupgradeneeded=()=>req.result.createObjectStore('projects');
        req.onsuccess=()=>resolve(req.result); req.onerror=()=>reject(req.error);
      });
      const pixels=new Uint32Array(64); pixels[18]=pixels[19]=pixels[26]=pixels[27]=0xffabcdef;
      await new Promise((resolve,reject)=>{
        const tx=db.transaction('projects','readwrite');
        tx.objectStore('projects').put({version:1,nextId:903,groups:[{id:'g900',name:'Старая группа'}],frames:[
          {id:901,w:8,h:8,pixels,opaque:4,slots:[40,41],frame:42,group:'g900',status:'confirmed'}
        ]},hash); tx.oncomplete=resolve; tx.onerror=()=>reject(tx.error);
      }); db.close();
    },oldHash);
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
    await page.locator('#nav-sprites').click();
    await page.locator('#autoSprites').uncheck();
    await page.locator('#captureSprites').click();
    assert.ok(await page.locator('.sprite-card').count() > 0, 'real JSNES sprite snapshot');
    // Existing v35 library remains intact; transparent trimming is only a view.
    await page.locator('#spriteHideTiny').uncheck();
    await page.locator('#spriteGroupList button').filter({hasText:'Старая группа'}).click();
    assert.equal(await page.locator('.sprite-card').count(),1);
    assert.equal(await page.locator('#spriteReviewStatus').inputValue(),'confirmed');
    assert.equal(await page.locator('#spritePreview').evaluate(e=>e.width),2);
    await page.locator('#spriteTrim').uncheck();
    assert.equal(await page.locator('#spritePreview').evaluate(e=>e.width),8);
    await page.locator('#spriteTrim').check();
    await page.locator('#spriteSplitPanel summary').click();
    assert.ok(await page.locator('#spriteRectEditor').isVisible());
    await page.locator('#spriteRectW').fill('1');
    await page.locator('#spriteExtractRect').click();
    assert.match(await page.locator('#spriteSplitMessage').innerText(),/Создано новых наблюдений: 1/);
    assert.equal(await page.locator('.sprite-card').count(),1,'old original is unchanged');
    await page.locator('#spriteSplitPanel summary').click();
    await page.locator('#spriteGroupList button').first().click();
    // Known synthetic OAM pieces, with distinct shapes and a tiny fragment.
    await page.evaluate(() => {
      const oam = new Uint8Array(256).fill(255), chr = new Uint8Array(8192), palColors = new Uint32Array(32);
      for (let y=0;y<8;y++) { chr[y] = 255; chr[16+y] = (1 << y); }
      chr[32] = 128; palColors[17] = 0x1122ee;
      oam.set([10,0,0,10, 10,1,0,18, 60,1,0,60, 90,2,0,90]);
      window.testOriginalSnapshot = Emulator.snapshotSprites;
      Emulator.snapshotSprites = () => ({oam, chr, palColors, spriteSize:0, spPatternTable:0, frame:123});
    });
    await page.locator('#focusMode').selectOption('single');
    await page.locator('#captureSprites').click();
    await page.locator('#spriteHideTiny').uncheck();
    const spriteCount = await page.locator('.sprite-card').count();
    assert.ok(spriteCount >= 3);
    await page.locator('#captureSprites').click();
    assert.equal(await page.locator('.sprite-card').count(), spriteCount, 'pixel deduplication');
    await page.locator('#spriteHideTiny').check();
    assert.ok(await page.locator('.sprite-card').count() < spriteCount);
    await page.locator('#spriteHideTiny').uncheck();
    await page.locator('#focusMode').selectOption('manual');
    await page.locator('#spriteSlots').fill('0-1');
    await page.locator('#captureSprites').click();
    assert.match(await page.locator('#spritePreviewInfo').innerText(),/16×8.*слоты 0–1/);
    await page.locator('#spriteZoom').selectOption('16');
    assert.equal(await page.locator('#spritePreview').evaluate(e=>e.width*16),256);
    assert.equal(await page.locator('#spritePreview').evaluate(e=>e.style.width),'256px');
    await page.locator('#spriteGroupName').fill('Тестовая группа');
    await page.locator('#spriteCreateGroup').click();
    assert.equal(await page.locator('.sprite-card').count(),1);
    await page.locator('#spriteReviewStatus').selectOption('confirmed');
    const groupId = await page.locator('#spriteAssignGroup').inputValue();
    assert.ok(groupId);
    await page.locator('#spriteGroupList button').first().click();
    await page.locator('.sprite-card[data-status="pending"]').filter({hasText:'8×8'}).first().click();
    await page.locator('#spriteAssignGroup').selectOption(groupId);
    await page.locator('#spriteGroupList button').filter({hasText:'Тестовая группа'}).click();
    assert.equal(await page.locator('.sprite-card').count(),2);
    assert.ok(!(await page.locator('#playSprites').isDisabled()));
    await page.locator('#playSprites').click();
    await page.waitForTimeout(230);
    await page.locator('#playSprites').click();
    await page.locator('#spriteStatusFilter').selectOption('confirmed');
    assert.equal(await page.locator('.sprite-card').count(),1);
    assert.ok(await page.locator('#playSprites').isDisabled());
    await page.locator('#spriteStatusFilter').selectOption('all');
    await page.locator('#spriteTimeline summary').click();
    assert.equal(await page.locator('.sprite-timeline-row').count(),2);
    await page.locator('.sprite-timeline-row').first().locator('input').fill('260');
    await page.locator('.sprite-timeline-row').first().locator('input').press('Tab');
    const firstSequenceId=await page.locator('.sprite-timeline-row').first().getAttribute('data-id');
    await page.locator('.sprite-timeline-row').first().getByRole('button',{name:'Передвинуть кадр позже'}).click();
    assert.equal(await page.locator('.sprite-timeline-row').last().getAttribute('data-id'),firstSequenceId);
    assert.equal(await page.locator('.sprite-timeline-row').last().locator('input').inputValue(),'260');
    await screenshot(page,'desktop-sprites.png');
    await page.locator('#spriteTimeline summary').click();
    await page.locator('#spriteGroupList button').first().click();
    await page.locator('.sprite-card').filter({hasText:'8×8'}).last().click();
    // Delete a different synthetic fragment via the chosen card.
    const beforeDelete = await page.locator('.sprite-card').count();
    await page.locator('#deleteSprite').click();
    assert.equal(await page.locator('.sprite-card').count(),beforeDelete-1);
    // Two newly captured components, distinct from earlier images.
    await page.evaluate(()=>{
      const oam=new Uint8Array(256).fill(255),chr=new Uint8Array(8192),palColors=new Uint32Array(32);
      for(let y=0;y<8;y++){chr[48+y]=y===0?254:255;chr[64+y]=y%2?0x55:0xaa;}
      palColors[17]=0x1122ee; oam.set([10,3,0,10,10,4,0,18],20);
      Emulator.snapshotSprites=()=>({oam,chr,palColors,spriteSize:0,spPatternTable:0,frame:456});
    });
    await page.locator('#focusMode').selectOption('manual');
    await page.locator('#spriteSlots').fill('5-6');
    await page.locator('#captureSprites').click();
    assert.match(await page.locator('#spritePreviewInfo').innerText(),/16×8.*слоты 5–6/);
    await page.locator('#spriteSplitPanel summary').click();
    assert.equal(await page.locator('.sprite-part').count(),2);
    await page.locator('.sprite-part input').first().check();
    await page.locator('.sprite-part input').last().check();
    const beforeSplit=await page.locator('.sprite-card').count();
    await page.locator('#spriteExtractEach').click();
    assert.equal(await page.locator('.sprite-card').count(),beforeSplit+2);
    assert.match(await page.locator('#spriteSplitMessage').innerText(),/Создано новых наблюдений: 2/);
    await screenshot(page,'desktop-split.png');
    await page.locator('#spriteSplitPanel summary').click();
    const anchor=page.locator('.sprite-card[title*="слоты 5 ·"]');
    await anchor.click();
    await page.locator('#spriteFindSimilar').click();
    assert.ok(await page.locator('.sprite-card.suggested').count()>=1,'similarity suggestions');
    assert.ok(await page.locator('.sprite-card.marked').count()>=2);
    assert.equal(await page.locator('#spriteAssignGroup').inputValue(),'','suggestions never auto assign');
    await page.locator('#spriteGroupName').fill('Похожие формы');
    await page.locator('#spriteCreateGroup').click();
    const suggestedCount=await page.locator('.sprite-card').count();
    assert.ok(suggestedCount>=2);
    const similarGroup=await page.locator('#spriteAssignGroup').inputValue();
    await page.locator('#spriteSelectAll').click();
    await page.locator('#spriteBatchGroup').selectOption('');
    await page.locator('#spriteBatchAssign').click();
    assert.equal(await page.locator('.sprite-card').count(),0);
    await page.locator('#spriteGroupList button').first().click();
    await anchor.locator('input').check();
    await page.locator('.sprite-card[title*="слоты 6 ·"] input').check();
    await page.locator('#spriteBatchGroup').selectOption(similarGroup);
    await page.locator('#spriteBatchAssign').click();
    await page.locator('#spriteGroupList button').filter({hasText:'Похожие формы'}).click();
    assert.equal(await page.locator('.sprite-card').count(),2);
    await page.waitForFunction(()=>document.getElementById('spriteStorage').textContent.includes('Сохранено'));
    await page.evaluate(()=>{ Emulator.snapshotSprites = window.testOriginalSnapshot; });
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
    await page.locator('#nav-sprites').click();
    await page.locator('#autoSprites').uncheck();
    await page.locator('#spriteGroupList button').filter({hasText:'Тестовая группа'}).click();
    assert.equal(await page.locator('.sprite-card').count(),2);
    assert.equal(await page.locator('.sprite-card[data-status="confirmed"]').count(),1);
    await page.locator('#spriteTimeline summary').click();
    assert.equal(await page.locator('.sprite-timeline-row').last().getAttribute('data-id'),firstSequenceId);
    assert.equal(await page.locator('.sprite-timeline-row').last().locator('input').inputValue(),'260');
    await page.locator('#spriteTimeline summary').click();
    await page.locator('#spriteGroupList button').filter({hasText:'Похожие формы'}).click();
    assert.equal(await page.locator('.sprite-card').count(),2);
    await page.locator('#spriteHideTiny').uncheck();
    await page.locator('#spriteGroupList button').filter({hasText:'Старая группа'}).click();
    assert.equal(await page.locator('.sprite-card').count(),1);
    assert.equal(await page.locator('#spriteReviewStatus').inputValue(),'confirmed');
    await page.locator('#spriteGroupList button').filter({hasText:'Тестовая группа'}).click();
    await page.setViewportSize({width:390,height:844});
    await screenshot(page,'mobile-sprites.png',true);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth),'mobile sprite overflow');
    page.once('dialog', d=>d.accept());
    await page.locator('#clearSprites').click();
    assert.ok(await page.locator('#deleteSprite').isDisabled());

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
    console.log('PASS: load, controls, live CHR, RAM compare, review, JSON, map zoom, sprite capture/crop/legacy migration/multi-select/suggestions/sequence/split/persistence, invalid ROM, restore, mobile width; no page errors.');
  } finally { await browser.close(); server.close(); }
})().catch(err=>{console.error(err); server.close(); process.exitCode=1;});
