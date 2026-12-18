/**
 * Transition properties in a floating, nonblocking window: an event's fade-in
 * (`in`: its crossfades and entrance fade) or its exit fade (`out`). Type,
 * curve, parameters and duration are pending until applied: while Live
 * Preview is on, the preview and the timeline show them (a proposal), and the
 * Position slider moves the cursor through the transition so it can be seen
 * at any point. Apply commits them as one undo step and keeps the window;
 * OK applies and closes; Cancel, Esc and the close button discard them.
 *
 * The window edits the transition by identity (event and edge): if the event
 * disappears (deleted, or undone away), the window closes and its changes are
 * discarded; other edits made meanwhile keep the pending changes, applied to
 * the project as it is then.
 */

import type { App } from '../app.ts';
import type { Id, Project, VideoEvent } from '../core/model.ts';
import { findEvent } from '../core/model.ts';
import { setFade, setOverlap, setTransition } from '../core/edit.ts';
import { INTERPS, INTERP_LABELS, type Interp } from '../core/anim.ts';
import { crossfadePartner, videoFades } from '../core/timeline.ts';
import { TRANSITION_INFO, TRANSITION_KINDS, createTransition, type TransitionKind, type TransitionSpec } from '../core/transitions.ts';
import { durationFrames, durationTicks, floorToFrame, formatTimecode, parseTimecode, type Ticks } from '../core/time.ts';
import { componentById } from '../core/components.ts';
import { progressControl } from './controls027.ts';
import { checkControl, h, numberControl } from './dom.ts';
import { presetBar } from './presetBar.ts';
import { paramControl } from './params.ts';
import { previewToggle, toolWindow } from './toolWindow.ts';

interface Pending { spec?: TransitionSpec; duration?: Ticks }

