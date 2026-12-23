/**
 * Settings & Configurations (0.3.0): every application preference in one searchable window, beside
 * the configurations that already existed in separate places (window layouts, render setups, new-
 * project and track defaults, presets), named settings profiles, and a local backup of any of them.
 *
 * Changes apply at once, exactly as the same switches do in the menus and toolbars (they are the same
 * preferences, so both always agree). Settings of the open project are not here: they belong to the
 * project and its undo history, and the window links to Project Properties for them.
 */

import { APP_VERSION, type App } from '../app.ts';
import { DEFAULT_PREFS, PREF_META, SETTINGS_GROUPS, type PrefMeta, type Prefs, type SettingsGroup } from '../persist/prefs.ts';
import { CONFIG_VERSION, MAX_PROFILES, SCOPES, applicationPrefs, buildBackup, mergeNamed, parseBackup, validProfiles, type ParsedBackup, type Scope, type SettingsProfile } from '../persist/config.ts';
import { onStoredElsewhere, store, storageEstimate, storageStatus, requestPersistence, type RecoveryEntry } from '../persist/store.ts';
import { allUserPresets, importUserPresets, replaceAllUserPresets, usablePresets } from '../persist/userPresets.ts';
import { FACTORY_LAYOUTS, MAX_LAYOUTS, deleteLayout, renameLayout, saveLayout, setLayouts, userLayouts, type WindowLayout } from './layouts.ts';
import { MAX_OUTPUT_SETUPS, type OutputSetup } from '../core/output.ts';
import { rateLabel } from '../core/time.ts';
import { normalizeHex } from './color.ts';
import { probe, type Probe } from '../capabilities.ts';
import { checkControl, formatBytes, h, numberControl } from './dom.ts';
import { modal } from './dialogs.ts';
import { promptName } from './trackUi.ts';
import { chooseTextFile, saveTextFile } from './files.ts';

/** What the window needs from the workspace. */
export interface SettingsHost {
  applyLayout(l: WindowLayout): void;
  currentLayout(name: string): WindowLayout;
  paneSizes(): { side?: number; upper?: number } | null;
  setPaneSizes(l: { side?: number; upper?: number }): void;
  projectProperties(): void;
  welcome(): void;
  restore(entry: RecoveryEntry): Promise<void>;
  clearRecent(): void;
  recentCount(): number;
}

const SWATCHES = ['#769ddc', '#4fb0a5', '#8bc06a', '#e0b84c', '#e3874f', '#d96c7c', '#b48ade', '#9aa1ab'];
const BACKGROUNDS = ['#191b1e', '#000000', '#1b2433', '#1f2b25', '#2b2024', '#5b6068', '#c9ccd1', '#f0ece2', '#ffffff'];
const PROFILES_KEY = 'settingsProfiles';

let profiles: SettingsProfile[] = [];
let profilesLoaded: Promise<void> | null = null;
const loadProfiles = () => (profilesLoaded ??= store.loadPref<unknown>(PROFILES_KEY).then((v) => { profiles = validProfiles(v); }).catch(() => {}));
const saveProfiles = () => void store.savePref(PROFILES_KEY, profiles).catch(() => {});
onStoredElsewhere(PROFILES_KEY, () => { profilesLoaded = null; void loadProfiles(); });

interface Row { el: HTMLElement; text: string; sync?: () => void }

const reachNote: Record<PrefMeta['reach'], string> = {
  interface: '',
  editing: '',
  monitor: 'Heard only, never rendered',
  output: 'Affects rendered files',
};

