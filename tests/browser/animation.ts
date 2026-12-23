/**
 * Every setting of every video effect with keyframes, as it is drawn (0.3.4): before a key that
 * changes it the picture is the one setting's, from the key on the other's, and halfway between two
 * keys the one of the value there, to the pixel. Settings that need others to show are tried with the
 * effect's presets and with those of `BESIDE`.
 */
import { Compositor, type LayerInput } from '../../src/render/compositor.ts';
import { EFFECT_INFO, animateEffectParam, createEffect, effectAt, effectParams, setEffectParamsAt, type Effect, type EffectKind } from '../../src/core/effects.ts';
import { companions, linkedParams } from '../../src/core/effects025Info.ts';
import { componentById } from '../../src/core/components.ts';
import { animatable, holds, paramsAt, type ParamDef, type ParamValue, type Params } from '../../src/core/params.ts';
import { flickerFrames } from '../../src/core/effects026.ts';
import { BESIDE } from './animationBeside.ts';
import { cubeText } from './animationLut.ts';
import { TICKS_PER_SECOND as S } from '../../src/core/time.ts';

const [W, H] = [160, 90];
const picture = (() => {
  const c = new OffscreenCanvas(W, H);
  const g = c.getContext('2d')!;
  const gr = g.createLinearGradient(0, 0, W, H);
  gr.addColorStop(0, '#e04020'); gr.addColorStop(0.5, '#f0d060'); gr.addColorStop(1, '#101830');
  g.fillStyle = gr;
  g.fillRect(0, 0, W, H);
  for (let i = 0; i < 40; i++) { g.fillStyle = `hsl(${(i * 47) % 360} 80% ${20 + i * 1.6}%)`; g.beginPath(); g.arc((i * 53) % W, (i * 31) % H, 3 + (i % 11), 0, 7); g.fill(); }
  g.fillStyle = '#fff'; g.fillRect(20, 20, 30, 18); g.fillStyle = '#000'; g.fillRect(100, 50, 26, 26);
  g.fillStyle = '#808080'; g.fillRect(60, 5, 20, 12);
  // Dark pure blues: what a composite signal has least room for.
  for (let i = 0; i < 20; i++) { g.fillStyle = `rgb(0 0 ${30 + i * 4})`; g.fillRect(82 + i, 5, 1, 12); }
  // Some of it seen through.
  g.clearRect(140, 0, 20, 14);
  return c;
})();
const comp = new Compositor(new OffscreenCanvas(16, 16) as unknown as HTMLCanvasElement);
const clock = (t: number) => ({ since: t, ruler: t, fps: 30 });
/** What Flicker Control mixes in: pictures like the one drawn, darker the further away (`frame.ts` decodes them). */
const paler = [1, 2, 3, 4, 5].map((n) => { const c = new OffscreenCanvas(W, H); const g = c.getContext('2d')!; g.filter = `brightness(${1 - n * 0.15})`; g.drawImage(picture, 0, 0); return c; });
function around(fx: Effect): { fx: Effect; more: object } {
  const q = fx.params as unknown as Params;
  if (fx.kind !== 'flicker-control' || q.mode !== 'reduction') return { fx, more: {} };
  const want = flickerFrames(Number(q.window), Number(q.sensitivity));
  const layers = want.slice(1).map((n) => layerOf(paler[Math.min(5, Math.abs(n.offset)) - 1], `n${n.offset}`, [], {}));
  return { fx: { ...fx, params: { ...q, weights: want.map((n) => n.weight) } } as unknown as Effect, more: { around: { [fx.id]: { at: 'post', layers } } } };
}
const layerOf = (c: OffscreenCanvas, key: string, effects: Effect[], more: object): LayerInput =>
  ({ key, version: '1', source: () => c, srcSize: [W, H], orientation: 0, placement: { m: [1, 0, 0, 1, 0, 0], clip: [0, 0, W, H], limits: [0, 0, W, H], scale: [1, 1] }, pre: [], effects, opacity: 1, mode: 'over', weight: 1, ...more }) as unknown as LayerInput;
function draw(fx: Effect, t: number): Uint8ClampedArray {
  const shown = around(effectAt(fx, t, clock(t)));
  const layer = layerOf(picture, 'a', [shown.fx], shown.more);
  comp.render([{ opacity: 1, layers: [layer] }], [W, H], 1, { capture: true, transparent: true });
  return new Uint8ClampedArray(comp.captured!.data);
}
const worst = (a: Uint8ClampedArray, b: Uint8ClampedArray) => { let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; };

