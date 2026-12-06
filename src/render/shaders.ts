/**
 * GLSL for the compositor. Images live in framebuffers with row 0 at the top,
 * so `gl_FragCoord.y` grows downward like frame coordinates; only the final
 * present pass flips. Color is premultiplied everywhere; effects work on
 * straight color and re-premultiply. Effect math mirrors core/effects.ts,
 * generator math core/generators.ts and transition math core/transitions.ts.
 */

export const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/** Samples the source through the Pan/Crop mapping into a frame-sized layer. */
export const PLACE = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform float u_scale;      // render pixels per frame pixel
uniform mat2 u_m;           // frame px -> source px (linear part)
uniform vec2 u_mo;          // frame px -> source px (offset)
uniform vec4 u_clip;        // visible frame region
uniform vec4 u_limits;      // visible source region
uniform vec2 u_src;         // displayed source size
uniform int u_orient;       // container rotation in quarter turns clockwise
uniform float u_srcPerPx;   // source px per render px, for edge antialiasing
uniform float u_alpha;
uniform sampler2D u_tex2;   // Frame Blend: the next source frame
uniform float u_mix;        // its weight; 0 samples u_tex alone
out vec4 o;
void main() {
  vec2 p = gl_FragCoord.xy / u_scale;
  vec2 q = u_m * p + u_mo;
  float dc = min(min(p.x - u_clip.x, u_clip.z - p.x), min(p.y - u_clip.y, u_clip.w - p.y)) * u_scale;
  float ds = min(min(q.x - u_limits.x, u_limits.z - q.x), min(q.y - u_limits.y, u_limits.w - q.y)) / u_srcPerPx;
  float cov = clamp(dc + 0.5, 0.0, 1.0) * clamp(ds + 0.5, 0.0, 1.0);
  if (cov <= 0.0) { o = vec4(0.0); return; }
  vec2 uv = q / u_src;
  if (u_orient == 1) uv = vec2(uv.y, 1.0 - uv.x);
  else if (u_orient == 2) uv = 1.0 - uv;
  else if (u_orient == 3) uv = vec2(1.0 - uv.y, uv.x);
  vec4 c = texture(u_tex, uv);
  if (u_mix > 0.0) c = mix(c, texture(u_tex2, uv), u_mix);
  o = c * (cov * u_alpha);
}`;

export const EFFECT = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform float u_scale;
uniform vec2 u_frame;       // frame size in frame px
uniform int u_kind;         // 0 HSL, 1 Invert, 2 Vignette
uniform vec4 u_a;           // HSL: hue, saturation, lightness | Invert: amount | Vignette: outer, inner, aspect, feather
uniform vec4 u_b;           // Vignette: cx, cy, rotation (radians), invert
uniform vec4 u_color;       // Vignette color, straight RGBA
out vec4 o;

vec3 rgb2hsl(vec3 c) {
  float mx = max(c.r, max(c.g, c.b));
  float mn = min(c.r, min(c.g, c.b));
  float l = (mx + mn) * 0.5;
  float d = mx - mn;
  if (d <= 1e-7) return vec3(0.0, 0.0, l);
  float s = l <= 0.5 ? d / (mx + mn) : d / (2.0 - mx - mn);
  float h;
  if (mx == c.r) h = mod((c.g - c.b) / d, 6.0);
  else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
  else h = (c.r - c.g) / d + 4.0;
  return vec3(h / 6.0, s, l);
}
float hue2c(float p, float q, float t) {
  t = fract(t);
  if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t;
  if (t < 0.5) return q;
  if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
  return p;
}
vec3 hsl2rgb(vec3 h) {
  float q = h.z < 0.5 ? h.z * (1.0 + h.y) : h.z + h.y - h.z * h.y;
  float p = 2.0 * h.z - q;
  return vec3(hue2c(p, q, h.x + 1.0 / 3.0), hue2c(p, q, h.x), hue2c(p, q, h.x - 1.0 / 3.0));
}

void main() {
  vec4 src = texelFetch(u_tex, ivec2(gl_FragCoord.xy), 0);
  if (src.a <= 0.0) { o = vec4(0.0); return; }
  vec3 c = clamp(src.rgb / src.a, 0.0, 1.0);
  if (u_kind == 0) {
    vec3 h = rgb2hsl(c);
    c = hsl2rgb(vec3(fract(h.x + u_a.x), h.y * u_a.y, clamp(h.z * u_a.z, 0.0, 1.0)));
  } else if (u_kind == 1) {
    c = c + (1.0 - 2.0 * c) * clamp(u_a.x, 0.0, 1.0);
  } else {
    vec2 d = gl_FragCoord.xy / u_scale - u_b.xy * u_frame;
    float sn = sin(u_b.z), cs = cos(u_b.z);
    float widen = (u_a.z - 1.0) * 0.5 + 1.0;
    float r = length(vec2((d.x * cs + d.y * sn) / widen, (-d.x * sn + d.y * cs) * widen));
    float outer = length(u_frame) * u_a.x * 0.5;
    float inner = outer * u_a.y;
    float band = outer - inner < 1e-6 ? 1.0 : outer - inner;
    float m = r > inner ? min(1.0, pow(clamp((r - inner) / band, 0.0, 1.0), 100.0 / ((u_a.w + 0.001) * (u_a.w + 0.001)))) : 0.0;
    if (u_b.w > 0.5) m = 1.0 - m;
    m *= u_color.a;
    c = c * (1.0 - m) + u_color.rgb * m;
  }
  o = vec4(clamp(c, 0.0, 1.0) * src.a, src.a);
}`;

