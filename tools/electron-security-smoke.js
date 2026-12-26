// Smoke test for src/main/electron-security.js — isolation flags, IPC
// allowlist rejects, updater/external URL allowlist, path quoting.
// Imports the REAL module main.js ships with. Exit 0 PASS / 1 FAIL.

'use strict';

const fs = require('fs');
const path = require('path');
const es = require('../src/main/electron-security');

const ROOT = path.join(__dirname, '..');
let failures = 0;
let ipcFake = null;
function check(cond, name) {
  if (cond) { console.log(`  ok  ${name}`); }
  else { console.error(`FAIL  ${name}`); failures++; }
}

const mainSrc = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const preloadSrc = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

console.log('electron-security-smoke: isolation flags');
{
  const prefs = es.rendererWebPreferences(path.join(ROOT, 'preload.js'));
  check(es.isolationFlagsOk(prefs), 'rendererWebPreferences satisfy isolation contract');
  check(prefs.contextIsolation === true, 'contextIsolation true');
  check(prefs.nodeIntegration === false, 'nodeIntegration false');
  check(prefs.sandbox === true, 'sandbox true');
  check(prefs.webSecurity === true, 'webSecurity true');
  check(prefs.allowRunningInsecureContent === false, 'insecure content denied');
  check(prefs.webviewTag === false, 'webview tag disabled');
  check(prefs.nodeIntegrationInWorker === false, 'no node in workers');
  check(prefs.nodeIntegrationInSubFrames === false, 'no node in subframes');
  check(!es.isolationFlagsOk({ contextIsolation: true, nodeIntegration: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false, nodeIntegrationInWorker: false, nodeIntegrationInSubFrames: false, webviewTag: false, preload: 'x' }), 'nodeIntegration true is not isolation');
  check(!es.isolationFlagsOk({ contextIsolation: false, nodeIntegration: false, sandbox: true, webSecurity: true, allowRunningInsecureContent: false, nodeIntegrationInWorker: false, nodeIntegrationInSubFrames: false, webviewTag: false, preload: 'x' }), 'contextIsolation false is not isolation');
  check(mainSrc.includes('electronSecurity.rendererWebPreferences'), 'main.js uses rendererWebPreferences()');
  check(mainSrc.includes('electronSecurity.hardenWebContents'), 'main.js hardens webContents');
  check(mainSrc.includes('electronSecurity.installIpcAllowlist(ipcMain)'), 'main.js installs the IPC allowlist');
}

