/** Modal dialogs: export, media relinking, project properties, event properties, paste repeat, time selection, shortcuts and about. */

import { APP_VERSION, type App } from '../app.ts';
import type { AudioChannels, Asset, AudioEvent, Id, ProjectSettings, TimelineEvent, VideoEvent } from '../core/model.ts';
import { AUDIO_CHANNELS, MAX_LEAD, MAX_RATE, MIN_RATE, VEGAS_AAC_LEAD, entryName, eventLoop, loopPeriod, projectEnd, clipEnds, sourceBounds, sourceDelta, sourceRange } from '../core/model.ts';
import { MAX_PASTED_EVENTS, clipSpan, expandGroups, moveEvents, pasteRepeat, setAudioFade, setPitch, setPreservePitch, setStretch, setRate, setReverse, slipEvents, stretchEvents, trimEvents, updateEvent, MAX_PITCH, MIN_PITCH } from '../core/edit.ts';
import { setSwitch } from '../core/switches.ts';
import { DEFAULT_PIECES, MAX_FORMANT_SHIFT, STRETCH_METHODS, hasFormants, methodOf, type StretchMethod } from '../core/stretch.ts';
import { STRETCH_MODES_026 } from '../core/audioFx026Info.ts';
import { GRID_UNITS, RULER_FORMATS, dropFramesPerMinute, unitTicks, wholeCount } from '../core/timing.ts';
import type { FadeCurve, GridUnit, Project, RulerFormat, RulerSettings } from '../core/model.ts';
import { DEFAULT_GRID, DEFAULT_RULER } from '../core/model.ts';
import { BEAT_NOTES, SAMPLE_RATES } from '../core/projectFile.ts';
import { previewToggle } from './toolWindow.ts';
import { cutEffects, missingPlugins } from '../core/missingPlugins.ts';
import { PROJECT_RATES, TICKS_PER_SECOND, durationFrames, durationTicks, formatTimecode, framesToTicks, longestFrame, parseRate, parseTimecode, rateLabel, rateProblem, reduceRate, ticksToFrames, type Rate, type Ticks } from '../core/time.ts';
import { renderRange } from '../engine/export.ts';
import { physicalKey, probeFile, ImportError } from '../media/library.ts';
import { RenderError } from '../engine/frame.ts';
import { BUILT_IN_OUTPUTS, MAX_OUTPUT_SETUPS, OUTPUT_BITRATE, OUTPUT_SIZE, outputBox, type OutputPicture, type OutputSetup } from '../core/output.ts';
import { AUDIO_ONLY, WAV_DEPTHS, cleanTempExports, estimateBytes, exportProblems, hasAudibleAudio, isWavBits, pickExportFile, planExport, runExport, tempExportFile, type Container, type ExportDestination, type ExportPlan, type TempExport, type WavBits } from '../engine/export.ts';
import { opfsWritable } from '../capabilities.ts';
import { checkControl, dbField, formatBytes, formatSeconds, h, icon, numberControl } from './dom.ts';
import { promptName } from './trackUi.ts';
import { importReportDialog, nativeSummary } from './importReport.ts';
import { brandUrl } from './brand.ts';
import { currentCompatibility } from '../core/veg/current.ts';
import { SHORTCUTS } from './shortcuts.ts';

/**
 * A modal dialog. `clear` keeps the workspace undimmed behind it, for dialogs
 * whose changes are previewed live in the preview and the timeline.
 */
export function modal(title: string, ...content: (Node | string)[]): { el: HTMLElement; close: () => void; body: HTMLElement; footer: HTMLElement; onClose: (() => void) | null; onCancel: (() => void) | null } {
  const body = h('div', { class: 'dialog-body' }, ...content);
  const footer = h('footer', { class: 'dialog-footer' });
  const box = h('section', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('header', { class: 'window-title' }, h('span', {}, title)), body, footer);
  const backdrop = h('div', { class: 'backdrop' }, box);
  const previous = document.activeElement as HTMLElement | null;
  const result = { el: box, close: () => {}, body, footer, onClose: null as (() => void) | null, onCancel: null as (() => void) | null };
  let closed = false;
  result.close = () => { if (closed) return; closed = true; backdrop.remove(); previous?.focus?.(); result.onClose?.(); };
  backdrop.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape' && !box.dataset.busy) (result.onCancel ?? result.close)();
  });
  document.body.append(backdrop);
  setTimeout(() => (box.querySelector('button.primary, input, select, button') as HTMLElement | null)?.focus(), 0);
  return result;
}

const button = (label: string, run: () => void, cls = ''): HTMLButtonElement => h('button', { type: 'button', class: cls, onclick: run }, label);

