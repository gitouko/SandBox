/**
 * The audio effects of 0.2.6: names, controls, defaults and factory presets. The processing is in
 * `audioFx026.ts`.
 *
 * The controls, their ranges and defaults, and the presets' values follow VEGAS's plug-ins as
 * BananaV lists them (GPL-3.0-or-later, `crates/timeline/src/audio_fx.rs`). `ORDER_026` is that
 * list's order: presets (`audioPresets026.ts`) and the native records (`veg/nativeAudio026.ts`)
 * give their values in it.
 */

import { PRESETS_026 } from './audioPresets026.ts';
import { REVERB_MODES } from './delayFx.ts';
import type { CurveDef, ParamDef, Params, ParamValue } from './params.ts';
import { NOTES, syncDefs, syncDefaults } from './tempo.ts';

export const AUDIO_KINDS_026 = [
  'noise-gate', 'dither', 'resonant-filter', 'flange-wah-wah', 'paragraphic-eq', 'multi-tap-delay', 'multi-band-dynamics', 'graphic-dynamics', 'graphic-eq', 'wave-hammer',
  'express-eq', 'express-noise-gate', 'express-dynamics', 'express-stutter', 'express-amplitude-modulation', 'express-graphic-eq', 'express-reverb', 'express-audio-restoration', 'express-time-stretch',
  'studio-gate', 'deesser', 'studio-limiter', 'tremolo-pan', 'tube-stage', 'vocal-strip', 'studio-compressor', 'phaser', 'chorus-flanger', 'studio-reverb', 'stereo-delay', 'time-stretch',
  // The corrected Pitch Shift: its stretch modes work as VEGAS's do.
  'pitch-shift-2',
] as const;
export type AudioKind026 = (typeof AUDIO_KINDS_026)[number];
export const isAudio026 = (k: string): k is AudioKind026 => (AUDIO_KINDS_026 as readonly string[]).includes(k);
/** Those that change how long the sound is: Audio Event FX only. */
export const STRETCHES_026: readonly AudioKind026[] = ['time-stretch', 'express-time-stretch', 'pitch-shift-2'];

/** Settings of VEGAS's plug-ins that SandBox keeps and its own processing has no use for. */
export const KEPT_FOR_VEGAS = 'It is kept for VEGAS projects and changes nothing in SandBox, animated or not';
type O = { step?: number; digits?: number; fixed?: string; group?: string };
const num = (id: string, label: string, min: number, max: number, unit: string, help: string, o: O = {}): ParamDef =>
  ({ id, label, type: 'number', min, max, step: o.step ?? (max - min > 400 ? 1 : 0.1), digits: o.digits ?? (max - min > 400 ? 0 : 1), ...(unit ? { unit } : {}), ...(help ? { help } : {}), ...(o.fixed ? { fixed: o.fixed } : {}), ...(o.group ? { group: o.group } : {}) }) as ParamDef;
const db = (id: string, label: string, min: number, max: number, help: string, o: O = {}): ParamDef => num(id, label, min, max, 'dB', help, { step: 0.1, digits: 1, ...o });
const pct = (id: string, label: string, help: string, o: O & { min?: number; max?: number } = {}): ParamDef =>
  ({ id, label, type: 'number', min: o.min ?? 0, max: o.max ?? 1, step: 0.001, digits: o.digits ?? 1, unit: '%', scale: 100, help, ...(o.group ? { group: o.group } : {}) }) as ParamDef;
const bool = (id: string, label: string, help = '', o: O = {}): ParamDef => ({ id, label, type: 'bool', ...(help ? { help } : {}), ...(o.fixed ? { fixed: o.fixed } : {}), ...(o.group ? { group: o.group } : {}) }) as ParamDef;
const choice = (id: string, label: string, options: readonly (readonly [string, string])[], help: string, o: O = {}): ParamDef =>
  ({ id, label, type: 'choice', options: options.map(([value, text]) => ({ value, label: text })), help, ...(o.group ? { group: o.group } : {}) }) as ParamDef;
const hz = (id: string, label: string, min: number, max: number, help: string, o: O = {}): ParamDef => num(id, label, min, max, 'Hz', help, { step: max > 100 ? 1 : 0.01, digits: max > 100 ? 0 : 2, ...o });
const ms = (id: string, label: string, min: number, max: number, help: string, o: O = {}): ParamDef => num(id, label, min, max, 'ms', help, { step: max > 1000 ? 1 : 0.1, digits: max > 1000 ? 0 : 1, ...o });

