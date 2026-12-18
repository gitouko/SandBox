/**
 * Track commands (0.2.2): the Video and Audio track context menus, the
 * envelope point dialog, Set Default Track Properties, track groups and
 * display colors. Every entry runs a real edit (no decorative items); edits
 * are single undo steps through `App.edit`.
 */

import type { App } from '../app.ts';
import type { Id, Track, VideoEvent } from '../core/model.ts';
import { findEvent } from '../core/model.ts';
import { VELOCITY_RANGE } from '../core/velocity.ts';
import type { Interp } from '../core/anim.ts';
import { updateEvent, withVelocity, addTrack, duplicateTrack, groupTracks, moveTrack, removeTrack, setTrack, setTrackGroup, toggleTrackEnvelope, ungroupTracks, updateTrackEnvelope } from '../core/edit.ts';
import { ENVELOPE_INFO, envelopeAt, envelopeKindsFor, setEnvelopePoint, type EnvelopeKind } from '../core/envelopes.ts';
import { PAN_MODES, PAN_MODE_LABELS } from '../core/audioEffects.ts';
import { COMPOSITE_HELP, COMPOSITE_LABELS, COMPOSITE_MENU, canMakeChild, canMakeParent, isCompositingParent, parentMode, trackMode } from '../core/compositing.ts';
import { INTERPS, INTERP_LABELS } from '../core/anim.ts';
import { COMPOSITOR_INFO, COMPOSITOR_KINDS, type CompositorKind } from '../core/compositors.ts';
import { formatTimecode, framesToTicks, parseTimecode, ticksToFrames, type Ticks } from '../core/time.ts';
import { modal } from './dialogs.ts';
import { checkControl, fmt, h, numberControl, parseNumber } from './dom.ts';
import type { MenuItem } from './menu.ts';

/** Display colors (provisional, like the rest of the palette): presentation only, never rendered. */
export const TRACK_COLORS: { label: string; value: string }[] = [
  { label: 'Red', value: '#c0504d' },
  { label: 'Orange', value: '#d9893b' },
  { label: 'Yellow', value: '#c9b23c' },
  { label: 'Green', value: '#5f9e4f' },
  { label: 'Teal', value: '#3f9b98' },
  { label: 'Blue', value: '#4f78c0' },
  { label: 'Purple', value: '#8a63b8' },
  { label: 'Pink', value: '#c0609a' },
];

/** Envelope colors on the timeline. */
export const ENVELOPE_COLORS: Record<EnvelopeKind, string> = { volume: '#6fb6ff', pan: '#ffb25c', level: '#c49bff', mute: '#ff6f6f' };

/** An envelope value as shown and typed: volume in dB, pan in % L/R, level in %, mute as plays/muted. */
export function formatEnvelopeValue(kind: EnvelopeKind, v: number): string {
  if (kind === 'volume') return v <= 0 ? '-inf dB' : `${fmt(20 * Math.log10(v), 1)} dB`;
  if (kind === 'pan') return Math.abs(v) < 0.0005 ? 'Center' : `${fmt(Math.abs(v) * 100, 1)} % ${v < 0 ? 'L' : 'R'}`;
  if (kind === 'level') return `${fmt(v * 100, 1)} %`;
  return v >= 0.5 ? 'Plays' : 'Muted';
}

/** Where 0…1 on the lane (bottom…top) lies for a value, and back: volume linear in gain (0 dB in the middle, +6 dB at the top), pan right at the top. */
export function envelopeUnit(kind: EnvelopeKind, v: number): number {
  if (kind === 'volume') return Math.min(1, Math.max(0, v / 2));
  if (kind === 'pan') return Math.min(1, Math.max(0, (v + 1) / 2));
  if (kind === 'level') return Math.min(1, Math.max(0, v));
  return v >= 0.5 ? 1 : 0;
}
export function envelopeFromUnit(kind: EnvelopeKind, u: number): number {
  const c = Math.min(1, Math.max(0, u));
  if (kind === 'volume') return c * 2;
  if (kind === 'pan') return c * 2 - 1;
  if (kind === 'level') return c;
  return c >= 0.5 ? 1 : 0;
}

