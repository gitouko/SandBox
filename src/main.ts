/**
 * Entry point: reads what this browser keeps for SandBox (settings, layouts, recent projects),
 * applies the appearance, checks the capabilities the editor needs, and opens the workspace. Storage
 * is read before anything is built, so no setting arrives after the person could have changed it.
 */

import './styles.css';
import { App } from './app.ts';
import { h } from './ui/dom.ts';
import { Workspace } from './ui/workspace.ts';
import { mixInto, neededAudio } from './audio/mixer.ts';
import { addTrack, moveEvents, replaceAsset, setAssetEffects, setMaster, setMasterEffects, setRate, setReverse, setTrack, setTrackMotion, updateTrackEnvelope } from './core/edit.ts';
import { createAudioEffect } from './core/audioEffects.ts';
import { createCompositor } from './core/compositors.ts';
import { addMaskKey, affineAbout, createMask, ellipsePath, evalMask, maskAt, maskCoverage, rectanglePath, transformPath, writeMaskAt } from './core/mask.ts';
import { createHalo, createMotion, setBoxAt, DEFAULT_GLOW, DEFAULT_SHADOW } from './core/motion.ts';
import { createEffect } from './core/effects.ts';
import { recoverableCount } from './core/veg/recover.ts';
import { settingsDialog } from './ui/dialogs.ts';
import { loadUserPresets, allUserPresets } from './persist/userPresets.ts';
import { createTransition } from './core/transitions.ts';
import { addTake, setOverlap, setTransition } from './core/edit.ts';
import { currentCompatibility } from './core/veg/current.ts';
import { holdTabLock, store, storageStatus } from './persist/store.ts';
import { readPrefs, type StoredPrefs } from './persist/prefs.ts';
import { loadLayouts } from './ui/layouts.ts';
import { applyAppearance } from './ui/theme.ts';
import { missingRequired, required } from './capabilities.ts';
import { openHelp } from './ui/helpWindow.ts';
import { brandUrl } from './ui/brand.ts';
import { watchForUpdates } from './update.ts';
import { build } from 'virtual:sandbox-help';
import { enableLongPress } from './ui/touch.ts';
import { trackFingers } from './ui/fingers.ts';
import { cleanTempExports } from './engine/export.ts';

interface Startup { prefs: StoredPrefs; trackDefaults: unknown; newProjectSettings: unknown; layout: { side?: number; upper?: number } | null; recent: unknown }

/** The page's startup guard (public/startup.js): told how far startup got, and when the editor is up or could not start. */
interface StartupGuard { stage(name: string): void; ready(): void; fail(error: unknown): void }
const guard = (window as unknown as { SandBoxStartup?: StartupGuard }).SandBoxStartup;

/** Everything stored, read at once; a store that cannot be read gives the defaults (and is reported in Settings). */
async function readStorage(): Promise<Startup> {
  const get = <T>(key: string) => store.loadPref<T>(key).catch(() => undefined);
  const [prefs, trackDefaults, newProjectSettings, layout, recent] = await Promise.all([get<unknown>('prefs'), get<unknown>('trackDefaults'), get<unknown>('newProjectSettings'), get<{ side?: number; upper?: number }>('layout'), get<unknown>('recentProjects'), loadLayouts().catch(() => {})]);
  return { prefs: readPrefs(prefs), trackDefaults, newProjectSettings, layout: layout ?? null, recent };
}

function unsupported(missing: string[]): void {
  document.body.classList.add('unsupported-page');
  document.body.append(h('main', { class: 'unsupported' },
    h('img', { src: brandUrl('title-v2-360.webp'), alt: 'SandBox', width: '180', height: '155' }),
    h('h1', {}, 'The SandBox editor cannot run in this browser'),
    h('p', {}, 'It needs:'),
    h('ul', {}, ...missing.map((m) => h('li', {}, m))),
    h('p', {}, 'Current Chrome and Edge on a computer have all of them; current Safari and Firefox may too. Projects and media are not affected: they stay where they are.'),
    h('p', { class: 'button-row' },
      h('button', { type: 'button', onclick: () => openHelp('reference:browser') }, 'What this browser can do'),
      h('a', { class: 'button', href: '../' }, 'SandBox home page'),
      h('a', { class: 'button', href: '../help/' }, 'Help')),
  ));
}

async function boot(): Promise<void> {
  guard?.stage('reading its settings');
  const start = await readStorage();
  guard?.stage('checking this browser');
  applyAppearance(start.prefs.prefs);
  const missing = missingRequired(required());
  if (missing.length) { guard?.ready(); unsupported(missing.map((m) => m.label)); return; }
  guard?.stage('building the workspace');
  void loadUserPresets();
  holdTabLock();
  enableLongPress();
  trackFingers();
  // Temporary renders left by tabs that closed before their download finished.
  void cleanTempExports();
  const canvas = h('canvas', { 'aria-hidden': 'true' });
  const app = new App(canvas, { prefs: start.prefs, trackDefaults: start.trackDefaults, newProjectSettings: start.newProjectSettings });
  if (start.prefs.schema > 2) app.notify('These settings were last saved by a newer SandBox; the ones this version knows are used, and the rest are kept as they are.');
  if (storageStatus.unavailable) app.notify(app.storageProblem!, 'warn', undefined, true);
  window.addEventListener('error', (e) => app.logError(`uncaught: ${e.message}`));
  window.addEventListener('unhandledrejection', (e) => app.logError(`unhandled: ${(e.reason as Error)?.message ?? String(e.reason)}`));
  const workspace = new Workspace(app, { layout: start.layout, recent: start.recent });
  document.body.append(workspace.el);
  guard?.ready();
  app.player.requestRender();
  // Automated checks drive the workspace directly: the Welcome window would stand in their way.
  const welcome = new URLSearchParams(location.search).has('welcome') || (app.prefs.showWelcome && !navigator.webdriver);
  void workspace.startup(welcome);
  watchForUpdates(app, build, () => workspace.save(false));
  // Exposed for automated end-to-end checks (and in local and preview builds); not an API, and not on
  // the production site for ordinary visitors.
  if (build.deploy !== 'production' || navigator.webdriver) (window as unknown as { sandbox: unknown }).sandbox = { app, workspace, mixer: { mixInto, neededAudio }, edit: { addTrack, moveEvents, replaceAsset, setAssetEffects, setMaster, setMasterEffects, setRate, setReverse, setTrack, setTrackMotion, updateTrackEnvelope }, mask: { addMaskKey, affineAbout, createMask, ellipsePath, evalMask, maskAt, maskCoverage, rectanglePath, transformPath, writeMaskAt }, motion: { createHalo, createMotion, setBoxAt, DEFAULT_GLOW, DEFAULT_SHADOW }, effects: { createEffect }, audio: { createAudioEffect }, compositors: { createCompositor }, recover: { recoverableCount }, presets: { allUserPresets }, reports: { current: currentCompatibility }, dialogs: { settingsDialog: () => settingsDialog(app) }, transitions: { createTransition, setTransition, setOverlap }, takes: { addTake } };
}

// A failed start is shown by the guard (with Retry and Help) instead of leaving an empty page.
boot().catch((e: unknown) => { if (guard) guard.fail(e); else throw e; });