export const DITHER_BITS = [8, 12, 16, 18, 20, 24, 32] as const;
const DEPTHS = DITHER_BITS.map((b) => [`b${b}`, `${b} bit`] as const);
export const DITHERS = [['none', 'None'], ['half', 'Half Rectangular'], ['rectangular', 'Rectangular'], ['triangular', 'Triangular'], ['high-pass', 'Highpass Triangular'], ['gaussian', 'Gaussian']] as const;
export const SHAPINGS = [['off', 'Off'], ['high-pass', 'High-pass contour'], ['loudness', 'Equal loudness contour']] as const;
export const FILTERS = [['low', 'Low Pass'], ['band', 'Band Pass'], ['high', 'High Pass']] as const;
export const SWEEPS = [['flange', 'Flange'], ['phaser', 'Phaser'], ['wah', 'Wah-wah']] as const;
export const BAND_TYPES = [['low', 'Low-shelf'], ['band', 'Band-notch'], ['high', 'High-shelf']] as const;
export const ACCURACIES = [['low', 'Low (fast, good for high bands)'], ['medium', 'Medium (great for mid and high bands)'], ['high', 'High (slow, great for all bands)']] as const;
export const SCANS = [['peak', 'Peak'], ['rms', 'RMS']] as const;
export const SIDE_FILTERS = [['off', 'Off'], ['high', 'High-pass'], ['band', 'Band-pass'], ['low', 'Low-pass']] as const;
export const HOLDS = [['short', 'Short'], ['medium', 'Medium'], ['long', 'Long']] as const;
export const VOICES = [['chorus', 'Chorus'], ['flanger', 'Flanger'], ['ensemble', 'Ensemble']] as const;
export const ROOMS = [['plate', 'Plate'], ['room', 'Room'], ['hall', 'Hall'], ['vintage', 'Vintage plate']] as const;
export const DELAYS = [['digital', 'Digital'], ['analog', 'Analog'], ['bucket', 'Bucket brigade']] as const;
/** VEGAS's Time Stretch modes, each with the window (ms) BananaV measured for it. */
export const STRETCH_MODES_026: readonly (readonly [string, string, number])[] = [
  ['a01', 'A01. Music 1 (minimum flange, may echo)', 300], ['a02', 'A02. Music 2', 275], ['a03', 'A03. Music 3 (less echo)', 150], ['a04', 'A04. Music 4 (fast, good for bass)', 220], ['a05', 'A05. Music 5', 190], ['a06', 'A06. Music 6', 150],
  ['a07', 'A07. Speech 1', 90], ['a08', 'A08. Speech 2', 78], ['a09', 'A09. Speech 3 (fast)', 80], ['a10', 'A10. Solo instruments 1', 150], ['a11', 'A11. Solo instruments 2', 130], ['a12', 'A12. Solo instruments 3', 110],
  ['a13', 'A13. Solo instruments 4 (less echo)', 75], ['a14', 'A14. Solo instruments 5', 90], ['a15', 'A15. Solo instruments 6', 85], ['a16', 'A16. Solo instruments 7 (fast)', 95], ['a17', 'A17. Drums, unpitched (minimum echo)', 50],
  ['a18', 'A18. Drums (better for toms)', 70], ['a19', 'A19. Drums (tiny echo)', 50],
];
export const stretchWindow = (mode: unknown): number => (STRETCH_MODES_026.find(([v]) => v === mode) ?? STRETCH_MODES_026[0])[2];
/** ExpressFX Reverb's rooms are the Reverb's modes. */
const REVERB_ROOMS = REVERB_MODES.map((m, i) => [String(i), m.label] as const);
export const EXPRESS_BANDS = [28, 56, 113, 225, 450, 900, 1800, 3600, 7200, 15000] as const;
export const TAPS_026 = 8;

/** Graphic Dynamics' curve: level in to level out. */
export const DYNAMICS_CURVE: CurveDef = { id: 'curve', label: 'Graph', type: 'curve', stride: 2, x: [-84, 0], y: [-84, 0], minPoints: 2, maxPoints: 16, pinned: true, xUnit: 'dB in', yUnit: 'dB out', digits: 1, help: 'What each level comes out as; the diagonal changes nothing, the bottom is silence' };
/** Graphic EQ's curve: gain by frequency, on octaves. */
export const EQ_CURVE: CurveDef = { id: 'curve', label: 'Graph', type: 'curve', stride: 2, x: [20, 20000], y: [-60, 24], minPoints: 2, maxPoints: 32, pinned: true, log: true, xUnit: 'Hz', yUnit: 'dB', digits: 1, help: 'The gain at each frequency, straight between the points along the octaves; the bottom removes it' };

const accuracy = choice('accuracy', 'Accuracy', ACCURACIES, 'How finely the curve is followed: low frequencies need High');
const gateOf = (label: boolean): ParamDef[] => [
  db('threshold', label ? 'Threshold level' : 'Threshold', -80, 0, 'Sound below this is silenced; −80 dB is the lowest'),
  ms('attack', label ? 'Attack time' : 'Attack', 1, 500, 'How long the gate takes to open', { step: 1, digits: 0 }),
  ms('release', label ? 'Release time' : 'Release', 1, 5000, 'How long it takes to close'),
];
const inOut = (max = 24): ParamDef[] => [db('input', 'Input', -24, 24, 'Level of the sound going in'), db('output', 'Output', -24, max, 'Level of the result')];
const shares = (): ParamDef[] => [pct('input', 'Input', 'Level of the sound going in (100 % is 0 dB)'), pct('output', 'Output', 'Level of the result (100 % is 0 dB)')];
const sideChain = (): ParamDef[] => [
  choice('filterType', 'Side chain filter', SIDE_FILTERS, 'Filters what steers the effect, not what is heard', { group: 'Side chain' }),
  hz('filter', 'Filter frequency', 20, 10000, 'The side chain filter\'s frequency', { group: 'Side chain' }),
  bool('listen', 'Listen to the side chain', 'Plays what steers the effect', { group: 'Side chain' }),
];
const stretchDefs = (): ParamDef[] => [
  choice('mode', 'Mode', STRETCH_MODES_026.map(([v, l]) => [v, l] as const), 'How long the pieces are that the sound is put together from: long ones for music, short ones for speech and drums'),
  num('length', 'Final length', 50, 500, '%', 'The sound\'s new length; the event keeps its own (a longer sound is cut at its end, a shorter one is followed by silence)', { step: 0.1, digits: 1 }),
];

const n4 = [1, 2, 3, 4];

export interface AudioInfo026 { name: string; category: string; description: string; params: ParamDef[]; order: string[]; defaults: Params }
const BY = 'VEGAS\'s settings and factory presets; the processing adapted from BananaV\'s, not compared with VEGAS here.';