export function openSettings(app: App, host: SettingsHost, start: SettingsGroup = 'appearance'): void {
  void loadProfiles();
  const rowsByGroup = new Map<SettingsGroup, Row[]>();
  const add = (g: SettingsGroup, row: Row) => rowsByGroup.set(g, [...(rowsByGroup.get(g) ?? []), row]);
  const section = (g: SettingsGroup, title: string, ...content: (Node | string)[]) => add(g, { el: h('div', { class: 'setting-section' }, h('h3', {}, title), ...content), text: `${title} ${content.map((c) => (typeof c === 'string' ? c : c.textContent)).join(' ')}` });

  for (const g of SETTINGS_GROUPS) rowsByGroup.set(g.id, []);
  // Appearance first: the theme, then the two colors, which have their own controls.
  add('appearance', prefRow(app, 'theme', PREF_META.theme!));
  add('appearance', colorRow(app, 'background', BACKGROUNDS));
  add('appearance', colorRow(app, 'accent', SWATCHES, [accentSample()]));
  for (const [key, meta] of Object.entries(PREF_META) as [keyof Prefs, PrefMeta][]) if (key !== 'accent' && key !== 'theme' && key !== 'background') add(meta.group, prefRow(app, key, meta));

  section('general', 'Welcome', h('div', { class: 'button-row' }, h('button', { type: 'button', onclick: () => { d.close(); host.welcome(); } }, 'Open the Welcome window')));
  section('editing', 'This project', h('p', { class: 'hint' }, 'Grid spacing, the ruler, frame rate, size, resampling and the missing plug-ins policy belong to the open project: they are saved with it and undone with it.'),
    h('div', { class: 'button-row' }, h('button', { type: 'button', onclick: () => { d.close(); host.projectProperties(); } }, 'Project Properties…')));
  add('preview', capabilityRow('This browser', ['Decode', 'Files', 'Other']));
  add('rendering', capabilityRow('What this browser can write', ['Encode']));
  add('rendering', renderSetupsRow(app));
  add('rendering', projectDefaultsRow(app));
  add('rendering', trackDefaultsRow(app));
  add('workspace', layoutsRow(app, host));
  add('storage', storageRow(app));
  add('storage', recoveryRow(host, () => d.close()));
  add('storage', profilesRow(app));
  add('storage', backupRow(app, host));
  add('storage', resetRow(app, host));

  const search = h('input', { type: 'search', class: 'settings-search', placeholder: 'Search settings', 'aria-label': 'Search settings', spellcheck: 'false' });
  const pane = h('div', { class: 'settings-pane', role: 'tabpanel', tabindex: '-1' });
  const navButtons = SETTINGS_GROUPS.map((g) => h('button', { type: 'button', class: 'settings-nav-item', role: 'tab', 'data-group': g.id, onclick: () => show(g.id) }, g.label));
  const nav = h('nav', { class: 'settings-nav', role: 'tablist', 'aria-orientation': 'vertical', 'aria-label': 'Settings groups' }, ...navButtons);
  nav.addEventListener('keydown', (e) => {
    const i = navButtons.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0 || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? navButtons.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + navButtons.length) % navButtons.length;
    navButtons[n].focus();
    navButtons[n].click();
  });
  let current = start;
  const groupFooter = h('div', { class: 'button-row settings-group-actions' });
  const show = (g: SettingsGroup) => {
    current = g;
    search.value = '';
    for (const b of navButtons) { const on = b.dataset.group === g; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); }
    const label = SETTINGS_GROUPS.find((x) => x.id === g)!.label;
    const resettable = Object.entries(PREF_META).filter(([, m]) => m!.group === g).map(([k]) => k as keyof Prefs);
    groupFooter.replaceChildren(...(resettable.length ? [h('button', { type: 'button', class: 'danger', onclick: () => {
      if (!confirm(`Put the ${label} settings back to SandBox's defaults? Projects, layouts and presets are not changed.`)) return;
      app.setPrefs(Object.fromEntries(resettable.map((k) => [k, DEFAULT_PREFS[k]])) as Partial<Prefs>);
      app.notify(`${label} settings restored to their defaults.`);
    } }, `Restore ${label} defaults`)] : []));
    pane.replaceChildren(h('h2', {}, label), ...(rowsByGroup.get(g) ?? []).map((r) => r.el), groupFooter);
    pane.scrollTop = 0;
  };
  search.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase();
    if (!q) { show(current); return; }
    const words = q.split(/\s+/);
    const found: Node[] = [];
    for (const g of SETTINGS_GROUPS) {
      const hits = (rowsByGroup.get(g.id) ?? []).filter((r) => words.every((w) => r.text.toLowerCase().includes(w)));
      if (hits.length) found.push(h('h2', {}, g.label), ...hits.map((r) => r.el));
    }
    for (const b of navButtons) { b.classList.remove('on'); b.setAttribute('aria-selected', 'false'); }
    pane.replaceChildren(...(found.length ? found : [h('p', { class: 'hint' }, `No setting matches "${search.value.trim()}".`)]));
  });
  search.addEventListener('keydown', (e) => { if (e.key === 'Escape' && search.value) { e.stopPropagation(); search.value = ''; show(current); } });

  const d = modal('Settings & Configurations', search, h('div', { class: 'settings-layout' }, nav, pane));
  d.el.classList.add('settings-window');
  d.footer.append(h('span', { class: 'hint spacer' }, 'Changes apply at once and are kept by this browser.'), h('button', { type: 'button', class: 'primary', onclick: () => d.close() }, 'Close'));
  const sync = () => { for (const list of rowsByGroup.values()) for (const r of list) r.sync?.(); };
  const off = app.subscribe(sync);
  d.onClose = off;
  show(start);
  sync();
  setTimeout(() => search.focus(), 0);
}

