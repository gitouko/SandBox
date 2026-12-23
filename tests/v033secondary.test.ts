/**
 * 0.3.3: Color Corrector (Secondary), VEGAS's (`color-corrector-secondary-2`).
 *
 * - BananaV's tests of its arithmetic (`color_corrector_secondary.rs`), ported: the defaults pick everything and
 *   change nothing; the limits fall away as VEGAS's pictures of its presets show; the corrections; the span a
 *   Select effect range sets; the eyedroppers' Chrominance; VEGAS's six factory presets.
 * - Format 15: the new kind is saved in it and refused in older files; 0.2.4's version is retired, still read,
 *   and upgrades to the nearest settings.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { secondaryColor, secondaryMask, secondaryNumbers, secondarySpan, spanParams, wheelFor, ramp } from '../src/core/secondary.ts';
import { fromYuv, yuv } from '../src/core/colorMath026.ts';
import { EFFECT_INFO, EFFECT_SINCE, createEffect, currentKind, isRetired, upgradeEffect } from '../src/core/effects.ts';
import { plan026 } from '../src/core/effects026.ts';
import { COMPONENTS, componentsOf } from '../src/core/components.ts';
import { FORMAT_VERSION, parseProjectFile, serializeProject } from '../src/core/projectFile.ts';
import { createProject, type Project, type VideoEvent } from '../src/core/model.ts';
import type { Params } from '../src/core/params.ts';
import { defaultPanCrop } from '../src/core/pancrop.ts';
import { S } from './helpers.ts';

const KIND = 'color-corrector-secondary-2';
const DEFAULTS = EFFECT_INFO[KIND].defaults as Params;
const near = (a: number, b: number, by: number) => Math.abs(a - b) <= by;
/** The pass's numbers for the defaults with `over`; with `force`, even where they change nothing (Show mask's on, then off). */
const nums = (over: Params = {}, force = false): number[] => {
  const p = secondaryNumbers({ ...DEFAULTS, ...over, ...(force ? { showMask: true } : {}) });
  assert.ok(p, 'it changes something');
  if (force) p[13] = over.showMask === true ? 1 : 0;
  return p;
};
const mask = (p: number[], c: number[]) => { const [y, u, v] = yuv(c); return secondaryMask(p, y, u, v); };
const gray = (v: number) => [v, v, v];

test('At its defaults it picks everything and changes nothing', () => {
  assert.equal(secondaryNumbers(DEFAULTS), null, 'no pass at all');
  assert.deepEqual(plan026(KIND, DEFAULTS, 64, 36), []);
  const p = nums({}, true);
  for (const c of [[0, 0, 0], [1, 1, 1], [1, 0, 0], [0.2, 0.7, 0.4]]) {
    assert.equal(mask(p, c), 1, `${c}`);
    const out = secondaryColor(p, [...c, 1]);
    for (let k = 0; k < 3; k++) assert.ok(near(out[k], c[k], 1e-6), `${c} ${out}`);
  }
  // A whole turn of hue is none.
  assert.equal(secondaryNumbers({ ...DEFAULTS, rotateHue: 360 }), null);
  assert.ok(secondaryNumbers({ ...DEFAULTS, showMask: true }), 'Show mask always draws');
});