/**
 * Envelope Point: its exact time (timecode) and value (in the envelope's
 * units) and its curve. With Live Preview on, typed values apply as they are
 * typed (one undo step on OK; Cancel or Esc restores); off, they apply on OK.
 */
export function envelopePointDialog(app: App, trackId: Id, kind: EnvelopeKind, time: Ticks): void {
  const track = app.project.tracks.find((t) => t.id === trackId);
  const env = track?.envelopes?.find((e) => e.kind === kind);
  const point = env?.points.find((p) => p.time === time);
  if (!track || !env || !point) return;
  const rate = app.project.settings.rate;
  const info = ENVELOPE_INFO[kind];
  const base = app.project;
  const live = app.prefs.livePreview;
  const state = { time, value: point.value, interp: point.interp };
  let began = false;
  const apply = (final: boolean) => {
    const next = updateTrackEnvelope(base, trackId, kind, (e) => setEnvelopePoint(e, time, { time: state.time, value: state.value, interp: state.interp }));
    if (!live && !final) return;
    if (!began) { app.begin(); began = true; }
    app.update(next);
  };
  const timeField = numberControl('Time', ticksToFrames(time, rate), {
    step: 1, digits: 0, integer: true, min: 0, title: 'The point\'s time (timecode or frames)',
    format: (frames) => formatTimecode(framesToTicks(frames, rate), rate),
    parse: (t) => { const v = parseTimecode(t, rate); return v === null ? null : ticksToFrames(v, rate); },
    onInput: (frames, final) => {
      const t = framesToTicks(frames, rate);
      // A point cannot share its time with another.
      if (env.points.some((p) => p.time === t && p.time !== time)) { if (final) warn.textContent = 'Another point is at that time.'; return; }
      warn.textContent = '';
      state.time = t;
      apply(false);
    },
  });
  let valueField: HTMLElement;
  if (kind === 'mute') {
    valueField = checkControl('Muted here', point.value < 0.5, (v) => { state.value = v ? 0 : 1; apply(false); }, 'The track is muted from this point to the next').el;
  } else if (kind === 'volume') {
    const toDb = (g: number) => (g <= 0 ? -96 : 20 * Math.log10(g));
    valueField = numberControl('Volume', toDb(point.value), {
      step: 0.5, min: -96, max: 20 * Math.log10(info.max), digits: 2, unit: 'dB', title: 'Gain at this point (−inf for silence; up to +6 dB)',
      format: (db) => (db <= -96 ? '-inf' : fmt(db, 2)),
      parse: (t) => (/^\s*-\s*(inf|∞)\s*$/i.test(t) ? -96 : parseNumber(t)),
      onInput: (db) => { state.value = db <= -96 ? 0 : 10 ** (db / 20); apply(false); },
    }).el;
  } else if (kind === 'pan') {
    valueField = numberControl('Pan', point.value * 100, {
      step: 1, min: -100, max: 100, digits: 1, unit: '%', title: '−100 % fully left, 0 the center, 100 % fully right',
      onInput: (v) => { state.value = v / 100; apply(false); },
    }).el;
  } else {
    valueField = numberControl('Level', point.value * 100, {
      step: 1, min: 0, max: 100, digits: 1, unit: '%', title: 'Composite level at this point',
      onInput: (v) => { state.value = v / 100; apply(false); },
    }).el;
  }
  const curve = h('select', { 'aria-label': 'Curve to the next point', disabled: info.discrete }, ...INTERPS.map((i) => h('option', { value: i, selected: i === point.interp }, INTERP_LABELS[i])));
  curve.addEventListener('change', () => { state.interp = curve.value as typeof state.interp; apply(false); });
  const warn = h('p', { class: 'warn-text' });
  const d = modal(`${info.label} Envelope Point`, timeField.el, valueField, h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Curve'), curve), warn,
    h('p', { class: 'hint' }, info.discrete ? 'Mute never fades: it switches at the point.' : 'The curve shapes the change from this point to the next.'));
  d.el.classList.add('properties');
  const cancel = () => { if (began) app.cancel(); began = false; d.close(); };
  d.onCancel = cancel;
  d.footer.append(
    h('button', { type: 'button', onclick: cancel }, 'Cancel'),
    h('button', { type: 'button', class: 'primary', onclick: () => { apply(true); if (began) app.end(`${info.label} envelope point`); began = false; d.close(); } }, 'OK'),
  );
}

