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
 */

export type IdentitySource = 'file' | 'bananav' | 'list' | 'inferred' | 'unknown';

export interface VideoFxIdentity {
  name: string;
  source: IdentitySource;
  /** SandBox's component and how the native parameters map to it (`nativeFx.ts`). */
  sandbox?: 'hsl' | 'invert' | 'color-curves' | 'convolution' | 'mirror' | 'spherize' | 'bump-map' | 'gaussian-blur' | 'linear-blur';
  /** Why an inferred identity is believed, for the report. */
  evidence?: string;
}

/** OFX plug-ins seen in VEGAS projects (ids as the file writes them, without the vendor prefix of older/newer releases). */
const OFX: Record<string, VideoFxIdentity> = {
  hsladjust: { name: 'HSL Adjust', source: 'file', sandbox: 'hsl' },
  invert: { name: 'Invert', source: 'file', sandbox: 'invert' },
  colorcurves: { name: 'Color Curves', source: 'file', sandbox: 'color-curves' },
  convolutionkernel: { name: 'Convolution Kernel', source: 'file', sandbox: 'convolution' },
  mirror: { name: 'Mirror', source: 'file', sandbox: 'mirror' },
  spherize: { name: 'Spherize', source: 'file', sandbox: 'spherize' },
  bumpmapfilter: { name: 'Bump Map', source: 'file', sandbox: 'bump-map' },
  gaussianblur: { name: 'Gaussian Blur', source: 'file', sandbox: 'gaussian-blur' },
  cookiecutter: { name: 'Cookie Cutter', source: 'file' },
  radialpixelate: { name: 'Radial Pixelate', source: 'file' },
  linearblur: { name: 'Linear Blur', source: 'file', sandbox: 'linear-blur' },
  unsharpmask: { name: 'Unsharp Mask', source: 'file' },
  starburstvelvetmatter: { name: 'Starburst', source: 'file' },
  lensflare: { name: 'Lens Flare', source: 'file' },
  pixelate: { name: 'Pixelate', source: 'file' },
  glow: { name: 'Glow', source: 'file' },
  colorcorrectorsecondary: { name: 'Secondary Color Corrector', source: 'file' },
  sepia: { name: 'Sepia', source: 'file' },
  vignette: { name: 'Vignette', source: 'file' },
};

