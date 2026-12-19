/**
 * Native plug-in identities: what each VEGAS effect, audio plug-in and
 * generator found in projects is, how sure SandBox is of that, and which
 * SandBox component (if any) carries it.
 *
 * Identity sources, strongest first:
 * - the file itself: OFX plug-in ids (`com.sonycreativesoftware:hsladjust`),
 *   audio plug-in names in chains, generator names in media entries;
 * - BananaV's tables (class GUIDs of VEGAS's DirectX audio plug-ins; noted
 *   `bananav`), which the file's own names confirm wherever both exist;
 * - public plug-in lists (`list`), for names only: settings of those classes
 *   are not interpreted unless noted. Two lists are used: a VEGAS missing-plug-in
 *   list posted publicly (names next to class GUIDs and an "isOFX: False" flag,
 *   as VEGAS reports them; 0.2.2), and the VegTips Video FX list (0.2.3;
 *   github.com/zzzzzz9125/VegTips, MIT, `public/csv/videofx.csv` at commit
 *   6da4dc89f564e39a1521ced5fda3de37fd990080: name, group and UID of the Video
 *   FX of a VEGAS installation). VegTips confirms every name the first list gave
 *   and adds the classes marked below. It does not list the legacy Linear Blur
 *   and Invert classes or the Flippy compositor class;
 * - inference (`inferred`): a legacy class whose preset names and settings
 *   layout point to one effect. Inferred identities are reported as such
 *   until a VEGAS diagnostic or a controlled test confirms them.
 *
 * Preset names alone never establish an identity: an unidentified class is
 * listed with its presets as hints only.
 *
 * 0.2.4: `host` marks what the owner's VEGAS Pro 18 (build 482) itself reported
 * through the read-only inventory script (`tools/vegas/`, run 2026-12-07 on THE
 * EPICNESS OF FLIPPY): plug-in names, unique ids and classes of the installation,
 * and the open project's tracks with their compositing modes.
 */

import type { CompositeMode } from '../compositing.ts';
import type { CompositorKind } from '../compositors.ts';
import { guidAt } from './riff.ts';
import type { SandboxVideoKind } from './nativeFx.ts';
import { LEGACY_FX, legacyKind } from './legacyFx.ts';

export type IdentitySource = 'file' | 'host' | 'bananav' | 'list' | 'inferred' | 'unknown';

export interface VideoFxIdentity {
  name: string;
  source: IdentitySource;
  /** SandBox's component and how the native parameters map to it (`nativeFx.ts`). */
  sandbox?: SandboxVideoKind;
  /** Why an inferred identity is believed, for the report. */
  evidence?: string;
}

/** An id of VEGAS's own OFX plug-ins: Sony's or VEGAS Creative Software's prefix, or a bare name; captures the short name. */
const VEGAS_OFX = /^(?:svfx:)?(?:com\.(?:sonycreativesoftware|vegascreativesoftware):)?([a-z0-9_]+)$/i;

