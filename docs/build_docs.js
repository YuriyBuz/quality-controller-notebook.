// Збирає документи з docs/src у PDF і робить знімки сторінок для них — на моку сервера
// (apps-script/qc-journals/test/mock.js), без Google. Потрібні Node і Playwright з Chromium.
//   node docs/build_docs.js            → docs/img/*.png, docs/*.pdf
// Знімки: лист складу, сторінка «Приймання» (триває / після запису), екран PIN, картка позиції
// із заброньованим номером, кнопка «📦 Партії на склад», шапка з трьома плитками.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const TEST = path.join(ROOT, 'apps-script/qc-journals/test') + path.sep;
const IMG = path.join(__dirname, 'img'), SRC = path.join(__dirname, 'src');
const { makeEnv } = require(TEST + 'mock.js');
const src = fs.readFileSync(TEST + 'integration.js', 'utf8');
const fx = new Function('require', src.slice(0, src.indexOf("group('A.")).replace("require('./mock.js')", "require('" + TEST + "mock.js')") +
  '; return { books, SECRET, DATA_ID, H, stamp };')(require);

const INVOICE = { 'тип_документа': 'Видаткова накладна', 'номер': 'РН-0001480', 'дата': '08.12.2026', 'постачальник': 'ТОВ «Азеліс Україна»', 'єдрпоу_постачальника': '12345678',
  'рядки': [
    { 'номер_рядка': 1, 'назва': 'Консервант бензоат натрію, мішок 25 кг', 'код_артикул': 'BZ25', 'од_виміру': 'кг', 'кількість': 1000 },
    { 'номер_рядка': 2, 'назва': 'Antioxidant E-300', 'код_артикул': '2110', 'од_виміру': 'кг', 'кількість': 25 }] };
const DOCS = { 'документ_якості': { 'тип': 'документ якості', 'назва_товару': 'Antioxidant E-300', 'партія_виробника': 'L123', 'дата_виробництва': '18.08.2026', 'придатний_до': '17.08.2028', 'кількість': '25 кг' },
  'маркування': { 'тип': 'маркування упаковки', 'назва_товару': 'Antioxidant E300', 'партія_виробника': 'L123', 'дата_виробництва': '18.08.2026', 'придатний_до': '17.08.2028' },
  'назви_узгоджені': { 'накладна_документ': true, 'документ_маркування': true, 'накладна_маркування': true, 'наш_товар_маркування': true, 'пояснення': '' }, 'читабельність': 'добре' };
const promptOf = params => { try { return JSON.parse(params.payload).contents[0].parts[0].text; } catch (e) { return ''; } };
const ai = (url, params) => {
  const pr = promptOf(params);
  if (/Схема:/.test(pr)) return JSON.stringify(INVOICE);
  if (/наш довідник товарів трьох категорій/.test(pr)) return JSON.stringify({ 'позиції': [
    { 'рядок': 1, 'категорія': 'raw', 'товар': 'ADD-D-002 Консервант', 'впевненість': 'середня' },
    { 'рядок': 2, 'категорія': 'raw', 'товар': 'ADD-D-001 Антиоксидант', 'впевненість': 'висока' }] });
  if (/зістав за змістом/.test(pr)) { const p = (pr.match(/приймає товар «([^»]+)»/) || [])[1] || ''; return JSON.stringify({ 'індекс': /Антиокс/.test(p) ? 2 : (/Консерв/.test(p) ? 1 : null) }); }
  if (/ДОКУМЕНТ ЯКОСТІ/.test(pr)) return JSON.stringify(DOCS);
  return '{}';
};
const env = makeEnv({ books: fx.books(), props: [['AUTH_SECRET', fx.SECRET], ['GEMINI_API_KEY', 'k']], ai,
  sections: ['incoming', 'checklist', 'packing', 'labeling', 'hvo_control', 'sauce_boiling', 'cleaning'], serveHistory: true });
