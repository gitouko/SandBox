/**
 * 0.3.4: the interface's themes. Whatever the background, text stays readable and what has to be seen
 * to be used stays visible; the dark theme is what it was; the settings survive older and damaged
 * records and go through a backup.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DARK_SURFACES, LIGHT_SURFACES, SURFACES, accentShades, contrast, surfacesFrom, surfacesOf, toHex, toRgb, type Surfaces } from '../src/ui/color.ts';
import { DEFAULT_PREFS, PREF_META, prefsRecord, readPrefs, validPref } from '../src/persist/prefs.ts';
import { buildBackup, parseBackup } from '../src/persist/config.ts';

const least = (s: Surfaces, color: string, on: readonly (keyof Surfaces)[]) => Math.min(...on.map((k) => contrast(toRgb(color), toRgb(s[k] as string))));
const ALL = ['bg', 'panel', 'panel2', 'input', 'hover'] as const;

/** Every 17th level of each channel, and a few asked for by name. */
const backgrounds: string[] = ['#c9ccd1', '#ffffff', '#050505', '#ff0000', '#0000ff', '#777777', '#757575', '#fafad2'];
for (let r = 0; r <= 255; r += 17) for (let g = 0; g <= 255; g += 17) for (let b = 0; b <= 255; b += 17) backgrounds.push(toHex([r, g, b]));

test('text is readable and controls are visible on any background', () => {
  for (const bg of backgrounds) {
    const s = surfacesFrom(bg);
    assert.equal(s.bg, bg, 'the color chosen is the color there is');
    for (const k of ['text', 'dim', 'danger', 'warn', 'good', 'yes', 'alert', 'over', 'caution'] as const) assert.ok(least(s, s[k], ALL) >= 4.5, `${k} on ${bg}: ${least(s, s[k], ALL).toFixed(2)}`);
    assert.ok(least(s, s.text, ['active', 'selected', 'dragging', 'focusRow', 'laneA', 'laneB', 'markerBar']) >= 4.5, `text on a row's states, ${bg}`);
    assert.ok(least(s, s.faint, ['input', 'panel']) >= 4.5, `scale labels, ${bg}`);
    assert.ok(least(s, s.field, ['input', 'panel']) >= 3 && least(s, s.check, ['panel']) >= 3, `edges of fields and boxes, ${bg}`);
    assert.ok(least(s, s.marker, ['laneA', 'laneB', 'markerBar']) >= 3 && least(s, s.region, ['laneA', 'laneB', 'markerBar']) >= 3, `markers, ${bg}`);
    assert.ok(least(s, s.stageInk, ['stage']) >= 4.5, `lines round a picture, ${bg}`);
    const [r, g, b] = toRgb(s.stage);
    assert.ok(Math.max(r, g, b) - Math.min(r, g, b) <= 1, 'what surrounds a picture has no color of its own');
  }
});

test('any accent stands out on any background', () => {
  for (const bg of ['#191b1e', '#ffffff', '#777777', '#ff0000', '#0000ff', '#ffff00', '#00ff80', '#123456']) for (const accent of ['#769ddc', '#ffffff', '#000000', '#ff0000', '#0000ff', '#ffff00', '#777777', bg]) {
    const s = surfacesFrom(bg);
    const on = [s.bg, s.panel, s.panel2, s.input].map(toRgb);
    const a = accentShades(accent, on, 3.1, s.pole);
    assert.ok(on.every((x) => contrast(toRgb(a.ink), x) >= 3), `${accent} on ${bg}: ${a.ink}`);
    assert.ok(contrast(toRgb(a.onFill), toRgb(a.fill)) >= 4.5, `text on ${accent}`);
    assert.equal(a.fill, accent, 'fills are the color chosen');
  }
});

test('the dark theme is the one SandBox had, and the stylesheet starts with it', () => {
  assert.deepEqual([DARK_SURFACES.bg, DARK_SURFACES.panel, DARK_SURFACES.panel2, DARK_SURFACES.line, DARK_SURFACES.text, DARK_SURFACES.dim], ['#191b1e', '#24272b', '#2c3035', '#383d44', '#e5e7ea', '#9aa1ab']);
  assert.deepEqual([toHex(SURFACES.bg), toHex(SURFACES.panel), toHex(SURFACES.panel2)], [DARK_SURFACES.bg, DARK_SURFACES.panel, DARK_SURFACES.panel2]);
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const root = css.slice(css.indexOf(':root {'), css.indexOf('\n}\n'));
  for (const [k, v] of Object.entries(DARK_SURFACES)) {
    if (typeof v !== 'string' || k === 'scheme') continue;
    const name = k.replace(/[A-Z0-9]/g, (c) => `-${c.toLowerCase()}`);
    assert.match(root, new RegExp(`--${name}: (?:var\\(--look-\\w+, )?${v}\\)?;`), `--${name}`);
  }
  // Outside the list of properties, colors are what means the same in every theme: black round a picture, the mute and solo lamps, track types, the user preset mark, the logo's ground.
  const rest = [...css.slice(css.indexOf('\n}\n')).matchAll(/#[0-9a-f]{3,8}\b/gi)].map((m) => m[0]);
  assert.deepEqual([...new Set(rest)].sort(), ['#000', '#0006', '#10141a', '#191b1e', '#3e7668', '#46699e', '#6b4c32', '#6b6532', '#a77a4f', '#b0a654', '#c9a85a', '#fff'].sort());
});

test('the theme chosen, and the device\'s own', () => {
  assert.equal(surfacesOf('dark', '#ff0000'), DARK_SURFACES);
  assert.equal(surfacesOf('light', '#ff0000'), LIGHT_SURFACES);
  assert.equal(LIGHT_SURFACES.scheme, 'light');
  assert.equal(surfacesOf('system', '#ff0000', true), LIGHT_SURFACES);
  assert.equal(surfacesOf('system', '#ff0000', false), DARK_SURFACES);
  assert.equal(surfacesOf('custom', '#ff0000').bg, '#ff0000');
});

test('older, damaged and newer settings, and a backup', () => {
  const old = readPrefs({ schema: 2, accent: '#ff8800', density: 'touch' });
  assert.deepEqual([old.prefs.theme, old.prefs.background, old.prefs.accent], ['dark', '#191b1e', '#ff8800'], 'who has no theme saved keeps the dark one');
  const bad = readPrefs({ schema: 2, theme: 'neon', background: 'url(x)' });
  assert.deepEqual([bad.prefs.theme, bad.prefs.background, bad.rejected.sort()], ['dark', '#191b1e', ['background', 'theme']]);
  assert.equal(validPref('background', ' RGB(255, 0, 16) '), '#ff0010');
  assert.equal(validPref('background', '#abc'), '#aabbcc');
  assert.equal(validPref('background', '256, 0, 0'), undefined);
  const mine = { ...DEFAULT_PREFS, theme: 'custom' as const, background: '#c0ffee' };
  assert.deepEqual(readPrefs(prefsRecord(mine)).prefs, mine);
  const parsed = parseBackup(JSON.stringify(buildBackup({ prefs: mine, profiles: [], layout: null, layouts: [], projectDefaults: null, trackDefaults: null, presets: [] }, new Set(['application'] as const), 'test')));
  assert.deepEqual([parsed.application?.theme, parsed.application?.background], ['custom', '#c0ffee']);
  assert.ok(PREF_META.theme && PREF_META.background);
});