/** A row for one preference, drawn from its metadata; `sync` shows the current value (a menu may change it meanwhile). */
function prefRow(app: App, key: keyof Prefs, meta: PrefMeta): Row {
  const id = `pref-${key}`;
  const desc = h('p', { class: 'setting-desc', id: `${id}-desc` }, meta.description, ...(reachNote[meta.reach] ? [h('span', { class: `setting-reach ${meta.reach}` }, reachNote[meta.reach])] : []), ...(meta.also ? [h('span', { class: 'setting-also' }, `Also: ${meta.also}`)] : []));
  const text = `${meta.label} ${meta.description} ${meta.also ?? ''} ${meta.keywords ?? ''} ${reachNote[meta.reach]}`;
  const value = DEFAULT_PREFS[key];
  if (typeof value === 'boolean') {
    const c = checkControl(meta.label, app.prefs[key] as boolean, (v) => app.setPref(key, v as Prefs[typeof key]));
    (c.el.querySelector('input') as HTMLInputElement).setAttribute('aria-describedby', `${id}-desc`);
    return { el: h('div', { class: 'setting-row' }, c.el, desc), text, sync: () => c.set(app.prefs[key] as boolean) };
  }
  if (meta.options) {
    const sel = h('select', { id, 'aria-describedby': `${id}-desc` }, ...meta.options.map((o) => h('option', { value: String(o.value) }, o.label)));
    sel.addEventListener('change', () => {
      const o = meta.options!.find((x) => String(x.value) === sel.value);
      if (o) app.setPref(key, o.value as Prefs[typeof key]);
    });
    return { el: h('div', { class: 'setting-row' }, h('label', { class: 'field wide', for: id }, h('span', { class: 'field-label' }, meta.label), sel), desc), text, sync: () => { sel.value = String(app.prefs[key]); } };
  }
  if (meta.number) {
    const n = meta.number;
    const f = n.factor ?? 1;
    const c = numberControl(meta.label, (app.prefs[key] as number) * f, { step: n.step, min: n.min, max: n.max, digits: n.digits ?? 0, unit: n.unit, onInput: (v, final) => { if (final) app.setPref(key, (v / f) as Prefs[typeof key]); } });
    c.input.setAttribute('aria-describedby', `${id}-desc`);
    return { el: h('div', { class: 'setting-row' }, c.el, desc), text, sync: () => c.set((app.prefs[key] as number) * f) };
  }
  return { el: h('div', { class: 'setting-row' }, h('span', {}, meta.label), desc), text };
}

/** A color of the interface: any RGB color, by picker, HEX or RGB text, or a suggested swatch; validated, kept, and reset. It shows at once. */
function colorRow(app: App, key: 'accent' | 'background', swatches: readonly string[], more: (Node | string)[] = []): Row {
  const meta = PREF_META[key]!;
  const what = key === 'accent' ? 'Accent' : 'Background';
  // The color there was when this window opened, to go back to after trying others.
  const [first, firstTheme] = [app.prefs[key], app.prefs.theme];
  const picker = h('input', { type: 'color', 'aria-label': `${what} color picker`, value: app.prefs[key] });
  const text = h('input', { type: 'text', class: 'accent-text', 'aria-label': `${what} color as HEX or RGB`, spellcheck: 'false', maxlength: '24', value: app.prefs[key], title: '#rrggbb, #rgb, or red, green, blue (0–255)' });
  const note = h('span', { class: 'hint', 'aria-live': 'polite' });
  const set = (hex: string) => {
    if (key === 'accent') { if (hex !== app.prefs.accent) app.setPref('accent', hex); } else if (hex !== app.prefs.background || app.prefs.theme !== 'custom') app.setPrefs({ background: hex, theme: 'custom' });
  };
  picker.addEventListener('input', () => set(picker.value));
  const typed = () => {
    const hex = normalizeHex(text.value);
    text.setAttribute('aria-invalid', String(!hex));
    note.textContent = hex ? '' : 'Type a color as #rrggbb, #rgb or three numbers from 0 to 255.';
    if (hex) set(hex);
  };
  text.addEventListener('change', typed);
  text.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') typed(); if (e.key === 'Escape') { text.value = app.prefs[key]; note.textContent = ''; } });
  const list = h('div', { class: 'swatches', role: 'group', 'aria-label': `Suggested ${key}s` }, ...swatches.map((c) => h('button', { type: 'button', class: 'swatch', style: `background:${c}`, title: c, 'aria-label': `${what} ${c}`, onclick: () => set(c) })));
  const reset = h('button', { type: 'button', title: `Back to ${DEFAULT_PREFS[key]}`, onclick: () => (key === 'accent' ? set(DEFAULT_PREFS.accent) : app.setPrefs({ background: DEFAULT_PREFS.background })) }, 'Reset');
  const back = h('button', { type: 'button', title: 'The color there was when this window opened', onclick: () => { if (key === 'accent') set(first); else app.setPrefs({ background: first, theme: firstTheme }); /* It turns itself off: the window keeps the keyboard. */ reset.focus(); } }, 'Undo');
  const rgb = h('span', { class: 'hint mono' });
  const el = h('div', { class: 'setting-row accent-row' },
    h('div', { class: 'field wide' }, h('span', { class: 'field-label' }, meta.label), picker, text, reset, back),
    list, ...more, h('p', { class: 'setting-desc' }, meta.description, ' ', rgb), note);
  return {
    el, text: `${meta.label} ${meta.description} ${meta.keywords}`,
    sync: () => {
      const v = app.prefs[key];
      if (picker.value !== v) picker.value = v;
      if (document.activeElement !== text) text.value = v;
      back.disabled = v === first && (key === 'accent' || app.prefs.theme === firstTheme);
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16));
      rgb.textContent = `RGB ${r}, ${g}, ${b}`;
    },
  };
}