/** Set Default Track Properties: which of this track's settings new tracks of its type start with. */
export function trackDefaultsDialog(app: App, trackId: Id): void {
  const track = app.project.tracks.find((t) => t.id === trackId);
  if (!track) return;
  const audio = track.type === 'audio';
  const d0 = app.trackDefaults;
  const use = { volume: !!d0.audio?.volume, panType: !!d0.audio?.panType, compositeMode: !!d0.video?.compositeMode, trackFx: audio ? !!d0.audio?.audioEffects : !!d0.video?.videoEffects };
  const chain = (audio ? track.audioEffects : track.videoEffects) ?? [];
  const rows = audio
    ? [
      checkControl(`Volume (${track.volume <= 0 ? '-inf' : fmt(20 * Math.log10(track.volume), 1)} dB)`, use.volume, (v) => { use.volume = v; }, 'New audio tracks start at this track\'s volume').el,
      checkControl(`Pan Type (${PAN_MODE_LABELS[track.panType ?? 'balance-0']})`, use.panType, (v) => { use.panType = v; }, 'New audio tracks pan in this mode').el,
    ]
    : [checkControl(`Compositing Mode (${COMPOSITE_LABELS[trackMode(track)]})`, use.compositeMode, (v) => { use.compositeMode = v; }, 'New video tracks start in this compositing mode').el];
  rows.push(checkControl(`Track FX (${chain.length} effect${chain.length === 1 ? '' : 's'})`, use.trackFx, (v) => { use.trackFx = v; }, 'New tracks start with copies of this chain and its settings').el);
  const d = modal('Set Default Track Properties', h('p', { class: 'hint' }, `Use these settings of "${track.name}" for every new ${audio ? 'audio' : 'video'} track. Existing tracks do not change; the defaults are kept by this browser, not in projects.`), ...rows);
  d.el.classList.add('properties');
  d.footer.append(
    h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'),
    h('button', { type: 'button', class: 'primary', onclick: () => { app.setTrackDefaults(trackId, use); app.notify(`Default ${audio ? 'audio' : 'video'} track properties saved.`); d.close(); } }, 'OK'),
  );
}

/** A text prompt in a small modal (track and group names). */
export function promptName(title: string, label: string, value: string, done: (v: string) => void): void {
  const input = h('input', { type: 'text', value, maxlength: '200', 'aria-label': label });
  const d = modal(title, h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input));
  const ok = () => { const v = input.value.trim(); if (v) done(v); d.close(); };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
  d.footer.append(h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), h('button', { type: 'button', class: 'primary', onclick: ok }, 'OK'));
  setTimeout(() => input.select(), 0);
}

export interface TrackMenuHooks {
  rename: (trackId: Id) => void;
  trackFx: (trackId: Id) => void;
  trackMotion: (trackId: Id, parent: boolean) => void;
  /** Opens the track's custom compositor (0.2.4). */
  compositor?: (trackId: Id) => void;
}

/** The Video or Audio track context menu (VEGAS's organization; only commands SandBox carries out). */
/** The compositor in effect on a track (none while bypassed). */
export const activeCompositor = (t: Track): CompositorKind | null => (t.compositor && !t.compositor.bypass ? t.compositor.kind : null);