/** OFX plug-ins seen in VEGAS projects (ids as the file writes them, without the vendor prefix of older/newer releases). */
const OFX: Record<string, VideoFxIdentity> = {
  hsladjust: { name: 'HSL Adjust', source: 'file', sandbox: 'hsl' },
  invert: { name: 'Invert', source: 'file', sandbox: 'invert' },
  colorcurves: { name: 'Color Curves', source: 'file', sandbox: 'color-curves' },
  convolutionkernel: { name: 'Convolution Kernel', source: 'file', sandbox: 'convolution' },
  mirror: { name: 'Mirror', source: 'file', sandbox: 'mirror' },
  spherize: { name: 'Spherize', source: 'file', sandbox: 'spherize-2' },
  bumpmapfilter: { name: 'Bump Map', source: 'file', sandbox: 'bump-map-2' },
  gaussianblur: { name: 'Gaussian Blur', source: 'file', sandbox: 'gaussian-blur' },
  // 0.2.4: the parameter names, types and choice lists of these are VEGAS Pro 18's own (the owner's
  // inventory of the Flippy project lists them); radialpixelate, pixelate, glow, colorcorrectorsecondary
  // and sepia are from the corpus's files only. Units SandBox cannot confirm are reported per mapping.
  cookiecutter: { name: 'Cookie Cutter', source: 'host', sandbox: 'cookie-cutter-2' },
  radialpixelate: { name: 'Radial Pixelate', source: 'file', sandbox: 'radial-pixelate' },
  linearblur: { name: 'Linear Blur', source: 'file', sandbox: 'linear-blur' },
  unsharpmask: { name: 'Unsharp Mask', source: 'host', sandbox: 'unsharp-mask-2' },
  // 0.2.5: SandBox's Starburst has VEGAS's controls (0.2.4's did not, and its record was only kept).
  starburstvelvetmatter: { name: 'Starburst', source: 'host', sandbox: 'starburst-2' },
  lensflare: { name: 'Lens Flare', source: 'host', sandbox: 'lens-flare-2' },
  pixelate: { name: 'Pixelate', source: 'file', sandbox: 'pixelate' },
  glow: { name: 'Glow', source: 'file', sandbox: 'glow' },
  colorcorrectorsecondary: { name: 'Secondary Color Corrector', source: 'file', sandbox: 'color-corrector-secondary-2' },
  sepia: { name: 'Sepia', source: 'file', sandbox: 'sepia' },
  border: { name: 'Border', source: 'host', sandbox: 'border-2' },
  newsprint: { name: 'Newsprint', source: 'host', sandbox: 'newsprint-2' },
  // 0.2.5: ids as VEGAS Pro 18 lists them. Picture in Picture's parameters are the file's (New MAD VEG 3
  // Remake, VEGAS Pro 15); the others' have not been seen in a project: they are read by the names the file
  // gives them, and only when those are this effect's controls (nativeFx.ts, `NAMED`).
  pictureinpicture: { name: 'Picture in Picture', source: 'file', sandbox: 'picture-in-picture' },
  crop: { name: 'Crop', source: 'host', sandbox: 'crop' },
  levels: { name: 'Levels', source: 'host', sandbox: 'levels-2' },
  brightnessandcontrast: { name: 'Brightness and Contrast', source: 'host', sandbox: 'brightness-contrast' },
  chromakeyer: { name: 'Chroma Keyer', source: 'host', sandbox: 'chroma-keyer-2' },
  channelblend: { name: 'Channel Blend', source: 'host', sandbox: 'channel-blend' },
  blackandwhite: { name: 'Black and White', source: 'host', sandbox: 'black-white' },
  chromablur: { name: 'Chroma Blur', source: 'host', sandbox: 'chroma-blur' },
  sharpen: { name: 'Sharpen', source: 'host', sandbox: 'sharpen-2' },
  radialblur: { name: 'Radial Blur', source: 'host', sandbox: 'radial-blur' },
  // Its wheels are stored in a way no project here shows: identified, kept.
  colorcorrector: { name: 'Color Corrector', source: 'host', sandbox: 'color-corrector-2' },
  vignette: { name: 'Vignette', source: 'file' },
  // 0.2.7: no project here has either, so their plug-in names are inferred from the names VEGAS shows;
  // their settings are read by the names BananaV gives them.
  scenerotation: { name: 'Scene Rotation', source: 'inferred', sandbox: 'scene-rotation' },
  dualfisheyestitching: { name: 'Dual Fish Eye Stitching', source: 'inferred', sandbox: 'stitching' },
  // 0.2.6: ids as VEGAS Pro 18 lists them (the owner's inventory). No project here holds one, so their
  // parameters are read by the names VEGAS shows (nativeFx.ts, `NAMED`), and only when all of them fit.
  addnoise: { name: 'Add Noise', source: 'host', sandbox: 'add-noise' },
  autolooks: { name: 'AutoLooks', source: 'host' },
  blackbarfill: { name: 'Black Bar Fill', source: 'host', sandbox: 'black-bar-fill' },
  blackrestore: { name: 'Black Restore', source: 'host', sandbox: 'black-restore' },
  broadcastcolors: { name: 'Broadcast Colors', source: 'host', sandbox: 'broadcast-colors' },
  bzmasking: { name: 'Bézier Masking', source: 'host' },
  colorbalance: { name: 'Color Balance', source: 'host', sandbox: 'color-balance' },
  colorgrading: { name: 'Color Grading', source: 'host' },
  colormatch: { name: 'Color Match', source: 'host' },
  defocusvelvetmatter: { name: 'Defocus', source: 'host', sandbox: 'defocus' },
  filllightvelvetmatter: { name: 'Fill Light', source: 'host', sandbox: 'fill-light' },
  labadjust: { name: 'LAB Adjust', source: 'host', sandbox: 'lab-adjust' },
  layerdimensionality: { name: 'Layer Dimensionality', source: 'host' },
  lutfilter: { name: 'LUT Filter', source: 'host' },
  maskgenerator: { name: 'Mask Generator', source: 'host', sandbox: 'mask-generator' },
  median: { name: 'Median', source: 'host', sandbox: 'median' },
  minandmax: { name: 'Min and Max', source: 'host', sandbox: 'min-max' },
  quickblur: { name: 'Quick Blur', source: 'host', sandbox: 'quick-blur' },
  saturationadjust: { name: 'Saturation Adjust', source: 'host', sandbox: 'saturation-adjust' },
  smart_upscale: { name: 'Smart Upscale', source: 'host' },
  smart_zoom: { name: 'Smart Zoom', source: 'host' },
  timecode: { name: 'Timecode', source: 'host', sandbox: 'timecode' },
  whitebalance: { name: 'White Balance', source: 'host', sandbox: 'white-balance' },
};

