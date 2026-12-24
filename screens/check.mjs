import assert from 'node:assert/strict'; import { chromium } from 'playwright'; import { writeFileSync } from 'node:fs';
const OUT = process.env.OUT, set = (q) => fetch('http://localhost:3001/_set?' + q), posts = async () => (await fetch('http://localhost:3001/_posts')).json();
const browser = await chromium.launch(); const problems = [];
const sizes = { phone: [390, 844], small: [360, 640], wide: [1280, 800] };
const TABLE = 'http://localhost:3000/table/31000000-0000-4000-8000-000000000001', ROOM = '/r/abcdef12';
async function open(url, size, ready) {
  const [width, height] = sizes[size];
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: size === 'wide' ? 1 : 2, hasTouch: size !== 'wide', isMobile: size !== 'wide' });
  const page = await ctx.newPage(); page.setDefaultTimeout(8000); page.on('pageerror', (e) => problems.push(url + ' ' + e.message));
  await page.clock.setFixedTime(new Date('2026-12-24T09:00:00Z'));
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 }); await page.waitForSelector(ready, { timeout: 60000 }); await page.waitForTimeout(700); return page;
}
const shot = async (page, name) => { const png = await page.screenshot({ path: `${OUT}/${name}.png`, animations: 'disabled' }); return png; };
const test = async (name, fn) => { try { const t = Date.now(); await fn(); console.log('ok   ' + name + ' ' + (Date.now() - t) + 'ms'); } catch (e) { problems.push(name + ': ' + e.message.slice(0, 500)); console.log('FAIL ' + name + ' ' + e.message.slice(0, 500)); } };
const ready = '.table-seat, .final-summary';
await set('fx=turn-flop&online=turn'); await (await open(TABLE, 'wide', ready)).context().close();
for (const port of [3000, 3002]) await (await open(`http://localhost:${port}${ROOM}`, 'wide', ready)).context().close();
// The online table before and after must be the same picture.
for (const state of ['turn', 'call', 'wait']) for (const size of ['phone', 'wide']) await test(`online ${state} ${size} unchanged`, async () => {
  await set('online=' + state); const pics = [];
  for (const port of [3002, 3000]) { const p = await open(`http://localhost:${port}${ROOM}`, size, ready); if (state === 'call') { await p.locator('.chip-pile .bet-chip-100').click(); await p.locator('.chip-pile .bet-chip-50').click(); await p.waitForTimeout(200); } await p.evaluate(() => document.querySelector('nextjs-portal')?.remove()); pics.push(await shot(p, `online-${state}-${size}-${port === 3000 ? 'new' : 'old'}`)); await p.context().close(); }
  assert.ok(pics[0].equals(pics[1]), 'pixels differ (compare by eye)');
});
for (const fx of ['turn-preflop', 'turn-flop', 'waiting', 'between', 'showdown', 'ended']) for (const size of ['phone', 'small', 'wide']) await test(`remote ${fx} ${size}`, async () => {
  await set('fx=' + fx); const p = await open(TABLE, size, ready);
  if (fx === 'turn-preflop') { await p.locator('.chip-pile .bet-chip-100').first().click(); await p.locator('.chip-pile .bet-chip-5').first().click(); }
  await p.evaluate(() => document.querySelector('nextjs-portal')?.remove());
  await shot(p, `remote-${fx}-${size}`); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflow'); await p.context().close();
});
const doubleTap = async (p) => { const b = await p.locator('.table-felt').boundingBox(); const x = b.x + b.width / 2, y = b.y + b.height * .72; await p.mouse.click(x, y); await p.mouse.click(x, y); };
const dragFold = async (p) => { const c = await p.locator('.hole-cards').boundingBox(), f = await p.locator('.table-felt').boundingBox(); await p.mouse.move(c.x + 20, c.y + 20); await p.mouse.down(); await p.mouse.move(f.x + f.width / 2, f.y + f.height * .6, { steps: 6 }); await shot(p, 'drag-' + Math.random().toString(36).slice(2, 5)); await p.mouse.move(f.x + f.width / 2, f.y + f.height / 2, { steps: 3 }); await p.mouse.up(); };
const chips = async (p, ...v) => { for (const x of v) await p.locator(`.chip-pile .bet-chip-${x}`).first().click(); };
const sent = async () => { for (let i = 0; i < 20; i++) { const p = await posts(); if (p.length) return p; await new Promise((r) => setTimeout(r, 100)); } return []; };
for (const [kind, url] of [['remote', TABLE], ['online', 'http://localhost:3000' + ROOM]]) {
  const flop = () => set(kind === 'remote' ? 'fx=turn-turn' : 'online=turn'), facing = () => set(kind === 'remote' ? 'fx=turn-preflop' : 'online=call');
  const last = async () => { const all = await sent(); assert.equal(all.length, 1, JSON.stringify(all)); const { action, amount } = all[0].body; return kind === 'remote' ? [action, amount] : [action.type, action.raiseTo]; };
  await test(kind + ' double tap checks', async () => { await flop(); const p = await open(url, 'phone', ready); await doubleTap(p); assert.deepEqual(await last(), ['check', undefined]); await p.context().close(); });
  await test(kind + ' dragging the cards folds', async () => { await flop(); const p = await open(url, 'phone', ready); await dragFold(p); assert.deepEqual(await last(), ['fold', undefined]); await p.context().close(); });
  await test(kind + ' double tap does nothing when facing a bet', async () => { await facing(); const p = await open(url, 'phone', ready); await doubleTap(p); await p.waitForTimeout(500); assert.equal((await posts()).length, 0); await p.context().close(); });
  await test(kind + ' call button', async () => { await facing(); const p = await open(url, 'phone', ready); await p.locator('.action-primary').click(); assert.deepEqual(await last(), ['call', undefined]); await p.context().close(); });
  await test(kind + ' bets with chips, break and reset', async () => { await flop(); const p = await open(url, 'phone', ready); await chips(p, 5); if (kind === 'remote') assert.ok(await p.locator('.chip-bet-submit').isDisabled()); await p.locator('.chip-reset').click(); await p.locator('.chip-break').first().click(); await chips(p, 100, 50); await p.locator('.chip-bet-submit').click(); assert.deepEqual(await last(), kind === 'remote' ? ['bet', 150] : ['raise', 150]); await p.context().close(); });
  await test(kind + ' all in takes two presses', async () => { await flop(); const p = await open(url, 'phone', ready); await p.locator('.chip-all-in').click(); await p.waitForTimeout(300); assert.equal((await posts()).length, 0); await p.locator('.chip-bet-submit').click(); assert.deepEqual(await last(), [kind === 'remote' ? 'all_in' : 'all-in', undefined]); await p.context().close(); });
}
await test('remote raise facing a bet is a total', async () => { await set('fx=turn-preflop'); const p = await open(TABLE, 'phone', ready); await chips(p, 100, 5, 5, 5); await p.locator('.chip-bet-submit').click(); const [x] = await sent(); assert.deepEqual([x.body.action, x.body.amount], ['raise', 120]); await p.context().close(); });
await test('remote pre-action waits, then checks or calls once', async () => {
  await set('fx=waiting'); const p = await open(TABLE, 'phone', ready); await p.locator('.pre-action-check-fold').click(); await p.evaluate(() => document.querySelector('nextjs-portal')?.remove()); await shot(p, 'remote-preaction'); await p.waitForTimeout(1500); assert.equal((await posts()).length, 0);
  await set('fx=turn-flop&keep=1'); const all = await sent(); await p.waitForTimeout(1500); assert.deepEqual((await posts()).map((x) => x.body.action), ['fold'], JSON.stringify(all)); await p.context().close();
});
await test('remote call choice is dropped when the price or street changes', async () => { await set('fx=waiting'); const p = await open(TABLE, 'phone', ready); await p.locator('.pre-action-call').click(); await set('fx=turn-turn'); await p.waitForTimeout(3000); assert.equal((await posts()).length, 0); await p.context().close(); });
await browser.close(); console.log(problems.length ? 'PROBLEMS\n' + problems.join('\n') : 'ALL OK'); process.exit(problems.length ? 1 : 0);
