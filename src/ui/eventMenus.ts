/**
 * What events and subclips are asked to do from menus and small dialogs (0.3.4): Switches, subclips,
 * selection and joining, and Paste Event Attributes. The same lists serve an event's own menu (right
 * click or long press) and the Edit menu, so both do exactly the same; the work itself is `App`'s
 * and `core/switches.ts`'s.
 */

import type { App } from '../app.ts';
import type { AudioEvent, Id, Subclip, TimelineEvent, VideoEvent } from '../core/model.ts';
import { entryName, eventLoop, sourceSize } from '../core/model.ts';
import { ATTRIBUTES, attributeSources, missingStream, syncOffset, type AttributeId, type SwitchValues } from '../core/switches.ts';
import { addSubclip, addSubclipTake, duplicateSubclip, freeName, removeSubclips, subclipById, subclipUses, subclipsOf, updateSubclip } from '../core/subclips.ts';
import { switchTake } from '../core/edit.ts';
import { TICKS_PER_SECOND, ticksToSeconds, type Ticks } from '../core/time.ts';
import { SUPERSEDED } from '../media/frames.ts';
import { checkControl, formatSeconds, h, numberControl } from './dom.ts';
import { modal } from './dialogs.ts';
import type { MenuItem } from './menu.ts';

type Items = (MenuItem | null)[];

/** On, off or mixed over the selected events a switch is for. */
export function switchState(events: readonly TimelineEvent[], on: (e: TimelineEvent) => boolean): 'on' | 'off' | 'mixed' {
  const n = events.filter(on).length;
  return n === 0 ? 'off' : n === events.length ? 'on' : 'mixed';
}

/** The Switches menu for the selection: each acts on the selected events it is for; mixed ones say so and are turned on. */
export function switchItems(app: App): Items {
  const sel = app.selectedEvents();
  const videos = sel.filter((e): e is VideoEvent => e.type === 'video');
  const media = videos.filter((e) => e.source.kind === 'media' && app.project.assets[e.source.assetId]?.kind !== 'image');
  const audios = sel.filter((e): e is AudioEvent => e.type === 'audio');
  const loops = [...media, ...audios];
  const item = <K extends keyof SwitchValues>(key: K, label: string, events: readonly TimelineEvent[], on: (e: TimelineEvent) => boolean, title: string): MenuItem => {
    const st = switchState(events, on);
    return { label: st === 'mixed' ? `${label} (some)` : label, checked: events.length > 0 && st === 'on', disabled: !events.length, title, run: () => app.setSwitch(key, (st !== 'on') as SwitchValues[K], events.map((e) => e.id)) };
  };
  const looping = (e: TimelineEvent) => e.source.kind === 'media' && !!eventLoop(app.project.assets[e.source.assetId], e);
  const normalized = audios.filter((e) => e.normalize !== undefined).length;
  return [
    item('mute', 'Mute', sel, (e) => !!e.mute, 'The event shows and plays nothing, in renders too; its settings stay'),
    item('locked', 'Lock', sel, (e) => !!e.locked, 'No edit changes the event until it is unlocked'),
    item('loop', 'Loop', loops, looping, 'Repeats what the event plays: its subclip\'s part of the file, or the whole file'),
    ...(loops.some((e) => e.loop !== undefined) ? [{ label: 'Loop as the Media Entry Says', title: 'Takes the event\'s own Loop setting away', run: () => app.setSwitch('loop', null, loops.map((e) => e.id)) }] : []),
    ...(audios.length ? [
      null,
      item('invertPhase', 'Invert Phase', audios, (e) => !!(e as AudioEvent).invertPhase, 'Turns the sound\'s polarity over, both channels, before the event\'s effects'),
      { label: normalized && normalized < audios.length ? 'Normalize (some)' : 'Normalize', checked: normalized === audios.length, title: 'Brings the loudest moment of what the event plays to −0.1 dB, on top of its own gain', run: () => void app.normalize(normalized !== audios.length, audios.map((e) => e.id)) },
      ...(normalized ? [{ label: 'Recalculate Normalize', title: 'Measures again what the events play now, after a trim, slip, take or replaced media', run: () => void app.normalize(true, audios.filter((e) => e.normalize !== undefined).map((e) => e.id)) }] : []),
    ] : []),
    ...(videos.length ? [
      null,
      item('keepAspect', 'Maintain Aspect Ratio', videos, (e) => (e as VideoEvent).panCrop.keepAspect, 'The picture is fitted into the frame; off, it is stretched to it'),
      item('reduceInterlace', 'Reduce Interlace Flicker', media, (e) => !!(e as VideoEvent).reduceInterlace, 'Mixes each line of the source with the lines beside it, for sources whose fine lines flicker'),
    ] : []),
  ];
}