test('The limits fall away as VEGAS\'s pictures show', () => {
  // Desaturate Highs (luminance 192–255, Smooth 96): 30 below the range a smoothstep's square — VEGAS's
  // pictures, 0.549 at 156–168 and 0.826 around 104.
  const highs = nums({ lumaLow: 192, lumaSmooth: 96 }, true);
  assert.equal(mask(highs, gray(200 / 255)), 1);
  assert.ok(near(mask(highs, gray(162 / 255)), 0.549, 0.045));
  assert.equal(mask(highs, gray(90 / 255)), 0);
  const mids = nums({ lumaLow: 128, lumaHigh: 128, lumaSmooth: 128 }, true);
  assert.ok(near(mask(mids, gray(104 / 255)), 0.824, 0.01));
  // Desaturate All but Reds (hue 283.5 ± 150, Smooth 15): a straight line squared — VEGAS's, 0.637 3° beyond
  // and 0.361 6° beyond.
  const reds = nums({ hueCenter: 283.5, hueWidth: 300, hueSmooth: 15 }, true);
  const at = (deg: number) => { const t = (deg * Math.PI) / 180; return secondaryMask(reds, 0.5, 0.2 * Math.cos(t), 0.2 * Math.sin(t)); };
  assert.ok(near(at(130.5), 0.64, 1e-9));
  assert.ok(near(at(127.5), 0.36, 1e-9));
  assert.equal(at(103.5), 0);
  assert.equal(at(200), 1);
  // Inverted: the rest.
  const inverted = [...reds];
  inverted[12] = 1;
  const t = (103.5 * Math.PI) / 180;
  assert.equal(secondaryMask(inverted, 0.5, 0.2 * Math.cos(t), 0.2 * Math.sin(t)), 1);
  // Saturation's limit, as luminance's (VEGAS's presets don't show it): 162 is pure red's.
  assert.ok(near(Math.hypot(...yuv([1, 0, 0]).slice(1)) * 255, 162, 1), 'pure red\'s saturation');
  const greys = nums({ satHigh: 10 }, true);
  assert.equal(mask(greys, gray(0.5)), 1);
  assert.equal(mask(greys, [1, 0, 0]), 0);
  // A limit switched off picks everything.
  assert.equal(mask(nums({ lumaLow: 192, lumaEnable: false }, true), gray(0.1)), 1);
  assert.deepEqual([ramp(5, 10, 20, 0), ramp(15, 10, 20, 0), ramp(25, 10, 20, 10)], [0, 1, 0.5]);
});

test('The corrections are VEGAS\'s', () => {
  // Invert Color: U and V across, the luma kept.
  const invert = nums({ rotateHue: 180 });
  const c = [0.8, 0.4, 0.2];
  const [y0, u0, v0] = yuv(c);
  const [y1, u1, v1] = yuv(secondaryColor(invert, [...c, 1]));
  assert.ok(near(y1, y0, 1e-6) && near(u1, -u0, 1e-6) && near(v1, -v0, 1e-6));
  // Saturate Greens, from its preset: a green's color 2.5 times as strong.
  const greens = COMPONENTS.find((x) => x.id === KIND)!.presets.find((x) => x.name === 'Saturate Greens')!;
  const g = nums(greens.params as Params);
  const green = [0.35, 0.45, 0.33];
  const [, u, v] = yuv(green);
  assert.ok(near(((Math.atan2(v, u) * 180) / Math.PI + 360) % 360, 240, 15));
  const [, u2, v2] = yuv(secondaryColor(g, [...green, 1]));
  assert.ok(near(Math.hypot(u2, v2) / Math.hypot(u, v), 2.5, 1e-4));
  // Darken Mids: a middle grey darker, as its picture's (about the power 1.262).
  const out = secondaryColor(nums({ gamma: 0.85 }), [0.5, 0.5, 0.5, 1]);
  assert.ok(near(out[1], 0.5 ** 1.262, 0.01), `${out}`);
  // Gain and Offset (8-bit steps) on the luma.
  const lit = secondaryColor(nums({ gain: 2, offset: 25.5 }), [0.2, 0.2, 0.2, 1]);
  assert.ok(near(lit[0], 0.5, 1e-6), `${lit}`);
  // Chrominance: half its magnitude's square, toward its angle (the Color Corrector's wheel).
  const tint = yuv(secondaryColor(nums({ chrominance: [90, 0.4] }), [0.5, 0.5, 0.5, 1]));
  assert.ok(near(tint[1], 0, 1e-9) && near(tint[2], 0.08, 1e-9), `${tint}`);
  // Alpha: what is picked goes see-through; Show mask shows it.
  const clear = nums({ alpha: 0, lumaLow: 128 });
  assert.equal(secondaryColor(clear, [0.9, 0.9, 0.9, 1])[3], 0);
  assert.equal(secondaryColor(clear, [0.1, 0.1, 0.1, 1])[3], 1);
  const show = nums({ alpha: 0, lumaLow: 128, showMask: true });
  assert.deepEqual(secondaryColor(show, [0.9, 0.9, 0.9, 1]), [1, 1, 1, 1]);
  assert.deepEqual(secondaryColor(show, [0.1, 0.1, 0.1, 0.5]), [0, 0, 0, 0.5]);
  // The CPU reference straight in, premultiplied out: a half-transparent pixel keeps its alpha.
  const plan = plan026(KIND, { ...DEFAULTS, rotateHue: 180 }, 4, 4);
  assert.equal(plan.length, 1);
  assert.equal(plan[0].run, 'secondary');
});