/**
 * Built-in generators (not text) into a frame-sized source, premultiplied.
 * u_scale: texture pixels per frame pixel on each axis.
 */
export const GENERATE = `#version 300 es
precision highp float;
uniform int u_kind;         // 0 solid color, 1 gradient, 2 checkerboard, 3 shape
uniform vec2 u_frame;
uniform vec2 u_scale;
uniform vec4 u_c1;          // straight RGBA
uniform vec4 u_c2;
uniform vec4 u_a;           // gradient: mode, angle (rad), size, extent | checker: cell w, h, offset x, y | shape: w, h, cx, cy
uniform vec4 u_b;           // gradient: cx, cy, half diagonal | checker: rotation (rad) | shape: kind, opacity
out vec4 o;
vec4 premul(vec4 c, float k) { float a = clamp(c.a, 0.0, 1.0) * k; return vec4(clamp(c.rgb, 0.0, 1.0) * a, a); }
void main() {
  vec2 p = gl_FragCoord.xy / u_scale;
  if (u_kind == 0) { o = premul(u_c1, 1.0); return; }
  if (u_kind == 1) {
    vec2 d = p - u_b.xy * u_frame;
    float t;
    if (u_a.x > 0.5) t = length(d) / (u_a.z * u_b.z);
    else t = dot(d, vec2(cos(u_a.y), sin(u_a.y))) / (u_a.z * u_a.w) + 0.5;
    o = premul(mix(u_c1, u_c2, clamp(t, 0.0, 1.0)), 1.0);
    return;
  }
  if (u_kind == 2) {
    float cs = cos(u_b.x), sn = sin(u_b.x);
    vec4 acc = vec4(0.0);
    for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) {
      vec2 d = p + vec2(float(i) * 0.5 - 0.25, float(j) * 0.5 - 0.25) - (u_frame * 0.5 + u_a.zw);
      vec2 uv = vec2(d.x * cs + d.y * sn, -d.x * sn + d.y * cs);
      float odd = mod(floor(uv.x / u_a.x) + floor(uv.y / u_a.y), 2.0);
      acc += premul(odd > 0.5 ? u_c2 : u_c1, 1.0) * 0.25;
    }
    o = acc;
    return;
  }
  vec2 d = p - u_a.zw * u_frame;
  vec2 r = max(u_a.xy * 0.5, vec2(1e-6));
  float sd;
  if (u_b.x > 0.5) {
    float f = dot(d / r, d / r) - 1.0;
    float g = 2.0 * length(d / (r * r));
    sd = g > 1e-12 ? f / g : -min(r.x, r.y);
  } else {
    sd = max(abs(d.x) - r.x, abs(d.y) - r.y);
  }
  float cov = (u_a.x <= 0.0 || u_a.y <= 0.0) ? 0.0 : clamp(0.5 - sd, 0.0, 1.0);
  o = premul(u_c1, cov * clamp(u_b.y, 0.0, 1.0));
}`;

/**
 * Two-input transitions. A is the outgoing picture, B the incoming one:
 * normally A = u_a, B = u_b; with u_aOver set (exit fades) A = u_a over u_b.
 * u_aAlpha and u_bAlpha scale the inputs (the event's opacity).
 */
