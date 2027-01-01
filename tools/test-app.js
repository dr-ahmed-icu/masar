const { chromium } = require('playwright-core');
const fs = require('fs');
const http = require('http');
const path = require('path');

const ROOT = '/workspace/masar/web';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml' };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
    res.writeHead(404); res.end('nf'); return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
server.listen(8081, () => console.log('server up'));

const OUT = '/downloads/masar';
fs.mkdirSync(OUT, { recursive: true });

const BASE = "http://localhost:8081/";

(async () => {
  const browser = await chromium.launch({
    executablePath: '/usr/bin/google-chrome',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--font-render-hinting=none'],
  });
  const ctx = await browser.newContext({
    viewport: { width: 412, height: 900 },
    deviceScaleFactor: 2,
    locale: 'ar-EG',
    timezoneId: 'Africa/Cairo',
    geolocation: { latitude: 30.9703, longitude: 31.1702, accuracy: 14 },
    permissions: ['geolocation'],
    userAgent:
      'Mozilla/5.0 (Linux; Android 13; SM-A536B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Mobile Safari/537.36',
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push('CONSOLE: ' + m.text());
  });
  page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));

  const shot = async (name) => {
    await page.screenshot({ path: `${OUT}/${name}.png` });
    console.log('shot', name);
  };

  await page.goto(BASE, { waitUntil: 'load' });
  for (let i = 0; i < 25; i++) {
    const ok = await page.evaluate(() => typeof App !== 'undefined' && !!App.state.pos);
    if (ok) break;
    await page.waitForTimeout(1000);
  }
  await page.waitForTimeout(1500);

  const pos = await page.evaluate(() => (typeof App !== 'undefined' ? App.state.pos : null));
  console.log('position:', JSON.stringify(pos));
  console.log('speed hud hidden:', await page.evaluate(() => document.getElementById('speedHud').hidden));
  await shot('01-map');

  // --- search
  await page.click('#searchInput');
  await page.fill('#searchInput', 'طنطا');
  await page.waitForTimeout(3000);
  const nRes = await page.evaluate(() => document.querySelectorAll('#searchResults .item').length);
  console.log('search results:', nRes);
  await shot('02-search');

  if (nRes > 0) {
    await page.click('#searchResults .item');
    await page.waitForTimeout(1200);
    await page.click('#routeGo');
    await page.waitForTimeout(6000);
    const summary = await page.evaluate(() => {
      const b = document.querySelectorAll('#routeResult .resSummary b');
      return Array.from(b).map((x) => x.textContent);
    });
    console.log('route summary:', JSON.stringify(summary));
    await shot('03-route');

    await page.click('#navStart');
    await page.waitForTimeout(2500);
    const navTxt = await page.evaluate(() => document.getElementById('navInstruction').textContent);
    console.log('nav instruction:', navTxt);
    await shot('04-nav');
    await page.click('#navStop');
    await page.waitForTimeout(500);
  }

  // --- pedestrian routing
  await page.evaluate(() => hideSheets());
  await page.evaluate(() => Route.open());
  await page.waitForTimeout(300);
  await page.click('#profileSeg button[data-profile="pedestrian"]');
  await page.click('#routeGo');
  await page.waitForTimeout(6000);
  const walkSum = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#routeResult .resSummary b')).map((x) => x.textContent)
  );
  console.log('walk summary:', JSON.stringify(walkSum));
  await shot('03b-walk');
  await page.click('#profileSeg button[data-profile="auto"]');
  await page.waitForTimeout(3000);
  await page.evaluate(() => hideSheets());

  // --- trip recording (simulated movement)
  const cdp = await ctx.newCDPSession(page);
  await page.evaluate(() => { Trips.renderList(); showSheet('sheetRecord'); });
  await page.click('#recBtn');
  await page.waitForTimeout(600);
  const route = [
    [30.97085, 31.17075], [30.97140, 31.17130], [30.97195, 31.17185],
    [30.97250, 31.17240], [30.97305, 31.17295], [30.97360, 31.17350],
  ];
  for (const [la, lo] of route) {
    await cdp.send('Emulation.setGeolocationOverride', { latitude: la, longitude: lo, accuracy: 8 });
    await page.waitForTimeout(5200);
  }
  const recStats = await page.evaluate(() => ({
    dist: document.getElementById('recDist').textContent,
    max: document.getElementById('recMax').textContent,
    avg: document.getElementById('recAvg').textContent,
  }));
  console.log('recording stats:', JSON.stringify(recStats));
  await shot('03c-record');
  await page.click('#recBtn');
  await page.waitForTimeout(800);
  const trips = await page.evaluate(() => JSON.parse(localStorage.getItem('masar.trips') || '[]').length);
  console.log('saved trips:', trips);
  await page.evaluate(() => hideSheets());

  // --- rail layer
  await page.evaluate(() => {
    App.map.setView([30.05, 31.24], 12);
  });
  await page.click('#layersBtn');
  await page.waitForTimeout(400);
  await page.click('label.switch:has(#railToggle)');
  await page.waitForTimeout(3000);
  await shot('05-layers');
  await page.evaluate(() => hideSheets());
  await page.waitForTimeout(1500);
  await shot('06-rail');

  // open a known station sheet (Ramses, Cairo)
  const st = await page.evaluate(() => {
    const d = Rail.data;
    let best = -1;
    let bd = 1e9;
    d.stations.forEach((s, i) => {
      const dd = Math.abs(s.lat - 30.0626) + Math.abs(s.lon - 31.2469);
      if (dd < bd) {
        bd = dd;
        best = i;
      }
    });
    Rail.stationSheet(best);
    return { name: d.stations[best].name, seq: d.stations[best].seq.length, dist: bd };
  });
  console.log('station sheet:', JSON.stringify(st));
  await page.waitForTimeout(900);
  await shot('07-station');
  await page.evaluate(() => hideSheets());

  // --- offline download
  await page.evaluate(() => {
    App.map.setView([30.9703, 31.1702], 14);
  });
  await page.click('[data-act="offline"]');
  await page.waitForTimeout(600);
  await page.click('#offRadius .chip[data-r="2"]');
  await page.click('#offZoom .chip[data-z="14"]');
  await page.waitForTimeout(400);
  const est = await page.evaluate(() => document.getElementById('offEstimate').textContent);
  console.log('estimate:', est.replace(/\s+/g, ' '));
  await shot('08-offline');
  await page.click('#offGo');
  await page.waitForTimeout(1000);
  for (let i = 0; i < 90; i++) {
    await page.waitForTimeout(1000);
    const busy = await page.evaluate(() => Offline.busy);
    if (!busy) break;
  }
  const cached = await page.evaluate(async () => await Tiles.count());
  console.log('cached tiles:', cached);
  await page.waitForTimeout(800);
  await shot('09-offline-done');

  // --- offline mode: cut the network, reload, see if the map still draws
  await page.evaluate(() => hideSheets());
  await ctx.setOffline(true);
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(5000);
  const offlineState = await page.evaluate(() => ({
    online: navigator.onLine,
    tiles: document.querySelectorAll('.leaflet-tile-loaded').length,
    broken: document.querySelectorAll('.leaflet-tile').length,
  }));
  console.log('offline state:', JSON.stringify(offlineState));
  await shot('10-offline-map');

  // pan within the downloaded area while offline
  await page.evaluate(() => App.map.panBy([120, 80], { animate: false }));
  await page.waitForTimeout(2500);
  await shot('11-offline-pan');

  await ctx.setOffline(false);
  await page.waitForTimeout(1000);

  console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
  await browser.close();
  server.close();
})().catch((e) => {
  console.error('TEST FAILED', e);
  process.exit(1);
});
