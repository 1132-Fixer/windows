#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const { createSupportClient } = require('../src/main/support-client');
const { FEEDBACK } = require('../messages');

async function child(stateDirectory, mode, variant) {
  const calls = [];
  const client = createSupportClient({ stateDirectory, transportRequest(url, options, done) {
    const req = new EventEmitter();
    req.destroy = () => {};
    req.end = bytes => {
      const { requestId } = JSON.parse(bytes);
      assert.equal(options.headers['Idempotency-Key'], requestId);
      assert.equal(JSON.parse(fs.readFileSync(path.join(stateDirectory, 'bug.pending'))).requestId, requestId);
      if (mode === 'crash') process.exit(72);
      calls.push(requestId);
      const body = mode === 'limit' ? { success: false, error: { code: 'rate_limited' } } :
        { success: true, requestId: mode === 'wrong' ? 'foreign' : requestId };
      const response = Readable.from([Buffer.from(JSON.stringify(body))]);
      response.statusCode = mode === 'limit' || mode === 'ambiguous' ? 429 : 201;
      done(response);
    };
    return req;
  } });
  const result = await client.submitFeedback({
    type: 'Bug Report', text: variant === 'edit' ? 'Different report' : 'Private sample',
    config: { FEEDBACK_PROXY_URL: variant === 'route' ? 'https://other.invalid' : 'https://fixture.invalid' },
    diagnostics: 'Private diagnostics', consentDiagnostics: variant !== 'withdraw', version: '6.5.0',
  });
  console.log(JSON.stringify({ result, calls }));
}

function run() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fixer-restart-'));
  let launches = 0;
  function attempt(name, mode, variant = '') {
    const response = spawnSync(process.execPath, [__filename, path.join(root, name), mode, variant],
      { windowsHide: true, timeout: 10000, encoding: 'utf8' });
    launches++;
    assert.equal(response.status, mode === 'crash' ? 72 : 0, response.stderr);
    if (mode !== 'crash') return JSON.parse(response.stdout);
  }
  function held(name, variant) {
    assert.deepEqual(attempt(name, 'ok', variant), { result: { success: false, error: FEEDBACK.DELIVERY_HELD }, calls: [] });
  }
  try {
    const first = attempt('retry', 'limit');
    assert.equal(first.result.error, FEEDBACK.RATE_LIMITED);
    assert.equal(first.calls.length, 1);
    const record = path.join(root, 'retry', 'bug.retry');
    const raw = fs.readFileSync(record, 'utf8');
    assert.deepEqual(Object.keys(JSON.parse(raw)), ['requestId', 'digest']);
    assert.match(JSON.parse(raw).digest, /^[a-f0-9]{64}$/);
    assert.doesNotMatch(raw, /Private|fixture|diagnostics/);
    held('retry', 'edit');
    held('retry', 'route');
    assert.deepEqual(attempt('retry', 'ok', 'withdraw'), { result: { success: false, error: FEEDBACK.REJECTED }, calls: [] });
    assert.equal(fs.readFileSync(record, 'utf8'), raw);
    assert.deepEqual(attempt('retry', 'limit').calls, first.calls);
    const accepted = attempt('retry', 'ok');
    assert.equal(accepted.result.success, true);
    assert.deepEqual(accepted.calls, first.calls);
    assert.deepEqual(fs.readdirSync(path.dirname(record)), []);
    for (const mode of ['crash', 'wrong', 'ambiguous']) {
      const response = attempt(mode, mode);
      if (response) {
        assert.equal(response.calls.length, 1);
        assert.equal(response.result.error, FEEDBACK.DELIVERY_HELD);
      }
      held(mode);
      held(mode, 'edit');
    }
    fs.writeFileSync(record, '{');
    held('retry');
    assert.equal(fs.readFileSync(record, 'utf8'), '{');
    console.log('support-restart: passed in ' + launches + ' separate client processes');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
if (process.argv[2]) child(...process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
else run();
