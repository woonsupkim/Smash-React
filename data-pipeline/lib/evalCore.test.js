// Tests for evalCore's pair-surface tilt.
// Run: node --test data-pipeline/*.test.js data-pipeline/lib/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const { applyPairTilt } = require('./evalCore');

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} !~ ${b}`);

test('tilt is the identity at b = 0 and at pairSurfP = 0.5', () => {
  near(applyPairTilt(0.7, 0.9, 0), 0.7);
  near(applyPairTilt(0.7, 0.5, 1.2), 0.7);
  near(applyPairTilt(0.3, 0.5, 1.5), 0.3);
});

test('tilt moves p toward the pair-favored side', () => {
  assert.ok(applyPairTilt(0.6, 0.8, 1) > 0.6);
  assert.ok(applyPairTilt(0.6, 0.2, 1) < 0.6);
  assert.ok(applyPairTilt(0.4, 0.8, 1) > 0.4);
});

test('tilt is antisymmetric: swapping sides mirrors the result', () => {
  const p = applyPairTilt(0.62, 0.75, 0.9);
  const q = applyPairTilt(1 - 0.62, 1 - 0.75, 0.9);
  near(p, 1 - q);
});

test('tilt is monotone in the pair record and in b', () => {
  assert.ok(applyPairTilt(0.55, 0.7, 0.8) > applyPairTilt(0.55, 0.6, 0.8));
  assert.ok(applyPairTilt(0.55, 0.7, 1.2) > applyPairTilt(0.55, 0.7, 0.4));
  assert.ok(applyPairTilt(0.55, 0.3, 1.2) < applyPairTilt(0.55, 0.3, 0.4));
});

test('missing pair probability leaves p untouched', () => {
  near(applyPairTilt(0.7, null, 1.2), 0.7);
  near(applyPairTilt(0.7, undefined, 1.2), 0.7);
});