export function transitionWindow(app: App, id: Id, edge: 'in' | 'out'): void {
  const owner = {};
  let pending: Pending = {};
  const ref = (p: Project = app.project) => { const r = findEvent(p, id); return r?.event.type === 'video' ? { e: r.event as VideoEvent, track: r.track } : null; };
  const committedSpec = (p: Project = app.project): TransitionSpec => { const r = ref(p); return (edge === 'in' ? r?.e.transition : r?.e.transitionOut) ?? createTransition('dissolve'); };
  const spec = (): TransitionSpec => pending.spec ?? committedSpec();
  const rate = () => app.project.settings.rate;

  /** The earlier event a fade-in crossfades from with the longest overlap (split chains count as one event). */
  const partner = (p: Project = app.project) => {
    const r = ref(p);
    if (!r || edge !== 'in') return null;
    return crossfadePartner(r.track, r.e.id);
  };

  /** The pending changes as a function of the project (they are applied to whatever it is then). */
  const apply = (p0: Project): Project => {
    let p = p0;
    if (!ref(p)) throw new Error('the transition\'s event no longer exists');
    if (pending.duration !== undefined) {
      const pr = partner(p);
      p = pr ? setOverlap(p, pr.id, id, pending.duration).project : setFade(p, id, edge, pending.duration);
    }
    if (pending.spec) p = setTransition(p, id, edge, pending.spec);
    return p;
  };
  const changed = () => pending.spec !== undefined || pending.duration !== undefined;
  const propose = (label: string) => {
    if (changed()) app.propose(owner, label, apply);
    else app.withdraw(owner);
    refresh();
  };

  const kind = h('select', { 'aria-label': 'Transition' }, ...TRANSITION_KINDS.map((k) => h('option', { value: k }, TRANSITION_INFO[k].name)));
  kind.addEventListener('change', () => {
    const progress = spec().progress;
    pending.spec = { ...createTransition(kind.value as TransitionKind, undefined, spec().interp), ...(progress ? { progress } : {}) };
    build();
    propose(`${TRANSITION_INFO[kind.value as TransitionKind].name} transition`);
  });
  const curve = h('select', { 'aria-label': 'Progress curve', title: 'How the transition progresses over its duration' }, ...INTERPS.map((i) => h('option', { value: i }, INTERP_LABELS[i])));
  curve.addEventListener('change', () => { pending.spec = { ...spec(), interp: curve.value as Interp }; propose('Transition curve'); });
  // The progress drawn point by point (0.2.7) instead of by one of the curves.
  const drawn = checkControl('Draw the progress', false, (on) => {
    const { progress: _p, ...rest } = spec();
    const e = (u: number) => ({ u, v: u, interp: spec().interp });
    pending.spec = on ? { ...rest, progress: [e(0), e(1)] } : rest;
    propose('Transition progress');
  }, 'Sets how far the transition has gone at points of your own, as VEGAS\'s transition progress envelope. It can go back and forth, start late or stop before the end');
  const graph = progressControl((progress) => { pending.spec = { ...spec(), progress }; propose('Transition progress'); });
  const presets = h('div');
  let bar: { el: HTMLElement; destroy(): void } | null = null;
  const params = h('div', { class: 'prop-section' });
  const note = h('p', { class: 'hint' });
  const status = h('p', { class: 'hint' });
  const duration = numberControl('Duration', 0, {
    step: 1, digits: 0, integer: true, min: 1,
    format: (frames) => formatTimecode(durationTicks(0, frames, rate()), rate()),
    parse: (t) => { const v = parseTimecode(t, rate()); return v === null ? null : durationFrames(0, v, rate()); },
    title: 'Length of the transition (timecode or seconds). A crossfade changes the overlap of its two events, centered on it, as far as their media allows',
    onInput: (frames, final) => { if (final) { pending.duration = durationTicks(0, frames, rate()); propose(partner() ? 'Transition duration' : 'Fade duration'); } },
  });
  // Scrubbing through the (proposed) transition: the cursor moves to that point of its window.
  const position = h('input', { type: 'range', min: '0', max: '1000', step: '1', value: '500', class: 'scrub', 'aria-label': 'Position in the transition', title: 'Moves the cursor through the transition, to see it at any point' });
  const window_ = (): [Ticks, Ticks] | null => {
    const r = ref(app.viewProject) ?? ref();
    if (!r) return null;
    const f = videoFades(r.track, r.e);
    const len = edge === 'in' ? f.fadeIn : f.fadeOut;
    if (len <= 0) return null;
    // A split chain's windows are anchored to the chain.
    const start = edge === 'in' ? (f.span?.start ?? r.e.start) : (f.span?.end ?? r.e.start + r.e.length) - len;
    return [start, start + len];
  };
  position.addEventListener('input', () => {
    const w = window_();
    if (!w) return;
    const t = w[0] + ((w[1] - w[0] - 1) * Number(position.value)) / 1000;
    app.seek(floorToFrame(t, rate()));
  });
  const live = previewToggle(app);
  const controls: ((v: TransitionSpec) => void)[] = [];
  const build = () => {
    const s0 = spec();
    const info = TRANSITION_INFO[s0.kind];
    controls.length = 0;
    bar?.destroy();
    bar = presetBar({
      type: 'transition', component: s0.kind, label: info.name,
      factory: () => (componentById(s0.kind, 'transition')?.presets ?? []).map((x) => ({ name: x.name, params: { ...info.defaults, ...x.params } })),
      current: () => structuredClone(spec().params),
      apply: (name, q) => { pending.spec = { ...spec(), params: { ...structuredClone(info.defaults), ...q } }; propose(`${info.name}: ${name}`); },
      notify: (t, k) => app.notify(t, k),
    });
    presets.replaceChildren(...(info.params.length ? [bar.el] : []));
    params.replaceChildren(h('div', { class: 'section-label' }, info.name), ...(info.params.length ? info.params.map((d) => {
      const c = paramControl(d, (v, final) => { if (!final) return; pending.spec = { ...spec(), params: { ...spec().params, [d.id]: v } }; propose(`${info.name} ${d.label.toLowerCase()}`); }, () => {}, info.defaults[d.id]);
      controls.push((sp) => c.update(sp.params[d.id]));
      return c.el;
    }) : [h('p', { class: 'hint' }, 'No settings: the pictures blend by the progress curve.')]));
  };

  const w = toolWindow('transition', edge === 'in' ? 'Transition (fade in)' : 'Transition (fade out)', [340, 300], [420, 620]);
  w.body.append(
    h('label', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Transition'), kind),
    h('label', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Curve'), curve),
    drawn.el,
    graph.el,
    duration.el,
    presets,
    params,
    h('label', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Position'), position),
    note,
    h('div', { class: 'button-row' }, live.el),
    status,
  );
  const btn = (label: string, run: () => void, cls = '') => h('button', { type: 'button', class: cls, onclick: run }, label);
  const remove = btn('Remove fade', () => {
    app.withdraw(owner);
    if (edge === 'in' && partner()) app.edit('Dissolve transition', (p) => setTransition(p, id, edge, createTransition('dissolve')));
    else app.edit(edge === 'in' ? 'Remove fade in' : 'Remove fade out', (p) => setTransition(setFade(p, id, edge, 0), id, edge, null));
    w.close();
  });
  const applyBtn = btn('Apply', () => { app.applyProposal(owner); pending = {}; build(); refresh(); });
  const cancel = () => { app.withdraw(owner); w.close(); };
  w.footer.append(remove, h('span', { class: 'spacer' }), btn('Cancel', cancel), applyBtn, btn('OK', () => { app.applyProposal(owner); w.close(); }, 'primary'));
  w.onCancel = cancel;

  const refresh = () => {
    const r = ref();
    if (!r) { app.withdraw(owner); w.close(); return; }
    const s0 = spec();
    kind.value = s0.kind;
    curve.value = s0.interp;
    curve.disabled = !!s0.progress;
    drawn.set(!!s0.progress);
    graph.el.hidden = !s0.progress;
    if (s0.progress) graph.update(s0.progress);
    for (const c of controls) c(s0);
    const shown = ref(app.viewProject) ?? r;
    const f = videoFades(shown.track, shown.e);
    duration.set(durationFrames(0, edge === 'in' ? f.fadeIn : f.fadeOut, rate()));
    const pr = partner();
    remove.textContent = edge === 'in' && pr ? 'Reset to Dissolve' : 'Remove fade';
    note.textContent = edge === 'out'
      ? 'Exit fade: the event goes to what is below it on the track (transparency on the top track shows the tracks below).'
      : pr ? `Crossfade from the earlier event over their overlap${(r.e.fadeIn ?? 0) > pr.len ? ' (an entrance fade is longer and sets the duration)' : ''}. The incoming event is the one shown on the right of the overlap.`
        : 'Entrance fade: the event comes in over what is below it on the track.';
    live.set(app.prefs.livePreview);
    applyBtn.disabled = !changed();
    status.textContent = changed() ? (app.prefs.livePreview ? 'Not applied yet: the preview shows the changes.' : 'Not applied yet (Live Preview is off: the preview shows the project as it is).') : '';
  };
  const unsubscribe = app.subscribe(() => { if (!app.history.inTransaction) refresh(); });
  w.onClose = () => { unsubscribe(); bar?.destroy(); app.withdraw(owner); };
  build();
  refresh();
  // Start at the middle of the transition, where it shows.
  position.dispatchEvent(new Event('input'));
}
