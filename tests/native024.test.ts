/**
 * 0.2.4 native mappings: VEGAS's first-party OFX identities by vendor
 * (Sony's and VEGAS Creative Software's prefixes, never another vendor's
 * plug-in of the same short name), the nine OFX effects SandBox now renders,
 * the legacy Border record, the host-correlated identities (Newsprint, the
 * legacy Invert, classes VEGAS Pro 18 lists under their own GUIDs), the
 * DirectX audio layouts of Reverb, Smooth/Enhance, Chorus, Vibrato and the
 * ExpressFX Delay, Chorus and Flange/Wah-Wah, and the current report's scope
 * of project-level audio records (Master Audio FX).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { videoFxIdentity } from '../src/core/veg/catalog.ts';
import { CHORUS, EXPRESS_CHORUS, EXPRESS_DELAY, EXPRESS_FLANGE, REVERB, SMOOTH_ENHANCE, VIBRATO, audioFxKind, mapAudioFx, mapVideoFx, type MapNote, type NativeFx } from '../src/core/veg/nativeFx.ts';
import { createProject } from '../src/core/model.ts';
import { currentCompatibility } from '../src/core/veg/current.ts';

test('OFX identities: VEGAS\'s own vendors (old and new prefixes, with or without Svfx), not other vendors\' namesakes', () => {
  for (const id of ['com.sonycreativesoftware:glow', '{Svfx:com.vegascreativesoftware:glow}', 'Svfx:com.vegascreativesoftware:glow', 'glow']) {
    assert.equal(videoFxIdentity('ofx', id).sandbox, 'glow', id);
  }
  const other = videoFxIdentity('ofx', 'com.borisfx:glow');
  assert.equal(other.source, 'unknown');
  assert.equal(other.sandbox, undefined);
  assert.equal(videoFxIdentity('ofx', 'com.vegascreativesoftware:border').sandbox, 'border-2');
  assert.equal(videoFxIdentity('ofx', 'com.vegascreativesoftware:newsprint').name, 'Newsprint');
  // 0.2.5: the corrected Starburst has VEGAS's controls (0.2.4's had others, so it was identified only).
  assert.equal(videoFxIdentity('ofx', 'com.sonycreativesoftware:starburstvelvetmatter').sandbox, 'starburst-2');
});

test('Legacy identities: Newsprint from VEGAS Pro 18; listed classes host-confirmed; Border, and since 0.2.5 Newsprint and Deform, mapped', () => {
  const n = videoFxIdentity('legacy', 'F32240A5-0996-475C-973A-BFCCF166E472');
  assert.equal(n.name, 'Newsprint (legacy)');
  assert.equal(n.source, 'host');
  assert.equal(n.sandbox, 'newsprint-2', 'the corrected effect (0.2.6)');
  assert.match(n.evidence ?? '', /Dot size VEGAS Pro 18 reports/);
  assert.equal(videoFxIdentity('legacy', 'B3A8C4CF-E5AD-4B2F-A603-2F0FCB3B546E').source, 'host');
  assert.equal(videoFxIdentity('legacy', 'F4205AB4-E8C1-468F-9AD2-4FEB8DF04538').sandbox, 'deform-2', 'Deform: its layout read since the controlled project (0.2.5), as the corrected effect');
  assert.equal(videoFxIdentity('legacy', '7F6B9FB2-61D8-4D24-999B-405396B27769').sandbox, 'border-2');
});

type Loose = { params: Record<string, any>; bypass: boolean; anim?: Record<string, unknown[]> };
const mv = (fx: NativeFx, kind: Parameters<typeof mapVideoFx>[1], notes: MapNote[]): Loose => mapVideoFx(fx, kind, notes) as unknown as Loose;
const ma = (plugin: string, settings: Uint8Array, notes: MapNote[] = []): Loose => mapAudioFx(plugin, settings, false, notes) as unknown as Loose;
const ofx = (plugin: string, params: NativeFx['params'], keys: NativeFx['keys'] = {}): NativeFx => ({ plugin, layout: 'ofx', bypass: false, params, keys, nativeKeys: [] });

test('OFX mappings read VEGAS\'s parameter names, choice orders and lower-left positions', () => {
  const notes: MapNote[] = [];
  const cc = mv(ofx('com.sonycreativesoftware:cookiecutter', { Color: [0, 0.082901, 1], Shape: 0, Method: 1, Feather: 0, Border: 0.168, RepeatX: 3, RepeatY: 3, Size: 0.210526, Center: [0.5, 0.25], StereoscopicDepth: 0 }), 'cookie-cutter-2', notes);
  assert.deepEqual(cc.params.color, [0, 0.082901, 1, 1]);
  assert.equal(cc.params.shape, 'circle');
  assert.equal(cc.params.method, 'cut');
  assert.equal(cc.params.repeatX, 3);
  assert.deepEqual(cc.params.center, [0.5, 0.75]);
  assert.ok(!notes.some((n) => n.code === 'fx-param-unmapped'), 'Stereoscopic depth 0 changes nothing');
  assert.ok(notes.some((n) => n.code === 'fx-units'));
  const depth: MapNote[] = [];
  mv(ofx('com.sonycreativesoftware:cookiecutter', { StereoscopicDepth: 0.3 }), 'cookie-cutter-2', depth);
  assert.ok(depth.some((n) => n.code === 'fx-param-unmapped'));
  const lf = mv(ofx('com.sonycreativesoftware:lensflare', { LightColor: [1, 1, 1], LightPosition: [0.5886956521739131, -0.28260869565217395], LensType: 3, Tint: 0, Intensity: 0.97, Blend: 1, Size: 1, Perspective: -0.0105 }), 'lens-flare-2', []);
  assert.equal(lf.params.lensType, 'standard');
  // Counted from the frame's middle, its edges at ±1, up positive (0.2.6: where VEGAS's render of this very record has the light).
  assert.deepEqual((lf.params.lightPosition as number[]).map((v) => Math.round(v * 1e4) / 1e4), [0.7943, 0.6413]);
  const us = mv(ofx('com.sonycreativesoftware:unsharpmask', { Amount: -4, Radius: 0.084211, Threshold: 0 }), 'unsharp-mask-2', []);
  assert.equal(us.params.amount, -4, 'negative amounts are VEGAS\'s too');
  const px = mv(ofx('com.sonycreativesoftware:pixelate', { HorizontalPixelization: 0.75, VerticalPixelization: 0.5 }), 'pixelate', []);
  assert.deepEqual([px.params.horizontal, px.params.vertical, px.params.proportional], [0.75, 0.5, false]);
  const sp = mv(ofx('com.sonycreativesoftware:sepia', { Color: [0.65098, 0.247059, 0], BlendingStrength: 0.48, BlendingFalloff: 0 }), 'sepia', []);
  assert.equal(sp.params.amount, 0.48);
  const rp = mv(ofx('com.sonycreativesoftware:radialpixelate', { Center: [0.5, 0.5], Type: 1, Strength: 0.6 }), 'radial-pixelate', []);
  assert.equal(rp.params.type, 'circular');
  const bd = mv(ofx('com.vegascreativesoftware:border', { Type: 1, Size: 1, Angle: 240, color: [0.7, 0.1, 0, 1], color_rgb: [0.7, 0.1, 0] }), 'border-2', []);
  assert.deepEqual([bd.params.type, bd.params.size, bd.params.angle], ['beveled', 1, 240]);
});

test('Secondary Color Corrector: every control read directly into 0.3.3\'s version, in VEGAS\'s units; EnableLimit* decide', () => {
  // X Goes Crazy's record (VEGAS's Invert Color preset): Limit* 0, EnableLimit* 1, as VEGAS's (Default) stores them.
  const base = { Chrominance: [0, 0], RotateHue: 180, Saturation: 1, Gamma: 1, Gain: 1, Offset: 0, Alpha: 1, ShowMask: 0, InvertMask: 0, LimitLuminance: 0, EnableLimitLuminance: 1, LimitLuminanceLow: 0, LimitLuminanceHigh: 255, LimitLuminanceSmooth: 0, LimitSaturation: 0, EnableLimitSaturation: 1, LimitSaturationLow: 0, LimitSaturationHigh: 162, LimitSaturationSmooth: 0, LimitHue: 0, EnableLimitHue: 1, LimitHueCenter: 180, LimitHueWidth: 360, LimitHueSmooth: 0 };
  const notes: MapNote[] = [];
  const all = mv(ofx('com.sonycreativesoftware:colorcorrectorsecondary', base), 'color-corrector-secondary-2', notes);
  assert.deepEqual(all.params, { chrominance: [0, 0], rotateHue: 180, saturation: 1, gamma: 1, gain: 1, offset: 0, alpha: 1, showMask: false, invertMask: false, lumaEnable: true, lumaLow: 0, lumaHigh: 255, lumaSmooth: 0, satEnable: true, satLow: 0, satHigh: 162, satSmooth: 0, hueEnable: true, hueCenter: 180, hueWidth: 360, hueSmooth: 0 });
  assert.ok(!notes.some((n) => n.code === 'fx-param-unmapped'), notes.map((n) => n.native).join());
  const lim = mv(ofx('com.sonycreativesoftware:colorcorrectorsecondary', { ...base, Chrominance: [241, 0.3], Offset: -12.5, Alpha: 0.4, InvertMask: 1, LimitHue: 1, EnableLimitHue: 0, LimitHueCenter: 120, LimitHueWidth: 60, LimitSaturationLow: 51, LimitSaturationHigh: 140, LimitSaturationSmooth: 9 }), 'color-corrector-secondary-2', []);
  assert.deepEqual([lim.params.chrominance, lim.params.offset, lim.params.alpha, lim.params.invertMask], [[241, 0.3], -12.5, 0.4, true]);
  assert.deepEqual([lim.params.hueEnable, lim.params.hueCenter, lim.params.hueWidth], [false, 120, 60], 'the switch is EnableLimitHue; LimitHue is the group\'s open state');
  assert.deepEqual([lim.params.satLow, lim.params.satHigh, lim.params.satSmooth], [51, 140, 9]);
});

test('Legacy Border: type, size, angle and color from the record and its keyframes', () => {
  const rec = (type: number, size: number, angle: number, c: number[]) => {
    const b = new Uint8Array(28);
    const dv = new DataView(b.buffer);
    dv.setInt32(0, type, true);
    [size, angle, ...c].forEach((v, i) => dv.setFloat32(4 + i * 4, v, true));
    return b;
  };
  const fx: NativeFx = { plugin: '7F6B9FB2-61D8-4D24-999B-405396B27769', layout: 'legacy', bypass: true, params: {}, keys: {}, data: new Uint8Array(28), nativeKeys: [{ time: 0, curve: 0, data: rec(1, 1, 240, [0.73684, 0.14737, 0, 1]) }, { time: 1000, curve: 0, data: rec(1, 0.5, 240, [0.73684, 0.14737, 0, 1]) }] };
  const e = mv(fx, 'border-2', []);
  assert.equal(e.params.type, 'beveled');
  assert.equal(e.params.angle, 240);
  // Blue first, like the other legacy colors (0.2.6: this record's pyramid is blue in VEGAS's render).
  assert.deepEqual((e.params.color as number[]).map((v) => Math.round(v * 1e5) / 1e5), [0, 0.14737, 0.73684, 1]);
  assert.equal(e.bypass, true);
  assert.equal(e.anim?.size?.length, 2);
  assert.equal(e.anim?.angle, undefined);
});

/** A DirectX settings blob: the 16-byte format GUID (zeros here), then 32-bit words. */
const dx = (words: number[]) => { const b = new Uint8Array(16 + words.length * 4); const dv = new DataView(b.buffer); words.forEach((w, i) => dv.setInt32(16 + i * 4, w, true)); return b; };

