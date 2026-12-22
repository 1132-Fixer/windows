'use strict';

/**
 * Prove Fix now reaches the complete run-fix orchestrator, not launch-only.
 * Static wiring: renderer click -> electronAPI.runFix -> IPC run-fix.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const renderer = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8');
const preload = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const messages = require('../messages.js');

let failures = 0;
function check(cond, name) {
  if (cond) console.log(`  ok  ${name}`);
  else { console.error(`FAIL  ${name}`); failures++; }
}

console.log('fix-now-orchestrator-smoke: primary action');
check(html.includes('id="fixBtn"') && html.includes('Fix now'), 'Fix now button exists');
check(/aria-label="Open Zoom"/.test(html) && />Open Zoom</.test(html), 'Open Zoom label is generic, not user1');
check(!html.includes('Open Zoom as user1'), 'HTML does not ship Open Zoom as user1');
check(html.includes('id="fixConfirmOverlay"'), 'destructive confirmation overlay exists');

console.log('fix-now-orchestrator-smoke: renderer routes Fix now to runFix');
check(renderer.includes('fixBtn.addEventListener(\'click\', onFixButtonClick)'), 'Fix now click is wired');
check(renderer.includes('function onFixButtonClick'), 'onFixButtonClick exists');
check(renderer.includes('showFixConfirm()'), 'Fix now opens confirmation first');
check(/fixConfirmContinue\.addEventListener\('click'[\s\S]*runFix\(\)/.test(renderer), 'Continue starts runFix');
check(renderer.includes('await window.electronAPI.runFix()'), 'runFix invokes electronAPI.runFix');
{
  const start = renderer.indexOf('function onFixButtonClick');
  const next = renderer.indexOf('\nfunction ', start + 1);
  const body = renderer.slice(start, next === -1 ? start + 600 : next);
  check(start !== -1 && !body.includes('launchZoomHelper'), 'Fix now handler does not call launchZoomHelper');
}
const healthyPane = messages.readyPaneFor(false);
check(healthyPane.tone === 'ok' && healthyPane.title === messages.WIZARD.READY_TITLE &&
  healthyPane.sub === messages.WIZARD.READY_SUB &&
  /const pane = readyPaneFor\(legacyHelperAdmin === true\);\s*showResultPane\(pane\.tone, pane\.title, pane\.sub\);/.test(renderer),
  'healthy preflight displays the normal ready title and description');
check(renderer.includes('setActions({ fix: true, shortcutOption: true, details: true })'), 'healthy preflight exposes Fix now');
check(!renderer.includes("shortcutLabel: shortcutMissing ? 'Create desktop shortcut' : 'Recreate desktop shortcut'"),
  'healthy preflight no longer promotes Recreate desktop shortcut as a competing primary');

console.log('fix-now-orchestrator-smoke: IPC and main orchestrator');
check(preload.includes("ipcRenderer.invoke('run-fix')"), 'preload runFix invokes run-fix');
check(preload.includes("launchZoomHelper: () => ipcRenderer.invoke('launch-zoom-helper')"),
  'launch-zoom-helper stays a separate completion action');
check(main.includes("ipcMain.handle('run-fix'"), 'main registers run-fix');
check(main.includes('async function runFixFlow'), 'complete repair orchestrator is runFixFlow');
check(main.includes("ipcMain.handle('launch-zoom-helper'"), 'launch-zoom-helper remains separate');
check(main.includes("Creating account '${FIX_USER}' as a standard user"), 'repair recreates helper as a standard user');
check(main.includes('evaluateLaunchProfile'), 'TEMP-profile launch guard remains in the orchestrator');
check(main.includes('alreadyRunning'), 'Open Zoom skips a duplicate helper Zoom process');

console.log('fix-now-orchestrator-smoke: copy contract');
check(messages.WIZARD.READY_TITLE === 'Ready to fix Zoom', 'ready title');
check(messages.WIZARD.READY_SUB.includes('Start Zoom with a fresh setup.'), 'ready description starts the fresh setup');
check(messages.WIZARD.READY_SUB.includes('Review the helper account and profile changes'), 'ready description requires effect review');
check(!/Everything looks good/.test(messages.WIZARD.READY_TITLE), 'not a false all-good title');
check(messages.WIZARD.CONFIRM_BODY.includes('replace user1') && messages.WIZARD.CONFIRM_BODY.includes('including files saved there'), 'confirm names actual account and profile effects');
check(messages.WIZARD.CONFIRM_BODY.includes('under the Windows account running this app'), 'confirm names operator-side sign-in files');
check(messages.WIZARD.CONFIRM_BODY.includes('completed changes remain'), 'confirm names cancellation bounds without rollback promise');
check(messages.WIZARD.SUCCESS_TITLE === 'Complete', 'success title');
check(messages.WIZARD.FAIL_TITLE === "Couldn't complete the fix", 'failure title');

{
  const vm = require('node:vm');
  let now = 0;
  let disconnected = false;
  class Observer {
    static supportedEntryTypes = ['longtask'];
    observe() {}
    takeRecords() { return [{ duration: 51 }, { duration: 251 }]; }
    disconnect() { disconnected = true; }
  }
  const env = { performance: { now: () => now }, PerformanceObserver: Observer };
  vm.runInNewContext(renderer.slice(renderer.indexOf('function startRepairTiming'), renderer.indexOf('async function runFix()')), env);
  const timer = env.startRepairTiming();
  now = 1000;
  timer.mark('[2/8] private fixture');
  timer.stage('verify');
  now = 2250;
  const stats = timer.finish();
  check(stats.stageMs.prep === 1000 && stats.stageMs.verify === 1250, 'record stage changes separately from log traffic');
  check(renderer.includes("line.startsWith('[V] ')) advanceStageTo('receipt')") &&
    renderer.includes("repairTiming.stage('result')"), 'separate final verification from post-repair actions');
  check(stats.headersMs[2] === 1000 && stats.gapsOver1s === 1 && stats.maxLogGapMs === 1250 &&
    stats.totalMs === 2250 && !JSON.stringify(stats).includes('private'), 'repair timing counts final silence without log content');
  check(disconnected && stats.tasksOver50ms === 2 && stats.tasksOver250ms === 1, 'long task counts and observer cleanup');
  let paints = 0;
  const stages = { STAGE_ORDER: ['prep', 'verify', 'consent', 'launch', 'receipt'], STAGE_LABEL: {},
    repairTiming: null, setStageState() {}, updateFixProgress() { paints++; } };
  vm.runInNewContext(renderer.slice(renderer.indexOf('function advanceStageTo'), renderer.indexOf('function finalizeStages')), stages);
  stages.advanceStageTo('launch');
  check(paints === 1, 'render once after a stage transition');
  const state = { prep: 'active', receipt: 'pending' };
  stages.STAGE_LABEL = { prep: 'Preparing the repair', receipt: 'Verify repair' };
  stages.stageTracker = { querySelector: selector => ({ getAttribute: () => state[selector.split('"')[1]] }) };
  stages.setStageState = (name, value) => { state[name] = value; };
  const start = renderer.indexOf('function finalizeStages');
  vm.runInNewContext(renderer.slice(start, renderer.indexOf('\n}', start) + 2), stages);
  stages.advanceStageTo('prep');
  stages.finalizeStages('fail');
  check(stages.lastStageLabel === 'Preparing the repair' && state.prep === 'fail' && state.receipt === 'pending',
    'a failed account lookup never claims verification in the support report');
  stages.advanceStageTo('receipt');
  stages.finalizeStages('ok');
  check(stages.lastStageLabel === 'Verify repair' && state.receipt === 'done', 'completed verification stays visible');
}

// Only the definition and the About click binding may reference openExplore.
check((renderer.match(/\bopenExplore\b/g) || []).length === 2 &&
  renderer.includes("document.getElementById('btnExplore').addEventListener('click', openExplore);"),
  'Only the Explore button in About can open the chooser');

if (failures) {
  console.error(`fix-now-orchestrator-smoke: ${failures} failure(s)`);
  process.exit(1);
}
console.log('fix-now-orchestrator-smoke: all checks passed');