console.log('electron-security-smoke: IPC allowlist rejects');
{
  const unknown = es.validateInvoke('eval-remote', []);
  check(unknown.ok === false && /not on allowlist/.test(unknown.reason), 'unknown channel invoke rejected');

  const extra = es.validateInvoke('run-fix', ['please-run-cmd.exe', '/c', 'whoami']);
  check(extra.ok === true && extra.args.length === 0, 'zero-arg channel drops extra payload');

  const badType = es.validateInvoke('submit-feedback', ['shell', 'hi']);
  check(badType.ok === false && /type not allowed/.test(badType.reason), 'submit-feedback rejects unknown type');

  const badText = es.validateInvoke('submit-feedback', ['Bug Report', { text: 'nope' }]);
  check(badText.ok === false && /text not a string/.test(badText.reason), 'submit-feedback rejects non-string text');

  const longText = es.validateInvoke('submit-feedback', ['Contact', 'x'.repeat(100 * 1024 + 1)]);
  check(longText.ok === false && /too long/.test(longText.reason), 'submit-feedback rejects oversized text');

  const unicodeText = es.validateInvoke('submit-feedback', ['Contact', 'é'.repeat(60 * 1024)]);
  check(unicodeText.ok === false && /too long/.test(unicodeText.reason), 'submit-feedback bounds UTF-8 bytes, not character count');

  check(!es.validateInvoke('submit-feedback', ['User Rating', 'rating', undefined]).ok, 'User Rating requires an explicit score');
  for (const score of [0, 6, 2.5, '5']) {
    check(!es.validateInvoke('submit-feedback', ['User Rating', 'rating', undefined, score]).ok, `User Rating rejects invalid score ${score}`);
  }
  check(es.validateInvoke('submit-feedback', ['User Rating', 'rating', undefined, 5]).ok, 'User Rating accepts selected overall score');
  check(!es.validateInvoke('submit-feedback', ['Contact', 'message', undefined, 5]).ok, 'Contact cannot masquerade as a rating');

  const okFeedback = es.validateInvoke('submit-feedback', ['Bug Report', 'camera is black', undefined]);
  check(okFeedback.ok === true && okFeedback.args[0] === 'Bug Report', 'submit-feedback accepts catalog type');

  check(es.validateInvoke('feedback-receipt', ['Contact']).ok, 'local lookup accepts a form type only');
  for (const args of [[], ['Unknown'], ['Contact', 'private draft']]) {
    check(!es.validateInvoke('feedback-receipt', args).ok, 'lookup refuses unknown forms and extra arguments');
  }
  const receiptId = require('node:crypto').randomUUID();
  check(es.validateInvoke('cancel-feedback-retry', ['Contact', receiptId]).ok, 'retry cancellation requires form and ID');
  check(es.validateInvoke('acknowledge-feedback', ['Contact', receiptId]).ok, 'receipt allows exact form and UUID');
  for (const args of [['Contact'], ['Contact', 'bad'], ['Other', receiptId], ['Contact', receiptId, 'extra']]) {
    check(!es.validateInvoke('cancel-feedback-retry', args).ok, 'retry cancellation refuses malformed arguments');
    check(!es.validateInvoke('acknowledge-feedback', args).ok, 'receipt rejects missing, invalid or extra arguments');
  }
  const badShot = es.validateInvoke('submit-feedback', ['Bug Report', 'camera is black', { bytes: [1, 2, 3], mediaType: 'application/x-msdownload' }]);
  check(badShot.ok === false && /mediaType/.test(badShot.reason), 'submit-feedback rejects non-image screenshot');

  const okShot = es.validateInvoke('submit-feedback', ['Bug Report', 'camera is black', { bytes: Buffer.alloc(16, 1), mediaType: 'image/png', name: 'ignore-me.exe' }]);
  check(okShot.ok === true && okShot.args[2] && !('name' in okShot.args[2]), 'screenshot extra keys stripped');

  const badCtx = es.validateInvoke('support-report', ['not-an-object']);
  check(badCtx.ok === false, 'support-report rejects non-object context');

  const protoPollute = es.validateInvoke('support-report', [{ receipt: { camera: 'ok', __proto__: { admin: true } } }]);
  check(protoPollute.ok === true, 'support-report accepts a receipt object');

  const registered = [];
  const fake = {
    handle(channel, listener) { registered.push({ channel, listener }); },
  };
  es.installIpcAllowlist(fake);
  let regRejected = false;
  try {
    fake.handle('arbitrary-cmd', async () => {});
  } catch (err) {
    regRejected = /not on allowlist/.test(err.message);
  }
  check(regRejected, 'ipcMain.handle rejects a channel not on the allowlist');
  ipcFake = { fake, registered };
}

console.log('electron-security-smoke: preload and main stay on the allowlist');
{
  const invokeRe = /ipcRenderer\.invoke\('([^']+)'/g;
  const preloadInvokes = [];
  let m;
  while ((m = invokeRe.exec(preloadSrc))) preloadInvokes.push(m[1]);
  const handleRe = /ipcMain\.handle\('([^']+)'/g;
  const mainHandles = [];
  while ((m = handleRe.exec(mainSrc))) mainHandles.push(m[1]);
  const allow = new Set(es.IPC_INVOKE_CHANNELS);

  check(preloadInvokes.length > 0, 'preload declares invoke channels');
  check(mainHandles.length === allow.size, `main registers ${allow.size} allowlisted handlers`);
  check(preloadInvokes.every((ch) => allow.has(ch)), 'every preload invoke is allowlisted');
  check(mainHandles.every((ch) => allow.has(ch)), 'every ipcMain.handle is allowlisted');
  check([...allow].every((ch) => mainHandles.includes(ch)), 'every allowlisted channel is registered in main');
  check([...new Set(preloadInvokes)].every((ch) => mainHandles.includes(ch)), 'preload invokes match main handlers');

  const sendRe = /ipcRenderer\.on\('([^']+)'/g;
  const preloadSends = [];
  while ((m = sendRe.exec(preloadSrc))) preloadSends.push(m[1]);
  check(preloadSends.every((ch) => es.IPC_SEND_CHANNELS.includes(ch)), 'preload listeners are documented send channels');
}

