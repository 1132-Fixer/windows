'use strict';

const { PassThrough, Writable } = require('node:stream');
const tar = require('upstream-tar');

// node-gyp 12 pipes downloaded headers into tar's old Writable API.
function extract(options, files) {
  if (options.file !== undefined || options.f !== undefined || options.input !== undefined) {
    return tar.extract(options, files);
  }

  const input = new PassThrough();
  const extraction = (async () => {
    const bytes = input.iterator({ destroyOnReturn: false });
    await tar.extract({ ...options, input: bytes }, files);
    // The upstream checksum still needs to see any bytes after the archive ends.
    for await (const chunk of input) { /* drain trailing bytes */ }
  })();

  const sink = new Writable({
    write(chunk, encoding, callback) {
      input.write(chunk, encoding, callback);
    },
    final(callback) {
      input.end();
      extraction.then(() => callback(), callback);
    },
    destroy(error, callback) {
      input.destroy(error);
      extraction.then(() => callback(error), failure => callback(error ?? failure));
    },
  });
  // Tar closes its input iterator before it rejects extraction, so an error can
  // arrive after the iterator removed its own listener. Keep one persistent
  // handler that forwards every input error to the sink.
  input.on('error', error => sink.destroy(error));
  extraction.catch(error => sink.destroy(error));
  return sink;
}

module.exports = { ...tar, extract, x: extract };
