#!/usr/bin/env node
'use strict';

// Exercise the real desktop client against an ephemeral HTTP upstream behind
// an injected HTTPS transport. Production URL validation remains HTTPS-only.
const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const vm = require('vm');
const { spawnSync } = require('child_process');
const support = require('../src/main/support-client');
const { FEEDBACK } = require('../messages');
const root = path.resolve(__dirname, '..');
const config = { FEEDBACK_PROXY_URL: 'https://support.example.test/' };
let checks = 0;
function check(condition, name) {
  assert.ok(condition, name);
  checks++;
  console.log(`  ok  ${name}`);
}

function evaluateRuntimeConfig({ generated, env = {}, generatedLoadError = null }) {
  const source = fs.readFileSync(path.join(root, 'src/main/config.js'), 'utf8');
  const module = { exports: {} };
  const requireForConfig = request => {
    if (request === './support-client') return support;
    if (request === './config.generated.js') {
      if (generatedLoadError) throw generatedLoadError;
      return generated;
    }
    throw new Error(`unexpected config dependency: ${request}`);
  };
  requireForConfig.resolve = request => {
    if (request !== './config.generated.js') throw new Error(`unexpected config resolution: ${request}`);
    if (generated === undefined) throw Object.assign(new Error('not generated'), { code: 'MODULE_NOT_FOUND' });
    return request;
  };
  const context = {
    module,
    exports: module.exports,
    process: { env: { ...env } },
    require: requireForConfig
  };
  vm.runInNewContext(source, context, { filename: 'src/main/config.js' });
  return JSON.parse(JSON.stringify(module.exports));
}

