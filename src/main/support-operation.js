'use strict';

// A pending file is both an exclusive reservation and the crash marker.
// Never expire it on a timer. An interrupted send needs reconciliation.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const forms = new Map([['Bug Report', 'bug'], ['Contact', 'contact'], ['User Rating', 'rating']]);
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

function reserve(directory, type, digest) {
  if (!path.isAbsolute(directory) || !forms.has(type) || !/^[a-f0-9]{64}$/.test(digest)) {
    throw new Error('invalid_support_operation');
  }
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const folder = fs.lstatSync(directory);
  if (!folder.isDirectory() || folder.isSymbolicLink()) throw new Error('unsafe_support_directory');
  const base = path.join(directory, forms.get(type));
  const pending = base + '.pending';
  const retry = base + '.retry';
  const fd = fs.openSync(pending, 'wx', 0o600);
  let requestId;
  let previous;
  try {
    previous = fs.lstatSync(retry, { throwIfNoEntry: false });
    if (previous) {
      if (!previous.isFile() || previous.isSymbolicLink() || previous.size > 256) {
        throw new Error('invalid_support_record');
      }
      const raw = fs.readFileSync(retry, 'utf8');
      requestId = JSON.parse(raw).requestId;
      if (typeof requestId !== 'string' || !uuid.test(requestId) ||
          raw !== JSON.stringify({ requestId, digest })) throw new Error('support_identity_conflict');
    } else {
      requestId = randomUUID();
    }
    fs.writeFileSync(fd, JSON.stringify({ requestId, digest }));
    fs.fsyncSync(fd);
  } catch (error) {
    // No transport has started. Preserve any prior retry record.
    fs.closeSync(fd);
    fs.unlinkSync(pending);
    throw error;
  }
  fs.closeSync(fd);
  return {
    requestId,
    accepted() {
      if (previous) fs.unlinkSync(retry);
      fs.unlinkSync(pending);
    },
    refusedBeforeDelivery() {
      // A second explicit rate refusal leaves the original retry identity intact.
      if (previous) fs.unlinkSync(pending);
      else fs.renameSync(pending, retry);
    },
  };
}

module.exports = { reserve };