/** Legacy (non-OFX) video plug-in classes, by GUID. */
const NATIVE_VIDEO: Record<string, VideoFxIdentity> = {
  'C3062BE7-E69D-11D1-9AA9-00A0C99B12C5': {
    name: 'Invert (legacy)', source: 'host', sandbox: 'invert',
    evidence: 'preset "100% Inversion"; its settings are one 64-bit number in 0–1 (1 for that preset); VEGAS Pro 18 reports the 87 instances of the Flippy project as its OFX Invert, Blend amount 1 (0.2.4), and draws 57 events that have nothing else as SandBox\'s Invert does (28 dB, H.264 noise included; 0.2.6)',
  },
  '8DBE8301-D9A5-4FD5-8901-1D8BF4D3A6C0': {
    name: 'Linear Blur (legacy)', source: 'inferred', sandbox: 'linear-blur',
    evidence: 'its settings are two 64-bit numbers, read as Angle (degrees) and Amount (0–1) in the order of the OFX Linear Blur; the values seen (0, and 0.05–0.1 animated to 0) fit them',
  },
  // Names from the public VEGAS plug-in list (vegascreativesoftware.info forum, "Plugin Missing - Common Numbering System?").
  // 0.2.4: 'host' where VEGAS Pro 18 (the owner's inventory) lists the class under its own GUID.
  // 0.2.5: the layouts of Deform, Swirl, Pinch/Punch, Film Effects, Light Rays, TV Simulator, Gradient Map,
  // Soft Contrast, Threshold, Wave and Newsprint are read (legacyFx.ts); the other classes here are kept.
  'F4205AB4-E8C1-468F-9AD2-4FEB8DF04538': { name: 'Deform (legacy)', source: 'host' },
  'B3A8C4CF-E5AD-4B2F-A603-2F0FCB3B546E': { name: 'Swirl (legacy)', source: 'host' },
  'C8E20570-4059-4EDF-9CAE-EEF966DF3B19': { name: 'Pinch/Punch (legacy)', source: 'list' },
  'D9A65BA3-0D06-11D2-9AAC-00A0C99B12C5': { name: 'Film Effects (legacy)', source: 'list' },
  '1EF9E213-8361-48F6-9911-7221ED1DBC4A': { name: 'Light Rays (legacy)', source: 'host' },
  'B892D510-9487-4022-B261-738123B55E47': { name: 'TV Simulator (legacy)', source: 'host' },
  '300F2F5F-D7C7-48BE-B796-90FC740B654E': { name: 'Gradient Map (legacy)', source: 'host' },
  '0065ED0E-1232-42BF-A455-133867EE9A4A': { name: 'Soft Contrast (legacy)', source: 'host' },
  '929DBBC0-641E-4887-BB4E-1A0CC2697101': { name: 'Rays (legacy)', source: 'list' },
  '56122D6B-4FD1-481A-8700-3F79603E2D1C': { name: 'Glint (legacy)', source: 'list' },
  'B78CBE2C-9292-4C7C-9682-5D8A71CC984B': { name: 'Film Grain (legacy)', source: 'list' },
  // Names from the VegTips Video FX list (0.2.3; see above). VEGAS's own legacy (DXT) classes:
  'C3062BE8-E69D-11D1-9AA9-00A0C99B12C5': { name: 'Threshold (legacy)', source: 'host' },
  'EC1A2314-0C38-11D2-9AAC-00A0C99B12C5': { name: 'Wave (legacy)', source: 'host' },
  // VEGAS Pro 18 reports the Flippy project's one instance as its OFX Border (Beveled, Size 1, Angle 240), and the
  // record holds exactly those: a 32-bit type (1, Beveled in the OFX order), then 32-bit floats size 1.0,
  // angle 240.0 and four color components. Read so (nativeFx.ts); the color's component order is inferred.
  '7F6B9FB2-61D8-4D24-999B-405396B27769': {
    name: 'Border (legacy)', source: 'host', sandbox: 'border-2',
    evidence: 'VEGAS Pro 18 reports the instance as its OFX Border with Type Beveled, Size 1, Angle 240; the record stores 1, 1.0 and 240.0 in that order, then four color floats',
  },
  // VEGAS Pro 18 reports the Flippy project's 21 records of this class as 21 Newsprint (OFX) instances, and its
  // representative's Dot size 0.254 is exactly the first record's leading 64-bit number; every record stores
  // type 0, which VEGAS reports as Monochrome (0.2.4 research, read since 0.2.5).
  'F32240A5-0996-475C-973A-BFCCF166E472': { name: 'Newsprint (legacy)', source: 'host' },
  'BA0529A7-3E80-4383-89D0-608A403E19DA': { name: 'Chroma Blur (legacy)', source: 'list' },
  // Listed as a custom compositing plug-in (Composite Mode FX), not a Video FX.
  'A0EA25A6-851F-481D-ABE4-9359422497C2': { name: 'Displacement Map (legacy compositor)', source: 'list' },
  '784AC605-39D0-4AA0-9CEF-1BD943BA4442': { name: 'Height Map (legacy compositor)', source: 'list' },
  // NewBlue's legacy (DXT) plug-ins, which older VEGAS releases bundled (group "NewBlue DXT").
  '11C9191D-D44C-4FE9-85BB-3FE627BB4661': { name: 'NewBlue Motion Blur (legacy)', source: 'host' },
  'DBB1EF99-3DEB-4BBA-8461-A4226CACB4C5': { name: 'NewBlue Dream Glow (legacy)', source: 'host' },
  '26367F65-7462-453A-B16F-F3A90E9D5969': { name: 'NewBlue Zoom Blur (legacy)', source: 'host' },
  '65D82D1B-0629-4A62-8EB5-BBEA16D56FB2': { name: 'NewBlue Film Camera (legacy)', source: 'host' },
  'ECCD97FA-0799-4982-9EF1-0C0EC7C58A23': { name: 'NewBlue Warp (legacy)', source: 'host' },
  'B0BE237A-5B9F-4F9E-8660-0B5B2F0F5039': { name: 'NewBlue Spin Blur (legacy)', source: 'host' },
  'A5D0E7A3-E80B-42DC-ABCC-43D7EA0BE402': { name: 'NewBlue Film Pro (legacy)', source: 'host' },
  '58FA9B1F-2C60-4CDF-B68F-1DA10F18E199': { name: 'NewBlue Earthquake (legacy)', source: 'host' },
  'CED66F98-947B-4616-95BF-1EF3D4A6A906': { name: 'NewBlue Wiggle (legacy)', source: 'list' },
  '0ABA150B-7B80-4FE6-945D-5F7A74D2BC48': { name: 'NewBlue Film Damage (legacy)', source: 'host' },
  'C6001E1F-0DBF-456B-A844-E17EFD873B67': { name: 'NewBlue Ripple (legacy)', source: 'host' },
  'EF36937C-ED89-4587-A052-A51F966DA593': { name: 'NewBlue Shear Energy (legacy)', source: 'host' },
};

