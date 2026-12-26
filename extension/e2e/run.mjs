// End-to-end test: real Chromium (Playwright's build) + unpacked extension +
// real prism-native-host binary + mock app.
//
//   npm run build && cargo build -p prism-native-host --release && npm run e2e
//
// Env: PRISM_E2E_HEADED=1 to watch, PRISM_HOST_EXE=<path> to use another host binary,
//      PRISM_E2E_BROWSERS=chrome-for-testing[,chrome] host registrations to use.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { startMockApp } from './mock-app.mjs';
import { startSite } from './site.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const shots = join(here, 'artifacts');
const extDir = resolve(here, '..', 'build', 'chromium');
const repo = resolve(here, '..', '..');
const EXPECTED_ID = 'mmcdeiglkbfbicdjboocmhehodogilfl';
const hostExe =
  process.env.PRISM_HOST_EXE ??
  [join(repo, 'target', 'release', 'prism-native-host.exe'), join(repo, 'target', 'release', 'prism-native-host'), join(repo, 'target', 'debug', 'prism-native-host.exe'), join(repo, 'target', 'debug', 'prism-native-host')].find(existsSync);
const headed = process.env.PRISM_E2E_HEADED === '1';
const debugChrome = process.env.PRISM_E2E_CHROME_DEBUG === '1';
// Optional: a specific Chromium/Chrome-for-Testing executable (branded Chrome/Edge can't side-load extensions).
const chromePath = process.env.PRISM_E2E_CHROME_PATH;
// Playwright launches Chrome for Testing; native-host registration is platform-specific.
const browsers = process.env.PRISM_E2E_BROWSERS ?? 'chrome-for-testing';

if (!existsSync(join(extDir, 'manifest.json'))) throw new Error('build the extension first: npm run build');
if (!hostExe) throw new Error('build the host first: cargo build -p prism-native-host --release');

const results = [];
const step = async (name, fn) => {
  const t = Date.now();
  try {
    const info = await fn();
    results.push({ name, ok: true, ms: Date.now() - t, info });
    console.log(`  ✔ ${name}${info ? ` — ${info}` : ''}`);
  } catch (e) {
    results.push({ name, ok: false, ms: Date.now() - t, info: e.message });
    console.log(`  ✘ ${name}\n    ${e.stack ?? e}`);
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, timeoutMs = 5000, what = 'condition') {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(50);
  }
}

