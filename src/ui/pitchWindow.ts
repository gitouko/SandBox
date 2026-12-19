/**
 * Event Pitch (0.3.2): the audio events' own pitch, by touch as well as by keyboard. The same
 * property as Event Properties, the = and - keys and the Event Pitch preset of the Audio FX tab,
 * changed through the same App operations (one undo step a change); never an effect in the chain.
 *
 * Two kinds of change, kept apart because a selection can hold different pitches: the field sets
 * one value for every selected audio event, and the step buttons move each event from its own
 * pitch. Video events are never changed. The window stays open while the selection changes.
 */

import { formatPitch, type App } from '../app.ts';
import { MAX_PITCH, MIN_PITCH } from '../core/edit.ts';
import { fmt, h, numberControl, parseNumber } from './dom.ts';
import { toolWindow } from './toolWindow.ts';

/** Cents typed as semitones with two decimals, rounded once (no -0). */
const toCents = (st: number) => Math.round(st * 100) || 0;

export function eventPitchWindow(app: App): void {
  const w = toolWindow('event-pitch', 'Event Pitch', [280, 320], [340, 430]);
  w.el.classList.add('pitch-window');
  const audio = () => app.selectedEvents().flatMap((e) => (e.type === 'audio' ? [e] : []));
  const info = h('p', { class: 'pitch-info' });
  const setAll = (cents: number) => app.applyPitch(Math.min(MAX_PITCH, Math.max(MIN_PITCH, cents)));
  const field = numberControl('Pitch', 0, {
    step: 1, min: MIN_PITCH / 100, max: MAX_PITCH / 100, digits: 2, unit: 'st',
    title: 'One pitch for every selected audio event, in semitones with two decimals (cents). The length does not change',
    onInput: (st, final) => { if (final) setAll(toCents(st)); },
  });
  field.el.classList.add('pitch-field');
  // Not every on-screen number pad has a minus key: the sign has a button of its own.
  const sign = h('button', { type: 'button', class: 'pitch-sign', title: 'Change the sign (up ↔ down)', 'aria-label': 'Change the sign of the pitch' }, '±');
  // With a mouse the typed text stays in the field (one change); a finger's tap commits it first, then negates.
  sign.addEventListener('mousedown', (e) => e.preventDefault());
  sign.addEventListener('click', () => {
    const typed = document.activeElement === field.input ? parseNumber(field.input.value) : null;
    if (typed !== null) {
      field.input.value = fmt(-typed, 2);
      field.input.dispatchEvent(new Event('change'));
      field.input.blur();
      return;
    }
    const values = [...new Set(audio().map((e) => e.pitch))];
    if (values.length === 1 && values[0]) setAll(-values[0]);
  });
  const cents = h('span', { class: 'hint pitch-cents' });
  const step = (label: string, c: number, title: string) => h('button', { type: 'button', class: 'pitch-step', title, 'aria-label': title, onclick: () => app.shiftPitch(c) }, label);
  const rows: [string, number, string][] = [['cent', 1, 'cent'], ['semitone', 100, 'st'], ['octave', 1200, 'oct']];
  const steps = rows.map(([name, c, unit]) => h('div', { class: 'pitch-steps', role: 'group', 'aria-label': `By one ${name}` },
    step(`− 1 ${unit}`, -c, `Down one ${name} (each event from its own pitch)`),
    step(`+ 1 ${unit}`, c, `Up one ${name} (each event from its own pitch)`),
  ));
  const reset = h('button', { type: 'button', title: 'Back to the original pitch (0)', onclick: () => app.shiftPitch(0, true) }, 'Reset to 0');
  // The steps come first: what a finger reaches most, and opening the window brings up no keyboard.
  w.body.append(
    info,
    h('div', { class: 'section-label' }, 'Step each event from its own pitch'),
    ...steps,
    h('div', { class: 'section-label' }, 'Set one value for all'),
    h('div', { class: 'pitch-set' }, field.el, sign),
    cents,
    h('div', { class: 'button-row' }, reset),
    h('p', { class: 'hint' }, 'The events\' own pitch: the same as Event Properties and the = and − keys, not an Audio FX. Playback rate, length and position stay as they are.'),
  );
  const controls = () => [field, ...w.body.querySelectorAll<HTMLButtonElement>('button')];
  const refresh = () => {
    const sel = audio();
    const values = [...new Set(sel.map((e) => e.pitch))];
    const none = !sel.length;
    for (const c of controls()) {
      if (c instanceof HTMLButtonElement) c.disabled = none;
      else c.setDisabled(none);
    }
    if (none) {
      field.setMixed('');
      info.textContent = app.selection.size ? 'The selection has no audio events: select an audio event to change its pitch (video events have none).' : 'Select one or more audio events on the timeline.';
      cents.textContent = '';
      return;
    }
    if (values.length === 1) field.set(values[0] / 100);
    else field.setMixed(`${values.length} values`);
    info.textContent = `${sel.length === 1 ? '1 audio event' : `${sel.length} audio events`}: ${values.length === 1 ? formatPitch(values[0]) : `${values.length} different pitches (${values.slice(0, 3).map(formatPitch).join(', ')}${values.length > 3 ? ', …' : ''})`}`;
    cents.textContent = values.length === 1 ? `${values[0]} cents` : 'Steps keep their differences; a typed value replaces them.';
  };
  const off = app.subscribe(refresh);
  w.onClose = off;
  w.footer.append(h('button', { type: 'button', class: 'primary', onclick: () => w.close() }, 'Close'));
  refresh();
}
