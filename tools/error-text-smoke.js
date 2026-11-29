'use strict';

/**
 * No raw error text on a user-visible surface (Control order FIXER-ERRMSG,
 * 2026-11-29). A user-facing error says what happened in plain words and
 * gives a recovery action; the raw detail goes to the log only.
 *
 * The four surfaces that showed err.message before this change:
 *   1. main.js fatal dialog (uncaughtException -> dialog.showErrorBox)
 *   2. renderer.js fix-failure notice pane (unexpectedFixFailure)
 *   3. Zoom installer card from main.js chooseInstaller / launch refusals
 *      (zoomInstallerRefusal('unreadable', err.message))
 *   4. Zoom installer card from the renderer catch (zoomInstallerRefusal(null, err.message))
 *   5. Zoom installer card from the MSI architecture probe (PowerShell exception text)
 * Part 1 tests the message builders with run-time canaries. Part 2 checks the
 * wiring in main.js and renderer.js from source.
 */

const fs = require('fs');
const path = require('path');
const m = require('../messages.js');

let failures = 0;
let checks = 0;
function check(cond, name) {
  checks++;
  if (cond) console.log(`  ok  ${name}`);
  else { console.error(`FAIL  ${name}`); failures++; }
}

// Canary values built at run time; none may appear in user-facing text.
const user = ['canary', 'user', Date.now().toString(36)].join('.');
const privatePath = ['C:', 'Users', user, 'AppData', 'Local', 'Temp', 'secret-canary.msi'].join('\\');
const err = new Error(`EPERM: operation not permitted, open '${privatePath}'`);
err.code = 'EPERM';
err.stack = `Error: ${privatePath}\n    at ${privatePath}:1:1`;
function noCanary(text) { return !text.includes(user) && !text.includes(privatePath) && !text.includes('EPERM') && !text.includes('secret-canary'); }

console.log('error-text-smoke: message builders');
{
  const a = m.unexpectedFixFailure(err);
  check(noCanary(a), 'fix-failure notice: no error text, path or user name');
  check(a === m.unexpectedFixFailure() && a === m.unexpectedFixFailure(null), 'fix-failure notice: fixed text whatever the argument');
  check(/stopped before it could finish/.test(a) && /Check again/.test(a) && /(Copy error details|Feedback & Report)/.test(a),
    'fix-failure notice: says what happened and gives recovery actions');

  const f = m.FATAL_ERROR_RECOVERY;
  check(typeof f === 'string' && f.length > 40, 'fatal dialog recovery text exists');
  check(/Start 1132 Fixer again/.test(f) && /Feedback & Report/.test(f) && /github\.com\/1132-Fixer\/windows\/issues/.test(f),
    'fatal dialog: recovery actions (restart, report)');
  check(/app log/.test(f) && !/Detail for support/.test(f), 'fatal dialog: says the detail is in the log, shows none');

  const z = m.zoomInstallerRefusal('unreadable');
  check(/could not be read/.test(z) && /nothing was run/i.test(z) && /Download the installer again/.test(z),
    'installer card (unreadable, no detail): says what happened, that nothing ran, and how to recover');
  check(!/\(\s*\)/.test(z) && !/undefined|null/.test(z), 'installer card (unreadable, no detail): no empty or placeholder detail');
  const zd = m.zoomInstallerRefusal(null);
  check(/could not be validated/.test(zd) && /safe to try again/.test(zd) && !/\(\s*\)/.test(zd) && !/undefined|null/.test(zd),
    'installer card (renderer catch, no detail): plain text with recovery');
}