export function videoFxIdentity(layout: string, plugin: string): VideoFxIdentity {
  if (layout === 'ofx') {
    // VEGAS's own OFX plug-ins: Sony's prefix (the corpus) and VEGAS Creative Software's (VEGAS Pro 18),
    // optionally after "Svfx:", or a bare name. Other vendors' plug-ins of the same short name are not VEGAS's.
    const m = VEGAS_OFX.exec(plugin.replace(/^\{|\}$/g, ''));
    return (m && OFX[m[1].toLowerCase()]) || { name: plugin, source: 'unknown' };
  }
  const g = plugin.toUpperCase();
  const ident = NATIVE_VIDEO[g] ?? { name: `Unidentified video plug-in {${plugin}}`, source: 'unknown' };
  // 0.2.5: legacy classes whose records are read (legacyFx.ts), with what the reading rests on.
  const kind = legacyKind(g);
  return kind ? { ...ident, sandbox: kind, evidence: LEGACY_FX[g].basis } : ident;
}

/**
 * Custom compositing (track mode 0xFFFFFFFF): the compositor class a video track
 * block names, and the built-in mode it composites as where that is established.
 */
export interface CompositorIdentity {
  name: string;
  source: IdentitySource;
  /** The SandBox compositing mode the class composites as. */
  mode?: CompositeMode;
  /**
   * The SandBox custom compositor of the same kind (0.2.4). Not applied on import while the
   * class's settings layout is not established (`settingsKnown`): SandBox never guesses them.
   */
  compositor?: CompositorKind;
  settingsKnown?: boolean;
  evidence?: string;
}