test('A range spans the colors picked; the eyedroppers set Chrominance', () => {
  const span = secondarySpan([[0.8, 0.3, 0.3], [0.6, 0.2, 0.25], [0.5, 0.5, 0.5]])!;
  const y = (c: number[]) => yuv(c)[0] * 255;
  assert.ok(near(span.luma[0], y([0.6, 0.2, 0.25]), 1e-3) && near(span.luma[1], y([0.5, 0.5, 0.5]), 1e-3));
  // The grey's saturation is 0; the reds' hues about red's.
  assert.equal(span.saturation[0], 0);
  const [center, width] = span.hue!;
  assert.ok(near(center, 103.5, 10) && width < 30, `${center} ${width}`);
  // Greys only: no hue, and the hue limit is left as it was.
  const greys = secondarySpan([gray(0.3), gray(0.7)])!;
  assert.equal(greys.hue, null);
  assert.deepEqual(Object.keys(spanParams(greys)).sort(), ['lumaEnable', 'lumaHigh', 'lumaLow', 'satEnable', 'satHigh', 'satLow']);
  assert.equal(secondarySpan([]), null);
  // The eyedroppers: a red's hue, or the one across.
  const w = wheelFor([0.8, 0.3, 0.3], true);
  assert.ok(near(w[0], 283.5, 1) && w[1] > 0.5, `${w}`);
  const same = wheelFor([0.8, 0.3, 0.3], false);
  assert.ok(near(same[0], 103.5, 1), `${same}`);
  assert.deepEqual(wheelFor(gray(0.4), true), [0, 0]);
  // The complement takes the color away where it has all the weight (magnitude's square, halved).
  const red = [0.8, 0.3, 0.3];
  const [, ru, rv] = yuv(red);
  const back = yuv(secondaryColor(nums({ chrominance: w }), [...red, 1]));
  assert.ok(Math.hypot(back[1], back[2]) < 0.002 * Math.hypot(ru, rv) + 1e-4, `${back}`);
});

test('The presets are VEGAS\'s', () => {
  const c = COMPONENTS.find((x) => x.id === KIND)!;
  assert.equal(c.name, 'Color Corrector (Secondary)');
  assert.deepEqual(c.presets.map((x) => x.name), ['Default', 'Invert Color', 'Desaturate All but Reds', 'Desaturate Highs', 'Boost Mids', 'Darken Mids', 'Saturate Greens']);
  // Each preset's settings are the definition's.
  for (const x of c.presets) for (const k of Object.keys(x.params)) assert.ok(k in DEFAULTS, `${x.name}: ${k}`);
  // The organizer lists the new one, not 0.2.4's.
  const list = componentsOf('video-fx').map((x) => x.id);
  assert.ok(list.includes(KIND) && !list.includes('color-corrector-secondary'));
  // Defaults: VEGAS's (as its (Default) record and BananaV's describe them).
  assert.deepEqual(DEFAULTS, { chrominance: [0, 0], rotateHue: 0, saturation: 1, gamma: 1, gain: 1, offset: 0, alpha: 1, showMask: false, invertMask: false, lumaEnable: true, lumaLow: 0, lumaHigh: 255, lumaSmooth: 0, satEnable: true, satLow: 0, satHigh: 162, satSmooth: 0, hueEnable: true, hueCenter: 180, hueWidth: 360, hueSmooth: 0 });
});

