/**
 * 0.3.0: preferences (schema, validation, migration from 0.2.8 records, newer fields kept), the
 * accent's shades, configuration backups (round trip, damaged and newer files, merging), the
 * redaction of diagnostics and update detection.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PREFS, MANAGED_ELSEWHERE, PREFS_SCHEMA, PREF_META, SETTINGS_GROUPS, prefsRecord, readPrefs, validPref, type Prefs } from '../src/persist/prefs.ts';
import { accentShades, contrast, normalizeHex, toRgb, SURFACES } from '../src/ui/color.ts';
import { CONFIG_VERSION, ConfigError, applicationPrefs, buildBackup, mergeNamed, parseBackup, validProfiles } from '../src/persist/config.ts';
import { redact } from '../src/ui/redact.ts';
import { isNewer } from '../src/update.ts';
import { BUILT_IN_OUTPUTS } from '../src/core/output.ts';

test('every preference has a place in Settings (or is managed by its own control there)', () => {
  for (const k of Object.keys(DEFAULT_PREFS) as (keyof Prefs)[]) {
    assert.ok(PREF_META[k] || MANAGED_ELSEWHERE.includes(k), `${k} has no Settings entry`);
  }
  for (const [k, m] of Object.entries(PREF_META)) {
    assert.ok(k in DEFAULT_PREFS, `${k} is not a preference`);
    assert.ok(SETTINGS_GROUPS.some((g) => g.id === m!.group));
    if (m!.options) for (const o of m!.options) assert.notEqual(validPref(k as keyof Prefs, o.value), undefined, `${k}: option ${o.value} is not valid`);
  }
});

test('a 0.2.8 preference record reads as it was, with the new settings at their defaults', () => {
  // As 0.2.8 stored it: no schema field, its own keys only.
  const old = { snapping: false, previewQuality: 'half', quantize: false, rippleScope: 'all', meterRange: 96, dimDb: -30, wavBits: 24, outputs: [{ name: 'Mine', container: 'mp4', picture: { width: 1280, height: 720, rate: { num: 30, den: 1 }, fit: 'letterbox' } }], lastOutput: 'Mine', masterWidth: 200 };
  const r = readPrefs(old);
  assert.equal(r.schema, 1);
  assert.deepEqual(r.rejected, []);
  assert.equal(r.prefs.snapping, false);
  assert.equal(r.prefs.previewQuality, 'half');
  assert.equal(r.prefs.rippleScope, 'all');
  assert.equal(r.prefs.outputs.length, 1);
  assert.equal(r.prefs.accent, DEFAULT_PREFS.accent);
  assert.equal(r.prefs.showWelcome, true);
  const rec = prefsRecord(r.prefs, r.unknown, r.schema);
  assert.equal(rec.schema, PREFS_SCHEMA);
  assert.deepEqual(readPrefs(rec).prefs, r.prefs);
});

test('unusable stored values fall back to defaults and are counted; newer fields are kept unchanged', () => {
  const r = readPrefs({ schema: 7, snapping: 'yes', meterRange: 50, dimDb: 3, accent: 'blue', density: 'huge', previewQuality: 'full', futureThing: { a: 1 } });
  assert.equal(r.schema, 7);
  assert.equal(r.prefs.snapping, DEFAULT_PREFS.snapping);
  assert.equal(r.prefs.meterRange, DEFAULT_PREFS.meterRange);
  assert.equal(r.prefs.dimDb, DEFAULT_PREFS.dimDb);
  assert.equal(r.prefs.accent, DEFAULT_PREFS.accent);
  assert.equal(r.prefs.density, 'auto');
  assert.equal(r.prefs.previewQuality, 'full');
  assert.deepEqual(r.rejected.sort(), ['accent', 'density', 'dimDb', 'meterRange', 'snapping']);
  const rec = prefsRecord(r.prefs, r.unknown, r.schema);
  assert.deepEqual(rec.futureThing, { a: 1 });
  assert.equal(rec.schema, 7, 'a newer schema is not lowered');
  for (const junk of [null, 3, 'x', [], [1, 2]]) assert.deepEqual(readPrefs(junk).prefs, DEFAULT_PREFS);
});

test('colors typed as HEX or RGB are normalized; anything else is refused', () => {
  assert.equal(normalizeHex('#769DDC'), '#769ddc');
  assert.equal(normalizeHex('769ddc'), '#769ddc');
  assert.equal(normalizeHex('#abc'), '#aabbcc');
  assert.equal(normalizeHex('rgb(255, 0, 10)'), '#ff000a');
  assert.equal(normalizeHex('12 34 56'), '#0c2238');
  for (const bad of ['', '#12345', '#ggg', 'rgb(256,0,0)', 'red', '1,2', null, undefined]) assert.equal(normalizeHex(bad as string), null, String(bad));
  assert.equal(validPref('accent', '#ABCDEF'), '#abcdef');
  assert.equal(validPref('accent', 'nope'), undefined);
});

test('any accent stays visible: lines reach 3:1 on the panels, text on fills reads, the default is unchanged', () => {
  const d = accentShades('#769ddc');
  assert.equal(d.fill, '#769ddc');
  assert.equal(d.ink, '#769ddc');
  assert.equal(d.onFill, '#0f1319');
  for (const c of ['#000000', '#000080', '#202020', '#7f7f7f', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#191b1e', '#2c3035']) {
    const s = accentShades(c);
    assert.equal(s.fill, c, 'the chosen color is used as it is for fills');
    assert.ok(contrast(toRgb(s.ink), SURFACES.panel2) >= 3, `${c}: ink ${s.ink} too faint`);
    assert.ok(contrast(toRgb(s.fill), toRgb(s.onFill)) >= 4.5 || contrast(toRgb(s.fill), toRgb(s.onFill)) >= 3.5, `${c}: text on fill unreadable`);
    assert.match(s.inkRgb, /^\d+, \d+, \d+$/);
  }
});

test('a configuration backup round-trips every scope and never carries what other scopes own', () => {
  const prefs: Prefs = { ...DEFAULT_PREFS, accent: '#e0b84c', snapping: false, outputs: [{ ...BUILT_IN_OUTPUTS[0], name: 'Mine' }], lastOutput: 'Mine' };
  const layouts = [{ name: 'Wide', side: 400, upper: 0.6, master: false, masterWidth: 150, meters: true, tab: 'video-fx' as const, eventFx: false }];
  const b = buildBackup({ prefs, profiles: [{ name: 'Desk', prefs: { snapping: true }, savedAt: 1 }], layout: { side: 300, upper: 400 }, layouts, projectDefaults: { width: 1280 }, trackDefaults: { audio: { volume: 0.5 } }, presets: [{ id: 'a', type: 'video-fx', component: 'invert', name: 'Mine', params: { amount: 0.5 }, version: 14 }] },
    new Set(['application', 'profiles', 'workspace', 'projectDefaults', 'trackDefaults', 'renderSetups', 'presets']), '0.3.0', new Date(0));
  assert.equal(b.version, CONFIG_VERSION);
  const app = b.scopes.application as Record<string, unknown>;
  for (const k of MANAGED_ELSEWHERE) assert.ok(!(k in app), `${k} belongs elsewhere`);
  const text = JSON.stringify(b);
  assert.ok(!/handle|recent|\.sbx|\.veg|[A-Z]:\\/.test(text), 'nothing about files or places');
  const r = parseBackup(text);
  assert.equal(r.newer, false);
  assert.equal(r.application!.accent, '#e0b84c');
  assert.equal(r.application!.snapping, false);
  assert.equal(r.profiles![0].name, 'Desk');
  assert.equal(r.workspace!.layouts[0].name, 'Wide');
  assert.equal(r.workspace!.layout.side, 300);
  assert.equal(r.renderSetups![0].name, 'Mine');
  assert.equal(r.presetCount, 1);
  assert.deepEqual(r.trackDefaults, { audio: { volume: 0.5 } });
  // Choosing scopes leaves the others out.
  const only = buildBackup({ prefs, profiles: [], layout: null, layouts: [], projectDefaults: undefined, trackDefaults: {}, presets: [] }, new Set(['renderSetups']), '0.3.0');
  assert.deepEqual(Object.keys(only.scopes), ['renderSetups']);
});

test('damaged, foreign, newer and older backups are read safely', () => {
  for (const bad of ['', 'not json', '{"app":"Other"}', '[]', '{"app":"SandBox","kind":"configuration"}', JSON.stringify({ app: 'SandBox', kind: 'project' })]) assert.throws(() => parseBackup(bad), ConfigError, bad);
  const newer = parseBackup(JSON.stringify({ app: 'SandBox', kind: 'configuration', version: 99, savedWith: '9.9', scopes: { application: { snapping: false, meterRange: 1234, newSetting: true }, somethingElse: {} } }));
  assert.equal(newer.newer, true);
  assert.deepEqual(newer.application, { snapping: false });
  assert.equal(newer.rejected, 1);
  const presets = parseBackup(JSON.stringify({ app: 'SandBox', kind: 'user-presets', version: 1, presets: [{ a: 1 }] }));
  assert.equal(presets.presetCount, 1);
  assert.equal(validProfiles([{ name: 'A', prefs: { snapping: 'no', accent: '#123456' } }, { name: 'a' }, { name: '' }, 5])[0].prefs.accent, '#123456');
  assert.equal(validProfiles([{ name: 'A', prefs: {} }, { name: 'a', prefs: {} }]).length, 1, 'names differ by more than case');
});

test('merging named lists: add new names, keep or overwrite clashes, or replace', () => {
  const here = [{ name: 'A', v: 1 }, { name: 'B', v: 1 }];
  const incoming = [{ name: 'b', v: 2 }, { name: 'C', v: 2 }];
  assert.deepEqual(mergeNamed(here, incoming, 'merge', false, 10), { list: [{ name: 'A', v: 1 }, { name: 'B', v: 1 }, { name: 'C', v: 2 }], added: 1, replaced: 0, kept: 1 });
  assert.deepEqual(mergeNamed(here, incoming, 'merge', true, 10).list, [{ name: 'A', v: 1 }, { name: 'b', v: 2 }, { name: 'C', v: 2 }]);
  assert.deepEqual(mergeNamed(here, incoming, 'replace', false, 10).list, incoming);
  assert.equal(mergeNamed(here, incoming, 'merge', false, 2).list.length, 2, 'never past the limit');
  assert.deepEqual(mergeNamed(here, [], 'replace', false, 10).list, here, 'replacing with nothing deletes nothing');
});

test('application settings in a profile leave out render setups and pane widths', () => {
  const a = applicationPrefs({ ...DEFAULT_PREFS, outputs: [{ name: 'x', container: 'mp4' }] });
  for (const k of MANAGED_ELSEWHERE) assert.ok(!(k in a));
  assert.equal(a.accent, DEFAULT_PREFS.accent);
});

test('diagnostics lose names and paths', () => {
  const t = 'error: Could not decode My Secret Clip.mp4 in C:\\Users\\someone\\Videos\\x.mp4 and /home/me/a.wav and C:/Media/b.mov and \\\\server\\share\\c.mp3; project Birthday.sbx; could not import Other Thing.veg';
  const r = redact(t, ['My Secret Clip.mp4', 'Birthday.sbx', 'Other Thing.veg', 'ab', '']);
  assert.ok(!r.includes('Secret') && !r.includes('Birthday') && !r.includes('someone') && !r.includes('/home/me') && !r.includes('Media') && !r.includes('server') && !r.includes('Other Thing'), r);
  assert.ok(r.includes('‹name›') && r.includes('‹path›'));
});

test('an update is offered only for another published build', () => {
  const own = { version: '0.3.0', commit: 'aaa' };
  assert.equal(isNewer({ version: '0.3.0', commit: 'aaa' }, own), false);
  assert.equal(isNewer({ version: '0.3.0', commit: 'bbb' }, own), true);
  assert.equal(isNewer({ version: '0.3.1', commit: 'unknown' }, own), true);
  assert.equal(isNewer({ version: '0.3.0', commit: 'unknown' }, own), false);
  assert.equal(isNewer(null, own), false);
  assert.equal(isNewer({ commit: 'x' } as never, own), false);
});