const CUSTOM_COMPOSITORS: Record<string, CompositorIdentity> = {
  // 0.2.4: THE EPICNESS OF FLIPPY stores this class (and no settings) on four of its five
  // video tracks (mode 0xFFFFFFFF, level 1.0); VEGAS Pro 18 reports exactly those four tracks,
  // in the same order with the same event counts, as Difference (the fifth, mode 4, as Source
  // Alpha). What plug-in wrote the class in older VEGAS is not established.
  'C8C5F00A-EA00-429D-8611-9B07E90692D1': {
    name: 'Difference (custom compositor class)', source: 'host', mode: 'difference',
    evidence: 'VEGAS Pro 18 reports tracks that store this class as Difference',
  },
  // 0.2.4: VEGAS's legacy compositor plug-ins named by the VegTips list (names only). Their settings
  // layouts are not established (one Displacement Map record, in a Track FX chain of
  // CoolVEGReplace, is the corpus's only sample), so SandBox's compositors are not applied for them.
  'A0EA25A6-851F-481D-ABE4-9359422497C2': { name: 'Displacement Map (legacy compositor)', source: 'list', compositor: 'displacement-map' },
  '784AC605-39D0-4AA0-9CEF-1BD943BA4442': { name: 'Height Map (legacy compositor)', source: 'list', compositor: 'height-map' },
};

export function compositorIdentity(plugin: string): CompositorIdentity | null {
  return CUSTOM_COMPOSITORS[plugin.toUpperCase()] ?? null;
}