/** How the accent looks where it is used. */
const accentSample = (): HTMLElement => h('div', { class: 'accent-sample', 'aria-hidden': 'true' },
  h('button', { type: 'button', class: 'primary', tabindex: '-1' }, 'Primary'),
  h('span', { class: 'sample-check' }, h('input', { type: 'checkbox', checked: true, tabindex: '-1' }), 'Checked'),
  h('span', { class: 'sample-tab' }, 'Active tab'),
  h('span', { class: 'sample-focus' }, 'Focus'));

function capabilityRow(title: string, groups: Probe['group'][]): Row {
  const table = h('table', { class: 'capabilities' }, h('tr', {}, h('td', { colspan: '3', class: 'hint' }, 'Measuring…')));
  void probe().then((list) => {
    const rows = list.filter((p) => groups.includes(p.group));
    table.replaceChildren(...rows.map((p) => h('tr', {}, h('td', {}, p.label), h('td', { class: `cap ${p.support}` }, p.support === 'yes' ? 'Yes' : p.support === 'no' ? 'No' : 'Unknown'), h('td', { class: 'hint' }, p.note ?? ''))));
  });
  return { el: h('div', { class: 'setting-section' }, h('h3', {}, title), table, h('p', { class: 'hint' }, 'Measured in this browser when SandBox opened; another browser or device can differ.')), text: `${title} codecs formats decode encode browser support capability H.264 AAC Opus VP9 FLAC` };
}

function renderSetupsRow(app: App): Row {
  const list = h('ul', { class: 'config-list' });
  let shown = '';
  const draw = () => {
    const setups = app.prefs.outputs;
    // Rebuilt only when the list changed: the window is refreshed with every repaint (playback, notices).
    const key = JSON.stringify(setups);
    if (key === shown) return;
    shown = key;
    list.replaceChildren(...(setups.length ? setups.map((s) => h('li', {}, h('span', { class: 'config-name' }, s.name), h('span', { class: 'hint' }, describeSetup(s)),
      h('button', { type: 'button', onclick: () => promptName('Rename Render Setup', 'Name', s.name, (name) => {
        const n = name.trim().slice(0, 80);
        if (!n || n === s.name) return;
        if (app.prefs.outputs.some((x) => x.name === n)) { app.notify(`A render setup named "${n}" exists already.`, 'warn'); return; }
        app.setPrefs({ outputs: app.prefs.outputs.map((x) => (x === s ? { ...x, name: n } : x)), lastOutput: app.prefs.lastOutput === s.name ? n : app.prefs.lastOutput });
      }) }, 'Rename…'),
      h('button', { type: 'button', onclick: () => {
        if (app.prefs.outputs.length >= MAX_OUTPUT_SETUPS) { app.notify(`There are ${MAX_OUTPUT_SETUPS} render setups already.`, 'warn'); return; }
        let n = `${s.name} copy`;
        for (let i = 2; app.prefs.outputs.some((x) => x.name === n); i++) n = `${s.name} copy ${i}`;
        app.setPref('outputs', [...app.prefs.outputs, { ...structuredClone(s), name: n }]);
      } }, 'Duplicate'),
      h('button', { type: 'button', class: 'danger', onclick: () => { if (confirm(`Delete the render setup "${s.name}"?`)) app.setPrefs({ outputs: app.prefs.outputs.filter((x) => x !== s), lastOutput: app.prefs.lastOutput === s.name ? '' : app.prefs.lastOutput }); } }, 'Delete'),
    )) : [h('li', { class: 'hint' }, 'None yet: in Render As, set a size, rate and format, then Save Setup.')]));
  };
  return { el: h('div', { class: 'setting-section' }, h('h3', {}, 'Render setups'), list), text: 'render setups output templates size rate format bitrate', sync: draw };
}

function describeSetup(s: OutputSetup): string {
  const parts = [s.container.toUpperCase()];
  if (s.picture) parts.push(`${s.picture.width}×${s.picture.height}`, `${rateLabel(s.picture.rate)} fps`, s.picture.fit === 'stretch' ? 'stretched' : 'letterboxed');
  if (s.bitrate) parts.push(`${s.bitrate} Mb/s`);
  if (s.wavBits) parts.push(`${s.wavBits === 32 ? '32-bit float' : `${s.wavBits}-bit`}`);
  return parts.join(', ');
}

function projectDefaultsRow(app: App): Row {
  const summary = h('p', { class: 'hint' });
  const reset = h('button', { type: 'button', onclick: () => { if (confirm('New projects start with SandBox\'s own settings again? Open and saved projects do not change.')) app.resetNewProjectSettings(); } }, 'Use SandBox\'s defaults');
  const el = h('div', { class: 'setting-section' }, h('h3', {}, 'New-project defaults'), summary,
    h('div', { class: 'button-row' },
      h('button', { type: 'button', onclick: () => { app.setNewProjectSettings(app.project.settings); } }, 'Use the open project\'s settings'),
      reset),
    h('p', { class: 'hint' }, 'Applies to projects created from now on, never to open or saved ones.'));
  return {
    el, text: 'new project defaults template size frame rate sample rate ruler',
    sync: () => {
      const s = app.newProjectDefaults;
      summary.textContent = s ? `${s.width}×${s.height}, ${rateLabel(s.rate)} fps, ${s.sampleRate.toLocaleString('en-US')} Hz${s.ruler ? `, ruler ${s.ruler.bpm} BPM` : ''}.` : 'SandBox\'s own (1920×1080, 30 fps, 48,000 Hz).';
      reset.disabled = !s;
    },
  };
}

