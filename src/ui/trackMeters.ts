/**
 * Audio track meters (0.2.5): two bars at the right of each audio track's header with what the
 * track sends to the Master Bus now — after its Track FX, volume, mute and pan — as the mixer
 * measured it (`TrackTape`), so a muted track, or one another's solo silences, shows nothing.
 * Sample peaks (not true peak, not loudness): they fall at 24 dB/s; the line holds the highest for
 * two seconds; the lamp stays lit once the track went over full scale (the mix itself holds that;
 * the master's safety stage acts on the sum). A click resets the track's hold and lamp. View ›
 * Audio Track Meters hides them all, remembered on this computer; then nothing is measured.
 */

import type { App } from '../app.ts';
import { h } from './dom.ts';
import { theme } from './theme.ts';

const FALL_DB_PER_S = 24;
const HOLD_S = 2;

interface State { level: [number, number]; hold: [number, number]; heldAt: [number, number]; over: boolean; /** What was last drawn. */ shown: string }
const fresh = (): State => ({ level: [-Infinity, -Infinity], hold: [-Infinity, -Infinity], heldAt: [0, 0], over: false, shown: '' });
const text = (db: number) => (Number.isFinite(db) && db > -120 ? `${db.toFixed(1).replace('-', '−')} dB` : '−∞');

export class TrackMeters {
  private readonly app: App;
  private readonly headers: HTMLElement;
  private states = new Map<string, State>();
  private raf = 0;
  private last = 0;

  constructor(app: App, headers: HTMLElement) {
    this.app = app;
    this.headers = headers;
  }

  /** The meter of one track's header (created with the header; its levels are kept across redraws). */
  element(trackId: string): HTMLElement {
    const c = h('canvas', { class: 'track-meter', role: 'img', 'data-meter': trackId });
    c.addEventListener('pointerdown', (e) => e.stopPropagation());
    c.addEventListener('click', () => { this.states.set(trackId, fresh()); this.draw(); });
    const s = this.states.get(trackId);
    if (s) s.shown = '';
    this.wake();
    return c;
  }

  /** Runs while the project plays or something is still falling. */
  wake(): void {
    if (!this.raf && this.app.prefs.audioTrackMeters) this.raf = requestAnimationFrame(this.tick);
  }

  private tick = (): void => {
    this.raf = 0;
    const app = this.app;
    const now = performance.now();
    const dt = this.last ? Math.min(0.25, (now - this.last) / 1000) : 0;
    this.last = now;
    const got = app.player.trackLevels();
    let active = app.player.playing;
    const ids = new Set(app.project.tracks.filter((t) => t.type === 'audio').map((t) => t.id));
    for (const id of this.states.keys()) if (!ids.has(id)) this.states.delete(id);
    for (const id of ids) {
      const v = got?.get(id);
      let s = this.states.get(id);
      if (!s) { if (!v) continue; s = fresh(); this.states.set(id, s); }
      for (const ch of [0, 1] as const) {
        const db = v && v[ch] > 0 ? 20 * Math.log10(v[ch]) : -Infinity;
        s.level[ch] = Math.max(db, s.level[ch] - FALL_DB_PER_S * dt);
        if (db >= s.hold[ch] && db > -Infinity) { s.hold[ch] = db; s.heldAt[ch] = now; }
        else if (now - s.heldAt[ch] > HOLD_S * 1000) s.hold[ch] -= FALL_DB_PER_S * dt;
        if (v && v[ch] > 1) s.over = true;
        if (s.level[ch] > -120 || s.hold[ch] > -120) active = true;
      }
    }
    this.draw();
    if (active) this.raf = requestAnimationFrame(this.tick);
    else this.last = 0;
  };

  private draw(): void {
    const range = this.app.prefs.meterRange;
    const dpr = window.devicePixelRatio || 1;
    for (const c of this.headers.querySelectorAll<HTMLCanvasElement>('.track-meter')) {
      const s = this.states.get(c.dataset.meter!) ?? fresh();
      const w = c.clientWidth;
      const hh = c.clientHeight;
      if (!w || !hh) continue;
      const y = (db: number) => 4 + (Math.min(0, Math.max(-range, db)) / -range) * (hh - 4);
      const at = [0, 1].map((ch) => `${Math.round(y(s.level[ch]) * dpr)},${Math.round(y(s.hold[ch]) * dpr)}`).join('|');
      const shown = `${w}x${hh}@${dpr}|${range}|${at}|${s.over}|${theme.s.well}`;
      if (shown === s.shown) continue;
      s.shown = shown;
      const title = `Track meter: what the track sends to the Master Bus (after Track FX, volume and pan). Held peaks: left ${text(s.hold[0])}, right ${text(s.hold[1])}${s.over ? '; went over full scale' : ''}. Click to reset.`;
      c.title = title;
      c.setAttribute('aria-label', title);
      c.width = Math.round(w * dpr);
      c.height = Math.round(hh * dpr);
      const g = c.getContext('2d')!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const bar = Math.floor((w - 1) / 2);
      g.fillStyle = s.over ? '#ff4d4d' : theme.s.ruleSoft;
      g.fillRect(0, 0, w, 3);
      for (const ch of [0, 1] as const) {
        const x = ch * (bar + 1);
        g.fillStyle = theme.s.well;
        g.fillRect(x, 4, bar, hh - 4);
        const top = y(s.level[ch]);
        if (top < hh) {
          for (const [from, color] of [[-range, '#4a9a4a'], [-18, '#5cb85c'], [-6, '#e0b84c'], [-1, '#d9534f']] as const) {
            const b = Math.min(hh, y(from));
            if (top < b) { g.fillStyle = color; g.fillRect(x, top, bar, b - top); }
          }
        }
        if (s.hold[ch] > -range) { g.fillStyle = s.hold[ch] >= 0 ? theme.s.over : theme.s.text; g.fillRect(x, y(s.hold[ch]) - 1, bar, 1.5); }
      }
    }
  }
}