const withFx = (params: Params, kind = KIND): Project => {
  const e = { id: 'e', type: 'video', start: 0, length: S, offset: 0, groupId: null, source: { kind: 'media', assetId: 'm' }, panCrop: defaultPanCrop([640, 360], [640, 360]), effects: [{ ...createEffect(kind as never, params), id: 'f' }], opacity: 1 } as VideoEvent;
  return { ...createProject(), assets: { m: { id: 'm', kind: 'video', name: 'm.mp4', size: 1, lastModified: 0, fingerprint: 'm', duration: 60 * S, video: { width: 640, height: 360, codec: 'avc', fps: 30, rotation: 0 } } }, tracks: [{ id: 'v', type: 'video', name: 'V', mute: false, solo: false, volume: 1, events: [e] } as never] };
};

test('Format 15: the new kind is saved in it and refused in older files', () => {
  assert.ok(FORMAT_VERSION >= 15);
  assert.equal(EFFECT_SINCE[KIND], 15);
  const doc = JSON.parse(serializeProject(withFx({ hueCenter: 120, chrominance: [241, 0.3] }), 'test'));
  assert.equal(doc.version, FORMAT_VERSION);
  const back = parseProjectFile(JSON.stringify(doc)).project.tracks[0].events[0] as VideoEvent;
  assert.deepEqual([back.effects[0].kind, (back.effects[0].params as Params).hueCenter, (back.effects[0].params as Params).chrominance], [KIND, 120, [241, 0.3]]);
  doc.version = 14;
  assert.throws(() => parseProjectFile(JSON.stringify(doc)), /kind/);
});

test('0.2.4\'s Secondary is retired, still read as it was, and upgrades to the nearest settings', () => {
  assert.ok(isRetired('color-corrector-secondary'));
  assert.equal(currentKind('color-corrector-secondary'), KIND);
  // A format 14 file with 0.2.4's opens with its own settings.
  const doc = JSON.parse(serializeProject(withFx({ select: [0, 1, 0, 1], hueRange: 30 }, 'color-corrector-secondary'), 'test'));
  doc.version = 14;
  const old = (parseProjectFile(JSON.stringify(doc)).project.tracks[0].events[0] as VideoEvent).effects[0];
  assert.equal(old.kind, 'color-corrector-secondary');
  const up = upgradeEffect({ ...old, bypass: true } as never, 0);
  assert.equal(up.kind, KIND);
  assert.equal(up.bypass, true);
  const q = up.params as Params;
  // Green's Y′UV hue, twice the old ± range, the old ranges on VEGAS's scales.
  const [, gu, gv] = yuv([0, 1, 0]);
  assert.ok(near(q.hueCenter as number, ((Math.atan2(gv, gu) * 180) / Math.PI + 360) % 360, 0.05), `${q.hueCenter}`);
  assert.deepEqual([q.hueEnable, q.hueWidth], [true, 60]);
  assert.deepEqual([q.lumaLow, q.lumaHigh, q.satLow, q.satHigh], [12.8, 242.3, 24.3, 162]);
  const shifted = upgradeEffect(createEffect('color-corrector-secondary' as never, { hueShift: -90, offset: -0.1, invert: true, select: [0.5, 0.5, 0.5, 1] }) as never, 0).params as Params;
  assert.deepEqual([shifted.rotateHue, shifted.offset, shifted.invertMask, shifted.hueEnable], [270, -25.5, true, false]);
  // Every upgraded value is within the new definition's ranges.
  for (const d of EFFECT_INFO[KIND].params) {
    const v = q[d.id];
    if (d.type === 'number') assert.ok(typeof v === 'number' && v >= d.min && v <= d.max, `${d.id} ${v}`);
  }
  assert.ok(fromYuv(0.5, 0, 0).every((x) => near(x, 0.5, 1e-9)));
});