function trackDefaultsRow(app: App): Row {
  const summary = h('p', { class: 'hint' });
  const reset = h('button', { type: 'button', onclick: () => { if (confirm('New tracks start with SandBox\'s own properties again? Existing tracks do not change.')) app.resetTrackDefaults(); } }, 'Use SandBox\'s defaults');
  return {
    el: h('div', { class: 'setting-section' }, h('h3', {}, 'Default track properties'), summary, h('div', { class: 'button-row' }, reset), h('p', { class: 'hint' }, 'Set them from a track\'s menu: Set Default Track Properties.')),
    text: 'default track properties volume pan composite track fx',
    sync: () => {
      const d = app.trackDefaults;
      const parts: string[] = [];
      if (d.audio?.volume !== undefined) parts.push(`audio volume ${(20 * Math.log10(Math.max(1e-6, d.audio.volume))).toFixed(1)} dB`);
      if (d.audio?.panType) parts.push(`pan type ${d.audio.panType}`);
      if (d.audio?.audioEffects?.length) parts.push(`${d.audio.audioEffects.length} audio track FX`);
      if (d.video?.compositeMode) parts.push(`compositing ${d.video.compositeMode}`);
      if (d.video?.videoEffects?.length) parts.push(`${d.video.videoEffects.length} video track FX`);
      summary.textContent = parts.length ? `New tracks start with ${parts.join(', ')}.` : 'SandBox\'s own.';
      reset.disabled = !parts.length;
    },
  };
}

function layoutsRow(app: App, host: SettingsHost): Row {
  const list = h('ul', { class: 'config-list' });
  let shown = '';
  const draw = (force = false) => {
    const mine = userLayouts();
    const key = JSON.stringify(mine);
    if (key === shown && !force) return;
    shown = key;
    list.replaceChildren(
      ...FACTORY_LAYOUTS.map((l) => h('li', {}, h('span', { class: 'config-name' }, l.name), h('span', { class: 'hint' }, 'SandBox'), h('button', { type: 'button', onclick: () => host.applyLayout(l) }, 'Apply'))),
      ...mine.map((l) => h('li', {}, h('span', { class: 'config-name' }, l.name), h('span', { class: 'hint' }, 'Yours'),
        h('button', { type: 'button', onclick: () => host.applyLayout(l) }, 'Apply'),
        h('button', { type: 'button', onclick: () => promptName('Rename Window Layout', 'Name', l.name, (n) => {
          const r = renameLayout(l.name, n);
          if (r !== 'renamed') app.notify(r === 'factory' ? 'That is the name of one of SandBox\'s own layouts.' : r === 'exists' ? `A layout named "${n.trim()}" exists already.` : 'Type a name.', 'warn');
          draw();
        }) }, 'Rename…'),
        h('button', { type: 'button', onclick: () => {
          let n = `${l.name} copy`;
          for (let i = 2; userLayouts().some((x) => x.name.toLowerCase() === n.toLowerCase()); i++) n = `${l.name} copy ${i}`;
          if (saveLayout({ ...l, name: n }) === 'full') app.notify(`There are ${MAX_LAYOUTS} layouts already: delete one first.`, 'warn');
          draw();
        } }, 'Duplicate'),
        h('button', { type: 'button', class: 'danger', onclick: () => { if (confirm(`Delete the window layout "${l.name}"?`)) { deleteLayout(l.name); draw(); } } }, 'Delete'))),
    );
  };
  const saveCurrent = h('button', { type: 'button', onclick: () => promptName('Save Window Layout', 'Layout name', '', (name) => {
    const r = saveLayout(host.currentLayout(name));
    app.notify(r === 'saved' ? `Window layout "${name}" saved.` : r === 'factory' ? 'That is the name of one of SandBox\'s own layouts: choose another.' : `There are ${MAX_LAYOUTS} layouts already: delete one first.`, r === 'saved' ? 'info' : 'warn');
    draw();
  }) }, 'Save the current arrangement…');
  const resetSizes = h('button', { type: 'button', onclick: () => host.applyLayout(FACTORY_LAYOUTS[0]) }, 'Restore the default arrangement');
  return {
    el: h('div', { class: 'setting-section' }, h('h3', {}, 'Window layouts'), list, h('div', { class: 'button-row' }, saveCurrent, resetSizes),
      h('p', { class: 'hint' }, 'Alt+1 to Alt+3 apply SandBox\'s layouts, Alt+4 on yours; Ctrl+Alt+D the default. On a tablet or phone the panes stack to fit the screen, whatever the layout.')),
    text: 'window layouts workspace arrangement panes panels save rename duplicate delete restore default',
    sync: draw,
  };
}