const book = env.SpreadsheetApp.openById(fx.DATA_ID);
const inc = book.getSheetByName('Вхідний контроль');
// журнал як у житті: колонки сервера додаємо заздалегідь, щоб рядки мали рішення
['recordId', 'emp_id', 'Фото накладної', 'Фото документа якості', 'Фото маркування', 'Фото контрольних точок', 'ID накладної', 'Перевірка з накладною',
  'Звірка документів ШІ', 'Партія виробника (ШІ)', 'Дата виробництва (ШІ)', 'Придатний до (ШІ)', 'ID приймання', 'Правки контролера', 'Лист', 'Рішення', 'Умова', 'Термін умови', 'Умову закрито', 'Залишок терміну', 'Інші документи', 'Склад повідомлено']
  .forEach(n => env.ensureColumn_(inc, n));          // через сервер, щоб мок розширив сітку аркуша
const hx = n => inc.rows[0].indexOf(n);
const jrow = (o) => { const r = new Array(inc.rows[0].length).fill(''); Object.keys(o).forEach(k => { if (hx(k) !== -1) r[hx(k)] = o[k]; }); inc.rows.push(r); };
const tm = (d, h, m) => fx.stamp(d, h, m).slice(0, 16).replace(' ', ', ');
inc.rows.splice(1, 1);                                   // фікстурний рядок без рішення прибираємо
jrow({ 'Дата запису': fx.stamp(1, 17, 27), 'Час': tm(1, 17, 23), 'Контролер': 'Ісаченко Н.В.', 'Постачальник': 'ТОВАРИСТВО З ОБМЕЖЕНОЮ ВІДПОВІДАЛЬНІСТЮ "АЗЕЛІС УКРАЇНА"', '№ Документа': 'РН-0001480',
  'Товар': 'STB-D-007 Крохмаль модифікований Clearam CH 30 20 (арт 20465)', 'Категорія': 'raw', 'Партія': '6652', 'Кількість': '1000 кг', 'Транспорт': '✅ Відповідає', 'Пакування': '✅ Ціле', 'Маркування': '✅ Відповідає', 'Документи': '✅ Наявні/ОК', 'Органолептика': '✅ Відповідає',
  'recordId': 'acc-az1/1', 'ID приймання': 'acc-az1', 'Рішення': '✅ Прийнято', 'Перевірка з накладною': '✅ (рядок 1)', 'Звірка документів ШІ': '✅ Збігається' });
[['2014 Пляшка ПЕТ 1000 мл Bonsai Premium (арт 02014)', '10080 шт', '❌ дата виробництва: маркування — 03.04.2012 / поле «Вироблено» — 03.12.2026'], ['2020 Пляшка ПЕТ 300 мл SALATERIA (арт 02020)', '4364 шт', '✅ Збігається'], ['2026 Пляшка ПЕТ 890 мл Bonsai (арт 02026)', '1833 шт', '✅ Збігається']].forEach(([t, q, ai], i) =>
  jrow({ 'Дата запису': fx.stamp(1, 18, 6), 'Час': tm(1, 17, 58), 'Контролер': 'Ісаченко Н.В.', 'Постачальник': 'ПП Очім', '№ Документа': '5235', 'Товар': t, 'Категорія': 'packaging', 'Партія': fx.stamp(1, 0, 0).slice(0, 10), 'Кількість': q,
    'Транспорт': '✅ Відповідає', 'Пакування': '✅ Ціле', 'Маркування': '✅ Відповідає', 'Документи': '✅ Наявні/ОК', 'Органолептика': '✅ Відповідає', 'recordId': 'acc-ochim/' + (i + 1), 'ID приймання': 'acc-ochim', 'Рішення': '✅ Прийнято', 'Звірка документів ШІ': ai }));
