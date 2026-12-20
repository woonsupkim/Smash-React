// Tests for buildDigest.js - the headshot mirror sync only. The digest
// itself is exercised end-to-end by the refresh workflow; what is pinned
// here is the Dec 2026 regression: mirrorPhoto mirrors only the players an
// edition features, so the refresh-on-differ fix (PR #44) never reached the
// rest and 128 of 136 mirrors stayed frozen on the old scrape. main() now
// runs syncAllPhotoMirrors() unconditionally, featured set or not.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { syncAllPhotoMirrors } = require('./buildDigest');

// Fixture tree under the pipeline folder (cleaned up by each test), shaped
// like the real one: sources in players/ and players-women/, mirrors in
// out/{atp,wta}/.
function fixture(t) {
  const root = fs.mkdtempSync(path.join(__dirname, '.tmp-mirror-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const srcMap = {
    atp: path.join(root, 'players'),
    wta: path.join(root, 'players-women'),
  };
  const outRoot = path.join(root, 'out');
  for (const dir of [srcMap.atp, srcMap.wta, path.join(outRoot, 'atp'), path.join(outRoot, 'wta')]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return { srcMap, outRoot };
}

const write = (file, bytes) => fs.writeFileSync(file, Buffer.from(bytes));
const read = (file) => fs.readFileSync(file, 'utf8');

test('sync refreshes a stale mirror for a player the edition never features', (t) => {
  const { srcMap, outRoot } = fixture(t);
  // 'ghost' is in no featured set: nothing in this test calls mirrorPhoto
  // for it, exactly like a player who never makes a digest. Its mirror is
  // the old scrape; the bundled source is the fixed headshot.
  write(path.join(srcMap.atp, 'ghost.png'), 'fixed-headshot');
  write(path.join(outRoot, 'atp', 'ghost.png'), 'old-scrape');
  write(path.join(srcMap.wta, 'ghostw.png'), 'fixed-headshot-wta');
  write(path.join(outRoot, 'wta', 'ghostw.png'), 'old-scrape-wta');

  const synced = syncAllPhotoMirrors(srcMap, outRoot);

  assert.equal(read(path.join(outRoot, 'atp', 'ghost.png')), 'fixed-headshot');
  assert.equal(read(path.join(outRoot, 'wta', 'ghostw.png')), 'fixed-headshot-wta');
  assert.equal(synced, 2);
});

test('sync creates a missing mirror and leaves an up-to-date one alone', (t) => {
  const { srcMap, outRoot } = fixture(t);
  write(path.join(srcMap.atp, 'newcomer.png'), 'brand-new');
  write(path.join(srcMap.atp, 'current.png'), 'already-right');
  write(path.join(outRoot, 'atp', 'current.png'), 'already-right');

  const synced = syncAllPhotoMirrors(srcMap, outRoot);

  assert.equal(read(path.join(outRoot, 'atp', 'newcomer.png')), 'brand-new');
  assert.equal(read(path.join(outRoot, 'atp', 'current.png')), 'already-right');
  assert.equal(synced, 2);
});

test('sync leaves a mirror whose source is gone, and ignores non-images', (t) => {
  const { srcMap, outRoot } = fixture(t);
  write(path.join(outRoot, 'wta', 'retired.png'), 'keep-me');
  write(path.join(srcMap.wta, '.gitkeep'), '');

  const synced = syncAllPhotoMirrors(srcMap, outRoot);

  assert.equal(read(path.join(outRoot, 'wta', 'retired.png')), 'keep-me');
  assert.equal(fs.existsSync(path.join(outRoot, 'wta', '.gitkeep')), false);
  assert.equal(synced, 0);
});