function storageRow(app: App): Row {
  const status = h('ul', { class: 'storage-status' });
  const keep = h('button', { type: 'button', onclick: async () => {
    const ok = await requestPersistence();
    app.notify(ok ? 'The browser will keep SandBox\'s storage unless you clear it yourself.' : 'The browser did not agree to keep the storage persistently (it may decide by itself how often you use the site).', ok ? 'info' : 'warn');
    void draw();
  } }, 'Ask the browser to keep this site\'s storage');
  const draw = async () => {
    const est = await storageEstimate();
    const items: (string | Node)[] = [];
    items.push(storageStatus.unavailable ? `Not available: ${storageStatus.unavailable}. Settings and autosave last until the page closes; save projects to files.` : 'Available.');
    items.push(est.persisted === null ? 'Persistence: unknown in this browser.' : est.persisted ? 'Persistent: the browser keeps it unless you clear it.' : 'Not persistent: the browser may clear it when space runs low.');
    if (est.usage !== null && est.quota !== null) items.push(`Used: ${formatBytes(est.usage)} of about ${formatBytes(est.quota)}.`);
    items.push(storageStatus.lastAutosave ? `Last autosave: ${new Date(storageStatus.lastAutosave).toLocaleTimeString()}.` : 'No autosave written in this tab yet (it is written 1.5 s after a change).');
    if (storageStatus.lastFailure) items.push(`Last failure: ${storageStatus.lastFailure.what}, ${storageStatus.lastFailure.message} (${new Date(storageStatus.lastFailure.at).toLocaleTimeString()}).`);
    status.replaceChildren(...items.map((t) => h('li', {}, t)));
    keep.disabled = est.persisted === true || !!storageStatus.unavailable;
  };
  void draw();
  return {
    el: h('div', { class: 'setting-section' }, h('h3', {}, 'Browser storage'), status, h('div', { class: 'button-row' }, keep),
      h('p', { class: 'hint' }, 'Autosave and these settings live in this browser, for this site only. They are a safety net, not a backup: a saved .sbx file is the durable copy of a project, and a configuration backup (below) the durable copy of your settings. Another browser, device or address starts empty.')),
    text: 'storage indexeddb quota persistent autosave status failure space',
  };
}

function recoveryRow(host: SettingsHost, closeWindow: () => void): Row {
  const list = h('ul', { class: 'config-list' });
  const draw = async () => {
    let entries: RecoveryEntry[] = [];
    try { entries = await store.listRecovery(); } catch { list.replaceChildren(h('li', { class: 'hint' }, 'Storage is not available.')); return; }
    list.replaceChildren(...(entries.length ? entries.map((r) => h('li', {},
      h('span', { class: 'config-name' }, r.name),
      h('span', { class: 'hint' }, `${new Date(r.savedAt).toLocaleString()}${r.unsaved !== false ? ', unsaved changes' : ', saved to its file'}${r.live ? ', open in another tab' : ''}`),
      h('button', { type: 'button', disabled: r.live, onclick: () => { closeWindow(); void host.restore(r); } }, 'Restore'),
      h('button', { type: 'button', class: 'danger', disabled: r.live, onclick: async () => {
        if (r.unsaved !== false && !confirm(`Delete the autosave of "${r.name}"? Its unsaved changes cannot be recovered afterwards.`)) return;
        await store.deleteRecovery(r.key).catch(() => {});
        void draw();
      } }, 'Delete'),
    )) : [h('li', { class: 'hint' }, 'No other autosaves: only this tab\'s own, which is offered after a crash or when the tab closes.')]));
  };
  void draw();
  return { el: h('div', { class: 'setting-section' }, h('h3', {}, 'Recover projects'), list), text: 'recover recovery autosave restore crash unsaved tab' };
}