jrow({ 'Дата запису': fx.stamp(1, 17, 56), 'Час': tm(1, 17, 52), 'Контролер': 'Ісаченко Н.В.', 'Постачальник': 'Пласті-Пак', '№ Документа': '1887', 'Товар': '2010 Пляшка ПЕТ 1000 мл Фудлайн (арт 02010)', 'Категорія': 'packaging', 'Партія': fx.stamp(1, 0, 0).slice(0, 10), 'Кількість': '6048 шт',
  'Транспорт': '✅ Відповідає', 'Пакування': '✅ Ціле', 'Маркування': '✅ Відповідає', 'Документи': '✅ Наявні/ОК', 'Органолептика': '✅ Відповідає', 'recordId': 'acc-plast/1', 'ID приймання': 'acc-plast', 'Рішення': '✅ Прийнято', 'Звірка документів ШІ': '✅ Збігається' });
jrow({ 'Дата запису': fx.stamp(2, 11, 40), 'Час': tm(2, 11, 20), 'Контролер': 'Соботович Л.М.', 'Постачальник': 'ТОВ «Солодкий Дім»', '№ Документа': 'СД-4471', 'Товар': 'ADD-D-001 Антиоксидант', 'Категорія': 'raw', 'Партія': '6651', 'Кількість': '25 кг',
  'Транспорт': '✅ Відповідає', 'Пакування': '✅ Ціле', 'Маркування': '✅ Відповідає', 'Документи': '❌ Відсутні/Не коректні', 'Органолептика': '✅ Відповідає', 'recordId': 'acc-cond/1', 'ID приймання': 'acc-cond', 'Рішення': '⚠️ Прийнято умовно',
  'Умова': 'очікується документ якості', 'Термін умови': fx.stamp(-1, 0, 0).slice(0, 10), 'Звірка документів ШІ': '❌ документ якості відсутній' });
const wh = book.insertSheet('email склад'); wh.rows.push(['email складу'], ['sklad@example.com']);