test('DirectX audio layouts (BananaV\'s tables, checked against the corpus\'s defaults)', () => {
  for (const [g, k] of [[REVERB, 'reverb'], [SMOOTH_ENHANCE, 'smooth-enhance'], [CHORUS, 'chorus-2'], [VIBRATO, 'vibrato'], [EXPRESS_DELAY, 'express-delay'], [EXPRESS_CHORUS, 'express-chorus-2'], [EXPRESS_FLANGE, 'express-flange-2']] as const) assert.equal(audioFxKind(g), k, '0.2.7: Chorus, ExpressFX Chorus and Flange as measured against VEGAS');
  const rv = ma(REVERB, dx([0, -350, -200, 0, 3, 25, 30, 1, 20, 1, 12000, 0, -1]), []);
  assert.deepEqual(rv.params, { mode: '0', dry: 0, wet: -35, early: -20, style: '3', decay: 2.5, predelay: 30, bassCut: true, bassFreq: 20, highCut: true, highFreq: 12000 });
  assert.equal(ma(REVERB, dx([0, -350, -200, 0, 3, 25, 30, 1, 20, 1, 12000, 1, -1]), []).bypass, true, 'the plug-in\'s own bypass word');
  const ch = ma(CHORUS, dx([0, -60, -44, 3, 7, 1, 400, 20000, 8, 0, 5000, 1, 0, 18, 1000, 0, -1]), []);
  assert.deepEqual([ch.params.dry, ch.params.wet, ch.params.size, ch.params.delay, ch.params.rate, ch.params.depth, ch.params.feedback, ch.params.invert, ch.params.invertFeedback], [-6, -4.4, 3, 40, 20, 0.08, 0.07, true, true]);
  const synced: MapNote[] = [];
  const follows = ma(CHORUS, dx([0, -60, -44, 3, 7, 1, 400, 20000, 8, 0, 5000, 1, 0, 18, 1000, 1, -1]), synced);
  // 0.2.5: the sync is carried over (a measure here), no longer only reported.
  assert.deepEqual([follows.params.sync, follows.params.note, follows.params.multiplier], [true, 'n18', 1]);
  assert.ok(synced.some((n) => n.code === 'tempo-sync'));
  const vb = ma(VIBRATO, dx([0, 1200, 5000, 0, 4, 0, 0, 250, 100, 750, -100, 1000, 0]), []);
  assert.deepEqual([vb.params.semitones, vb.params.frequency, vb.params.output, vb.params.graph], [12, 5, 0, [0, 0, 250, 100, 750, -100, 1000, 0]]);
  assert.deepEqual(ma(EXPRESS_DELAY, dx([500, 234, 900, -1]), []).params, { delay: 23.4, decay: 0.9, mix: 0.5 });
  assert.deepEqual(ma(EXPRESS_CHORUS, dx([3, 12565, 50, 1000, -1]), []).params, { size: 3, rate: 12.565, depth: 0.5, mix: 1 });
  assert.deepEqual(ma(EXPRESS_FLANGE, dx([0, -800, 0, 20000, 100, 500, 75, 1000, 4]), []).params, { effect: 'flange', rate: 20, depth: 1, mix: 1 });
  assert.equal(ma(EXPRESS_FLANGE, dx([2, -800, 0, 20000, 100, 500, 75, 1000, 4]), []).params.effect, 'wah');
  assert.equal(ma(SMOOTH_ENHANCE, dx([-3, 0, -1]), []).params.operation, -3);
  assert.equal(mapAudioFx(CHORUS, dx([0, 1, 2]), false, []), null, 'too short: kept, not guessed');
});

test('Current report: project-level audio records are Master Audio FX, video ones Video Output FX', () => {
  const p = createProject();
  p.native = { format: 'veg', file: 'test.veg', version: 1, label: 'test', records: [
    { kind: 'audio-fx', plugin: REVERB, name: 'Reverb', layout: 'chain' },
    { kind: 'video-fx', plugin: 'F4205AB4-E8C1-468F-9AD2-4FEB8DF04538', name: 'Deform (legacy)', layout: 'legacy' },
  ] };
  const titles = currentCompatibility(p)!.items.map((i) => i.title);
  assert.ok(titles.some((t) => t.startsWith('Reverb (Master Audio FX)')), titles.join(' | '));
  assert.ok(titles.some((t) => t.startsWith('Deform (legacy) (Video Output FX)')));
});