function profilesRow(app: App): Row {
  const list = h('ul', { class: 'config-list' });
  const draw = () => list.replaceChildren(...(profiles.length ? profiles.map((p) => h('li', {},
    h('span', { class: 'config-name' }, p.name), h('span', { class: 'hint' }, p.savedAt ? new Date(p.savedAt).toLocaleDateString() : ''),
    h('button', { type: 'button', onclick: () => { if (confirm(`Apply the settings profile "${p.name}"? Its ${Object.keys(p.prefs).length} settings replace the current ones.`)) { app.setPrefs(p.prefs); app.notify(`Settings profile "${p.name}" applied.`); } } }, 'Apply'),
    h('button', { type: 'button', onclick: () => promptName('Rename Settings Profile', 'Name', p.name, (n) => {
      const name = n.trim().slice(0, 60);
      if (!name || profiles.some((x) => x !== p && x.name.toLowerCase() === name.toLowerCase())) { app.notify('Choose a name no other profile has.', 'warn'); return; }
      profiles = profiles.map((x) => (x === p ? { ...x, name } : x)); saveProfiles(); draw();
    }) }, 'Rename…'),
    h('button', { type: 'button', onclick: () => {
      if (profiles.length >= MAX_PROFILES) { app.notify(`There are ${MAX_PROFILES} profiles already.`, 'warn'); return; }
      let n = `${p.name} copy`;
      for (let i = 2; profiles.some((x) => x.name.toLowerCase() === n.toLowerCase()); i++) n = `${p.name} copy ${i}`;
      profiles = [...profiles, { ...p, name: n, savedAt: Date.now() }]; saveProfiles(); draw();
    } }, 'Duplicate'),
    h('button', { type: 'button', class: 'danger', onclick: () => { if (confirm(`Delete the settings profile "${p.name}"?`)) { profiles = profiles.filter((x) => x !== p); saveProfiles(); draw(); } } }, 'Delete'),
  )) : [h('li', { class: 'hint' }, 'None yet.')]));
  void loadProfiles().then(draw);
  const save = h('button', { type: 'button', onclick: () => promptName('Save Settings Profile', 'Profile name', '', (n) => {
    const name = n.trim().slice(0, 60);
    if (!name) return;
    const i = profiles.findIndex((x) => x.name.toLowerCase() === name.toLowerCase());
    if (i >= 0 && !confirm(`Replace the settings profile "${profiles[i].name}"?`)) return;
    if (i < 0 && profiles.length >= MAX_PROFILES) { app.notify(`There are ${MAX_PROFILES} profiles already.`, 'warn'); return; }
    const made: SettingsProfile = { name, prefs: applicationPrefs(app.prefs), savedAt: Date.now() };
    profiles = i >= 0 ? profiles.map((x, k) => (k === i ? made : x)) : [...profiles, made];
    saveProfiles(); draw();
    app.notify(`Settings profile "${name}" saved.`);
  }) }, 'Save the current settings as a profile…');
  return { el: h('div', { class: 'setting-section' }, h('h3', {}, 'Settings profiles'), list, h('div', { class: 'button-row' }, save), h('p', { class: 'hint' }, 'A profile is a named snapshot of the settings in this window (not layouts, render setups or presets), for switching between, say, a desk and a tablet.')), text: 'settings profiles configurations named snapshot apply' };
}

function backupRow(app: App, host: SettingsHost): Row {
  const exportBtn = h('button', { type: 'button', onclick: () => exportDialog(app, host) }, 'Back up to a file…');
  const importBtn = h('button', { type: 'button', onclick: async () => {
    const text = await chooseTextFile('.json,application/json');
    if (text === null) return;
    let parsed: ParsedBackup;
    try { parsed = parseBackup(text); } catch (e) { app.notify((e as Error).message, 'error'); return; }
    importDialog(app, host, parsed);
  } }, 'Restore from a file…');
  return { el: h('div', { class: 'setting-section' }, h('h3', {}, 'Back up and restore'), h('div', { class: 'button-row' }, exportBtn, importBtn),
    h('p', { class: 'hint' }, 'A backup is a small file with the parts you choose. It never contains projects, media, recent files or anything that names a place on your computer. Restoring shows what the file holds first and lets you merge or replace.')),
  text: 'backup restore export import configuration file move computer' };
}

function exportDialog(app: App, host: SettingsHost): void {
  const picked = new Set<Scope>(SCOPES.map((s) => s.id));
  const boxes = SCOPES.map((s) => checkControl(s.label, true, (v) => { if (v) picked.add(s.id); else picked.delete(s.id); go.disabled = !picked.size; }, s.description));
  const d = modal('Back Up Settings', h('p', {}, 'Include:'), ...boxes.map((b) => b.el));
  d.el.classList.add('properties');
  const go = h('button', { type: 'button', class: 'primary', onclick: async () => {
    await loadProfiles();
    let projectDefaults: unknown = app.newProjectDefaults;
    if (projectDefaults === null) projectDefaults = undefined;
    const backup = buildBackup({ prefs: app.prefs, profiles, layout: host.paneSizes(), layouts: userLayouts(), projectDefaults, trackDefaults: app.trackDefaults, presets: allUserPresets() }, picked, APP_VERSION);
    d.close();
    try {
      const date = new Date().toISOString().slice(0, 10);
      if (await saveTextFile(`SandBox settings ${date}.json`, JSON.stringify(backup, null, 1), 'SandBox settings backup', '.json')) app.notify('Settings backed up.');
    } catch (e) { app.notify(`Could not write the backup: ${(e as Error).message}`, 'error'); }
  } }, 'Save…');
  d.footer.append(h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), go);
}