/** Trim, join, gaps and selection. */
export function editItems(app: App): Items {
  const some = app.selection.size > 0;
  return [
    { label: 'Trim Start', key: 'Alt+[', disabled: !some, run: () => app.trimToCursor('start') },
    { label: 'Trim End', key: 'Alt+]', disabled: !some, run: () => app.trimToCursor('end') },
    { label: 'Heal Split', title: 'Joins pieces that touch and go on in their source back into one event', disabled: app.selection.size < 2, run: () => app.heal() },
    { label: 'Close Gaps', title: 'Brings the selected events together where none of them plays; what is in sync stays so', disabled: app.selection.size < 2, run: () => app.closeGaps() },
  ];
}
export function selectItems(app: App): Items {
  return [
    { label: 'Select Events to End of Track', title: 'From the first selected event of each track on', disabled: !app.selection.size, run: () => app.selectToEnd() },
    { label: 'Select All After Cursor', title: 'Every event that starts at or after the cursor, on all tracks', run: () => app.selectAfterCursor() },
  ];
}
export const pasteAttributesItem = (app: App): MenuItem => ({ label: 'Paste Event Attributes…', title: 'Gives the selected events effects, Pan/Crop, fades, pitch and more of the copied event, whichever you choose', disabled: !app.clipboard || !app.selection.size, run: () => pasteAttributesDialog(app) });

/** Linked events: the stream that is missing beside this one, and bringing the two back in step. */
export function streamItems(app: App, e: TimelineEvent): Items {
  const other = missingStream(app.project, e);
  const off = syncOffset(app.project, e);
  if (!other && !off?.offset) return [];
  return [
    ...(other ? [{ label: other === 'audio' ? 'Add Its Sound' : 'Add Its Picture', title: `The file's ${other === 'audio' ? 'sound' : 'picture'} for the same moment, linked with this event`, run: () => app.addStream(e.id) }] : []),
    ...(off?.offset ? [{ label: `Synchronize (${formatSeconds(Math.abs(off.offset) / TICKS_PER_SECOND)} ${off.offset > 0 ? 'late' : 'early'})`, run: () => {}, items: [
      { label: 'By Moving the Event', run: () => app.synchronize(false) },
      { label: 'By Slipping What It Plays', run: () => app.synchronize(true) },
    ] }] : []),
  ];
}

/** An event's subclip commands. `show` brings an entry into view in Project Media. */
export function subclipItems(app: App, e: TimelineEvent, show: (id: Id) => void): Items {
  if (e.source.kind !== 'media') return [];
  const a = app.project.assets[e.source.assetId];
  if (!a) return [];
  const own = subclipById(app.project, e.clip?.id);
  const list = subclipsOf(app.project).filter((s) => { const m = app.project.assets[s.assetId]; return e.type === 'audio' ? !!m?.audio : !!m?.video && m.kind !== 'audio'; });
  return [{
    label: 'Subclip and Media', run: () => {},
    items: [
      { label: 'Create Subclip…', disabled: a.kind === 'image', title: 'Names the part of the file this event plays, to use again; the timeline does not change', run: () => { const id = app.createSubclip(e); if (id) subclipDialog(app, id); } },
      ...(own ? [{ label: `Edit "${own.name}"…`, title: 'The subclip this event was made from. Its events keep what they play', run: () => subclipDialog(app, own.id) }] : []),
      { label: own ? 'Show Parent Media' : 'Show in Project Media', run: () => show(a.id) },
      ...(own ? [{ label: 'Show Subclip in Project Media', run: () => show(own.id) }] : []),
    ],
  }, ...(list.length ? [{ label: 'Add Subclip as Take', run: () => {}, items: list.slice(0, 60).map((s) => ({ label: s.name, run: () => void app.edit('Add take', (p) => addSubclipTake(p, [e.id], s.id, true, switchTake)) })) }] : [])];
}

