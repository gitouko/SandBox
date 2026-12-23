/**
 * The toolbar along the bottom of the timeline, as in VEGAS: the Edit and
 * Selection tools (0.3.3) first, transport, editing commands, the editing
 * switches (snapping, automatic crossfades, Auto Ripple with its mode, Ignore
 * Event Grouping, Bypass All Audio FX), and typed fields for the cursor and
 * the time selection. The timeline zoom controls sit under the track headers.
 */

import type { App } from '../app.ts';
import { projectEnd } from '../core/model.ts';
import { RIPPLE_SCOPES } from '../core/ripple.ts';
import { formatRuler, parseRuler } from '../core/timing.ts';
import { framesToTicks, longestFrame, ticksToFrames, type Ticks } from '../core/time.ts';
import { h, icon, iconButton, numberControl, type NumberControl } from './dom.ts';
import { stepButton } from './stepButton.ts';
import { showMenu } from './menu.ts';
import type { TimelineTool } from './timeline.ts';

/** The timeline's tools, as the toolbar shows and changes them. */
export interface TimelineToolHost {
  readonly timelineTool: TimelineTool;
  readonly selectAdd: boolean;
  readonly rangeTaps: boolean;
  readonly rangeStarted: boolean;
  setTimelineTool(tool: TimelineTool): void;
  setSelectAdd(on: boolean): void;
  setRangeTaps(on: boolean): void;
  clearSelection(): void;
  newRangeStart(): void;
}

export class TimelineBar {
  readonly el: HTMLElement;
  private readonly app: App;
  private readonly playBtn: HTMLButtonElement;
  private readonly stopBtn: HTMLButtonElement;
  private readonly switches: [HTMLButtonElement, () => boolean][] = [];
  private readonly cursor: NumberControl;
  private readonly selStart: NumberControl;
  private readonly selEnd: NumberControl;
  private readonly selLength: NumberControl;
  private readonly tools: TimelineToolHost;
  private readonly toolBtns: [HTMLButtonElement, TimelineTool][] = [];
  private readonly selectBtn: HTMLButtonElement;
  private readonly selectCount: HTMLElement;
  private readonly transport: HTMLElement;
  private readonly selectGroup: HTMLElement;
  private readonly rangeBtn: HTMLButtonElement;
  private readonly addBtn: HTMLButtonElement;
  private readonly restartBtn: HTMLButtonElement;
  private readonly selectHint: HTMLElement;
  private selectSig = '';

