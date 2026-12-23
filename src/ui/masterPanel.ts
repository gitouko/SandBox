/**
 * The Master Bus panel (0.2.4), docked beside the Video Preview: the
 * project's master faders, mute, Master FX, Pre/Post-FX fader placement,
 * master volume automation, and real stereo sample-peak meters.
 *
 * Faders are a static gain per channel (linear in the project, shown and
 * typed in dB; −∞ at the bottom, +12 dB at the top). Linked, a move shifts
 * both by the same dB, keeping their balance (`linkedGains`). Each gesture is
 * one undo step; double-clicking a fader returns it to 0 dB.
 *
 * Meters read what the player measured for the blocks now reaching the
 * speakers (`Player.levels`): the project's output after the Master Bus and
 * the safety stage, each channel's sample peak (not true peak, not loudness),
 * falling at 24 dB/s, with a held peak (2 s, then falling) and its value.
 * The overload lamp latches when a sample before the safety stage exceeded
 * full scale (an internal over, which a floating-point mix holds but a render
 * cannot); the amber lamp shows the safety stage changed samples. Clicking a
 * meter resets its holds and lamps. Monitor Mono and Dim act on playback only.
 */

import type { App } from '../app.ts';
import { setMaster } from '../core/edit.ts';
import { MASTER_MAX_DB, dbToLinear, linearToDb, linkedGains, masterGain } from '../core/master.ts';
import { addEnvelopePoint, ENVELOPE_INFO, removeEnvelopePoints, setEnvelopeInterp, type TrackEnvelope } from '../core/envelopes.ts';
import { INTERPS, type Interp } from '../core/anim.ts';
import { formatRuler, parseRuler } from '../core/timing.ts';
import { dbField, h, icon, iconButton, type NumberControl } from './dom.ts';
import { theme } from './theme.ts';
import { modal } from './dialogs.ts';

/** The faders' scale: position 0 is −∞, (0, 1] spans −60 … +12 dB. */
const FADER_FLOOR = -60;
const posOfDb = (db: number): number => (db <= FADER_FLOOR || !Number.isFinite(db) ? 0 : Math.min(1, (db - FADER_FLOOR) / (MASTER_MAX_DB - FADER_FLOOR)));
const dbOfPos = (pos: number): number => (pos <= 0.002 ? -Infinity : FADER_FLOOR + pos * (MASTER_MAX_DB - FADER_FLOOR));
/** Meter fall and peak hold. */
const FALL_DB_PER_S = 24;
const HOLD_S = 2;

interface MeterState { level: number; hold: number; heldAt: number; over: boolean; limited: boolean }
const freshMeter = (): MeterState => ({ level: -Infinity, hold: -Infinity, heldAt: 0, over: false, limited: false });

export class MasterPanel {
  readonly el: HTMLElement;
  private readonly app: App;
  private faders: HTMLElement[] = [];
  private thumbs: HTMLElement[] = [];
  private fields: NumberControl[] = [];
  private canvas: HTMLCanvasElement;
  private readouts: HTMLElement[];
  private buttons: Record<'fx' | 'bypass' | 'mute' | 'pre' | 'auto' | 'link' | 'mono' | 'dim', HTMLButtonElement>;
  private status: HTMLElement;
  private meters: [MeterState, MeterState] = [freshMeter(), freshMeter()];
  private last = 0;
  private raf = 0;
  private drag: { ch: number; start: [number, number]; y0: number; pos0: number } | null = null;
  /** Opens the Master Audio FX chain. */
  onFx: (() => void) | null = null;
  onClose: (() => void) | null = null;