/** Legacy (non-OFX) video plug-in classes, by GUID. */
const NATIVE_VIDEO: Record<string, VideoFxIdentity> = {
  'C3062BE7-E69D-11D1-9AA9-00A0C99B12C5': {
    name: 'Invert (legacy)', source: 'inferred', sandbox: 'invert',
    evidence: 'preset "100% Inversion"; its settings are one 64-bit number in 0–1 (1 for that preset)',
  },
  '8DBE8301-D9A5-4FD5-8901-1D8BF4D3A6C0': {
    name: 'Linear Blur (legacy)', source: 'inferred', sandbox: 'linear-blur',
    evidence: 'its settings are two 64-bit numbers, read as Angle (degrees) and Amount (0–1) in the order of the OFX Linear Blur; the values seen (0, and 0.05–0.1 animated to 0) fit them',
  },
  // Names from the public VEGAS plug-in list (vegascreativesoftware.info forum, "Plugin Missing - Common Numbering System?").
  'F4205AB4-E8C1-468F-9AD2-4FEB8DF04538': { name: 'Deform (legacy)', source: 'list' },
  'B3A8C4CF-E5AD-4B2F-A603-2F0FCB3B546E': { name: 'Swirl (legacy)', source: 'list' },
  'C8E20570-4059-4EDF-9CAE-EEF966DF3B19': { name: 'Pinch/Punch (legacy)', source: 'list' },
  'D9A65BA3-0D06-11D2-9AAC-00A0C99B12C5': { name: 'Film Effects (legacy)', source: 'list' },
  '1EF9E213-8361-48F6-9911-7221ED1DBC4A': { name: 'Light Rays (legacy)', source: 'list' },
  'B892D510-9487-4022-B261-738123B55E47': { name: 'TV Simulator (legacy)', source: 'list' },
  '300F2F5F-D7C7-48BE-B796-90FC740B654E': { name: 'Gradient Map (legacy)', source: 'list' },
  '0065ED0E-1232-42BF-A455-133867EE9A4A': { name: 'Soft Contrast (legacy)', source: 'list' },
  '929DBBC0-641E-4887-BB4E-1A0CC2697101': { name: 'Rays (legacy)', source: 'list' },
  '56122D6B-4FD1-481A-8700-3F79603E2D1C': { name: 'Glint (legacy)', source: 'list' },
  'B78CBE2C-9292-4C7C-9682-5D8A71CC984B': { name: 'Film Grain (legacy)', source: 'list' },
  // Names from the VegTips Video FX list (0.2.3; see above). VEGAS's own legacy (DXT) classes:
  'C3062BE8-E69D-11D1-9AA9-00A0C99B12C5': { name: 'Threshold (legacy)', source: 'list' },
  'EC1A2314-0C38-11D2-9AAC-00A0C99B12C5': { name: 'Wave (legacy)', source: 'list' },
  '7F6B9FB2-61D8-4D24-999B-405396B27769': { name: 'Border (legacy)', source: 'list' },
  'BA0529A7-3E80-4383-89D0-608A403E19DA': { name: 'Chroma Blur (legacy)', source: 'list' },
  // Listed as a custom compositing plug-in (Composite Mode FX), not a Video FX.
  'A0EA25A6-851F-481D-ABE4-9359422497C2': { name: 'Displacement Map (legacy compositor)', source: 'list' },
  '784AC605-39D0-4AA0-9CEF-1BD943BA4442': { name: 'Height Map (legacy compositor)', source: 'list' },
  // NewBlue's legacy (DXT) plug-ins, which older VEGAS releases bundled (group "NewBlue DXT").
  '11C9191D-D44C-4FE9-85BB-3FE627BB4661': { name: 'NewBlue Motion Blur (legacy)', source: 'list' },
  'DBB1EF99-3DEB-4BBA-8461-A4226CACB4C5': { name: 'NewBlue Dream Glow (legacy)', source: 'list' },
  '26367F65-7462-453A-B16F-F3A90E9D5969': { name: 'NewBlue Zoom Blur (legacy)', source: 'list' },
  '65D82D1B-0629-4A62-8EB5-BBEA16D56FB2': { name: 'NewBlue Film Camera (legacy)', source: 'list' },
  'ECCD97FA-0799-4982-9EF1-0C0EC7C58A23': { name: 'NewBlue Warp (legacy)', source: 'list' },
  'B0BE237A-5B9F-4F9E-8660-0B5B2F0F5039': { name: 'NewBlue Spin Blur (legacy)', source: 'list' },
  'A5D0E7A3-E80B-42DC-ABCC-43D7EA0BE402': { name: 'NewBlue Film Pro (legacy)', source: 'list' },
  '58FA9B1F-2C60-4CDF-B68F-1DA10F18E199': { name: 'NewBlue Earthquake (legacy)', source: 'list' },
  'CED66F98-947B-4616-95BF-1EF3D4A6A906': { name: 'NewBlue Wiggle (legacy)', source: 'list' },
  '0ABA150B-7B80-4FE6-945D-5F7A74D2BC48': { name: 'NewBlue Film Damage (legacy)', source: 'list' },
  'C6001E1F-0DBF-456B-A844-E17EFD873B67': { name: 'NewBlue Ripple (legacy)', source: 'list' },
  'EF36937C-ED89-4587-A052-A51F966DA593': { name: 'NewBlue Shear Energy (legacy)', source: 'list' },
};

export function videoFxIdentity(layout: string, plugin: string): VideoFxIdentity {
  if (layout === 'ofx') {
    const short = plugin.replace(/^.*:/, '').toLowerCase();
    return OFX[short] ?? { name: plugin, source: 'unknown' };
  }
  return NATIVE_VIDEO[plugin.toUpperCase()] ?? { name: `Unidentified video plug-in {${plugin}}`, source: 'unknown' };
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
};

/** VEGAS adds these three to every audio track; at their defaults they are meant to leave the sound as it is. */
export const DEFAULT_TRACK_AUDIO_FX = new Set(['23C9F225-40EC-11D2-9D36-00C04F8EDC1E', '8CB69A0A-10E8-11D2-9B89-00104B8D13C2', '869419DD-501F-11D3-8CDC-00C04F6B8E4C']);

export function audioFxName(plugin: string, fileName: string): string {
  const known = AUDIO[plugin.toUpperCase()];
  const name = fileName.trim();
  return name || (known ? known : `Unidentified audio plug-in {${plugin}}`);
}

export interface GeneratorIdentity {
  name: string;
  sandbox?: 'solid-color' | 'text';
}

/** Generators by class; names come from the media entries of the corpus files themselves. */
const GENERATORS: Record<string, GeneratorIdentity> = {
  'D9DD0DFC-274F-45A7-B874-3D2BCFA61FE9': { name: 'Solid Color', sandbox: 'solid-color' },
  '0FE8789D-0C47-442A-AFB0-0DAF97669317': { name: 'Text', sandbox: 'text' },
  'C55DDAF9-B236-11D2-BAD4-00C04F8EDC09': { name: 'Test Pattern' },
};

export function generatorIdentity(plugin: string, fileName: string): GeneratorIdentity {
  const g = GENERATORS[plugin.toUpperCase()];
  return g ? { ...g, name: fileName.trim() || g.name } : { name: fileName.trim() || `Unidentified generator {${plugin}}` };
}