/** VEGAS's DirectX audio plug-ins by class (BananaV's table); the file's own name is preferred for display. */
const AUDIO: Record<string, string> = {
  'EE38CA88-D78E-4BFB-B05E-577892730C83': 'Volume',
  'EB6213DB-08FF-4510-9F8D-3058B0ECE4C6': 'Pan',
  '0000000C-0F56-11D2-9887-00A0C969725B': 'ExpressFX Audio Restoration',
  'FDB0D300-6F82-11D0-AEBC-00A0C9053912': 'Amplitude Modulation',
  '28D9F1E0-6ECC-11D0-AEBC-00A0C9053912': 'Chorus',
  '39224540-6F92-11D0-AEBC-00A0C9053912': 'Distortion',
  '260DF3E1-AC77-11D2-9E93-00C04F68BE44': 'Dither',
  '00000005-0F56-11D2-9887-00A0C969725B': 'ExpressFX Amplitude Modulation',
  '00000000-0F56-11D2-9887-00A0C969725B': 'ExpressFX Chorus',
  '00000001-0F56-11D2-9887-00A0C969725B': 'ExpressFX Delay',
  '00000002-0F56-11D2-9887-00A0C969725B': 'ExpressFX Distortion',
  '00000008-0F56-11D2-9887-00A0C969725B': 'ExpressFX Dynamics',
  '00000003-0F56-11D2-9887-00A0C969725B': 'ExpressFX Equalization',
  '00000004-0F56-11D2-9887-00A0C969725B': 'ExpressFX Flange/Wah-Wah',
  '00000009-0F56-11D2-9887-00A0C969725B': 'ExpressFX Graphic EQ',
  '0000000A-0F56-11D2-9887-00A0C969725B': 'ExpressFX Noise Gate',
  '00000006-0F56-11D2-9887-00A0C969725B': 'ExpressFX Reverb',
  '00000007-0F56-11D2-9887-00A0C969725B': 'ExpressFX Stutter',
  '0000000B-0F56-11D2-9887-00A0C969725B': 'ExpressFX Time Stretch',
  'F09F6980-7845-11D0-AEBC-00A0C9053912': 'Flange/Wah-wah',
  '3F901A20-79BE-11D0-AEBC-00A0C9053912': 'Gapper/Snipper',
  'F3B8E880-B4E0-11D0-AEBC-00A0C9053912': 'Graphic Dynamics',
  '8B7226EE-4584-11D1-B4CB-00A0C9270A10': 'Graphic EQ',
  '026D0AA0-9BB9-11D0-AEBC-00A0C9053912': 'Multi-Band Dynamics',
  '7298A3E0-78EE-11D0-AEBC-00A0C9053912': 'Multi-Tap Delay',
  'B97C0F23-196D-11D1-B99B-00A0C9053912': 'Noise Gate',
  'D616F3E0-D622-11CE-AAC5-0020AF0B99A3': 'Paragraphic EQ',
  'A8448720-96FD-11D0-AEBC-00A0C9053912': 'Parametric EQ',
  'ED1B4100-93BE-11D0-AEBC-00A0C9053912': 'Pitch Shift',
  'A6A78627-D619-48BF-AD26-0C6B44B5C7D8': 'Resonant Filter',
  '607682E0-6E21-11D0-AEBC-00A0C9053912': 'Reverb',
  '54F29260-79B1-11D0-AEBC-00A0C9053912': 'Simple Delay',
  '9E3E4540-8339-11D0-AEBC-00A0C9053912': 'Smooth/Enhance',
  'B97C0F22-196D-11D1-B99B-00A0C9053912': 'Time Stretch',
  '23C9F225-40EC-11D2-9D36-00C04F8EDC1E': 'Track Compressor',
  '8CB69A0A-10E8-11D2-9B89-00104B8D13C2': 'Track EQ',
  '869419DD-501F-11D3-8CDC-00C04F6B8E4C': 'Track Noise Gate',
  '8010C341-6D4C-4390-B828-E4D246C3DDB2': 'Wave Hammer Surround',
  'D6802BA0-A056-11D0-AEBC-00A0C9053912': 'Vibrato',
  // 0.2.6: the studio set (BananaV's table).
  '4D583231-8A7A-478E-024A-0007E95D36FA': 'Chorus/Flanger',
  '4D583237-3C15-7005-024A-0007E95D36FA': 'Studio Compressor',
  '4D583238-1767-B5FF-024A-0007E95D36FA': 'DeEsser',
  '4D583239-72C1-E1B5-024A-0007E95D36FA': 'Studio Gate',
  '4D583241-CEE4-D900-024A-0007E95D36FA': 'Studio Limiter',
  '4D583232-8725-70EB-024A-0007E95D36FA': 'Phaser',
  '4D583233-BDF1-E94D-024A-0007E95D36FA': 'Studio Reverb',
  '4D583234-D195-D4C0-024A-0007E95D36FA': 'Stereo Delay',
  '4D583332-97F3-37C3-024A-0007E95D36FA': 'Tremolo/Pan',
  '4D583242-9D12-E479-024A-0007E95D36FA': 'Tube Stage',
  '4D583330-F3CB-88E9-024A-0007E95D36FA': 'Vocal Strip',
};