  constructor(app: App) {
    this.app = app;
    const toggle = (name: string, label: string, title: string, run: () => void) => {
      const b = h('button', { type: 'button', class: 'master-toggle', title, 'aria-label': title, 'aria-pressed': 'false', onclick: run }, name ? icon(name, 14) : label);
      if (name && label) b.append(h('span', {}, label));
      return b;
    };
    this.buttons = {
      fx: toggle('fx', '', 'Master Audio FX…', () => this.onFx?.()),
      bypass: toggle('fxOff', '', 'Bypass the Master FX chain (each effect keeps its own bypass)', () => this.edit('Bypass Master FX', { bypassFx: !app.project.master?.bypassFx })),
      mute: toggle('', 'M', 'Mute the master (the project\'s output, renders too)', () => this.edit(app.project.master?.mute ? 'Unmute master' : 'Mute master', { mute: !app.project.master?.mute })),
      pre: toggle('', 'Post', 'Faders after the Master FX (Post FX) or before them (Pre FX): click to switch', () => this.edit('Master fader placement', { fader: app.project.master?.fader === 'pre' ? undefined : 'pre' })),
      auto: toggle('', 'A', 'Master volume automation…', () => this.automationDialog()),
      link: toggle('link', '', 'Link the faders: they move together, keeping their balance', () => app.setPref('faderLink', !app.prefs.faderLink)),
      mono: toggle('', 'Mono', 'Monitor in mono (playback only, never rendered)', () => app.setPref('monitorMono', !app.prefs.monitorMono)),
      dim: toggle('', 'Dim', 'Dim the monitoring (playback only, never rendered); right-click to set the amount', () => app.setPref('monitorDim', !app.prefs.monitorDim)),
    };
    this.buttons.dim.addEventListener('contextmenu', (e) => { e.preventDefault(); this.dimDialog(); });
    this.canvas = h('canvas', { class: 'master-meter', 'aria-label': 'Master output peak meters (click to reset the peak holds and overload lamps)', role: 'img' });
    this.canvas.addEventListener('click', () => this.resetMeters());
    this.readouts = [h('span', { class: 'master-readout', title: 'Left: held sample peak (dBFS)' }), h('span', { class: 'master-readout', title: 'Right: held sample peak (dBFS)' })];
    const strip = h('div', { class: 'master-strip' });
    for (let ch = 0; ch < 2; ch++) {
      const thumb = h('div', { class: 'master-thumb', 'aria-hidden': 'true' });
      const fader = h('div', { class: 'master-fader', role: 'slider', tabindex: '0', 'aria-label': ch ? 'Master right fader' : 'Master left fader', 'aria-valuemin': '-inf', 'aria-valuemax': String(MASTER_MAX_DB) }, h('div', { class: 'master-groove' }), thumb);
      this.fader(fader, ch);
      this.faders.push(fader);
      this.thumbs.push(thumb);
      this.fields.push(dbField(ch ? 'R' : 'L', 1, dbToLinear(MASTER_MAX_DB), (v, final) => this.setChannel(ch, v, final), () => this.app.cancel(), ch ? 'Right master gain (dB; −inf is silence)' : 'Left master gain (dB; −inf is silence)'));
    }
    strip.append(this.faders[0], this.faders[1], this.canvas);
    this.status = h('div', { class: 'master-status', 'aria-live': 'off' });
    this.el = h('section', { class: 'master panel', 'aria-label': 'Master Bus' },
      h('header', { class: 'panel-title master-title' }, h('span', {}, 'Master'), h('span', { class: 'spacer' }), iconButton('close', 'Hide the Master Bus (it stays active; View › Master Bus shows it)', () => this.onClose?.())),
      h('div', { class: 'master-buttons' }, this.buttons.fx, this.buttons.bypass, this.buttons.mute, this.buttons.pre, this.buttons.auto),
      h('div', { class: 'master-readouts' }, ...this.readouts),
      strip,
      h('div', { class: 'master-fields' }, this.fields[0].el, this.fields[1].el),
      h('div', { class: 'master-buttons' }, this.buttons.link, this.buttons.mono, this.buttons.dim),
      this.status,
    );
    new ResizeObserver(() => this.draw()).observe(this.canvas);
  }

  private edit(label: string, patch: Parameters<typeof setMaster>[1]): void {
    this.app.edit(label, (p) => setMaster(p, patch));
  }

  /** A typed gain for one channel; linked, the other follows by the same dB. */
  private setChannel(ch: number, v: number, final: boolean): void {
    const g = masterGain(this.app.project.master);
    let next: [number, number];
    if (this.app.prefs.faderLink && g[0] > 0 && g[1] > 0 && v > 0) next = linkedGains(g, linearToDb(v) - linearToDb(g[ch]));
    else if (this.app.prefs.faderLink && g[0] === g[1]) next = [v, v];
    else next = ch ? [g[0], v] : [v, g[1]];
    if (!final) return;
    this.edit('Master gain', { gain: next });
  }

