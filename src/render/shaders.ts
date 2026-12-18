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
uniform int u_studio;       // 1: the picture's 0-255 put at 16-235 (video in a project at video levels)
uniform int u_windowed;     // 1: a turned box crops the picture (Stretch to fill frame off)
uniform mat2 u_box;         // frame px -> the box's place, 0 to 1 (linear part)
uniform vec2 u_boxo;
out vec4 o;
void main() {
  vec2 p = gl_FragCoord.xy / u_scale;
  vec2 q = u_m * p + u_mo;
  float dc = min(min(p.x - u_clip.x, u_clip.z - p.x), min(p.y - u_clip.y, u_clip.w - p.y)) * u_scale;
  float ds = min(min(q.x - u_limits.x, u_limits.z - q.x), min(q.y - u_limits.y, u_limits.w - q.y)) / u_srcPerPx;
  float cov = clamp(dc + 0.5, 0.0, 1.0) * clamp(ds + 0.5, 0.0, 1.0);
  if (u_windowed == 1) {
    vec2 b = u_box * p + u_boxo;
    vec2 px = vec2(length(vec2(u_box[0][0], u_box[1][0])), length(vec2(u_box[0][1], u_box[1][1]))) / u_scale;
    vec2 d = min(b, 1.0 - b) / px;
    cov *= clamp(d.x + 0.5, 0.0, 1.0) * clamp(d.y + 0.5, 0.0, 1.0);
  }
  if (cov <= 0.0) { o = vec4(0.0); return; }
  vec2 uv = q / u_src;
  if (u_orient == 1) uv = vec2(uv.y, 1.0 - uv.x);
  else if (u_orient == 2) uv = 1.0 - uv;
  else if (u_orient == 3) uv = vec2(1.0 - uv.y, uv.x);
  vec4 c = texture(u_tex, uv);
  if (u_mix > 0.0) c = mix(c, texture(u_tex2, uv), u_mix);
  if (u_studio == 1) c.rgb = c.rgb * (219.0 / 255.0) + c.a * (16.0 / 255.0);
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
 * 0.2.1 effects (see `core/effects.ts` for the reference math): Color Curves
 * through a lookup table (u_lut: 1024×1, RGBA = the four channels' tables,
 * read with texelFetch and interpolated here exactly as `lookup` does), and
 * the effects that read other pixels — Mirror, Spherize, Convolution Kernel,
 * Bump Map — sampled bilinearly at frame-pixel positions with edges clamped
 * to the picture (`at`). Positions are frame pixels: gl_FragCoord / u_scale
 * (targets are y-down, so row 0 is the top).
 */
export const SAMPLE_EFFECT = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform sampler2D u_lut;
uniform float u_scale;
uniform vec2 u_frame;
uniform int u_kind;         // 0 mirror, 1 spherize, 2 convolution, 3 bump map, 4 color curves, 5 deform
uniform vec4 u_a;           // mirror: cx, cy (px), nx, ny | spherize: cx, cy (px), rx, ry | convolution: offset | bump: source xyz, light type
uniform vec4 u_b;           // mirror: background (straight) | spherize: amount | bump: destination xy, focus, shininess
uniform vec4 u_c;           // bump: intensity, ambience, height, channel
uniform vec4 u_d;           // bump: white is high
uniform float u_k[9];       // convolution weights (row-major, scaled) | deform: amount, center image, squeeze l r t b, shear h v
out vec4 o;

// Deform: the output pixel back to the picture's (see deformSource in effects.ts); false where no picture shows.
bool deformBack(inout vec2 q, vec2 size) {
  float a = u_k[0];
  float w = size.x, h = size.y, hw = w * 0.5, hh = h * 0.5;
  float kx = h > 1.0 ? (w * u_k[6] * a) / (h - 1.0) : 0.0;
  float ky = w > 1.0 ? (h * u_k[7] * a) / (w - 1.0) : 0.0;
  float st = (1.0 - a * u_k[4]) * hw, sb = (1.0 - a * u_k[5]) * hw;
  float sl = (1.0 - a * u_k[2]) * hh, sr = (1.0 - a * u_k[3]) * hh;
  float top = a * u_c.z * hh, bottom = a * u_c.w * hh, left = -a * u_c.x * hw, right = -a * u_c.y * hw;
  float x = q.x, y = q.y;
  if (u_k[1] > 0.5) {
    float my = (h - bottom + top) * 0.5 - top;
    float b = (my - hh) * (my - hh) / (hh * hh);
    float lm = b * left - left;
    float mx = (b * right - right + w - lm) * 0.5 + lm;
    my = ((mx * ((sr - sl) / w) + sl) * (my - hh)) / hh + hh;
    mx = ((my * ((sb - st) / h) + st) * (mx - hw)) / hw + hw;
    mx += my * kx;
    my += mx * ky;
    x -= hw - mx;
    y -= hh - my;
  }
  float t = x * ky;
  x -= y * kx;
  y -= t;
  float across = y * ((sb - st) / h) + st;
  if (across == 0.0) return false;
  x = ((x - hw) * hw) / across + hw;
  float up = x * ((sr - sl) / w) + sl;
  if (up == 0.0) return false;
  y = ((y - hh) * hh) / up + hh;
  float v = (y - hh) * (y - hh) / (hh * hh);
  float l = v * left - left, r = v * right - right + w;
  if (r == l) return false;
  x = ((x - l) / (r - l)) * w;
  float u = (x - hw) * (x - hw) / (hw * hw);
  float tt = u * top - top, bb = u * bottom - bottom + h;
  if (bb == tt) return false;
  y = ((y - tt) / (bb - tt)) * h;
  q = vec2(x, y);
  return x >= 0.0 && y >= 0.0 && x <= w && y <= h;
}

vec4 at(vec2 p) {
  vec2 size = u_frame * u_scale;
  vec2 r = clamp(p * u_scale, vec2(0.5), size - 0.5);
  return texture(u_tex, r / vec2(textureSize(u_tex, 0)));
}
vec4 straight(vec4 c) { return c.a > 1e-6 ? vec4(c.rgb / c.a, c.a) : vec4(0.0); }
float lut(int ch, float v) {
  float f = clamp(v, 0.0, 1.0) * 1023.0;
  int i = min(1022, int(floor(f)));
  float k = f - float(i);
  float a = texelFetch(u_lut, ivec2(i, 0), 0)[ch];
  float b = texelFetch(u_lut, ivec2(i + 1, 0), 0)[ch];
  return a + (b - a) * k;
}
float heightAt(vec2 p) {
  vec4 s = straight(at(p));
  int ch = int(u_c.w);
  float v = ch == 0 ? s.r : ch == 1 ? s.g : ch == 2 ? s.b : s.a;
  return u_d.x > 0.5 ? v : 1.0 - v;
}

void main() {
  vec2 p = gl_FragCoord.xy / u_scale;
  vec4 own = texelFetch(u_tex, ivec2(gl_FragCoord.xy), 0);
  if (u_kind == 0) {
    float d = dot(p - u_a.xy, u_a.zw);
    if (d >= 0.0) { o = own; return; }
    vec2 s = p - 2.0 * d * u_a.zw;
    if (s.x < 0.0 || s.y < 0.0 || s.x > u_frame.x || s.y > u_frame.y) { o = vec4(u_b.rgb * u_b.a, u_b.a); return; }
    o = at(s);
    return;
  }
  if (u_kind == 1) {
    vec2 dd = (p - u_a.xy) / u_a.zw;
    float rho = length(dd);
    if (rho >= 1.0 || rho < 1e-9) { o = own; return; }
    float a = clamp(u_b.x, -1.0, 1.0);
    float target = a >= 0.0 ? (2.0 / 3.14159265358979) * asin(rho) : sin(1.5707963267949 * rho);
    float k = (rho + (target - rho) * abs(a)) / rho;
    o = at(u_a.xy + dd * k * u_a.zw);
    return;
  }
  if (u_kind == 5) {
    vec2 q = p;
    if (u_k[0] == 0.0) { o = own; return; }
    o = deformBack(q, u_frame) ? at(q) : vec4(u_b.rgb * u_b.a, u_b.a);
    return;
  }
  if (u_kind == 4) {
    vec4 s = straight(own);
    float a = lut(3, s.a);
    o = vec4(vec3(lut(0, s.r), lut(1, s.g), lut(2, s.b)) * a, a);
    return;
  }
  if (own.a <= 0.0) { o = vec4(0.0); return; }
  if (u_kind == 2) {
    vec3 sum = vec3(0.0);
    for (int j = 0; j < 9; j++) {
      if (u_k[j] == 0.0) continue;
      sum += straight(at(p + vec2(float(j % 3) - 1.0, float(j / 3) - 1.0))).rgb * u_k[j];
    }
    o = vec4(clamp(sum + u_a.x, 0.0, 1.0) * own.a, own.a);
    return;
  }
  if (u_kind == 3) {
    vec3 c = own.rgb / own.a;
    float gx = (heightAt(p + vec2(1.0, 0.0)) - heightAt(p - vec2(1.0, 0.0))) * 0.5;
    float gy = (heightAt(p + vec2(0.0, 1.0)) - heightAt(p - vec2(0.0, 1.0))) * 0.5;
    float k = 8.0 * u_c.z;
    vec3 n = normalize(vec3(-gx * k, gy * k, 1.0));
    float half_ = max(u_frame.x, u_frame.y) * 0.5;
    vec3 P = vec3((p.x - u_frame.x * 0.5) / half_, -(p.y - u_frame.y * 0.5) / half_, 0.0);
    vec3 S = u_a.xyz;
    vec3 L;
    float spot = 1.0;
    if (u_a.w < 0.5) L = S;
    else {
      L = S - P;
      if (u_a.w < 1.5) {
        vec3 axis = vec3(u_b.xy, 0.0) - S;
        float al = length(axis);
        float ll = length(L);
        float cosA = -dot(L, axis) / (max(al, 1e-9) * max(ll, 1e-9));
        float cone = cos(u_b.z * 0.785398163397448);
        spot = clamp((cosA - cone) / max(1e-5, 1.0 - cone), 0.0, 1.0);
      }
    }
    L = length(L) > 0.0 ? normalize(L) : vec3(0.0, 0.0, 1.0);
    float diffuse = max(0.0, dot(n, L)) * spot;
    vec3 H = vec3(L.xy, L.z + 1.0);
    float nh = max(0.0, dot(n, H) / max(length(H), 1e-9));
    float specular = u_b.w * pow(nh, 2.0 + 98.0 * u_b.w) * spot;
    float m = u_c.y + 4.0 * u_c.x * diffuse;
    float add = 4.0 * u_c.x * specular;
    o = vec4(clamp(c * m + add, 0.0, 1.0) * own.a, own.a);
    return;
  }
  o = own;
}`;

/**
 * Built-in generators (not text) into a frame-sized source, premultiplied.
 * u_scale: texture pixels per frame pixel on each axis.
 */
export const GENERATE = `#version 300 es
precision highp float;
uniform int u_kind;         // 0 solid color, 1 gradient, 2 checkerboard, 3 shape, 4 test pattern as first drawn (u_a.x pattern, u_a.y level), 5 as VEGAS draws it
uniform vec2 u_frame;
uniform vec2 u_scale;
uniform vec4 u_c1;          // straight RGBA
uniform vec4 u_c2;
uniform vec4 u_a;           // gradient: mode, angle (rad), size, extent | checker: cell w, h, offset x, y | shape: w, h, cx, cy
uniform vec4 u_b;           // gradient: cx, cy, half diagonal, points | checker: rotation (rad) | shape: kind, opacity
uniform vec4 u_c;           // noise: depth, min, max, bias
uniform float u_d;          // noise: amplitude
uniform float u_stops[80];  // gradient: place and color per point
out vec4 o;
vec4 premul(vec4 c, float k) { float a = clamp(c.a, 0.0, 1.0) * k; return vec4(clamp(c.rgb, 0.0, 1.0) * a, a); }
// Test Pattern (generators.ts testPatternPixel).
vec4 bar(int i, float white, float L) {
  vec3 b = i == 0 ? vec3(1.0) : i == 1 ? vec3(1.0, 1.0, 0.0) : i == 2 ? vec3(0.0, 1.0, 1.0) : i == 3 ? vec3(0.0, 1.0, 0.0) : i == 4 ? vec3(1.0, 0.0, 1.0) : i == 5 ? vec3(1.0, 0.0, 0.0) : i == 6 ? vec3(0.0, 0.0, 1.0) : vec3(0.0);
  return vec4(b * (i == 0 ? white : L), 1.0);
}
vec3 hueRgb(float t) {
  vec3 k = mod(vec3(5.0, 3.0, 1.0) + t * 6.0, 6.0);
  return 1.0 - clamp(min(k, 4.0 - k), 0.0, 1.0);
}
vec4 testPattern(int pat, float L, vec2 p) {
  float u = p.x / u_frame.x, v = p.y / u_frame.y;
  if (pat == 0) {
    int i = min(6, int(floor(u * 7.0)));
    if (v < 2.0 / 3.0) return bar(i, L, L);
    if (v < 0.75) return i % 2 == 1 ? vec4(0.0, 0.0, 0.0, 1.0) : bar(6 - i, L, L);
    float q = u * 28.0;
    if (q < 5.0) return vec4(0.0, 0.129, 0.298, 1.0);
    if (q < 10.0) return vec4(1.0);
    if (q < 15.0) return vec4(0.196, 0.0, 0.416, 1.0);
    if (q < 20.0) return vec4(0.0, 0.0, 0.0, 1.0);
    float pl = u * 21.0;
    if (pl < 16.0) return vec4(0.0, 0.0, 0.0, 1.0);
    if (pl < 17.0) return vec4(vec3(0.035), 1.0);
    if (pl < 18.0) return vec4(vec3(0.07), 1.0);
    return vec4(0.0, 0.0, 0.0, 1.0);
  }
  if (pat == 1 || pat == 3) return bar(min(7, int(floor(u * 8.0))), 1.0, L);
  if (pat == 2) return bar(min(6, int(floor(u * 7.0))), L, L);
  if (pat >= 4 && pat <= 6) {
    if (u < 0.1 || u > 0.9) return vec4(0.0, 0.0, 0.0, 1.0);
    if (pat == 4) return vec4(1.0);
    if (pat == 5) return vec4(L, L, 0.0, 1.0);
    float c = (u - 0.1) / 0.8;
    return c > 0.35 && c < 0.65 && v > 0.3 && v < 0.7 ? vec4(vec3(c < 0.45 ? 0.0 : c < 0.55 ? 0.035 : 0.07), 1.0) : vec4(0.0, 0.0, 0.0, 1.0);
  }
  if (pat == 7) return vec4(vec3(clamp(u, 0.0, 1.0)), 1.0);
  return vec4(hueRgb(u) * (1.0 - v), 1.0);
}
// VEGAS's Test Pattern (generators.ts vegasPattern).
vec4 vegasPattern(int pat, vec2 at) {
  vec2 p = floor(at);
  float w = u_frame.x, h = u_frame.y, up = h - 1.0 - p.y;
  vec4 c = vec4(0.0, 0.0, 0.0, 255.0);
  if (pat >= 4 && pat <= 7 && (p.x < w / 10.0 || p.x > w - w / 10.0 || up < h / 10.0 || up > h - h / 10.0)) c.rgb = vec3(7.0);
  else {
    int i = min(6, int(floor(p.x / max(1.0, floor(w / 7.0)))));
    vec3 bars = i == 0 ? vec3(pat == 1 || pat == 3 ? 235.0 : 180.0) : i == 1 ? vec3(180.0, 180.0, 16.0) : i == 2 ? vec3(16.0, 180.0, 180.0) : i == 3 ? vec3(16.0, 180.0, 16.0) : i == 4 ? vec3(180.0, 16.0, 180.0) : i == 5 ? vec3(180.0, 16.0, 16.0) : vec3(16.0, 16.0, 180.0);
    float porch = p.x < 0.3 * w ? 235.0 : p.x < 0.5 * w ? 180.0 : p.x < 0.7 * w ? 125.0 : 70.0;
    if (pat <= 1) {
      float q = floor(w / 21.0), hw = floor(w / 2.0);
      if (up >= floor(h / 3.0)) c.rgb = bars;
      else if (up >= floor(h / 4.0)) c.rgb = i == 0 ? vec3(7.0, 7.0, 235.0) : i == 2 ? vec3(180.0, 7.0, 180.0) : i == 4 ? vec3(7.0, 180.0, 180.0) : i == 6 ? vec3(180.0) : vec3(16.0);
      else if (pat == 1 && p.x < hw) c.rgb = vec3(16.0);
      else if (p.x < floor(w / 6.0)) c.rgb = vec3(7.0, 40.0, 113.0);
      else if (p.x < floor(w / 3.0)) c.rgb = vec3(235.0);
      else if (p.x < hw) c.rgb = vec3(70.0, 7.0, 165.0);
      else c.rgb = vec3(p.x < 15.0 * q ? 16.0 : p.x < 16.0 * q ? 7.0 : p.x < 17.0 * q ? 16.0 : p.x < 18.0 * q ? 25.0 : 16.0);
    } else if (pat <= 3) c.rgb = bars;
    else if (pat == 4) c.rgb = vec3(porch);
    else if (pat == 5) c.rgb = vec3(porch, porch, 7.0);
    else if (pat == 6) c.rgb = vec3(p.x < 0.5 * w ? (p.x < 0.2 * w ? 7.0 : p.x < 0.3 * w ? 16.0 : p.x < 0.4 * w ? 25.0 : 16.0) : up > 0.7 * h ? 235.0 : up > 0.5 * h ? 180.0 : up > 0.3 * h ? 125.0 : 70.0);
    else if (pat == 7) c.rgb = vec3(floor(255.0 / w * p.x));
    else c.rgb = vec3(floor(255.0 - 255.0 / w * p.x), floor(255.0 / w * p.x), floor(255.0 - 255.0 / h * up));
  }
  return c / 255.0;
}

// Noise Texture (generators027.ts noisePixel).
float fade5(float t) { return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }
float corner(ivec3 i, vec3 f, int seed) {
  uint h = (uint(i.x) * 0x27d4eb2du) ^ (uint(i.y) * 0x165667b1u) ^ (uint(i.z) * 0x9e3779b1u) ^ (uint(seed) * 0x85ebca77u);
  h = (h ^ (h >> 15)) * 0x2c1b3c6du;
  h = (h ^ (h >> 12)) * 0x297a2d39u;
  uint k = (h ^ (h >> 15)) & 15u;
  float u = k < 8u ? f.x : f.y;
  float v = k < 4u ? f.y : k == 12u || k == 14u ? f.x : f.z;
  return ((k & 1u) == 1u ? -u : u) + ((k & 2u) == 2u ? -v : v);
}
float noise3(vec3 p, int seed) {
  vec3 fl = floor(p);
  ivec3 i = ivec3(fl);
  vec3 f = p - fl;
  vec3 s = vec3(fade5(f.x), fade5(f.y), fade5(f.z));
  float a = mix(corner(i, f, seed), corner(i + ivec3(1, 0, 0), f - vec3(1, 0, 0), seed), s.x);
  float b = mix(corner(i + ivec3(0, 1, 0), f - vec3(0, 1, 0), seed), corner(i + ivec3(1, 1, 0), f - vec3(1, 1, 0), seed), s.x);
  float c = mix(corner(i + ivec3(0, 0, 1), f - vec3(0, 0, 1), seed), corner(i + ivec3(1, 0, 1), f - vec3(1, 0, 1), seed), s.x);
  float d = mix(corner(i + ivec3(0, 1, 1), f - vec3(0, 1, 1), seed), corner(i + ivec3(1, 1, 1), f - vec3(1, 1, 1), seed), s.x);
  return mix(mix(a, b, s.y), mix(c, d, s.y), s.z);
}
vec4 noiseTexture(vec2 x) {
  int style = int(u_a.x + 0.5);
  vec2 p = (x / u_frame - 0.5 + u_b.zw) * u_b.xy;
  bool folded = style >= 1 && style <= 3;
  float sum = 0.0, total = 0.0, amp = 1.0;
  for (int i = 0; i < 5; i++) {
    float part = clamp(u_a.y - float(i), 0.0, 1.0);
    if (part <= 0.0) break;
    float k = exp2(float(i));
    float v = noise3(vec3(p.x * k + float(i) * 17.3, p.y * k + float(i) * 9.1, u_c.x * k + float(i) * 3.7), int(u_a.z + 0.5));
    sum += (folded ? abs(v) : v) * amp * part;
    total += amp * part;
    amp *= u_a.w;
  }
  float t = sum / total;
  float v;
  if (style == 0) v = 0.5 + 0.75 * t;
  else if (style == 1) v = t * 1.6;
  else if (style == 2) v = 0.5 + 0.5 * sin(p.x * 2.0 + t * 6.0);
  else if (style == 3) v = 0.5 + 0.5 * sin(p.x * 2.0 + t * 18.0);
  else if (style == 4) { float q = 1.0 - min(1.0, abs(t) * 2.5); v = q * q; }
  else if (style == 5) v = fract((0.5 + 0.75 * t) * 8.0);
  else v = 0.5 + 0.5 * sin((length(p) + t * 1.5) * 6.283185307179586);
  float k = clamp(u_c.z > u_c.y ? ((v - u_c.y) / (u_c.z - u_c.y)) * u_d + u_c.w : (u_c.y + u_c.z) * 0.5 * u_d + u_c.w, 0.0, 1.0);
  return mix(vec4(u_c1.rgb * u_c1.a, u_c1.a), vec4(u_c2.rgb * u_c2.a, u_c2.a), k);
}
vec4 stopAt(int i) { return vec4(u_stops[i * 5 + 1], u_stops[i * 5 + 2], u_stops[i * 5 + 3], u_stops[i * 5 + 4]); }
vec4 stopColor(int count, float t) {
  int i = 0;
  while (i < count && u_stops[i * 5] <= t) i++;
  if (i == 0) return stopAt(0);
  if (i == count) return stopAt(count - 1);
  float a = u_stops[(i - 1) * 5], b = u_stops[i * 5];
  return mix(stopAt(i - 1), stopAt(i), b > a ? (t - a) / (b - a) : 1.0);
}

void main() {
  vec2 p = gl_FragCoord.xy / u_scale;
  if (u_kind == 6) { o = noiseTexture(p); return; }
  if (u_kind == 5) { o = vegasPattern(int(u_a.x), p); return; }
  if (u_kind == 0) { o = premul(u_c1, 1.0); return; }
  if (u_kind == 4) { o = premul(testPattern(int(u_a.x), u_a.y, p), 1.0); return; }
  if (u_kind == 1) {
    vec2 d = p - u_b.xy * u_frame;
    float t;
    if (u_a.x > 1.5) {
      float cs = cos(-u_a.y), sn = sin(-u_a.y);
      vec2 q = vec2(d.x * cs - d.y * sn, d.x * sn + d.y * cs) / (u_frame * 0.5);
      t = (u_a.x < 2.5 ? length(q) : max(abs(q.x), abs(q.y))) / u_a.z;
    } else if (u_a.x > 0.5) t = length(d) / (u_a.z * u_b.z);
    else t = dot(d, vec2(cos(u_a.y), sin(u_a.y))) / (u_a.z * u_a.w) + 0.5;
    o = premul(u_b.w > 0.5 ? stopColor(int(u_b.w + 0.5), t) : mix(u_c1, u_c2, clamp(t, 0.0, 1.0)), 1.0);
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

/**
 * Pan/Crop masks (0.2.3): the event's processed picture (u_tex) kept as far
 * as the mask's coverage says, the coverage being a picture of the source
 * (u_mask, source pixels, edges clamped) placed by the event's Pan/Crop
 * (u_m, u_mo: frame px → source px). Cut: the picture times the coverage.
 * Apply to FX: the picture before its effects after Pan/Crop (u_plain), with
 * the processed picture mixed in as far as the coverage says. Premultiplied
 * throughout, so both are linear in the coverage. `maskPixel` is the CPU
 * reference.
 */
export const MASK = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform sampler2D u_plain;
uniform sampler2D u_mask;
uniform float u_scale;
uniform mat2 u_m;
uniform vec2 u_mo;
uniform vec2 u_src;
uniform int u_fx;
out vec4 o;
void main() {
  vec2 q = u_m * (gl_FragCoord.xy / u_scale) + u_mo;
  float k = clamp(texture(u_mask, q / u_src).r, 0.0, 1.0);
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec4 c = texelFetch(u_tex, at, 0);
  o = u_fx == 1 ? mix(texelFetch(u_plain, at, 0), c, k) : c * k;
}`;

/** Copies a same-size layer, scaled by an opacity. */
export const COPY = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform float u_alpha;
out vec4 o;
void main() { o = texelFetch(u_tex, ivec2(gl_FragCoord.xy), 0) * u_alpha; }`;

/** The finished frame of a project at video levels (0.2.6): 16-235 spread out to 0-255, what lies beyond held. Premultiplied. */
export const LEVELS_OUT = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
out vec4 o;
void main() {
  vec4 c = texelFetch(u_tex, ivec2(gl_FragCoord.xy), 0);
  o = vec4(clamp((c.rgb - c.a * (16.0 / 255.0)) * (255.0 / 219.0), 0.0, c.a), c.a);
}`;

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

/**
 * One pass of a separable Gaussian blur (0.2.2: 2D Shadow and Glow, Gaussian
 * Blur): weights exp(−d²/2σ²) over ±3σ along `u_dir`, normalized. Outside the
 * picture is transparent (u_edge 0) or the nearest edge pixel (u_edge 1).
 * Wide kernels step over texels in pairs at their weighted center (linear
 * filtering samples both), and past 256 pairs they thin out evenly.
 */
export const BLUR = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_size;    // render pixels
uniform vec2 u_dir;     // (1, 0) or (0, 1)
uniform float u_sigma;  // render pixels
uniform int u_edge;
uniform sampler2D u_orig; // Gaussian Blur's channels: the picture before blurring
uniform vec4 u_pick;      // 1 where the channel takes the blur
uniform int u_usePick;
out vec4 o;
vec4 at(vec2 p) {
  vec2 uv = p / u_size;
  if (u_edge == 0 && (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0)) return vec4(0.0);
  return texture(u_tex, clamp(uv, 0.5 / u_size, 1.0 - 0.5 / u_size));
}
void main() {
  vec2 p = gl_FragCoord.xy;
  if (u_sigma < 0.05) { o = at(p); return; }
  float r = ceil(3.0 * u_sigma);
  float pairs = ceil(r / 2.0);
  float step = max(1.0, pairs / 256.0);
  float k = -0.5 / (u_sigma * u_sigma);
  vec4 acc = at(p);
  float total = 1.0;
  for (float i = 0.0; i < 256.0; i += 1.0) {
    if (i >= pairs / step) break;
    float d0 = (2.0 * i * step) + 1.0;
    float d1 = d0 + 1.0;
    float w0 = exp(k * d0 * d0);
    float w1 = exp(k * d1 * d1);
    float w = (w0 + w1) * step;
    float d = (d0 * w0 + d1 * w1) / (w0 + w1);
    acc += (at(p + u_dir * d) + at(p - u_dir * d)) * w;
    total += 2.0 * w;
  }
  o = acc / total;
  if (u_usePick == 1) o = mix(texelFetch(u_orig, ivec2(gl_FragCoord.xy), 0), o, u_pick);
}`;

/**
 * Wide blurs at a fraction of the size (0.2.5): the picture is averaged over blocks of `u_f`
 * pixels (kind 0, with a margin so that what lies outside counts as it does at full size), blurred
 * there by what is left of the sigma, and enlarged with a cubic B-spline (kind 1), whose own
 * spread, like the blocks', is part of that sigma (`wideSigma`). An axis with factor 1 is left
 * alone. Against the exact kernel the difference stays below a tenth of an 8-bit level (σ 120–292;
 * the full-size shader, which thins its samples past 256 pairs, is up to 2.9 levels off at 292).
 */
export const WIDE = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_tex;
uniform sampler2D u_orig;
uniform int u_kind;
uniform ivec2 u_f;
uniform ivec2 u_m;       // the margin, in small pixels
uniform ivec2 u_big;     // the picture's full size
uniform int u_edge;      // outside the picture: 0 transparent, 1 the nearest edge pixel
uniform vec4 u_pick;
uniform int u_usePick;
out vec4 o;
vec4 spline(float t) {
  float s = 1.0 - t;
  return vec4(s * s * s, 4.0 - 6.0 * t * t + 3.0 * t * t * t, 4.0 - 6.0 * s * s + 3.0 * s * s * s, t * t * t) / 6.0;
}
void main() {
  if (u_kind == 0) {
    ivec2 a = (ivec2(gl_FragCoord.xy) - u_m) * u_f;
    vec4 acc = vec4(0.0);
    for (int y = 0; y < u_f.y; y++) for (int x = 0; x < u_f.x; x++) {
      ivec2 p = a + ivec2(x, y);
      if (u_edge == 0 && (p.x < 0 || p.y < 0 || p.x >= u_big.x || p.y >= u_big.y)) continue;
      acc += texelFetch(u_tex, clamp(p, ivec2(0), u_big - 1), 0);
    }
    o = acc / float(u_f.x * u_f.y);
    return;
  }
  vec2 at = gl_FragCoord.xy / vec2(u_f) + vec2(u_m) - 0.5;
  ivec2 k = ivec2(floor(at));
  vec2 t = at - vec2(k);
  vec4 wx = u_f.x > 1 ? spline(t.x) : vec4(0.0, 1.0, 0.0, 0.0);
  vec4 wy = u_f.y > 1 ? spline(t.y) : vec4(0.0, 1.0, 0.0, 0.0);
  if (u_f.x == 1) k.x = int(gl_FragCoord.x) + u_m.x;
  if (u_f.y == 1) k.y = int(gl_FragCoord.y) + u_m.y;
  ivec2 top = textureSize(u_tex, 0) - 1;
  vec4 acc = vec4(0.0);
  for (int y = 0; y < 4; y++) {
    if (wy[y] == 0.0) continue;
    for (int x = 0; x < 4; x++) if (wx[x] != 0.0) acc += texelFetch(u_tex, clamp(k + ivec2(x - 1, y - 1), ivec2(0), top), 0) * (wx[x] * wy[y]);
  }
  o = acc;
  if (u_usePick == 1) o = mix(texelFetch(u_orig, ivec2(gl_FragCoord.xy), 0), o, u_pick);
}`;

/** The share of σ² a Gaussian cut at ±3σ keeps (every blur here is cut there). */
const CUT = 0.97334;
/** The factor a wide blur works at: the largest power of two that leaves at least four small pixels of sigma (1: full size). */
export const wideFactor = (sigma: number): number => (sigma >= 8 ? 2 ** Math.min(6, Math.floor(Math.log2(sigma / 4))) : 1);
/** The sigma left to blur at factor `f` (small pixels): the blocks and the spline spread the rest. */
export const wideSigma = (sigma: number, f: number): number => (f <= 1 ? sigma : Math.sqrt(Math.max(0, (sigma * sigma) / (f * f) - ((f * f - 1) / (12 * f * f) + 1 / 3) / CUT)));

/** A halo: the coverage (alpha) of u_tex filled with a premultiplied color at an intensity. */
export const HALO = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform vec4 u_color;     // premultiplied
uniform float u_amount;
out vec4 o;
void main() { o = u_color * min(1.0, texelFetch(u_tex, ivec2(gl_FragCoord.xy), 0).a * u_amount); }`;

/**
 * 0.2.4's video effects (`core/effects024.ts` is the CPU reference this mirrors line by line).
 * Positions are frame pixels from the top left. u_kind indexes KINDS_024; 100 is Glow's
 * extraction pass, 101 Unsharp Mask's and 102 Glow's combination with the blurred u_aux.
 */
export const FX24 = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform sampler2D u_aux;
uniform float u_scale;
uniform vec2 u_frame;
uniform int u_kind;
uniform float u_time;
uniform float u_p[24];
uniform vec4 u_c[6];
uniform vec4 u_el[24];
out vec4 o;

const float PI = 3.14159265358979;
vec4 at(vec2 p) {
  vec2 size = u_frame * u_scale;
  vec2 r = clamp(p * u_scale, vec2(0.5), size - 0.5);
  return texture(u_tex, r / vec2(textureSize(u_tex, 0)));
}
vec4 straight(vec4 c) { return c.a > 1e-6 ? vec4(c.rgb / c.a, c.a) : vec4(0.0); }
vec4 premul(vec3 rgb, float a) { return vec4(clamp(rgb, 0.0, 1.0) * a, a); }
float luma(vec3 c) { return 0.299 * c.r + 0.587 * c.g + 0.114 * c.b; }
float smooth_(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
float hash3(int x, int y, int z) {
  uint h = (uint(x) * 0x8da6b343u) ^ (uint(y) * 0xd8163841u) ^ (uint(z) * 0xcb1ab31fu);
  h = (h ^ (h >> 16)) * 0x7feb352du;
  h = (h ^ (h >> 15)) * 0x846ca68bu;
  h = h ^ (h >> 16);
  return float(h) / 4294967296.0;
}
vec3 hsl2rgb(vec3 c) {
  float l = c.z, s = c.y;
  float q = l < 0.5 ? l * (1.0 + s) : l + s - l * s;
  float pp = 2.0 * l - q;
  vec3 t = fract(vec3(c.x + 1.0 / 3.0, c.x, c.x - 1.0 / 3.0));
  vec3 r;
  for (int i = 0; i < 3; i++) {
    float v = t[i];
    r[i] = v < 1.0 / 6.0 ? pp + (q - pp) * 6.0 * v : v < 0.5 ? q : v < 2.0 / 3.0 ? pp + (q - pp) * (2.0 / 3.0 - v) * 6.0 : pp;
  }
  return r;
}
vec3 rgb2hsl(vec3 c) {
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
  float l = (mx + mn) * 0.5, d = mx - mn;
  if (d <= 1e-7) return vec3(0.0, 0.0, l);
  float s = l <= 0.5 ? d / (mx + mn) : d / (2.0 - mx - mn);
  float h;
  if (mx == c.r) h = mod(mod((c.g - c.b) / d, 6.0) + 6.0, 6.0);
  else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
  else h = (c.r - c.g) / d + 4.0;
  return vec3(h / 6.0, s, l);
}
float tri(int dir, float sx, float sy) {
  float a = sx, b = sy;
  if (dir == 1) { a = -sy; b = sx; } else if (dir == 2) { b = -sy; } else if (dir == 3) { a = sy; b = -sx; }
  float qx = abs(a), qy = -b - 0.25;
  return max(qx * sqrt(3.0) * 0.5 + qy * 0.5, -qy) - 0.5;
}
float boxSd(float x, float y, float bx, float by) { float qx = abs(x) - bx, qy = abs(y) - by; return length(max(vec2(qx, qy), 0.0)) + min(max(qx, qy), 0.0); }
float shapeSd(int k, float x, float y) {
  if (k == 0) return length(vec2(x, y)) - 1.0;
  if (k == 1) return (length(vec2(x / 1.5, y)) - 1.0) * 1.2;
  if (k == 2) return (length(vec2(x, y / 1.5)) - 1.0) * 1.2;
  if (k == 3) return boxSd(x, y, 1.5, 1.0);
  if (k == 4) return (abs(x) + abs(y) - 1.0) / sqrt(2.0);
  if (k == 5) return boxSd(x, y, 1.0, 1.0);
  if (k <= 9) return tri(k - 6, x, y);
  int d = k - 10;
  return max(tri(d, x, y), -tri(d, x * 1.7 + (d == 1 ? 1.1 : d == 3 ? -1.1 : 0.0), y * 1.7 + (d == 0 ? 1.1 : d == 2 ? -1.1 : 0.0)));
}
float softCurve(float v, float k) {
  float c = clamp(v, 0.0, 1.0);
  if (k >= 0.0) return c + (c * c * (3.0 - 2.0 * c) - c) * k;
  float inv = 0.5 - sin(asin(clamp(1.0 - 2.0 * c, -1.0, 1.0)) / 3.0);
  return c + (inv - c) * -k;
}

void main() {
  vec2 p = gl_FragCoord.xy / u_scale;
  float x = p.x, y = p.y, w = u_frame.x, h = u_frame.y;
  vec4 own = texelFetch(u_tex, ivec2(gl_FragCoord.xy), 0);
  int k = u_kind;
  if (k == 0 || k == 9) {
    float dx = (x - u_p[0]) / u_p[2], dy = (y - u_p[1]) / u_p[3];
    float rho = length(vec2(dx, dy));
    if (rho >= 1.0 || rho < 1e-9) { o = own; return; }
    if (k == 0) {
      float th = u_p[4] * 2.0 * PI * (1.0 - rho) * (1.0 - rho);
      float cs = cos(th), sn = sin(th);
      o = at(vec2(u_p[0] + (dx * cs + dy * sn) * u_p[2], u_p[1] + (-dx * sn + dy * cs) * u_p[3]));
      return;
    }
    float a = clamp(u_p[4], -1.0, 1.0);
    float rs = a >= 0.0 ? pow(rho, 1.0 + a) : pow(rho, 1.0 / (1.0 - a));
    o = at(vec2(u_p[0] + dx / rho * rs * u_p[2], u_p[1] + dy / rho * rs * u_p[3]));
    return;
  }
  if (k == 1) {
    vec4 s = straight(own);
    if (s.a <= 0.0) { o = vec4(0.0); return; }
    float l = luma(s.rgb);
    int n = int(u_p[5]);
    vec4 g = u_el[0];
    if (l >= u_p[8 + n - 1]) g = u_el[n - 1];
    else for (int i = 0; i < 8; i++) {
      if (i + 1 >= n) break;
      if (l >= u_p[8 + i] && l <= u_p[9 + i]) {
        float t = u_p[9 + i] - u_p[8 + i] > 1e-6 ? (l - u_p[8 + i]) / (u_p[9 + i] - u_p[8 + i]) : 1.0;
        g = mix(u_el[i], u_el[i + 1], t);
        break;
      }
    }
    float m = u_p[6] * g.a;
    o = premul(s.rgb + (g.rgb - s.rgb) * m, s.a);
    return;
  }
  if (k == 2) {
    vec4 s = straight(own);
    if (s.a <= 0.0) { o = vec4(0.0); return; }
    float acc = 0.0;
    for (int j = 1; j <= 48; j++) {
      float f = u_p[3] * float(j) / 48.0;
      vec4 q = straight(at(vec2(x + (u_p[0] - x) * f, y + (u_p[1] - y) * f)));
      acc += max(0.0, luma(q.rgb) - u_p[4]) / max(1e-3, 1.0 - u_p[4]) * q.a * (1.0 - float(j) / 49.0);
    }
    float amt = acc / 48.0 * u_p[2] * 2.0;
    o = premul(s.rgb + u_c[0].rgb * u_c[0].a * amt, s.a);
    return;
  }
  if (k == 3) {
    vec4 s = straight(own);
    if (s.a <= 0.0) { o = vec4(0.0); return; }
    vec3 r = vec3(softCurve(s.r, u_p[0]), softCurve(s.g, u_p[0]), softCurve(s.b, u_p[0]));
    float l = luma(r);
    r = l + (r - l) * u_p[1];
    float v = smooth_(u_p[3], 1.0001, length(vec2((x - w * 0.5) / (w * 0.5), (y - h * 0.5) / (h * 0.5))) / sqrt(2.0)) * u_p[2];
    o = premul(r * (1.0 - v), s.a);
    return;
  }
  if (k == 4) {
    vec4 s = straight(own);
    if (s.a <= 0.0) { o = vec4(0.0); return; }
    if (u_p[1] > 0.5) { o = premul((luma(s.rgb) >= u_p[0] ? u_c[1] : u_c[0]).rgb, s.a); return; }
    o = premul(vec3(s.r >= u_p[0] ? 1.0 : 0.0, s.g >= u_p[0] ? 1.0 : 0.0, s.b >= u_p[0] ? 1.0 : 0.0), s.a);
    return;
  }
  if (k == 5) {
    float dx = u_p[3] * sin(2.0 * PI * (u_p[1] * (y / h) + u_p[5]));
    float dy = u_p[2] * sin(2.0 * PI * (u_p[0] * (x / w) + u_p[4]));
    o = at(vec2(x - dx, y - dy));
    return;
  }
  if (k == 6) {
    float lx = mod(x - u_p[0] + u_p[2] * 0.5, u_p[2]) - u_p[2] * 0.5;
    float ly = mod(y - u_p[1] + u_p[3] * 0.5, u_p[3]) - u_p[3] * 0.5;
    float sd = shapeSd(int(u_p[5]), lx / u_p[4], ly / u_p[4]) * u_p[4];
    float f = max(0.5, u_p[7]);
    float inside = 1.0 - smooth_(-f, f, sd);
    float band = u_p[8] > 0.0 ? smooth_(-0.5, 0.5, sd) * (1.0 - smooth_(u_p[8] - 0.5, u_p[8] + 0.5, sd)) : 0.0;
    vec4 border = vec4(u_c[0].rgb, 1.0);
    if (u_p[6] < 0.5) { o = own * inside + border * band; return; }
    o = own * (1.0 - inside) * (1.0 - band) + border * band;
    return;
  }
  if (k == 7) {
    if (u_p[3] <= 0.0) { o = own; return; }
    float dx = x - u_p[0], dy = y - u_p[1];
    float r = length(vec2(dx, dy));
    float phi = atan(dy, dx);
    if (u_p[2] < 0.5) {
      float n = max(3.0, floor(720.0 * (1.0 - u_p[3]) + 6.0 * u_p[3] + 0.5));
      float st = 2.0 * PI / n;
      float q = (floor(phi / st) + 0.5) * st;
      o = at(vec2(u_p[0] + r * cos(q), u_p[1] + r * sin(q)));
      return;
    }
    float ring = max(1.0, u_p[3] * u_p[4] * 0.25);
    float rq = (floor(r / ring) + 0.5) * ring;
    o = at(vec2(u_p[0] + rq * cos(phi), u_p[1] + rq * sin(phi)));
    return;
  }
  if (k == 8) {
    int frame = int(floor(u_time * 60.0));
    float sy = y + u_p[3] * u_time * h;
    sy -= floor(sy / h) * h;
    int line = int(floor(sy / 2.0));
    float sx = x + u_p[4] * w * 0.02 * (hash3(line, frame, 7) - 0.5) * 2.0;
    vec4 c = straight(at(vec2(sx, sy)));
    vec4 l0 = straight(at(vec2(sx - 2.0, sy)));
    vec4 r0 = straight(at(vec2(sx + 2.0, sy)));
    c.rgb += ((l0.rgb + r0.rgb) * 0.5 - c.rgb) * (u_p[5] * 0.5);
    float scan = 1.0 - u_p[0] * 0.5 * (1.0 + cos(2.0 * PI * y / u_p[1]));
    float n = (hash3(int(floor(x)), int(floor(y)), frame) - 0.5) * u_p[2];
    o = premul((c.rgb + u_p[6] * c.rgb * c.rgb) * scan + n, c.a);
    return;
  }
  if (k == 11) {
    float X = (floor(x / u_p[0]) + 0.5) * u_p[0];
    float Y = (floor(y / u_p[1]) + 0.5) * u_p[1];
    o = at(vec2(min(w - 0.5, X), min(h - 0.5, Y)));
    return;
  }
  if (k == 13) {
    int frame = int(floor(u_time * 24.0));
    float jy = u_p[1] * (hash3(frame, 1, 11) - 0.5) * 2.0;
    vec4 s = straight(at(vec2(x, y + jy)));
    if (s.a <= 0.0) { o = vec4(0.0); return; }
    if (u_p[6] > 0.5) s.rgb = vec3((s.r + s.g + s.b) / 3.0);
    float l = luma(s.rgb);
    vec3 c = s.rgb + (l * u_c[0].rgb - s.rgb) * u_p[5];
    float fl = 1.0 + u_p[2] * 0.3 * (hash3(frame, 2, 11) - 0.5) * 2.0;
    float g = u_p[0] * 0.25 * (hash3(int(floor(x)), int(floor(y)), frame) - 0.5);
    int cx = int(floor(x / 32.0)), cy = int(floor(y / 32.0));
    float dust = 0.0;
    if (hash3(cx, cy, frame + 101) < u_p[3] * 0.05) {
      float px = (float(cx) + hash3(cx, cy, frame + 102)) * 32.0;
      float py = (float(cy) + hash3(cx, cy, frame + 103)) * 32.0;
      float r = 1.0 + 2.0 * hash3(cx, cy, frame + 104);
      dust = 1.0 - smooth_(r - 0.5, r + 0.5, length(vec2(x - px, y - py)));
    }
    float scratch = 0.0;
    for (int i = 0; i < 3; i++) {
      if (hash3(frame, i, 21) < u_p[4] * 0.5) {
        float lx = hash3(frame, i, 22) * w;
        scratch = max(scratch, 1.0 - smooth_(0.5, 1.5, abs(x - lx)));
      }
    }
    o = premul((c * fl + g) * (1.0 - 0.8 * dust) * (1.0 - 0.5 * scratch), s.a);
    return;
  }
  if (k == 14) {
    vec4 s = straight(own);
    if (s.a <= 0.0) { o = vec4(0.0); return; }
    vec3 hsl = rgb2hsl(clamp(s.rgb, 0.0, 1.0));
    float sm = u_p[8];
    float dh = abs(hsl.x - u_p[0]);
    dh = min(dh, 1.0 - dh);
    float mh = 1.0 - smooth_(u_p[3], u_p[3] + sm / 6.0 + 1e-4, dh);
    float bs = smooth_(u_p[4] - sm * 0.1 - 1e-4, u_p[4], hsl.y) * (1.0 - smooth_(u_p[5], u_p[5] + sm * 0.1 + 1e-4, hsl.y));
    float bl = smooth_(u_p[6] - sm * 0.1 - 1e-4, u_p[6], hsl.z) * (1.0 - smooth_(u_p[7], u_p[7] + sm * 0.1 + 1e-4, hsl.z));
    float m = mh * bs * bl;
    if (u_p[14] > 0.5) m = 1.0 - m;
    if (u_p[15] > 0.5) { o = premul(vec3(m), s.a); return; }
    vec3 r = hsl2rgb(vec3(fract(hsl.x + u_p[9]), hsl.y * u_p[10], hsl.z));
    r = pow(max(vec3(0.0), clamp(r, 0.0, 1.0) * u_p[11] + u_p[12]), vec3(1.0 / u_p[13]));
    o = premul(s.rgb + (r - s.rgb) * m, s.a);
    return;
  }
  if (k == 15) {
    vec4 s = straight(own);
    if (s.a <= 0.0) { o = vec4(0.0); return; }
    float l = clamp(luma(s.rgb), 0.0, 1.0);
    vec3 t = u_c[0].rgb;
    vec3 tone = l < 0.5 ? 2.0 * l * t : t + (2.0 * l - 1.0) * (1.0 - t);
    o = premul(s.rgb + (tone - s.rgb) * u_p[0], s.a);
    return;
  }
  if (k == 16) {
    vec4 s = straight(own);
    float acc = 0.0;
    int rays = int(floor(u_p[1] + 0.5));
    for (int r = 0; r < 16; r++) {
      if (r >= rays) break;
      float a = u_p[3] + 2.0 * PI * float(r) / float(rays);
      vec2 d = vec2(cos(a), sin(a));
      for (int j = 1; j <= 16; j++) {
        vec4 q = straight(at(p - d * (u_p[2] * float(j) / 16.0)));
        acc += max(0.0, luma(q.rgb) - u_p[0]) / max(1e-3, 1.0 - u_p[0]) * q.a * (1.0 - float(j) / 17.0);
      }
    }
    float amt = acc / 16.0 * u_p[4];
    vec4 sc = u_c[0];
    o = vec4(clamp(own.rgb + sc.rgb * sc.a * amt, 0.0, 1.0), clamp(s.a + amt * sc.a, 0.0, 1.0));
    return;
  }
  if (k == 17) {
    vec4 lc = u_c[0];
    float d0 = length(vec2(x - u_p[0], y - u_p[1])) / max(1.0, u_p[5] * 0.08);
    float glow = exp(-d0 * d0) + 0.25 * exp(-d0 * 0.8);
    vec3 add = lc.rgb * glow;
    int n = int(floor(u_p[8] + 0.5));
    for (int i = 0; i < 24; i++) {
      if (i >= n) break;
      vec4 e = u_el[i];
      float ex = u_p[0] + (u_p[6] - u_p[0]) * (1.0 + e.x);
      float ey = u_p[1] + (u_p[7] - u_p[1]) * (1.0 + e.x);
      float r = e.y * u_p[5] * 0.5 + 1.0;
      float disc = (1.0 - smooth_(r * 0.7, r, length(vec2(x - ex, y - ey)))) * e.z;
      vec3 hue = hsl2rgb(vec3(e.w, 0.6, 0.6));
      add += disc * (hue + (lc.rgb - hue) * u_p[2]);
    }
    float m = u_p[3] * u_p[4];
    o = vec4(clamp(own.rgb + add * m, 0.0, 1.0), clamp(own.a + max(add.r, max(add.g, add.b)) * m, 0.0, 1.0));
    return;
  }
  if (k == 18) {
    float d = min(min(x, y), min(w - x, h - y));
    vec4 bc = u_c[0];
    if (u_p[0] > 1.5 || u_p[0] < 0.5) {
      float m = (u_p[0] > 1.5 ? 1.0 - smooth_(u_p[1] - 0.5, u_p[1] + 0.5, d) : 1.0 - smooth_(0.0, u_p[1], d)) * bc.a;
      o = vec4(own.rgb + (bc.rgb - own.rgb) * m, own.a + (1.0 - own.a) * m);
      return;
    }
    if (d >= u_p[1]) { o = own; return; }
    float nx = d == x ? -1.0 : d == w - x ? 1.0 : 0.0;
    float ny = d == y ? -1.0 : d == h - y ? 1.0 : 0.0;
    float shade = nx * cos(u_p[2]) + ny * -sin(u_p[2]);
    vec4 s = straight(own);
    o = premul(s.rgb * (1.0 + 0.6 * shade * (1.0 - d / u_p[1])), s.a);
    return;
  }
  if (k == 100) {
    vec4 c = straight(own);
    float b = max(0.0, luma(c.rgb) - u_p[0]) / max(1e-3, 1.0 - u_p[0]) * c.a * u_c[0].a;
    o = vec4(clamp(c.rgb * u_c[0].rgb, 0.0, 1.0) * b, b);
    return;
  }
  vec4 b = texelFetch(u_aux, ivec2(gl_FragCoord.xy), 0);
  if (k == 101) {
    vec4 s = straight(own);
    if (s.a <= 0.0) { o = vec4(0.0); return; }
    vec4 bs = straight(b);
    float diff = luma(s.rgb) - luma(bs.rgb);
    if (abs(diff) < u_p[2]) { o = own; return; }
    o = premul(s.rgb + u_p[0] * (s.rgb - bs.rgb), s.a);
    return;
  }
  if (k == 102) { o = clamp(own + b * u_p[2], 0.0, 1.0); return; }
  o = own;
}`;

/**
 * Custom compositors (0.2.4; `core/compositors.ts` is the reference). Inputs:
 * u_below (what is below: the base the track's Level mixes back to), u_src
 * (the input drawn), u_map (the input that guides), u_heights (Height Map's
 * smoothed heights in r). Positions are frame pixels, top-down
 * (gl_FragCoord / u_scale; targets are y-down). Reads are bilinear between
 * pixel centres with texelFetch: the drawn input transparent outside or
 * tiled (wrap), the guiding inputs with edges held.
 */
export const CUSTOM_COMPOSITE = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_below;
uniform sampler2D u_src;
uniform sampler2D u_map;
uniform sampler2D u_heights;
uniform float u_scale;
uniform vec2 u_frame;
uniform ivec2 u_rs;          // render size
uniform int u_kind;          // 0 displacement, 1 height, 2 bump
uniform float u_level;
uniform vec4 u_a;            // displacement: reach x, reach y (frame px), x channel, y channel | bump: source xyz, light type
uniform vec4 u_b;            // displacement: alpha scales, wrap | height: channel, invert, alpha scales, wrap | bump: destination xy, focus, shininess
uniform vec4 u_c;            // height: amplitude (px), elevation depth (px), height scale | bump: intensity, ambience, height, channel
uniform vec4 u_d;            // bump: white is high
uniform int u_packed;        // Height Map: heights in 16-bit fixed point (r, g)
out vec4 o;

int wrapI(int i, int s) { return i - s * int(floor(float(i) / float(s))); }
vec4 texelEdge(sampler2D t, ivec2 i, bool wrap) {
  if (wrap) i = ivec2(wrapI(i.x, u_rs.x), wrapI(i.y, u_rs.y));
  else if (i.x < 0 || i.y < 0 || i.x >= u_rs.x || i.y >= u_rs.y) return vec4(0.0);
  return texelFetch(t, i, 0);
}
vec4 sampleEdge(sampler2D t, vec2 p, bool wrap) {
  vec2 f = p * u_scale - 0.5;
  vec2 fl = floor(f);
  vec2 uv = f - fl;
  ivec2 i = ivec2(fl);
  vec4 a = texelEdge(t, i, wrap), b = texelEdge(t, i + ivec2(1, 0), wrap), c = texelEdge(t, i + ivec2(0, 1), wrap), d = texelEdge(t, i + ivec2(1, 1), wrap);
  return (a * (1.0 - uv.x) + b * uv.x) * (1.0 - uv.y) + (c * (1.0 - uv.x) + d * uv.x) * uv.y;
}
vec4 texelHeld(sampler2D t, ivec2 i) { return texelFetch(t, clamp(i, ivec2(0), u_rs - 1), 0); }
vec4 sampleHeld(sampler2D t, vec2 p) {
  vec2 f = clamp(p * u_scale, vec2(0.5), vec2(u_rs) - 0.5) - 0.5;
  vec2 fl = floor(f);
  vec2 uv = f - fl;
  ivec2 i = ivec2(fl);
  vec4 a = texelHeld(t, i), b = texelHeld(t, i + ivec2(1, 0)), c = texelHeld(t, i + ivec2(0, 1)), d = texelHeld(t, i + ivec2(1, 1));
  return (a * (1.0 - uv.x) + b * uv.x) * (1.0 - uv.y) + (c * (1.0 - uv.x) + d * uv.x) * uv.y;
}
vec4 straight(vec4 c) { return c.a > 1e-6 ? vec4(c.rgb / c.a, c.a) : vec4(0.0); }
float pick(vec4 c, int ch) { return ch == 0 ? c.r : ch == 1 ? c.g : ch == 2 ? c.b : c.a; }
float displacement(vec4 m, int ch, bool alphaScales) {
  if (m.a <= 0.0) return 0.0;
  float s = pick(m, ch) / m.a;
  float v = alphaScales ? 128.0 / 255.0 + (s - 128.0 / 255.0) * m.a : s;
  return (255.0 * v - 128.0) / 128.0;
}
float bumpHeight(vec2 p) {
  float v = pick(straight(sampleHeld(u_map, p)), int(u_c.w));
  return u_d.x > 0.5 ? v : 1.0 - v;
}
float hTexel(ivec2 i) {
  vec4 c = texelFetch(u_heights, clamp(i, ivec2(0), u_rs - 1), 0);
  return u_packed == 1 ? (floor(c.r * 255.0 + 0.5) * 256.0 + floor(c.g * 255.0 + 0.5)) / 65535.0 : c.r;
}
float H(vec2 p) {
  vec2 f = clamp(p * u_scale, vec2(0.5), vec2(u_rs) - 0.5) - 0.5;
  vec2 fl = floor(f);
  vec2 uv = f - fl;
  ivec2 i = ivec2(fl);
  float v = (hTexel(i) * (1.0 - uv.x) + hTexel(i + ivec2(1, 0)) * uv.x) * (1.0 - uv.y) + (hTexel(i + ivec2(0, 1)) * (1.0 - uv.x) + hTexel(i + ivec2(1, 1)) * uv.x) * uv.y;
  return v * u_c.x;
}

void main() {
  vec2 p = gl_FragCoord.xy / u_scale;
  vec4 below = texelFetch(u_below, ivec2(gl_FragCoord.xy), 0);
  vec4 own = sampleEdge(u_src, p, false);
  vec4 r;
  if (u_kind == 0) {
    vec4 m = sampleHeld(u_map, p);
    bool as_ = u_b.x > 0.5;
    vec2 d = vec2(displacement(m, int(u_a.z), as_) * u_a.x, displacement(m, int(u_a.w), as_) * u_a.y);
    r = sampleEdge(u_src, p + d, u_b.y > 0.5);
  } else if (u_kind == 1) {
    float depth = H(p) * u_c.z + u_c.y;
    float gx = (H(p + vec2(1.0, 0.0)) - H(p - vec2(1.0, 0.0))) * 0.5;
    float gy = (H(p + vec2(0.0, 1.0)) - H(p - vec2(0.0, 1.0))) * 0.5;
    r = depth > 0.0 ? sampleEdge(u_src, p + vec2(gx, gy) * depth, u_b.w > 0.5) : own;
  } else {
    vec4 cs = straight(own);
    if (cs.a <= 0.0) r = vec4(0.0);
    else {
      float gx = (bumpHeight(p + vec2(1.0, 0.0)) - bumpHeight(p - vec2(1.0, 0.0))) * 0.5;
      float gy = (bumpHeight(p + vec2(0.0, 1.0)) - bumpHeight(p - vec2(0.0, 1.0))) * 0.5;
      float k = 8.0 * u_c.z;
      vec3 n = normalize(vec3(-gx * k, gy * k, 1.0));
      float half_ = max(u_frame.x, u_frame.y) * 0.5;
      vec3 P = vec3((p.x - u_frame.x * 0.5) / half_, -(p.y - u_frame.y * 0.5) / half_, 0.0);
      vec3 S = u_a.xyz;
      vec3 L;
      float spot = 1.0;
      if (u_a.w < 0.5) L = S;
      else {
        L = S - P;
        if (u_a.w < 1.5) {
          vec3 axis = vec3(u_b.xy, 0.0) - S;
          float al = length(axis);
          float ll = length(L);
          float cosA = -dot(L, axis) / (max(al, 1e-9) * max(ll, 1e-9));
          float cone = cos(u_b.z * 0.785398163397448);
          spot = clamp((cosA - cone) / max(1e-5, 1.0 - cone), 0.0, 1.0);
        }
      }
      L = length(L) > 0.0 ? normalize(L) : vec3(0.0, 0.0, 1.0);
      float diffuse = max(0.0, dot(n, L)) * spot;
      vec3 Hh = vec3(L.xy, L.z + 1.0);
      float nh = max(0.0, dot(n, Hh) / max(length(Hh), 1e-9));
      float specular = u_b.w * pow(nh, 2.0 + 98.0 * u_b.w) * spot;
      float m = u_c.y + 4.0 * u_c.x * diffuse;
      float add = 4.0 * u_c.x * specular;
      r = vec4(clamp(cs.rgb * m + add, 0.0, 1.0) * cs.a, cs.a);
    }
  }
  o = mix(below, r, clamp(u_level, 0.0, 1.0));
}`;

/**
 * Height Map's heights (0.2.4): u_kind 0 writes the map's unsmoothed height
 * (`heightValue`) at each pixel; 1 smooths along u_dir with u_n Gaussian taps
 * every u_step pixels, edges held (`smoothPass`). Heights are in r; with
 * u_packed (no float targets) they are 16-bit fixed point in r and g.
 */
export const HEIGHTS = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_tex;
uniform int u_kind;
uniform vec4 u_b;            // channel (0 intensity, 1-3 rgb), invert, alpha scales
uniform ivec2 u_dir;
uniform int u_n;
uniform int u_step;
uniform float u_sigma;
uniform int u_packed;
out vec4 o;
float decode(vec4 c) { return u_packed == 1 ? (floor(c.r * 255.0 + 0.5) * 256.0 + floor(c.g * 255.0 + 0.5)) / 65535.0 : c.r; }
vec4 encode(float h) {
  if (u_packed == 0) return vec4(h, 0.0, 0.0, 1.0);
  float q = floor(clamp(h, 0.0, 1.0) * 65535.0 + 0.5);
  return vec4(floor(q / 256.0) / 255.0, mod(q, 256.0) / 255.0, 0.0, 1.0);
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (u_kind == 0) {
    vec4 m = texelFetch(u_tex, p, 0);
    int ch = int(u_b.x);
    float sum = ch == 0 ? (m.r + m.g + m.b) / 3.0 : ch == 1 ? m.r : ch == 2 ? m.g : m.b;
    float v = u_b.z > 0.5 ? sum : (m.a > 1e-6 ? sum / m.a : 0.0);
    v = clamp(v, 0.0, 1.0);
    o = encode(u_b.y > 0.5 ? 1.0 - v : v);
    return;
  }
  ivec2 size = textureSize(u_tex, 0);
  float k = -0.5 / (u_sigma * u_sigma);
  float acc = 0.0;
  float total = 0.0;
  for (int i = -128; i <= 128; i++) {
    if (i < -u_n || i > u_n) continue;
    int d = i * u_step;
    float w = exp(k * float(d * d));
    acc += decode(texelFetch(u_tex, clamp(p + u_dir * d, ivec2(0), size - 1), 0)) * w;
    total += w;
  }
  o = encode(acc / total);
}`;
