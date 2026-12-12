'use strict';

const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('node:crypto');
const { createReadStream } = require('node:fs');
const fs = require('node:fs/promises');
const { createRequire } = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

async function run() {
  const fromBuilder = createRequire(require.resolve('app-builder-lib/package.json'));
  const fromRebuild = createRequire(fromBuilder.resolve('@electron/rebuild'));
  const fromGyp = createRequire(fromRebuild.resolve('node-gyp/package.json'));
  const fromBuilderUtil = createRequire(fromBuilder.resolve('builder-util/package.json'));
  const builderTar = fromBuilder('tar');
  const gypTar = fromGyp('tar');

  const tempRoot = await fs.realpath(os.tmpdir());
  const fixture = await fs.mkdtemp(path.join(tempRoot, 'fixer-build-deps-'));
  try {
    const source = path.join(fixture, 'source');
    const output = path.join(fixture, 'output');
    const fileOutput = path.join(fixture, 'file-output');
    const abortedOutput = path.join(fixture, 'aborted-output');
    for (const directory of [source, output, fileOutput, abortedOutput]) {
      await fs.mkdir(directory);
    }

    const header = randomBytes(256 * 1024);
    await fs.writeFile(path.join(source, 'fixture.h'), header);
    await fs.writeFile(path.join(source, 'skip.txt'), 'Exclude this fixture');
    const archive = path.join(fixture, 'headers.tgz');
    await builderTar.create({ cwd: fixture, file: archive, gzip: true }, ['source']);

    const extraction = { strip: 1, filter: entry => entry.endsWith('.h') };
    const digest = createHash('sha256');
    const checksum = new Transform({
      transform(chunk, encoding, callback) {
        digest.update(chunk);
        callback(null, chunk);
      },
    });
    await pipeline(createReadStream(archive), checksum, gypTar.extract({ ...extraction, cwd: output }));
    const archiveBytes = await fs.readFile(archive);
    assert.equal(digest.digest('hex'), createHash('sha256').update(archiveBytes).digest('hex'));
    assert.deepEqual(await fs.readdir(output), ['fixture.h']);
    assert.deepEqual(await fs.readFile(path.join(output, 'fixture.h')), header);

    await gypTar.extract({ ...extraction, cwd: fileOutput, file: archive });
    assert.deepEqual(await fs.readFile(path.join(fileOutput, 'fixture.h')), header);

    const interrupted = new Error('Fixture header download was interrupted');
    const brokenDownload = Readable.from((async function* () {
      yield archiveBytes.subarray(0, 32 * 1024);
      throw interrupted;
    })());
    await assert.rejects(pipeline(brokenDownload, gypTar.extract({ ...extraction, cwd: abortedOutput })), interrupted);
    console.log('PASS node-gyp header extraction, filter, checksum and download error');
  } finally {
    assert.equal(path.dirname(await fs.realpath(fixture)), tempRoot);
    await fs.rm(fixture, { recursive: true });
  }

  const crossSpawn = fromBuilderUtil('cross-spawn');
  const args = ['two words', 'literal & value'];
  const child = crossSpawn.sync(process.execPath, [
    '-p', 'JSON.stringify(process.argv.slice(1))', '--', ...args,
  ], { encoding: 'utf8', timeout: 5000, windowsHide: true });
  assert.ifError(child.error);
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(JSON.parse(child.stdout), args);
  console.log('PASS electron-builder child process preserves arguments');

  if (process.platform === 'win32') {
    // cross-spawn escapes batch-file arguments; a direct node launch skips that path.
    const batchRoot = await fs.mkdtemp(path.join(tempRoot, 'fixer-batch-args '));
    try {
      const batch = path.join(batchRoot, 'echo args.cmd');
      const sentinel = path.join(batchRoot, 'injected.txt');
      await fs.writeFile(batch, `@echo off\r\n"${process.execPath}" -p "JSON.stringify(process.argv.slice(1))" -- %*\r\n`);
      const batchArgs = ['two words', `a & echo X > "${sentinel}"`, '"quoted" ^caret', '%FIXER_BATCH_PROBE%', '!bang!'];
      const batchChild = crossSpawn.sync(batch, batchArgs, {
        encoding: 'utf8', timeout: 8000, windowsHide: true,
        env: { ...process.env, FIXER_BATCH_PROBE: 'EXPANDED' },
      });
      assert.ifError(batchChild.error);
      assert.equal(batchChild.status, 0, batchChild.stderr);
      assert.deepEqual(JSON.parse(batchChild.stdout), batchArgs);
      await assert.rejects(fs.access(sentinel), { code: 'ENOENT' });
      console.log('PASS electron-builder batch-file launch keeps metacharacters literal');
    } finally {
      await fs.rm(batchRoot, { recursive: true });
    }
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