  private fader(el: HTMLElement, ch: number): void {
    const posAt = (y: number) => { const r = el.getBoundingClientRect(); return Math.min(1, Math.max(0, 1 - (y - r.top - 6) / Math.max(1, r.height - 12))); };
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.app.history.inTransaction) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      const start = masterGain(this.app.project.master);
      const onThumb = (e.target as HTMLElement).classList.contains('master-thumb');
      // A click on the groove jumps there; dragging the thumb moves from where it is.
      this.drag = { ch, start, y0: e.clientY, pos0: onThumb ? posOfDb(linearToDb(start[ch])) : posAt(e.clientY) };
      this.app.begin();
      this.moveTo(this.drag.pos0);
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.drag || this.drag.ch !== ch) return;
      const r = el.getBoundingClientRect();
      const pos = Math.min(1, Math.max(0, this.drag.pos0 - ((e.clientY - this.drag.y0) * (e.shiftKey ? 0.1 : 1)) / Math.max(1, r.height - 12)));
      this.moveTo(pos);
    });
    const end = (cancel: boolean) => {
      if (!this.drag || this.drag.ch !== ch) return;
      this.drag = null;
      if (cancel) this.app.cancel(); else this.app.end('Master gain');
    };
    el.addEventListener('pointerup', () => end(false));
    el.addEventListener('lostpointercapture', () => end(false));
    el.addEventListener('pointercancel', () => end(true));
    el.addEventListener('dblclick', () => {
      const g = masterGain(this.app.project.master);
      this.edit('Master gain to 0 dB', { gain: this.app.prefs.faderLink ? [1, 1] : ch ? [g[0], 1] : [1, g[1]] });
    });
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      e.stopPropagation();
      const g = masterGain(this.app.project.master);
      const db = linearToDb(g[ch]);
      const step = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 0.1 : 1);
      const to = Number.isFinite(db) ? Math.min(MASTER_MAX_DB, db + step) : step > 0 ? FADER_FLOOR : -Infinity;
      this.setChannel(ch, dbToLinear(to), true);
    });
  }

  private moveTo(pos: number): void {
    const d = this.drag!;
    const db = dbOfPos(pos);
    const startDb = linearToDb(d.start[d.ch]);
    let next: [number, number];
    if (this.app.prefs.faderLink) next = Number.isFinite(db) && Number.isFinite(startDb) ? linkedGains(d.start, db - startDb) : db === -Infinity ? [0, 0] : linkedGains([0, 0], db - FADER_FLOOR);
    else next = d.ch ? [d.start[0], dbToLinear(db)] : [dbToLinear(db), d.start[1]];
    this.app.update(setMaster(this.app.history.present, { gain: next }));
  }

  private resetMeters(): void {
    this.meters = [freshMeter(), freshMeter()];
    this.draw();
  }

  render(): void {
    if (this.el.hidden) { cancelAnimationFrame(this.raf); this.raf = 0; return; }
    const p = this.app.project;
    const m = p.master;
    const g = masterGain(m);
    const pr = this.app.prefs;
    const on = (b: HTMLButtonElement, v: boolean) => { b.classList.toggle('on', v); b.setAttribute('aria-pressed', String(v)); };
    const fx = m?.effects?.length ?? 0;
    on(this.buttons.fx, fx > 0);
    this.buttons.fx.title = `Master Audio FX${fx ? `: ${m!.effects!.filter((f) => !f.bypass).length} active of ${fx}` : ''}…`;
    on(this.buttons.bypass, !!m?.bypassFx);
    this.buttons.bypass.disabled = !fx;
    on(this.buttons.mute, !!m?.mute);
    on(this.buttons.pre, m?.fader === 'pre');
    this.buttons.pre.textContent = m?.fader === 'pre' ? 'Pre' : 'Post';
    on(this.buttons.auto, !!m?.volume);
    on(this.buttons.link, pr.faderLink);
    on(this.buttons.mono, pr.monitorMono);
    on(this.buttons.dim, pr.monitorDim);
    this.buttons.dim.title = `Dim the monitoring by ${pr.dimDb} dB (playback only, never rendered); right-click to set the amount`;
    for (let ch = 0; ch < 2; ch++) {
      const db = linearToDb(g[ch]);
      this.thumbs[ch].style.bottom = `calc(${posOfDb(db) * 100}% - ${posOfDb(db) * 12}px)`;
      this.faders[ch].setAttribute('aria-valuenow', Number.isFinite(db) ? db.toFixed(1) : '-inf');
      this.faders[ch].setAttribute('aria-valuetext', Number.isFinite(db) ? `${db.toFixed(1)} dB` : 'minus infinity');
      if (!this.drag) this.fields[ch].set(g[ch]);
    }
    if (!this.raf) this.tick();
  }

  private tick = (): void => {
    this.raf = 0;
    if (this.el.hidden) return;
    const now = performance.now();
    const dt = this.last ? Math.min(0.25, (now - this.last) / 1000) : 0;
    this.last = now;
    const lv = this.app.player.levels();
    let active = this.app.player.playing;
    for (let ch = 0; ch < 2; ch++) {
      const s = this.meters[ch];
      const fresh = lv ? 20 * Math.log10(Math.max(1e-12, lv.out[ch])) : -Infinity;
      s.level = Math.max(fresh, s.level - FALL_DB_PER_S * dt);
      if (fresh >= s.hold) { s.hold = fresh; s.heldAt = now; }
      else if (now - s.heldAt > HOLD_S * 1000) s.hold -= FALL_DB_PER_S * dt;
      if (lv && lv.pre[ch] > 1) s.over = true;
      if (lv && lv.limited > 0 && lv.pre[ch] > 0.891) s.limited = true;
      if (s.level > -120 || s.hold > -120) active = true;
    }
    this.draw();
    if (lv && lv.limited) this.status.textContent = `Safety stage: ${lv.limited} samples limited`;
    else if (!this.app.player.playing) this.status.textContent = '';
    if (active) this.raf = requestAnimationFrame(this.tick);
    else this.last = 0;
  };

  private draw(): void {
    const c = this.canvas;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(c.clientWidth * dpr));
    const hgt = Math.max(1, Math.round(c.clientHeight * dpr));
    if (c.width !== w || c.height !== hgt) { c.width = w; c.height = hgt; }
    const g = c.getContext('2d');
    if (!g) return;
    const range = this.app.prefs.meterRange;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cw = c.clientWidth;
    const ch = c.clientHeight;
    g.clearRect(0, 0, cw, ch);
    const lamp = 6;
    const top = lamp + 3;
    const scaleW = 22;
    const barW = Math.max(4, (cw - scaleW - 6) / 2);
    const y = (db: number) => top + (Math.min(0, Math.max(-range, db)) / -range) * (ch - top - 2);
    g.font = '9px ui-monospace, monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const step = range > 60 ? 12 : 6;
    for (let db = 0; db >= -range; db -= step) {
      g.fillStyle = theme.s.mid;
      g.fillText(String(db), barW + scaleW / 2 + 2, y(db));
      g.fillStyle = theme.s.line;
      g.fillRect(0, y(db), barW, 1);
      g.fillRect(barW + scaleW + 4, y(db), barW, 1);
    }
    for (let k = 0; k < 2; k++) {
      const x = k ? barW + scaleW + 4 : 0;
      const s = this.meters[k];
      g.fillStyle = theme.s.well;
      g.fillRect(x, top, barW, ch - top - 2);
      if (s.level > -range) {
        const yy = y(s.level);
        const grad = g.createLinearGradient(0, y(0), 0, y(-range));
        grad.addColorStop(0, '#d9534f');
        grad.addColorStop(0.1, '#e0b84c');
        grad.addColorStop(0.25, '#5cb85c');
        grad.addColorStop(1, '#3d7a3d');
        g.fillStyle = grad;
        g.fillRect(x, yy, barW, ch - 2 - yy);
      }
      if (s.hold > -range) {
        g.fillStyle = s.hold >= 0 ? theme.s.over : theme.s.text;
        g.fillRect(x, y(s.hold) - 1, barW, 2);
      }
      // Lamps: red, an internal over before the safety stage; amber, the safety stage acted.
      g.fillStyle = s.over ? '#ff4d4d' : s.limited ? theme.s.caution : theme.s.ruleSoft;
      g.fillRect(x, 0, barW, lamp);
      this.readouts[k].textContent = Number.isFinite(s.hold) && s.hold > -120 ? s.hold.toFixed(1) : '-inf';
      this.readouts[k].classList.toggle('over', s.over);
    }
  }

  private dimDialog(): void {
    const field = dbField('Dim by', 10 ** (this.app.prefs.dimDb / 20), 1, (v, final) => { if (final) this.app.setPref('dimDb', Math.max(-60, Math.min(0, linearToDb(v) === -Infinity ? -60 : linearToDb(v)))); }, undefined, 'How much Dim lowers the monitoring (playback only)');
    const d = modal('Dim Output', h('div', {}, h('p', { class: 'hint' }, 'Dim lowers what you hear while it is on. The project\'s mix, its meters and renders are not changed.'), field.el));
    d.footer.append(h('button', { type: 'button', class: 'primary', onclick: () => d.close() }, 'Close'));
  }

  /** Master volume automation: its points in project time, typed exactly (VEGAS's 0 … +6 dB envelope). */
  private automationDialog(): void {
    const app = this.app;
    const body = h('div', { class: 'master-auto' });
    const env = (): TrackEnvelope | undefined => app.project.master?.volume;
    const write = (label: string, f: (e: TrackEnvelope) => TrackEnvelope | null) => {
      app.edit(label, (p) => {
        const cur = p.master?.volume ?? { kind: 'volume' as const, points: [] };
        const next = f(cur);
        return setMaster(p, { volume: next && next.points.length ? next : undefined });
      });
      render();
    };
    const info = ENVELOPE_INFO.volume;
    const render = () => {
      const e = env();
      const rows = (e?.points ?? []).map((pt, i) => {
        const time = h('input', { type: 'text', value: formatRuler(pt.time, app.project.settings), 'aria-label': `Point ${i + 1} time`, class: 'auto-time' }) as HTMLInputElement;
        time.addEventListener('change', () => {
          const t = parseRuler(time.value, app.project.settings);
          if (t === null || t < 0) { time.value = formatRuler(pt.time, app.project.settings); return; }
          write('Move automation point', (x) => ({ ...x, points: x.points.map((q, j) => (j === i ? { ...q, time: t } : q)).sort((a, b) => a.time - b.time) }));
        });
        const value = dbField(`Point ${i + 1} level`, pt.value, info.max, (v, final) => { if (final) write('Set automation point', (x) => ({ ...x, points: x.points.map((q, j) => (j === i ? { ...q, value: Math.min(info.max, v) } : q)) })); });
        const curve = h('select', { 'aria-label': `Point ${i + 1} curve` }, ...INTERPS.map((k) => h('option', { value: k, selected: k === pt.interp }, k))) as HTMLSelectElement;
        curve.addEventListener('change', () => write('Automation curve', (x) => setEnvelopeInterp(x, new Set([pt.time]), curve.value as Interp)));
        return h('div', { class: 'auto-row' }, time, value.el, curve, iconButton('trash', `Delete point ${i + 1}`, () => write('Delete automation point', (x) => removeEnvelopePoints(x, new Set([pt.time])))));
      });
      body.replaceChildren(
        h('p', { class: 'hint' }, 'The master\'s volume over project time, on top of the faders (each point 0 … +6 dB; the faders\' gain multiplies it). Points apply per sample with their curves; before the first and after the last the level holds.'),
        ...rows,
        h('div', { class: 'auto-tools' },
          h('button', { type: 'button', onclick: () => write('Add automation point', (x) => addEnvelopePoint(x, app.time)) }, 'Add point at cursor'),
          h('button', { type: 'button', disabled: !e, onclick: () => write('Remove master automation', () => null) }, 'Remove automation')),
      );
    };
    const d = modal('Master Volume Automation', body);
    d.footer.append(h('button', { type: 'button', class: 'primary', onclick: () => d.close() }, 'Close'));
    render();
  }
}