/** Values unlike `a` for a setting. */
function others(d: ParamDef, a: ParamValue): ParamValue[] {
  switch (d.type) {
    case 'number': return [0.7, 0.25, 0.95, 0.05, 0.5].map((x) => { const v = d.min + (d.max - d.min) * x; return d.steps ? Math.round(v) : v; }).concat([(a as number) + (37 % ((d.max - d.min) / 3)), (a as number) * 1.31 + (d.max - d.min) * 0.013, (a as number) * 1.5 + (d.max - d.min) * 0.02, (a as number) * 0.6].map((v) => Math.min(d.max, Math.max(d.min, d.steps ? Math.round(v) : v)))).filter((v) => v !== a);
    case 'vector': return [0.7, 0.25, 0.45].map((x) => d.components.map((c, i) => c.min + (c.max - c.min) * (i % 2 ? 1 - x : x)));
    case 'color': return [[0.1, 0.8, 0.9, 1], [1, 0, 1, 1], [0.5, 0.5, 0.5, 1]];
    case 'bool': return [!a];
    case 'choice': return d.options.map((o) => o.value).filter((v) => v !== a);
    case 'text': return ['12:34', 'x'];
    case 'curve': { const v = a as number[]; return [v.map((x, i) => (i % d.stride === 1 ? d.y[0] + d.y[1] - x : i % d.stride === 3 || i % d.stride === 5 ? -x : x)), v.map((x, i) => (i % d.stride === 1 ? d.y[0] + (d.y[1] - d.y[0]) * (0.3 + 0.4 * (x - d.y[0]) / (d.y[1] - d.y[0])) : x)), v.map((x, i) => (i % d.stride === 1 ? d.y[0] + (d.y[1] - d.y[0]) * (0.75 + 0.2 * Math.sin(i)) : x))]; }
    case 'mesh': return [(a as number[]).map((v, i) => v + 0.04 * Math.sin(i * 1.7))];
    case 'path': return [[-0.3, -0.3, 0, 0, 0, 0, 0.35, -0.2, 0, 0, 0, 0, 0.1, 0.35, 0, 0, 0, 0, -0.45, 0.1, 0, 0, 0, 0]];
    case 'lut': return [cubeText(1)];
    default: return [];
  }
}
const drawnPath = [-0.45, -0.4, 0, 0, 0, 0, 0.4, -0.45, 0, 0, 0, 0, 0.45, 0.4, 0, 0, 0, 0, -0.4, 0.45, 0, 0, 0, 0];


const lines: string[] = [];
const wrong: string[] = [];
const unseen: string[] = [];
let seen = 0;
const only = new URLSearchParams(location.search).get('only')?.split(',').filter(Boolean);
for (const kind of Object.keys(EFFECT_INFO) as EffectKind[]) {
  if (only?.length && !only.includes(kind)) continue;
  const info = EFFECT_INFO[kind] as { params: ParamDef[]; defaults: Params };
  const presets = (componentById(kind)?.presets ?? []).map((p) => p.params as Params);
  for (const d of info.params) {
    if (!animatable(d)) continue;
    const name = `${kind} ${d.id}`;
    const beside = [...(BESIDE[name] ?? []), ...(BESIDE[kind] ?? [])];
    const on = Object.fromEntries(info.params.filter((x) => x.type === 'bool').map((x) => [x.id, true]));
    const contexts = [...beside, {}, ...presets.slice(0, 5), on].map((q): Params => ({ ...info.defaults, ...q }));
    let done = false;
    for (const [time, base] of [2, 2.37, 3.1, 4.43].flatMap((x) => contexts.map((c) => [x, c] as const))) {
      const a = d.type === 'path' ? drawnPath : base[d.id];
      const make = (v: ParamValue) => createEffect(kind, { ...base, [d.id]: v } as never);
      const T = Math.round(time * 30) * (S / 30);
      const still = [draw(make(a), T - 1), draw(make(a), T)];
      for (const b of others(d, a)) {
        // As the editor writes it, what follows the setting included.
        const patch = linkedParams(kind, effectParams(make(a), 0) as unknown as Params, { [d.id]: b }, W, H);
        const other = createEffect(kind, { ...base, [d.id]: a, ...patch } as never);
        if (worst(draw(other, T), still[1]) < 3) continue;
        const begun = [d.id, ...companions(kind, d.id)].reduce((fx, id) => animateEffectParam(fx, id, 0), make(a));
        const changed = setEffectParamsAt(begun, T, patch as never);
        const keys = (interp: 'hold' | 'linear') => ({ ...changed, anim: Object.fromEntries(Object.entries(changed.anim!).map(([id, list]) => [id, list.map((k) => (k.time < T ? { ...k, interp } : k))])) }) as Effect;
        const held = keys('hold');
        const before = worst(draw(held, T - 1), still[0]);
        const after = worst(draw(held, T), draw(other, T));
        if (before > 0 || after > 0) wrong.push(`${name}: ${before} levels off before its key, ${after} after`);
        if (!holds(d)) {
          const way = keys('linear');
          const now = paramsAt(way.params as unknown as Params, way.anim, T / 2);
          const mid = now[d.id];
          const off = worst(draw(way, T / 2), draw(createEffect(kind, now as never), T / 2));
          if (off > 0) wrong.push(`${name}: ${off} levels off halfway`);
          if (JSON.stringify(mid) === JSON.stringify(a)) wrong.push(`${name}: does not move`);
        }
        done = true;
        break;
      }
      if (done) break;
    }
    if (done) seen++; else unseen.push(name);
  }
}
lines.push(`${seen} settings seen changing at their keys, as the still effect draws them`);
if (unseen.length) lines.push(`not seen with anything tried (${unseen.length}): ${unseen.join(', ')}`);
if (wrong.length) lines.push(`WRONG (${wrong.length}):`, ...wrong);
document.getElementById('out')!.textContent = lines.join('\n');
document.title = wrong.length || unseen.length ? 'FAIL' : 'PASS';