const srv = http.createServer((req, res) => {
  const f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\//, ''));
  fs.readFile(f, (e, d) => { if (e) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.webmanifest') ? 'application/manifest+json' : 'text/html; charset=utf-8' }); res.end(d); });
}).listen(8797);

(async () => {
  fs.mkdirSync(IMG, { recursive: true });
  const browser = await chromium.launch({ args: ['--no-sandbox', '--no-proxy-server'] });
  const handler = async (route) => {
    const u = route.request().url();
    if (u.startsWith('http://localhost:8797/') || u.startsWith('file://')) return route.continue();
    if (/script\.google\.com\/macros/.test(u)) {
      const body = JSON.parse(route.request().postData() || '{}');
      let out; try { out = env.__post(body); } catch (e) { out = { result: 'error', error: String(e) }; }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(out) });
    }
    return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
  };
  const phone = { viewport: { width: 390, height: 760 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
  const ctx = await browser.newContext(phone);
  await ctx.addInitScript(() => { window.QC_INVOICE_WAIT_MS = 4000; });
  await ctx.route('**/*', handler);
  const page = await ctx.newPage();
  page.on('dialog', d => d.accept());
  const wait = ms => page.waitForTimeout(ms);
  const until = (pg, fn, arg, ms = 12000) => pg.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
  const shoot = (sel) => page.evaluate(async (s) => {
    const canvas = document.createElement('canvas'); canvas.width = 1600; canvas.height = 1200;
    const c = canvas.getContext('2d'); c.fillStyle = '#f5f5f5'; c.fillRect(0, 0, 1600, 1200); c.fillStyle = '#111'; c.font = '60px sans-serif'; c.fillText('LOT L123 18.08.2026', 60, 160);
    const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.8));
    const input = document.querySelector(s);
    const dt = new DataTransfer(); dt.items.add(new File([blob], 'IMG.jpg', { type: 'image/jpeg', lastModified: Date.now() })); input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, sel);
  const card = n => `#positions .pos:nth-of-type(${n})`;
  const snap = async (pg, file, opts) => { await pg.screenshot(Object.assign({ path: path.join(IMG, file) }, opts || {})); console.log('знімок', file); };

  // ---------- вхідний контроль ----------
  await page.goto('http://localhost:8797/QC_Incoming_Control.html', { waitUntil: 'domcontentloaded' }); await wait(500);
  await page.fill('#qcLoginPin', '0000'); await page.click('#qcLoginBtn'); await wait(900);     // Соботович Л.М.
  await page.click('.cp-opts[data-cp="transport"] button.pass'); await wait(100);
  await shoot('#inv-photo');
  await until(page, () => document.querySelectorAll('#positions .pos').length === 2);
  const resOk = await until(page, () => S.positions[0].batchReserved && S.positions[1].batchReserved);
  if (!resOk) { console.log('резерв не відбувся:', JSON.stringify(await page.evaluate(() => ({ pos: S.positions.map(p => [p.category, p.product, p.batch, !!p.batchReserved]), rev: S.serverRev, dirty: S.dirty, hint: document.getElementById('whHint').textContent }))),
    JSON.stringify(env.__state.logs.slice(-5))); process.exit(2); }
  await page.evaluate(() => { document.getElementById('draftsBadge').textContent = '1'; document.getElementById('draftsBtn').classList.remove('zero'); document.getElementById('pendBadge').textContent = '2'; document.getElementById('pendBtn').classList.remove('zero'); });
  await page.evaluate(() => window.scrollTo(0, 0)); await wait(300);
  await snap(page, 'header_chips.png', { clip: { x: 0, y: 0, width: 390, height: 150 } });
  const c1 = await page.$(card(1));
  await c1.scrollIntoViewIfNeeded(); await wait(200);
  const docY = async (el) => { const b = await el.boundingBox(); const sy = await page.evaluate(() => window.scrollY); return { y: b.y + sy, h: b.height }; };   // clip у координатах сторінки
  const box = await docY(c1);
  await snap(page, 'incoming_locked.png', { fullPage: true, clip: { x: 0, y: box.y, width: 390, height: Math.min(470, box.h) } });
  await page.evaluate(() => document.getElementById('whBtn').scrollIntoView({ block: 'center' })); await wait(300);
  const wb = await docY(await page.$('#whBtn'));
  await snap(page, 'incoming_wh_before.png', { fullPage: true, clip: { x: 0, y: wb.y - 14, width: 390, height: 120 } });
  await page.click('#whBtn');
  await until(page, () => /Складу надіслано/.test(document.getElementById('whHint').textContent));
  await wait(300);
  const wb2 = await docY(await page.$('#whBtn'));
  await snap(page, 'incoming_wh_after.png', { fullPage: true, clip: { x: 0, y: wb2.y - 14, width: 390, height: 130 } });
  const accId = await page.evaluate(() => S.acceptanceId);

  // ---------- лист складу ----------
  const m = env.__state.sent[env.__state.sent.length - 1];
  const mailPage = await (await browser.newContext({ viewport: { width: 640, height: 600 }, deviceScaleFactor: 2 })).newPage();
  await mailPage.setContent('<html><body style="margin:0;background:#fff;font-family:Arial,sans-serif">' +
    '<div style="border-bottom:1px solid #e2e8f0;padding:12px 16px;font-size:13px;color:#475569"><div style="font-size:15px;color:#0f172a;font-weight:bold;margin-bottom:4px">' + m.subject + '</div>' +
    '<div><b>Від:</b> QC Вхідний контроль · <b>Кому:</b> склад</div></div><div style="padding:14px 16px">' + m.htmlBody.replace(/href="[^"]*"/, 'href="#"') + '</div></body></html>');
  await mailPage.waitForTimeout(300);
  const mh = await mailPage.evaluate(() => { let b = 0; document.querySelectorAll('body *').forEach(e => { const r = e.getBoundingClientRect(); if (r.height && r.bottom > b) b = r.bottom; }); return Math.ceil(b) + 14; });
  await snap(mailPage, 'mail.png', { clip: { x: 0, y: 0, width: 640, height: Math.min(mh, 560) } });

  // ---------- сторінка «Приймання» — комірник, екран компʼютера ----------
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
  await ctx2.route('**/*', handler);
  const board = await ctx2.newPage();
  await board.goto('http://localhost:8797/QC_Receiving_Board.html#' + encodeURIComponent(accId), { waitUntil: 'domcontentloaded' }); await board.waitForTimeout(500);
  const lb = await board.evaluate(() => { const r = document.querySelector('#qcLogin > div').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  await snap(board, 'login_desktop.png', { clip: { x: lb.x - 48, y: lb.y - 40, width: lb.w + 96, height: lb.h + 80 } });
  await board.fill('#qcLoginPin', '4444'); await board.click('#qcLoginBtn');
  await until(board, () => document.querySelectorAll('#list .acc').length >= 1);
  await board.waitForTimeout(400);
  await board.evaluate(() => { document.querySelector('#list .acc').classList.remove('flash'); window.scrollTo(0, 0); });
  await snap(board, 'board_desktop_progress.png', { clip: { x: 0, y: 0, width: 1280, height: 520 } });

  // ---------- контролер завершує ----------
  await shoot(card(1) + ' [data-strip="marking"] input'); await wait(300); await shoot(card(1) + ' [data-strip="docs"] input'); await wait(300);
  await shoot(card(2) + ' [data-strip="marking"] input'); await wait(300); await shoot(card(2) + ' [data-strip="docs"] input'); await wait(300);
  await until(page, () => !aiBusy(), null, 15000); await wait(300);
  for (const n of [1, 2]) for (const c of ['package', 'marking', 'docs', 'organoleptic']) {
    const has = await page.evaluate(([s, c]) => !!document.querySelector(s + ' .cp-opts[data-cp="' + c + '"] button.on'), [card(n), c]);
    if (!has) await page.click(card(n) + ' .cp-opts[data-cp="' + c + '"] button.pass');
  }
  await page.click(card(1) + ' .cp-opts[data-dec] button[data-val="accepted"]'); await wait(100);
  await page.click(card(2) + ' .cp-opts[data-dec] button[data-val="conditional"]'); await wait(200);
  await page.fill(card(2) + ' [data-f="condition"]', 'очікується документ якості'); await page.fill(card(2) + ' [data-f="conditionDue"]', '2026-12-12'); await wait(200);
  await page.click('#mainSend');
  await until(page, () => !document.getElementById('sendModal').classList.contains('hidden'));
  await page.click('#confirmSendBtn');
  await until(page, () => /Записано/.test(document.getElementById('sendStatus').textContent)); await wait(2600);
  await board.evaluate(() => load());
  await until(board, id => { const el = document.getElementById('acc-' + id); return !!el && /Умовно/.test(el.querySelector('.status').textContent); }, accId);
  await board.waitForTimeout(300); await board.evaluate(() => window.scrollTo(0, 0));
  await snap(board, 'board_desktop_done.png', { clip: { x: 0, y: 0, width: 1280, height: 600 } });
  await browser.close();

  // ---------- PDF ----------
  const pdfBrowser = await chromium.launch({ args: ['--no-sandbox'] });
  const foot = t => ({ displayHeaderFooter: true, headerTemplate: '<span></span>',
    footerTemplate: '<div style="font-size:8px;color:#64748b;width:100%;text-align:center;font-family:\'DejaVu Sans\',sans-serif">' + t + ' · стор. <span class="pageNumber"></span> з <span class="totalPages"></span></div>' });
  for (const [file, out, opts] of [['opys-3.6.html', 'Вхідний_контроль_3.6_опис.pdf', foot('Цифровий блокнот QC · Вхідний контроль 3.6 · опис')], ['sklad-pamyatka.html', 'Приймання_памятка_для_складу.pdf', {}]]) {
    const p = await pdfBrowser.newPage();
    await p.goto('file://' + path.join(SRC, file), { waitUntil: 'load' }); await p.waitForTimeout(400);
    await p.pdf(Object.assign({ path: path.join(__dirname, out), format: 'A4', printBackground: true, margin: { top: '14mm', bottom: '14mm', left: '14mm', right: '14mm' }, preferCSSPageSize: true }, opts));
    console.log('PDF', out);
    await p.close();
  }
  await pdfBrowser.close(); srv.close(); process.exit(0);
})().catch(e => { console.error('ЗБІЙ', e.stack); process.exit(2); });
