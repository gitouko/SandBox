/**
 * The preset bar of an effect editor and of Track Motion (0.2.2): a list of
 * factory and user presets (choosing one applies it), Save Preset… (asks
 * before overwriting a user preset; factory names are protected), Rename…
 * and Delete for user presets. The collection lives in `userPresets.ts`.
 */

import { deleteUserPreset, onUserPresetsChange, renameUserPreset, saveUserPreset, userPresetById, userPresetsOf, type PresetType, type SaveResult } from '../persist/userPresets.ts';
import type { Params } from '../core/params.ts';
import { FORMAT_VERSION } from '../core/projectFile.ts';
import { h, icon } from './dom.ts';
import { promptName } from './trackUi.ts';

export interface PresetBarOptions {
  type: PresetType;
  component: string;
  /** What the presets are of, for labels ("Gaussian Blur", "2D Shadow"). */
  label: string;
  factory: () => { name: string; params: Params }[];
  /** The values to save (at the keyframe cursor). */
  current: () => Params | null;
  apply: (name: string, params: Params) => void;
  notify: (text: string, kind?: 'info' | 'warn' | 'error') => void;
}

const REASONS: Record<Exclude<SaveResult, { ok: true }>['reason'], string> = {
  empty: 'A preset needs a name.',
  factory: 'Factory presets are protected: choose another name.',
  exists: 'A user preset with that name exists.',
  invalid: 'These values cannot be kept as a preset.',
  full: 'The preset collection is full.',
};

export function presetBar(o: PresetBarOptions): { el: HTMLElement; destroy(): void } {
  const select = h('select', { class: 'preset-select', 'aria-label': `${o.label} preset`, title: 'Choose a preset to apply it (at the keyframe cursor when the effect is animated)' });
  const rename = h('button', { type: 'button', title: 'Rename the chosen user preset', disabled: true }, 'Rename…');
  const del = h('button', { type: 'button', class: 'danger', title: 'Delete the chosen user preset (effects already using its values do not change)', disabled: true }, icon('trash', 14));
  const save = h('button', { type: 'button', title: 'Save the current values as a user preset' }, icon('save', 14), 'Save Preset…');
  let chosen = '';
  const fill = () => {
    const users = userPresetsOf(o.type, o.component);
    select.replaceChildren(
      h('option', { value: '' }, '(Choose a preset)'),
      h('optgroup', { label: 'Factory' }, ...o.factory().map((p, i) => h('option', { value: `f:${i}` }, p.name))),
      ...(users.length ? [h('optgroup', { label: 'User' }, ...users.map((p) => h('option', { value: `u:${p.id}` }, p.name)))] : []),
    );
    if (chosen.startsWith('u:') && !userPresetById(chosen.slice(2))) chosen = '';
    select.value = chosen;
    const user = chosen.startsWith('u:');
    rename.disabled = !user;
    del.disabled = !user;
  };
  select.addEventListener('change', () => {
    chosen = select.value;
    fill();
    if (chosen.startsWith('f:')) {
      const p = o.factory()[Number(chosen.slice(2))];
      if (p) o.apply(p.name, structuredClone(p.params));
    } else if (chosen.startsWith('u:')) {
      const p = userPresetById(chosen.slice(2));
      if (p) o.apply(p.name, structuredClone(p.params));
    }
  });
  select.addEventListener('keydown', (e) => e.stopPropagation());
  save.addEventListener('click', () => {
    const values = o.current();
    if (!values) return;
    const current = chosen.startsWith('u:') ? userPresetById(chosen.slice(2))?.name ?? '' : '';
    promptName(`Save ${o.label} Preset`, 'Name', current || 'My preset', (name) => {
      let r = saveUserPreset(o.type, o.component, name, values, FORMAT_VERSION);
      if (!r.ok && r.reason === 'exists') {
        if (!confirm(`Replace the user preset "${name}" of ${o.label} with these values?`)) return;
        r = saveUserPreset(o.type, o.component, name, values, FORMAT_VERSION, true);
      }
      if (!r.ok) { o.notify(REASONS[r.reason], 'warn'); return; }
      chosen = `u:${r.preset.id}`;
      fill();
      o.notify(`Saved the ${o.label} preset "${r.preset.name}".`);
    });
  });
  rename.addEventListener('click', () => {
    const p = userPresetById(chosen.slice(2));
    if (!p) return;
    promptName('Rename Preset', 'Name', p.name, (name) => {
      const r = renameUserPreset(p.id, name);
      if (!r.ok) o.notify(REASONS[r.reason], 'warn');
    });
  });
  del.addEventListener('click', () => {
    const p = userPresetById(chosen.slice(2));
    if (!p || !confirm(`Delete the user preset "${p.name}"? Effects that already use its values keep them.`)) return;
    deleteUserPreset(p.id);
    chosen = '';
    fill();
  });
  const off = onUserPresetsChange(fill);
  fill();
  return { el: h('div', { class: 'preset-bar' }, h('span', { class: 'field-label' }, 'Preset'), select, save, rename, del), destroy: off };
}