/** A subclip's commands in Project Media. */
export function subclipMenu(app: App, s: Subclip, show: (id: Id) => void): Items {
  const uses = subclipUses(app.project, s.id);
  const a = app.project.assets[s.assetId];
  const missing = !app.library.has(s.assetId);
  const takers = app.selectedEvents().filter((e) => e.source.kind === 'media' && (e.type === 'audio' ? !!a?.audio : a?.kind !== 'audio'));
  return [
    { label: 'Add at Cursor', key: 'Enter', disabled: missing, run: () => app.insertSubclip(s.id, app.time, app.activeTrack, app.activeTrack) },
    { label: `Add as Take to ${takers.length || 'Selected'} Event${takers.length === 1 ? '' : 's'}`, disabled: !takers.length, run: () => void app.edit('Add take', (p) => addSubclipTake(p, takers.map((e) => e.id), s.id, true, switchTake)) },
    null,
    { label: 'Name and Range…', run: () => subclipDialog(app, s.id) },
    { label: 'Duplicate', run: () => app.edit('Duplicate subclip', (p) => duplicateSubclip(p, s.id)?.project ?? p) },
    null,
    { label: `Select Its ${uses.length} Event${uses.length === 1 ? '' : 's'}`, disabled: !uses.length, run: () => app.select(uses) },
    { label: 'Show Parent Media', run: () => show(s.assetId) },
    null,
    { label: 'Remove Subclip', title: uses.length ? 'Its events stay and go on playing what they play; only the entry here goes' : 'The file and its media entry stay', run: () => { app.edit('Remove subclip', (p) => removeSubclips(p, [s.id])); if (uses.length) app.notify(`"${s.name}" is no longer in Project Media. ${uses.length === 1 ? 'The event' : `The ${uses.length} events`} made from it stay as they are.`); } },
  ];
}

const seconds = (t: Ticks) => t / TICKS_PER_SECOND;

/**
 * A subclip's name and range, with the source under it: a slider and frame steps look through the
 * file, and Set Start / Set End take where it stands. Everything can be typed too. `id` null makes a
 * new one of the entry `assetId`; nothing is made until OK.
 */