export function exportDialog(app: App, selectionOnly = false): void {
  if (app.exporting) return;
  // Bypass All Audio FX holds for renders too: what is rendered is what plays.
  const p = app.playProject(app.project);
  const end = projectEnd(p);
  if (end <= 0) { app.notify('The timeline is empty; add media before rendering.', 'warn'); return; }
  const problems = exportProblems(p, app.library);
  if (problems.length) {
    app.notify(`The render would not match the timeline: ${problems.join('; ')}. ${problems.some((x) => x.endsWith('offline')) ? 'Locate the missing media first.' : ''}`.trim(), 'error');
    return;
  }
  app.player.pause();
  app.exporting = true;
  // The Render As formats. Those SandBox cannot write are listed, disabled, with the reason; none is faked.
  const format = h('select', { 'aria-label': 'Format' },
    h('option', { value: 'mp4' }, 'MP4 (H.264 video, AAC audio)'),
    h('option', { value: 'wav' }, 'WAV (PCM stereo audio: 16-bit, 24-bit or 32-bit float)'),
    h('option', { value: 'flac' }, 'FLAC (lossless audio)'),
    h('option', { value: 'mp3', disabled: true, title: 'Needs the MP3 encoder extension (@mediabunny/mp3-encoder), which is not installed' }, 'MP3 (needs the MP3 encoder extension: not installed)'),
    h('option', { value: 'wmv', disabled: true, title: 'No Windows Media writer or encoder is available in the browser' }, 'WMV (not available in the browser)'),
    h('option', { value: 'avi', disabled: true, title: 'No AVI writer is available to SandBox' }, 'AVI (not available in the browser)'));
  const sel = app.timeSelection;
  const region = h('select', { 'aria-label': 'Range', title: 'Render the whole project or only the time selection (the selection is rendered in its original context: animation, transitions and pitched audio continue as in the full render)' },
    h('option', { value: 'all' }, 'Entire project'),
    h('option', { value: 'selection', disabled: !sel }, sel ? `Time selection (${formatTimecode(sel[0], p.settings.rate)} – ${formatTimecode(sel[1], p.settings.rate)})` : 'Time selection (none)'));
  region.value = selectionOnly && sel ? 'selection' : 'all';
  region.addEventListener('change', () => void describe());
  // The file's picture (0.2.6): the project's, or one of its own, kept by name for other projects.
  let picture: OutputPicture | null = null;
  let bitrate: number | null = null;
  // WAV's sample format (0.2.7), kept like the other render choices.
  const depth = h('select', { 'aria-label': 'Bit depth', title: 'Bits a sample: 16- and 24-bit are rounded and clipped at full scale; 32-bit floating point keeps levels above full scale' },
    ...WAV_DEPTHS.map(([bits, , label]) => h('option', { value: String(bits) }, label)));
  depth.value = String(isWavBits(app.prefs.wavBits) ? app.prefs.wavBits : 16);
  const wavBits = (): WavBits => { const b = Number(depth.value); return isWavBits(b) ? b : 16; };
  depth.addEventListener('change', () => { app.setPref('wavBits', wavBits()); void describe(); });
  const depthRow = h('label', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Bit depth'), depth);
  const setups = () => [...BUILT_IN_OUTPUTS, ...app.prefs.outputs];
  const setup = h('select', { 'aria-label': 'Output' });
  const fillSetups = (chosen: string) => {
    setup.replaceChildren(h('option', { value: '' }, `Project (${p.settings.width}×${p.settings.height}, ${rateLabel(p.settings.rate)} fps)`),
      h('optgroup', { label: 'Setups' }, ...BUILT_IN_OUTPUTS.map((s) => h('option', { value: s.name }, s.name))),
      ...(app.prefs.outputs.length ? [h('optgroup', { label: 'Your setups' }, ...app.prefs.outputs.map((s) => h('option', { value: s.name }, s.name)))] : []),
      h('option', { value: '?' }, 'Custom…'));
    setup.value = chosen;
  };
  const even = (v: number) => Math.round(v / 2) * 2;
  const outW = numberControl('Output width', p.settings.width, { step: 2, min: OUTPUT_SIZE[0], max: OUTPUT_SIZE[1], digits: 0, integer: true, unit: 'px', onInput: (v, f) => { if (f) own({ width: even(v) }); } });
  const outH = numberControl('Output height', p.settings.height, { step: 2, min: OUTPUT_SIZE[0], max: OUTPUT_SIZE[1], digits: 0, integer: true, unit: 'px', onInput: (v, f) => { if (f) own({ height: even(v) }); } });
  const outRate = h('select', { 'aria-label': 'Output frame rate' }, ...PROJECT_RATES.map((r, i) => h('option', { value: String(i) }, `${rateLabel(r)} fps${r.den === 1001 ? ' (NTSC)' : ''}`)), h('option', { value: 'custom' }, 'Custom…'));
  const outRateText = h('input', { type: 'text', class: 'rate-text', 'aria-label': 'Custom output frame rate', spellcheck: 'false', title: 'Frames per second, up to three decimals, or a fraction such as 60000/1001. Press Enter to use it' });
  const outFit = h('select', { 'aria-label': 'Fit', title: 'For an output of another shape than the project' }, h('option', { value: 'letterbox' }, 'Keep the shape (black borders)'), h('option', { value: 'stretch' }, 'Stretch to fill'));
  const outBitrate = numberControl('Video bit rate', 0, { step: 1, min: 0, max: OUTPUT_BITRATE[1], digits: 1, unit: 'Mb/s', title: '0 chooses it by the size and the frame rate', onInput: (v, f) => { if (f) { bitrate = v >= OUTPUT_BITRATE[0] ? v : null; setup.value = '?'; refreshOutput(); void describe(); } } });
  const keep = button('Save Setup…', () => {
    const o = outputPicture();
    promptName('Save Output Setup', 'Name', app.prefs.outputs.some((s) => s.name === setup.value) ? setup.value : `${o.width}×${o.height} ${rateLabel(o.rate)}`, (typed) => {
      const name = typed.trim().slice(0, 80);
      if (!name) return;
      if (BUILT_IN_OUTPUTS.some((s) => s.name === name)) { app.notify(`"${name}" is one of SandBox's own setups; choose another name.`, 'warn'); return; }
      if (app.prefs.outputs.some((s) => s.name === name) && !confirm(`Replace the output setup "${name}"?`)) return;
      const made: OutputSetup = { name, container: format.value, picture: o, ...(bitrate ? { bitrate } : {}), ...(format.value === 'wav' && wavBits() !== 16 ? { wavBits: wavBits() } : {}) };
      app.setPref('outputs', [...app.prefs.outputs.filter((s) => s.name !== name), made].slice(-MAX_OUTPUT_SETUPS));
      app.setPref('lastOutput', name);
      fillSetups(name);
      refreshOutput();
    });
  });
  const drop = button('Delete Setup', () => {
    app.setPref('outputs', app.prefs.outputs.filter((s) => s.name !== setup.value));
    app.setPref('lastOutput', '');
    fillSetups('?');
    refreshOutput();
  });
  const outputPicture = (): OutputPicture => picture ?? { width: p.settings.width, height: p.settings.height, rate: p.settings.rate, fit: 'letterbox' };
  const own = (patch: Partial<OutputPicture>) => { picture = { ...outputPicture(), ...patch }; setup.value = '?'; refreshOutput(); void describe(); };
  const custom = h('div', { class: 'export-output' },
    h('div', { class: 'panel-grid' }, outW.el, outH.el),
    h('label', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Frame rate'), outRate, outRateText),
    h('label', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Fit'), outFit),
    outBitrate.el,
    h('div', { class: 'button-row' }, keep, drop));
  const refreshOutput = () => {
    const o = outputPicture();
    outW.set(o.width);
    outH.set(o.height);
    const at = PROJECT_RATES.findIndex((r) => r.num === o.rate.num && r.den === o.rate.den);
    outRate.value = at < 0 ? 'custom' : String(at);
    outRateText.hidden = at >= 0;
    if (at < 0) outRateText.value = `${o.rate.num}/${o.rate.den}`;
    outFit.value = o.fit;
    outBitrate.set(bitrate ?? 0);
    custom.hidden = setup.value !== '?' && !app.prefs.outputs.some((s) => s.name === setup.value);
    drop.disabled = !app.prefs.outputs.some((s) => s.name === setup.value);
    outputRow.hidden = AUDIO_ONLY.has(format.value as Container);
    depthRow.hidden = format.value !== 'wav';
  };
  const choose = (name: string) => {
    const s = setups().find((x) => x.name === name);
    picture = s?.picture ? { ...s.picture } : name === '?' ? picture : null;
    bitrate = s ? s.bitrate ?? null : name === '?' ? bitrate : null;
    if (s) format.value = s.container;
    if (s?.container === 'wav') depth.value = String(s.wavBits ?? 16);
    if (name !== '?') app.setPref('lastOutput', s ? name : '');
    refreshOutput();
  };
  setup.addEventListener('change', () => { choose(setup.value); void describe(); });
  outRate.addEventListener('change', () => { if (outRate.value === 'custom') { outRateText.hidden = false; outRateText.value = `${outputPicture().rate.num}/${outputPicture().rate.den}`; outRateText.focus(); } else own({ rate: { ...PROJECT_RATES[Number(outRate.value)] } }); });
  const typedRate = () => { const r = parseRate(outRateText.value); const bad = r ? rateProblem(r) : 'Type frames per second or a fraction such as 60000/1001.'; outRateText.setAttribute('aria-invalid', String(!!bad)); if (bad) app.notify(bad, 'warn'); else own({ rate: r! }); };
  outRateText.addEventListener('change', typedRate);
  outRateText.addEventListener('keydown', (ev) => ev.stopPropagation());
  outFit.addEventListener('change', () => own({ fit: outFit.value as OutputPicture['fit'] }));
  const outputRow = h('div', {}, h('label', { class: 'field wide', title: 'The file\'s picture: the project\'s own size and frame rate, or others. The project is not changed; pictures, text and effects are composed at the output\'s size' }, h('span', { class: 'field-label' }, 'Output'), setup), custom);
  const info = h('div', { class: 'export-info' });
  const silenceBox = h('input', { type: 'checkbox' });
  const silence = h('label', { class: 'check', hidden: true }, silenceBox, h('span', {}, 'Render without sound'));
  const progress = h('progress', { max: '1', value: '0', class: 'export-progress', hidden: true });
  const status = h('div', { class: 'export-status', 'aria-live': 'polite' });
  // An imported VEGAS project can hold native features SandBox keeps but does not render: say so before rendering.
  // 0.2.2: from the Current Compatibility Report, so what the import found unsupported is listed even
  // when it left nothing to keep (and a project imported before 0.2.2 says its history is missing).
  const current = currentCompatibility(p);
  const kept = (current?.items ?? []).filter((i) => i.area === 'processing' && (i.status === 'unsupported' || i.status === 'preserved' || i.status === 'unreadable' || i.code === 'legacy-particles')).map((i) => ({ name: i.title, count: i.count }));
  const legacy = !!current && !current.original;
  if (legacy && !kept.length) kept.push(...nativeSummary(p));
  const ackBox = h('input', { type: 'checkbox' });
  const disclosure = kept.length || legacy ? h('div', { class: 'export-native', role: 'note' },
    h('div', {}, kept.length ? `This project came from VEGAS Pro and has ${kept.reduce((n, k) => n + k.count, 0)} native item${kept.length === 1 && kept[0].count === 1 ? '' : 's'} SandBox does not render or represent. The render will not include:` : 'This project came from VEGAS Pro.'),
    kept.length ? h('ul', {}, ...kept.slice(0, 6).map((k) => h('li', {}, `${k.name}${k.count > 1 ? ` (${k.count})` : ''}`)), kept.length > 6 ? h('li', {}, `and ${kept.length - 6} more kind${kept.length - 6 === 1 ? '' : 's'}`) : '') : '',
    legacy ? h('div', { class: 'hint' }, 'It was imported by a SandBox version before 0.2.2, which did not keep its import findings: properties that left nothing in the project cannot be listed here.') : '',
    h('div', { class: 'export-native-actions' },
      h('label', { class: 'check' }, ackBox, h('span', {}, 'Render without them')),
      button('Review Compatibility Report…', () => importReportDialog(app, app.importReport, 'current'))),
  ) : '';
  const d = modal('Render As',
    h('label', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Format'), format),
    h('label', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Range'), region),
    depthRow,
    outputRow,
    info, disclosure, silence, progress, status,
  );
  const range = (): [Ticks, Ticks] | null => (region.value === 'selection' && app.timeSelection ? app.timeSelection : null);
  d.onClose = () => { app.exporting = false; };
  const audible = hasAudibleAudio(p);
  let plan: ExportPlan | null = null;
  let asking = 0;
  let running = false;
  const updateStart = () => { start.disabled = running || !plan || (!plan.audioCodec && audible && !silenceBox.checked) || (kept.length > 0 && !ackBox.checked); };
  silenceBox.addEventListener('change', updateStart);
  ackBox.addEventListener('change', updateStart);
  const describe = async () => {
    plan = null;
    updateStart();
    info.textContent = 'Checking encoder support…';
    const container = format.value as Container;
    try {
      const asked = ++asking;
      const next = await planExport(p, container, picture ?? undefined, bitrate ?? undefined, wavBits());
      if (asked !== asking) return;
      plan = next;
      const o = outputPicture();
      const box = outputBox([p.settings.width, p.settings.height], o);
      const r = renderRange(p, range(), next.videoCodec ? o.rate : undefined);
      const where = await destinationNote(estimateBytes(next, (r.end - r.start) / TICKS_PER_SECOND, p.settings.sampleRate));
      if (asked !== asking) return;
      info.replaceChildren(
        next.videoCodec
          ? h('div', {}, `${o.width}×${o.height}, ${rateLabel(o.rate)} fps, ${formatSeconds((r.end - r.start) / TICKS_PER_SECOND)} (${r.frames} frames${range() ? `, from ${formatTimecode(r.start, p.settings.rate)}` : ''})`)
          : h('div', {}, `Audio only: ${p.settings.sampleRate} Hz stereo, ${formatSeconds((r.end - r.start) / TICKS_PER_SECOND)}${range() ? `, from ${formatTimecode(r.start, p.settings.rate)}` : ''}`),
        h('div', {}, next.videoCodec
          ? `Video ${next.videoCodec.toUpperCase()} ${(next.videoBitrate / 1e6).toFixed(1)} Mb/s · Audio ${next.audioCodec ? `${next.audioCodec.toUpperCase()} ${next.audioBitrate / 1000} kb/s` : 'none'}`
          : next.audioCodec === 'flac' ? 'FLAC, lossless' : `PCM, ${WAV_DEPTHS.find(([, c]) => c === next.audioCodec)?.[2] ?? '16-bit'}`),
        next.videoCodec && (box.w !== o.width || box.h !== o.height) ? h('div', { class: 'note' }, `The project's ${p.settings.width}×${p.settings.height} picture is ${box.w}×${box.h} in it, with black borders.`) : '',
        next.videoCodec && box.scale > 1.001 ? h('div', { class: 'hint' }, 'Composed larger than the project: media with more detail than the project\'s size shows it.') : '',
        ...next.notes.map((n) => h('div', { class: 'note' }, n)),
        app.prefs.bypassAudioFx ? h('div', { class: 'note' }, 'Bypass All Audio FX is on: the render leaves out track audio effects (Options › Bypass All Audio FX).') : '',
        where,
      );
      silence.hidden = !!next.audioCodec || !audible;
    } catch (e) {
      info.replaceChildren(h('div', { class: 'note error' }, (e as Error).message));
    }
    updateStart();
  };
  format.addEventListener('change', () => { refreshOutput(); void describe(); });
  let controller: AbortController | null = null;
  const cancel = button('Cancel', () => { if (controller) controller.abort(); else if (!running) d.close(); });
  const start = button('Render', () => void go(), 'primary');
  d.footer.append(cancel, start);
  const go = async () => {
    // Set before the first await, so a second click cannot start another render.
    if (running || !plan) return;
    running = true;
    d.el.dataset.busy = '1';
    updateStart();
    const container = format.value as Container;
    const chosen: ExportPlan = { ...plan, acceptSilence: silenceBox.checked, range: range() ?? undefined };
    const base = app.fileName.replace(/\.sbx$/i, '') || 'SandBox';
    let dest: ExportDestination | null = null;
    let temp: TempExport | null = null;
    try {
      dest = await pickExportFile(container, `${base}.${container}`);
      // Without a file to write to, a temporary file on disk (where the browser has one) rather than memory.
      if (!dest) temp = await tempExportFile(container);
    } catch (e) {
      running = false;
      delete d.el.dataset.busy;
      updateStart();
      if ((e as DOMException).name !== 'AbortError') status.replaceChildren(h('span', { class: 'note error' }, `Could not open the file: ${(e as Error).message}`));
      return;
    }
    const outName = dest?.handle.name ?? `${base}.${container}`;
    controller = new AbortController();
    format.disabled = true;
    for (const x of outputRow.querySelectorAll<HTMLInputElement>('select, input, button')) x.disabled = true;
    region.disabled = true;
    silenceBox.disabled = true;
    ackBox.disabled = true;
    progress.hidden = false;
    status.textContent = '';
    const t0 = performance.now();
    try {
      const blob = await runExport(p, app.library, chosen, dest?.writable ?? temp?.writable ?? null, (pr) => {
        progress.value = pr.frame / pr.frames;
        const rate = pr.frame / (pr.elapsedMs / 1000);
        const left = (pr.frames - pr.frame) / rate;
        status.textContent = `Frame ${pr.frame} of ${pr.frames} · ${rate.toFixed(1)} fps · about ${formatSeconds(left)} left`;
      }, controller.signal);
      const seconds = (performance.now() - t0) / 1000;
      const download = blob ?? (temp ? await temp.handle.getFile() : null);
      const give = (f: Blob) => {
        const url = URL.createObjectURL(f);
        h('a', { href: url, download: outName }).click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      };
      if (download) give(download);
      if (temp) {
        // The temporary file stays until the next render or the next start: the browser may not have
        // let a download start this long after the click, so the person can ask again, from a click.
        const keep = temp;
        void cleanTempExports(keep.name);
        const id = app.notify(`Rendered ${outName} in ${formatSeconds(seconds)}. The browser downloads it now; if it does not appear, choose Download.`, 'info', [
          { label: 'Download', run: () => void keep.handle.getFile().then(give, () => { app.dismiss(id); app.notify(`${outName} is no longer kept (a newer render or a restart removed it): render it again.`, 'warn'); }) },
          { label: 'Done', run: () => app.dismiss(id) },
        ]);
      } else if (blob) {
        const id = app.notify(`Rendered ${outName} in ${formatSeconds(seconds)}. The browser downloads it now; if it does not appear, choose Download.`, 'info', [
          { label: 'Download', run: () => give(blob) },
          { label: 'Done', run: () => app.dismiss(id) },
        ]);
      } else app.notify(`Rendered ${outName} in ${formatSeconds(seconds)}.`);
      d.close();
    } catch (e) {
      void temp?.remove();
      const untouched = !dest ? '' : dest.previousSize > 0 ? ` ${outName} was not changed.` : ` Nothing was written; ${outName} was left empty and can be deleted.`;
      if ((e as DOMException).name === 'AbortError') status.textContent = `Render canceled.${untouched}`;
      else status.replaceChildren(h('span', { class: 'note error' }, `${e instanceof RenderError ? e.message : `Render failed: ${(e as Error).message}`}${untouched}`));
      delete d.el.dataset.busy;
      format.disabled = false;
      for (const x of outputRow.querySelectorAll<HTMLInputElement>('select, input, button')) x.disabled = false;
      refreshOutput();
      region.disabled = false;
      silenceBox.disabled = false;
      ackBox.disabled = false;
      progress.hidden = true;
    } finally {
      controller = null;
      running = false;
      updateStart();
    }
  };
  // The setup used last, as long as there is one of that name.
  fillSetups(setups().some((s) => s.name === app.prefs.lastOutput) ? app.prefs.lastOutput : '');
  choose(setup.value);
  void describe();
}

/**
 * Where a render goes and what it costs there (0.3.0): straight to the chosen file, or, where the
 * browser cannot write to one, a download when finished, written to the browser's storage meanwhile
 * or (without that) held in memory, which long renders on phones may not survive.
 */
async function destinationNote(bytes: number): Promise<HTMLElement | string> {
  if (typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === 'function') return '';
  const size = `about ${formatBytes(bytes)}`;
  if ((await opfsWritable()) === 'yes') {
    let free: number | null = null;
    try { const e = await navigator.storage.estimate(); if (e.quota !== undefined && e.usage !== undefined) free = e.quota - e.usage; } catch { free = null; }
    if (free !== null && bytes > free * 0.9) return h('div', { class: 'note error' }, `This render (${size}) may not fit in the space this browser allows the site (${formatBytes(Math.max(0, free))} free). Render a shorter part, a smaller size or a lower bit rate, or use a browser that saves straight to a file (Chrome or Edge on a computer).`);
    return h('div', { class: 'hint' }, `The file (${size}) is downloaded when it is finished; meanwhile it is written to this browser's storage, not kept in memory.`);
  }
  const big = bytes > 512 * 1024 ** 2;
  return h('div', { class: big ? 'note' : 'hint' }, `This browser keeps the whole render (${size}) in memory until it is downloaded.${big ? ' That much may be more than a phone or tablet allows: render a shorter part or a smaller size if it fails.' : ''}`);
}

export function relinkDialog(app: App, only?: Asset | readonly Asset[]): void {
  const chosen = only === undefined ? null : Array.isArray(only) ? only as readonly Asset[] : [only as Asset];
  const list = h('div', { class: 'relink-list' });
  const native = app.missingAssets().some((a) => a.unresolved);
  const d = modal('Locate Missing Media', h('p', {}, 'SandBox references your media files where they are; it never copies or uploads them. Point it to each file again, or to a folder that contains them.'),
    native ? h('p', { class: 'hint' }, 'Media of an imported VEGAS project: choose the original file, or any file to use in its place. Each file is located once for all the events that use it, which keep their timing, offsets, rates, Pan/Crop and effects. Replace Media (Project Media) swaps it again later.') : '',
    list);
  let first = true;
  const render = () => {
    const missing = chosen ? chosen.map((a) => app.project.assets[a.id]).filter((a): a is Asset => !!a && !app.library.has(a.id)) : app.missingAssets();
    if (!missing.length) {
      d.close();
      if (first && chosen?.length) {
        const id = app.notify(`${entryName(chosen[0])} is connected already. Replace Media puts another file in its place.`, 'info', [{ label: 'Replace Media…', run: () => { app.dismiss(id); void replaceMediaDialog(app, [...chosen]); } }]);
      } else app.notify('All media is connected.');
      return;
    }
    first = false;
    const uses = (id: string) => app.project.tracks.reduce((n, t) => n + t.events.filter((e) => e.source.kind === 'media' && e.source.assetId === id).length, 0);
    list.replaceChildren(...missing.map((a) => h('div', { class: 'relink-item' },
      icon(a.kind === 'audio' ? 'wave' : 'film', 18),
      h('span', { class: 'media-name', title: a.origin ?? a.name }, a.name, a.origin ? h('span', { class: 'hint relink-origin' }, a.origin) : ''),
      h('span', { class: 'hint' }, a.unresolved ? `${uses(a.id)} event${uses(a.id) === 1 ? '' : 's'}` : `${(a.size / 1024 / 1024).toFixed(1)} MB`),
      button('Locate…', () => void pickOne(a)),
    )));
  };
  const pickOne = async (a: Asset) => {
    const picker = (window as unknown as { showOpenFilePicker?: (o: object) => Promise<FileSystemFileHandle[]> }).showOpenFilePicker;
    let file: File | null = null;
    let handle: FileSystemFileHandle | null = null;
    if (picker) {
      try { [handle] = await picker({ multiple: false }); file = await handle.getFile(); } catch { return; }
    } else {
      file = await new Promise<File | null>((res) => { const i = h('input', { type: 'file' }); i.addEventListener('change', () => res(i.files?.[0] ?? null)); i.click(); });
    }
    if (!file) return;
    const session = app.session;
    await app.relink(a, file, handle, false, (why, probed) => {
      // Every entry still missing that read the same file is meant: one clip cut up is one file to find.
      const key = physicalKey(a);
      const same = key ? app.missingAssets().filter((x) => physicalKey(x) === key) : [a];
      replaceWith(app, same.length ? same : [a], probed, handle, session, { why, then: render });
    });
    render();
  };
  const folder = async () => {
    const picker = (window as unknown as { showDirectoryPicker?: (o?: object) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker;
    if (!picker) return;
    let dir: FileSystemDirectoryHandle;
    try { dir = await picker({ mode: 'read' }); } catch { return; }
    const missing = app.missingAssets();
    let found = 0;
    const walk = async (d2: FileSystemDirectoryHandle, depth: number): Promise<void> => {
      for await (const entry of (d2 as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
        if (entry.kind === 'directory' && depth < 3) await walk(entry as FileSystemDirectoryHandle, depth + 1);
        else if (entry.kind === 'file') {
          // Native projects' media are matched by name alone (their size is not known).
          const asset = missing.find((a) => (a.unresolved ? a.name.toLowerCase() === entry.name.toLowerCase() : a.name === entry.name) && !app.library.has(a.id));
          if (!asset) continue;
          const fh = entry as FileSystemFileHandle;
          const file = await fh.getFile();
          if ((asset.unresolved || file.size === asset.size) && (await app.relink(app.project.assets[asset.id] ?? asset, file, fh, true))) found++;
        }
      }
    };
    await walk(dir, 0);
    app.notify(found ? `Reconnected ${found} file${found === 1 ? '' : 's'}.` : 'No matching files were found in that folder.', found ? 'info' : 'warn');
    render();
  };
  d.footer.append(
    ...('showDirectoryPicker' in window ? [button('Search a Folder…', () => void folder())] : []),
    button('Close', () => d.close(), 'primary'),
  );
  render();
}

/** Project templates: frame size and rate. */
const TEMPLATES: { label: string; w: number; h: number; rate: { num: number; den: number } }[] = [
  { label: 'HD 1080-60p (1920×1080, 60 fps)', w: 1920, h: 1080, rate: { num: 60, den: 1 } },
  { label: 'HD 1080-59.94p (1920×1080, 59.94 fps)', w: 1920, h: 1080, rate: { num: 60000, den: 1001 } },
  { label: 'HD 1080-30p (1920×1080, 30 fps)', w: 1920, h: 1080, rate: { num: 30, den: 1 } },
  { label: 'HD 1080-29.97p (1920×1080, 29.97 fps)', w: 1920, h: 1080, rate: { num: 30000, den: 1001 } },
  { label: 'HD 1080-25p (1920×1080, 25 fps)', w: 1920, h: 1080, rate: { num: 25, den: 1 } },
  { label: 'HD 1080-24p (1920×1080, 24 fps)', w: 1920, h: 1080, rate: { num: 24, den: 1 } },
  { label: 'HD 720-30p (1280×720, 30 fps)', w: 1280, h: 720, rate: { num: 30, den: 1 } },
  { label: 'HD 720-60p (1280×720, 60 fps)', w: 1280, h: 720, rate: { num: 60, den: 1 } },
  { label: 'UHD 2160-30p (3840×2160, 30 fps)', w: 3840, h: 2160, rate: { num: 30, den: 1 } },
  { label: 'QHD 1440-60p (2560×1440, 60 fps)', w: 2560, h: 1440, rate: { num: 60, den: 1 } },
  { label: 'Vertical 1080×1920, 30 fps', w: 1080, h: 1920, rate: { num: 30, den: 1 } },
  { label: 'Square 1080×1080, 30 fps', w: 1080, h: 1080, rate: { num: 30, den: 1 } },
  { label: 'SD 854×480, 30 fps', w: 854, h: 480, rate: { num: 30, den: 1 } },
  { label: 'SD 640×480, 29.97 fps', w: 640, h: 480, rate: { num: 30000, den: 1001 } },
];

const BEAT_NOTE_LABELS: Record<number, string> = { 1: 'Whole', 2: 'Half', 4: 'Quarter', 8: 'Eighth', 16: 'Sixteenth', 32: 'Thirty-second' };

/**
 * Project Properties: Video, Audio and Ruler. Changes are pending until OK or
 * Apply (one undo step); with Live Preview on, the preview and the timeline
 * show them meanwhile (frame size, resampling, quality, ruler format, tempo
 * and grid). Changing the size keeps each event's Pan/Crop box in source
 * pixels; changing tempo, meter or the ruler never moves events.
 */
export function settingsDialog(app: App, tab: 'video' | 'audio' | 'ruler' = 'video'): void {
  const owner = {};
  const base = app.project.settings;
  let next: ProjectSettings = structuredClone(base);
  const ruler = () => next.ruler ?? { ...DEFAULT_RULER };
  const grid = () => next.grid ?? { ...DEFAULT_GRID };
  const change = (patch: Partial<ProjectSettings>) => {
    next = { ...next, ...patch };
    const same = JSON.stringify(next) === JSON.stringify(app.project.settings);
    if (same) app.withdraw(owner);
    else app.propose(owner, 'Project properties', (p) => ({ ...p, settings: next }));
    refresh();
  };
  const setRuler = (patch: Partial<RulerSettings>) => change({ ruler: { ...ruler(), ...patch } });
  // Video
  const template = h('select', { 'aria-label': 'Template' }, h('option', { value: '' }, 'Custom'), ...TEMPLATES.map((t, i) => h('option', { value: String(i) }, t.label)));
  template.addEventListener('change', () => { const t = TEMPLATES[Number(template.value)]; if (template.value && t) change({ width: t.w, height: t.h, rate: { ...t.rate } }); });
  const even = (v: number) => Math.max(16, Math.min(8192, Math.round(v / 2) * 2));
  const width = numberControl('Width', base.width, { step: 2, min: 16, max: 8192, digits: 0, integer: true, unit: 'px', onInput: (v, f) => { if (f) change({ width: even(v) }); } });
  const height = numberControl('Height', base.height, { step: 2, min: 16, max: 8192, digits: 0, integer: true, unit: 'px', onInput: (v, f) => { if (f) change({ height: even(v) }); } });
  const rate = h('select', { 'aria-label': 'Frame rate' }, ...PROJECT_RATES.map((r, i) => h('option', { value: String(i) }, `${rateLabel(r)} fps${r.den === 1001 ? ' (NTSC)' : ''}`)), h('option', { value: 'custom' }, 'Custom…'));
  // A custom rate, 1 to 240 fps: a decimal taken exactly as typed (29.97 is 2997/100; NTSC 29.97 is
  // the listed 30000/1001), or a fraction such as 60000/1001.
  const rateNote = h('span', { class: 'hint' });
  const rateText = h('input', { type: 'text', class: 'rate-text', 'aria-label': 'Custom frame rate', spellcheck: 'false', title: 'Frames per second, up to three decimals (23.5, 29.97, 239.99) or a fraction (60000/1001). A decimal is exactly what you type: the NTSC rates are in the list.' });
  const describeRate = (r: Rate) => `${r.num}/${r.den} = ${(r.num / r.den).toFixed(6).replace(/0+$/, '').replace(/\.$/, '')} fps${rateProblem(r) ? '' : (TICKS_PER_SECOND * r.den) % r.num === 0 ? '' : ' (frame lengths alternate by one tick)'}`;
  const tryRate = () => {
    const r = parseRate(rateText.value);
    const problem = r ? rateProblem(r) : 'Type frames per second (up to three decimals) or a fraction such as 60000/1001.';
    rateNote.textContent = problem ?? describeRate(r!);
    rateNote.classList.toggle('note', !!problem);
    rateText.setAttribute('aria-invalid', String(!!problem));
    if (!problem) change({ rate: reduceRate(r!) });
  };
  rateText.addEventListener('change', tryRate);
  rateText.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') tryRate(); });
  const rateField = (r: Rate) => (r.den === 1 ? String(r.num) : Number.isInteger((r.num * 1000) / r.den) && 1000 % r.den === 0 ? String(r.num / r.den) : `${r.num}/${r.den}`);
  const customRow = h('div', { class: 'button-row custom-rate' }, h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Custom rate'), rateText), rateNote);
  customRow.hidden = PROJECT_RATES.some((r) => r.num === base.rate.num && r.den === base.rate.den);
  rate.addEventListener('change', () => {
    if (rate.value === 'custom') { customRow.hidden = false; rateText.value = rateField(next.rate); rateText.focus(); tryRate(); return; }
    change({ rate: { ...PROJECT_RATES[Number(rate.value)] } });
  });
  const quality = h('select', { 'aria-label': 'Full-resolution rendering quality' }, h('option', { value: 'good' }, 'Good (bilinear)'), h('option', { value: 'best' }, 'Best (filtered when scaling down)'));
  quality.addEventListener('change', () => change({ quality: quality.value === 'good' ? undefined : 'best' }));
  const resample = h('select', { 'aria-label': 'Resample mode' }, h('option', { value: 'disable' }, 'Disable resample'), h('option', { value: 'frame-blend' }, 'Frame blend'), h('option', { value: 'smart' }, 'Smart resample'), h('option', { value: 'force' }, 'Force resample'));
  resample.addEventListener('change', () => change({ resample: resample.value === 'disable' ? undefined : resample.value as 'frame-blend' | 'smart' }));
  const levels = h('select', { 'aria-label': 'Video levels' }, h('option', { value: 'full' }, 'Full range (0 to 255)'), h('option', { value: 'studio' }, 'Video levels (16 to 235), as VEGAS\'s legacy 8-bit projects'));
  levels.addEventListener('change', () => change({ videoLevels: levels.value === 'studio' ? 'studio' : undefined }));
  const placing = h('select', { 'aria-label': 'Picture placement' }, h('option', { value: 'edges' }, 'Picture edges on the frame\'s edges'), h('option', { value: 'vegas' }, 'First and last pixels on first and last, as VEGAS'));
  placing.addEventListener('change', () => change({ placement: placing.value === 'vegas' ? 'vegas' : undefined }));
  // Missing plug-ins of a VEGAS project's event chains: SandBox's way, or VEGAS's for the ones picked.
  const absent = missingPlugins(app.project);
  const policy = h('select', { 'aria-label': 'Missing plug-ins' }, h('option', { value: 'skip' }, 'Leave them out, keep the other effects'), h('option', { value: 'stop' }, 'End the event\'s chain there, as VEGAS does'));
  policy.addEventListener('change', () => {
    const suggested = absent.filter((m) => m.unidentified);
    change({ chainStop: policy.value === 'skip' ? undefined : (suggested.length ? suggested : absent).map((m) => m.plugin) });
  });
  const stops = absent.map((m) => ({ m, c: checkControl(m.name, false, (on) => {
    const now = new Set(next.chainStop ?? []);
    if (on) now.add(m.plugin); else now.delete(m.plugin);
    change({ chainStop: now.size ? [...now] : undefined });
  }, `In ${m.events} event${m.events === 1 ? '' : 's'}; ${m.after} effect${m.after === 1 ? '' : 's'} after it. ${m.unidentified ? 'In no list of VEGAS plug-ins: the VEGAS that made the render probably did not have it either' : 'A known plug-in SandBox does not have: pick it only if your VEGAS does not have it'}`) }));
  const stopNote = h('p', { class: 'hint' });
  const missingBox = h('div', { class: 'missing-plugins', hidden: !absent.length && !base.chainStop?.length },
    h('div', { class: 'section-label' }, 'Missing plug-ins'),
    h('label', { class: 'field wide', title: 'What an event shows when its chain names a plug-in that is missing. VEGAS applies the effects before it and none after it (found on renders of two projects); SandBox leaves the missing one out and applies the rest. Event chains only: media, track and output effects always all work. Nothing is removed either way' }, h('span', { class: 'field-label' }, 'An event with one'), policy),
    ...stops.map((s) => s.c.el), stopNote);
  const startAll = checkControl('Start all new projects with these settings', false, () => {}, 'New projects (File › New) start with this size, rate, sample rate, quality, resampling and ruler');
  const videoTab = h('div', { class: 'prop-section' },
    h('label', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Template'), template),
    h('div', { class: 'panel-grid' }, width.el, height.el),
    h('label', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Frame rate'), rate),
    customRow,
    h('label', { class: 'field wide', title: 'Good samples scaled pictures bilinearly; Best also filters over several source pixels where a picture is scaled down (sharper renders of large stills, more work)' }, h('span', { class: 'field-label' }, 'Rendering quality'), quality),
    h('label', { class: 'field wide', title: 'The values effects, fades and compositing work on. At video levels a video\'s black is 16 and its white 235 until the frame is finished, as in VEGAS projects whose pixel format is Legacy 8-bit (video levels); curves, thresholds and other effects then change a picture as they do there. Pictures without effects look the same either way; stills and generated media get more contrast' }, h('span', { class: 'field-label' }, 'Video levels'), levels),
    h('label', { class: 'field wide', title: 'How an event\'s picture is scaled into the frame. As VEGAS: its first and last pixels lie on the first and last it covers, and effects after Pan/Crop work on the part of the frame it covers, not on the bars beside it. VEGAS projects import so; the two differ by at most half a source pixel' }, h('span', { class: 'field-label' }, 'Placement'), placing),
    h('label', { class: 'field wide', title: 'Disable shows each source frame until the next. Frame blend mixes the two neighbouring frames, by how far between them each project frame falls, for media with fewer frames per second than the project. Smart does so whenever the media\'s frames, at the event\'s rate, do not come exactly as often as the project\'s, as VEGAS does. An event can have its own mode. No optical flow.' }, h('span', { class: 'field-label' }, 'Resample mode'), resample),
    h('p', { class: 'hint' }, 'Fixed in SandBox: square pixels (1.0), progressive scan, no output rotation, 8-bit values composited at video gamma (2.222, as VEGAS\'s 8-bit modes) in 16-bit floating-point intermediates where the GPU allows.'),
    missingBox,
    startAll.el,
  );
  // Audio
  const sr = h('select', { 'aria-label': 'Sample rate' }, ...SAMPLE_RATES.map((v) => h('option', { value: String(v) }, `${v.toLocaleString('en-US')} Hz`)));
  sr.addEventListener('change', () => change({ sampleRate: Number(sr.value) }));
  const audioTab = h('div', { class: 'prop-section' },
    h('label', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Master bus mode'), h('select', { disabled: true, 'aria-label': 'Master bus mode' }, h('option', {}, 'Stereo'))),
    h('label', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Sample rate'), sr),
    h('p', { class: 'hint' }, 'Mixing is in 32-bit floating point. Sources at other rates are resampled with a 32-tap band-limited filter; pitch shifting preserves duration. Renders use AAC or Opus, which have no PCM bit depth to choose.'),
  );
  // Ruler
  const format = h('select', { 'aria-label': 'Ruler time format' }, ...RULER_FORMATS.map((f) => h('option', { value: f.value }, f.label)));
  format.addEventListener('change', () => setRuler({ format: format.value as RulerFormat }));
  const start = numberControl('Ruler start time', 0, {
    step: 1, min: 0, digits: 0, integer: true,
    format: (frames) => formatTimecode(framesToTicks(frames, next.rate), next.rate),
    parse: (t) => { const v = parseTimecode(t, next.rate); return v === null ? null : ticksToFrames(v, next.rate); },
    title: 'The time the ruler shows at the start of the project (display only; nothing moves)',
    onInput: (frames, f) => { if (f) setRuler({ start: framesToTicks(frames, next.rate) }); },
  });
  const bpm = numberControl('Beats per minute', 120, { step: 1, min: 1, max: 1000, digits: 3, title: 'Tempo of the ruler, the musical grid and the metronome (events never move)', onInput: (v, f) => { if (f) setRuler({ bpm: v }); } });
  const perMeasure = numberControl('Beats per measure', 4, { step: 1, min: 1, max: 64, digits: 0, integer: true, onInput: (v, f) => { if (f) setRuler({ beatsPerMeasure: v }); } });
  const beatNote = h('select', { 'aria-label': 'Note that gets one beat' }, ...BEAT_NOTES.map((n) => h('option', { value: String(n) }, BEAT_NOTE_LABELS[n])));
  beatNote.addEventListener('change', () => setRuler({ beatNote: Number(beatNote.value) as RulerSettings['beatNote'] }));
  const gridUnit = h('select', { 'aria-label': 'Grid spacing' }, ...GRID_UNITS.map((u) => h('option', { value: u.value }, u.label)));
  const gridCount = numberControl('Every', 1, { step: 1, min: 0.000001, max: 1e9, digits: 3, title: 'Multiples of the unit (whole numbers for frames and samples)', onInput: (v, f) => { if (f) change({ grid: { unit: grid().unit, count: wholeCount(grid().unit) ? Math.max(1, Math.round(v)) : v } }); } });
  gridUnit.addEventListener('change', () => { const u = gridUnit.value as GridUnit; change({ grid: u === 'ruler' ? undefined : { unit: u, count: wholeCount(u) ? Math.max(1, Math.round(grid().count)) : grid().count } }); });
  const rulerTab = h('div', { class: 'prop-section' },
    h('label', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Ruler time format'), format),
    start.el,
    h('div', { class: 'section-label' }, 'Measures & Beats'),
    bpm.el, perMeasure.el,
    h('label', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Note that gets one beat'), beatNote),
    h('div', { class: 'section-label' }, 'Grid'),
    h('div', { class: 'button-row' }, h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Grid spacing'), gridUnit), gridCount.el),
    h('p', { class: 'hint' }, 'Measure 1 starts at the beginning of the project. Snap to Grid (Ctrl+F8) uses this spacing.'),
  );
  const tabs = { video: videoTab, audio: audioTab, ruler: rulerTab };
  const tabButtons = (['video', 'audio', 'ruler'] as const).map((k) => h('button', { type: 'button', class: 'tab', role: 'tab', onclick: () => show(k) }, k === 'video' ? 'Video' : k === 'audio' ? 'Audio' : 'Ruler'));
  const show = (k: keyof typeof tabs) => {
    for (const [key, el] of Object.entries(tabs)) el.hidden = key !== k;
    tabButtons.forEach((b, i) => { const on = ['video', 'audio', 'ruler'][i] === k; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
  };
  const live = previewToggle(app);
  const status = h('p', { class: 'hint' });
  const d = modal('Project Properties', h('div', { class: 'tabs', role: 'tablist' }, ...tabButtons), videoTab, audioTab, rulerTab, live.el, status);
  d.el.classList.add('properties');
  d.el.parentElement!.classList.add('clear');
  const refresh = () => {
    const t = TEMPLATES.findIndex((x) => x.w === next.width && x.h === next.height && x.rate.num === next.rate.num && x.rate.den === next.rate.den);
    template.value = t >= 0 ? String(t) : '';
    width.set(next.width);
    height.set(next.height);
    const listed = PROJECT_RATES.findIndex((r) => r.num === next.rate.num && r.den === next.rate.den);
    rate.value = listed >= 0 && customRow.hidden ? String(listed) : 'custom';
    if (listed < 0) customRow.hidden = false;
    if (document.activeElement !== rateText) rateText.value = rateField(next.rate);
    if (!rateProblem(next.rate) && rate.value === 'custom') rateNote.textContent = describeRate(next.rate);
    quality.value = next.quality ?? 'good';
    levels.value = next.videoLevels ?? 'full';
    resample.value = next.resample ?? 'disable';
    placing.value = next.placement ?? 'edges';
    policy.value = next.chainStop?.length ? 'stop' : 'skip';
    for (const s of stops) { s.c.set(!!next.chainStop?.includes(s.m.plugin)); s.c.el.hidden = !next.chainStop?.length; }
    const gone = next.chainStop?.length ? app.project.tracks.reduce((n, t) => n + t.events.reduce((k, e) => k + (e.type === 'video' ? cutEffects(e, next.chainStop)?.size ?? 0 : 0), 0), 0) : 0;
    stopNote.textContent = next.chainStop?.length ? `${gone} effect${gone === 1 ? ' is' : 's are'} not shown; they stay in their chains.` : '';
    sr.value = String(next.sampleRate);
    const r = ruler();
    format.value = r.format;
    for (const o of format.options) if (o.value === 'smpte-drop') o.disabled = !dropFramesPerMinute(next.rate);
    start.set(ticksToFrames(r.start, next.rate));
    bpm.set(r.bpm);
    perMeasure.set(r.beatsPerMeasure);
    beatNote.value = String(r.beatNote);
    gridUnit.value = grid().unit;
    gridCount.set(grid().count);
    gridCount.setDisabled(grid().unit === 'ruler');
    live.set(app.prefs.livePreview);
    const changed = app.hasProposal(owner);
    applyBtn.disabled = !changed;
    status.textContent = changed ? (app.prefs.livePreview ? 'Not applied yet: the preview and timeline show the changes.' : 'Not applied yet (Live Preview is off).') : '';
  };
  const commit = () => {
    app.applyProposal(owner);
    if ((startAll.el.querySelector('input') as HTMLInputElement).checked) app.setNewProjectSettings(app.project.settings);
  };
  const cancel = () => { app.withdraw(owner); d.close(); };
  const applyBtn = button('Apply', () => { commit(); next = structuredClone(app.project.settings); refresh(); });
  d.onCancel = cancel;
  const off = app.subscribe(() => live.set(app.prefs.livePreview));
  d.onClose = () => { off(); app.withdraw(owner); };
  d.footer.append(button('Cancel', cancel), applyBtn, button('OK', () => { commit(); d.close(); }, 'primary'));
  show(tab);
  refresh();
}


export function shortcutsDialog(): void {
  const d = modal('Keyboard Shortcuts', h('table', { class: 'shortcuts' }, ...SHORTCUTS.map(([k, v]) => h('tr', {}, h('td', {}, h('kbd', {}, k)), h('td', {}, v)))));
  d.footer.append(button('Close', () => d.close(), 'primary'));
}

export function aboutDialog(): void {
  const d = modal('About SandBox',
    h('img', { class: 'about-logo', src: brandUrl('title-v1-160.webp'), alt: 'SandBox', width: '224', height: '80' }),
    h('p', {}, h('strong', {}, `SandBox ${APP_VERSION} (public alpha)`)),
    h('p', {}, 'A free, open-source, browser-based video editor for YouTube Poops, YTPMVs and any other creative editing. Your media stays on your computer.'),
    h('p', {}, 'Licensed under the GNU General Public License, version 3 or later. Uses Mediabunny (MPL-2.0) for media containers and Signalsmith Stretch with Signalsmith Linear (MIT) for pitch shifting. ', h('a', { href: new URL('../THIRD_PARTY_LICENSES.txt', document.baseURI).href, target: '_blank', rel: 'noopener' }, 'Third-party licenses'), ' · ', h('a', { href: 'https://github.com/gitouko/SandBox', target: '_blank', rel: 'noopener' }, 'Source code')),
  );
  d.footer.append(button('Close', () => d.close(), 'primary'));
}

/**
 * Event Properties: exact values for the selected events. Changes are pending
 * until applied: with Live Preview on, the preview, the timeline and playback
 * (pitch included, audibly) show them; Apply commits them as one undo step,
 * OK applies and closes, Cancel or Esc discards them. Timing edits move,
 * trim or slip the focused event together with its group, so linked audio and
 * video stay in sync; a value the source or the timeline cannot honour is
 * limited, and the dialog says so. Opacity applies to every selected video
 * event; gain, pitch and audio fades to every selected audio event, as
 * absolute values; fields whose selected events differ show "mixed" until a
 * value is typed.
 */
export function eventPropertiesDialog(app: App): void {
  const ids = [...app.selection];
  const pick = (p: Project = app.viewProject) => p.tracks.flatMap((t) => t.events).filter((e) => ids.includes(e.id));
  if (!pick(app.project).length) { app.notify('Select one or more events first.', 'warn'); return; }
  const first = pick(app.project)[0];
  const focusId: Id = (app.focusEvent()?.event ?? first).id;
  const owner = {};
  /** Pending changes per field, applied in this order to the committed project. */
  const ORDER = ['position', 'length', 'offset', 'rate', 'reverse', 'preservePitch', 'stretchLength', 'method', 'pieces', 'keepFormants', 'formantShift', 'resample', 'undersample', 'mute', 'locked', 'loop', 'keepAspect', 'reduceInterlace', 'invertPhase', 'opacity', 'gain', 'pitch', 'fadeIn', 'fadeOut', 'fadeInCurve', 'fadeOutCurve', 'channels'] as const;
  type Field = (typeof ORDER)[number];
  const pending = new Map<Field, (p: Project) => Project>();
  const rate = () => app.project.settings.rate;
  const focusIn = (p: Project) => p.tracks.flatMap((t) => t.events).find((e) => e.id === focusId) ?? null;
  const focus = () => focusIn(app.viewProject);
  const applyAll = (p0: Project) => ORDER.reduce((p, f) => pending.get(f)?.(p) ?? p, p0);
  const propose = () => {
    if (pending.size) app.propose(owner, 'Event properties', applyAll);
    else app.withdraw(owner);
    refresh();
  };
  const set = (field: Field, fn: (p: Project) => Project) => { pending.set(field, fn); propose(); };
  // Positions are frame counts of the project; durations are counted from where they start (`anchor`), so
  // at rates whose frames are not whole ticks a length of n frames still ends on a frame boundary.
  const timeOpts = (onTicks: (t: number) => void, title: string, anchor?: () => Ticks) => ({
    step: 1, digits: 0, integer: true, title,
    format: (frames: number) => formatTimecode(anchor ? durationTicks(anchor(), frames, rate()) : framesToTicks(frames, rate()), rate()),
    parse: (t: string) => { const v = parseTimecode(t, rate()); return v === null ? null : anchor ? durationFrames(anchor(), v, rate()) : ticksToFrames(v, rate()); },
    onInput: (frames: number, final: boolean) => { if (final) onTicks(anchor ? durationTicks(anchor(), frames, rate()) : framesToTicks(frames, rate())); },
  });
  const startOf = () => focus()?.start ?? 0;
  const endOf = () => { const e = focus(); return e ? e.start + e.length : 0; };
  const limited = (what: string) => app.notify(`${what} was limited by the source media or the start of the timeline.`, 'warn');
  // Timing: relative edits computed against the event as committed, so typing a value twice does not add up.
  const position = numberControl('Position', 0, timeOpts((t) => {
    set('position', (p) => { const e = focusIn(p); return e ? moveEvents(p, [e.id], t - e.start) : p; });
    if (focus()?.start !== t) limited('The position');
  }, 'Start of the event on the timeline; its group moves with it'));
  const length = numberControl('Length', 0, { ...timeOpts((t) => {
    set('length', (p) => { const e = focusIn(p); return e ? trimEvents(p, [e.id], 'end', t - e.length) : p; });
    if (focus()?.length !== t) limited('The length');
  }, 'Duration on the timeline; its group changes with it', startOf), min: 1 });
  const offset = numberControl('Source start', 0, timeOpts((t) => {
    set('offset', (p) => { const e = focusIn(p); return e ? slipEvents(p, [e.id], t - e.offset).project : p; });
    if (focus()?.offset !== t) limited('The source start');
  }, 'Where the event starts reading its source (slip): the content moves under the event, position and length stay'));
  // Playback (0.2.1): the rate either keeps each event's length (it reads more or less of its source)
  // or keeps the source it reads (its length changes: a time stretch from its start).
  const keepSource = h('select', { 'aria-label': 'A rate change keeps', title: 'Keep the length: the event reads more or less of its source (VEGAS\'s Playback rate). Keep the source: the event reads the same part of its source and becomes longer or shorter (a time stretch from its start).' },
    h('option', { value: 'length' }, 'Keep the length'), h('option', { value: 'source' }, 'Keep the source (stretch)'));
  const rateOf = (p: Project, r: number) => {
    const ids = pick(p).map((e) => e.id);
    if (keepSource.value === 'length') return setRate(p, ids, r);
    // Each event (with its group) stretched from its start to (source span) / rate.
    return pick(p).reduce((q, e0) => {
      const e = q.tracks.flatMap((t) => t.events).find((x) => x.id === e0.id);
      if (!e) return q;
      const span = Math.abs(sourceDelta(e, e.length));
      return stretchEvents(q, [e.id], 'end', Math.round(span / r) - e.length);
    }, p);
  };
  const playRate = numberControl('Playback rate', 1, {
    step: 0.05, min: MIN_RATE, max: MAX_RATE, digits: 4, unit: '×',
    title: `Speed at which the source plays: 1 is normal, 0.5 half speed, 2 double (${MIN_RATE.toFixed(4).replace(/0+$/, '')} to ${MAX_RATE})`,
    onInput: (v, final) => { if (final) set('rate', (p) => rateOf(p, v)); },
  });
  const reverse = checkControl('Reverse', false, (v) => set('reverse', (p) => setReverse(p, pick(p).map((e) => e.id), v)), 'Plays the same part of the source backward (keyframes keep running forward)');
  const preserve = checkControl('Preserve pitch', true, (v) => set('preservePitch', (p) => setPreservePitch(p, audioIds(p), v)), 'At a rate other than 1, keep the sound\'s pitch (on) or let it follow the speed like a tape (off). The Pitch above is applied on top either way');
  // A new length for the same part of the source (0.3.4): the rate follows from it.
  const stretchLength = numberControl('Stretched length', 0, { ...timeOpts((t) => {
    set('stretchLength', (p) => { const e = focusIn(p); return e ? stretchEvents(p, [e.id], 'end', t - e.length) : p; });
  }, 'Makes the event this long while it plays the same part of its source: the playback rate follows. Its group changes with it', startOf), min: 1 });
  // How the sound is stretched and transposed (0.3.4).
  const change = (field: Field, by: Parameters<typeof setStretch>[2]) => set(field, (p) => setStretch(p, audioIds(p), by));
  const method = h('select', { 'aria-label': 'Stretch method', title: 'How the event\'s own rate and pitch are processed' }, ...STRETCH_METHODS.map((m) => h('option', { value: m.value, title: m.help }, m.label)));
  method.addEventListener('change', () => change('method', { method: method.value as StretchMethod }));
  const pieces = h('select', { 'aria-label': 'Stretch attribute', title: 'How long the pieces are that the sound is put together from' }, ...STRETCH_MODES_026.map(([v, label, ms]) => h('option', { value: v }, `${label} · ${ms} ms`)));
  pieces.addEventListener('change', () => change('pieces', { mode: pieces.value }));
  const keepFormants = checkControl('Preserve formants', false, (v) => change('keepFormants', { keepFormants: v || undefined }), 'A voice keeps its character while its pitch moves (its resonances stay where they are)');
  const formantShift = numberControl('Formant shift', 0, { step: 1, min: -MAX_FORMANT_SHIFT / 100, max: MAX_FORMANT_SHIFT / 100, digits: 2, unit: 'st', title: 'Moves the voice\'s resonances without its pitch: down for a deeper voice, up for a smaller one', onInput: (v, final) => { if (final) change('formantShift', { formantShift: Math.round(v * 100) || undefined }); } });
  const methodNote = h('p', { class: 'hint' });
  const resetRate = h('button', { type: 'button', title: 'Normal speed, forward (the event keeps reading from where it starts)', onclick: () => { playRate.set(1); reverse.set(false); set('rate', (p) => rateOf(p, 1)); set('reverse', (p) => setReverse(p, pick(p).map((e) => e.id), false)); } }, 'Normal speed');
  const rateNote = h('p', { class: 'hint' });
  const each = <T extends TimelineEvent>(type: T['type'], fn: (e: T) => T) => (p: Project) => pick(p).filter((e) => e.type === type).reduce((acc, e) => updateEvent<T>(acc, e.id, fn), p);
  const audioIds = (p: Project) => pick(p).filter((e) => e.type === 'audio').map((e) => e.id);
  const opacity = numberControl('Opacity', 100, { step: 1, min: 0, max: 100, digits: 1, unit: '%', onInput: (v, final) => { if (final) set('opacity', each<VideoEvent>('video', (e) => ({ ...e, opacity: v / 100 }))); } });
  const gain = dbField('Gain', 1, 16, (v, final) => { if (final) set('gain', each<AudioEvent>('audio', (e) => ({ ...e, gain: v }))); }, undefined, 'Event gain');
  const pitch = numberControl('Pitch', 0, {
    step: 1, min: MIN_PITCH / 100, max: MAX_PITCH / 100, digits: 2, unit: 'st',
    title: 'Transposition in semitones, two decimals (cents); the duration does not change. While Live Preview is on, playback lets you hear it before applying',
    onInput: (st, final) => { if (final) set('pitch', (p) => setPitch(p, audioIds(p), Math.round(st * 100))); },
  });
  const pitchCents = h('span', { class: 'hint' });
  const fadeField = (edge: 'in' | 'out') => numberControl(edge === 'in' ? 'Fade in' : 'Fade out', 0, { ...timeOpts((t) => set(edge === 'in' ? 'fadeIn' : 'fadeOut', (p) => setAudioFade(p, audioIds(p), edge, t)), edge === 'in' ? 'Length of the fade-in from the start of each selected audio event (0: none)' : 'Length of the fade-out to the end of each selected audio event (0: none)', edge === 'in' ? startOf : endOf), min: 0 });
  const fadeIn = fadeField('in');
  const fadeOut = fadeField('out');
  const curveSel = (edge: 'in' | 'out') => {
    const sel = h('select', { 'aria-label': edge === 'in' ? 'Fade-in curve' : 'Fade-out curve', title: 'Shape of the fade' }, ...FADE_CURVES.map((c) => h('option', { value: c.value }, c.label)));
    sel.addEventListener('change', () => set(edge === 'in' ? 'fadeInCurve' : 'fadeOutCurve', (p) => setAudioFade(p, audioIds(p), edge, null, sel.value as FadeCurve)));
    return sel;
  };
  const fadeInCurve = curveSel('in');
  const fadeOutCurve = curveSel('out');
  const channels = h('select', { 'aria-label': 'Channels', title: 'Event › Channels: which source channels reach each side (Combine plays the halved sum on both)' },
    ...AUDIO_CHANNELS.map((c) => h('option', { value: c.value }, c.label)));
  channels.addEventListener('change', () => set('channels', each<AudioEvent>('audio', (e) => {
    const { channels: _old, ...rest } = e;
    return channels.value === 'both' ? rest as AudioEvent : { ...rest, channels: channels.value as AudioChannels };
  })));
  const info = h('div', { class: 'export-info' });
  const timingNote = h('p', { class: 'hint' });
  const status = h('p', { class: 'hint' });
  const live = previewToggle(app);
  const resample = h('select', { 'aria-label': 'Resample mode', title: 'How the source\'s frames are fitted to the project\'s: Project follows Project Properties; Disable shows each source frame until the next; Frame blend and Smart mix the two neighbouring frames (Smart whenever their rates differ, Force also where the rates agree but the moments do not)' },
    h('option', { value: 'project' }, 'Project'), h('option', { value: 'disable' }, 'Disable resample'), h('option', { value: 'frame-blend' }, 'Frame blend'), h('option', { value: 'smart' }, 'Smart resample'), h('option', { value: 'force' }, 'Force resample'));
  resample.addEventListener('change', () => set('resample', each<VideoEvent>('video', (e) => {
    const { resample: _old, ...rest } = e;
    return resample.value === 'project' ? rest as VideoEvent : { ...rest, resample: resample.value as NonNullable<VideoEvent['resample']> };
  })));
  const undersample = numberControl('Undersample rate', 1, { step: 0.05, min: 0.01, max: 1, digits: 3, unit: '×', title: 'The share of the source\'s frames that is shown, each held until the next: 0.5 shows every second one. Length and speed stay', onInput: (v, final) => { if (final) set('undersample', (p) => setSwitch(p, pick(p).map((e) => e.id), 'undersample', v)); } });
  const conform = h('button', { type: 'button', title: 'Plays each source frame for one frame of the project: a clip with more frames a second runs in slow motion, without skipping any', onclick: () => {
    const fps = app.project.settings.rate.num / app.project.settings.rate.den;
    set('rate', (p) => pick(p).reduce((q, e) => { const a = e.type === 'video' && e.source.kind === 'media' ? p.assets[e.source.assetId] : null; return a?.video?.fps && a.kind === 'video' ? setRate(q, [e.id], Math.min(MAX_RATE, Math.max(MIN_RATE, fps / a.video.fps))) : q; }, p));
  } }, 'Conform to project frame rate');
  const frameNote = h('p', { class: 'hint' });
  const videoRows = h('div', { class: 'prop-section' }, h('div', { class: 'section-label' }, 'Video'), opacity.el,
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Resample'), resample), undersample.el, h('div', { class: 'button-row' }, conform), frameNote);
  // Switches (0.3.4): the same ones as in the event's menu, pending like everything here.
  const switchRow = (key: 'mute' | 'locked' | 'loop' | 'invertPhase' | 'reduceInterlace' | 'keepAspect', label: string, title: string, on: (e: TimelineEvent) => boolean, type: TimelineEvent['type'] | null) => {
    const box = checkControl(label, false, (v) => set(key, (p) => setSwitch(p, pick(p).map((e) => e.id), key, v)), title);
    const input = box.el.querySelector('input');
    return { el: box.el, refresh: (sel: TimelineEvent[]) => {
      const mine = sel.filter((e) => (!type || e.type === type) && (key === 'mute' || key === 'locked' || key === 'invertPhase' || key === 'keepAspect' || (e.source.kind === 'media' && app.project.assets[e.source.assetId]?.kind !== 'image')));
      box.el.hidden = !mine.length;
      const n = mine.filter(on).length;
      box.set(n > 0 && n === mine.length);
      if (input) input.indeterminate = n > 0 && n < mine.length;
    } };
  };
  const switches = [
    switchRow('mute', 'Mute', 'Shows and plays nothing, in renders too', (e) => !!e.mute, null),
    switchRow('locked', 'Lock', 'No edit changes the event until it is unlocked', (e) => !!e.locked, null),
    switchRow('loop', 'Loop', 'Repeats what the event plays: its subclip\'s part of the file, or the whole file', (e) => e.source.kind === 'media' && !!eventLoop(app.viewProject.assets[e.source.assetId], e), null),
    switchRow('keepAspect', 'Maintain aspect ratio', 'The picture is fitted into the frame; off, it is stretched to it', (e) => (e as VideoEvent).panCrop.keepAspect, 'video'),
    switchRow('reduceInterlace', 'Reduce interlace flicker', 'Mixes each line of the source with the lines beside it', (e) => !!(e as VideoEvent).reduceInterlace, 'video'),
    switchRow('invertPhase', 'Invert phase', 'Turns the sound\'s polarity over, both channels, before the event\'s effects', (e) => !!(e as AudioEvent).invertPhase, 'audio'),
  ];
  const normalize = checkControl('Normalize', false, (v) => { if (pending.size) app.applyProposal(owner); pending.clear(); void app.normalize(v, audioIds(app.project)); }, 'Brings the loudest moment of what the event plays to −0.1 dB, on top of its own gain. Measured and applied at once, as a step of its own');
  const recalc = h('button', { type: 'button', title: 'Measures again what the events play now', onclick: () => void app.normalize(true, audioIds(app.project)) }, 'Recalculate');
  const normalizeRow = h('div', { class: 'button-row' }, normalize.el, recalc);
  const switchRows = h('div', { class: 'prop-section' }, h('div', { class: 'section-label' }, 'Switches'), h('div', { class: 'switch-list' }, ...switches.map((x) => x.el), normalizeRow));
  const general = h('dl', { class: 'prop-facts' });
  const audioRows = h('div', { class: 'prop-section' }, h('div', { class: 'section-label' }, 'Audio'), gain.el,
    h('div', { class: 'button-row' }, pitch.el, pitchCents, h('button', { type: 'button', onclick: () => { pitch.set(0); set('pitch', (p) => setPitch(p, audioIds(p), 0)); } }, 'Reset')),
    h('div', { class: 'button-row' }, fadeIn.el, fadeInCurve),
    h('div', { class: 'button-row' }, fadeOut.el, fadeOutCurve),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Channels'), channels));
  const piecesRow = h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Attribute'), pieces);
  const stretchRows = h('div', { class: 'prop-section' }, h('div', { class: 'section-label' }, 'Time stretch and pitch'),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Method'), method), piecesRow, keepFormants.el, formantShift.el, methodNote);
  const d = modal('Event Properties',
    info,
    h('div', { class: 'prop-section' }, h('div', { class: 'section-label' }, 'Timing'), position.el, length.el, offset.el, timingNote),
    h('div', { class: 'prop-section' }, h('div', { class: 'section-label' }, 'Playback'),
      h('div', { class: 'button-row' }, playRate.el, resetRate),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'A rate change'), keepSource),
      stretchLength.el, reverse.el, preserve.el, rateNote),
    videoRows,
    audioRows,
    stretchRows,
    switchRows,
    h('details', { class: 'prop-section' }, h('summary', {}, 'About this event'), general),
    live.el,
    status,
  );
  d.el.classList.add('properties');
  d.el.parentElement!.classList.add('clear');
  const same = <T,>(values: T[], ctrl: { set(v: number): void; setMixed(): void }, toNumber: (v: T) => number) => {
    if (!values.length) return;
    if (values.every((v) => v === values[0])) ctrl.set(toNumber(values[0]));
    else ctrl.setMixed();
  };
  const refresh = () => {
    const sel = pick();
    if (!pick(app.project).length) { cancel(); return; }
    const e = focus() ?? sel[0];
    const group = expandGroups(app.viewProject, [e.id]);
    // Timing edits are relative moves of one event and its group; with more selected they would be ambiguous.
    const single = sel.every((x) => group.has(x.id));
    for (const c of [position, length, offset, stretchLength]) c.setDisabled(!single || (c === stretchLength && e.source.kind !== 'media'));
    stretchLength.set(durationFrames(e.start, e.length, rate()));
    position.set(ticksToFrames(e.start, rate()));
    length.set(durationFrames(e.start, e.length, rate()));
    offset.set(ticksToFrames(e.offset, rate()));
    const limit = sourceBounds(app.viewProject, e)[1];
    timingNote.textContent = single
      ? `${group.size > 1 ? `Linked: ${group.size} events change together. ` : ''}${clipEnds(e) ? `Its subclip is ${formatTimecode(e.clip!.length, rate())} long.` : e.clip && e.loop ? `It repeats its subclip, which is ${formatTimecode(e.clip.length, rate())} long.` : Number.isFinite(limit) ? `Source length ${formatTimecode(limit, rate())}.` : e.source.kind === 'media' && app.project.assets[e.source.assetId]?.loop ? (e.subclip ? 'The source loops, but not for this subclip: past the end of its file it shows and plays nothing, as in VEGAS.' : 'The source loops, so the event may run past its end.') : ''}`
      : 'Timing applies to one event (and its group) at a time; select a single event to edit it.';
    const videos = sel.filter((x): x is VideoEvent => x.type === 'video');
    const audios = sel.filter((x): x is AudioEvent => x.type === 'audio');
    same(sel.map((x) => x.rate ?? 1), playRate, (v) => v);
    reverse.set(sel.every((x) => !!x.reverse));
    preserve.set(audios.every((x) => x.preservePitch !== false));
    preserve.el.hidden = !audios.length;
    const reach = sel.filter((x) => { const [a, b] = sourceBounds(app.viewProject, x); const [lo, hi] = sourceRange(x); return Number.isFinite(b) && (hi > b + TICKS_PER_SECOND / 1000 || (!!x.clip && lo < a - TICKS_PER_SECOND / 1000)); });
    const from = sourceRange(e);
    rateNote.textContent = [
      single && e.source.kind === 'media' ? `Original length: ${formatSeconds((from[1] - from[0]) / TICKS_PER_SECOND)} of the source.` : '',
      sel.some((x) => x.reverse) && !sel.every((x) => x.reverse) ? 'Some of the selected events play backward.' : '',
      reach.length ? `${reach.length === 1 ? 'An event reads' : `${reach.length} events read`} past the end of ${reach.some((x) => x.clip) ? 'its media or subclip' : 'its media'}: a picture holds its last frame there, sound is silent.` : '',
    ].filter(Boolean).join(' ');
    videoRows.hidden = !videos.length;
    const modes = new Set(videos.map((x) => x.resample ?? 'project'));
    if (document.activeElement !== resample) resample.value = modes.size === 1 ? [...modes][0] : '';
    const clips = videos.filter((x) => x.source.kind === 'media' && app.project.assets[x.source.assetId]?.kind === 'video');
    undersample.el.hidden = conform.hidden = !clips.length;
    same(clips.map((x) => x.undersample ?? 1), undersample, (v) => v);
    const fpsOf = [...new Set(clips.map((x) => app.project.assets[(x.source as { assetId: Id }).assetId]?.video?.fps ?? 0).filter(Boolean))];
    const own = app.project.settings.rate.num / app.project.settings.rate.den;
    frameNote.textContent = fpsOf.length === 1 ? `Source ${fpsOf[0].toFixed(3).replace(/\.?0+$/, '')} fps, project ${own.toFixed(3).replace(/\.?0+$/, '')} fps.` : '';
    conform.disabled = !fpsOf.length || fpsOf.every((f) => Math.abs(f - own) < 1e-3);
    for (const x of switches) x.refresh(sel);
    normalizeRow.hidden = !audios.length;
    const norm = audios.filter((x) => x.normalize !== undefined);
    normalize.set(norm.length > 0 && norm.length === audios.length);
    recalc.hidden = !norm.length;
    recalc.textContent = norm.length === 1 ? `Recalculate (${(20 * Math.log10(norm[0].normalize!)).toFixed(1)} dB)` : 'Recalculate';
    general.replaceChildren(...eventFacts(app, e).flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
    audioRows.hidden = !audios.length;
    same(videos.map((x) => x.opacity), opacity, (v) => v * 100);
    same(audios.map((x) => x.gain), gain, (v) => v);
    same(audios.map((x) => x.pitch), pitch, (v) => v / 100);
    same(audios.map((x) => x.fadeIn ?? 0), fadeIn, (v) => durationFrames(e.start, v, rate()));
    same(audios.map((x) => x.fadeOut ?? 0), fadeOut, (v) => durationFrames(e.start + e.length, v, rate()));
    const curves = (k: 'fadeInCurve' | 'fadeOutCurve') => [...new Set(audios.map((x) => x[k] ?? 'linear'))];
    fadeInCurve.value = curves('fadeInCurve').length === 1 ? curves('fadeInCurve')[0] : '';
    fadeOutCurve.value = curves('fadeOutCurve').length === 1 ? curves('fadeOutCurve')[0] : '';
    stretchRows.hidden = !audios.length;
    if (audios.length) {
      const one = <T extends string>(values: T[]): string => (new Set(values).size === 1 ? values[0] : '');
      const m = one(audios.map(methodOf)) as StretchMethod | '';
      if (document.activeElement !== method) method.value = m;
      piecesRow.hidden = m !== 'pieces';
      if (document.activeElement !== pieces) pieces.value = one(audios.map((x) => x.stretch?.mode ?? DEFAULT_PIECES));
      const formants = m !== '' && hasFormants(m);
      keepFormants.el.hidden = formantShift.el.hidden = !formants;
      keepFormants.set(audios.every((x) => !!x.stretch?.keepFormants));
      same(audios.map((x) => x.stretch?.formantShift ?? 0), formantShift, (v) => v / 100);
      pitch.setDisabled(m === 'none');
      const native = [...new Set(audios.map((x) => x.native?.sound?.method).filter((x) => x !== undefined))];
      methodNote.textContent = [
        m ? STRETCH_METHODS.find((x) => x.value === m)!.help + '.' : 'The selected events have different methods.',
        native.length ? `Imported method: number ${native.join(', ')} of the VEGAS project (which of VEGAS's methods that is has not been established). Processing: SandBox ${m ? STRETCH_METHODS.find((x) => x.value === m)!.label.replace(/ \(.*/, '') : 'as chosen'}, not VEGAS's own.` : '',
      ].filter(Boolean).join(' ');
    }
    const routes = [...new Set(audios.map((x) => x.channels ?? 'both'))];
    channels.value = routes.length === 1 ? routes[0] : '';
    const pitches = [...new Set(audios.map((x) => x.pitch))];
    pitchCents.textContent = pitches.length === 1 ? `${pitches[0]} cents` : `${pitches.length} values`;
    const names = [...new Set(sel.map((x: TimelineEvent) => (x.source.kind === 'media' ? app.project.assets[x.source.assetId]?.name ?? '' : 'Generated media')))];
    info.textContent = `${sel.length === 1 ? '1 event' : `${sel.length} events`}: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ', …' : ''}${sel.length > 1 ? ` · editing ${formatTimecode(e.start, rate())}` : ''}`;
    live.set(app.prefs.livePreview);
    applyBtn.disabled = !pending.size;
    status.textContent = pending.size ? (app.prefs.livePreview ? 'Not applied yet: the preview and playback show the changes.' : 'Not applied yet (Live Preview is off).') : '';
  };
  const cancel = () => { app.withdraw(owner); d.close(); };
  const applyBtn = button('Apply', () => { app.applyProposal(owner); pending.clear(); refresh(); });
  d.onCancel = cancel;
  const off = app.subscribe(() => { if (!app.history.inTransaction) refresh(); });
  d.onClose = () => { off(); app.withdraw(owner); };
  d.footer.append(button('Cancel', cancel), applyBtn, button('OK', () => { app.applyProposal(owner); d.close(); }, 'primary'));
  refresh();
}

/** What there is to know about one event: its media, stream, subclip, take, places and what a VEGAS project kept with it. */
function eventFacts(app: App, e: TimelineEvent): [string, string][] {
  const p = app.viewProject;
  const rate = p.settings.rate;
  const at = (t: Ticks) => `${formatTimecode(t, rate)} (${formatSeconds(t / TICKS_PER_SECOND)})`;
  const out: [string, string][] = [['Starts', at(e.start)], ['Ends', at(e.start + e.length)], ['Length', formatSeconds(e.length / TICKS_PER_SECOND)]];
  if (e.source.kind === 'media') {
    const a = p.assets[e.source.assetId];
    if (a) {
      const [lo, hi] = sourceRange(e);
      out.push(['Media', entryName(a)]);
      if (entryName(a) !== a.name) out.push(['File', a.name]);
      out.push(['Stream', e.type === 'video' && a.video ? `picture, ${a.video.width}×${a.video.height}${a.video.fps ? `, ${a.video.fps.toFixed(3).replace(/\.?0+$/, '')} fps` : ''}${a.video.codec ? `, ${a.video.codec}` : ''}` : a.audio ? `sound, ${a.audio.sampleRate / 1000} kHz, ${a.audio.channels === 1 ? 'mono' : `${a.audio.channels} channels`}${a.audio.codec ? `, ${a.audio.codec}` : ''}` : 'none']);
      if (a.kind !== 'image') out.push(['Plays', `${formatSeconds(lo / TICKS_PER_SECOND)} to ${formatSeconds(hi / TICKS_PER_SECOND)} of the file${e.reverse ? ', backward' : ''}`]);
    }
    if (e.clip) out.push(['Subclip', `${p.subclips?.find((s) => s.id === e.clip!.id)?.name ?? 'no longer in Project Media'}, ${formatSeconds(e.clip.start / TICKS_PER_SECOND)} to ${formatSeconds((e.clip.start + e.clip.length) / TICKS_PER_SECOND)}`]);
    if (e.takes?.length) out.push(['Takes', `${e.takes.length + 1}`]);
  } else out.push(['Media', 'generated']);
  const n = e.native;
  if (n?.id) {
    out.push(['VEGAS event', `${n.id}${n.name ? `, "${n.name}"` : ''}`]);
    const words = [n.flags !== undefined ? `flags 0x${n.flags.toString(16)}` : '', n.picture ? `picture flags 0x${n.picture.flags.toString(16)}` : '', n.sound ? `stretch method ${n.sound.method}, flags ${n.sound.flags}${n.sound.lock !== undefined ? `, lock word ${n.sound.lock}` : ''}` : ''].filter(Boolean).join('; ');
    if (words) out.push(['As VEGAS wrote it', words]);
  }
  return out;
}

/**
 * Replace Media: binds one or more media entries to another file, keeping
 * every event's timing, source offsets, rates, Pan/Crop, effects, pitch, gain
 * and crossfades, and each entry's own Media FX and identity. Entries not
 * chosen are untouched, even when they read the same file. Unlike relinking
 * (the same media found again), the content is meant to change. The
 * replacement must have the streams the events use; if it is shorter than
 * the source times they read, it may loop.
 */
export async function replaceMediaDialog(app: App, chosen: Asset | Asset[]): Promise<void> {
  const entries = Array.isArray(chosen) ? chosen : [chosen];
  const asset = entries[0];
  if (!asset) return;
  const picker = (window as unknown as { showOpenFilePicker?: (o: object) => Promise<FileSystemFileHandle[]> }).showOpenFilePicker;
  let file: File | null = null;
  let handle: FileSystemFileHandle | null = null;
  if (picker) {
    try { [handle] = await picker({ multiple: false }); file = await handle.getFile(); } catch { return; }
  } else {
    file = await new Promise<File | null>((res) => { const i = h('input', { type: 'file' }); i.addEventListener('change', () => res(i.files?.[0] ?? null)); i.addEventListener('cancel', () => res(null)); i.click(); });
  }
  if (!file) return;
  const session = app.session;
  let probed: Awaited<ReturnType<typeof probeFile>>;
  try {
    probed = await probeFile(file);
  } catch (e) {
    app.notify(e instanceof ImportError ? e.message : `${file.name}: ${(e as Error).message}`, 'error');
    return;
  }
  replaceWith(app, entries, probed, handle, session);
}

/**
 * The second half of Replace Media: what putting `probed` in the entries' place means, and doing it.
 * `located` (0.3.4) says that the file was chosen to locate them and why it is not theirs: using it
 * anyway is then the person's own choice, made here, never a silent one.
 */
function replaceWith(app: App, entries: Asset[], probed: Awaited<ReturnType<typeof probeFile>>, handle: FileSystemFileHandle | null, session: number, located?: { why: string; then: () => void }): void {
  const asset = entries[0];
  const discardProbe = () => { probed.media.input?.dispose(); probed.media.image?.close(); };
  if (session !== app.session || entries.some((a) => !app.project.assets[a.id])) { discardProbe(); return; }
  const plans = entries.map((a) => app.planReplacement(a.id, probed.asset));
  // What the file has but this browser cannot decode, named (0.3.2): a refusal then says why.
  const cannot = [probed.undecodable?.video && `This browser cannot decode the ${probed.undecodable.video} video of ${probed.asset.name}.`, probed.undecodable?.audio && `This browser cannot decode the ${probed.undecodable.audio} audio of ${probed.asset.name}.`].filter((x): x is string => !!x);
  const plan = {
    events: plans.reduce((n, x) => n + x.events, 0),
    errors: [...new Set(plans.flatMap((x) => x.errors))],
    notes: [...cannot, ...new Set(plans.flatMap((x) => x.notes))],
    tooShort: plans.find((x) => x.tooShort)?.tooShort ?? null,
  };
  const found = probed.asset;
  const describe = (a: Asset) => [
    a.video ? `${a.kind === 'image' ? 'image' : 'video'} ${a.video.width}×${a.video.height}` : a === found && probed.undecodable?.video ? 'a picture this browser cannot decode' : 'no picture',
    a.audio ? `audio ${(a.audio.sampleRate / 1000).toFixed(1)} kHz` : a === found && probed.undecodable?.audio ? 'sound this browser cannot decode' : 'no sound',
    a.kind === 'image' ? '' : formatSeconds(a.duration / TICKS_PER_SECOND),
  ].filter(Boolean).join(' · ');
  const loopBox = checkControl(`Loop ${found.name}`, !!located, () => update(), 'Repeat the file: events keep their source times, the media is read at those times wrapped into the file. Animation keeps running; it does not restart at each repeat.');
  const replaceBtn = button(located ? 'Use This File Instead' : 'Replace', () => go(), 'primary');
  const notes = h('div', { class: 'replace-notes' }, ...plan.notes.map((n: string) => h('p', { class: 'note' }, n)));
  const d = modal(located ? 'This Is a Different File' : 'Replace Media',
    located ? h('p', {}, h('strong', {}, found.name), ` is not the file this project was made with: ${located.why}. Go back and choose the original to have the project as it was made, or use this one in its place. Undo takes it back.`) : '',
    h('div', { class: 'export-info' },
      entries.length === 1
        ? h('div', {}, h('strong', {}, entryName(asset)), asset.name !== entryName(asset) ? ` (reads ${asset.name})` : '', ` — ${describe(asset)}`)
        : h('div', {}, h('strong', {}, `${entries.length} media entries`), `: ${entries.slice(0, 4).map(entryName).join(', ')}${entries.length > 4 ? ', …' : ''}`),
      h('div', {}, '→ ', h('strong', {}, found.name), ` — ${describe(found)}`),
      h('div', { class: 'hint' }, `${plan.events} event${plan.events === 1 ? '' : 's'} use ${entries.length === 1 ? 'this entry' : 'these entries'}. Their timing, source offsets, rates, Pan/Crop, effects, pitch, gain and crossfades stay as they are; each entry keeps its own Media FX. Other entries reading the same file are not changed.`),
    ),
    ...plan.errors.map((e: string) => h('p', { class: 'note error' }, e)),
    notes,
    ...(plan.tooShort ? [h('p', { class: 'note' }, plan.tooShort), loopBox.el] : []),
  );
  d.onClose = () => { if (!done) discardProbe(); located?.then(); };
  let done = false;
  const update = () => {
    const loopChecked = (loopBox.el.querySelector('input') as HTMLInputElement).checked;
    replaceBtn.disabled = plan.errors.length > 0 || (!!plan.tooShort && !loopChecked);
  };
  const go = () => {
    const loop = !!plan.tooShort && (loopBox.el.querySelector('input') as HTMLInputElement).checked;
    if (session !== app.session) { d.close(); return; }
    done = app.replaceMedia(entries.map((a) => a.id), probed, handle, loop);
    d.close();
  };
  d.footer.append(button(located ? 'Back' : 'Cancel', () => d.close()), replaceBtn);
  update();
}

/**
 * Media Properties: what a logical media entry is and which file it reads
 * (0.2.1). The entry's identity is its own; the file can change (Replace
 * Media) without changing the entry, its events or its Media FX.
 */
export function mediaPropertiesDialog(app: App, a0: Asset, onMediaFx: (a: Asset) => void, onReplace: (a: Asset[]) => void): void {
  const a = app.project.assets[a0.id] ?? a0;
  const lib = app.library;
  const events = app.project.tracks.flatMap((t) => t.events).filter((e) => e.source.kind === 'media' && e.source.assetId === a.id);
  const sharing = Object.values(app.project.assets).filter((x) => x.id !== a.id && lib.has(x.id) && lib.resource(x.id) === lib.resource(a.id));
  const row = (label: string, value: string) => h('div', { class: 'prop-row' }, h('span', { class: 'field-label' }, label), h('span', {}, value));
  const fx = a.effects ?? [];
  const d = modal('Media Properties',
    h('div', { class: 'prop-section' },
      row('Entry', entryName(a)),
      a.origin ? row('VEGAS media', a.origin) : '',
      a.original ? row('Created from', a.original) : '',
      row('Reads', lib.has(a.id) ? a.name : `${a.name} (offline)`),
      row('Content', `${a.kind}${a.video && a.kind !== 'audio' ? `, ${a.video.width}×${a.video.height}` : ''}${a.audio ? `, ${a.audio.sampleRate} Hz ${a.audio.channels === 1 ? 'mono' : 'stereo'}` : ''}${a.kind !== 'image' ? `, ${formatSeconds(a.duration / TICKS_PER_SECOND)}` : ''}`),
      row('Events', String(events.length)),
      row('Media FX', fx.length ? fx.map((f) => `${f.bypass ? '(bypassed) ' : ''}${f.kind}`).join(', ') : 'none'),
      row('Looping', a.loop ? `on, repeating every ${formatSeconds(loopPeriod(a) / TICKS_PER_SECOND)}` : 'off'),
      a.audio ? numberControl('Sound starts at sample', a.audio.lead ?? 0, { step: 1, digits: 0, integer: true, min: 0, max: MAX_LEAD, title: `Samples skipped at the start of the sound. AAC encoders put silence first; VEGAS leaves out ${VEGAS_AAC_LEAD} where the file does not say how long it is, so media located for an imported VEGAS project starts there`, onInput: (v, final) => { if (final) app.setLead(a.id, v); } }).el : '',
      sharing.length ? h('p', { class: 'hint' }, `${sharing.length} other entr${sharing.length === 1 ? 'y reads' : 'ies read'} the same file (${sharing.slice(0, 3).map(entryName).join(', ')}${sharing.length > 3 ? ', …' : ''}). They share the decoded file but not their settings.`) : '',
    ),
  );
  d.footer.append(
    button('Media FX…', () => { d.close(); onMediaFx(a); }),
    button('Replace Media…', () => { d.close(); onReplace([a]); }),
    button('Close', () => d.close(), 'primary'),
  );
  d.el.classList.add('properties');
}

/**
 * Properties of a file read by several media entries (Project Media, Grouped
 * view): what they share (the file) apart from what each entry keeps on its
 * own (Media FX, looping, native origin, events).
 */
export function mediaGroupPropertiesDialog(app: App, members: readonly Asset[], onMediaFx: (a: Asset) => void, onProperties: (a: Asset) => void): void {
  const list = members.map((m) => app.project.assets[m.id]).filter((a): a is Asset => !!a);
  const a = list[0];
  if (!a) return;
  const connected = app.library.has(a.id);
  const uses = (id: string) => app.project.tracks.reduce((n, t) => n + t.events.filter((e) => e.source.kind === 'media' && e.source.assetId === id).length, 0);
  const row = (label: string, value: string) => h('div', { class: 'prop-row' }, h('span', { class: 'field-label' }, label), h('span', {}, value));
  const fxText = (x: Asset) => (x.effects?.length ? x.effects.map((f) => `${f.bypass ? '(bypassed) ' : ''}${f.kind}`).join(', ') : 'none');
  const table = h('table', { class: 'group-entries' },
    h('thead', {}, h('tr', {}, ...['Entry', 'Events', 'Media FX', 'Looping', ''].map((c) => h('th', {}, c)))),
    h('tbody', {}, ...list.map((x) => h('tr', {},
      h('td', { title: x.origin ?? entryName(x) }, entryName(x)),
      h('td', {}, String(uses(x.id))),
      h('td', {}, fxText(x)),
      h('td', {}, x.loop ? 'on' : 'off'),
      h('td', {}, button('Media FX…', () => { d.close(); onMediaFx(x); }), button('Properties…', () => { d.close(); onProperties(x); })),
    ))));
  const d = modal('Media Properties',
    h('div', { class: 'prop-section' },
      h('h4', {}, 'Shared by all entries (the file)'),
      row('File', connected ? a.name : `${a.name} (offline)`),
      row('Content', `${a.kind}${a.video && a.kind !== 'audio' ? `, ${a.video.width}×${a.video.height}` : ''}${a.audio ? `, ${a.audio.sampleRate} Hz ${a.audio.channels === 1 ? 'mono' : 'stereo'}` : ''}${a.kind !== 'image' ? `, ${formatSeconds(a.duration / TICKS_PER_SECOND)}` : ''}`),
      row('Size', `${(a.size / 1024 / 1024).toFixed(1)} MB`),
      h('h4', {}, `Each entry's own settings (${list.length} entries)`),
      table,
      h('p', { class: 'hint' }, 'The entries share the decoded file, not their settings: Media FX, looping and replacement apply to each entry on its own unless a command says it acts on several.'),
    ),
  );
  d.footer.append(button('Close', () => d.close(), 'primary'));
  d.el.classList.add('properties');
}

/** Precise start, end and length of the time selection, and loop playback. */
export function timeSelectionDialog(app: App): void {
  const rate = () => app.project.settings.rate;
  const ft = () => longestFrame(rate());
  const current = (): [Ticks, Ticks] => app.timeSelection ?? [app.time, app.time + durationTicks(app.time, Math.round(rate().num / rate().den), rate())];
  const timeOpts = (title: string, onTicks: (t: Ticks) => void) => ({
    step: 1, digits: 0, integer: true, min: 0, title,
    format: (frames: number) => formatTimecode(framesToTicks(frames, rate()), rate()),
    parse: (t: string) => { const v = parseTimecode(t, rate()); return v === null ? null : ticksToFrames(v, rate()); },
    onInput: (frames: number, final: boolean) => { if (final) onTicks(framesToTicks(frames, rate())); },
  });
  const start = numberControl('Start', 0, timeOpts('First frame of the selection', (t) => { const [, b] = current(); app.setTimeSelection([t, Math.max(b, t + ft())]); refresh(); }));
  const end = numberControl('End', 0, timeOpts('End of the selection (the first frame after it)', (t) => { const [a] = current(); app.setTimeSelection([Math.min(a, t - ft()), t]); refresh(); }));
  const length = numberControl('Length', 0, { ...timeOpts('Duration of the selection', (t) => { const [a] = current(); app.setTimeSelection([a, a + Math.max(ft(), t)]); refresh(); }), min: 1 });
  const loop = checkControl('Loop playback', app.loopPlayback, (v) => app.setLoopPlayback(v), 'Playback repeats the selection (Q)');
  const info = h('p', { class: 'hint' });
  const refresh = () => {
    const [a, b] = current();
    start.set(ticksToFrames(a, rate()));
    end.set(ticksToFrames(b, rate()));
    length.set(ticksToFrames(b, rate()) - ticksToFrames(a, rate()));
    loop.set(app.loopPlayback);
    info.textContent = app.timeSelection ? `${Math.round((ticksToFrames(b, rate()) - ticksToFrames(a, rate())) * 1000) / 1000} frames. Rendering the selection evaluates the project in place: what renders is exactly that part of the full render.` : 'No selection yet: typing a value creates one.';
  };
  const d = modal('Time Selection', start.el, end.el, length.el, loop.el, info);
  d.el.classList.add('properties');
  d.footer.append(
    button('Whole Project', () => { app.setTimeSelection([0, projectEnd(app.project)]); refresh(); }),
    button('Clear', () => { app.setTimeSelection(null); refresh(); }),
    button('Close', () => d.close(), 'primary'),
  );
  refresh();
}


/**
 * Paste Repeat (Ctrl+B): the clipboard pasted `count` times at the cursor,
 * End to End (each copy starting where the previous arrangement ends) or with
 * Even Spacing between the starts of the copies, in any musical or time
 * unit. The proposed copies show on the timeline (and in the preview) while
 * the values change; OK pastes them as one undo step, Cancel or Esc leaves
 * the project as it was. Copies are placed by Quantize to Frames (on frames
 * when the clipboard holds video).
 */
export function pasteRepeatDialog(app: App): void {
  const clip = app.clipboard;
  if (!clip) { app.notify('Copy events first (Ctrl+C), then Paste Repeat.', 'warn'); return; }
  const owner = {};
  const anchor = app.time;
  const video = clip.items.some((i) => i.event.type === 'video');
  const span = clipSpan(clip);
  let count = 3;
  let even = false;
  let unit: GridUnit = 'second';
  let every = 1;
  const countField = numberControl('Number of times to paste', count, { step: 1, min: 1, max: 1000, digits: 0, integer: true, title: 'Copies to paste (the copied events themselves are not counted)', onInput: (v, final) => { count = v; if (final) update(); } });
  const endToEnd = h('input', { type: 'radio', name: 'paste-spacing', checked: true });
  const evenly = h('input', { type: 'radio', name: 'paste-spacing' });
  const everyField = numberControl('Paste every', every, { step: 1, min: 0.000001, max: 1e9, digits: 3, title: 'Interval between the starts of the copies', onInput: (v, final) => { every = v; if (final) update(); } });
  const unitSel = h('select', { 'aria-label': 'Spacing unit' }, ...GRID_UNITS.filter((u) => u.value !== 'ruler').map((u) => h('option', { value: u.value, selected: u.value === unit }, u.label)));
  unitSel.addEventListener('change', () => { unit = unitSel.value as GridUnit; if (wholeCount(unit)) every = Math.max(1, Math.round(every)); everyField.set(every); update(); });
  for (const r of [endToEnd, evenly]) r.addEventListener('change', () => { even = evenly.checked; update(); });
  const info = h('p', { class: 'hint' });
  const live = previewToggle(app);
  const d = modal('Paste Repeat',
    countField.el,
    h('div', { class: 'section-label' }, 'Paste spacing'),
    h('label', { class: 'check' }, endToEnd, h('span', {}, 'End to end')),
    h('label', { class: 'check' }, evenly, h('span', {}, 'Even spacing')),
    h('div', { class: 'button-row' }, everyField.el, unitSel),
    info,
    live.el,
  );
  d.el.classList.add('properties');
  d.el.parentElement!.classList.add('clear');
  const interval = () => (even ? (unitTicks(unit, app.project.settings) ?? 0) * every : span);
  const place = (t: number) => app.place(t, video);
  const apply = (p: Project) => pasteRepeat(p, clip, anchor, count, interval(), place).project;
  const ok = button('OK', () => { app.applyProposal(owner); d.close(); }, 'primary');
  const update = () => {
    everyField.setDisabled(!even);
    unitSel.disabled = !even;
    live.set(app.prefs.livePreview);
    const total = count * clip.items.length;
    const valid = count >= 1 && total <= MAX_PASTED_EVENTS && (!even || interval() > 0);
    ok.disabled = !valid;
    const iv = interval();
    info.textContent = total > MAX_PASTED_EVENTS
      ? `That would create ${total} events; at most ${MAX_PASTED_EVENTS} can be pasted at once.`
      : `${count} cop${count === 1 ? 'y' : 'ies'} of ${clip.items.length} event${clip.items.length === 1 ? '' : 's'} from ${formatTimecode(anchor, app.project.settings.rate)}, every ${formatSeconds(iv / TICKS_PER_SECOND)}${iv < span ? ' (copies overlap)' : iv > span ? ' (with gaps)' : ''}, ending at ${formatTimecode(anchor + Math.round((count - 1) * iv) + span, app.project.settings.rate)}.`;
    if (valid) app.propose(owner, `Paste repeat (${count}×)`, apply);
    else app.withdraw(owner);
  };
  const cancel = () => { app.withdraw(owner); d.close(); };
  d.onCancel = cancel;
  d.onClose = () => { app.withdraw(owner); off(); };
  const off = app.subscribe(() => live.set(app.prefs.livePreview));
  d.footer.append(button('Cancel', cancel), ok);
  update();
}

/** Audio fade controls for Event Properties: lengths and curves of the selected audio events. */
export const FADE_CURVES: { value: FadeCurve; label: string }[] = [
  { value: 'linear', label: 'Linear' }, { value: 'fast', label: 'Fast' }, { value: 'slow', label: 'Slow' }, { value: 'smooth', label: 'Smooth' }, { value: 'sharp', label: 'Sharp' },
];
