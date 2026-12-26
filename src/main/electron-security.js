// Electron / IPC / updater trust boundary.
// Pure require()-able helpers shared by main.js and tools/electron-security-smoke.js
// — main.js cannot be imported under plain node (Electron requires).
//
// Contract:
//   1. Renderer has no Node. contextIsolation on, sandbox on, nodeIntegration off.
//   2. Preload exposes a fixed API. Main will not register any other ipcMain.handle.
//   3. Invoke payloads are schema-checked; extra args are dropped, never forwarded.
//   4. openExternal and the portable updater fetch only https hosts on an allowlist.
//      The renderer cannot supply those URLs.
//   5. Navigation away from the local index.html is denied.
//   6. User-selected filesystem paths are checked before interpolation into PowerShell.
//
// This is not a signing certificate. Signing state lives in
// docs/security/code-signing.md and scripts/check-signature-state.mjs.

'use strict';

const path = require('path');

const IPC_INVOKE_CHANNELS = Object.freeze([
  'run-fix',
  'create-shortcut',
  'launch-zoom-helper',
  'shortcut-exists',
  'is-elevated',
  'startup-status',
  'relaunch-elevated',
  'preflight',
  'preflight-scan',
  'start-secondary-logon',
  'support-report',
  'copy-support-report',
  'release-support-report',
  'withdraw-support-attachment',
  'zoom-open-download',
  'zoom-choose-installer',
  'zoom-run-installer',
  'install-update-now',
  'defer-update',
  'update-retry',
  'update-download',
  'update-dismiss',
  'update-continue',
  'update-diagnostics',
  'update-status-get',
  'update-app-ready',
  'update-preference-get',
  'update-preference-set',
  'update-check-now',
  'user-activity',
  'inactivity-keep-open',
  'inactivity-close-now',
  'inactivity-status-get',
  'open-download-page',
  'open-explore-destination',
  'products-page-available',
  'open-products-page',
  'window-minimize',
  'window-maximize',
  'quit-app',
  'cancel-feedback-retry',
  'feedback-receipt',
  'acknowledge-feedback',
  'submit-feedback',
  'feedback-capabilities',
  'get-version',
  'get-system-info',
]);

const IPC_INVOKE_CHANNEL_SET = new Set(IPC_INVOKE_CHANNELS);

// Main -> renderer only. Not registered with ipcMain.handle.
const IPC_SEND_CHANNELS = Object.freeze([
  'fix-log',
  'update-status',
  'zoom-installer-done',
  'inactivity-status',
]);

// What the renderer may report as user activity (src/main/inactivity.js).
// Anything else is rejected before the handler sees it, so an internal
// event can never masquerade as the user.
const ACTIVITY_KINDS = Object.freeze(['pointermove', 'pointerdown', 'keydown', 'touch', 'pen', 'wheel', 'scroll', 'focus', 'command', 'dialog']);