const defs: Record<AudioKind026, Omit<AudioInfo026, 'defaults' | 'order'> & { order?: string[]; extra?: Params }> = {
  'noise-gate': { name: 'Noise Gate', category: 'Dynamics', description: `Silences the sound while it stays below a threshold: it opens over the attack and closes after the release. ${BY}`, params: gateOf(true) },
  dither: {
    name: 'Dither', category: 'Special', description: `Rounds the sound to a number of bits, with a little noise added first so quiet sounds fade instead of breaking up, and that noise moved to where it is heard least. ${BY}`,
    params: [choice('depth', 'Quantization depth', DEPTHS, 'How many bits the samples are rounded to'), choice('noise', 'Dither type', DITHERS, 'The noise added before rounding'), choice('shaping', 'Noise shaping', SHAPINGS, 'Moves the rounding noise to higher, less audible frequencies')],
  },
  'resonant-filter': {
    name: 'Resonant Filter', category: 'EQ', description: `A low-, band- or high-pass filter that rings at its frequency. ${BY}`,
    params: [hz('frequency', 'Frequency', 20, 20000, 'Where the filter works'), pct('resonance', 'Resonance', 'How strongly it rings at its frequency'), pct('mix', 'Wet / Dry', 'Share of the filtered sound'), choice('type', 'Filter type', FILTERS, 'What passes'), choice('filterOrder', 'Filter order', [['second', 'Second'], ['fourth', 'Fourth']], 'How steep it is: 12 or 24 dB an octave')],
  },
  'flange-wah-wah': {
    name: 'Flange/Wah-Wah', category: 'Modulation', description: `A flange (a short delay that swings), a phaser (notches that sweep) or a wah-wah (a peak that sweeps), at a rate or a note of the project's tempo. ${BY}`,
    params: [choice('effect', 'Effect', SWEEPS, 'What sweeps'), db('dry', 'Dry out', -80, 12, 'Level of the untouched sound; −80 dB is none'), db('wet', 'Wet out', -80, 12, 'Level of the effect; −80 dB is none'), hz('rate', 'Rate', 0.001, 20, 'How many sweeps a second', { step: 0.01, digits: 3 }), pct('depth', 'Depth', 'How far it sweeps', { min: 0.01, digits: 0 }),
      hz('center', 'Center frequency', 100, 5000, 'The middle of the sweep (Phaser and Wah-wah)'), pct('resonance', 'Resonance', 'How narrow the sweeping peak is (Phaser and Wah-wah)', { min: 0.01, digits: 0 }), ...syncDefs('', 'rate')],
    order: ['effect', 'dry', 'wet', 'rate', 'depth', 'center', 'resonance', 'sync', 'multiplier', 'note'], extra: syncDefaults(''),
  },
  'paragraphic-eq': {
    name: 'Paragraphic EQ', category: 'EQ', description: `Four bands and two shelves, each with its gain and frequency. ${BY}`,
    params: [db('dry', 'Dry out', -25, 25, 'Level of the untouched sound; −25 dB is none'), db('wet', 'Wet out', -25, 25, 'Level of the equalized sound'),
      ...n4.flatMap((n): ParamDef[] => [db(`b${n}gain`, `Band ${n} gain`, -25, 25, '0 dB leaves the band unchanged', { group: `Band ${n}` }), num(`b${n}width`, `Band ${n} width`, 0.3, 2.5, 'oct', 'How wide the band is', { step: 0.1, digits: 1, group: `Band ${n}` }), hz(`b${n}freq`, `Band ${n} center`, 20, 15000, 'The band\'s middle', { group: `Band ${n}` })]),
      ...([['low', 'Low shelf'], ['high', 'High shelf']] as const).flatMap(([id, label]): ParamDef[] => [bool(`${id}On`, `Enable ${label.toLowerCase()}`, '', { group: label }), hz(`${id}Freq`, `${label} frequency`, 20, 20000, id === 'low' ? 'Changes what lies below it' : 'Changes what lies above it', { group: label }), db(`${id}Gain`, `${label} gain`, -25, 25, '0 dB leaves it unchanged', { group: label })])],
  },
  'multi-tap-delay': {
    name: 'Multi-Tap Delay', category: 'Ambience', description: `Up to eight echoes of one delay line, each with its time, level and place between the sides; the line can feed itself, swing and lose its highs. ${BY}`,
    params: [db('input', 'Input gain', -80, 0, 'Level of the sound going in'), db('dry', 'Dry out', -80, 0, 'Level of the untouched sound'), db('wet', 'Wet out', -80, 0, 'Level of the echoes'), hz('modRate', 'Mod. rate', 0.1, 10, 'How fast the echoes\' times swing', { step: 0.1, digits: 1 }), pct('modDepth', 'Mod. depth', 'How far they swing', { digits: 0 }),
      pct('feedback', 'Feedback', 'How much of the echoes goes round again (held where they still fade)', { max: 1.5, digits: 0 }), bool('lowPass', 'Low-pass', 'Softens the echoes above the start frequency'), hz('lowFreq', 'Low-pass start frequency', 100, 20000, 'Where the softening starts'), num('taps', 'Number of taps', 1, TAPS_026, '', 'How many echoes', { step: 1, digits: 0 }),
      ...Array.from({ length: TAPS_026 }, (_, k) => k + 1).flatMap((n): ParamDef[] => [pct(`t${n}gain`, `Tap ${n} gain`, 'Below 0 the echo is turned over', { min: -1, digits: 0, group: `Tap ${n}` }), ms(`t${n}delay`, `Tap ${n} delay`, 1, 2500, 'When it comes', { group: `Tap ${n}` }), pct(`t${n}pan`, `Tap ${n} pan`, '−100 % is left, 100 % right', { min: -1, digits: 0, group: `Tap ${n}` })])],
  },
  'multi-band-dynamics': {
    name: 'Multi-Band Dynamics', category: 'Dynamics', description: `Four bands picked out of the sound, each compressed above its own threshold and raised or lowered, then put back. ${BY}`,
    params: [db('output', 'Output gain', -25, 25, 'Level of the result'), bool('sync', 'Stereo sync channels', 'Both sides follow the louder one, so the stereo picture stays'),
      ...n4.flatMap((n): ParamDef[] => { const group = `Band ${n}`; return [bool(`b${n}bypass`, `Band ${n} bypass`, 'Leaves the band as it is', { group }), bool(`b${n}solo`, `Band ${n} solo`, 'Plays the band alone', { group }), choice(`b${n}type`, `Band ${n} type`, BAND_TYPES, 'Everything below, around or above the center', { group }), hz(`b${n}freq`, `Band ${n} center`, 50, 15000, 'The band\'s place', { group }),
        num(`b${n}width`, `Band ${n} width`, 0.3, 3, 'oct', 'How wide a Band-notch is', { step: 0.1, digits: 1, group }), db(`b${n}threshold`, `Band ${n} threshold`, -60, 0, 'Levels above this are reduced', { group }), num(`b${n}ratio`, `Band ${n} amount (x:1)`, 1, 50, '', 'Each this many dB above the threshold come out as one; 1 changes nothing', { step: 0.1, digits: 1, group }),
        db(`b${n}gain`, `Band ${n} gain`, -25, 25, 'Raises or lowers the band', { group }), ms(`b${n}attack`, `Band ${n} attack`, 0, 500, 'How fast it follows rising sound', { group }), ms(`b${n}release`, `Band ${n} release`, 0, 5000, 'How fast it follows falling sound', { group })]; })],
  },
  'graphic-dynamics': {
    name: 'Graphic Dynamics', category: 'Dynamics', description: `The level each sound comes out at, drawn as a graph: a compressor, limiter, gate or expander by the curve's shape. ${BY}`,
    params: [DYNAMICS_CURVE, ms('attack', 'Attack', 0, 500, 'How fast the gain falls'), ms('release', 'Release', 0, 5000, 'How fast it comes back'), db('output', 'Output gain', -25, 25, 'Level of the result'), bool('autoGain', 'Auto gain compensate', 'Gives a little headroom back'), bool('sync', 'Sync channel gains', 'One gain for both sides, so the stereo picture stays')],
  },
  'graphic-eq': {
    name: 'Graphic EQ', category: 'EQ', description: `The gain at every frequency drawn as a curve, applied by a linear-phase filter. ${BY}`,
    params: [EQ_CURVE, db('output', 'Output gain', -60, 20, 'Level of the result'), accuracy],
  },
  'wave-hammer': {
    name: 'Wave Hammer Surround', category: 'Dynamics', description: `A compressor followed by a volume maximizer that looks ahead, each with its own bypass. SandBox's sound is stereo: the center, surround and LFE switches of VEGAS's are not shown. ${BY}`,
    params: [bool('bypass', 'Bypass compressor', '', { group: 'Compressor' }), db('threshold', 'Threshold', -60, 0, 'Levels above this are compressed', { group: 'Compressor' }), num('ratio', 'Ratio (x:1)', 1, 50, '', 'At 50 it is a limiter', { step: 0.1, digits: 1, group: 'Compressor' }), db('output', 'Output gain', -30, 30, 'Level after the compressor', { group: 'Compressor' }),
      choice('scan', 'Scan mode', SCANS, 'What the compressor follows: the peaks or the power', { group: 'Compressor' }), bool('autoGain', 'Auto gain compensate', 'Gives back most of what the compressor takes', { group: 'Compressor' }), bool('lookAhead', 'Use longer look-ahead', '5 ms instead of 1.5 ms', { group: 'Compressor' }), bool('smooth', 'Smooth saturation', 'Rounds peaks off just below full scale', { group: 'Compressor' }),
      ms('attack', 'Attack time', 0, 500, 'How fast it follows rising sound', { group: 'Compressor' }), ms('release', 'Release time', 0, 1000, 'How fast it follows falling sound', { group: 'Compressor', step: 0.1, digits: 1 }), num('smart', 'Smart release', 0, 100, '', 'Lets go sooner after short bursts', { step: 1, digits: 0, group: 'Compressor' }),
      bool('maxBypass', 'Bypass volume maximizer', '', { group: 'Volume maximizer' }), db('maxThreshold', 'Maximizer threshold', -60, 0, 'Peaks are held under this, then raised to the output level', { group: 'Volume maximizer' }), db('maxOutput', 'Output level', -30, 0, 'The highest level of the result', { group: 'Volume maximizer' }), bool('maxLookAhead', 'Maximizer longer look-ahead', '5 ms instead of 1.5 ms', { group: 'Volume maximizer' }), ms('maxRelease', 'Maximizer release time', 0, 1000, 'How fast it lets go', { group: 'Volume maximizer', step: 0.1, digits: 1 }),
      bool('controlL', 'Control: left', 'The left side steers it', { group: 'Channels' }), bool('controlR', 'Control: right', 'The right side steers it', { group: 'Channels' }), bool('affectL', 'Affect: left', 'It works on the left side', { group: 'Channels' }), bool('affectR', 'Affect: right', 'It works on the right side', { group: 'Channels' })],
    // VEGAS's twelve channel switches, of which a stereo sound has four.
    order: ['bypass', 'threshold', 'ratio', 'output', 'scan', 'autoGain', 'lookAhead', 'smooth', 'attack', 'release', 'smart', 'maxBypass', 'maxThreshold', 'maxOutput', 'maxLookAhead', 'maxRelease', 'controlL', 'controlR', '', '', '', '', 'affectL', 'affectR', '', '', '', ''],
  },
  'express-eq': {
    name: 'ExpressFX Equalization', category: 'EQ', description: `Bass, mid and treble, raised or removed. ${BY}`,
    params: [db('bass', 'Bass', -25, 12, '−25 dB removes it'), db('mid', 'Mid', -25, 12, '−25 dB removes it'), db('treble', 'Treble', -25, 12, '−25 dB removes it'), pct('mix', 'EQ / Original', 'Share of the equalized sound')],
  },
  'express-noise-gate': { name: 'ExpressFX Noise Gate', category: 'Dynamics', description: `The Noise Gate with its three controls. ${BY}`, params: gateOf(false) },
  'express-dynamics': {
    name: 'ExpressFX Dynamics', category: 'Dynamics', description: `A compressor that becomes a limiter at its highest ratio. ${BY}`,
    params: [db('threshold', 'Threshold', -80, -0.1, 'Levels above this are reduced'), num('ratio', 'Ratio (x:1)', 1, 50, '', '1 changes nothing; 50 is a limiter', { step: 0.1, digits: 1 }), ms('attack', 'Attack', 0, 500, 'How fast it follows rising sound'), ms('release', 'Release', 0, 5000, 'How fast it follows falling sound'), bool('autoGain', 'Auto gain compensate', 'Gives back most of what it takes')],
  },
  'express-stutter': {
    name: 'ExpressFX Stutter', category: 'Modulation', description: `Switches the sound on and off in a rhythm with soft edges; Add space lets the right side run half a round behind. ${BY}`,
    params: [ms('silence', 'Silence', 0.01, 200, 'How long it is off', { step: 0.1, digits: 2 }), ms('sound', 'Sound', 0.01, 200, 'How long it is on', { step: 0.1, digits: 2 }), bool('space', 'Add space', 'The right side half a round behind the left'), pct('mix', 'Stutter / Original', 'Share of the stuttering sound')],
  },
  'express-amplitude-modulation': {
    name: 'ExpressFX Amplitude Modulation', category: 'Modulation', description: `The level follows a smooth wave. ${BY}`,
    params: [hz('rate', 'Rate', 0.1, 5000, 'How many waves a second; fast ones make a tone of their own', { step: 0.1, digits: 1 }), pct('depth', 'Depth', 'How far the level falls at the wave\'s bottom'), pct('mix', 'Modulation / Original', 'Share of the modulated sound')],
  },
  'express-graphic-eq': {
    name: 'ExpressFX Graphic EQ', category: 'EQ', description: `Ten bands an octave apart, joined by straight lines into one curve and applied by a linear-phase filter. ${BY}`,
    params: [...EXPRESS_BANDS.map((f, i) => db(`b${i + 1}`, f < 1000 ? `${f} Hz` : `${f / 1000} kHz`, -60, 24, '−60 dB removes it')), db('output', 'Output gain', -60, 20, 'Level of the result'), accuracy],
  },
  'express-reverb': {
    name: 'ExpressFX Reverb', category: 'Ambience', description: 'SandBox\'s Reverb with three controls: the room, its size (the decay) and its liveliness (the time before the reverberation). VEGAS\'s settings and factory presets; not compared with VEGAS.',
    params: [choice('room', 'Room type', REVERB_ROOMS, 'The space'), pct('size', 'Room size', 'How long it rings: half a second to five'), pct('liveliness', 'Liveliness', 'How long until the reverberation comes: up to 200 ms', { digits: 0 }), pct('mix', 'Reverb / Original', 'Share of the reverberation')],
  },
  'express-audio-restoration': {
    name: 'ExpressFX Audio Restoration', category: 'Restoration', description: `Mends clicks and lowers steady noise: each click is replaced by a line across it, and each frequency is turned down while it holds no more than the noise it learned there. ${BY}`,
    params: [num('clicks', 'Click removal amount', 1, 20, '', 'Higher finds weaker clicks', { step: 1, digits: 0 }), db('reduction', 'Reduce noise by', 0, 100, '0 dB leaves the noise; 100 dB removes it'), hz('above', 'Affect frequencies above', 100, 10000, 'Lower ones are left alone'), num('attack', 'Attack speed', 1, 20, '', 'How fast noise is turned down', { step: 1, digits: 0 }), num('release', 'Release speed', 1, 20, '', 'How fast sound comes back', { step: 1, digits: 0 }), db('floor', 'Noise floor', -96, -40, 'Anything quieter counts as noise')],
  },
  'express-time-stretch': { name: 'ExpressFX Time Stretch', category: 'Special', description: `The Time Stretch of the ExpressFX set. An Audio Event FX only. ${BY}`, params: stretchDefs() },
  'studio-gate': {
    name: 'Studio Gate', category: 'Dynamics', description: `Lowers the sound by a range while it is below the threshold, held open a while, steered by a filtered copy of itself and looking a little ahead. ${BY}`,
    params: [...inOut(), db('threshold', 'Threshold', -90, 0, 'Sound below this is lowered'), db('range', 'Range', 0, 90, 'By how much; 90 dB is silence'), ms('attack', 'Attack', 0.05, 100, 'How fast it opens', { step: 0.01, digits: 2 }), ms('release', 'Release', 10, 2500, 'How fast it closes'), choice('hold', 'Hold', HOLDS, 'How long it stays open: 10, 50 or 150 ms'), bool('softKnee', 'Soft knee', 'Lowers it gradually over 12 dB below the threshold'),
      ms('lookAhead', 'Look ahead', 0, 5, 'How early it sees the sound, so a note\'s start is not cut', { step: 0.01, digits: 2 }), ...sideChain(), hz('highPass', 'Input high-pass', 0, 500, 'Removes what lies below from the sound itself; 0 is off')],
  },
  deesser: {
    name: 'DeEsser', category: 'Dynamics', description: `Turns a band of hissing "s" sounds down while it stands out from the rest. ${BY}`,
    params: [...inOut(), hz('frequency', 'Frequency', 2000, 12000, 'Where the hiss is'), db('reduction', 'Reduction', 0, 36, 'The most the band is lowered'), num('q', 'Filter Q', 0.1, 2, '', 'Higher is narrower', { step: 0.01, digits: 2 }), bool('listen', 'Listen', 'Plays the band alone')],
  },
  'studio-limiter': {
    name: 'Studio Limiter', category: 'Dynamics', description: `Holds the sound under its threshold, looking ahead, brings it back up, then pushes it into a clipper. ${BY}`,
    params: [db('input', 'Input', -24, 24, 'Level of the sound going in'), db('output', 'Output', -24, 0, 'The highest level of the result'), db('threshold', 'Threshold', -30, 0, 'The sound is held under this'), ms('release', 'Release', 1, 1000, 'How fast it lets go', { step: 0.1, digits: 1 }), db('clipGain', 'Clip gain', -12, 12, 'How hard the clipper is driven'), ms('attack', 'Attack', 1, 100, 'How far it looks ahead', { group: 'Tweak' }),
      pct('adaptive', 'Adaptive release', 'Lets go more slowly after long, hard passages', { group: 'Tweak', digits: 0 }), pct('peakRms', 'Peak vs. RMS', 'What it follows: 0 % the peaks, 100 % the power', { group: 'Tweak', digits: 0 }), bool('makeup', 'Auto makeup', 'Raises the threshold back to full scale', { group: 'Tweak' }), hz('lowCut', 'Input low cut', 0, 100, 'Removes what lies below from the sound; 0 is off', { group: 'Tweak', step: 1, digits: 0 }), hz('sideLowCut', 'Side chain low cut', 0, 500, 'Removes it from what steers the limiter; 0 is off', { group: 'Tweak' }), pct('shape', 'Clip shape', '0 % a soft curve, 100 % hard', { group: 'Tweak', digits: 0 })],
  },
  'tremolo-pan': {
    name: 'Tremolo/Pan', category: 'Modulation', description: `The level of each side follows a wave; with the phase at 100 % the sides take turns (an auto-pan). ${BY}`,
    params: [...inOut(), hz('rate', 'Rate', 0.2, 2850, 'How many waves a second', { step: 0.1, digits: 2 }), pct('shape', 'Shape', 'From a sine toward a square', { digits: 0 }), pct('phase', 'Phase', 'How far the right side runs behind: half a wave at 100 %', { digits: 0 }), pct('depth', 'Depth', 'How far the level moves', { digits: 0 }), ...syncDefs('', 'rate')],
    order: ['input', 'output', 'rate', 'shape', 'phase', 'depth', 'sync', 'note'], extra: syncDefaults(''),
  },
  'tube-stage': {
    name: 'Tube Stage', category: 'Distortion', description: `One or two tube amplifier stages driven by the gain, with a tone control before and after. ${BY}`,
    params: [...inOut(), num('preEq', 'Pre EQ', -1, 1, '', 'Above 0 takes lows away before the stages, below 0 adds them', { step: 0.01, digits: 2 }), db('drive', 'Drive', 0, 24, 'How hard the stages are driven'), num('postEq', 'Post EQ', -1, 1, '', 'Above 0 adds highs after the stages, below 0 takes them away', { step: 0.01, digits: 2 }), bool('oversample', 'Oversample', 'Works at twice the rate, with fewer false tones'), choice('stages', 'Stages', [['1', '1'], ['2', '2']], 'How many stages in a row'), choice('class', 'Class', [['a', 'A'], ['ab', 'AB']], 'AB bends the sound a little less')],
  },
  'vocal-strip': {
    name: 'Vocal Strip', category: 'Dynamics', description: `A voice's whole chain in one: a high-pass, a gate, a de-esser, a compressor and a tone control. ${BY}`,
    params: [...inOut(), hz('highPass', 'High-pass', 20, 500, 'Removes what lies below'), db('gate', 'Gate', -90, 0, 'Sound below this is lowered by 24 dB; −90 dB is off'), db('deesser', 'De-esser', 0, 36, 'The most the hiss is lowered'), db('compression', 'Compression', 0, 48, 'How far the voice is squeezed'), num('tone', 'Tone', -1, 1, '', 'Below 0 darker, above 0 brighter', { step: 0.01, digits: 2 }),
      hz('deessFreq', 'De-ess frequency', 4000, 12000, 'Where the hiss is', { group: 'Tweak' }), ms('attack', 'Compressor attack', 0.2, 10, 'How fast it follows rising sound', { group: 'Tweak' }), num('adaptive', 'Compressor adaptive release', 0, 10, '', 'Higher lets go more slowly', { step: 0.1, digits: 1, group: 'Tweak' }), bool('makeup', 'Compressor auto makeup', 'Gives back part of what it takes', { group: 'Tweak' })],
  },
  'studio-compressor': {
    name: 'Studio Compressor', category: 'Dynamics', description: `A compressor that listens to its own output, with three releases that follow the material, a parallel mix and a soft clip. ${BY}`,
    params: [pct('input', 'Input', 'Level of the sound going in (100 % is 0 dB)'), db('output', 'Output', -24, 24, 'Level of the result'), db('threshold', 'Threshold', -40, 0, 'Levels above this are reduced'), num('ratio', 'Ratio (x:1)', 1, 20, '', '1 changes nothing', { step: 0.1, digits: 1 }), ms('attack', 'Attack', 0.1, 100, 'How fast it follows rising sound', { step: 0.1, digits: 2 }), ms('release', 'Release', 10, 2000, 'How fast it follows falling sound'),
      num('adaptive', 'Adaptive release', 0, 10, '', 'Spreads the releases: short bursts let go fast, long passages slowly', { step: 0.1, digits: 1, group: 'Tweak' }), bool('makeup', 'Auto makeup', 'Gives back half of what full scale loses', { group: 'Tweak' }), bool('softClip', 'Soft clip', 'Rounds off what goes past full scale', { group: 'Tweak' }), pct('mix', 'Mix', 'Share of the compressed sound', { group: 'Tweak', digits: 0 }), ...sideChain()],
  },
  phaser: {
    name: 'Phaser', category: 'Modulation', description: `Notches that sweep through the sound: four, eight or twelve stages around a center frequency, fed back. ${BY}`,
    params: [choice('stages', 'Stages', [['4', '4'], ['8', '8'], ['12', '12']], 'More stages make more notches'), ...shares(), hz('rate', 'Rate', 0.01, 15, 'How many sweeps a second'), pct('depth', 'Depth', 'How far it sweeps', { digits: 0 }), pct('phase', 'Phase offset', 'How far the right side runs behind: half a sweep at 100 %', { digits: 0 }), pct('feedback', 'Feedback', 'How much goes round again', { digits: 0 }), hz('center', 'Center frequency', 50, 5000, 'The middle of the sweep'), pct('mix', 'Mix', 'Share of the phased sound', { digits: 0 })],
  },
  'chorus-flanger': {
    name: 'Chorus/Flanger', category: 'Modulation', description: `Three swinging voices a side: a chorus, a flanger or a wide ensemble. ${BY}`,
    params: [choice('mode', 'Mode', VOICES, 'How long the voices\' delays are and how far they swing'), ...shares(), hz('rate', 'Rate', 0.01, 15, 'How many swings a second'), pct('depth', 'Depth', 'How far the voices swing', { digits: 0 }), pct('phase', 'Phase offset', 'How far the right side runs behind: half a swing at 100 %', { digits: 0 }), pct('feedback', 'Feedback', 'How much goes round again', { digits: 0 }), hz('lowCut', 'Low cut', 20, 1000, 'Removes what lies below from the voices'), pct('mix', 'Mix', 'Share of the voices', { digits: 0 })],
  },
  'studio-reverb': {
    name: 'Studio Reverb', category: 'Ambience', description: `A plate, a room, a hall or a vintage plate made of diffusers and two loops that feed each other. ${BY}`,
    params: [choice('mode', 'Mode', ROOMS, 'The space'), ...shares(), pct('size', 'Size', 'How large the space is', { digits: 0 }), pct('time', 'Time', 'How long it rings', { digits: 0 }), pct('damping', 'Damping', 'How fast the highs fade', { digits: 0 }), pct('modulation', 'Modulation', 'How far the loops drift', { digits: 0 }), ms('predelay', 'Pre-delay', 0, 250, 'The time before the reverberation begins', { group: 'Tweak' }), pct('diffusion', 'Diffusion', 'How smoothly it begins', { min: 0.1, digits: 0, group: 'Tweak' }), hz('lowCut', 'Low cut', 50, 1000, 'Removes what lies below from the reverberation', { group: 'Tweak' }), pct('mix', 'Mix', 'Share of the reverberation', { digits: 0 })],
  },
  'stereo-delay': {
    name: 'Stereo Delay', category: 'Ambience', description: `A delay for each side, in milliseconds or notes of the project's tempo: digital, analog (darker, rounded off) or a bucket-brigade line with its own band, squeeze, drift and noise. ${BY}`,
    params: [choice('mode', 'Mode', DELAYS, 'What kind of line'), ...shares(), ms('left', 'Delay left', 13.9, 4108, 'The time between the left echoes', { step: 1, digits: 1 }), ms('right', 'Delay right', 13.9, 4108, 'The time between the right echoes', { step: 1, digits: 1 }), bool('sync', 'Tempo sync', 'Takes both times from the project\'s tempo (Project Properties, Ruler)'),
      ...(['left', 'right'] as const).map((s) => choice(`${s}Note`, `${s[0].toUpperCase()}${s.slice(1)} note`, NOTES.slice(0, 18).map((n) => [n.id, n.label] as const), 'Used while synced')),
      pct('feedback', 'Feedback', 'How much of each echo comes again', { digits: 0 }), pct('damping', 'Damping', 'How fast the highs fade', { digits: 0 }), hz('lowCut', 'Feedback low cut', 10, 1000, 'Removes what lies below from the echoes going round'), pct('mix', 'Mix', 'Share of the echoes', { digits: 0 }),
      num('stages', 'Stages', 1, 4, '', 'More stages make the line darker', { step: 1, digits: 0, group: 'Bucket brigade' }), num('compander', 'Compander', 0, 10, '', 'Squeezes the sound into the line and opens it after', { step: 0.1, digits: 1, group: 'Bucket brigade' }), pct('drift', 'Clock drift', 'How far the line\'s speed wanders', { group: 'Bucket brigade' }), db('noise', 'Noise', -100, -40, 'The line\'s own noise; −100 dB is none', { group: 'Bucket brigade' })],
  },
  'pitch-shift-2': {
    name: 'Pitch Shift', category: 'Pitch', description: 'VEGAS\'s Pitch Shift plug-in, on an audio event or on a whole audio track: transposes the sound at its place in the chain, either like a tape (faster and higher, slower and lower; the event keeps its length, and on a track each stretch of sound starts from its own beginning) or with Preserve duration, then put together from short pieces as VEGAS\'s stretch mode does (measured on a VEGAS render in mode A19). Separate from the event\'s own pitch (the Pitch entry here and in the event window).',
    params: [num('semitones', 'Semitones', -50, 50, 'st', '', { step: 1, digits: 0 }), num('cents', 'Cents', -100, 100, 'ct', '', { step: 0.1, digits: 1 }), num('accuracy', 'Accuracy', 1, 3, '', 'VEGAS\'s interpolation quality (1–3). SandBox always reads the sound with its band-limited filter; the value is kept', { step: 1, digits: 0, fixed: KEPT_FOR_VEGAS }),
      bool('antiAlias', 'Apply an anti-alias filter during pitch shift', 'Raised sound is band-limited either way in SandBox; kept for VEGAS projects', { fixed: KEPT_FOR_VEGAS }), bool('preserve', 'Preserve duration', 'On: the sound keeps its length. Off: it plays faster or slower like a tape, shorter or longer than before (the event keeps its length: silence after a shorter sound, the rest of a longer one cut)'),
      choice('mode', 'Stretch mode', STRETCH_MODES_026.map(([v, l]) => [v, l] as const), 'With Preserve duration: how long the pieces are that the sound is put together from')],
  },
  'time-stretch': { name: 'Time Stretch', category: 'Special', description: `Makes the sound longer or shorter without changing its pitch, in VEGAS's nineteen modes (how long the pieces are it is put together from). It moves what follows, so it is an Audio Event FX only; the event keeps its length. ${BY}`, params: stretchDefs() },
};