console.log('electron-security-smoke: Explore destinations (directive 2026-08-23)');
{
  // Keep the reviewed public catalog separate from the runtime map.
  const WANT = {
    fixer: 'https://botify-network.com/apps/1132-fixer',
    botify: 'https://botify-network.com/',
    primeHosting: 'https://primehosting.dev/',
    gifDirectory: 'https://gif.directory/',
    guard: 'https://botify-network.com/apps/botify-guard',
    pnpDirectory: 'https://botify-network.com/apps/pnp-directory',
    pnpLive: 'https://botify-network.com/apps/pnp-directory-live',
    emojiGenerator: 'https://botify-network.com/apps/emoji-generator-bot',
    waveportSync: 'https://botify-network.com/waveport#sync',
    waveportPlayer: 'https://botify-network.com/waveport#player',
  };
  check(Object.keys(es.EXPLORE_DESTINATIONS).sort().join(',') === Object.keys(WANT).sort().join(','),
    'exactly the ten approved destination keys');
  check(!es.exploreDestinationUrl('makeItGif'), 'retired Explore key does not resolve');
  for (const [key, url] of Object.entries(WANT)) {
    check(es.exploreDestinationUrl(key) === url, `${key} resolves only to ${url}`);
  }
  // Every mapped URL must itself pass the external allowlist — the map can
  // never become a bypass.
  check(Object.values(es.EXPLORE_DESTINATIONS).every(u => es.isAllowedExternalUrl(u)),
    'every destination URL passes the external allowlist');
  // Unknown keys, URL-shaped values, and arbitrary approved-host PATHS are
  // rejected at the map…
  for (const bad of ['kickbot', 'modbot', 'waitingRoomAttendant', 'waveportRoute', 'github', '', null, undefined, 42, 'https://evil.example/',
                     'https://botify-network.com/apps/not-approved', '/apps/botifykickbot',
                     '__proto__', 'toString']) {
    check(es.exploreDestinationUrl(bad) === null, `destination ${JSON.stringify(bad)} rejected`);
  }
  check(new Set(Object.values(es.EXPLORE_DESTINATIONS)).size === Object.keys(WANT).length,
    'every card has a distinct URL including the WavePort section');
  for (const retired of ['kickbot', 'modbot', 'waitingRoomAttendant']) {
    check(!es.validateInvoke('open-explore-destination', [retired]).ok, `schema rejects retired key ${retired}`);
  }
  // …and at the IPC schema layer, so the handler never sees them.
  for (const key of Object.keys(WANT)) {
    check(es.validateInvoke('open-explore-destination', [key]).ok === true, `schema accepts ${key}`);
  }
  check(es.validateInvoke('open-explore-destination', ['https://evil.example/']).ok === false,
    'schema rejects a renderer-supplied URL');
  check(es.validateInvoke('open-explore-destination', ['https://botify-network.com/apps/other']).ok === false,
    'schema rejects a renderer-supplied Botify path');
  check(es.validateInvoke('open-explore-destination', ['unknown-key']).ok === false, 'schema rejects unknown keys');
  check(es.validateInvoke('open-explore-destination', []).ok === false, 'schema rejects a missing key');
  // The old arbitrary-free but redundant channel is gone — no dead IPC.
  check(!es.IPC_INVOKE_CHANNELS.includes('open-website'), 'open-website channel removed');
  check(!preloadSrc.includes('open-website') && !mainSrc.includes("ipcMain.handle('open-website'"),
    'no dead open-website path in preload or main');
  check(mainSrc.includes('exploreDestinationUrl'), 'main resolves keys through the trusted map');

  // Footer + modal UI contract. The launcher panel is data-driven: the
  // EXPLORE_VIEW catalog (messages.js) is the single source of display
  // data, so the drift guard runs view-catalog ↔ security-map, and the
  // runtime look is covered by ui-state-capture's explore state.
  const indexSrc = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const rendererSrc = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8');
  const messages = require('../messages.js');
  check(indexSrc.includes('id="btnExplore"') && />Explore</.test(indexSrc), 'About offers Explore');
  check(!indexSrc.includes('Visit Website'), 'Visit Website footer label gone');
  check(/id="exploreOverlay"[^>]*role="dialog"[^>]*aria-modal="true"[^>]*aria-labelledby="exploreTitle"/.test(indexSrc.replace(/\s+/g, ' ')),
    'explore modal is a labelled aria-modal dialog');
  const viewIds = messages.EXPLORE_VIEW.map(d => d.id).sort();
  check(viewIds.join(',') === Object.keys(es.EXPLORE_DESTINATIONS).sort().join(','),
    'EXPLORE_VIEW catalog carries exactly the approved destination ids');
  check(new Set(viewIds).size === viewIds.length, 'every destination appears exactly once');

  // Order IS focus order IS render order. Asserted as a list rather than
  // as membership, because a reordering is invisible to a set check and
  // is exactly what a careless edit produces.
  check(messages.EXPLORE_VIEW.map(d => d.id).join(',') ===
        'fixer,botify,primeHosting,gifDirectory,guard,pnpDirectory,pnpLive,emojiGenerator,waveportSync,waveportPlayer',
    'destination order matches the approved hierarchy');

  const byId = Object.fromEntries(messages.EXPLORE_VIEW.map(d => [d.id, d]));
  const WANT_COPY = {
    fixer: ['1132 Fixer', 'Project website', 'featured'],
    botify: ['Botify Network', 'Browse all products', 'organizations'],
    primeHosting: ['PRIME Hosting Dev', 'Developer projects', 'organizations'],
    gifDirectory: ['GIF Directory', 'Find and save GIFs', 'organizations'],
    guard: ['Botify Guard', 'Moderate groups', 'community'],
    pnpDirectory: ['PnP Directory', 'Find groups', 'community'],
    pnpLive: ['PnP Directory Live', 'See live activity', 'community'],
    emojiGenerator: ['Emoji Generator Bot', 'Create custom emoji', 'media'],
    waveportSync: ['WavePort Sync', 'Sync your SoundCloud library', 'media'],
    waveportPlayer: ['WavePort Player', 'Play local music', 'media'],
  };
  for (const [id, [name, description, category]] of Object.entries(WANT_COPY)) {
    check(byId[id] && byId[id].name === name, `${id} is named "${name}"`);
    check(byId[id] && byId[id].description === description, `${id} reads "${description}"`);
    check(byId[id] && byId[id].category === category, `${id} is categorised ${category}`);
  }
  // GIF Directory is an organisation and discovery utility, not leftovers.
  check(!messages.EXPLORE_VIEW.some(d => ['other', 'more'].includes(String(d.category).toLowerCase())),
    'no "other" or "more" catch-all category');
  check(!messages.EXPLORE_VIEW.some(d => /App page/i.test(d.description || '')),
    'no placeholder "App page" descriptions remain');
  check(messages.EXPLORE_CATEGORIES.map(c => c.id).join(',') ===
        'featured,organizations,community,media',
    'exactly the four approved categories, in order');

  check(messages.EXPLORE_VIEW.filter(d => d.featured).map(d => d.id).join(',') === 'fixer',
    '1132 Fixer is the single featured destination');

  // Logo assets: repo paths only — production code must never reference
  // the user's Downloads directory — and every named asset must exist.
  check(messages.EXPLORE_VIEW.every(d => d.icon && d.icon.startsWith('assets/')),
    'icon paths live under assets/');
  // The hero uses the MANAGED brand export, not a derived copy. A
  // downscaled duplicate would ship fine and then silently drift the day
  // the design system updates the logo — which is the exact failure the
  // brand-assets guard exists to catch. Pinned here so a future edit
  // cannot quietly reintroduce one.
  const heroIcon = messages.EXPLORE_VIEW.find(d => d.featured).icon;
  check(heroIcon === 'assets/logo-transparent.png',
    'the 1132 Fixer hero uses the managed brand export');
  const brandTsv = fs.readFileSync(path.join(ROOT, '.brand-assets.tsv'), 'utf8');
  check(brandTsv.split('\n').some(l => l.trim().endsWith('\t' + heroIcon)),
    'the hero logo is a design-system managed asset in .brand-assets.tsv');
  check(messages.EXPLORE_VIEW.every(d => fs.existsSync(path.join(ROOT, d.icon))),
    'every referenced icon asset exists');
  // Every destination carries real artwork: a generic fallback is for a
  // corrupt install, never for a product we simply never supplied a logo for.
  check(messages.EXPLORE_VIEW.every(d => d.icon !== null),
    'no destination falls back to the generic globe in normal operation');
  // A valid PNG belonging to a different product is still a broken card.
  const marks = {
    botify: '134b1bc9ca7cbd9cfb33d17b21be547671dc5821334f63db091f2044d5f34adc',
    primeHosting: '7751f5f83b06dce0838d63976c446d01a89ad43feed1427dd55cd52224b5571e',
    gifDirectory: '125f850734d2f581e25ad654c134d0c458290eddcc8e91bbd10e295014ad37eb',
    guard: '9a1d3ba145f9cb7f964045545a0226510b9cc60b22d607cbd3aeefa889b11a81',
    pnpDirectory: '22c3ccea26e32f8bb40e6113fc7935180b1388e70aede436e0c3d2c2615490f6',
    pnpLive: 'a8a7aeeabc394a378a2ae3af45806c7c8c0dac3fc0268e4e48be8be9f0cfda6d',
    emojiGenerator: 'ec481536d7abb9e4f568d6015051ec7b2b428587113925ade427d1c3a0ce7540',
    waveportSync: 'be87afd3072b1f71087e06ee02df0378424a8d8c9d2a3b223b978073727c62ce',
    waveportPlayer: '882ace21510bb62355944c571c268864ef37dce70da76d3fd3c255ea15795d28',
  };
  check(Object.keys(marks).length === viewIds.length - 1, 'every network mark is pinned');
  for (const [id, expected] of Object.entries(marks)) {
    const bytes = fs.readFileSync(path.join(ROOT, byId[id].icon));
    check(require('node:crypto').createHash('sha256').update(bytes).digest('hex') === expected,
      `${id} uses the reviewed artwork`);
  }
  // The three logos supplied on issue #185, at their canonical paths.
  for (const asset of ['gif-directory.png', 'prime-hosting.png']) {
    check(fs.existsSync(path.join(ROOT, 'assets/explore', asset)), `supplied asset ${asset} is in the repo`);
    check(messages.EXPLORE_VIEW.some(d => d.icon === 'assets/explore/' + asset),
      `supplied asset ${asset} is actually used by a destination`);
  }
  const allUiSrc = indexSrc + rendererSrc + mainSrc + preloadSrc;
  check(!/Downloads[\\/]/.test(allUiSrc), 'no runtime dependency on the Downloads directory');
  check(indexSrc.includes('id="exploreClose"'), 'modal has a close affordance');
  check(rendererSrc.includes('openExploreDestination(el.dataset.explore)') &&
        rendererSrc.includes("body.querySelectorAll('[data-explore]')"),
    'renderer sends only the fixed data-explore keys');
  // Stronger than "the selector looks right" (carried over from #180): the
  // click wiring resolves whatever is in data-explore, so the property that
  // actually matters is that data-explore is ONLY ever interpolated from a
  // fixed catalog id — in the secondary cards AND in the hero button — and
  // never from anything else. A checked selector with an unchecked
  // interpolation is a guard that reads well and proves nothing. The main
  // process re-validates the key against EXPLORE_DESTINATIONS regardless.
  const exploreInterpolations = [...rendererSrc.matchAll(/data-explore="\$\{([^}]*)\}"/g)].map(m => m[1].trim());
  check(exploreInterpolations.length >= 2,
    'both the card and the hero wire a data-explore key');
  check(exploreInterpolations.every(expr => expr === 'escapeHtml(d.id)'),
    'data-explore is only ever set from a fixed catalog id: ' + JSON.stringify(exploreInterpolations));
  // The independence line belongs to 1132 Fixer, not to the panel. As a
  // global footer it read as a statement about every product listed.
  check(!indexSrc.includes('id="exploreDisclosure"'),
    'the global Explore disclaimer footer is gone');
  check(rendererSrc.includes('explore-hero-note') && rendererSrc.includes('DISCLOSURE.INDEPENDENCE'),
    'the independence line is rendered inside the 1132 Fixer hero');
  check(!/openExploreDestination\((?!el\.dataset\.explore|key\b)/.test(rendererSrc),
    'renderer never passes a computed/arbitrary destination');
  check(/exploreOverlay\.addEventListener\('keydown'/.test(rendererSrc) && /Escape/.test(rendererSrc),
    'Escape closes the modal');
  check(/releaseExploreTrap = installFocusTrap\(exploreOverlay\)/.test(rendererSrc),
    'focus is trapped and restored to the About button on close');

  // Project disclosure (addendum): rendered into shell + Explore from the
  // single DISCLOSURE catalog; no unsupported Zoom-endorsement wording in
  // any UI source.
  // The shell keeps its persistent disclosure line. The Explore panel's
  // copy moved INTO the 1132 Fixer hero (issue #185): as a panel footer it
  // read as a statement about every product listed, including ones this
  // project does not own and cannot speak for.
  check(indexSrc.includes('id="projectDisclosure"'), 'shell disclosure instance exists');
  check(rendererSrc.includes('renderDisclosure(document.getElementById(\'projectDisclosure\'))'),
    'the shell disclosure is filled from the DISCLOSURE catalog');
  check(messages.DISCLOSURE.INDEPENDENCE === 'Independent project. Not affiliated with Zoom.',
    'shell ships the exact independence wording');
  for (const banned of ['Verified by Zoom', 'Zoom Certified', 'Zoom Partner', 'Official Zoom']) {
    check(!allUiSrc.includes(banned), `UI never says "${banned}"`);
  }
}

console.log('electron-security-smoke: updater URL is not arbitrary');
{
  const goodFeed = 'https://github.com/1132-Fixer/windows/releases/latest/download/latest.yml';
  const goodCdn = 'https://release-assets.githubusercontent.com/1234/latest.yml';
  check(es.isAllowedUpdaterUrl(goodFeed), 'canonical latest.yml allowed');
  check(es.isAllowedUpdaterUrl(goodCdn), 'GitHub release CDN allowed');
  check(!es.isAllowedUpdaterUrl('https://evil.example/latest.yml'), 'arbitrary https host rejected');
  check(!es.isAllowedUpdaterUrl('http://github.com/1132-Fixer/windows/releases/latest/download/latest.yml'), 'http updater URL rejected');
  check(!es.isAllowedUpdaterUrl('https://github.com.evil.example/latest.yml'), 'suffix host rejected');
  check(!es.isAllowedUpdaterUrl('https://github.com/evil/repo/releases/latest/download/latest.yml'), 'other GitHub repo rejected');
  check(!es.isAllowedUpdaterUrl('javascript:alert(1)'), 'javascript: rejected');
  check(!es.isAllowedUpdaterUrl('file:///C:/evil.yml'), 'file: rejected');
  check(!es.isAllowedUpdaterUrl('https://user:pass@github.com/1132-Fixer/windows/releases/latest/download/latest.yml'), 'embedded credentials rejected');
  check(!es.isAllowedUpdaterUrl('https://objects.githubusercontent.com.evil.example/x'), 'CDN suffix host rejected');
  check(mainSrc.includes('isAllowedUpdaterUrl'), 'httpsGetText consults the updater allowlist');
  check(mainSrc.includes("const LATEST_YML_URL = 'https://github.com/1132-Fixer/windows/releases/latest/download/latest.yml'"), 'portable feed URL is the named GitHub latest.yml');
  check(pkg.build && pkg.build.win && pkg.build.win.verifyUpdateCodeSignature === false, 'verifyUpdateCodeSignature remains false while unsigned');
  check(!/autoUpdater\.setFeedURL/.test(mainSrc), 'renderer cannot steer setFeedURL — it is never called');
}

console.log('electron-security-smoke: openExternal and navigation');
{
  check(es.isAllowedExternalUrl('https://github.com/1132-Fixer/windows/releases/latest'), 'releases page allowed');
  check(es.isAllowedExternalUrl('https://botify-network.com/apps/1132-fixer'), 'product site allowed');
  check(es.isAllowedExternalUrl('https://www.botify-network.com/apps/1132-fixer'), 'product site www allowed');
  check(!es.isAllowedExternalUrl('https://1132-fixer.xyz/'), 'former product site rejected');
  check(es.isAllowedExternalUrl('https://botify-network.com/'), 'Botify Network site allowed');
  check(es.isAllowedExternalUrl('https://www.botify-network.com/'), 'Botify Network www allowed');
  check(!es.isAllowedExternalUrl('http://botify-network.com/apps/1132-fixer'), 'http product site rejected');
  check(!es.isAllowedExternalUrl('http://botify-network.com/'), 'http Botify site rejected');
  check(!es.isAllowedExternalUrl('https://evil.botify-network.com/'), 'unapproved Botify subdomain rejected');
  check(!es.isAllowedExternalUrl('https://botify-network.com.evil.example/'), 'Botify suffix host rejected');
  check(es.isAllowedExternalUrl('https://zoom.us/download/admin'), 'Zoom admin download allowed');
  check(!es.isAllowedExternalUrl('https://example.com/'), 'arbitrary site rejected');
  check(!es.isAllowedExternalUrl('https://zoom.us.evil.example/download'), 'Zoom suffix host rejected');

  const appRoot = path.join(ROOT, 'app-root');
  const indexPath = path.join(appRoot, 'index.html');
  const indexUrl = 'file:///' + indexPath.replace(/\\/g, '/');
  check(es.isAllowedRendererNavigation(indexUrl, appRoot), 'file: index.html under app root allowed');
  check(!es.isAllowedRendererNavigation('https://evil.example/', appRoot), 'https navigation rejected');
  check(!es.isAllowedRendererNavigation('file:///C:/Windows/System32/cmd.exe', appRoot), 'file: exe navigation rejected');
  const escapeUrl = 'file:///' + path.join(appRoot, '..', 'index.html').replace(/\\/g, '/');
  check(!es.isAllowedRendererNavigation(escapeUrl, appRoot), 'path escape via .. rejected');

  const events = [];
  const fakeWc = {
    setWindowOpenHandler(fn) { events.push(['open', fn({ url: 'https://evil.example' })]); },
    on(name, fn) {
      events.push(['on', name]);
      if (name === 'will-navigate') {
        const ev = { prevented: false, preventDefault() { this.prevented = true; } };
        fn(ev, 'https://evil.example/');
        events.push(['nav-prevented', ev.prevented]);
      }
    },
    session: {
      setPermissionRequestHandler(fn) {
        fn(null, 'openExternal', (allow) => events.push(['perm', allow]));
      },
    },
  };
  es.hardenWebContents(fakeWc, { appRoot });
  check(events.some((e) => e[0] === 'open' && e[1] && e[1].action === 'deny'), 'window.open denied');
  check(events.some((e) => e[0] === 'nav-prevented' && e[1] === true), 'will-navigate preventDefault on https');
  check(events.some((e) => e[0] === 'perm' && e[1] === false), 'permission requests denied');
}

console.log('electron-security-smoke: path validation and PS quoting');
{
  const msi = es.isSafeUserSelectedPath('C:\\Users\\Public\\ZoomInstallerFull.msi', { ext: '.msi' });
  check(msi.ok === true, 'dialog MSI path accepted');
  check(es.isSafeUserSelectedPath('C:\\Users\\Public\\ZoomInstallerFull.msi', { ext: '.exe' }).ok === false, 'exe rejected when msi required');
  check(es.isSafeUserSelectedPath('C:\\Users\\Public\\ZoomInstallerFull.msi:evil', { ext: '.msi' }).ok === false, 'NTFS ADS basename rejected');
  check(es.isSafeUserSelectedPath('C:\\Users\\Public\\Zoom\nInstaller.msi', { ext: '.msi' }).ok === false, 'newline in path rejected');
  // CROSS-PLATFORM PARSING. This guard validates a WINDOWS path and used
  // to parse it with the ambient path module, so under POSIX a backslash
  // was an ordinary filename character: basename() returned the whole
  // string, it contained ':' and '\\', and every legitimate installer path
  // was refused as an illegal basename. The guard therefore could not be
  // verified anywhere except Windows. These pin the win32 semantics.
  check(msi.ok === true && msi.path === 'C:\\Users\\Public\\ZoomInstallerFull.msi',
    'a Windows path keeps its win32 form on every host');
  check(es.isSafeUserSelectedPath('C:\\Users\\Public\\..\\Zoom.msi', { ext: '.msi' }).path
        === 'C:\\Users\\Zoom.msi', 'win32 traversal is normalised, not concatenated onto cwd');
  check(es.isSafeUserSelectedPath('ZoomInstallerFull.msi', { ext: '.msi' }).ok === false,
    'a relative path is refused rather than joined onto the process cwd');
  check(es.isSafeUserSelectedPath('C:/Users/Public/Zoom.msi', { ext: '.msi' }).ok === true,
    'forward slashes are accepted as win32 separators');
  const quoted = es.psSingleQuote("C:\\Users\\O'Brien\\Zoom.msi");
  check(quoted.ok && quoted.literal === "'C:\\Users\\O''Brien\\Zoom.msi'", 'PS single-quote doubles apostrophes');
  check(es.psSingleQuote('C:\\Users\\x\ny').ok === false, 'PS quote rejects control characters');
  check(mainSrc.includes('isSafeUserSelectedPath'), 'zoom installer path goes through isSafeUserSelectedPath');
}

(async () => {
  if (ipcFake) {
    const { fake, registered } = ipcFake;
    fake.handle('get-version', async () => '5.6.0');
    const wrapped = registered.find((r) => r.channel === 'get-version').listener;
    try {
      const v = await wrapped({}, 'C:\\Windows\\System32\\cmd.exe');
      check(v === '5.6.0', 'allowed zero-arg invoke still runs');
    } catch (err) {
      check(false, `allowed invoke threw: ${err && err.message}`);
    }
    let delivered = false;
    fake.handle('submit-feedback', async (_event, ...args) => ({ ...args[4], success: delivered }));
    const fb = registered.find((r) => r.channel === 'submit-feedback').listener;
    const source = { sender: {} };
    const chosen = { markdown: 'chosen fixture', consent: true };
    const args = ['Bug Report', 'fixture', undefined, undefined, chosen];
    await es.issueReport(source.sender, async () => ({ success: true, markdown: chosen.markdown }), true);
    await es.issueReport(source.sender, async () => ({ success: true, markdown: 'other preview' }));
    check((await fb(source, ...args)).markdown === chosen.markdown, 'chosen diagnostics survive wrapped submission');
    delivered = true;
    check((await fb(source, ...args)).success, 'failed submission preserves the attachment for retry');
    check(await fb(source, ...args).then(() => false, () => true), 'delivered diagnostics cannot be replayed');
    await es.issueReport(source.sender, async () => ({ success: true, markdown: chosen.markdown }), true);
    for (const [event, values] of [[{ sender: {} }, args], [source, [...args, 'extra']],
      [source, ['Contact', ...args.slice(1)]], [source, [...args.slice(0, 4), { ...chosen, consent: false }]],
      [source, [...args.slice(0, 4), { ...chosen, markdown: 'changed' }]]]) {
      const refused = await fb(event, ...values).then(() => false, () => true);
      check(refused, 'reject foreign, excess, non-bug, unapproved or changed diagnostics');
    }
    es.withdrawAttachment(source.sender);
    check(await fb(source, ...args).then(() => false, () => true), 'withdrawn attachment cannot be submitted');
    try {
      await fb({}, 'powershell', 'Get-Process');
      check(false, 'invalid submit-feedback should reject');
    } catch (err) {
      check(/IPC invoke rejected/.test(err.message), 'invalid submit-feedback invoke throws');
    }
  }

  const blocked = await es.openExternalSafe(async () => { throw new Error('should not open'); }, 'https://evil.example/');
  check(blocked.success === false && blocked.reason === 'url not allowed', 'openExternalSafe blocks arbitrary URL');
  let opened = '';
  const allowed = await es.openExternalSafe(async (u) => { opened = u; }, 'https://botify-network.com/apps/1132-fixer');
  check(allowed.success === true && opened === 'https://botify-network.com/apps/1132-fixer', 'openExternalSafe allows catalog URL');

  // A sandboxed preload can require only Electron's shim modules. A local
  // require throws "module not found" at load time, which aborts the whole
  // preload and leaves the page without window.electronAPI (packaged
  // 6.2.0–6.3.1 started on "Unable to complete" for exactly this reason).
  const localRequires = (preloadSrc.match(/require\((['"])(\.{1,2}\/|[A-Za-z]:\\)[^'"]*\1\)/g) || []);
  check(localRequires.length === 0, `sandboxed preload requires no repository module (${localRequires.join(', ') || 'none'})`);
  check(/require\(['"]electron['"]\)/.test(preloadSrc), 'preload requires only electron');

  const sender = {};
  let stored = '';
  const clipboard = {
    writeText(value) { stored = value.replace(/\r?\n/g, '\r\n'); },
    readText() { return stored; }
  };
  const build = async () => ({ success: true, markdown: 'whole\nreport' });
  const report = await es.issueReport(sender, build);
  check(!es.validateInvoke('copy-support-report', ['selected text']).ok, 'no free text clipboard IPC');
  check(es.validateInvoke('copy-support-report', [report.copyId]).ok, 'issued handle passes validation');
  check(!es.copyReport({}, report.copyId, clipboard) && !stored, 'other window cannot copy this report');
  check(es.copyReport(sender, report.copyId, clipboard) && stored === 'whole\r\nreport', 'entire report with Windows newlines');
  check(!es.copyReport(sender, report.copyId, { writeText() { throw Error('busy'); } }), 'busy clipboard fails');
  check(!es.copyReport(sender, report.copyId, { ...clipboard, readText: () => 'whole' }), 'truncated copy fails');
  check(es.copyReport(sender, report.copyId, clipboard), 'retry after failure keeps original report');
  let finish;
  const stale = es.issueReport(sender, () => new Promise(resolve => { finish = resolve; }));
  check(!es.copyReport(sender, report.copyId, clipboard), 'regenerating invalidates previous report');
  const fresh = await es.issueReport(sender, build);
  finish({ success: true, markdown: 'out of date' });
  check(!(await stale).success && es.copyReport(sender, fresh.copyId, clipboard), 'late report cannot replace current handle');
  check(!es.releaseReport(sender, report.copyId) && !es.releaseReport({}, fresh.copyId),
    'closing an older or different window cannot discard the current report');
  check(es.releaseReport(sender, fresh.copyId) && !es.copyReport(sender, fresh.copyId, clipboard),
    'closed report cannot write again');

  if (failures) {
    console.error(`\nelectron-security-smoke: ${failures} FAIL`);
    process.exit(1);
  }
  console.log('\nelectron-security-smoke: PASS');
})().catch((err) => {
  console.error('electron-security-smoke: threw', err);
  process.exit(1);
});