  constructor(app: App, zoom: HTMLElement, hooks: { toggleCrossfades: () => void; trim: (edge: 'start' | 'end') => void; pitch: () => void; tools: TimelineToolHost }) {
    this.app = app;
    const tools = hooks.tools;
    this.tools = tools;
    // Labelled text buttons, the same at every control size and with or without a mouse: no tooltip needed.
    const textBtn = (label: string, title: string, run: () => void, cls = '') => {
      const b = h('button', { type: 'button', class: cls, title }, label);
      b.addEventListener('click', (e) => { e.preventDefault(); run(); });
      return b;
    };
    const toolBtn = (tool: TimelineTool, iconName: string, label: string, title: string, extra?: HTMLElement) => {
      const b = h('button', { type: 'button', class: 'tool-btn toggle-btn', title }, icon(iconName), h('span', { class: 'btn-label' }, label), extra ?? null);
      b.addEventListener('click', (e) => { e.preventDefault(); tools.setTimelineTool(tool); });
      this.toolBtns.push([b, tool]);
      return b;
    };
    this.selectCount = h('span', { class: 'select-count', hidden: true });
    const editBtn = toolBtn('edit', 'editTool', 'Edit', 'Edit Tool: move, trim, fade and change events (a finger on empty rows or an unselected event scrolls)');
    this.selectBtn = toolBtn('select', 'select', 'Select', 'Selection Tool: tap events to add or remove them, or drag a box across them; nothing is moved or trimmed. Two fingers scroll and zoom', this.selectCount);
    this.rangeBtn = textBtn('Range', 'Range: tap a first and a last event; everything between them is selected, on their tracks and those between (Shift+click)', () => tools.setRangeTaps(!tools.rangeTaps), 'toggle-btn');
    this.addBtn = textBtn('Add', 'Add: a box or a range adds to the selection (Ctrl+drag, Ctrl+Shift+click); off, it replaces it', () => tools.setSelectAdd(!tools.selectAdd), 'toggle-btn');
    this.restartBtn = textBtn('New start', 'Range: the next tap is a new first event', () => tools.newRangeStart());
    this.selectHint = h('span', { class: 'select-hint', 'aria-live': 'polite' });
    this.selectGroup = h('span', { class: 'select-tool', role: 'group', 'aria-label': 'Selection Tool options', hidden: true },
      this.rangeBtn,
      this.addBtn,
      textBtn('All', 'Select all events (Ctrl+A)', () => app.selectAll()),
      textBtn('Clear', 'Select no events (the time selection stays)', () => tools.clearSelection()),
      this.restartBtn,
      this.selectHint);
    const toggle = (name: string, label: string, on: () => boolean, run: () => void) => {
      const b = iconButton(name, label, run);
      b.classList.add('toggle-btn');
      this.switches.push([b, on]);
      return b;
    };
    const pr = () => app.prefs;
    this.playBtn = iconButton('play', 'Play (Space)', () => app.player.toggle());
    this.stopBtn = iconButton('stop', 'Stop: back to where playback started', () => app.stopPlayback());
    const ripple = toggle('ripple', 'Auto Ripple (Ctrl+L): deletes, cuts, pastes, trims and moves ripple what follows', () => pr().autoRipple, () => app.setPref('autoRipple', !pr().autoRipple));
    const rippleMode = h('button', { type: 'button', class: 'icon-btn drop-btn', title: 'Auto Ripple mode', 'aria-label': 'Auto Ripple mode', 'aria-haspopup': 'true' }, '▾');
    rippleMode.addEventListener('click', () => {
      const r = rippleMode.getBoundingClientRect();
      showMenu(r.left, r.top, RIPPLE_SCOPES.map((s) => ({ label: s.label, checked: pr().rippleScope === s.value, run: () => { app.setPref('rippleScope', s.value); if (!pr().autoRipple) app.setPref('autoRipple', true); } })), rippleMode);
    });

    const time = (label: string, title: string, onInput: (t: Ticks) => void, min = 0): NumberControl => {
      const s = () => app.project.settings;
      const c = numberControl(label, 0, {
        step: 1, min, title,
        format: (frames) => formatRuler(framesToTicks(frames, s().rate), s()),
        parse: (text) => { const t = parseRuler(text, s()); return t === null ? null : ticksToFrames(t, s().rate); },
        onInput: (frames, final) => { if (final) onInput(framesToTicks(frames, s().rate)); },
      });
      c.el.classList.add('time-field');
      return c;
    };
    const ft = () => longestFrame(app.project.settings.rate);
    const sel = () => app.timeSelection ?? [app.time, app.time];
    this.cursor = time('Cursor', 'Cursor position (type a time to go there)', (t) => app.seek(t));
    this.selStart = time('Start', 'Start of the time selection', (t) => { const [, b] = sel(); app.setTimeSelection([t, Math.max(b, t + ft())]); });
    this.selEnd = time('End', 'End of the time selection', (t) => { const [a] = sel(); app.setTimeSelection([Math.min(a, t - ft()), t]); });
    this.selLength = time('Length', 'Length of the time selection', (t) => { const [a] = sel(); app.setTimeSelection([a, a + Math.max(ft(), t)]); }, 1);

    const sep = () => h('span', { class: 'sep' });
    // Labelled on touch screens (no tooltips there): the way to the pitch without = and − keys.
    const pitchBtn = iconButton('pitch', 'Event Pitch…: the selected audio events\' own pitch, by steps or a typed value', () => hooks.pitch());
    pitchBtn.classList.add('pitch-btn');
    pitchBtn.append(h('span', { class: 'btn-label' }, 'Pitch'));
    this.transport = h('span', { class: 'tl-transport' },
      toggle('loop', 'Loop Playback of the time selection (Q)', () => app.loopPlayback, () => app.setLoopPlayback(!app.loopPlayback)),
      // A seek while playing (or starting) restarts from there; only a stopped player needs starting.
      iconButton('playStart', 'Play from Start', () => { app.seek(0); if (!app.player.active) void app.player.play(); }),
      this.playBtn,
      this.stopBtn,
      iconButton('start', 'Go to Start (Home)', () => app.seek(0)),
      iconButton('end', 'Go to End (End)', () => app.seek(projectEnd(app.project))),
      stepButton(app, -1, 'Previous Frame (Left)'),
      stepButton(app, 1, 'Next Frame (Right)'),
      sep());
    this.el = h('div', { class: 'timeline-bar', role: 'toolbar', 'aria-label': 'Timeline toolbar' },
      h('div', { class: 'timeline-bar-left' }, zoom),
      h('div', { class: 'timeline-bar-main' },
        h('span', { class: 'tool-pick', role: 'group', 'aria-label': 'Timeline tool' }, editBtn, this.selectBtn),
        this.selectGroup,
        sep(),
        this.transport,
        iconButton('trash', 'Delete (Del)', () => app.deleteSelection()),
        iconButton('trimStart', 'Trim Start: the selected events start at the cursor (Alt+[)', () => hooks.trim('start')),
        iconButton('trimEnd', 'Trim End: the selected events end at the cursor (Alt+])', () => hooks.trim('end')),
        iconButton('split', 'Split (S)', () => app.split()),
        pitchBtn,
        toggle('stretch', 'Time Stretch/Compress tool: dragging an event edge changes its speed instead of trimming it (Ctrl+drag does it at any time)', () => pr().stretchTool, () => app.setPref('stretchTool', !pr().stretchTool)),
        sep(),
        iconButton('marker', 'Insert Marker (M)', () => app.insertMarker()),
        sep(),
        toggle('magnet', 'Enable Snapping (F8); Shift while dragging inverts it', () => pr().snapping, () => app.setPref('snapping', !pr().snapping)),
        toggle('xfade', 'Automatic crossfades for overlaps created from now on (existing overlaps stay as they are)', () => app.project.settings.autoCrossfade, hooks.toggleCrossfades),
        h('span', { class: 'split-btn' }, ripple, rippleMode),
        toggle('ungroup', 'Ignore Event Grouping (Ctrl+Shift+U): edits act on events alone; groups are kept', () => pr().ignoreGrouping, () => app.setPref('ignoreGrouping', !pr().ignoreGrouping)),
        toggle('fxOff', 'Bypass All Audio FX: track and event audio effects are left out of playback and renders (pitch, speed, gain and fades stay)', () => pr().bypassAudioFx, () => app.setPref('bypassAudioFx', !pr().bypassAudioFx)),
        h('span', { class: 'spacer' }),
        this.cursor.el,
        sep(),
        this.selStart.el, this.selEnd.el, this.selLength.el,
      ),
    );
  }