// ---- registry backup/restore (Windows) -----------------------------------------
const REG_KEYS = { chromium: 'HKCU\\Software\\Chromium\\NativeMessagingHosts\\com.xr11.host', chrome: 'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.xr11.host' };
function regRead(key) {
  try {
    const out = execFileSync('reg', ['query', key, '/ve'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return /REG_SZ\s+(.*)/.exec(out)?.[1]?.trim() ?? null;
  } catch {
    return null;
  }
}
function regExists(key) {
  try {
    execFileSync('reg', ['query', key], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}
const parentOf = (key) => key.slice(0, key.lastIndexOf('\\'));
function regRestore(key, value) {
  if (value === null) {
    try {
      execFileSync('reg', ['delete', key, '/f'], { stdio: 'ignore' });
    } catch {
      /* absent */
    }
  } else execFileSync('reg', ['add', key, '/ve', '/d', value, '/f'], { stdio: 'ignore' });
}

// ---- setup ---------------------------------------------------------------------
mkdirSync(shots, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'prism-e2e-'));
const dataDir = join(tmp, 'data');
const profile = join(tmp, 'profile');
const nmDir = join(tmp, 'nm');
const dlDir = join(tmp, 'downloads');
const hostEnv = { ...process.env, PRISM_DATA_DIR: dataDir };
const backups = {};
const parentExisted = {};
let context;
let mock;
let site;

console.log(`xr11 e2e\n  extension: ${extDir}\n  host:      ${hostExe}\n  temp:      ${tmp}`);
try {
  mock = await startMockApp(dataDir);
  site = await startSite();

  if (process.platform === 'win32') {
    for (const b of browsers.split(',')) {
      backups[b] = regRead(REG_KEYS[b]);
      parentExisted[b] = regExists(parentOf(REG_KEYS[b]));
    }
    const reg = execFileSync(hostExe, ['register', '--browsers', browsers, '--manifest-dir', nmDir, '--extension-id-chrome', EXPECTED_ID], {
      encoding: 'utf8',
      env: hostEnv,
    });
    const regStatus = JSON.parse(reg);
    assert.ok(regStatus.every((s) => s.registered && s.pointsToThisHost), `registration failed: ${reg}`);
    console.log(`  registered host for: ${regStatus.map((s) => `${s.browser} (${s.location})`).join(', ')}`);
  } else {
    // Chromium resolves user-level native manifests under the active user-data
    // directory. Playwright supplies a disposable one, so write the test host
    // there instead of touching the developer's real browser registration.
    const manifestDir = join(profile, 'NativeMessagingHosts');
    mkdirSync(manifestDir, { recursive: true });
    writeFileSync(join(manifestDir, 'com.xr11.host.json'), JSON.stringify({
      name: 'com.xr11.host',
      description: 'xr11 e2e test native messaging host',
      path: hostExe,
      type: 'stdio',
      allowed_origins: [`chrome-extension://${EXPECTED_ID}/`],
    }, null, 2));
    console.log(`  registered host in isolated browser profile: ${manifestDir}`);
  }

  const t0 = Date.now();
  context = await chromium.launchPersistentContext(profile, {
    ...(chromePath ? { executablePath: chromePath } : { channel: 'chromium' }),
    headless: !headed,
    acceptDownloads: true,
    downloadsPath: dlDir,
    args: [
      `--disable-extensions-except=${extDir}`,
      `--load-extension=${extDir}`,
      ...(debugChrome ? ['--enable-logging=stderr', '--log-level=1'] : []),
    ],
    env: { ...hostEnv, PRISM_APP_PATH: join(tmp, 'no-app.exe'), PRISM_HOST_DEBUG: '1' },
    viewport: { width: 1280, height: 900 },
  });
  const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 10000 }));
  const extId = new URL(sw.url()).host;
  console.log(`  browser up in ${Date.now() - t0} ms, extension id ${extId}`);

  await step('extension has the stable ID from the manifest key', async () => {
    assert.equal(extId, EXPECTED_ID);
  });

  await step('service worker says hello to the app through the native host', async () => {
    // Trigger explicitly: a fresh unpacked MV3 extension does not reliably run
    // onInstalled before the first test assertion on every Chromium build.
    // Do not await this promise inside Playwright: native-host delivery is
    // verified by the app-side message below and the worker may already have
    // an in-flight startup hello on the same port.
    await sw.evaluate(() => { void globalThis.__prism.hello(true, true).catch(() => undefined); });
    const { msg } = await mock.waitFor((m) => m.type === 'hello', 10000);
    assert.equal(msg.protocol, 1);
    assert.equal(msg.noLaunch, true);
    assert.ok(msg.id && msg.version && msg.browser && msg.userAgent);
    // Loaded with --load-extension: the browser reports it as unpacked.
    assert.equal(msg.installType, 'development');
    await until(() => sw.evaluate(() => globalThis.__prism.getConnection().state === 'connected'), 5000, 'connected state');
    return `browser=${msg.browser}, installType=${msg.installType}`;
  });

  const page = await context.newPage();
  // Playwright routes downloads through CDP (Browser.setDownloadBehavior=allowAndName), which bypasses
  // the extension downloads hooks. Restore Chrome's normal download pipeline.
  const cdp = await context.newCDPSession(page);
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'default' });
  await page.goto(`${site.origin}/`);
  const tabId = await sw.evaluate(async (origin) => (await chrome.tabs.query({ url: `${origin}/*` }))[0]?.id, site.origin);

  // Warm-up: the port is already open (hello), so measure a realistic click.
  await step('(1) clicking a .zip link hands it to the app and cancels the browser download', async () => {
    const since = Date.now();
    let browserDownload = null;
    page.once('download', (d) => (browserDownload = d));
    await page.evaluate(() => {
      window.__clickAt = 0;
      document.getElementById('zip').addEventListener('mousedown', () => (window.__clickAt = Date.now()), { once: true });
    });
    await page.click('#zip');
    const { msg, receivedAt } = await mock.waitFor((m) => m.type === 'download', 3000, { since });
    const clickAt = await page.evaluate(() => window.__clickAt);
    const latency = receivedAt - clickAt;
    assert.equal(msg.url, `${site.origin}/files/test.zip`);
    assert.equal(msg.referrer, `${site.origin}/`);
    assert.equal(msg.pageUrl, `${site.origin}/`);
    assert.equal(msg.filename, 'test.zip');
    assert.equal(msg.mime, 'application/zip');
    assert.equal(msg.fileSize, 2 * 1024 * 1024);
    assert.equal(msg.method, 'GET');
    assert.equal(msg.source, 'capture');
    assert.equal(msg.incognito, false);
    assert.match(msg.cookies, /(^|; )session=abc123(;|$)/);
    assert.ok(msg.userAgent.includes('Chrome'));
    assert.ok(latency < 1000, `latency ${latency} ms`);
    // The browser download must be cancelled and erased.
    await sleep(1200);
    const items = await sw.evaluate(async (u) => (await chrome.downloads.search({ url: u })).map((d) => ({ state: d.state, error: d.error })), msg.url);
    assert.ok(items.every((d) => d.state === 'interrupted'), `browser download still alive: ${JSON.stringify(items)}`);
    const files = existsSync(dlDir) ? readdirSync(dlDir) : [];
    assert.equal(files.length, 0, `files in download dir: ${files}`);
    const timing = await sw.evaluate(() => globalThis.__prism.lastCapture);
    console.log(`    click → app latency: ${latency} ms (extension decide ${timing.decidedMs?.toFixed(1)} ms, decide → delivered ${timing.deliveredMs?.toFixed(1)} ms); browser items after: ${JSON.stringify(items)}; playwright saw download event: ${!!browserDownload}`);
    return `${latency} ms click→app`;
  });

  await step('(1a) the in-page file button sends a direct file link to xr11', async () => {
    const anchor = await page.locator('#zip').boundingBox();
    assert.ok(anchor, 'the direct file link must be visible');
    const viewport = page.viewportSize();
    assert.ok(viewport, 'the page viewport must be available');
    const width = Math.min(184, viewport.width - 16);
    const left = Math.max(8, Math.min(viewport.width - width - 8, anchor.x + anchor.width - width));
    const top = anchor.y + anchor.height + 8;
    await page.mouse.move(anchor.x + anchor.width / 2, anchor.y + anchor.height / 2);
    await sleep(80);
    let browserDownload = false;
    page.once('download', () => { browserDownload = true; });
    const since = Date.now();
    await page.mouse.click(left + 82, top + 17);
    const { msg } = await mock.waitFor((m) => m.type === 'download' && m.source === 'popup', 3000, { since });
    assert.equal(msg.url, `${site.origin}/files/test.zip`);
    assert.equal(msg.referrer, `${site.origin}/`);
    assert.equal(msg.pageUrl, `${site.origin}/`);
    await sleep(150);
    assert.equal(browserDownload, false, 'the in-page action should not start a browser download');
    return 'direct ZIP hand-off; no browser download started';
  });

  await step('(1a.1) GitHub repository pages expose a source ZIP action', async () => {
    const github = await context.newPage();
    await github.route('**://github.com/owner/repo*', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Repository</title><main>Repository</main>' }));
    await github.goto('https://github.com/owner/repo');
    await until(() => github.locator('[data-xr11-file-button]').count(), 3000, 'xr11 page action host');
    const since = Date.now();
    const viewport = github.viewportSize();
    await github.mouse.click(viewport.width - 110, 90);
    const { msg } = await mock.waitFor((m) => m.type === 'download' && m.source === 'popup' && m.url.includes('/repos/owner/repo/zipball'), 3000, { since });
    assert.equal(msg.url, 'https://api.github.com/repos/owner/repo/zipball');
    assert.equal(msg.filename, 'repo.zip');
    const githubTabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'https://github.com/owner/repo*' }))[0]?.id);
    assert.ok(githubTabId, 'GitHub tab id must be available to the popup');
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extId}/popup.html?tabId=${githubTabId}`);
    await popup.locator('.page-download .name').waitFor({ timeout: 3000 });
    assert.equal(await popup.locator('.page-download .name').textContent(), 'Download repository');
    const popupSince = Date.now();
    await popup.click('.page-download [data-act="currentPage"]');
    const { msg: popupMsg } = await mock.waitFor((m) => m.type === 'download' && m.source === 'popup' && m.url.includes('/repos/owner/repo/zipball'), 3000, { since: popupSince });
    assert.equal(popupMsg.url, 'https://api.github.com/repos/owner/repo/zipball');
    assert.equal(popupMsg.filename, 'repo.zip');
    await popup.close();
    await github.goto('https://github.com/owner/repo/issues/42');
    await until(() => github.locator('[data-xr11-file-button]').count(), 3000, 'GitHub issue page action host');
    assert.notEqual(await github.locator('[data-xr11-file-button]').getAttribute('data-xr11-visible'), 'true', 'issue pages should not show a repository ZIP button');
    await github.close();
    return 'repo page action resolved to GitHub ZIP-ball endpoint';
  });

  await step('(1a.2) extensionless download attributes still offer xr11 hand-off', async () => {
    await page.evaluate((origin) => {
      const anchor = document.createElement('a');
      anchor.id = 'extensionless-download';
      anchor.href = `${origin}/files/export?id=42`;
      anchor.download = 'export.bin';
      anchor.textContent = 'Export data';
      document.body.append(anchor);
    }, site.origin);
    await page.locator('#extensionless-download').scrollIntoViewIfNeeded();
    const box = await page.locator('#extensionless-download').boundingBox();
    assert.ok(box);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await sleep(80);
    const since = Date.now();
    const viewport = page.viewportSize();
    const width = Math.min(184, viewport.width - 16);
    const left = Math.max(8, Math.min(viewport.width - width - 8, box.x + box.width - width));
    const top = box.y + box.height + 8 <= viewport.height - 42 ? box.y + box.height + 8 : Math.max(8, box.y - 42);
    await page.mouse.click(left + 82, top + 17);
    const { msg } = await mock.waitFor((m) => m.type === 'download' && m.url.includes('export?id=42'), 3000, { since });
    assert.equal(msg.filename, 'export.bin');
    return 'the explicit download attribute provided the filename';
  });

  await step('(1a.3) large Pinterest-style images expose a direct download action', async () => {
    const imageUrl = 'https://i.pinimg.com/originals/12/34/56/1234567890abcdef.jpg';
    await page.route(imageUrl, (route) => route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900"><rect width="1200" height="900" fill="#c89b62"/></svg>',
    }));
    await page.evaluate(() => {
      const image = document.createElement('img');
      image.id = 'pinterest-pin-image';
      image.src = 'https://i.pinimg.com/originals/12/34/56/1234567890abcdef.jpg';
      image.style.cssText = 'display:block;width:420px;height:315px;object-fit:cover';
      document.body.append(image);
    });
    await page.locator('#pinterest-pin-image').scrollIntoViewIfNeeded();
    await page.locator('#pinterest-pin-image').evaluate((image) => image.decode());
    const box = await page.locator('#pinterest-pin-image').boundingBox();
    assert.ok(box);
    assert.equal(await page.locator('#pinterest-pin-image').evaluate((image) => image.naturalWidth), 1200);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await sleep(80);
    const host = page.locator('[data-xr11-file-button]');
    assert.equal(await host.getAttribute('data-xr11-visible'), 'true', 'hovering the large image should reveal the action');
    assert.equal(await host.getAttribute('data-xr11-target'), 'image');
    const since = Date.now();
    const viewport = page.viewportSize();
    const width = Math.min(184, viewport.width - 16);
    const left = Math.max(8, Math.min(viewport.width - width - 8, box.x + box.width - width));
    const top = box.y + box.height + 8 <= viewport.height - 42 ? box.y + box.height + 8 : Math.max(8, box.y - 42);
    await page.mouse.click(left + 82, top + 17);
    const { msg } = await mock.waitFor((m) => m.type === 'download' && m.url.includes('1234567890abcdef.jpg'), 3000, { since });
    assert.equal(msg.filename, '1234567890abcdef.jpg');
    await page.locator('#pinterest-pin-image').evaluate((image) => image.remove());
    await page.mouse.move(4, 4);
    await sleep(250);
    return 'hovering a large image sends its file URL and filename';
  });

  await step('(1b) Alt+click (bypass key) lets the browser keep the download', async () => {
    const since = Date.now();
    await page.click('#sel-link', { modifiers: ['Alt'] });
    await sleep(1500);
    assert.ok(!mock.messages.some((m) => m.receivedAt >= since && m.msg.type === 'download'), 'download was captured despite bypass');
    const items = await sw.evaluate(async (o) => (await chrome.downloads.search({ url: `${o}/files/selected.7z` })).map((d) => d.state), site.origin);
    assert.ok(items.length >= 1 && items.every((s) => s !== 'interrupted'), `browser download missing: ${items}`);
    await sw.evaluate(async (o) => {
      for (const d of await chrome.downloads.search({ url: `${o}/files/selected.7z` })) {
        await chrome.downloads.cancel(d.id).catch(() => {});
        await chrome.downloads.erase({ id: d.id });
      }
    }, site.origin);
    return `browser download state: ${items.join(',')}`;
  });

  await step('(1c) a download another site starts gets no SameSite=Strict cookie; one the site starts keeps it', async () => {
    // GHSA-v77r-x9qx-wgpx: xr11 must not add the Strict cookies the browser withheld from a cross-site request.
    const u = new URL(site.origin);
    await context.addCookies([{ name: 'strictsess', value: 's1', domain: u.hostname, path: '/', sameSite: 'Strict', httpOnly: true }]);
    const evil = await context.newPage();
    await evil.route('https://evil.example/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: `<a id="x" href="${site.origin}/files/test.zip?from=evil">get</a> <a id="nr" rel="noreferrer" href="${site.origin}/files/test.zip?from=noref">get</a>` }),
    );
    await evil.goto('https://evil.example/');
    let since = Date.now();
    await evil.click('#x');
    const cross = (await mock.waitFor((m) => m.type === 'download' && m.url.includes('from=evil'), 4000, { since })).msg;
    assert.ok(!/(^|; )strictsess=/.test(cross.cookies), `Strict cookie added to a cross-site capture: ${cross.cookies}`);
    assert.match(cross.cookies, /(^|; )session=abc123(;|$)/, 'the Lax session cookie the browser sends must stay');
    await evil.goto('https://evil.example/');
    since = Date.now();
    await evil.click('#nr');
    const noref = (await mock.waitFor((m) => m.type === 'download' && m.url.includes('from=noref'), 4000, { since })).msg;
    assert.ok(!/(^|; )strictsess=/.test(noref.cookies), `Strict cookie added without a referrer: ${noref.cookies}`);
    await evil.close();
    // The site's own link: the browser sends the Strict cookie itself, and xr11 keeps it.
    await page.goto(`${site.origin}/`);
    since = Date.now();
    await page.click('#zip');
    const own = (await mock.waitFor((m) => m.type === 'download', 4000, { since })).msg;
    assert.match(own.cookies, /(^|; )strictsess=s1(;|$)/, `same-site capture lost the Strict cookie: ${own.cookies}`);
    await context.clearCookies({ name: 'strictsess' });
    await sleep(1200);
    return `cross-site: ${cross.cookies} · no referrer: ${noref.cookies} · same site: ${own.cookies}`;
  });

  await step('(2) video button appears on hover and sends the sniffed stream', async () => {
    await page.locator('#vid').scrollIntoViewIfNeeded();
    // the <video> request must have been sniffed
    await until(() => sw.evaluate(async (id) => {
      const r = await chrome.storage.session.get(`media:${id}`);
      return (r[`media:${id}`] ?? []).some((m) => m.url.endsWith('/media/clip.mp4'));
    }, tabId), 5000, 'sniffed clip.mp4');
    const box = await page.locator('#vid').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2 + 5);
    const pill = page.locator('[data-prism-video-button] .pill');
    await pill.waitFor({ state: 'visible', timeout: 3000 });
    const pillBox = await pill.boundingBox();
    assert.ok(pillBox.x + pillBox.width <= box.x + box.width + 1, 'pill should align to the right edge of the video');
    const since = Date.now();
    await pill.click();
    const item = page.locator('[data-prism-video-button] .item').first();
    await item.waitFor({ state: 'visible', timeout: 3000 });
    const label = await item.locator('.l').textContent();
    await page.screenshot({ path: join(shots, 'video-button-menu.png'), clip: { x: box.x - 20, y: Math.max(0, box.y - 70), width: box.width + 40, height: box.height + 90 } });
    await item.click();
    const { msg } = await mock.waitFor((m) => m.type === 'video', 3000, { since });
    assert.equal(msg.pageUrl, `${site.origin}/`);
    assert.equal(msg.streams.length, 1);
    assert.ok(msg.streams[0].url.endsWith('/media/clip.mp4'));
    assert.equal(msg.streams[0].kind, 'direct');
    assert.equal(msg.streams[0].size, 300 * 1024);
    assert.match(msg.cookies, /session=abc123/);
    await page.locator('[data-prism-video-button] .pill.done').waitFor({ timeout: 2000 });
    return `menu item "${label}"`;
  });

  await step('(2s) a page script cannot open the video button or pick a format with synthetic clicks', async () => {
    await page.goto(`${site.origin}/`);
    await page.locator('#vid').scrollIntoViewIfNeeded();
    const box = await page.locator('#vid').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2 + 5);
    const pill = page.locator('[data-prism-video-button] .pill');
    await pill.waitFor({ state: 'visible', timeout: 3000 });
    let since = Date.now();
    // What a hostile page can do: reach into the open shadow root and click from script.
    const expanded = await page.evaluate(async () => {
      const root = document.querySelector('[data-prism-video-button]').shadowRoot;
      root.querySelector('.pill').click();
      await new Promise((r) => setTimeout(r, 900));
      return root.querySelector('.pill').getAttribute('aria-expanded');
    });
    assert.notEqual(expanded, 'true', 'a synthetic click opened the menu');
    // The user opens the menu; the page then clicks a format from script.
    await pill.click();
    const items = page.locator('[data-prism-video-button] .item');
    await items.first().waitFor({ state: 'visible', timeout: 4000 });
    since = Date.now();
    await page.evaluate(() => {
      for (const b of document.querySelector('[data-prism-video-button]').shadowRoot.querySelectorAll('.item')) b.click();
    });
    await sleep(1000);
    assert.ok(!mock.messages.some((m) => m.receivedAt >= since && (m.msg.type === 'video' || m.msg.type === 'probeVideo')), 'a synthetic click on a format reached the app');
    await page.keyboard.press('Escape');
    await page.mouse.move(5, 5);
    return 'synthetic clicks: menu stayed closed, a format click sent nothing';
  });

  await step('(2a) on a feed the button offers the hovered video, not the bigger autoplaying ad above it', async () => {
    const feed = await context.newPage();
    try {
      await feed.goto(`${site.origin}/feed.html`);
      const feedTab = await sw.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0]?.id, `${site.origin}/feed.html`);
      // both players' requests are sniffed (the ad is the largest stream in the tab)
      await until(() => sw.evaluate(async (id) => {
        const list = (await chrome.storage.session.get(`media:${id}`))[`media:${id}`] ?? [];
        return list.some((m) => m.url.endsWith('/media/ad.mp4')) && list.some((m) => m.url.endsWith('/media/post-640p.mp4'));
      }, feedTab), 5000, 'sniffed ad.mp4 and post-640p.mp4');
      await feed.locator('#post').scrollIntoViewIfNeeded();
      const box = await feed.locator('#post').boundingBox();
      await feed.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await feed.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2 + 5);
      const pill = feed.locator('[data-prism-video-button] .pill');
      await pill.waitFor({ state: 'visible', timeout: 3000 });
      await pill.click();
      const items = feed.locator('[data-prism-video-button] .item');
      await items.first().waitFor({ state: 'visible', timeout: 3000 });
      const menu = await feed.locator('[data-prism-video-button] .menu > *').evaluateAll((els) => els.map((e) => `${e.className}: ${e.textContent.trim()}`));
      await feed.screenshot({ path: join(shots, 'video-button-feed.png'), clip: { x: box.x - 20, y: Math.max(0, box.y - 70), width: box.width + 40, height: box.height + 140 } });
      const groups = menu.filter((l) => l.startsWith('group:'));
      assert.equal(groups[0], 'group: This video', `menu: ${menu.join(' | ')}`);
      // This video: its qualities from data-sources, best first; the ad only under "Other streams".
      const own = menu.slice(menu.indexOf('group: This video') + 1, menu.indexOf('group: Other streams on this page'));
      assert.deepEqual(own.map((l) => /\d+p/.exec(l)?.[0]), ['720p', '640p', '360p'], `menu: ${menu.join(' | ')}`);
      assert.ok(menu.slice(menu.indexOf('group: Other streams on this page')).some((l) => l.includes('ad.mp4')), `menu: ${menu.join(' | ')}`);
      const since = Date.now();
      await items.first().click();
      const { msg } = await mock.waitFor((m) => m.type === 'video', 3000, { since });
      assert.equal(msg.pageUrl, `${site.origin}/feed.html`);
      assert.equal(msg.streams.length, 1);
      assert.equal(msg.streams[0].url, `${site.origin}/media/post-720p.mp4`);
      assert.equal(msg.streams[0].headers?.Referer, `${site.origin}/feed.html`);
      return `menu: ${menu.join(' | ')}`;
    } finally {
      await feed.close();
    }
  });

  await step('(2h) an HLS stream lists its qualities, a hung manifest does not hold the menu, the pick reaches the app', async () => {
    const u = new URL(site.origin);
    await context.addCookies([{ name: 'strictsess', value: 's1', domain: u.hostname, path: '/', sameSite: 'Strict', httpOnly: true }]);
    const hp = await context.newPage();
    try {
      // Load the player page, wait until both manifests are sniffed, hover the player, open the menu.
      const openMenu = async (pageUrl, manifest) => {
        await hp.goto(pageUrl);
        await until(() => sw.evaluate(async ([url, a]) => {
          const id = (await chrome.tabs.query({})).find((t) => t.url === url)?.id;
          const list = id === undefined ? [] : ((await chrome.storage.session.get(`media:${id}`))[`media:${id}`] ?? []);
          return list.some((m) => m.url === a) && list.some((m) => m.url.includes('/hls/slow/'));
        }, [pageUrl, manifest]), 5000, `sniffed ${manifest}`);
        const box = await hp.locator('#hv').boundingBox();
        const since = Date.now();
        await hp.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await hp.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2 + 5);
        const pill = hp.locator('[data-prism-video-button] .pill');
        await pill.waitFor({ state: 'visible', timeout: 3000 });
        const clicked = Date.now();
        await pill.click();
        await hp.locator('[data-prism-video-button] .item').first().waitFor({ state: 'visible', timeout: 8000 });
        const waited = Date.now() - clicked;
        const labels = await hp.locator('[data-prism-video-button] .item .l').allTextContents();
        return { since, waited, labels };
      };

      const master = `${site.origin}/hls/master.m3u8`;
      const own = await openMenu(`${site.origin}/hls.html`, master);
      assert.ok(own.waited < 4500, `the menu waited ${own.waited} ms for a hung manifest`);
      assert.deepEqual(own.labels.slice(0, 3), ['1080p', '720p', '360p'], `menu: ${own.labels.join(' | ')}`);
      assert.equal(own.labels.length, 3, `the hung manifest should be hidden after its probe times out: ${own.labels.join(' | ')}`);
      const probe = (await mock.waitFor((m) => m.type === 'probeStream' && m.url === master, 3000, { since: own.since })).msg;
      assert.equal(probe.kind, 'hls');
      assert.match(probe.cookies, /(^|; )strictsess=s1(;|$)/, `the site's own manifest lost the Strict cookie: ${probe.cookies}`);
      await hp.screenshot({ path: join(shots, 'video-button-hls.png') });
      const since = Date.now();
      await hp.locator('[data-prism-video-button] .item', { hasText: '720p' }).click();
      const { msg } = await mock.waitFor((m) => m.type === 'video', 3000, { since });
      assert.equal(msg.streams.length, 1);
      assert.equal(msg.streams[0].url, master);
      assert.equal(msg.streams[0].kind, 'hls');
      assert.equal(msg.streams[0].variantIndex, 2, 'MOCK_VARIANTS lists 720p third');
      assert.equal(msg.streams[0].quality, '720p');
      await hp.keyboard.press('Escape');

      const manyManifest = `${site.origin}/hls/many/master.m3u8`;
      const many = await openMenu(`${site.origin}/hls.html?src=${encodeURIComponent(manyManifest)}`, manyManifest);
      assert.equal(many.labels.length, 14, `all manifest qualities should remain available: ${many.labels.length}`);
      const menu = hp.locator('[data-prism-video-button] .menu');
      const metrics = await menu.evaluate((el) => ({
        clientHeight: el.clientHeight,
        scrollHeight: el.scrollHeight,
        box: el.getBoundingClientRect().toJSON(),
      }));
      assert.ok(metrics.scrollHeight > metrics.clientHeight, `long list should scroll: ${JSON.stringify(metrics)}`);
      assert.ok(metrics.box.top >= 0 && metrics.box.bottom <= (await hp.evaluate(() => innerHeight)), `menu should fit the viewport: ${JSON.stringify(metrics)}`);
      await hp.screenshot({ path: join(shots, 'video-button-long-list.png') });
      await hp.locator('[data-prism-video-button] .item').last().scrollIntoViewIfNeeded();
      const lastVisible = await hp.locator('[data-prism-video-button] .item').last().evaluate((el) => {
        const item = el.getBoundingClientRect();
        const box = el.getRootNode().querySelector('.menu').getBoundingClientRect();
        return item.top >= box.top && item.bottom <= box.bottom;
      });
      assert.ok(lastVisible, 'the final quality should be reachable inside the menu scroll area');
      await hp.keyboard.press('Escape');

      // Another site's player loads this site's manifest: reading its qualities sends no Strict cookie.
      const xManifest = `${site.origin}/hls/x/master.m3u8`;
      const other = `http://localhost:${u.port}/hls.html?src=${encodeURIComponent(xManifest)}`;
      const cross = await openMenu(other, xManifest);
      const xProbe = (await mock.waitFor((m) => m.type === 'probeStream' && m.url === xManifest, 3000, { since: cross.since })).msg;
      assert.ok(!/(^|; )strictsess=/.test(xProbe.cookies), `Strict cookie sent for another site's manifest: ${xProbe.cookies}`);
      return `menu in ${own.waited} ms: ${own.labels.join(' | ')} · picked 720p (index 2) · cross-site cookies: "${xProbe.cookies}"`;
    } finally {
      await hp.close();
      await context.clearCookies({ name: 'strictsess' });
    }
  });

  await step('(2b) on a "video site" the button lists app formats (probeVideo) and sends the chosen formatId', async () => {
    // Treat the test origin as a yt-dlp site (local override), then reload so the content script starts fresh.
    await sw.evaluate(async () => {
      const k = 'prism.state';
      const st = (await chrome.storage.local.get(k))[k];
      await chrome.storage.local.set({ [k]: { ...st, settingsSource: 'local', settings: { ...st.settings, videoSites: ['127.0.0.1'] } } });
    });
    await page.reload();
    await page.locator('#vid').scrollIntoViewIfNeeded();
    const box = await page.locator('#vid').boundingBox();
    await page.mouse.move(box.x + 100, box.y + 100);
    await page.mouse.move(box.x + 120, box.y + 110);
    const pill = page.locator('[data-prism-video-button] .pill');
    await pill.waitFor({ state: 'visible', timeout: 3000 });
    const since = Date.now();
    await pill.click();
    const { msg: probe } = await mock.waitFor((m) => m.type === 'probeVideo', 3000, { since });
    assert.equal(probe.pageUrl, `${site.origin}/`);
    const item = page.locator('[data-prism-video-button] .item', { hasText: '1080p' });
    await item.waitFor({ state: 'visible', timeout: 3000 });
    const labels = await page.locator('[data-prism-video-button] .item .l').allTextContents();
    await page.screenshot({ path: join(shots, 'video-button-formats.png'), clip: { x: box.x - 20, y: Math.max(0, box.y - 70), width: box.width + 40, height: box.height + 90 } });
    await item.click();
    const { msg } = await mock.waitFor((m) => m.type === 'video' && m.formatId, 3000, { since });
    assert.equal(msg.formatId, '137+140');
    assert.equal(msg.formatLabel, '1080p · MP4 · 145 MB');
    assert.deepEqual(msg.streams, []);
    assert.equal(msg.title, 'Mock video');
    assert.match(msg.cookies, /session=abc123/);
    // A video-shaped player on a listing page is not an actionable download target. The pill
    // must stay hidden while xr11 resolves the page, and remain hidden after `not_a_video_page`.
    const listing = await context.newPage();
    try {
      await listing.goto(`${site.origin}/listing`);
      await listing.locator('#good').scrollIntoViewIfNeeded();
      const goodBox = await listing.locator('#good').boundingBox();
      await listing.mouse.move(goodBox.x + 100, goodBox.y + 100);
      await listing.mouse.move(goodBox.x + 120, goodBox.y + 110);
      const pill = listing.locator('[data-prism-video-button] .pill');
      await pill.waitFor({ state: 'visible', timeout: 3000 });
      await mock.waitFor((m) => m.type === 'probeVideo' && m.pageUrl.endsWith('/alice/status/111'), 3000);
      await listing.locator('#vid').scrollIntoViewIfNeeded();
      const listingBox = await listing.locator('#vid').boundingBox();
      const visibleBeforeMove = await listing.evaluate(() => {
        const host = document.querySelector('[data-prism-video-button]');
        return !!host?.shadowRoot?.querySelector('.wrap.show');
      });
      assert.equal(visibleBeforeMove, true, 'valid post video should show its download pill');
      await listing.mouse.move(listingBox.x + 100, listingBox.y + 100);
      await listing.mouse.move(listingBox.x + 120, listingBox.y + 110);
      await sleep(520);
      const shownWhileChecking = await listing.evaluate(() => {
        const host = document.querySelector('[data-prism-video-button]');
        return !!host?.shadowRoot?.querySelector('.wrap.show');
      });
      assert.equal(shownWhileChecking, false, 'listing page showed a Download/Checking pill before the probe finished');
      await mock.waitFor((m) => m.type === 'probeVideo' && m.pageUrl.endsWith('/listing'), 3000);
      await sleep(800);
      const shownAfterProbe = await listing.evaluate(() => {
        const host = document.querySelector('[data-prism-video-button]');
        return !!host?.shadowRoot?.querySelector('.wrap.show');
      });
      assert.equal(shownAfterProbe, false, 'listing page showed a download pill despite not_a_video_page');
    } finally {
      await listing.close();
    }
    // back to app-managed settings
    await sw.evaluate(() => globalThis.__prism.hello(true, true));
    return `menu: ${labels.join(' | ')} · listing page button stayed hidden during and after probe`;
  });

  await step('(2c) on a video-site timeline the app reads the hovered post, not the timeline page', async () => {
    await sw.evaluate(async () => {
      const k = 'prism.state';
      const st = (await chrome.storage.local.get(k))[k];
      await chrome.storage.local.set({ [k]: { ...st, settingsSource: 'local', settings: { ...st.settings, videoSites: ['127.0.0.1', 'linkedin.com'] } } });
    });
    const tl = await context.newPage();
    try {
      await tl.goto(`${site.origin}/home`);
      await tl.locator('#t2').scrollIntoViewIfNeeded();
      const box = await tl.locator('#t2').boundingBox();
      await tl.mouse.move(box.x + 100, box.y + 100);
      await tl.mouse.move(box.x + 120, box.y + 110);
      const pill = tl.locator('[data-prism-video-button] .pill');
      await pill.waitFor({ state: 'visible', timeout: 3000 });
      const since = Date.now();
      await pill.click();
      const { msg: probe } = await mock.waitFor((m) => m.type === 'probeVideo', 3000, { since });
      assert.equal(probe.pageUrl, `${site.origin}/bob/status/222`);
      const item = tl.locator('[data-prism-video-button] .item', { hasText: '720p' });
      await item.waitFor({ state: 'visible', timeout: 3000 });
      await item.click();
      const { msg } = await mock.waitFor((m) => m.type === 'video' && m.formatId, 3000, { since });
      assert.equal(msg.pageUrl, `${site.origin}/bob/status/222`);
      assert.equal(msg.formatId, '22');
      // A grid tile that links to its post, and a LinkedIn feed post (data-urn, no own link),
      // served as www.linkedin.com: the post id is looked for on LinkedIn only.
      const probed = [];
      for (const [p, sel] of [[tl, '#t3'], [await context.newPage(), '#post']]) {
        if (sel === '#post') {
          await p.route('https://www.linkedin.com/**', async (route) => {
            const path = new URL(route.request().url()).pathname;
            await route.fulfill({ response: await route.fetch({ url: `${site.origin}${path === '/feed/' ? '/feed.html' : path}` }) });
          });
          await p.goto('https://www.linkedin.com/feed/');
        }
        await p.keyboard.press('Escape');
        await p.mouse.move(2, 2);
        await sleep(1000);
        await p.locator(sel).scrollIntoViewIfNeeded();
        const b = await p.locator(sel).boundingBox();
        await p.mouse.move(b.x + 100, b.y + 100);
        await p.mouse.move(b.x + 120, b.y + 110);
        const pl = p.locator('[data-prism-video-button] .pill');
        await pl.waitFor({ state: 'visible', timeout: 3000 });
        const t = Date.now();
        await pl.click();
        const { msg: pr } = await mock.waitFor((m) => m.type === 'probeVideo', 3000, { since: t });
        probed.push(pr.pageUrl.replace(site.origin, '').replace('https://www.linkedin.com', ''));
        if (sel === '#post') await p.close();
      }
      assert.deepEqual(probed, ['/reel/R1abc', '/feed/update/urn:li:activity:7000000000000000002']);
      // LinkedIn's newer UI, served as www.linkedin.com/search/...: the id comes from the text
      // block in the video's own card, never from a neighbouring card; in a repost the original
      // post (closest to the video); without any text the page itself.
      const li = await context.newPage();
      await li.route('https://www.linkedin.com/**', async (route) => {
        const path = new URL(route.request().url()).pathname;
        await route.fulfill({ response: await route.fetch({ url: `${site.origin}${path.startsWith('/search/') ? '/cards.html' : path}` }) });
      });
      await li.goto('https://www.linkedin.com/search/results/content/?keywords=demo');
      const fromCards = [];
      for (const sel of ['#nv2', '#nv1', '#nv3']) {
        await li.keyboard.press('Escape');
        await li.mouse.move(2, 2);
        await sleep(1000);
        await li.locator(sel).scrollIntoViewIfNeeded();
        const b = await li.locator(sel).boundingBox();
        const t = Date.now();
        await li.mouse.move(b.x + 100, b.y + 100);
        await li.mouse.move(b.x + 120, b.y + 110);
        const pl = li.locator('[data-prism-video-button] .pill');
        await pl.waitFor({ state: 'visible', timeout: 3000 });
        await pl.click();
        const { msg: pr } = await mock.waitFor((m) => m.type === 'probeVideo', 3000, { since: t });
        fromCards.push(pr.pageUrl.replace('https://www.linkedin.com', ''));
      }
      await li.close();
      assert.deepEqual(fromCards, ['/feed/update/urn:li:share:7500000000000000033', '/feed/update/urn:li:ugcPost:7500000000000000011', '/search/results/content/?keywords=demo']);
      // On a timeline, "Best quality" uses the hovered post after its protection scan completes.
      const slow = await context.newPage();
      await slow.goto(`${site.origin}/home`);
      await slow.locator('#t4').scrollIntoViewIfNeeded();
      const sb = await slow.locator('#t4').boundingBox();
      await slow.mouse.move(sb.x + 100, sb.y + 100);
      await slow.mouse.move(sb.x + 120, sb.y + 110);
      const sp = slow.locator('[data-prism-video-button] .pill');
      await sp.waitFor({ state: 'visible', timeout: 3000 });
      const t0 = Date.now();
      await sp.click();
      const bestItem = slow.locator('[data-prism-video-button] .item[data-id="__best"]');
      await bestItem.waitFor({ state: 'visible', timeout: 5000 });
      const shownAfter = Date.now() - t0;
      const loading = await slow.locator('[data-prism-video-button] .loading').count();
      await bestItem.click();
      const { msg: bestMsg } = await mock.waitFor((m) => m.type === 'video' && m.formatId === 'best', 3000, { since: t0 });
      assert.equal(bestMsg.pageUrl, `${site.origin}/carol/status/333`);
      assert.equal(loading, 0, 'protection scan must complete before Best quality is offered');
      await slow.close();
      return `probed and sent ${msg.pageUrl.replace(site.origin, '')}; tile → ${probed[0]}; LinkedIn post → ${probed[1]}; LinkedIn cards → ${fromCards.join(', ')}; Best quality shown after ${shownAfter} ms (protection scan complete) → sent formatId "best"`;
    } finally {
      await tl.close();
      await sw.evaluate(() => globalThis.__prism.hello(true, true));
    }
  });

  await step('(2d) context menu "Download with xr11" on a blob: video opens the page menu (or the app)', async () => {
    const bp = await context.newPage();
    try {
      await bp.goto(`${site.origin}/blob.html`);
      const src = await until(() => bp.evaluate(() => document.getElementById('b').currentSrc), 5000, 'blob src');
      assert.match(src, /^blob:/);
      const box = await bp.locator('#b').boundingBox();
      await bp.mouse.move(box.x + 200, box.y + 150);
      await bp.mouse.click(box.x + 200, box.y + 150, { button: 'right' });
      await bp.keyboard.press('Escape'); // the browser's own context menu (headed runs)
      const click = (id) =>
        sw.evaluate(async ([origin, srcUrl, tabId]) => {
          const tab = (await chrome.tabs.query({ url: `${origin}/blob.html` }))[0];
          await globalThis.__prism.handleMenuClick({ menuItemId: 'prism-link', mediaType: 'video', srcUrl, frameId: 0, pageUrl: tab.url, editable: false }, tab);
          return tab.id;
        }, [site.origin, src, id]);
      await click();
      const items = bp.locator('[data-prism-video-button] .item');
      await items.first().waitFor({ state: 'visible', timeout: 3000 });
      const labels = await items.locator('.d').allTextContents();
      assert.ok(labels.includes('clip.mp4'), `menu: ${labels.join(' | ')}`);
      await bp.keyboard.press('Escape');
      // Without the in-page button the app gets the page to read.
      await sw.evaluate(async () => {
        const k = 'prism.state';
        const st = (await chrome.storage.local.get(k))[k];
        await chrome.storage.local.set({ [k]: { ...st, settingsSource: 'local', settings: { ...st.settings, showVideoButton: false } } });
      });
      await sleep(300);
      await bp.mouse.click(box.x + 200, box.y + 150, { button: 'right' });
      await bp.keyboard.press('Escape');
      const since = Date.now();
      await click();
      const { msg } = await mock.waitFor((m) => m.type === 'video', 3000, { since });
      assert.equal(msg.pageUrl, `${site.origin}/blob.html`);
      assert.deepEqual(msg.streams, []);
      return `in-page menu: ${labels.join(' | ')}; without the button → app video window for ${msg.pageUrl.replace(site.origin, '')}`;
    } finally {
      await bp.close();
      await sw.evaluate(() => globalThis.__prism.hello(true, true));
    }
  });

  await step('(3) batch collection ("all links" / "selection") via direct trigger', async () => {
    let since = Date.now();
    const count = await sw.evaluate((id) => globalThis.__prism.collectAndSend(id, 'links'), tabId);
    let { msg } = await mock.waitFor((m) => m.type === 'batch', 3000, { since });
    assert.equal(msg.kind, 'links');
    assert.equal(msg.pageUrl, `${site.origin}/`);
    assert.equal(msg.items.length, count);
    const zip = msg.items.find((i) => i.url === `${site.origin}/files/test.zip`);
    assert.ok(zip, 'zip link in batch');
    assert.equal(zip.referrer, `${site.origin}/`);
    assert.equal(zip.filename, 'test.zip');
    assert.match(zip.cookies, /session=abc123/);
    assert.ok(msg.items.some((i) => i.url === 'https://example.org/ext.rar'));
    const links = msg.items.length;
    // images
    since = Date.now();
    await sw.evaluate((id) => globalThis.__prism.collectAndSend(id, 'images'), tabId);
    ({ msg } = await mock.waitFor((m) => m.type === 'batch' && m.kind === 'images', 3000, { since }));
    assert.deepEqual(msg.items.map((i) => i.url).sort(), [`${site.origin}/img/a.png`, `${site.origin}/img/b.png`]);
    // selection links
    await page.evaluate(() => {
      const r = document.createRange();
      r.selectNodeContents(document.getElementById('sel'));
      getSelection().removeAllRanges();
      getSelection().addRange(r);
    });
    since = Date.now();
    await sw.evaluate((id) => globalThis.__prism.collectAndSend(id, 'selection', 0), tabId);
    ({ msg } = await mock.waitFor((m) => m.type === 'batch' && m.kind === 'selection', 3000, { since }));
    const urls = msg.items.map((i) => i.url).sort();
    assert.deepEqual(urls, [`${site.origin}/files/plain-text.iso`, `${site.origin}/files/selected.7z`]);
    return `${links} links, 2 images, 2 selection links`;
  });

  await step('(4) popup shows the connected state and the page media', async () => {
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extId}/popup.html?tabId=${tabId}`);
    await popup.locator('#conn[data-state="connected"]').waitFor({ timeout: 4000 });
    const chipText = await popup.locator('#conn').textContent();
    assert.match(chipText, /Connected/);
    await popup.locator('.media .name', { hasText: 'clip.mp4' }).waitFor({ timeout: 2000 });
    // popup "All videos" button → batch
    const since = Date.now();
    await popup.click('[data-act="collect"][data-mode="videos"]');
    const { msg } = await mock.waitFor((m) => m.type === 'batch' && m.kind === 'videos', 3000, { since });
    assert.ok(msg.items.some((i) => i.url.endsWith('/media/clip.mp4')));
    await popup.setViewportSize({ width: 368, height: 600 });
    await popup.screenshot({ path: join(shots, 'popup-connected.png'), fullPage: true });
    await popup.emulateMedia({ colorScheme: 'dark' });
    await popup.screenshot({ path: join(shots, 'popup-connected-dark.png'), fullPage: true });
    await popup.emulateMedia({ colorScheme: 'light' });
    await popup.close();
    return chipText.trim();
  });

  await step('(5) app down → capture fails open (browser keeps the download) and popup shows the fix hint', async () => {
    await mock.close();
    // (1c) already captured test.zip: forget that result so the wait below sees this click's.
    await sw.evaluate(() => {
      globalThis.__prism.lastCapture.url = undefined;
      globalThis.__prism.lastCapture.result = undefined;
    });
    const zipUrl = `${site.origin}/files/test.zip`;
    // Chromium retains completed/interrupted download history for a URL. Clear
    // the successful capture records so this assertion checks only fail-open.
    await sw.evaluate(async (url) => {
      for (const item of await chrome.downloads.search({ url })) {
        await chrome.downloads.cancel(item.id).catch(() => {});
        await chrome.downloads.erase({ id: item.id });
      }
    }, zipUrl);
    const since = Date.now();
    await page.click('#zip');
    // The host tries to launch the (missing) app, gives up, and the extension releases the download.
    const lc = await until(
      () => sw.evaluate((u) => {
        const c = globalThis.__prism.lastCapture;
        return c.url === u && c.result && c.result !== 'pending' ? { ...c } : null;
      }, zipUrl),
      8000,
      'fail-open decision',
    );
    assert.match(lc.result, /fail-open: app_unreachable/);
    await sleep(800);
    const items = await sw.evaluate(async (u) => (await chrome.downloads.search({ url: u })).map((x) => x.state), zipUrl);
    assert.ok(items.length === 1 && items[0] !== 'interrupted', `browser should keep downloading: ${items}`);
    const badge = await sw.evaluate(() => chrome.action.getBadgeText({}));
    assert.equal(badge, '!');
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extId}/popup.html?tabId=${tabId}`);
    await popup.locator('#conn[data-state="app_down"]').waitFor({ timeout: 4000 });
    await popup.locator('#fix').waitFor();
    await popup.setViewportSize({ width: 368, height: 600 });
    await popup.screenshot({ path: join(shots, 'popup-disconnected.png'), fullPage: true });
    await popup.close();
    return `${lc.result} after ${Math.round(lc.deliveredMs)} ms; browser download ${items.join(',')}; badge "${badge}"`;
  });

} finally {
  await context?.close().catch(() => {});
  await mock?.close().catch(() => {});
  await site?.close().catch(() => {});
  if (process.platform === 'win32') {
    try {
      execFileSync(hostExe, ['unregister', '--browsers', browsers, '--manifest-dir', nmDir], { stdio: 'ignore', env: hostEnv });
    } catch {
      /* ignore */
    }
  }
  for (const [b, v] of Object.entries(backups)) regRestore(REG_KEYS[b], v);
  // Remove the NativeMessagingHosts key we created if it is empty again.
  for (const [b, existed] of Object.entries(parentExisted)) {
    const parent = parentOf(REG_KEYS[b]);
    if (!existed && regExists(parent)) {
      const out = execFileSync('reg', ['query', parent], { encoding: 'utf8' });
      if (!out.toLowerCase().includes(`${parent.toLowerCase().replace('hkcu', 'hkey_current_user')}\\`)) regRestore(parent, null);
    }
  }
  const log = join(dataDir, 'logs', 'native-host.log');
  if (existsSync(log)) {
    const lines = readFileSync(log, 'utf8').trim().split('\n');
    console.log(`  host log (${lines.length} lines, last 5):\n    ${lines.slice(-5).join('\n    ')}`);
  }
  const chromeLog = join(profile, 'chrome_debug.log');
  if (debugChrome && existsSync(chromeLog)) {
    const lines = readFileSync(chromeLog, 'utf8').split('\n').filter((line) => /native_messag|launch_context/i.test(line));
    if (lines.length) console.log(`  Chrome native-messaging log:\n    ${lines.slice(-20).join('\n    ')}`);
  }
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} e2e checks passed (${headed ? 'headed' : 'headless'} Chromium).`);
process.exit(failed.length ? 1 : 0);