export function trackMenuItems(app: App, track: Track, hooks: TrackMenuHooks): (MenuItem | null)[] {
  const p = app.project;
  const index = p.tracks.indexOf(track);
  const video = track.type === 'video';
  const id = track.id;
  const set = (label: string, patch: Parameters<typeof setTrack>[2]) => app.edit(label, (q) => setTrack(q, id, patch));
  const envs = track.envelopes ?? [];
  const parent = video && isCompositingParent(p, id);
  const groups = p.trackGroups ?? [];
  const group = groups.find((g) => g.id === track.groupId);
  const items: (MenuItem | null)[] = [
    { label: 'Rename', key: 'F2', run: () => hooks.rename(id) },
    null,
    video
      ? { label: 'Insert Video Track', title: 'A new video track above this one', run: () => app.edit('Insert video track', (q) => addTrack(q, 'video', index).project) }
      : { label: 'Insert Audio Track', title: 'A new audio track below this one', run: () => app.edit('Insert audio track', (q) => addTrack(q, 'audio', index + 1).project) },
    { label: 'Duplicate Track', title: 'An independent copy below (events, effects, motion, envelopes; media files are shared)', run: () => { let nid = ''; app.edit('Duplicate track', (q) => { const r = duplicateTrack(q, id); nid = r.trackId; return r.project; }); if (nid) app.activeTrack = nid; } },
    { label: 'Delete Track', run: () => app.edit('Delete track', (q) => removeTrack(q, id)) },
    { label: 'Move Track Up', run: () => app.edit('Move track', (q) => moveTrack(q, id, index - 1)), disabled: index === 0 },
    { label: 'Move Track Down', run: () => app.edit('Move track', (q) => moveTrack(q, id, index + 1)), disabled: index === p.tracks.length - 1 },
    null,
  ];
  if (video) {
    items.push(
      { label: 'Track Motion…', run: () => hooks.trackMotion(id, false) },
      ...(parent ? [{ label: 'Parent Motion…', title: 'Moves the whole compositing group', run: () => hooks.trackMotion(id, true) }] : []),
      { label: 'Video Track FX…', run: () => hooks.trackFx(id) },
      { label: 'Compositing Mode', run: () => {}, items: [
        ...COMPOSITE_MENU.map((m) => ({ label: COMPOSITE_LABELS[m], title: COMPOSITE_HELP[m], checked: !activeCompositor(track) && trackMode(track) === m, run: () => app.setCompositeMode(id, m, false) })),
        null,
        ...COMPOSITOR_KINDS.map((k) => ({ label: `Custom: ${COMPOSITOR_INFO[k].name}`, title: COMPOSITOR_INFO[k].description, checked: activeCompositor(track) === k, run: () => { if (track.compositor?.kind !== k) app.setCompositor(id, k); hooks.compositor?.(id); } })),
        ...(track.compositor ? [{ label: 'Custom Compositor Settings…', run: () => hooks.compositor?.(id) }] : []),
      ] },
      ...(parent ? [{ label: 'Parent Composite Mode', run: () => {}, items: COMPOSITE_MENU.map((m) => ({ label: COMPOSITE_LABELS[m], title: COMPOSITE_HELP[m], checked: parentMode(track) === m, run: () => app.setCompositeMode(id, m, true) })) }] : []),
      { label: 'Make Compositing Parent', disabled: !canMakeParent(p, id), run: () => app.makeParent(id) },
      { label: 'Make Compositing Child', disabled: !canMakeChild(p, id), run: () => app.makeChild(id, false) },
    );
  } else {
    items.push(
      { label: 'Audio Track FX…', run: () => hooks.trackFx(id) },
      { label: 'Pan Type', run: () => {}, items: PAN_MODES.map((m) => ({ label: PAN_MODE_LABELS[m], checked: (track.panType ?? 'balance-0') === m, run: () => set(`Pan type: ${PAN_MODE_LABELS[m]}`, { panType: m }), title: 'How the static pan and the pan envelope move the sound' })) },
      { label: 'Reset Pan to Center', disabled: !track.pan, run: () => set('Reset pan', { pan: 0 }) },
      { label: 'Show Track Meters', checked: app.prefs.audioTrackMeters, run: () => app.setPref('audioTrackMeters', !app.prefs.audioTrackMeters), title: 'Peak meters in every audio track\'s header (remembered on this computer)' },
    );
  }
  items.push(
    null,
    { label: 'Insert/Remove Envelope', run: () => {}, items: envelopeKindsFor(track.type).map((k) => ({ label: `${video && k === 'mute' ? 'Track ' : ''}${ENVELOPE_INFO[k].label}`, checked: envs.some((e) => e.kind === k), run: () => app.edit(envs.some((e) => e.kind === k) ? `Remove ${ENVELOPE_INFO[k].label.toLowerCase()} envelope` : `Insert ${ENVELOPE_INFO[k].label.toLowerCase()} envelope`, (q) => toggleTrackEnvelope(q, id, k, 0)) })) },
    { label: 'Show Envelopes', disabled: !envs.length, run: () => {}, items: envs.map((e) => ({ label: ENVELOPE_INFO[e.kind].label, checked: !e.hidden, title: 'Hiding an envelope only hides it: it still applies', run: () => app.edit(e.hidden ? 'Show envelope' : 'Hide envelope', (q) => updateTrackEnvelope(q, id, e.kind, (x) => (x.hidden ? (({ hidden: _h, ...rest }) => rest)(x) : { ...x, hidden: true }))) })) },
    { label: 'Switches', run: () => {}, items: [
      { label: video ? 'Mute (hide)' : 'Mute', checked: track.mute, run: () => set(track.mute ? 'Unmute track' : 'Mute track', { mute: !track.mute }) },
      { label: 'Solo', checked: track.solo, run: () => set(track.solo ? 'Unsolo track' : 'Solo track', { solo: !track.solo }) },
      ...(video ? [] : [{ label: 'Invert Phase', checked: !!track.invertPhase, title: 'Reverses the polarity of the track\'s sound (before its Track FX)', run: () => set(track.invertPhase ? 'Normal phase' : 'Invert phase', { invertPhase: !track.invertPhase }) }]),
    ] },
    null,
    { label: 'Set Default Track Properties…', run: () => trackDefaultsDialog(app, id) },
    { label: 'Track Group', run: () => {}, items: [
      { label: 'New Group…', title: 'Puts this track in a new organizational group (it never changes the output)', run: () => promptName('New Track Group', 'Name', 'Track Group', (name) => app.edit('Group track', (q) => groupTracks(q, [id], name).project)) },
      ...groups.filter((g) => g.id !== track.groupId).map((g) => ({ label: `Add to "${g.name}"`, run: () => app.edit('Add track to group', (q) => groupTracks(q, [...q.tracks.filter((t) => t.groupId === g.id).map((t) => t.id), id], g.name).project) })),
      ...(group ? [
        null,
        { label: `Remove from "${group.name}"`, run: () => app.edit('Remove track from group', (q) => ungroupTracks(q, [id])) },
        { label: 'Rename Group…', run: () => promptName('Rename Track Group', 'Name', group.name, (name) => app.edit('Rename track group', (q) => setTrackGroup(q, group.id, { name }))) },
        { label: group.collapsed ? 'Expand Group' : 'Collapse Group', run: () => app.edit(group.collapsed ? 'Expand track group' : 'Collapse track group', (q) => setTrackGroup(q, group.id, { collapsed: !group.collapsed })) },
        { label: 'Select Tracks of Group', title: 'Makes the group\'s first track active and selects all the group\'s events', run: () => { const members = app.project.tracks.filter((t) => t.groupId === group.id); app.activeTrack = members[0]?.id ?? app.activeTrack; app.select(members.flatMap((t) => t.events.map((e) => e.id))); } },
      ] : []),
    ] },
    { label: 'Track Display Color', run: () => {}, items: [
      { label: 'None', checked: !track.color, run: () => set('Track color', { color: undefined }) },
      ...TRACK_COLORS.map((c) => ({ label: c.label, checked: track.color === c.value, run: () => set('Track color', { color: c.value }) })),
    ] },
  );
  return items;
}