console.log('error-text-smoke: wiring (main.js, renderer.js)');
{
  const root = path.join(__dirname, '..');
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  const renderer = fs.readFileSync(path.join(root, 'renderer.js'), 'utf8');

  const fStart = main.indexOf("process.on('uncaughtException'");
  const fEnd = main.indexOf("app.on('render-process-gone'", fStart);
  const fatal = fStart >= 0 && fEnd > fStart ? main.slice(fStart, fEnd) : '';
  check(fatal.length > 0, 'the fatal handler block is found in main.js');
  const dStart = fatal.indexOf("'1132 Fixer hit a problem it could not recover from'");
  const dialogArgs = dStart >= 0 ? fatal.slice(dStart, fatal.indexOf(');', dStart)) : '';
  check(dialogArgs.length > 0 && /messages\.FATAL_ERROR_RECOVERY/.test(dialogArgs), 'fatal dialog uses the fixed recovery text');
  check(!/err\b[^\n]*\.(message|stack)|\$\{\s*err|String\(\s*err/.test(dialogArgs), 'fatal dialog passes no error text');
  check(/appLog\.error\('fatal\.uncaught-exception', \{ error: err \}\)/.test(fatal), 'fatal error detail goes to the sanitized app log (app.log)');
  check(/const appLog = createUpdaterLog\(\{ file: path\.join\(app\.getPath\('userData'\), 'logs', 'app\.log'\)/.test(main) &&
    /logs\\\\app\.log/.test(m.FATAL_ERROR_RECOVERY.replace(/\\/g, '\\\\')), 'the log the dialog names is the file appLog writes');

  // Behaviour: run the real handler with a canary error (same VM pattern as repair-flow-safety-smoke).
  const vm = require('vm');
  let handler = null;
  const shown = [];
  const logged = [];
  const frame = {
    helperSettingsCustodyUnverified: false, fatalDialogShown: false, messages: m,
    console: { error() {}, warn() {} },
    dialog: { showErrorBox: (title, body) => { shown.push(`${title}\n${body}`); } },
    appLog: { error: (name, data) => { logged.push({ name, data }); } },
    killActiveChildren: () => true,
    process: { on: (_name, fn) => { handler = fn; } },
    app: { exit() {} }
  };
  vm.runInNewContext(main.slice(fStart, main.indexOf('\n});', fStart) + 4), frame);
  check(typeof handler === 'function', 'the fatal handler runs in isolation');
  if (handler) handler(err);
  check(shown.length === 1 && shown[0].includes(m.FATAL_ERROR_RECOVERY), 'fatal dialog shows the fixed recovery text');
  check(shown.length === 1 && noCanary(shown[0]) && !/Detail for support/.test(shown[0]), 'fatal dialog shows no error text, path, user name or stack');
  check(logged.length === 1 && logged[0].name === 'fatal.uncaught-exception' && logged[0].data.error === err,
    'fatal error object is handed to the app log (which sanitizes it)');

  check(!/zoomInstallerRefusal\([^)]*\b(err|perr)\b/.test(main), 'main.js passes no error object, message or PowerShell exception text to an installer refusal');
  check(/zoomInstallerRefusal\('architecture', "The installer's architecture could not be read\."\)/.test(main) &&
    /appLog\.warn\('zoom-installer\.architecture-unreadable', \{ error: perr \|\| 'no detail' \}\)/.test(main),
  'architecture probe failure: fixed text on the card, PowerShell exception text in app.log');
  check((main.match(/zoomInstallerRefusal\('unreadable'\)/g) || []).length === 3, 'the three unreadable refusals in main.js carry no detail');
  for (const stage of ['read', 'hash', 're-hash']) {
    check(main.includes(`appLog.warn('zoom-installer.unreadable', { stage: '${stage}', error: err });`),
      `unreadable refusal (${stage}) writes its raw error to app.log`);
  }

  check(!/zoomInstallerRefusal\([^)]*\berr\b/.test(renderer), 'renderer.js passes no error to an installer refusal');
  check(/zrSetState\(zoomInstallerRefusal\(null\)\)/.test(renderer), 'renderer installer catch shows fixed text');
  check(!/unexpectedFixFailure\(\s*err/.test(renderer), 'renderer passes no error to the fix-failure text');
  check(/showNoticePane\('err', WIZARD\.FAIL_TITLE, unexpectedFixFailure\(\)\)/.test(renderer), 'fix-failure notice shows fixed text');
  check(/addFileItem\(`  Detail: \$\{\(err && err\.message\) \|\| 'none reported'\}`/.test(renderer), 'fix-failure raw detail goes to the log buffer');
  check(/addFileItem\(`Zoom installer check failed: /.test(renderer), 'installer raw detail goes to the log buffer');

  // addFileItem is the log buffer only (no DOM): the contract the two lines above rely on.
  const aStart = renderer.indexOf('function addFileItem(');
  const aBody = aStart >= 0 ? renderer.slice(aStart, renderer.indexOf('\n}\n', aStart)) : '';
  check(aBody.length > 0 && /logBuffer\.push\(text\)/.test(aBody) && !/document\.|innerHTML|textContent|appendChild/.test(aBody),
    'addFileItem writes the log buffer only and touches no DOM');

  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  check(pkg.scripts['test:core'].includes('node tools/error-text-smoke.js'), 'this test is part of npm run test:core');
}

if (failures) { console.error(`\nerror-text-smoke: ${failures} of ${checks} FAILED`); process.exit(1); }
console.log(`\nerror-text-smoke: ${checks} checks passed`);