/** Every audio plug-in class with a name. */
export const NATIVE_AUDIO_CLASSES: readonly string[] = Object.keys(AUDIO);

/** VEGAS adds these three to every audio track; at their defaults they are meant to leave the sound as it is. */
export const DEFAULT_TRACK_AUDIO_FX = new Set(['23C9F225-40EC-11D2-9D36-00C04F8EDC1E', '8CB69A0A-10E8-11D2-9B89-00104B8D13C2', '869419DD-501F-11D3-8CDC-00C04F6B8E4C']);

/** Audio plug-ins whose class ids appear in a record SandBox does not read whole (0.2.5: the Master Bus's). */
export function audioClassesIn(b: Uint8Array): string[] {
  const out: string[] = [];
  for (let at = 0; at + 16 <= b.length; at += 2) { const name = AUDIO[guidAt(b, at)]; if (name && !out.includes(name)) { out.push(name); at += 14; } }
  return out;
}

export function audioFxName(plugin: string, fileName: string): string {
  const known = AUDIO[plugin.toUpperCase()];
  const name = fileName.trim();
  return name || (known ? known : `Unidentified audio plug-in {${plugin}}`);
}

export interface GeneratorIdentity {
  name: string;
  sandbox?: 'solid-color' | 'text' | 'test-pattern' | 'noise-texture' | 'color-gradient' | 'checkerboard';
}

/** Generators by class; names come from the media entries of the corpus files themselves. */
const GENERATORS: Record<string, GeneratorIdentity> = {
  'D9DD0DFC-274F-45A7-B874-3D2BCFA61FE9': { name: 'Solid Color', sandbox: 'solid-color' },
  '0FE8789D-0C47-442A-AFB0-0DAF97669317': { name: 'Text', sandbox: 'text' },
  'C55DDAF9-B236-11D2-BAD4-00C04F8EDC09': { name: 'Test Pattern', sandbox: 'test-pattern' },
};

/**
 * Test Pattern's stored pattern number (0.2.4): the generator's settings are one 32-bit number.
 * Established for one value only: 5 on all three Test Pattern media of CoolVEGReplace, each
 * saved with VEGAS's preset "Gradient". Other numbers are not mapped (the order of VEGAS's
 * patterns is not its preset list's: Gradient is the ninth preset).
 */
const TEST_PATTERN_NUMBERS: Record<number, string> = { 5: 'gradient' };

/** The SandBox pattern of a native Test Pattern's settings, or null when not established. */
export function testPatternOf(data: Uint8Array | undefined): { pattern: string; value: number } | null {
  if (!data || data.length !== 4) return null;
  const value = new DataView(data.buffer, data.byteOffset, 4).getInt32(0, true);
  const pattern = TEST_PATTERN_NUMBERS[value];
  return pattern ? { pattern, value } : null;
}

/** VEGAS's OFX generators (0.2.5), by short name and only from VEGAS's own vendors. */
const OFX_GENERATORS: Record<string, GeneratorIdentity> = {
  solidcolor: { name: 'Solid Color', sandbox: 'solid-color' },
  testpattern: { name: 'Test Pattern', sandbox: 'test-pattern' },
  // 0.2.7: in no project here; read by the names BananaV's panels give their settings, and only where those fit (generated.ts).
  noisetexture: { name: 'Noise Texture', sandbox: 'noise-texture' },
  colorgradient: { name: 'Color Gradient', sandbox: 'color-gradient' },
  checkerboard: { name: 'Checkerboard', sandbox: 'checkerboard' },
};

export function generatorIdentity(plugin: string, fileName: string): GeneratorIdentity {
  const m = VEGAS_OFX.exec(plugin.replace(/^\{|\}$/g, ''));
  const g = GENERATORS[plugin.toUpperCase()] ?? (m && OFX_GENERATORS[m[1].toLowerCase()]);
  return g ? { ...g, name: fileName.trim() || g.name } : { name: fileName.trim() || `Unidentified generator {${plugin}}` };
}
