import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assetMismatch } from '../src/core/model.ts';
import { asset } from './helpers.ts';

const recorded = asset('a', 'video', 10, { size: 2_138_443, fingerprint: '5664a05d1cfc413b823bf0b5638e0243' });

test('the same file relinks', () => {
  assert.equal(assetMismatch(recorded, { ...recorded, id: 'probe', name: 'renamed.mp4', lastModified: 1 }), null);
});

test('a file with the same name and size but other content is refused', () => {
  assert.match(assetMismatch(recorded, { ...recorded, fingerprint: 'ffffffffffffffffffffffffffffffff' }) ?? '', /content differs/);
});

test('a file of the same type and length but another size is refused', () => {
  assert.match(assetMismatch(recorded, { ...recorded, size: recorded.size + 1 }) ?? '', /size differs/);
});

test('stream metadata must agree even when the fingerprint matches', () => {
  assert.match(assetMismatch(recorded, { ...recorded, video: { ...recorded.video!, width: 1280 } }) ?? '', /picture/);
  assert.match(assetMismatch(recorded, { ...recorded, audio: { ...recorded.audio!, sampleRate: 44100 } }) ?? '', /audio format/);
  assert.match(assetMismatch(recorded, { ...recorded, duration: recorded.duration + 141_120 * 2 }) ?? '', /duration/);
});

test('streams this browser cannot decode are not a mismatch', () => {
  // The probe leaves out undecodable streams; identity still holds.
  assert.equal(assetMismatch(recorded, { ...recorded, kind: 'audio', video: undefined }), null);
  assert.equal(assetMismatch(recorded, { ...recorded, audio: undefined }), null);
});