/** The envelope at a point's time, for menus: its value there. */
export const envelopeValueAt = (track: Track, kind: EnvelopeKind, t: Ticks): number => {
  const e = track.envelopes?.find((x) => x.kind === kind);
  return e ? envelopeAt(e, t) : ENVELOPE_INFO[kind].initial;
};

/** A velocity point's time, value and curve, typed (0.2.7). The time is the point's place on the timeline. */
export function velocityPointDialog(app: App, eventId: Id, time: Ticks): void {
  const found = findEvent(app.project, eventId);
  const e = found?.event.type === 'video' ? (found.event as VideoEvent) : null;
  const point = e?.velocity?.find((p) => p.time === time);
  if (!e || !point) return;
  const rate = app.project.settings.rate;
  const base = app.project;
  const state = { time, value: point.value, interp: point.interp };
  let began = false;
  const apply = (final: boolean) => {
    const next = updateEvent<VideoEvent>(base, eventId, (q) => withVelocity(q, (q.velocity ?? []).map((k) => (k.time === time ? { ...k, time: state.time, value: state.value, interp: state.interp } : k))));
    if (!app.prefs.livePreview && !final) return;
    if (!began) { app.begin(); began = true; }
    app.update(next);
  };
  const warn = h('p', { class: 'hint note', role: 'status' });
  const onTimeline = (t: Ticks) => e.start + (t - e.offset);
  const timeField = numberControl('Time', ticksToFrames(onTimeline(time), rate), {
    step: 1, digits: 0, integer: true, min: 0, title: 'Where the point is on the timeline (timecode or frames)',
    format: (frames) => formatTimecode(framesToTicks(frames, rate), rate),
    parse: (t) => { const v = parseTimecode(t, rate); return v === null ? null : ticksToFrames(v, rate); },
    onInput: (frames) => {
      const t = e.offset + (framesToTicks(frames, rate) - e.start);
      if (e.velocity!.some((p) => p.time === t && p.time !== time)) { warn.textContent = 'Another point is at that time.'; return; }
      warn.textContent = '';
      state.time = t;
      apply(false);
    },
  });
  const valueField = numberControl('Velocity', point.value * 100, { step: 1, min: VELOCITY_RANGE[0] * 100, max: VELOCITY_RANGE[1] * 100, digits: 2, unit: '%', title: '100 % plays as the event\'s rate says, 0 % holds the picture, below 0 runs backward', onInput: (v) => { state.value = v / 100; apply(false); } });
  const curve = h('select', { 'aria-label': 'Curve to the next point' }, ...INTERPS.map((i) => h('option', { value: i, selected: i === point.interp }, INTERP_LABELS[i])));
  curve.addEventListener('change', () => { state.interp = curve.value as Interp; apply(false); });
  const d = modal('Velocity Point', timeField.el, valueField.el, h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Curve to the next point'), curve), warn);
  const done = (keep: boolean) => { if (keep) { apply(true); if (began) app.end('Velocity point'); } else if (began) app.cancel(); d.close(); };
  d.footer.append(h('button', { type: 'button', onclick: () => done(false) }, 'Cancel'), h('button', { type: 'button', class: 'primary', onclick: () => done(true) }, 'OK'));
  d.onCancel = () => done(false);
}