  render(): void {
    const app = this.app;
    this.renderSelect();
    const rate = app.project.settings.rate;
    const fr = (t: Ticks) => ticksToFrames(t, rate);
    for (const [b, on] of this.switches) {
      const v = on();
      b.classList.toggle('on', v);
      b.setAttribute('aria-pressed', String(v));
    }
    const playing = app.player.playing;
    const stops = app.prefs.spaceAction === 'stop';
    this.playBtn.replaceChildren(iconButton(playing ? 'pause' : 'play', '', () => {}).firstChild!);
    this.playBtn.title = playing ? (stops ? 'Pause' : 'Pause (Space)') : 'Play (Space)';
    this.playBtn.setAttribute('aria-label', this.playBtn.title);
    this.stopBtn.disabled = !app.player.active;
    this.stopBtn.title = stops ? 'Stop: back to where playback started (Space)' : 'Stop: back to where playback started';
    this.stopBtn.setAttribute('aria-label', this.stopBtn.title);
    this.cursor.set(fr(app.time));
    const sel = app.timeSelection;
    for (const c of [this.selStart, this.selEnd, this.selLength]) c.setDisabled(false);
    if (sel) {
      this.selStart.set(fr(sel[0]));
      this.selEnd.set(fr(sel[1]));
      this.selLength.set(fr(sel[1] - sel[0]));
    } else {
      this.selStart.setMixed('none');
      this.selEnd.setMixed('none');
      this.selLength.setMixed('none');
    }
  }

  /** Runs on every refresh (playback included): the DOM changes only when what it shows does. */
  private renderSelect(): void {
    const t = this.tools;
    const tool = t.timelineTool;
    const n = this.app.selection.size;
    const range = t.rangeTaps;
    const started = range && t.rangeStarted;
    const sig = `${tool}|${n}|${t.selectAdd}|${range}|${started}`;
    if (sig === this.selectSig) return;
    this.selectSig = sig;
    for (const [b, x] of this.toolBtns) { b.classList.toggle('on', x === tool); b.setAttribute('aria-pressed', String(x === tool)); }
    this.selectBtn.setAttribute('aria-label', `Selection Tool${n ? `, ${n} event${n === 1 ? '' : 's'} selected` : ''}`);
    this.selectCount.textContent = String(n);
    this.selectCount.hidden = !n;
    const selecting = tool === 'select';
    this.selectGroup.hidden = !selecting;
    // While selecting, the tool's options take the transport's place (the preview has its own),
    // so the toolbar keeps its rows and the timeline its height.
    this.transport.hidden = selecting;
    if (!selecting) return;
    this.rangeBtn.classList.toggle('on', range);
    this.rangeBtn.setAttribute('aria-pressed', String(range));
    this.addBtn.classList.toggle('on', t.selectAdd);
    this.addBtn.setAttribute('aria-pressed', String(t.selectAdd));
    this.restartBtn.hidden = !range;
    this.restartBtn.disabled = !started;
    this.selectHint.textContent = !range ? 'Tap or drag to select' : started ? 'Tap the last event' : 'Tap the first event';
  }
}
