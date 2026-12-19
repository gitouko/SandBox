/**
 * 0.3.2: the first community update.
 *
 * - The two new preferences (the Space bar's Play/Pause or Play/Stop, effect descriptions): defaults
 *   for new and existing installations, validation, a place in Settings, records of 0.3.1 and of a
 *   newer SandBox read safely.
 * - Firefox's range controls: every native range pseudo-element drawn for Blink and WebKit has its
 *   Gecko counterpart, and no rule mixes the engines' pseudo-elements in one selector list (a browser
 *   drops such a rule whole, which is how a slider loses its track).
 * - Codec names in import messages: HEVC profiles from the codec string the browser was asked about.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_PREFS, PREF_META, prefsRecord, readPrefs, validPref } from '../src/persist/prefs.ts';
import { codecLabel } from '../src/media/library.ts';
import { SHORTCUTS } from '../src/ui/shortcuts.ts';

test('the Space bar mode and effect descriptions keep 0.3.1 behaviour unless chosen', () => {
  assert.equal(DEFAULT_PREFS.spaceAction, 'pause');
  assert.equal(DEFAULT_PREFS.showEffectDescriptions, true);
  // A record 0.3.1 wrote has neither key: the defaults apply, nothing is reported as rejected.
  const legacy = readPrefs({ schema: 2, snapping: false, density: 'touch' });
  assert.equal(legacy.prefs.spaceAction, 'pause');
  assert.equal(legacy.prefs.showEffectDescriptions, true);
  assert.equal(legacy.prefs.snapping, false);
  assert.deepEqual(legacy.rejected, []);
});

test('the new preferences are validated and kept through a stored record', () => {
  assert.equal(validPref('spaceAction', 'stop'), 'stop');
  assert.equal(validPref('spaceAction', 'play'), undefined);
  assert.equal(validPref('spaceAction', 1), undefined);
  assert.equal(validPref('showEffectDescriptions', false), false);
  assert.equal(validPref('showEffectDescriptions', 'no'), undefined);
  const bad = readPrefs({ schema: 2, spaceAction: 'loop', showEffectDescriptions: 0 });
  assert.equal(bad.prefs.spaceAction, 'pause');
  assert.equal(bad.prefs.showEffectDescriptions, true);
  assert.deepEqual(bad.rejected.sort(), ['showEffectDescriptions', 'spaceAction']);
  // A newer SandBox's keys survive this version's write.
  const newer = readPrefs({ schema: 3, spaceAction: 'stop', futureThing: { a: 1 } });
  const again = readPrefs(prefsRecord(newer.prefs, newer.unknown, newer.schema));
  assert.equal(again.prefs.spaceAction, 'stop');
  assert.deepEqual(again.unknown, { futureThing: { a: 1 } });
  assert.equal(again.schema, 3);
});

test('both preferences have a place in Settings that says where else they are', () => {
  assert.equal(PREF_META.spaceAction?.group, 'preview');
  assert.deepEqual(PREF_META.spaceAction?.options?.map((o) => o.value), ['pause', 'stop']);
  assert.match(PREF_META.spaceAction?.also ?? '', /transport/);
  assert.equal(PREF_META.showEffectDescriptions?.group, 'workspace');
  assert.match(PREF_META.showEffectDescriptions?.also ?? '', /Video FX/);
  // Neither reaches a render.
  assert.notEqual(PREF_META.spaceAction?.reach, 'output');
  assert.notEqual(PREF_META.showEffectDescriptions?.reach, 'output');
});

test('the keyboard reference says what Space does in both modes', () => {
  const space = SHORTCUTS.find(([k]) => k === 'Space');
  assert.ok(space);
  assert.match(space[1], /pause/i);
  assert.match(space[1], /stop/i);
});

test('every range pseudo-element has a Gecko counterpart, and no rule mixes engines', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const selectors = [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)].map((m) => m[1].trim());
  for (const sel of selectors) {
    const webkit = /::-webkit-/.test(sel);
    const moz = /::-moz-/.test(sel);
    assert.ok(!(webkit && moz), `one rule for two engines is dropped whole: ${sel}`);
  }
  const prefixes = (pseudo: string) => new Set(selectors.filter((s) => s.includes(pseudo)).map((s) => s.replace(/::-[a-z-]+/g, '').replace(/\s+/g, ' ')));
  const thumbsWebkit = prefixes('::-webkit-slider-thumb');
  const thumbsMoz = prefixes('::-moz-range-thumb');
  for (const s of thumbsWebkit) assert.ok(thumbsMoz.has(s), `no ::-moz-range-thumb for "${s}"`);
  const tracksWebkit = prefixes('::-webkit-slider-runnable-track');
  const tracksMoz = prefixes('::-moz-range-track');
  for (const s of tracksWebkit) assert.ok(tracksMoz.has(s), `no ::-moz-range-track for "${s}"`);
  // Square corners everywhere (owner rule): Firefox rounds its thumb unless told otherwise.
  assert.match(css, /::-moz-range-thumb\s*\{[^}]*border-radius:\s*0/);
});

test('codec names in messages: HEVC profiles from the codec string, other codecs by name', () => {
  assert.equal(codecLabel('hevc', 'hvc1.1.6.L93.B0'), 'HEVC (H.265) Main, hvc1.1.6.L93.B0');
  assert.equal(codecLabel('hevc', 'hev1.2.4.L120.90'), 'HEVC (H.265) Main 10, hev1.2.4.L120.90');
  assert.equal(codecLabel('hevc', 'hvc1.4.10.L120.9D.08'), 'HEVC (H.265) Range Extensions: 4:2:2, 4:4:4 or 12-bit, hvc1.4.10.L120.9D.08');
  assert.equal(codecLabel('hevc', 'hvc1.A1.6.L93.B0'), 'HEVC (H.265) Main, hvc1.A1.6.L93.B0');
  assert.equal(codecLabel('hevc', null), 'HEVC (H.265)');
  assert.equal(codecLabel('avc', 'avc1.640028'), 'H.264 (AVC), avc1.640028');
  assert.equal(codecLabel('opus', 'opus'), 'Opus');
  assert.equal(codecLabel('pcm-s16', null), 'PCM');
  assert.equal(codecLabel(null, null), 'an unknown codec');
});