export function subclipDialog(app: App, id: Id | null, assetId?: Id): void {
  const s0 = subclipById(app.project, id ?? undefined);
  const a = app.project.assets[s0?.assetId ?? assetId ?? ''];
  if (!a || a.kind === 'image' || (id && !s0)) { app.notify('A subclip is a part of a video or audio file.', 'warn'); return; }
  const fps = a.video?.fps && a.kind !== 'audio' ? a.video.fps : 0;
  const end = Math.max(a.duration, s0 ? s0.start + s0.length : 0) || 10 * TICKS_PER_SECOND;
  const v = { name: s0?.name ?? freeName(app.project, `${entryName(a).replace(/\.[^.]+$/, '')} part`), start: s0?.start ?? 0, stop: s0 ? s0.start + s0.length : end, reverse: !!s0?.reverse, stream: s0?.stream };
  let at: Ticks = v.start;
  const name = h('input', { type: 'text', value: v.name, maxlength: '200', 'aria-label': 'Subclip name' });
  const both = !!a.audio && !!a.video && a.kind !== 'audio';
  const [w, hh] = a.video && a.kind !== 'audio' ? [320, Math.max(40, Math.min(320, Math.round((320 * a.video.height) / a.video.width)))] : [320, 0];
  const picture = h('canvas', { class: 'subclip-picture', width: String(w), height: String(hh || 1), 'aria-label': 'The source where the slider stands' });
  picture.hidden = !hh;
  let asked = 0;
  const look = () => {
    if (!hh || !app.library.get(a.id)?.video) return;
    const mine = ++asked;
    // The end of a range is the moment after its last frame: that frame is shown.
    const t = ticksToSeconds(Math.min(at, end - 1));
    void app.frames.exact(a.id, Math.max(0, t), 'subclip').then((sample) => {
      if (!sample || sample === SUPERSEDED) return;
      try { if (mine === asked) sample.draw(picture.getContext('2d')!, 0, 0, w, hh); } finally { sample.close(); }
    }).catch(() => {});
  };
  const slider = h('input', { type: 'range', class: 'subclip-slider', min: '0', max: '1000000', step: '1', 'aria-label': 'Position in the source' });
  const where = h('span', { class: 'hint' });
  const time = (label: string, set: (t: Ticks) => void, title: string) => numberControl(label, 0, { step: fps ? 1 / fps : 0.01, min: 0, max: seconds(end), digits: 4, unit: 's', title, onInput: (x) => { set(Math.round(x * TICKS_PER_SECOND)); update(); } });
  const start = time('Start', (t) => { v.start = Math.min(t, end); }, 'Where it begins in the file, in seconds');
  const stop = time('End', (t) => { v.stop = Math.min(t, end); }, 'Where it ends in the file, in seconds');
  const reverse = checkControl('Reversed', v.reverse, (x) => { v.reverse = x; }, 'Events made from it play it backward, from its end');
  const stream = h('select', { 'aria-label': 'Streams' }, h('option', { value: '' }, 'Picture and sound'), h('option', { value: 'video' }, 'Picture only'), h('option', { value: 'audio' }, 'Sound only'));
  stream.value = v.stream ?? '';
  const status = h('p', { class: 'hint' });
  const go = (t: Ticks) => { at = Math.max(0, Math.min(end, Math.round(t))); slider.value = String(Math.round((at / end) * 1e6)); where.textContent = `${seconds(at).toFixed(3)} s${fps ? ` · frame ${Math.floor(seconds(at) * fps + 1e-4)}` : ''}`; look(); };
  slider.addEventListener('input', () => go((Number(slider.value) / 1e6) * end));
  const frame = fps ? TICKS_PER_SECOND / fps : TICKS_PER_SECOND / 100;
  const btn = (label: string, title: string, run: () => void) => h('button', { type: 'button', title, onclick: run }, label);
  const steps = h('div', { class: 'button-row' },
    btn('◂◂', fps ? 'Ten frames back' : 'A tenth of a second back', () => go(at - 10 * frame)), btn('◂', fps ? 'One frame back' : 'A hundredth of a second back', () => go(at - frame)),
    btn('▸', fps ? 'One frame on' : 'A hundredth of a second on', () => go(at + frame)), btn('▸▸', fps ? 'Ten frames on' : 'A tenth of a second on', () => go(at + 10 * frame)), where);
  const take = h('div', { class: 'button-row' }, btn('Set Start', 'The subclip begins here', () => { v.start = at; update(); }), btn('Set End', 'The subclip ends here', () => { v.stop = at; update(); }), btn('Go to Start', 'Look at where it begins', () => go(v.start)), btn('Go to End', 'Look at where it ends', () => go(v.stop)));
  const uses = s0 ? subclipUses(app.project, s0.id).length : 0;
  const d = modal(id ? 'Subclip' : 'New Subclip',
    h('p', { class: 'hint' }, `A part of ${entryName(a)}${a.duration ? ` (${formatSeconds(seconds(a.duration))})` : ''}. The file itself is not changed.${uses ? ` ${uses === 1 ? 'The event' : `The ${uses} events`} made from it keep what they play.` : ''}`),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Name'), name),
    picture, slider, steps, take,
    h('div', { class: 'button-row' }, start.el, stop.el),
    reverse.el, ...(both ? [h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Streams'), stream)] : []), status);
  d.el.classList.add('subclip-dialog');
  const ok = h('button', { type: 'button', class: 'primary', onclick: () => {
    const range = { name: name.value.trim() || v.name, start: v.start, length: v.stop - v.start };
    const which = both ? (stream.value || undefined) as Subclip['stream'] : undefined;
    if (id) app.edit('Edit subclip', (p) => updateSubclip(p, id, { ...range, reverse: v.reverse, ...(both ? { stream: which ?? null } : {}) }));
    else app.edit('Create subclip', (p) => addSubclip(p, { ...range, assetId: a.id, ...(v.reverse ? { reverse: true as const } : {}), ...(which ? { stream: which } : {}) })?.project ?? p);
    d.close();
  } }, 'OK');
  function update(): void {
    start.set(seconds(v.start));
    stop.set(seconds(v.stop));
    const n = v.stop - v.start;
    ok.disabled = n < TICKS_PER_SECOND / 48000;
    status.textContent = ok.disabled ? 'The end has to come after the start.' : `Length ${n / TICKS_PER_SECOND < 1 ? `${(seconds(n) * 1000).toFixed(1)} ms` : `${seconds(n).toFixed(3)} s`}${fps ? ` · ${(seconds(n) * fps).toFixed(2).replace(/\.?0+$/, '')} frames` : ''}`;
  }
  d.onClose = () => { asked++; };
  d.footer.append(h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), ok);
  update();
  go(v.start);
}

let lastChoice: AttributeId[] = ['fx', 'panCrop'];

/** Paste Event Attributes: what to take from the copied event; the last choice is offered again. */
export function pasteAttributesDialog(app: App): void {
  const src = attributeSources(app.clipboard);
  const name = (e: TimelineEvent | undefined) => (!e ? null : e.source.kind === 'media' ? app.project.assets[e.source.assetId]?.name ?? 'a media event' : 'generated media');
  const chosen = new Set<AttributeId>(lastChoice);
  const targets = app.selectedEvents().filter((e) => src[e.type]);
  const from = [src.video && `video from ${name(src.video)}`, src.audio && `audio from ${name(src.audio)}`].filter(Boolean).join(', ');
  const boxes = ATTRIBUTES.map((x) => ({ id: x.id, box: checkControl(x.label, chosen.has(x.id), (on) => { if (on) chosen.add(x.id); else chosen.delete(x.id); update(); }, x.help) }));
  const note = h('p', { class: 'hint' });
  const d = modal('Paste Event Attributes',
    h('p', {}, targets.length ? `Onto ${targets.length} selected event${targets.length === 1 ? '' : 's'}: ${from}.` : 'The copied events have no attributes for the selected ones: copy a video event for video events, an audio event for audio events.'),
    h('div', { class: 'attribute-list' }, ...boxes.map((b) => b.box.el)), note);
  const all = (on: boolean) => { for (const b of boxes) { b.box.set(on); if (on) chosen.add(b.id); else chosen.delete(b.id); } update(); };
  const ok = h('button', { type: 'button', class: 'primary', onclick: () => { lastChoice = [...chosen]; d.close(); app.pasteAttributes(chosen); } }, 'Paste');
  function update(): void {
    ok.disabled = !chosen.size || !targets.length;
    const sizes = new Set(targets.filter((e): e is VideoEvent => e.type === 'video').map((e) => sourceSize(app.project, e).join('×')));
    note.textContent = chosen.has('panCrop') && src.video && [...sizes].some((x) => x !== sourceSize(app.project, src.video!).join('×')) ? 'Some of these events have pictures of another size: the framing is fitted to them.' : 'Each event keeps its media, place, length and linked events.';
  }
  d.footer.append(h('button', { type: 'button', onclick: () => all(true) }, 'All'), h('button', { type: 'button', onclick: () => all(false) }, 'None'), h('span', { class: 'spacer' }), h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), ok);
  update();
}