/** The controls of each kind in VEGAS's order; '' for one SandBox does not have. */
export const ORDER_026 = Object.fromEntries(AUDIO_KINDS_026.map((k) => [k, defs[k].order ?? defs[k].params.map((d) => d.id)])) as Record<AudioKind026, string[]>;

/** Values in VEGAS's order as this kind's settings: choices and notes by their place, switches as 0 or 1, a graph as its count and points. */
export function valuesOf(kind: AudioKind026, values: readonly number[]): Params {
  const out: Params = {};
  let i = 0;
  for (const id of ORDER_026[kind]) {
    const d = id ? defs[kind].params.find((p) => p.id === id)! : null;
    if (!d) { i++; continue; }
    if (d.type === 'curve') {
      const n = Math.max(0, Math.round(values[i] ?? 0));
      out[id] = values.slice(i + 1, i + 1 + 2 * n) as number[];
      i += 1 + 2 * n;
      continue;
    }
    const v = values[i++];
    if (v === undefined || !Number.isFinite(v)) continue;
    let value: ParamValue | undefined;
    if (d.type === 'bool') value = v >= 0.5;
    // Tube Stage counts its stages from 1.
    else if (d.type === 'choice') value = d.options[Math.round(v) - (kind === 'tube-stage' && id === 'stages' ? 1 : 0)]?.value;
    // VEGAS counts a tap's pan positive to the left.
    else value = kind === 'multi-tap-delay' && id.endsWith('pan') ? 0 - v : v;
    if (value !== undefined) out[id] = value;
  }
  return out;
}

