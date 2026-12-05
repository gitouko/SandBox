/**
 * GLSL for the compositor. Images live in framebuffers with row 0 at the top,
 * so `gl_FragCoord.y` grows downward like frame coordinates; only the final
 * present pass flips. Color is premultiplied everywhere; effects work on
 * straight color and re-premultiply. Effect math mirrors core/effects.ts.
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
  o = texture(u_tex, uv) * (cov * u_alpha);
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

/** Copies a same-size layer, scaled by an opacity. */
export const COPY = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform float u_alpha;
out vec4 o;
void main() { o = texelFetch(u_tex, ivec2(gl_FragCoord.xy), 0) * u_alpha; }`;

/** Draws the finished frame to the canvas over black, flipping rows. */
export const PRESENT = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_size;
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  vec4 c = texture(u_tex, vec2(uv.x, 1.0 - uv.y));
  o = vec4(c.rgb, 1.0);
}`;
