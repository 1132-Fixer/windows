'use strict';

// A pending file is both an exclusive reservation and the crash marker.
// Never expire it on a timer. An interrupted send needs reconciliation.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const forms = new Map([['Bug Report', 'bug'], ['Contact', 'contact'], ['User Rating', 'rating']]);
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

function record(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 256) throw new Error('invalid_support_record');
  const raw = fs.readFileSync(file, 'utf8');
  const { requestId, digest } = JSON.parse(raw);
  if (typeof requestId !== 'string' || !uuid.test(requestId) ||
      typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest) ||
      raw !== JSON.stringify({ requestId, digest })) throw new Error('invalid_support_record');
  return { requestId, digest };
}

// Read only. Never create a directory, reserve an ID or recover stale state here.
function lookup(directory, type) {
  const held = { status: 'held' };
  try {
    if (!path.isAbsolute(directory) || !forms.has(type)) return held;
    const folder = fs.lstatSync(directory, { throwIfNoEntry: false });
    if (!folder) return { status: 'none' };
    if (!folder.isDirectory() || folder.isSymbolicLink()) return held;
    const base = path.join(directory, forms.get(type));
    if (fs.lstatSync(base + '.pending', { throwIfNoEntry: false })) return held;
    const receipt = record(base + '.accepted');
    const retry = record(base + '.retry');
    if (!receipt) return retry ? { status: 'unsent', requestId: retry.requestId } : { status: 'none' };
    if (retry) return held;
    return { status: 'accepted', requestId: receipt.requestId };
  } catch {
    return held;
  }
}

// Compare both state and ID under the same reservation used for sending.
// A stale cancel must never remove acceptance of a later retry with the same ID.
function retire(directory, type, requestId, unsent) {
  if (!forms.has(type) || typeof requestId !== 'string' || !uuid.test(requestId)) return false;
  const folder = fs.lstatSync(directory);
  if (!folder.isDirectory() || folder.isSymbolicLink()) return false;
  const base = path.join(directory, forms.get(type));
  const pending = base + '.pending';
  fs.closeSync(fs.openSync(pending, 'wx', 0o600));
  try {
    const target = unsent ? '.retry' : '.accepted';
    const conflict = unsent ? '.accepted' : '.retry';
    if (record(base + target)?.requestId !== requestId || record(base + conflict)) return false;
    fs.unlinkSync(base + target);
    return true;
  } finally {
    fs.unlinkSync(pending);
  }
}

function reserve(directory, type, digest) {
  if (!path.isAbsolute(directory) || !forms.has(type) || !/^[a-f0-9]{64}$/.test(digest)) {
    throw new Error('invalid_support_operation');
  }
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const folder = fs.lstatSync(directory);
  if (!folder.isDirectory() || folder.isSymbolicLink()) throw new Error('unsafe_support_directory');
  const base = path.join(directory, forms.get(type));
  const pending = base + '.pending';
  const accepted = base + '.accepted';
  const retry = base + '.retry';
  const fd = fs.openSync(pending, 'wx', 0o600);
  let requestId;
  let previous;
  let receipt;
  try {
    previous = record(retry);
    receipt = record(accepted);
    const saved = receipt || previous;
    if ((receipt && previous) || (saved && saved.digest !== digest)) {
      throw new Error('support_identity_conflict');
    }
    if (!receipt) {
      requestId = previous?.requestId ?? randomUUID();
      fs.writeFileSync(fd, JSON.stringify({ requestId, digest }));
      fs.fsyncSync(fd);
    }
  } catch (error) {
    // No transport has started. Preserve any prior retry record.
    fs.closeSync(fd);
    fs.unlinkSync(pending);
    throw error;
  }
  fs.closeSync(fd);
  if (receipt) {
    fs.unlinkSync(pending);
    return { requestId: receipt.requestId, alreadyAccepted: true };
  }
  return {
    requestId,
    accepted() {
      // Promote the flushed reservation atomically. Never open a gap without a marker.
      if (previous) fs.unlinkSync(retry);
      fs.renameSync(pending, accepted);
    },
    refusedBeforeDelivery() {
      // A second explicit rate refusal leaves the original retry identity intact.
      if (previous) fs.unlinkSync(pending);
      else fs.renameSync(pending, retry);
    },
  };
}

function acknowledge(directory, type, requestId) {
  return retire(directory, type, requestId, false);
}

function cancelRetry(directory, type, requestId) {
  return retire(directory, type, requestId, true);
}

module.exports = { reserve, acknowledge, cancelRetry, lookup };