function importDialog(app: App, host: SettingsHost, b: ParsedBackup): void {
  type Choice = { id: Scope; label: string; detail: string; list: boolean };
  const choices: Choice[] = [];
  if (b.application) choices.push({ id: 'application', label: 'Application settings', detail: `${Object.keys(b.application).length} settings${b.rejected ? `; ${b.rejected} not usable here, left as they are` : ''}`, list: false });
  if (b.profiles) choices.push({ id: 'profiles', label: 'Settings profiles', detail: `${b.profiles.length}`, list: true });
  if (b.workspace) choices.push({ id: 'workspace', label: 'Window layouts', detail: `${b.workspace.layouts.length} layouts and the pane sizes`, list: true });
  if (b.projectDefaults) choices.push({ id: 'projectDefaults', label: 'New-project defaults', detail: 'replace the current ones', list: false });
  if (b.trackDefaults) choices.push({ id: 'trackDefaults', label: 'Default track properties', detail: 'replace the current ones', list: false });
  if (b.renderSetups) choices.push({ id: 'renderSetups', label: 'Render setups', detail: `${b.renderSetups.length}`, list: true });
  if (b.presets) {
    let usable = 0;
    try { usable = usablePresets(b.presets).list.length; } catch { usable = 0; }
    const total = b.presetCount ?? 0;
    if (usable) choices.push({ id: 'presets', label: 'Presets', detail: `${usable}${usable < total ? ` usable of ${total}` : ''}`, list: true });
  }
  if (!choices.length) { app.notify('This backup holds nothing this SandBox can use.', 'warn'); return; }
  const picked = new Set<Scope>(choices.map((c) => c.id));
  const mode = h('select', { 'aria-label': 'Lists' }, h('option', { value: 'merge' }, 'Merge: add new names, keep mine where both have one'), h('option', { value: 'overwrite' }, 'Merge: add new names, the backup\'s win where both have one'), h('option', { value: 'replace' }, 'Replace mine with the backup\'s'));
  const d = modal('Restore Settings',
    h('p', {}, `Made by SandBox ${b.savedWith}.${b.newer ? ` It is newer than this version (${APP_VERSION}, backup format ${CONFIG_VERSION}): what this version understands is restored, the rest is ignored.` : ''}`),
    ...choices.map((c) => checkControl(`${c.label} (${c.detail})`, true, (v) => { if (v) picked.add(c.id); else picked.delete(c.id); }).el),
    h('label', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Lists'), mode),
    h('p', { class: 'hint' }, 'Projects are never changed. Nothing is written until you choose Restore.'));
  d.el.classList.add('properties');
  d.footer.append(h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), h('button', { type: 'button', class: 'primary', onclick: async () => {
    const m = mode.value === 'replace' ? 'replace' : 'merge';
    const overwrite = mode.value !== 'merge';
    const done: string[] = [];
    if (picked.has('application') && b.application) { app.setPrefs(b.application); done.push(`${Object.keys(b.application).length} settings`); }
    if (picked.has('profiles') && b.profiles) {
      await loadProfiles();
      const r = mergeNamed(profiles, b.profiles, m, overwrite, MAX_PROFILES);
      profiles = r.list; saveProfiles();
      done.push(`${r.added + r.replaced} profiles`);
    }
    if (picked.has('workspace') && b.workspace) {
      const r = mergeNamed(userLayouts(), b.workspace.layouts, m, overwrite, MAX_LAYOUTS);
      setLayouts(r.list);
      host.setPaneSizes(b.workspace.layout);
      done.push(`${r.added + r.replaced} layouts`);
    }
    if (picked.has('projectDefaults') && b.projectDefaults) done.push(app.restoreNewProjectSettings(b.projectDefaults) ? 'new-project defaults' : 'new-project defaults (not usable, kept yours)');
    if (picked.has('trackDefaults') && b.trackDefaults) { app.restoreTrackDefaults(b.trackDefaults); done.push('track defaults'); }
    if (picked.has('renderSetups') && b.renderSetups) {
      const r = mergeNamed(app.prefs.outputs, b.renderSetups, m, overwrite, MAX_OUTPUT_SETUPS);
      app.setPref('outputs', r.list);
      done.push(`${r.added + r.replaced} render setups`);
    }
    if (picked.has('presets') && b.presets) {
      try {
        const r = m === 'replace' ? { ...replaceAllUserPresets(b.presets), replaced: 0 } : importUserPresets(b.presets, overwrite);
        done.push(`${r.added + r.replaced} presets${r.skipped ? ` (${r.skipped} skipped)` : ''}`);
      } catch (e) { app.notify((e as Error).message, 'error'); }
    }
    d.close();
    app.notify(done.length ? `Restored ${done.join(', ')}.` : 'Nothing was restored.');
  } }, 'Restore'));
}

function resetRow(app: App, host: SettingsHost): Row {
  const all = h('button', { type: 'button', class: 'danger', onclick: () => {
    if (!confirm('Put every setting in this window back to SandBox\'s defaults? Projects, autosaves, layouts, render setups, presets and profiles are kept.')) return;
    app.setPrefs(applicationPrefs(DEFAULT_PREFS));
    app.notify('All settings restored to their defaults.');
  } }, 'Restore all settings');
  const recent = h('button', { type: 'button', class: 'danger', onclick: () => { if (confirm('Clear the list of recent projects? The files are not touched.')) host.clearRecent(); } }, 'Clear recent projects');
  return { el: h('div', { class: 'setting-section' }, h('h3', {}, 'Reset'), h('div', { class: 'button-row wrap' }, all, recent), h('p', { class: 'hint' }, 'Each reset asks first and changes only what it names.')), text: 'reset restore defaults clear recent', sync: () => { recent.disabled = !host.recentCount(); } };
}