const FEEDBACK_TYPES = Object.freeze(['Bug Report', 'User Rating', 'Contact']);
const SCREENSHOT_MIME = Object.freeze(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const SCREENSHOT_MAX_BYTES = 5 * 1024 * 1024;
const FEEDBACK_TEXT_MAX = 100 * 1024;
const SUPPORT_LOG_MAX = 256 * 1024;
const SUPPORT_STAGE_MAX = 200;
const SUPPORT_RECEIPT_MAX_KEYS = 32;
const SUPPORT_RECEIPT_VALUE_MAX = 500;

const GITHUB_OWNER_REPO_PREFIX = '/1132-Fixer/windows/';
const UPDATER_CDN_HOSTS = new Set([
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
]);
const WEBSITE_HOSTS = new Set([
  'botify-network.com', 'www.botify-network.com',
  'gif.directory', 'www.gif.directory',
  // Prime Hosting (Explore redesign, issue #185). Exact host only — no
  // wildcard, so *.primehosting.dev is NOT reachable.
  'primehosting.dev', 'www.primehosting.dev',
]);
const ZOOM_HOSTS = new Set(['zoom.us', 'www.zoom.us']);

// Explore modal destinations (operator directive 2026-08-23). The renderer
// only ever sends one of these KEYS; the URL mapping lives here, in trusted
// main-process code, so the renderer can never supply an arbitrary URL —
// not even a different path on an approved host. Every URL must also pass
// isAllowedExternalUrl — the map is not a bypass.
const EXPLORE_DESTINATIONS = Object.freeze({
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
});

// key -> approved https URL, or null for anything not in the fixed map.
function exploreDestinationUrl(key) {
  if (typeof key !== 'string') return null;
  if (!Object.prototype.hasOwnProperty.call(EXPLORE_DESTINATIONS, key)) return null;
  return EXPLORE_DESTINATIONS[key];
}

const IPC_SCHEMAS = Object.freeze({
  'user-activity': { args: ['activity-kind'] },
  'cancel-feedback-retry': { args: ['feedback-type', 'feedback-request-id'] },
  'feedback-receipt': { args: ['feedback-type'] },
  'acknowledge-feedback': { args: ['feedback-type', 'feedback-request-id'] },
  'submit-feedback': { args: ['feedback-type', 'feedback-text', 'screenshot?', 'feedback-rating?', 'diagnostics?'] },
  'copy-support-report': { args: ['report-id'] },
  'release-support-report': { args: ['report-id'] },
  'support-report': { args: ['support-context?'] },
  'open-explore-destination': { args: ['explore-destination'] },
  'update-preference-set': { args: ['boolean'] },
});

function rendererWebPreferences(preloadPath) {
  if (typeof preloadPath !== 'string' || !preloadPath) {
    throw new Error('rendererWebPreferences requires an absolute preload path');
  }
  return {
    preload: preloadPath,
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    navigateOnDragAndDrop: false,
    webviewTag: false,
  };
}

function isolationFlagsOk(prefs) {
  if (!prefs || typeof prefs !== 'object') return false;
  return prefs.nodeIntegration === false
    && prefs.contextIsolation === true
    && prefs.sandbox === true
    && prefs.webSecurity === true
    && prefs.allowRunningInsecureContent === false
    && prefs.nodeIntegrationInWorker === false
    && prefs.nodeIntegrationInSubFrames === false
    && prefs.webviewTag === false
    && typeof prefs.preload === 'string'
    && prefs.preload.length > 0;
}

function parseHttpsUrl(urlString) {
  if (typeof urlString !== 'string' || !urlString) return null;
  let u;
  try { u = new URL(urlString); } catch (_) { return null; }
  if (u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  const host = u.hostname.replace(/\.$/, '').toLowerCase();
  if (!host || host.includes(':')) return null;
  return { url: u, host, pathname: u.pathname };
}

function isGithubWindowsPath(pathname) {
  return typeof pathname === 'string' && pathname.startsWith(GITHUB_OWNER_REPO_PREFIX);
}

function isAllowedUpdaterUrl(urlString) {
  const parsed = parseHttpsUrl(urlString);
  if (!parsed) return false;
  if (parsed.host === 'github.com' || parsed.host === 'www.github.com') {
    return isGithubWindowsPath(parsed.pathname);
  }
  return UPDATER_CDN_HOSTS.has(parsed.host);
}

function isAllowedExternalUrl(urlString) {
  const parsed = parseHttpsUrl(urlString);
  if (!parsed) return false;
  if (parsed.host === 'github.com' || parsed.host === 'www.github.com') {
    return isGithubWindowsPath(parsed.pathname);
  }
  if (WEBSITE_HOSTS.has(parsed.host)) return true;
  if (ZOOM_HOSTS.has(parsed.host)) return true;
  return false;
}

// "Explore Our Products" (completed-repair screen). The destination comes
// from src/main/config.js, never from the renderer; the section is shown
// only when this says the URL is usable through openExternalSafe.
function productsPageAvailability(urlString) {
  if (typeof urlString !== 'string' || !urlString.trim()) return { available: false, reason: 'not configured' };
  if (!isAllowedExternalUrl(urlString)) return { available: false, reason: 'url not allowed' };
  return { available: true };
}

async function openExternalSafe(openExternal, urlString) {
  if (!isAllowedExternalUrl(urlString)) {
    return { success: false, reason: 'url not allowed' };
  }
  if (typeof openExternal !== 'function') {
    return { success: false, reason: 'openExternal missing' };
  }
  await openExternal(urlString);
  return { success: true };
}

function isAllowedRendererNavigation(urlString, appRoot) {
  if (typeof urlString !== 'string' || !urlString) return false;
  if (typeof appRoot !== 'string' || !appRoot) return false;
  let u;
  try { u = new URL(urlString); } catch (_) { return false; }
  if (u.protocol !== 'file:') return false;
  let filePath = decodeURIComponent(u.pathname);
  if (/^\/[A-Za-z]:/.test(filePath)) filePath = filePath.slice(1);
  filePath = filePath.replace(/\//g, path.sep);
  const resolved = path.resolve(filePath);
  const root = path.resolve(appRoot);
  const rel = path.relative(root, resolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return false;
  return path.basename(resolved).toLowerCase() === 'index.html';
}

function hardenWebContents(webContents, opts = {}) {
  const appRoot = opts.appRoot || '';
  if (!webContents) return;
  if (typeof webContents.setWindowOpenHandler === 'function') {
    webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  }
  const denyNav = (event, url) => {
    if (!isAllowedRendererNavigation(url, appRoot)) {
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
    }
  };
  if (typeof webContents.on === 'function') {
    webContents.on('will-navigate', denyNav);
    webContents.on('will-attach-webview', (event) => {
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
    });
  }
  const ses = webContents.session;
  if (ses && typeof ses.setPermissionRequestHandler === 'function') {
    ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  }
}

function isSafeUserSelectedPath(filePath, opts = {}) {
  if (typeof filePath !== 'string' || !filePath) return { ok: false, reason: 'empty' };
  if (filePath.includes('\0')) return { ok: false, reason: 'nul' };
  if ([...filePath].some((ch) => ch.charCodeAt(0) < 0x20)) {
    return { ok: false, reason: 'control characters' };
  }

  // path.win32, NOT the ambient path module.
  //
  // This validates a WINDOWS path — it is handed the result of a Windows
  // file dialog — but it used to parse it with whatever platform the
  // process happened to be running on. Under POSIX a backslash is an
  // ordinary filename character, so path.basename('C:\\Users\\Public\\x.msi')
  // returns the WHOLE string, which then contains ':' and '\\' and is
  // refused as an illegal basename. Every legitimate installer path was
  // rejected off-Windows, and the security smoke test that proves this
  // guard works could not pass anywhere except Windows — so on Linux CI
  // the guard was effectively unverified.
  //
  // Pinning the parser makes the check deterministic and identical on
  // every host. On Windows the behaviour is unchanged.
  const win = path.win32;

  // A file dialog always returns an absolute path. Requiring one keeps
  // resolve() from silently joining a relative input onto the running
  // process's cwd — which off-Windows is a POSIX directory, and would
  // produce a mixed-separator path nobody can reason about.
  if (!win.isAbsolute(filePath)) return { ok: false, reason: 'not absolute' };

  const resolved = win.resolve(filePath);
  const base = win.basename(resolved);
  if (!base || base.includes(':') || base.includes('/') || base.includes('\\')) {
    return { ok: false, reason: 'illegal basename' };
  }
  if (opts.ext) {
    const want = opts.ext.startsWith('.') ? opts.ext.toLowerCase() : `.${String(opts.ext).toLowerCase()}`;
    if (win.extname(resolved).toLowerCase() !== want) {
      return { ok: false, reason: 'extension' };
    }
  }
  return { ok: true, path: resolved };
}

function psSingleQuote(value) {
  if (typeof value !== 'string') return { ok: false, reason: 'not a string' };
  if (value.includes('\0') || [...value].some((ch) => ch.charCodeAt(0) < 0x20)) {
    return { ok: false, reason: 'control characters' };
  }
  return { ok: true, literal: `'${value.replace(/'/g, "''")}'` };
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function screenshotBytesLength(bytes) {
  if (!bytes) return -1;
  if (typeof bytes.length === 'number') return bytes.length;
  if (bytes.type === 'Buffer' && Array.isArray(bytes.data)) return bytes.data.length;
  return -1;
}

function coerceArg(kind, value) {
  switch (kind) {
    case 'activity-kind':
      if (typeof value !== 'string' || !ACTIVITY_KINDS.includes(value)) {
        return { ok: false, reason: 'activity kind not allowed' };
      }
      return { ok: true, value };
    case 'boolean':
      // Strictly true or false: no truthy strings, numbers or objects.
      if (value !== true && value !== false) return { ok: false, reason: 'not a boolean' };
      return { ok: true, value };
    case 'explore-destination':
      // Keys only — a URL-shaped value is rejected here before the handler
      // ever sees it.
      if (exploreDestinationUrl(value) === null) {
        return { ok: false, reason: 'destination not allowed' };
      }
      return { ok: true, value };
    case 'feedback-request-id':
      return typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)
        ? { ok: true, value } : { ok: false, reason: 'invalid feedback request ID' };
    case 'feedback-type':
      if (typeof value !== 'string' || !FEEDBACK_TYPES.includes(value)) {
        return { ok: false, reason: 'type not allowed' };
      }
      return { ok: true, value };
    case 'feedback-text':
      if (typeof value !== 'string') return { ok: false, reason: 'text not a string' };
      if (Buffer.byteLength(value, 'utf8') > FEEDBACK_TEXT_MAX) return { ok: false, reason: 'text too long' };
      return { ok: true, value };
    case 'diagnostics?':
      if (value == null) return { ok: true, value: undefined };
      if (!isPlainObject(value) || value.consent !== true ||
          typeof value.markdown !== 'string' || !value.markdown.trim() ||
          Buffer.byteLength(value.markdown, 'utf8') > require('./support-client').DIAGNOSTICS_MAX_BYTES) {
        return { ok: false, reason: 'invalid report or missing consent' };
      }
      return { ok: true, value: { markdown: value.markdown, consent: true } };
    case 'feedback-rating?':
      if (value === undefined || value === null) return { ok: true, value: undefined };
      if (!Number.isInteger(value) || value < 1 || value > 5) return { ok: false, reason: 'rating not allowed' };
      return { ok: true, value };
    case 'screenshot?': {
      if (value === undefined || value === null) return { ok: true, value: undefined };
      if (!isPlainObject(value)) return { ok: false, reason: 'screenshot not an object' };
      const mediaType = typeof value.mediaType === 'string' ? value.mediaType.toLowerCase() : '';
      if (!SCREENSHOT_MIME.includes(mediaType)) return { ok: false, reason: 'mediaType not allowed' };
      const len = screenshotBytesLength(value.bytes);
      if (len < 1) return { ok: false, reason: 'bytes missing' };
      if (len > SCREENSHOT_MAX_BYTES) return { ok: false, reason: 'bytes too large' };
      return { ok: true, value: { bytes: value.bytes, mediaType } };
    }
    case 'report-id':
      return typeof value === 'string' && /^[0-9a-f]{32}$/.test(value)
        ? { ok: true, value } : { ok: false, reason: 'invalid report id' };
    case 'support-context?': {
      if (value === undefined || value === null) {
        return { ok: true, value: { receipt: null, logTail: '', stage: '' } };
      }
      if (!isPlainObject(value)) return { ok: false, reason: 'context not an object' };
      let logTail = value.logTail;
      if (logTail === undefined || logTail === null) logTail = '';
      if (typeof logTail !== 'string') return { ok: false, reason: 'logTail not a string' };
      if (logTail.length > SUPPORT_LOG_MAX) return { ok: false, reason: 'logTail too long' };
      let stage = value.stage;
      if (stage === undefined || stage === null) stage = '';
      if (typeof stage !== 'string') return { ok: false, reason: 'stage not a string' };
      if (stage.length > SUPPORT_STAGE_MAX) return { ok: false, reason: 'stage too long' };
      let receipt = value.receipt;
      if (receipt === undefined) receipt = null;
      if (receipt !== null) {
        if (!isPlainObject(receipt)) return { ok: false, reason: 'receipt not an object' };
        const keys = Object.keys(receipt);
        if (keys.length > SUPPORT_RECEIPT_MAX_KEYS) return { ok: false, reason: 'receipt too large' };
        const clean = {};
        for (const key of keys) {
          if (typeof key !== 'string' || key.length > 64) {
            return { ok: false, reason: 'receipt key not allowed' };
          }
          const v = receipt[key];
          if (v === null || v === undefined) { clean[key] = null; continue; }
          if (typeof v === 'number' || typeof v === 'boolean') { clean[key] = v; continue; }
          if (typeof v === 'string' && v.length <= SUPPORT_RECEIPT_VALUE_MAX) {
            clean[key] = v;
            continue;
          }
          return { ok: false, reason: 'receipt value not allowed' };
        }
        receipt = clean;
      }
      return { ok: true, value: { receipt, logTail, stage, attachment: value.attachment === true } };
    }
    default:
      return { ok: false, reason: 'unknown schema kind' };
  }
}

function validateInvoke(channel, args) {
  if (typeof channel !== 'string' || !IPC_INVOKE_CHANNEL_SET.has(channel)) {
    return { ok: false, reason: 'channel not on allowlist' };
  }
  const schema = IPC_SCHEMAS[channel];
  const incoming = Array.isArray(args) ? args : [];
  if (!schema) return { ok: true, args: [] };
  const out = [];
  for (let i = 0; i < schema.args.length; i++) {
    const kind = schema.args[i];
    const optional = kind.endsWith('?');
    const value = incoming[i];
    if ((value === undefined || value === null) && optional) {
      const coerced = coerceArg(kind, value);
      if (!coerced.ok) return { ok: false, reason: `arg ${i}: ${coerced.reason}` };
      out.push(coerced.value);
      continue;
    }
    const coerced = coerceArg(kind, value);
    if (!coerced.ok) return { ok: false, reason: `arg ${i}: ${coerced.reason}` };
    out.push(coerced.value);
  }
  if (['feedback-receipt', 'acknowledge-feedback', 'cancel-feedback-retry'].includes(channel) && incoming.length !== schema.args.length) {
    return { ok: false, reason: 'unexpected feedback receipt argument' };
  }
  if (channel === 'submit-feedback') {
    if (incoming.length > schema.args.length || (out[0] !== 'Bug Report' && (out[2] || out[4]))) {
      return { ok: false, reason: 'unexpected feedback attachment or argument' };
    }
    if (out[0] === 'User Rating' && out[3] === undefined) return { ok: false, reason: 'rating required' };
    if (out[0] !== 'User Rating' && out[3] !== undefined) return { ok: false, reason: 'rating type not allowed' };
  }
  return { ok: true, args: out };
}

// A renderer receives an opaque handle for the latest sanitized report.
// No clipboard content or write-any-text primitive crosses the bridge.
const latestReports = new WeakMap();
const attachments = new WeakMap();
async function issueReport(sender, build, attachment = false) {
  const reports = attachment ? attachments : latestReports;
  const record = {};
  reports.set(sender, record);
  const result = await build();
  if (reports.get(sender) !== record || result?.success !== true ||
      typeof result.markdown !== 'string' || !result.markdown || result.markdown.includes('\0')) {
    return { success: false };
  }
  record.text = result.markdown;
  if (attachment) return result;
  record.id = require('node:crypto').randomBytes(16).toString('hex');
  return { ...result, copyId: record.id };
}

function releaseReport(sender, id) {
  const record = latestReports.get(sender);
  return !!record?.id && record.id === id && latestReports.delete(sender);
}

function copyReport(sender, id, clipboard) {
  const record = latestReports.get(sender);
  if (!record?.id || record.id !== id) return false;
  try {
    clipboard.writeText(record.text);
    // Windows text clipboard may canonicalize LF to CRLF.
    return clipboard.readText().replace(/\r\n/g, '\n') === record.text.replace(/\r\n/g, '\n');
  } catch {
    return false;
  }
}

function installIpcAllowlist(ipcMain) {
  if (!ipcMain || typeof ipcMain.handle !== 'function') {
    throw new Error('installIpcAllowlist requires Electron ipcMain');
  }
  if (ipcMain.__1132IpcAllowlistInstalled) return ipcMain;
  const origHandle = ipcMain.handle.bind(ipcMain);
  const cancelBroker = require('./fix-cancel').createFixCancelBroker();
  ipcMain.handle = (channel, listener) => {
    if (!IPC_INVOKE_CHANNEL_SET.has(channel)) {
      throw new Error(`IPC channel not on allowlist: ${channel}`);
    }
    if (typeof listener !== 'function') {
      throw new Error(`IPC handler for ${channel} is not a function`);
    }
    return origHandle(channel, async (event, ...args) => {
      const checked = validateInvoke(channel, args);
      if (!checked.ok) {
        throw new Error(`IPC invoke rejected: ${channel}: ${checked.reason}`);
      }
      // No new IPC surface is added. While run-fix is active, the existing
      // quit-app channel becomes a cooperative cancellation request for that
      // same renderer. At every other time it retains its normal quit meaning.
      if (channel === 'quit-app' && cancelBroker.isRunningFor(event)) {
        return cancelBroker.requestCancel(event);
      }
      if (channel === 'support-report') {
        return issueReport(event.sender, () => listener(event, ...checked.args), checked.args[0].attachment);
      }
      if (channel === 'submit-feedback' && checked.args[4]) {
        const chosen = attachments.get(event.sender);
        if (chosen?.text !== checked.args[4].markdown || chosen.sending) {
          throw new Error('IPC invoke rejected: report unavailable');
        }
        chosen.sending = true;
        try {
          const result = await listener(event, ...checked.args);
          if (result?.success === true && attachments.get(event.sender) === chosen) attachments.delete(event.sender);
          return result;
        } finally {
          chosen.sending = false;
        }
      }
      if (channel === 'run-fix') {
        return cancelBroker.run(event, (wrappedEvent) => listener(wrappedEvent, ...checked.args));
      }
      return listener(event, ...checked.args);
    });
  };
  ipcMain.__1132IpcAllowlistInstalled = true;
  return ipcMain;
}

module.exports = {
  issueReport, copyReport, releaseReport,
  withdrawAttachment: sender => attachments.delete(sender),
  IPC_INVOKE_CHANNELS,
  IPC_SEND_CHANNELS,
  ACTIVITY_KINDS,
  FEEDBACK_TYPES,
  SCREENSHOT_MIME,
  SCREENSHOT_MAX_BYTES,
  GITHUB_OWNER_REPO_PREFIX,
  rendererWebPreferences,
  isolationFlagsOk,
  parseHttpsUrl,
  isAllowedUpdaterUrl,
  isAllowedExternalUrl,
  EXPLORE_DESTINATIONS,
  exploreDestinationUrl,
  productsPageAvailability,
  openExternalSafe,
  isAllowedRendererNavigation,
  hardenWebContents,
  isSafeUserSelectedPath,
  psSingleQuote,
  validateInvoke,
  installIpcAllowlist,
};
