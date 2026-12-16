// The holiday datasets are verified with a synchronous SHA-256 in the WebView.
// These tests pin that implementation to node:crypto and the canonical JSON
// form to a fixed, order-independent output.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { canonicalJson, sha256Hex } from '../src/ShavinCalendar.App/Web/js/core/digest.js';

const reference = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

test('sha256Hex matches node:crypto across padding boundaries', () => {
  const samples = ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(63), 'a'.repeat(64), 'a'.repeat(1000), 'سلام دنیا', '{"a":1}'];
  for (const sample of samples) {
    assert.equal(sha256Hex(sample), reference(sample), `sha256 of ${sample.length} characters`);
  }
});

test('canonicalJson is stable across key order and never drops values', () => {
  assert.equal(canonicalJson({ b: 1, a: [1, 2, 3], c: { z: null, y: true } }), '{"a":[1,2,3],"b":1,"c":{"y":true,"z":null}}');
  assert.equal(canonicalJson({ a: 1, b: undefined }), '{"a":1}');
  assert.equal(canonicalJson([undefined]), '[null]');
  assert.equal(canonicalJson(null), 'null');
  assert.notEqual(canonicalJson({ a: '1' }), canonicalJson({ a: 1 }));
  assert.equal(canonicalJson({ b: [2, 1], a: 'x' }), canonicalJson({ a: 'x', b: [2, 1] }));
});