const presetsOf = (kind: AudioKind026) => PRESETS_026[kind === 'express-noise-gate' ? 'noise-gate' : kind === 'express-time-stretch' ? 'time-stretch' : kind] ?? [];
/** Each kind's first preset holds VEGAS's defaults. ExpressFX Audio Restoration has no presets: its defaults are its controls'. */
const DEFAULTS: Partial<Record<AudioKind026, readonly number[]>> = { 'express-audio-restoration': [10, 12, 100, 10, 10, -60], 'pitch-shift-2': [0, 0, 2, 0, 0, 0] };
export const AUDIO_INFO_026 = Object.fromEntries(AUDIO_KINDS_026.map((k) => {
  const { extra, ...d } = defs[k];
  return [k, { ...d, order: ORDER_026[k], defaults: { ...extra, ...valuesOf(k, DEFAULTS[k] ?? presetsOf(k)[0][1]) } }];
})) as unknown as Record<AudioKind026, AudioInfo026>;
/** The factory presets after the defaults. */
const SHIFTS = [['Fifth down', -7, 0], ['Fifth up', 7, 0], ['Third down', -4, 0], ['Third up', 4, 0], ['Octave up, same length', 12, 1]] as const;
export const AUDIO_PRESETS_026 = Object.fromEntries(AUDIO_KINDS_026.map((k) => [k, k === 'pitch-shift-2' ? SHIFTS.map(([name, semitones, preserve]) => ({ name, params: { semitones, ...(preserve ? { preserve: true } : {}) } })) : presetsOf(k).slice(1).map(([name, v]) => ({ name, params: valuesOf(k, v) }))])) as Record<AudioKind026, { name: string; params: Params }[]>;