export const TRANSITION = `#version 300 es
precision highp float;
uniform sampler2D u_a;
uniform sampler2D u_b;
uniform float u_aAlpha;
uniform float u_bAlpha;
uniform int u_aOver;
uniform int u_kind;         // 0 dissolve, 1 linear wipe, 2 clock wipe, 3 iris, 4 push, 5 slide
uniform float u_p;
uniform vec2 u_frame;       // frame size in frame px
uniform float u_scale;      // render px per frame px
uniform vec4 u_q0;          // see transitionUniforms()
uniform vec4 u_q1;
out vec4 o;

vec4 sa(vec2 q) { vec2 uv = q * u_scale / vec2(textureSize(u_a, 0)); return texture(u_a, uv) * u_aAlpha; }
vec4 sb(vec2 q) { vec2 uv = q * u_scale / vec2(textureSize(u_b, 0)); return texture(u_b, uv) * u_bAlpha; }
vec4 outgoing(vec2 q) { vec4 a = sa(q); return u_aOver == 1 ? a + sb(q) * (1.0 - a.a) : a; }
float smooth01(float t) { float c = clamp(t, 0.0, 1.0); return c * c * (3.0 - 2.0 * c); }
float cover(float c, float size) { return clamp(min(c + 0.5, size - c + 0.5), 0.0, 1.0); }

float linearShare(float p, vec2 x) {
  // u_q0: cos, sin, lo, span; u_q1.x: feather (0..1)
  float d = (dot(u_q0.xy, x) - u_q0.z) / u_q0.w;
  float e = u_q1.x * 0.25;
  float s = max(e, 0.5 / u_q0.w);
  float at = (1.0 + 2.0 * e) * p - e;
  return 1.0 - smooth01((d - (at - s)) / (2.0 * s));
}
float clockShare(float p, vec2 x) {
  // u_q0: start (deg), counterclockwise, feather (deg)
  vec2 d = x - u_frame * 0.5;
  float a = degrees(atan(d.x, -d.y));
  float th = mod(u_q0.y > 0.5 ? u_q0.x - a : a - u_q0.x, 360.0);
  float r = max(1.0, length(d));
  float f = max(u_q0.z, degrees(atan(1.0 / r)));
  float sweep = (360.0 + f) * p;
  if (th > sweep) return 0.0;
  return smooth01((sweep - th) / f);
}
float irisReach(float shape, vec2 d) {
  float ax = d.x * u_frame.y / u_frame.x;
  if (shape < 0.5) return length(d);
  if (shape < 1.5) return length(vec2(ax, d.y));
  if (shape < 2.5) return max(abs(ax), abs(d.y));
  return abs(ax) + abs(d.y);
}
float irisShare(float p, vec2 x) {
  // u_q0: shape, cx, cy, feather; u_q1: inward, most
  float rho = irisReach(u_q0.x, x - u_q0.yz * u_frame) / u_q1.y;
  float e = u_q0.w * 0.25;
  float s = max(e, 0.5 / u_q1.y);
  float size = u_q1.x > 0.5 ? 1.0 - p : p;
  float inside = 1.0 - smooth01((rho - ((1.0 + 2.0 * e) * size - e - s)) / (2.0 * s));
  return u_q1.x > 0.5 ? 1.0 - inside : inside;
}

void main() {
  vec2 x = gl_FragCoord.xy / u_scale;
  float p = u_p;
  if (p <= 0.0) { o = outgoing(x); return; }
  if (p >= 1.0 && u_kind != 5) { o = sb(x); return; }
  p = min(p, 1.0);
  if (u_kind == 4) {
    // u_q0.xy: direction the pictures move
    vec2 v = u_q0.xy;
    float d = v.x != 0.0 ? u_frame.x : u_frame.y;
    vec2 qa = x - p * d * v;
    vec2 qb = qa + d * v;
    float ca = v.x != 0.0 ? cover(qa.x, u_frame.x) : cover(qa.y, u_frame.y);
    float cb = v.x != 0.0 ? cover(qb.x, u_frame.x) : cover(qb.y, u_frame.y);
    o = outgoing(qa) * ca + sb(qb) * cb;
    return;
  }
  if (u_kind == 5) {
    // u_q0.xy: the side; u_q0.z: 1 for Out
    vec2 u = u_q0.xy;
    float d = u.x != 0.0 ? u_frame.x : u_frame.y;
    if (u_q0.z > 0.5) {
      vec2 s = x - p * d * u;
      vec4 a = outgoing(s) * (u.x != 0.0 ? cover(s.x, u_frame.x) : cover(s.y, u_frame.y));
      o = a + sb(x) * (1.0 - a.a);
    } else {
      vec2 s = x - (1.0 - p) * d * u;
      vec4 b = sb(s) * (u.x != 0.0 ? cover(s.x, u_frame.x) : cover(s.y, u_frame.y));
      o = b + outgoing(x) * (1.0 - b.a);
    }
    return;
  }
  float m;
  if (u_kind == 1) m = u_q1.y > 0.5 ? 1.0 - linearShare(1.0 - p, x) : linearShare(p, x);
  else if (u_kind == 2) m = u_q0.w > 0.5 ? 1.0 - clockShare(1.0 - p, x) : clockShare(p, x);
  else if (u_kind == 3) m = irisShare(p, x);
  else m = p;
  o = outgoing(x) * (1.0 - m) + sb(x) * m;
}`;

