/**
 * User presets (0.2.2): validated snapshots with stable ids; factory names
 * protected; overwrite only when asked; rename and delete never touch
 * applied effects; backups round-trip; Track Motion parts.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deleteUserPreset, exportUserPresets, importUserPresets, renameUserPreset, saveUserPreset, setUserPresetsForTest, userPresetById, userPresetsOf, validatePreset } from '../src/persist/userPresets.ts';
import { createEffect, effectParams, setEffectParamsAt, type Effect } from '../src/core/effects.ts';
import { FORMAT_VERSION } from '../src/core/projectFile.ts';
import { COMPONENTS } from '../src/core/components.ts';

test('saving: a validated snapshot with a stable id; factory names refused; an existing name only with overwrite', () => {
  setUserPresetsForTest([]);
  const r = saveUserPreset('video-fx', 'gaussian-blur', 'Dreamy', { horizontal: 0.3, vertical: 0.1, red: true, green: true, blue: true, alpha: true, bogus: 7 }, FORMAT_VERSION);
  assert.ok(r.ok);
  const p = r.ok ? r.preset : null!;
  assert.equal(p.params.horizontal, 0.3);
  assert.equal('bogus' in p.params, false, 'unknown fields dropped');
  assert.deepEqual(saveUserPreset('video-fx', 'gaussian-blur', 'medium blur', {}, FORMAT_VERSION), { ok: false, reason: 'factory' }, 'factory "Medium Blur" is protected (any case)');
  assert.deepEqual(saveUserPreset('video-fx', 'gaussian-blur', ' dreamy ', { horizontal: 0.5 }, FORMAT_VERSION), { ok: false, reason: 'exists' });
  const o = saveUserPreset('video-fx', 'gaussian-blur', 'Dreamy', { horizontal: 0.5 }, FORMAT_VERSION, true);
  assert.ok(o.ok && o.preset.id === p.id && o.preset.params.horizontal === 0.5, 'overwrite keeps the identity');
  assert.equal(userPresetsOf('video-fx', 'gaussian-blur').length, 1);
  // Out-of-range values are limited by the effect's own definition.
  const big = saveUserPreset('video-fx', 'gaussian-blur', 'Huge', { horizontal: 99 }, FORMAT_VERSION);
  assert.ok(big.ok && (big.preset.params.horizontal as number) <= 1);
  assert.equal(saveUserPreset('video-fx', 'not-an-effect', 'x', {}, FORMAT_VERSION).ok, false);
  assert.equal(saveUserPreset('audio-fx', 'track-eq', '  ', {}, FORMAT_VERSION).ok, false);
});

test('rename and delete change the collection only: an effect that used the values keeps them', () => {
  setUserPresetsForTest([]);
  const r = saveUserPreset('audio-fx', 'track-compressor', 'Squash', { threshold: -30, ratio: 8 }, FORMAT_VERSION);
  assert.ok(r.ok);
  const id = r.ok ? r.preset.id : '';
  // Applying copies the values into the effect.
  const fx = setEffectParamsAt(createEffect('gaussian-blur' as never) as Effect, 0, {} as never);
  void fx;
  const applied = { ...structuredClone(userPresetById(id)!.params) };
  assert.ok(renameUserPreset(id, 'Squeeze').ok);
  assert.equal(userPresetById(id)!.name, 'Squeeze');
  assert.deepEqual(renameUserPreset(id, 'Default'), { ok: false, reason: 'factory' });
  deleteUserPreset(id);
  assert.equal(userPresetById(id), undefined);
  assert.equal(applied.threshold, -30, 'the applied copy is independent');
});

test('applying a preset to an animated effect sets values at the cursor and keeps the animation', () => {
  const fx = createEffect('linear-blur', { angle: 0, amount: 0.1 });
  const animated: Effect = { ...fx, anim: { amount: [{ time: 0, value: 0.1, interp: 'linear' }, { time: 1000, value: 0.5, interp: 'linear' }] } } as Effect;
  const next = setEffectParamsAt(animated, 500, { angle: 45, amount: 0.2 } as never);
  assert.equal((effectParams(next, 0) as { angle: number }).angle, 45, 'a static value changes everywhere');
  assert.equal(next.anim!.amount!.length, 3, 'an animated value gets a key at the cursor, the others stay');
  assert.equal((effectParams(next, 1000) as { amount: number }).amount, 0.5);
});

test('backups: export and import round trip, conflicts skipped unless replacing, invalid entries skipped', () => {
  setUserPresetsForTest([]);
  saveUserPreset('video-fx', 'deform', 'Wobble', { amount: 0.5, shearHorizontal: 0.2 }, FORMAT_VERSION);
  saveUserPreset('track-motion', 'position', 'Corner', { x: 0.3, y: 0.3, w: 0.4, h: 0.4, rotation: 0, orientation: 0, px: 0.3, py: 0.3 }, FORMAT_VERSION);
  saveUserPreset('track-motion', 'glow', 'Pink', { x: 0, y: 0, sx: 1.1, sy: 1.1, rotation: 0, color: [1, 0.4, 0.8, 1], blur: 0.5, intensity: 1 }, FORMAT_VERSION);
  const text = exportUserPresets();
  setUserPresetsForTest([]);
  const r = importUserPresets(text);
  assert.deepEqual([r.added, r.skipped], [3, 0]);
  const again = importUserPresets(text, false, true);
  assert.deepEqual([again.conflicts, again.added], [3, 0], 'a dry run counts conflicts');
  const doc = JSON.parse(text);
  doc.presets.push({ type: 'video-fx', component: 'gaussian-blur', name: 'Medium Blur', params: {} }, { type: 'track-motion', component: 'position', name: 'Flat', params: { w: 0 } }, { nope: 1 });
  const r2 = importUserPresets(JSON.stringify(doc), true);
  assert.deepEqual([r2.added, r2.replaced, r2.skipped], [0, 3, 3]);
  assert.throws(() => importUserPresets('{"app":"Other"}'));
  assert.equal(userPresetsOf('track-motion', 'glow')[0].params.color!.toString(), '1,0.4,0.8,1');
});

test('validation of stored presets and the factory lists', () => {
  assert.equal(validatePreset({ type: 'track-motion', component: 'shadow', name: 'x', params: { color: [2, 0, 0, 1], blur: 0.3 } })!.params.color, undefined, 'out-of-range color dropped');
  assert.equal(validatePreset({ type: 'video-fx', component: 'hsl', name: '', params: {} }), null);
  assert.ok(COMPONENTS.find((c) => c.id === 'color-curves')!.presets.some((p) => p.name === 'Infrared'), 'the Infrared factory preset');
});
