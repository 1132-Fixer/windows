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
  if (mode === 'replay') {
    require('node:crypto').randomUUID = () => { throw new Error('unexpected new UUID during replay'); };
  }
  if (mode === 'accepted-crash') {
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      rename(from, to);
      // Exit after the durable transition but before submitFeedback can return to IPC.
      if (to.endsWith('.accepted')) process.exit(73);
    };
  }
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
  if (mode === 'cancel') {
    console.log(JSON.stringify({ cancelled: client.cancelFeedbackRetry('Bug Report', variant), calls }));
    return;
  }
  if (mode === 'lookup') {
    console.log(JSON.stringify({ receipt: client.feedbackReceipt('Bug Report'), calls }));
    return;
  }
  if (mode === 'ack') {
    console.log(JSON.stringify({ acknowledged: client.acknowledgeFeedback('Bug Report', variant), calls }));
    return;
  }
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
    const expected = mode === 'crash' ? 72 : mode === 'accepted-crash' ? 73 : 0;
    assert.equal(response.status, expected, response.stderr);
    if (expected === 0) return JSON.parse(response.stdout);
  }
  function held(name, variant) {
    assert.deepEqual(attempt(name, 'ok', variant), { result: { success: false, error: FEEDBACK.DELIVERY_HELD }, calls: [] });
  }
  try {
    const read = name => attempt(name, 'lookup');
    const cancel = (name, id, expected) => {
      assert.deepEqual(attempt(name, 'cancel', id), { cancelled: expected, calls: [] });
    };
    const limited = attempt('discard', 'limit');
    const retryId = limited.calls[0];
    const unsent = { receipt: { status: 'unsent', requestId: retryId }, calls: [] };
    assert.equal(limited.result.error, FEEDBACK.RATE_LIMITED);
    assert.deepEqual(read('discard'), unsent);
    cancel('discard', require('node:crypto').randomUUID(), false);
    assert.equal(attempt('discard', 'ack', retryId).acknowledged, false);
    assert.deepEqual(read('discard'), unsent);
    cancel('discard', retryId, true);
    assert.deepEqual(read('discard'), { receipt: { status: 'none' }, calls: [] });
    const newer = attempt('discard', 'limit', 'edit');
    assert.equal(newer.calls.length, 1);
    assert.notEqual(newer.calls[0], retryId);
    cancel('discard', retryId, false);
    const success = attempt('discard', 'ok', 'edit');
    assert.deepEqual(success.calls, newer.calls);
    cancel('discard', newer.calls[0], false);
    assert.deepEqual(read('discard'), { receipt: { status: 'accepted', requestId: newer.calls[0] }, calls: [] });
    const interruptedId = attempt('interrupted', 'limit').calls[0];
    attempt('interrupted', 'crash');
    cancel('interrupted', interruptedId, false);
    assert.deepEqual(read('interrupted'), { receipt: { status: 'held' }, calls: [] });
    held('interrupted', 'edit');
    const unknownId = attempt('unknown', 'ambiguous').calls[0];
    cancel('unknown', unknownId, false);
    held('unknown');
    if (process.argv[2] === '--cancel-retry-only') {
      console.log('cancel retry: passed in ' + launches + ' separate client processes');
      return;
    }
    assert.deepEqual(read('absent'), { receipt: { status: 'none' }, calls: [] });
    assert.equal(fs.existsSync(path.join(root, 'absent')), false);
    const sent = attempt('normal', 'ok');
    const id = sent.result.requestId;
    const expectedReceipt = { receipt: { status: 'accepted', requestId: id }, calls: [] };
    assert.deepEqual(read('normal'), expectedReceipt);
    held('normal', 'edit');
    assert.deepEqual(read('normal'), expectedReceipt);
    assert.deepEqual(attempt('normal', 'ack', id), { acknowledged: true, calls: [] });
    const different = attempt('normal', 'ok', 'edit');
    assert.equal(different.result.success, true);
    assert.equal(different.calls.length, 1);
    assert.notEqual(different.result.requestId, id);
    assert.deepEqual(read('normal'), { receipt: { status: 'accepted', requestId: different.result.requestId }, calls: [] });
    attempt('pending', 'crash');
    const marker = path.join(root, 'pending', 'bug.pending');
    const pending = fs.readFileSync(marker, 'utf8');
    assert.deepEqual(read('pending'), { receipt: { status: 'held' }, calls: [] });
    assert.equal(attempt('pending', 'ack', JSON.parse(pending).requestId).acknowledged, false);
    assert.equal(fs.readFileSync(marker, 'utf8'), pending);
    const invalid = path.join(root, 'normal', 'bug.accepted');
    fs.writeFileSync(invalid, '{');
    assert.deepEqual(read('normal'), { receipt: { status: 'held' }, calls: [] });
    assert.equal(attempt('normal', 'ack', different.result.requestId).acknowledged, false);
    assert.equal(fs.readFileSync(invalid, 'utf8'), '{');
    if (process.argv[2] === '--receipt-only') {
      console.log('receipt lookup: passed in ' + launches + ' separate client processes');
      return;
    }
    for (const name of ['direct', 'after-limit']) {
      const prior = name === 'after-limit' ? attempt(name, 'limit').calls[0] : null;
      attempt(name, 'accepted-crash');
      const folder = path.join(root, name);
      const receipt = path.join(folder, 'bug.accepted');
      assert.deepEqual(fs.readdirSync(folder), ['bug.accepted']);
      const raw = fs.readFileSync(receipt, 'utf8');
      const { requestId, digest } = JSON.parse(raw);
      assert.match(digest, /^[a-f0-9]{64}$/);
      assert.equal(raw, JSON.stringify({ requestId, digest }));
      if (prior) assert.equal(requestId, prior);
      held(name, 'edit');
      held(name, 'route');
      const replay = { result: { success: true, requestId }, calls: [] };
      assert.deepEqual(attempt(name, 'replay'), replay);
      assert.deepEqual(attempt(name, 'ack', require('node:crypto').randomUUID()), { acknowledged: false, calls: [] });
      assert.deepEqual(attempt(name, 'ok'), replay);
      assert.equal(fs.readFileSync(receipt, 'utf8'), raw);
      assert.deepEqual(attempt(name, 'ack', requestId), { acknowledged: true, calls: [] });
      const next = attempt(name, 'ok');
      assert.equal(next.result.success, true);
      assert.equal(next.calls.length, 1);
      assert.notEqual(next.calls[0], requestId);
      assert.equal(attempt(name, 'ack', requestId).acknowledged, false);
      assert.deepEqual(attempt(name, 'ok'), { result: next.result, calls: [] });
    }
    if (process.argv[2] === '--accepted-crash-only') {
      console.log('accepted-crash: passed in ' + launches + ' separate client processes');
      return;
    }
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
    assert.equal(accepted.result.requestId, first.calls[0]);
    assert.deepEqual(fs.readdirSync(path.dirname(record)), ['bug.accepted']);
    assert.equal(fs.readFileSync(path.join(root, 'retry', 'bug.accepted'), 'utf8'), raw);
    assert.deepEqual(attempt('retry', 'ok'), { result: accepted.result, calls: [] });
    for (const mode of ['crash', 'wrong', 'ambiguous']) {
      const response = attempt(mode, mode);
      if (response) {
        assert.equal(response.calls.length, 1);
        assert.equal(response.result.error, FEEDBACK.DELIVERY_HELD);
      }
      held(mode);
      held(mode, 'edit');
    }
    assert.equal(attempt('retry', 'ack', first.calls[0]).acknowledged, true);
    fs.writeFileSync(record, '{');
    held('retry');
    assert.equal(fs.readFileSync(record, 'utf8'), '{');
    console.log('support-restart: passed in ' + launches + ' separate client processes');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
if (process.argv[2] && !['--accepted-crash-only', '--receipt-only', '--cancel-retry-only'].includes(process.argv[2])) child(...process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
else run();