/**
 * Track compositing modes (core/compositing.ts, `compositePixel`): u_top (the
 * track's picture or a parent's group, scaled by u_level) combined with
 * u_under. Both are premultiplied and the same size. Mode indices follow
 * COMPOSITE_MODES.
 */
export const COMPOSITE = `#version 300 es
precision highp float;
uniform sampler2D u_under;
uniform sampler2D u_top;
uniform float u_level;
uniform int u_mode;         // 0 source alpha, 1 cut, 2 multiply (mask), 3 darken, 4 burn, 5 add, 6 screen, 7 lighten, 8 dodge, 9 overlay, 10 hard light, 11 soft light, 12 difference, 13 subtract, 14 difference squared
out vec4 o;
float scr(float b, float s) { return b + s - b * s; }
float hard(float b, float s) { return s <= 0.5 ? b * 2.0 * s : scr(b, 2.0 * s - 1.0); }
float blendc(float b, float s) {
  if (u_mode == 6) return scr(b, s);
  if (u_mode == 9) return hard(s, b);
  if (u_mode == 10) return hard(b, s);
  if (u_mode == 11) {
    if (s <= 0.5) return b - (1.0 - 2.0 * s) * b * (1.0 - b);
    float d = b <= 0.25 ? ((16.0 * b - 12.0) * b + 4.0) * b : sqrt(b);
    return b + (2.0 * s - 1.0) * (d - b);
  }
  if (u_mode == 8) return b <= 0.0 ? 0.0 : (s >= 1.0 ? 1.0 : min(1.0, b / (1.0 - s)));
  if (u_mode == 4) return b >= 1.0 ? 1.0 : (s <= 0.0 ? 0.0 : 1.0 - min(1.0, (1.0 - b) / s));
  if (u_mode == 3) return min(b, s);
  if (u_mode == 7) return max(b, s);
  if (u_mode == 12) return abs(b - s);
  if (u_mode == 14) return (b - s) * (b - s);
  return s;
}
void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec4 d = texelFetch(u_under, px, 0);
  vec4 s = texelFetch(u_top, px, 0) * u_level;
  float sa = clamp(s.a, 0.0, 1.0);
  float da = clamp(d.a, 0.0, 1.0);
  vec4 r;
  if (u_mode == 0) r = vec4(s.rgb + d.rgb * (1.0 - sa), sa + da * (1.0 - sa));
  else if (u_mode == 5) r = vec4(s.rgb + d.rgb, min(1.0, sa + da));
  else if (u_mode == 13) r = vec4(max(vec3(0.0), d.rgb - s.rgb), da);
  else if (u_mode == 1) r = d * (1.0 - sa);
  else if (u_mode == 2) {
    float k = 1.0 - sa;
    float luma = dot(s.rgb, vec3(0.2126, 0.7152, 0.0722));
    r = vec4(d.rgb * (vec3(k) + s.rgb), da * clamp(k + luma, 0.0, 1.0));
  } else {
    vec3 cs = sa > 0.0 ? clamp(s.rgb / sa, 0.0, 1.0) : vec3(0.0);
    vec3 cb = da > 0.0 ? clamp(d.rgb / da, 0.0, 1.0) : vec3(0.0);
    vec3 b = vec3(blendc(cb.r, cs.r), blendc(cb.g, cs.g), blendc(cb.b, cs.b));
    r = vec4(s.rgb * (1.0 - da) + d.rgb * (1.0 - sa) + sa * da * b, sa + da * (1.0 - sa));
  }
  float a = clamp(r.a, 0.0, 1.0);
  o = vec4(min(vec3(a), max(vec3(0.0), r.rgb)), a);
}`;

/** Copies a same-size layer, scaled by an opacity. */
export const COPY = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform float u_alpha;
out vec4 o;
void main() { o = texelFetch(u_tex, ivec2(gl_FragCoord.xy), 0) * u_alpha; }`;

/**
 * Draws the finished frame to the canvas, flipping rows: over black, or with
 * its alpha kept (u_keepAlpha, for transparent snapshots; the canvas then
 * holds premultiplied color).
 */
export const PRESENT = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_size;
uniform int u_keepAlpha;
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  vec4 c = texture(u_tex, vec2(uv.x, 1.0 - uv.y));
  o = u_keepAlpha == 1 ? c : vec4(c.rgb, 1.0);
}`;