async function run() {
  console.log('support-submission-smoke: endpoint trust boundary');
  for (const endpoint of [
    '', 'ghp_secret_do_not_print', 'http://localhost:8080/', 'http://support.example.test/',
    'https://user:password@support.example.test/', 'https://support.example.test/?token=private',
    'https://support.example.test/#private', 'https://support.example.test/?',
    'https://support.example.test/#', 'https://support.example.test/v1/principals',
    'https://support.example.test/private/path', 'https://support.example.test/ white',
  ]) check(support.endpointUrl(endpoint) === null, `rejects unsafe endpoint ${endpoint ? endpoint.split(':')[0] : 'unset'}`);
  check(support.endpointUrl(config.FEEDBACK_PROXY_URL).pathname === '/v1/feedback', 'one public submission route');

  console.log('support-submission-smoke: effective public configuration identity');
  const canonicalEndpoint = support.endpointUrl(config.FEEDBACK_PROXY_URL).href;
  const canonicalRevision = support.supportConfigRevision(canonicalEndpoint);
  for (const [name, value, expected, valid] of [
    ['unset override', undefined, '', true],
    ['whitespace override', '   ', '', true],
    ['invalid override', 'https://private-user:private-secret@support.example.test/', '', false],
    ['valid alternate public override', 'https://alternate.example.test/', 'https://alternate.example.test/v1/feedback', true]
  ]) {
    const runtime = evaluateRuntimeConfig({ env: value === undefined ? {} : { FEEDBACK_PROXY_URL: value } });
    check(runtime.FEEDBACK_PROXY_URL === expected && runtime.FEEDBACK_CONFIG_SOURCE === 'development' &&
      runtime.FEEDBACK_CONFIG_INTEGRITY === valid &&
      runtime.FEEDBACK_CONFIG_REVISION === (valid ? support.supportConfigRevision(expected) : ''),
    `${name} has a deterministic development-only identity`);
  }
  const bundled = evaluateRuntimeConfig({
    generated: { FEEDBACK_PROXY_URL: canonicalEndpoint, FEEDBACK_CONFIG_REVISION: canonicalRevision },
    env: { FEEDBACK_PROXY_URL: 'https://alternate.example.test/' }
  });
  check(bundled.FEEDBACK_PROXY_URL === canonicalEndpoint && bundled.FEEDBACK_CONFIG_REVISION === canonicalRevision &&
    bundled.FEEDBACK_CONFIG_SOURCE === 'bundled' && bundled.FEEDBACK_CONFIG_INTEGRITY === true,
  'bundled packaged configuration ignores a valid alternate development override');
  const tampered = evaluateRuntimeConfig({
    generated: { FEEDBACK_PROXY_URL: canonicalEndpoint, FEEDBACK_CONFIG_REVISION: '0'.repeat(64) },
    env: { FEEDBACK_PROXY_URL: 'https://alternate.example.test/' }
  });
  check(tampered.FEEDBACK_PROXY_URL === '' && tampered.FEEDBACK_CONFIG_REVISION === '' &&
    tampered.FEEDBACK_CONFIG_SOURCE === 'bundled' && tampered.FEEDBACK_CONFIG_INTEGRITY === false,
  'a mismatched bundled configuration revision fails closed without environment fallback');
  const unloadable = evaluateRuntimeConfig({
    generated: { FEEDBACK_PROXY_URL: canonicalEndpoint, FEEDBACK_CONFIG_REVISION: canonicalRevision },
    generatedLoadError: new SyntaxError('synthetic bundled config failure'),
    env: { FEEDBACK_PROXY_URL: 'https://alternate.example.test/' }
  });
  check(unloadable.FEEDBACK_PROXY_URL === '' && unloadable.FEEDBACK_CONFIG_REVISION === '' &&
    unloadable.FEEDBACK_CONFIG_SOURCE === 'bundled' && unloadable.FEEDBACK_CONFIG_INTEGRITY === false,
  'an unloadable bundled configuration fails closed without a development override');

  const calls = [];
  let mode = 'ok';
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      calls.push({ method: req.method, path: req.url, headers: req.headers, body });
      if (mode === 'limited') {
        res.writeHead(429);
        return res.end(JSON.stringify({ success: false, error: { code: 'rate_limited' } }));
      }
      if (mode === 'drop') return req.socket.destroy();
      if (mode === 'timeout') return;
      if (mode === 'oversized') { res.writeHead(201); return res.end('x'.repeat(20000)); }
      if (mode === 'malformed') { res.writeHead(201); return res.end('{broken'); }
      if (mode === 'unavailable') { res.writeHead(503); return res.end(JSON.stringify({ error: { message: 'secret server diagnostic' } })); }
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, requestId: mode === 'wrong-id' ? 'wrong' : body.requestId }));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const transportRequest = (url, options, callback) => {
    assert.equal(url.protocol, 'https:');
    return http.request({ ...options, hostname: '127.0.0.1', port: address.port, path: url.pathname }, callback);
  };
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'fixer-ops-'));
  const fresh = (stateDirectory = fs.mkdtempSync(path.join(state, 'profile-'))) =>
    support.createSupportClient({ transportRequest, timeoutMs: 100, stateDirectory });
  let client = fresh();
  let simulateNewForm = true;
  const submit = async (opts = {}) => {
    const type = opts.type || 'Contact';
    const result = await client.submitFeedback({ config, type, text: 'Please help with this repair.', version: '6.4.1', ...opts });
    if (simulateNewForm && result.success) assert.equal(client.acknowledgeFeedback(type, result.requestId), true);
    return result;
  };

  try {
    check(client.capabilities(config).screenshots, 'configured feature gate is local');
    check(!client.capabilities({}).screenshots && calls.length === 0, 'unset configuration and capabilities send no network traffic');
    for (const type of ['Bug Report', 'User Rating', 'Contact']) {
      const count = calls.length;
      const result = await submit({ type, ...(type === 'User Rating' ? { rating: 4 } : {}) });
      check(result.success === true && calls.length === count + 1, `${type} uses one user-triggered request`);
      const call = calls.at(-1);
      check(call.method === 'POST' && call.path === '/v1/feedback', `${type} uses the same service route`);
      check(call.headers['idempotency-key'] === call.body.requestId && /^[0-9a-f-]{36}$/.test(call.body.requestId), `${type} has a temporary request ID`);
      // `product` is the fixed word "windows": it names this app, not the computer.
      check(!call.headers.authorization && Object.keys(call.body).sort().join(',') === (type === 'User Rating' ? 'product,rating,requestId,text,type,version' : 'product,requestId,text,type,version') && call.body.product === 'windows', `${type} sends no credential or automatic device inventory`);
    }

    const image = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24)]);
    check((await submit({ type: 'Bug Report', screenshot: { bytes: image, mediaType: 'image/png' } })).success, 'screenshot stays in the same outbound request');
    check(Buffer.from(calls.at(-1).body.screenshot.data, 'base64').equals(image), 'complete screenshot bytes reach the service');
    for (const [mediaType, bytes] of [
      ['image/jpeg', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(12)])],
      ['image/gif', Buffer.from('GIF89a123456789')],
      ['image/webp', Buffer.from('RIFF1234WEBP1234')],
    ]) check((await submit({ type: 'Bug Report', screenshot: { bytes, mediaType } })).success, `${mediaType} is supported`);
    const longText = 'Full sanitized report line.\n'.repeat(500);
    check((await submit({ text: longText })).success && calls.at(-1).body.text === longText, 'reports above the old 4000-character limit are complete');

    const countBeforeInvalid = calls.length;
    for (const opts of [
      { text: 'é'.repeat(60 * 1024) }, { text: 'x'.repeat(support.TEXT_MAX_BYTES + 1) },
      { type: 'User Rating' }, { type: 'User Rating', rating: 0 }, { type: 'User Rating', rating: 2.5 },
      { type: 'Contact', rating: 5 }, { type: 'Unknown' }, { config: {} },
      { screenshot: { bytes: image, mediaType: 'image/jpeg' } },
      { screenshot: { bytes: Buffer.alloc(support.SCREENSHOT_MAX_BYTES + 1), mediaType: 'image/png' } },
    ]) check(!(await submit(opts)).success, 'invalid content fails locally');
    check(calls.length === countBeforeInvalid, 'invalid content sends no request');

    for (const responseMode of ['wrong-id', 'malformed', 'unavailable', 'oversized', 'drop', 'timeout']) {
      client = fresh();
      mode = responseMode;
      const count = calls.length;
      const result = await submit({ text: `Failure case ${responseMode}` });
      check(!result.success && result.error && !result.error.includes('secret server diagnostic'), `${responseMode} never claims Sent or exposes server text`);
      check(calls.length === count + 1, `${responseMode} has no automatic retry`);
    }
    client = fresh();
    mode = 'limited';
    await submit({ text: 'Same report after a rate limit.' });
    const failedId = calls.at(-1).body.requestId;
    const beforeEdit = calls.length;
    const edited = await submit({ text: 'Changed content' });
    check(edited.error === FEEDBACK.DELIVERY_HELD && calls.length === beforeEdit, 'conflicting identity blocks a new submission');
    mode = 'ok';
    check((await submit({ text: 'Same report after a rate limit.' })).success &&
      calls.at(-1).body.requestId === failedId, 'explicit retry retains the rate-limited request ID');
    await submit({ text: 'Same report after a rate limit.' });
    check(calls.at(-1).body.requestId !== failedId, 'a new form after acknowledgement gets its own request ID');
    mode = 'timeout';
    const pending = submit({ text: 'In-flight report' });
    const duplicate = await submit({ text: 'In-flight report' });
    check(!duplicate.success && duplicate.error === FEEDBACK.BUSY, 'double submission is bounded in the main process');
    await pending;

    console.log('support-submission-smoke: renderer acknowledgement and draft preservation');
    const renderer = fs.readFileSync(path.join(root, 'renderer.js'), 'utf8');
    client = fresh();
    simulateNewForm = false;
    const fnStart = renderer.indexOf('async function submitFeedback(');
    const fnEnd = renderer.indexOf('// ============================================================\n// Support Report modal', fnStart);
    const elements = Object.fromEntries(['fbBugStatus', 'fbRatingStatus', 'fbContactStatus', 'fbBugSubmit', 'fbRatingSubmit', 'fbContactSubmit', 'fbBugText', 'fbContactText'].map(id => [id, { disabled: false, textContent: '', className: '', value: 'Draft remains here' }]));
    for (const id of ['fbBugSubmit', 'fbRatingSubmit', 'fbContactSubmit']) {
      elements[id].closest = () => ({ querySelectorAll: () => [elements.fbBugText] });
    }
    const closeTimers = [];
    const bridgeDiagnostics = []; // fifth bridge argument of each submission
    const context = {
      FEEDBACK, FEEDBACK_FALLBACK: FEEDBACK.FAILED, FEEDBACK_NETWORK: FEEDBACK.NETWORK,
      FEEDBACK_TEXT_MAX_BYTES: support.TEXT_MAX_BYTES, TextEncoder, feedbackGen: 1,
      feedbackSending: new Set(),
      feedbackEditorLocks: new WeakMap(),
      SUBMIT_BTN_FOR_STATUS: { fbBugStatus: 'fbBugSubmit', fbRatingStatus: 'fbRatingSubmit', fbContactStatus: 'fbContactSubmit' },
      document: { getElementById: id => elements[id] },
      window: { electronAPI: { submitFeedback: (type, text, screenshot, rating, diagnostics) => {
        bridgeDiagnostics.push(diagnostics);
        return submit({ type, text, screenshot, rating });
      } } },
      setTimeout: callback => { closeTimers.push(callback); return 1; }, closeFeedback() {}, refreshBugSubmit() {},
      revealFeedbackStatus() {},
    };
    vm.createContext(context);
    vm.runInContext(renderer.slice(fnStart, fnEnd), context);
    mode = 'ok';
    await context.submitFeedback('Bug Report', 'Draft remains here', 'fbBugStatus');
    check(elements.fbBugStatus.textContent === 'Sent', 'successful HTTP acknowledgement shows exactly Sent');
    check(bridgeDiagnostics.length === 1 && bridgeDiagnostics[0] === undefined, 'a submission with no included report passes no diagnostics to the bridge');
    check(elements.fbBugText.disabled, 'submitted draft stays stable until the acknowledgement closes');
    closeTimers.shift()();
    const receipt = calls.at(-1).body.requestId;
    const choiceStart = renderer.indexOf('function showFeedbackEditor(');
    const choiceEnd = renderer.indexOf("document.querySelectorAll('.fb-choice').forEach", choiceStart);
    let section;
    let ackCalls = 0;
    const api = context.window.electronAPI;
    const editorSource = renderer.slice(choiceStart, choiceEnd);
    Object.assign(elements, {
      fbReceiptTitle: { focus() {} }, fbStartNew: {}, fbKeepRetry: {}, fbReceiptBack: {},
      fbAttachReport: {}, fbBugBack: { focus() {} }, fbContactBack: { focus() {} },
      fbShotPreview: {}, fbShotRow: {}, fbShotInput: { value: 'draft.png' }
    });
    Object.assign(context, { showSection: id => { section = id; }, clearScreenshot() {}, attachGen: 0,
      attachedReport: null, attachReportBusy: false, feedbackMode: '' });
    let withdrawals = 0;
    api.withdrawSupportAttachment = async () => { withdrawals++; };
    api.feedbackReceipt = async type => client.feedbackReceipt(type);
    api.acknowledgeFeedback = async (type, id) => {
      ackCalls++;
      return client.acknowledgeFeedback(type, id);
    };
    Object.assign(context, { shotReadGen: 0, shotReadBusy: false, shotStatus() {},
      bugScreenshot: { bytes: [1] }, bugScreenshotUrl: 'blob:old',
      URL: { revokeObjectURL(url) { assert.equal(url, 'blob:old'); } },
      attachedReport: 'private diagnostics', feedbackMode: 'bug' });
    const back = renderer.slice(renderer.indexOf('function returnToFeedbackChooser('), renderer.indexOf('function openFeedback('));
    const clearShot = renderer.slice(renderer.indexOf('function clearScreenshot('),
      renderer.indexOf('async function refreshScreenshotCapability('));
    vm.runInContext([editorSource, back, clearShot].join('\n'), context);
    const posted = calls.length; // Opening either receipt state must never submit.
    await context.enterFeedbackForm('bug');
    check(section === 'fbReceipt' && !elements.fbStartNew.hidden && ackCalls === 0 &&
      client.feedbackReceipt('Bug Report').requestId === receipt, 'opening a sent form preserves its exact receipt');
    context.feedbackGen++;
    await elements.fbStartNew.onclick();
    check(ackCalls === 0, 'stale Start new report cannot retire a receipt');
    await context.enterFeedbackForm('bug');
    check(elements.fbReceiptBack.textContent === FEEDBACK.RECEIPT_BACK &&
      elements.fbStartNew.textContent === FEEDBACK.RECEIPT_NEW &&
      elements.fbReceiptTitle.textContent === FEEDBACK.RECEIPT_SENT, 'receipt copy comes from the catalogue');
    const acknowledge = api.acknowledgeFeedback;
    let finishRetirement;
    api.acknowledgeFeedback = (type, id) => new Promise(resolve => {
      finishRetirement = () => resolve(acknowledge(type, id));
    });
    const retiring = elements.fbStartNew.onclick();
    context.returnToFeedbackChooser();
    elements.fbContactText.value = 'Other draft';
    await context.enterFeedbackForm('contact');
    check(section === 'fbContact' && !!context.attachedReport && !!context.bugScreenshot,
      'Back leaves other forms usable and preserves data until confirmation');
    finishRetirement();
    await retiring;
    api.acknowledgeFeedback = acknowledge;
    check(section === 'fbContact' && elements.fbContactText.value === 'Other draft' &&
      elements.fbBugText.value === '' && ackCalls === 1 && withdrawals === 1 &&
      context.attachedReport === null && context.bugScreenshot === null &&
      context.bugScreenshotUrl === null && elements.fbShotInput.value === '' &&
      client.feedbackReceipt('Bug Report').status === 'none' && calls.length === posted,
      'late acknowledgement retires only the old Bug draft, screenshot and diagnostics');
    context.returnToFeedbackChooser();
    await context.enterFeedbackForm('bug');
    check(section === 'fbBug' && elements.fbBugText.value === '' && elements.fbBugSubmit.disabled &&
      context.attachedReport === null && context.bugScreenshot === null && calls.length === posted,
      'Bug re-entry cannot revive an accepted draft or submit again');
    elements.fbBugText.value = 'Draft remains here';
    elements.fbBugSubmit.disabled = false;
    const bridge = api.submitFeedback;
    let deliver;
    let signal;
    const ready = new Promise(resolve => { signal = resolve; });
    api.submitFeedback = async (...args) => {
      const result = await bridge(...args);
      signal();
      return new Promise(resolve => { deliver = () => resolve(result); });
    };
    const late = context.submitFeedback('Bug Report', 'Accepted while the form closes', 'fbBugStatus');
    await ready;
    context.feedbackGen++;
    elements.fbBugStatus.textContent = '';
    deliver();
    await late;
    api.submitFeedback = bridge;
    check(elements.fbBugStatus.textContent === '' && closeTimers.length === 0, 'stale success leaves the closed modal alone');
    await context.enterFeedbackForm('bug');
    check(section === 'fbReceipt' && !elements.fbStartNew.hidden && ackCalls === 1 &&
      calls.length === posted + 1, 'form entry recovers stale success without a second POST');
    await elements.fbStartNew.onclick();
    elements.fbBugText.value = 'Draft remains here';
    elements.fbBugSubmit.disabled = false;
    check(!elements.fbBugText.disabled, 'form editors unlock after Sent closes');
    mode = 'limited';
    const refused = await submit({ type: 'Bug Report', text: elements.fbBugText.value });
    const beforeCancel = calls.length;
    check(refused.error === FEEDBACK.RATE_LIMITED, 'relay explicitly refused admission');
    api.cancelFeedbackRetry = async (type, id) => client.cancelFeedbackRetry(type, id);
    await context.enterFeedbackForm('bug');
    check(!elements.fbKeepRetry.hidden && elements.fbStartNew.textContent === 'Discard and start new',
      'confirmed refusal offers distinct keep and discard actions');
    elements.fbKeepRetry.onclick();
    check(section === 'fbBug' && elements.fbBugText.value === 'Draft remains here' &&
      client.feedbackReceipt('Bug Report').status === 'unsent', 'return preserves draft and retry identity');
    await context.enterFeedbackForm('bug');
    const cancel = api.cancelFeedbackRetry;
    let finishCancel;
    api.cancelFeedbackRetry = (type, id) => new Promise(resolve => {
      finishCancel = () => resolve(cancel(type, id));
    });
    const cancelling = elements.fbStartNew.onclick();
    context.returnToFeedbackChooser();
    const reopening = context.enterFeedbackForm('bug');
    await new Promise(resolve => setImmediate(resolve));
    check(section === 'fbChoose' && elements.fbBugText.value === 'Draft remains here',
      'same form waits for the outstanding retirement before reading local status');
    finishCancel();
    await Promise.all([cancelling, reopening]);
    check(section === 'fbBug' && !elements.fbBugText.value && calls.length === beforeCancel &&
      client.feedbackReceipt('Bug Report').status === 'none', 'explicit discard resets only the unsent operation without POST');
    const restartProfile = fs.mkdtempSync(path.join(state, 'restart-'));
    client = fresh(restartProfile);
    const unsentContact = await submit({ type: 'Contact', text: 'An unsent draft that was present before restart.' });
    assert.equal(unsentContact.error, FEEDBACK.RATE_LIMITED);
    const beforeReopen = calls.length;
    const unsentId = client.feedbackReceipt('Contact').requestId;
    client = fresh(restartProfile);
    elements.fbContactText.value = '';
    await context.enterFeedbackForm('contact');
    check(section === 'fbReceipt' && elements.fbKeepRetry.hidden && elements.fbKeepRetry.onclick === null &&
      elements.fbReceiptTitle.textContent === FEEDBACK.RECEIPT_UNSENT_NO_DRAFT &&
      elements.fbStartNew.textContent === 'Start a new report' && !!unsentId &&
      client.feedbackReceipt('Contact').requestId === unsentId && calls.length === beforeReopen,
      'after restart an unsent receipt with no Contact draft offers only explicit retirement');
    api.cancelFeedbackRetry = cancel;
    await elements.fbStartNew.onclick();
    check(section === 'fbContact' && !elements.fbContactText.value && calls.length === beforeReopen &&
      client.feedbackReceipt('Contact').status === 'none', 'starting a new Contact report retires the unsent receipt without POST');
    elements.fbBugText.value = 'Draft remains here';
    elements.fbContactText.value = 'Please keep this new Contact draft after a failed submission.';
    elements.fbContactSubmit.disabled = false;
    mode = 'unavailable';
    await context.submitFeedback('Contact', elements.fbContactText.value, 'fbContactStatus');
    check(elements.fbContactStatus.className === 'fb-status err' && elements.fbContactSubmit.disabled === false && elements.fbBugText.value === 'Draft remains here', 'failed acknowledgement preserves draft and explicit retry');
    const beforeOversize = calls.length;
    await context.submitFeedback('Contact', 'é'.repeat(60 * 1024), 'fbContactStatus');
    check(calls.length === beforeOversize && elements.fbContactStatus.textContent === FEEDBACK.TEXT_TOO_LARGE, 'renderer rejects oversize text visibly without truncation');
    mode = 'timeout';
    client = fresh();
    const olderForm = context.submitFeedback('Contact', 'Older pending draft', 'fbContactStatus');
    context.feedbackGen = 2;
    elements.fbContactText.value = 'New draft after reopening the feedback dialog. Please keep this text.';
    elements.fbContactStatus.textContent = '';
    await olderForm;
    check(elements.fbContactStatus.textContent === '' && !elements.fbContactSubmit.disabled && elements.fbContactText.value.startsWith('New draft'), 'an older request cannot change or leave a reopened draft locked');

    console.log('support-submission-smoke: Back invalidates the submitted form instance');
    const sectionStart = renderer.indexOf('function showSection(');
    const sectionEnd = renderer.indexOf('function openFeedback(', sectionStart);
    check(sectionStart >= 0 && sectionEnd > sectionStart && renderer.includes("addEventListener('click', returnToFeedbackChooser)"),
      'every feedback Back control uses the production generation invalidator');
    for (const targetId of ['fbContact', 'fbRating']) {
      const classSet = initial => {
        const values = new Set(initial);
        return { add: value => values.add(value), remove: value => values.delete(value), contains: value => values.has(value) };
      };
      const sections = Object.fromEntries(['fbChoose', 'fbBug', 'fbContact', 'fbRating']
        .map(id => [id, { classList: classSet(id === 'fbBug' ? ['active'] : []) }]));
      const bugEditor = { id: 'fbBugText', disabled: false };
      const bugSubmit = {
        disabled: false,
        closest: () => ({ querySelectorAll: () => [bugEditor] })
      };
      const status = { textContent: '', className: '' };
      const localElements = {
        ...sections,
        fbBugStatus: status,
        fbBugSubmit: bugSubmit,
        fbContactText: { value: 'A different contact form draft with enough text to submit.' },
        fbContactSubmit: { disabled: false },
        fbRatingSubmit: { disabled: false }
      };
      let resolveSubmission;
      let closeCalls = 0;
      const staleTimers = [];
      const formContext = {
        FEEDBACK, FEEDBACK_FALLBACK: FEEDBACK.FAILED, FEEDBACK_NETWORK: FEEDBACK.NETWORK,
        FEEDBACK_TEXT_MAX_BYTES: support.TEXT_MAX_BYTES, TextEncoder, feedbackGen: 1, feedbackMode: 'bug',
        feedbackSending: new Set(), feedbackEditorLocks: new WeakMap(), ratings: { overall: 5 },
        SUBMIT_BTN_FOR_STATUS: { fbBugStatus: 'fbBugSubmit' },
        document: {
          getElementById: id => localElements[id],
          querySelectorAll: selector => selector === '.fb-section' ? Object.values(sections) : []
        },
        window: { electronAPI: { submitFeedback: () => new Promise(resolve => { resolveSubmission = resolve; }) } },
        setTimeout: callback => { staleTimers.push(callback); return staleTimers.length; },
        closeFeedback: () => { closeCalls++; },
        refreshBugSubmit: () => { bugSubmit.disabled = false; },
        revealFeedbackStatus() {}
      };
      vm.createContext(formContext);
      vm.runInContext([
        renderer.slice(sectionStart, sectionEnd),
        renderer.slice(fnStart, fnEnd)
      ].join('\n'), formContext);
      const pendingBug = formContext.submitFeedback('Bug Report', 'Pending bug report', 'fbBugStatus');
      await Promise.resolve();
      formContext.returnToFeedbackChooser();
      formContext.showSection(targetId);
      resolveSubmission({ success: true });
      await pendingBug;
      check(sections[targetId].classList.contains('active') && !sections.fbBug.classList.contains('active') &&
        status.textContent !== FEEDBACK.SENT && closeCalls === 0 && staleTimers.length === 0,
      `Bug acknowledgement cannot overwrite or close the ${targetId === 'fbContact' ? 'Contact' : 'Rating'} form after Back`);
      check(formContext.feedbackGen === 2 && !bugEditor.disabled && !bugSubmit.disabled,
        `stale Bug completion releases only its own controls after switching to ${targetId === 'fbContact' ? 'Contact' : 'Rating'}`);
    }

    // Run the real radio-group handlers without reproducing their selection
    // rules in the test. Check screen-reader state and keyboard interaction.
    const radioContext = { ratings: { overall: 0 }, feedbackSending: new Set(), FEEDBACK };
    const radioButtons = Array.from({ length: 5 }, (_, index) => ({
      dataset: { val: String(index + 1) }, attrs: {}, listeners: {}, disabled: false,
      classList: { add() {}, remove() {} },
      setAttribute(key, value) { this.attrs[key] = value; },
      addEventListener(key, listener) { this.listeners[key] = listener; },
      click() { if (!this.disabled) this.listeners.click(); },
      focus() { radioContext.document.activeElement = this; },
    }));
    const group = {
      dataset: { cat: 'overall' }, attrs: {}, listeners: {},
      querySelectorAll: () => radioButtons,
      setAttribute(key, value) { this.attrs[key] = value; },
      addEventListener(key, listener) { this.listeners[key] = listener; },
    };
    radioContext.document = {
      querySelectorAll: () => [group],
      getElementById: id => elements[id],
      activeElement: radioButtons[0],
    };
    const radioStart = renderer.indexOf("document.querySelectorAll('.fb-rating-btns').forEach(group => {\n  const cat");
    const radioEnd = renderer.indexOf("document.getElementById('fbBugText').addEventListener", radioStart);
    vm.createContext(radioContext);
    vm.runInContext(renderer.slice(radioStart, radioEnd), radioContext);
    check(group.attrs['aria-required'] === 'true' && radioButtons.every(button => button.attrs.role === 'radio' && button.attrs['aria-checked'] === 'false'), 'Overall rating exposes required radio semantics');
    check(radioButtons.filter(button => button.tabIndex === 0).length === 1, 'rating group has one keyboard tab stop');
    const key = value => group.listeners.keydown({ key: value, preventDefault() {} });
    key('ArrowRight');
    check(radioContext.ratings.overall === 2 && radioButtons[1].attrs['aria-checked'] === 'true' && !elements.fbRatingSubmit.disabled, 'arrow key selects and announces a concrete score');
    key('End');
    check(radioContext.ratings.overall === 5, 'End selects the highest rating');
    key('Home');
    check(radioContext.ratings.overall === 1, 'Home selects the lowest rating');
    key('ArrowLeft');
    check(radioContext.ratings.overall === 5, 'rating arrow keys wrap within the group');
    radioButtons[0].disabled = true;
    key('Home');
    check(radioContext.ratings.overall === 5, 'disabled sending state prevents rating changes');

    const source = fs.readFileSync(path.join(root, 'src/main/support-client.js'), 'utf8');
    check(!/require\(['"](?:fs|path|http)['"]\)|safeStorage|principals|\/v1\/cases|Authorization|writeFile|readFile|caseRef/.test(source), 'desktop adapter has no credentials, principal storage, plaintext fallback or case API');
    const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
    const submitRegion = main.slice(main.indexOf("ipcMain.handle('submit-feedback'"), main.indexOf('// IPC: preflight-scan'));
    check(!/os\.release|userData|safeStorage|https\.request|\/feedback['"]/.test(submitRegion), 'main delegates all support forms without automatic environment data');
    check(!renderer.includes('4,000-character limit') && !renderer.includes('RATING_DATA:'), 'legacy truncation and hidden rating metadata are removed');
    check(FEEDBACK.SENT === 'Sent' && /ratings\.overall === 0/.test(renderer), 'rating requires the explicit Overall choice');
  } finally {
    fs.rmSync(state, { recursive: true, force: true });
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }

  console.log('support-submission-smoke: build injection secret rejection');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'fixer-public-config-'));
  try {
    // Everything that scripts/inject-config.js loads: the client and the
    // contract copy that the client checks requests against.
    for (const relative of ['scripts/inject-config.js', 'src/main/support-client.js', 'messages.js',
      'src/main/support-contract/index.js', 'src/main/support-contract/pin.json',
      'src/main/support-contract/feedback.v1.schema.json', 'src/main/support-contract/validate.js']) {
      const target = path.join(temp, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(root, relative), target);
    }
    for (const value of ['ghp_secret_canary', 'https://private-user:private-secret@support.example.test/', 'https://support.example.test/?token=private-secret']) {
      const result = spawnSync(process.execPath, [path.join(temp, 'scripts/inject-config.js')], { env: { FEEDBACK_PROXY_URL: value }, encoding: 'utf8' });
      check(result.status === 1 && !`${result.stdout}${result.stderr}`.includes(value) && !`${result.stdout}${result.stderr}`.includes('private-secret'), 'invalid configuration is refused without logging credential input');
      check(!fs.existsSync(path.join(temp, 'src/main/config.generated.js')), 'rejected configuration never enters a build file');
    }
    const valid = spawnSync(process.execPath, [path.join(temp, 'scripts/inject-config.js')], { env: { FEEDBACK_PROXY_URL: config.FEEDBACK_PROXY_URL, DISCORD_BOT_TOKEN: 'private-canary' }, encoding: 'utf8' });
    const output = fs.readFileSync(path.join(temp, 'src/main/config.generated.js'), 'utf8');
    check(valid.status === 0 && output.includes('/v1/feedback') && output.includes('FEEDBACK_CONFIG_REVISION') &&
      output.includes(canonicalRevision) && !output.includes('private-canary'),
    'only the validated public endpoint and deterministic revision enter client configuration');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
  console.log(`support-submission-smoke: ${checks} checks passed`);
}

run().catch(err => { console.error(err); process.exitCode = 1; });
