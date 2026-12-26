import STAGE_BODY from './glsl/stage.frag?raw'

/**
 * GLSL ES 3.00 shaders for the 2D visual engine.
 * Stage effects 5..16 are compiled per effect from the adapted Amazing VR
 * stage.frag; core effects 0..4, overlays, post-processing and history passes
 * live here.
 */

export function buildStageShader(effect: number): string {
  return `#version 300 es
#define STAGE_EFFECT ${effect}
precision highp float;
precision highp int;
${STAGE_BODY}
`
}

export const FULLSCREEN_VERT = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`

/** Shared helpers/uniforms for core backdrop, overlays and post (no stage file). */
const CORE_COMMON = `
precision highp float;
precision highp int;

uniform float uAspect;
uniform float uTime;
uniform vec3 uPalette[5];
uniform vec4 uSignals;
uniform vec4 uSignals2;
uniform vec4 uEnergies;
uniform float uFxBeat;
uniform vec4 uAudio;
uniform vec2 uAudio2;
uniform vec4 uAxes;
uniform vec4 uPointer;
uniform vec4 uMotion;

const float MD_PI = 3.141592653589793;
const float MD_TAU = 6.283185307179586;

float bandBass() { return clamp(uAudio.x, 0.0, 1.0); }
float bandMid() { return clamp(uAudio.y, 0.0, 1.0); }
float bandHigh() { return clamp(uAudio.z, 0.0, 1.0); }
float bandLevel() { return clamp(uAudio.w, 0.0, 1.0); }
float bandBeat() { return clamp(uAudio2.x, 0.0, 1.0); }
float ctrlD() { return clamp((uSignals.w - 0.5) * 2.0, -1.5, 1.5); }
float ctrlS() { return clamp((uSignals.z - 0.5) * 2.0, -1.5, 1.5); }
float ctrlM() { return clamp((uSignals.y - 0.5) * 2.0, -1.5, 1.5); }

vec3 pal(float x) {
    x = clamp(x, 0.0, 1.0) * 4.0;
    int i = int(floor(x));
    float f = x - float(i);
    f = f * f * (3.0 - 2.0 * f);
    int j = min(i + 1, 4);
    return mix(uPalette[i].rgb, uPalette[j].rgb, f);
}
vec3 palCyc(float x) {
    x = fract(x) * 4.0;
    int i = int(floor(x)) % 4;
    float f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(uPalette[i].rgb, uPalette[i + 1].rgb, f);
}
mat2 rot2(float a) {
    float c = cos(a), s = sin(a);
    return mat2(c, -s, s, c);
}
float hash11(float p) {
    p = fract(p * 0.1031);
    p *= p + 33.33;
    p *= p + p;
    return fract(p);
}
float hash21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm3(vec2 p) {
    float s = 0.0, a = 0.5;
    mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 3; i++) {
        s += a * vnoise(p);
        p = m * p * 2.07 + 7.3;
        a *= 0.5;
    }
    return s / 0.875;
}
`

/* ------------------------------------------------------------------ */
/* Core backdrop (effects 0..4) — adapted Amazing VR backdropSpace     */
/* ------------------------------------------------------------------ */

export const CORE_BACKDROP_FRAG = `#version 300 es
${CORE_COMMON}
in vec2 vUv;
out vec4 outColor;

vec3 backdropSpace(vec2 p, vec2 uv, float t) {
    float aB = bandBass(), aM = bandMid(), aH = bandHigh(), aBt = bandBeat();
    float cD = ctrlD(), cS = ctrlS(), cM = ctrlM();
    float r = length(p);
    float a = atan(p.y, p.x);
    float n = fbm3(p * 3.2 + vec2(t * 0.04, -t * 0.03));
    vec3 col = mix(pal(0.0) * 0.035, pal(0.2) * 0.12, smoothstep(0.65, 0.05, r));
    col += pal(0.55) * 0.10 * smoothstep(0.45, 0.85, n) * (0.5 + 0.5 * smoothstep(0.9, 0.1, r));
    // Concentric Zome-like halo (extended to the panoramic width).
    float rings = 0.5 + 0.5 * sin(r * (38.0 + 12.0 * aM + 6.0 * cM) - t * (0.7 + 0.9 * aM) + a * 3.0 + n * 5.0);
    col += pal(0.35) * pow(rings, 6.0) * 0.16 * smoothstep(0.9, 0.25, r) * (0.8 + 0.6 * aH + 0.25 * cD);
    col += pal(0.85) * exp(-r * r * (16.0 + 6.0 * aB + 3.0 * cM)) * (0.10 + 0.24 * aB + 0.08 * aBt + 0.05 * cM);
    // Stars across the full aspect.
    vec2 starUV = uv * vec2(uAspect * 120.0, 120.0);
    vec2 cell = floor(starUV);
    vec2 f = fract(starUV) - 0.5;
    float h = hash21(cell);
    col += vec3(0.8, 0.9, 1.0) * step(0.955 - 0.030 * aH - 0.02 * cD, h) * smoothstep(0.18, 0.0, length(f - (hash22(cell) - 0.5) * 0.6))
           * (0.5 + 0.5 * sin(t * (2.0 + 3.0 * aH) + h * 80.0)) * (1.0 + 1.6 * aH);
    // Zome-scale concentric ring motifs on the sides for wide frames.
    float side = smoothstep(0.85, 2.4, abs(p.x));
    float sideRings = 0.5 + 0.5 * sin(length(vec2(abs(p.x) - 1.45, p.y)) * (30.0 + 8.0 * cS) - t * 0.8);
    col += pal(0.5) * pow(sideRings, 8.0) * 0.08 * side * (0.8 + 0.4 * aH);
    col *= 0.92 + 0.14 * aB + 0.10 * aM;
    // MATA 2D controller response even when the overlays are sparse.
    col += pal(0.62 + 0.16 * cS) * 0.045 * smoothstep(0.35, 0.95, n) * (0.6 + 0.4 * sin(t * 0.6 + cS * 2.0)) * abs(cS + 0.4 * cD);
    return col;
}

void main() {
    vec2 p = vec2((vUv.x - 0.5) * uAspect, vUv.y - 0.5);
    vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
    vec3 col = backdropSpace(p, uv, uTime);
    outColor = vec4(max(col, 0.0), 1.0);
}
`

/* ------------------------------------------------------------------ */
/* Petal / crystal instanced overlay (mesh.frag / buildMeshes port)     */
/* ------------------------------------------------------------------ */

export const PETAL_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner; // unit quad, -1..1
layout(location = 1) in vec4 aInst0; // xP, yP, angle, length
layout(location = 2) in vec4 aInst1; // widthRatio, hue, glow, phase
layout(location = 3) in vec4 aInst2; // seed, kind (0 petal / 1 crystal), unfold, twist
uniform float uAspect;
out vec2 vLocal;
out vec3 vInfo;
out vec3 vInfo2;
void main() {
    float kind = aInst2.y;
    vec2 c;
    float u = aCorner.x * 0.5 + 0.5;
    float v = aCorner.y * 0.5 + 0.5;
    if (kind < 0.5) {
        c = vec2((u - 0.5) * aInst0.w * aInst1.x, v * aInst0.w);
    } else {
        c = vec2((u - 0.5) * aInst0.w * 0.72, (v - 0.5) * aInst0.w * 1.24);
    }
    float ca = cos(aInst0.z), sa = sin(aInst0.z);
    vec2 rot = vec2(c.x * ca - c.y * sa, c.x * sa + c.y * ca);
    vec2 p = aInst0.xy + rot;
    gl_Position = vec4(p.x * 2.0 / uAspect, p.y * 2.0, 0.0, 1.0);
    vLocal = vec2(u, v);
    vInfo = vec3(aInst1.y, aInst1.z, aInst1.w);
    vInfo2 = vec3(aInst2.x, kind, aInst2.z);
}
`

export const PETAL_FRAG = `#version 300 es
${CORE_COMMON}
uniform sampler2D uTex0;
uniform float uRdMode;
in vec2 vLocal;
in vec3 vInfo;
in vec3 vInfo2;
out vec4 outColor;

void main() {
    float hue = vInfo.x, glow = vInfo.y, phase = vInfo.z;
    float seed = vInfo2.x, kind = vInfo2.y, unfold = vInfo2.z;
    float aB = bandBass(), aM = bandMid(), aH = bandHigh(), aLv = bandLevel(), aBt = bandBeat();
    float u = vLocal.x, v = vLocal.y;
    float nx = (u - 0.5) * 2.0;
    float shape = pow(sin(MD_PI * pow(max(v, 1e-4), 0.78)), 0.90) * (1.0 - 0.22 * v);
    float alpha = 0.0;
    vec3 col = vec3(0.0);

    if (uRdMode > 0.5) {
        // --- Turing Bloom petal (mesh.frag RD branch, adapted to 2D)
        if (kind < 0.5) {
            if (abs(nx) > shape) discard;
        } else {
            float dd = abs(nx) * 1.1 + abs((v - 0.5) * 2.0) * 0.82;
            if (dd > 1.0) discard;
        }
        vec2 rdUv = vec2(u, v) * vec2(0.92, 1.82) + vec2(phase, seed * 1.7)
                  + vec2(0.055 * aM + 0.02 * ctrlS(), 0.075 * aH) * (0.6 + 0.4 * sin(uTime * 0.9));
        float B = texture(uTex0, rdUv).g;
        B = clamp(B * (0.90 + 0.16 * aB + 0.10 * aM + 0.06 * ctrlD()) + 0.05 * aH, 0.0, 1.2);
        float bx = texture(uTex0, rdUv + vec2(0.014, 0.0)).g - texture(uTex0, rdUv - vec2(0.014, 0.0)).g;
        float by = texture(uTex0, rdUv + vec2(0.0, 0.014)).g - texture(uTex0, rdUv - vec2(0.0, 0.014)).g;
        float relief = (bx * 0.65 + by * 0.85) * (1.0 + 0.35 * aH + 0.30 * ctrlD()) * 5.0;
        float t = clamp(0.06 + B * 0.86 + relief * 0.55, 0.0, 1.0);
        vec3 pcol = pal(t);
        pcol = mix(pcol, pal(0.98), smoothstep(0.70, 1.0, B) * 0.30);
        pcol = mix(pcol, pal(0.16), smoothstep(0.22, 0.02, B) * 0.55);
        float r2 = clamp(1.0 - nx * nx, 0.0, 1.0);
        vec3 N = normalize(vec3(nx * 0.9, (v - 0.4) * 0.55, sqrt(r2) + 0.05));
        float ndv = abs(N.z);
        float ndl = abs(dot(N, normalize(vec3(0.35, 0.65, 0.62))));
        float rim = pow(1.0 - ndv, 2.1);
        col = pcol * (0.40 + 0.72 * ndl) * (1.02 + 0.70 * B + relief * 1.15);
        col += pcol * rim * 0.62;
        col += pal(0.98) * smoothstep(0.60, 0.85, B) * 0.10;
        col += pal(0.92) * max(relief, 0.0) * 0.95 * (1.0 + 0.35 * aH);
        col *= 0.94 + 0.10 * aB + 0.06 * aLv + 0.04 * aBt;
        col = mix(col, pcol * 0.36 + pal(0.14) * 0.10, smoothstep(0.55, 0.18, B) * 0.45);
        col += mix(pal(0.62), pal(0.98), 0.5) * smoothstep(0.88, 1.0, v) * 0.38;
        col += pcol * pow(abs(nx), 3.0) * 0.34 * rim;
        col *= 1.0 + 0.25 * glow * (0.5 + 0.5 * sin(uTime * 1.8 + phase * 7.0));
        col *= 0.98 + 0.12 * uEnergies.w;
        col *= 0.94 + 0.10 * ctrlD() + 0.08 * ctrlM();
        alpha = kind < 0.5
            ? smoothstep(0.0, 0.06, shape - abs(nx)) * smoothstep(0.0, 0.04, v) * (1.0 - smoothstep(0.96, 1.0, v))
            : smoothstep(1.0, 0.78, abs(nx) * 1.1 + abs((v - 0.5) * 2.0) * 0.82);
        outColor = vec4(max(col, 0.0) * alpha, 1.0);
        return;
    }

    if (kind < 0.5) {
        // --- Luminous palette-mapped petal (mesh.frag + buildMeshes palette formula)
        if (abs(nx) > shape) discard;
        float edge = smoothstep(0.0, 0.09, shape - abs(nx));
        vec3 base = pal(clamp(hue + 0.14 * aM + 0.06 * ctrlD() + 0.03 * sin(v * 5.0 + phase * 6.0), 0.0, 1.0));
        float r2 = clamp(1.0 - nx * nx, 0.0, 1.0);
        vec3 N = normalize(vec3(nx * 0.9, (v - 0.4) * 0.55, sqrt(r2) + 0.06));
        float ndv = abs(N.z);
        float ndl = abs(dot(N, normalize(vec3(0.35, 0.65, 0.62))));
        float diff = 0.24 + 0.76 * ndl;
        float rim = pow(1.0 - ndv, 2.3);
        float vein = 0.5 + 0.5 * sin((u - 0.5) * 17.0 + sin(v * 13.0 + uTime * 0.7 + phase * 6.0) * 1.3);
        float midrib = exp(-pow((u - 0.5) * 9.0, 2.0));
        float grad = 0.80 + 0.30 * smoothstep(0.15, 0.95, v);
        col = base * diff * grad * (0.86 + 0.20 * vein);
        col = mix(col, base * 1.30 + pal(0.95) * 0.14, midrib * 0.22);
        col = mix(col, base * 0.48, smoothstep(0.42, 1.0, abs(nx)) * 0.35 * (1.0 - ndv));
        col += base * rim * 0.58 * (1.0 + 0.25 * aH + 0.15 * ctrlD()) + pal(0.95) * pow(rim, 3.0) * 0.20 * glow * (1.0 + 0.35 * aH);
        col += base * 0.20 * smoothstep(0.70, 1.0, v) * glow * (1.0 + 0.20 * aB);
        vec2 tip = vec2(u - 0.5, v - 0.92);
        col += pal(0.98) * exp(-dot(tip, tip) * 160.0) * 0.32 * glow * (1.0 + 0.3 * ctrlD());
        float pulse = 0.5 + 0.5 * sin(uTime * 2.1 + phase * 6.3 + seed * 5.0);
        col *= 1.0 + 0.16 * glow * pulse + 0.10 * uFxBeat * glow;
        col *= 0.94 + 0.10 * aB + 0.06 * aLv + 0.04 * aBt;
        col *= 0.98 + 0.12 * uEnergies.w;
        col *= 0.94 + 0.12 * ctrlD() + 0.10 * ctrlM();
        alpha = edge * smoothstep(0.0, 0.04, v) * (1.0 - smoothstep(0.96, 1.0, v)) * 0.92;
    } else {
        // --- Faceted crystal
        vec2 c = vec2(nx, (v - 0.5) * 2.0);
        float dd = abs(c.x) * 1.1 + abs(c.y) * 0.82;
        if (dd > 1.0) discard;
        float edge = smoothstep(1.0, 0.84, dd);
        vec3 base = pal(clamp(hue + 0.08 * aM + 0.10 * glow + 0.05 * ctrlD(), 0.0, 1.0));
        float facet = 0.62 + 0.38 * (c.y > 0.0 ? 1.0 : 0.6 + 0.4 * abs(c.x));
        float core = exp(-dot(c, c) * 2.6);
        float rim = smoothstep(0.55, 0.92, dd);
        col = base * (0.75 + 0.55 * facet) * (0.85 + 0.35 * core);
        col += pal(0.98) * rim * 0.75 + pal(0.95) * core * 0.5;
        col *= 1.0 + 0.25 * glow * (0.6 + 0.4 * sin(uTime * 2.4 + phase * 5.0 + uFxBeat * 2.0) + 0.25 * ctrlM());
        col *= 0.95 + 0.10 * aB + 0.08 * aH;
        col *= 0.96 + 0.08 * ctrlD();
        alpha = edge * 0.95;
    }
    outColor = vec4(max(col, 0.0) * alpha, 1.0);
}
`

/* ------------------------------------------------------------------ */
/* Ribbon pattern-brush pipeline (ribbon.frag port)                    */
/* ------------------------------------------------------------------ */

export const RIBBON_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec2 aUv;
uniform float uAspect;
out vec2 vUv;
void main() {
    vUv = aUv;
    gl_Position = vec4(aPos.x * 2.0 / uAspect, aPos.y * 2.0, 0.0, 1.0);
}
`

export const RIBBON_FRAG = `#version 300 es
${CORE_COMMON}
uniform sampler2D uPattern;
uniform float uLayer;
uniform float uMask;
in vec2 vUv;
out vec4 outColor;

void main() {
    float aB = bandBass(), aM = bandMid(), aH = bandHigh(), aLv = bandLevel(), aBt = bandBeat();
    vec2 uv = vUv + vec2(0.30 * aLv + 0.16 * aM + 0.04 * sin(vUv.y * 26.0 + uTime * 5.0) * aH + 0.08 * ctrlM(), 0.0);
    vec3 data = texture(uPattern, uv).rgb;
    data = pow(data, vec3(1.15));
    float m = max(data.r, max(data.g, data.b));
    float threshold = 0.22 + 0.03 * sin(uTime * (1.7 + 1.6 * aH) + uLayer * 1.3)
                    - 0.065 * aB + 0.045 * aH - 0.035 * ctrlD() - 0.020 * ctrlM();
    threshold = clamp(threshold, 0.02, 0.9);
    if (m < threshold) discard;
    vec3 w3 = data * data;
    vec3 c = pal(0.05) * w3.r + pal(0.34) * w3.g + pal(0.64) * w3.b;
    float w = w3.r + w3.g + w3.b;
    c /= max(w, 0.22);
    c = mix(c, pal(0.94), smoothstep(0.84, 1.0, m) * 0.20);
    float weave = 0.80 + 0.20 * sin(vUv.y * 9.0 + uTime * (2.0 + 2.2 * aH) + uLayer * 2.1 + 3.0 * aM + 1.5 * ctrlS());
    c *= (0.50 + 0.95 * m) * weave;
    c *= uMask * (0.92 + 0.26 * uFxBeat + 0.16 * uEnergies.w + 0.12 * ctrlD() + 0.08 * ctrlM()) * (0.92 + 0.14 * aM + 0.08 * aLv + 0.05 * aBt);
    c *= 1.0 + vec3(0.06, 0.02, 0.10) * aH;
    c += pal(0.95) * smoothstep(0.90, 1.0, m) * (0.18 + 0.16 * aH + 0.10 * aB) * uMask;
    outColor = vec4(max(c, 0.0), 1.0);
}
`

/* ------------------------------------------------------------------ */
/* GPU sprite pipeline (sprite.vert / sprite.frag ported to 2D)        */
/* ------------------------------------------------------------------ */

const SPRITE_VERTEX_BODY = `
    int variant = int(uVariant + 0.5);
    float fi = float(gl_InstanceID);
    float T = uTime;
    float aspect = uAspect;
    float aB = bandBass(), aM = bandMid(), aH = bandHigh(), aLv = bandLevel(), aBt = bandBeat();
    float h1 = hash11(fi * 1.37 + 0.7);
    float h2 = hash11(fi * 2.71 + 3.1);
    float h3 = hash11(fi * 4.13 + 7.7);
    float h4 = hash11(fi * 5.77 + 1.2);
    float h5 = hash11(fi * 7.11 + 4.4);

    vec3 pos;
    float size;
    float hue;
    float glow = 1.0;
    int shape = int(floor(h5 * 4.0));
    float tripletBoost = 0.0;

    if (variant == 0) {
        // Helical particle spiral coiling around the view axis.
        float dir = (h1 < 0.5) ? 1.0 : -1.0;
        float a = h1 * MD_TAU * 2.0 + T * (0.35 + 0.35 * h2 + 0.55 * aM) * dir;
        float rad = (0.80 + 0.42 * h2 + 0.10 * sin(a * 2.0 + T * 0.8 + h3 * 6.0)) * (1.0 + 0.34 * aB);
        float zc = -3.15 + 1.45 * (1.0 + 0.28 * aH) * cos(a * 0.5 + 0.4 + h4 * 0.8);
        pos = vec3(cos(a) * rad, sin(a) * rad * 0.86 + 0.12 * sin(T * 0.4 + h5 * 4.0) + 0.10 * aM, zc);
        size = (0.026 + 0.060 * h4 * h4) * (1.0 + 0.35 * aH);
        hue = h3 * 0.85 + 0.08 * sin(T * 0.4 + a);
        if (h5 > 0.72) shape = 0;
    } else if (variant == 1) {
        // Twin vector-field vortices with a bridge stream.
        float side2 = step(0.5, h1) * 2.0 - 1.0;
        vec2 center = vec2(side2 * 0.92, 0.04 * sin(T * 0.4 + side2));
        float r = (0.15 + 0.74 * pow(h2, 0.78)) * (1.0 + 0.22 * aB);
        float theta = h3 * MD_TAU + T * (0.55 + 0.65 / (0.45 + r) + 0.60 * aM) * side2 + r * 2.8;
        r *= 1.0 - 0.22 * sin(T * 0.42 + h3 * MD_TAU) + 0.07 * sin(T * 0.8 + fi);
        float zb = -3.45 + (h4 - 0.5) * 1.75 * (1.0 + 0.45 * aH);
        pos = vec3(center.x + cos(theta) * r, center.y + sin(theta) * r * 0.82, zb);
        if (h4 > 0.88) {
            float u = fract(h3 + T * 0.075);
            pos = vec3(mix(-0.88, 0.88, u), 0.28 * sin(u * MD_TAU + T * 0.5) * sin(u * MD_PI), -3.28 + 0.32 * sin(u * MD_TAU * 1.5 + T * 0.7));
        }
        size = 0.019 + 0.044 * h4 * h4;
        hue = fract(h3 * 0.5 + (side2 > 0.0 ? 0.10 : 0.42) + T * 0.025);
        if (shape == 2) shape = 1;
    } else if (variant == 2) {
        // Ambient Particle Field: near and mid-field dust drifting around the viewer.
        float spanX = 6.2 * (1.0 + 0.14 * aB), spanY = 3.4 * (1.0 + 0.16 * aM), spanZ = 6.8;
        float px = fract(h1 * 7.13 + 0.055 * T * (0.4 + h3 + 0.5 * aM) + 0.45 * sin(T * 0.13 + h3 * 6.0) + 0.1) * spanX - spanX * 0.5;
        float py = fract(h2 + 0.022 * T * (0.3 + h3 + 0.4 * aB) + 0.03 * sin(T * 0.21 + h1 * 6.0)) * spanY - spanY * 0.5;
        float pz = -1.7 - fract(h3 + 0.012 * T * (0.2 + h2 + 0.5 * aH)) * spanZ;
        pos = vec3(px, py, pz);
        size = (0.010 + 0.030 * h4 * h4) * (-pz * 0.50) * (1.0 + 0.55 * aH);
        hue = fract(h1 + 0.018 * T);
        glow = 0.55 + 0.8 * h5;
        if (shape == 3) shape = 0;
    } else if (variant == 3) {
        // Mandala orbit around the lotus rosette.
        float ringIdx = floor(h1 * 4.0);
        float rr = (0.72 + 0.33 * ringIdx + 0.18 * sin(T * 0.3 + h2 * 6.0)) * (1.0 + 0.26 * aB);
        float theta = h2 * MD_TAU + T * (0.12 + 0.06 * ringIdx + 0.32 * aM) * (h3 > 0.5 ? 1.0 : -1.0);
        float z = -3.35 + 0.22 * (1.0 + 0.5 * aH) * sin(theta * 3.0 + h3 * 6.0);
        pos = vec3(cos(theta) * rr, sin(theta) * rr, z);
        size = (0.030 + 0.055 * h4 * h4) * (1.0 + 0.35 * aH);
        hue = 0.16 + 0.58 * ringIdx / 3.0 + 0.10 * sin(T * 0.4 + h2 * 6.0);
        if (shape >= 2) shape = 0;
    } else if (variant == 4) {
        // Large elemental orbs / bokeh fireflies spanning the near and mid field.
        pos = vec3((h1 - 0.5) * aspect * 2.6 * (1.0 + 0.10 * aB), (h2 - 0.5) * 2.2 * (1.0 + 0.12 * aM) + 0.08 * sin(T * 0.3 + h3 * 6.0),
                   -2.5 - 2.3 * h3 * (1.0 + 0.16 * aH));
        pos.x += 0.10 * sin(T * (0.21 + 0.35 * aM) + h4 * 6.0);
        pos.y += 0.06 * cos(T * (0.17 + 0.30 * aB) + h1 * 6.0);
        size = (0.055 + 0.13 * h4 * h4) * (1.0 + 0.55 * aH);
        hue = fract(h5 + 0.08 * sin(T * 0.2 + h1 * 5.0));
        glow = 0.6 + 0.5 * h5;
        shape = (h5 > 0.35) ? 3 : 2;
    } else {
        // Sparkling tendril trail weaving through the helix layers.
        float u = fract(h1 + T * 0.032 * (0.6 + 0.5 * h2 + 0.6 * aM));
        float a = u * MD_TAU * 1.5 + T * (0.36 + 0.45 * aB);
        pos = vec3(cos(a) * (1.35 + 0.32 * sin(u * 9.0 + h2 * 6.0)) * (1.0 + 0.22 * aB),
                   0.62 * (1.0 + 0.25 * aM) * sin(a * 2.0 + h3 * 6.0 + 0.5) + 0.1 * sin(a * 0.5),
                   -3.15 + 1.25 * (1.0 + 0.35 * aH) * sin(a + 0.7 + h4 * 0.4));
        size = (0.018 + 0.038 * h4 * h4) * (1.0 + 0.40 * aH);
        hue = h2 + 0.22 * sin(T * 0.2 + u * 4.0);
        shape = (h5 > 0.55) ? 1 : 4;
    }
`

export const SPRITE_VERT = `#version 300 es
${CORE_COMMON}
layout(location = 0) in vec2 aCorner;
uniform float uVariant;
uniform float uSizeScale;
uniform float uBright;
uniform float uIntensity;
out vec2 vLocal;
out vec4 vColor;
flat out int vShape;
out float vGlow;

void main() {
${SPRITE_VERTEX_BODY}
    // MATA 2D: project view-space position through the flat 64° camera onto the stage plane.
    float invZ = 1.0 / max(0.35, -pos.z * 1.2498);
    float sizeMix = 0.72 + 0.28 * uAxes.x;
    float massMix = 0.72 + 0.28 * uAxes.z;
    pos.xy *= massMix;
    vec2 center = pos.xy * invZ;
    vec2 rotC = vec2(0.0);
    float swirl = (uAxes.y - 1.0) * 0.55;
    // Structured controller axis gently swirls the orbit around the centre.
    vec2 rel = rot2(swirl * (0.35 + 0.65 * min(1.0, length(center) * 1.3))) * center;
    center = mix(center, rel, variant == 4 ? 0.35 : 1.0);
    hue = fract(hue + 0.16 * aM - 0.08 * aB + 0.06 * aH + 0.06 * ctrlS());
    float sz = size * uSizeScale * 1.22 * (1.0 + 0.30 * aH) * sizeMix;
    vec2 p = center + aCorner * (sz * invZ);
    gl_Position = vec4(p.x * 2.0 / uAspect, p.y * 2.0, 0.0, 1.0);
    vLocal = aCorner;
    vShape = shape;
    float beat = uFxBeat;
    float pulse = 1.0 + (0.20 + tripletBoost) * sin(T * 2.6 + h2 * 6.0 + h5 * 3.0) * (0.45 + 0.55 * beat);
    vec3 col = palCyc(hue);
    col = mix(col, pal(0.97), 0.07 * h4);
    vColor = vec4(col, 1.0);
    vGlow = glow * uBright * pulse * (0.52 + 0.24 * uSignals.x + 0.20 * uEnergies.w + 0.12 * uMotion.z)
          * (0.86 + 0.10 * aLv + 0.12 * aBt + 0.06 * aB + 0.08 * aH)
          * (0.62 + 0.38 * uAxes.x + 0.22 * (uAxes.z - 1.0)) * uIntensity;
    // Unused variable guard (kept for parity with the source vertex shader).
    rotC = vec2(0.0);
}
`

export const SPRITE_FRAG = `#version 300 es
${CORE_COMMON}
in vec2 vLocal;
in vec4 vColor;
flat in int vShape;
in float vGlow;
out vec4 outColor;

void main() {
    vec2 q = vLocal;
    float mask = 0.0;
    if (vShape == 0) {
        float r = length(q);
        float a = atan(q.y, q.x);
        float rr = 0.70 + 0.24 * cos(2.0 * a + 0.35);
        mask = smoothstep(rr, rr - 0.14, r);
        mask *= smoothstep(0.04, 0.11, abs(q.x - 0.10 * sin(q.y * 3.0)));
    } else if (vShape == 1) {
        float a = atan(q.y, q.x);
        float rr = 0.34 + 0.46 * pow(abs(cos(a * 2.5 + 0.15)), 5.0);
        mask = smoothstep(rr, rr - 0.10, length(q));
    } else if (vShape == 2) {
        float r = length(q);
        mask = smoothstep(0.11, 0.04, abs(r - 0.62));
    } else if (vShape == 3) {
        float r = length(q);
        float a = atan(q.y, q.x);
        float rr = 0.64 + 0.08 * cos(a * 4.0);
        mask = smoothstep(rr, rr - 0.08, r);
        mask *= smoothstep(0.06, 0.14, r) + 0.25;
    } else {
        float a = atan(q.y, q.x);
        float rr = 0.30 + 0.44 * pow(abs(cos(a * 2.0)), 0.75);
        mask = smoothstep(rr, rr - 0.10, length(q));
        mask *= smoothstep(0.05, 0.12, abs(length(q) - 0.24));
    }
    if (mask < 0.42) discard;
    float edge = smoothstep(0.42, 0.82, mask);
    vec3 c = vColor.rgb * vGlow * (0.80 + 0.70 * edge);
    c += vec3(1.0, 0.95, 0.88) * pow(edge, 3.0) * 0.10 * vGlow;
    outColor = vec4(max(c, 0.0), 1.0);
}
`

/* ------------------------------------------------------------------ */
/* Gaussian splat pipeline (splat.vert / splat.frag port)              */
/* ------------------------------------------------------------------ */

export const SPLAT_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aPosOp; // px, py, opacity, hue
layout(location = 2) in vec4 aAxes;  // axisU xy, axisV xy
layout(location = 3) in vec2 aMisc;  // glow, emissive
uniform float uAspect;
out vec2 vLocal;
out float vHue;
out float vOpacity;
out float vGlow;
out float vEmissive;
void main() {
    vec2 p = aPosOp.xy + aAxes.xy * aCorner.x + aAxes.zw * aCorner.y;
    gl_Position = vec4(p.x * 2.0 / uAspect, p.y * 2.0, 0.0, 1.0);
    vLocal = aCorner;
    vHue = aPosOp.w;
    vOpacity = aPosOp.z;
    vGlow = aMisc.x;
    vEmissive = aMisc.y;
}
`

export const SPLAT_FRAG = `#version 300 es
${CORE_COMMON}
in vec2 vLocal;
in float vHue;
in float vOpacity;
in float vGlow;
in float vEmissive;
out vec4 outColor;

void main() {
    float r2 = dot(vLocal, vLocal);
    float aB = bandBass(), aM = bandMid(), aH = bandHigh(), aLv = bandLevel(), aBt = bandBeat();
    float kernel = exp(-r2 * (3.4 - 0.75 * aH - 0.30 * ctrlD()));
    float edge = smoothstep(1.42, 0.72 + 0.10 * aB, length(vLocal));
    float alpha = clamp(kernel * edge * vOpacity * (0.90 + 0.18 * aB + 0.08 * ctrlM()), 0.0, 1.0);
    vec3 base = pal(clamp(vHue + 0.16 * aM + 0.05 * ctrlD(), 0.0, 1.0)) * 1.35;
    vec3 col = base * (0.62 + 0.75 * vGlow * (0.9 + 0.25 * uFxBeat) * (1.0 + 0.15 * ctrlD())) * (0.94 + 0.10 * aB + 0.06 * aM + 0.05 * aLv + 0.05 * aBt);
    col += pal(0.96) * vEmissive * (0.45 + 0.55 * kernel) * (0.85 + 0.22 * aH + 0.08 * aBt + 0.10 * ctrlD());
    col += base * kernel * 0.45 * (1.0 + 0.25 * aM);
    col += mix(vec3(1.0, 0.95, 0.85), pal(0.9), 0.4) * vEmissive * pow(kernel, 5.0) * 0.9 * (1.0 + 0.40 * aH + 0.20 * ctrlD());
    outColor = vec4(col * alpha, alpha);
}
`

/* ------------------------------------------------------------------ */
/* Space-tree glow line & blossom pipeline (glowline.frag port)        */
/* ------------------------------------------------------------------ */

export const GLOWLINE_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec4 aColor;
layout(location = 2) in vec2 aUv;
uniform float uAspect;
out vec4 vColor;
out vec2 vUv;
void main() {
    vColor = aColor;
    vUv = aUv;
    gl_Position = vec4(aPos.x * 2.0 / uAspect, aPos.y * 2.0, 0.0, 1.0);
}
`

export const GLOWLINE_FRAG = `#version 300 es
${CORE_COMMON}
in vec4 vColor;
in vec2 vUv;
uniform float uMode;
uniform float uIntensity;
out vec4 outColor;

void main() {
    float edge;
    if (uMode < 0.5) {
        edge = pow(max(0.0, 1.0 - abs(vUv.x)), 1.5);
    } else {
        float r = length(vUv);
        edge = pow(max(0.0, 1.0 - r), 1.4);
        float a = atan(vUv.y, vUv.x);
        edge *= 0.62 + 0.38 * pow(0.5 + 0.5 * cos(a * 5.0 + vColor.a * 2.0), 2.0);
    }
    float aB = bandBass(), aM = bandMid(), aH = bandHigh(), aLv = bandLevel(), aBt = bandBeat();
    edge *= 0.90 + 0.12 * aB + 0.10 * aH + 0.08 * ctrlD();
    vec3 c = vColor.rgb * vColor.a * edge * uIntensity * (0.94 + 0.08 * aB + 0.06 * aM + 0.05 * aLv + 0.05 * aBt);
    c += pal(0.95) * edge * edge * vColor.a * uIntensity * (0.08 * aH + 0.10 * aBt);
    outColor = vec4(max(c, 0.0), 1.0);
}
`

/* ------------------------------------------------------------------ */
/* Post-processing passes (bright / blur / copy / history / post)      */
/* ------------------------------------------------------------------ */

export const COPY_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uTex;
in vec2 vUv;
out vec4 outColor;
void main() {
    outColor = vec4(texture(uTex, vUv).rgb, 1.0);
}
`

export const BRIGHT_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform float uThreshold;
uniform float uKnee;
in vec2 vUv;
out vec4 outColor;
void main() {
    vec3 c = texture(uTex, vUv).rgb;
    c = min(c, vec3(24.0));
    float br = max(c.r, max(c.g, c.b));
    float soft = clamp(br - uThreshold + uKnee, 0.0, 2.0 * uKnee);
    soft = soft * soft / (4.0 * uKnee + 0.0001);
    float contrib = max(soft, br - uThreshold) / max(br, 0.0001);
    c *= contrib;
    outColor = vec4(c, 1.0);
}
`

export const BLUR_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uDir;
in vec2 vUv;
out vec4 outColor;
void main() {
    const float w0 = 0.2270270270;
    const float w1 = 0.1945945946;
    const float w2 = 0.1216216216;
    const float w3 = 0.0540540541;
    const float w4 = 0.0162162162;
    vec2 d = uDir;
    vec3 c = texture(uTex, vUv).rgb * w0;
    c += (texture(uTex, vUv + d).rgb + texture(uTex, vUv - d).rgb) * w1;
    c += (texture(uTex, vUv + d * 2.0).rgb + texture(uTex, vUv - d * 2.0).rgb) * w2;
    c += (texture(uTex, vUv + d * 3.0).rgb + texture(uTex, vUv - d * 3.0).rgb) * w3;
    c += (texture(uTex, vUv + d * 4.0).rgb + texture(uTex, vUv - d * 4.0).rgb) * w4;
    outColor = vec4(max(c, 0.0), 1.0);
}
`

export const HISTORY_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uScene;
uniform sampler2D uHistory;
uniform float uInject;
uniform float uDecay;
uniform float uZoom;
uniform float uRot;
uniform vec2 uShift;
in vec2 vUv;
out vec4 outColor;
void main() {
    vec2 c = (vUv - 0.5) / max(0.2, uZoom);
    float cs = cos(uRot), sn = sin(uRot);
    vec2 huv = vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs) + 0.5 - uShift;
    vec3 prev = texture(uHistory, clamp(huv, 0.001, 0.999)).rgb;
    vec3 cur = texture(uScene, clamp(vUv, 0.001, 0.999)).rgb;
    outColor = vec4(max(cur * uInject + prev * uDecay, 0.0), 1.0);
}
`

export const POST_FRAG = `#version 300 es
precision highp float;
precision highp int;

uniform sampler2D uScene;
uniform sampler2D uBlurScene;
uniform sampler2D uBloomHalf;
uniform sampler2D uBloomWide;
uniform sampler2D uHistory;
uniform vec2 uResolution;
uniform float uTime;
uniform float uBeat;
uniform float uIntensity;
uniform vec3 uPalette[5];
uniform vec4 uAudio;
uniform vec2 uAudio2;
uniform vec4 uSignals;
uniform vec4 uEnergies;
uniform vec4 uAxes;      // detailGain, structureGain, massGain, intensity
uniform vec4 uEcho;      // echoMix, echoTaps, echoOffset, echoLifetime
uniform vec2 uEchoFlags; // pingPong, lowCut
uniform vec3 uFxAB;      // spiral, helix, flanger
uniform vec3 uFxCD;      // phaser, filterLP, filterHP
uniform vec4 uFxEF;      // resonance, transGate, pitchZoom, pitchOsc
uniform vec4 uFxGH;      // mobiusSaw, mobiusTri, crush, posterize
uniform vec3 uFxIJ;      // distortion, noise, sweep
uniform vec4 uFxTiming;  // fxBeatSec, fxPhase, divisionParity, reverbMix
uniform vec2 uFxSpace;   // spaceMix, historyValid
uniform vec3 uKey;       // keyHueRad, keyTwist, crossfaderBalance
uniform vec4 uPostA;     // bloomInt, exposure, lutAlpha, lutLook
uniform vec4 uPostB;     // mirrorOn, mirrorX, mirrorY, fader
uniform vec4 uPostC;     // faderWhite, depthOn, unused, unused

in vec2 vUv;
out vec4 outColor;

const float PI2 = 6.283185307179586;

float bandBass() { return clamp(uAudio.x, 0.0, 1.0); }
float bandMid() { return clamp(uAudio.y, 0.0, 1.0); }
float bandHigh() { return clamp(uAudio.z, 0.0, 1.0); }
float bandLevel() { return clamp(uAudio.w, 0.0, 1.0); }
float bandBeat() { return clamp(uAudio2.x, 0.0, 1.0); }

vec3 pal(float x) {
    x = clamp(x, 0.0, 1.0) * 4.0;
    int i = int(floor(x));
    float f = x - float(i);
    f = f * f * (3.0 - 2.0 * f);
    int j = min(i + 1, 4);
    return mix(uPalette[i].rgb, uPalette[j].rgb, f);
}
mat2 rot2(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float hash21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

vec2 foldUV(vec2 uv, vec2 counts, vec2 off) {
    vec2 x = uv * counts + off + 1.0;
    return abs(fract(x * 0.5) * 2.0 - 1.0);
}

vec3 applyLut(vec3 col, float a, float selF) {
    if (a < 0.001) return col;
    int sel = int(clamp(selF + 0.5, 0.0, 2.0));
    vec3 c = col;
    float l = luma(c);
    float sat = 1.10 + 0.07 * float(sel);
    c = mix(vec3(l), c, sat);
    if (sel == 0) {
        c += (1.0 - smoothstep(0.0, 0.45, l)) * vec3(-0.015, 0.020, 0.050);
        c += smoothstep(0.45, 1.0, l) * vec3(0.05, 0.012, -0.040);
    } else if (sel == 1) {
        c += (1.0 - smoothstep(0.0, 0.45, l)) * vec3(0.035, -0.010, 0.045);
        c += smoothstep(0.45, 1.0, l) * vec3(0.055, 0.030, -0.035);
        c.g *= 1.03;
    } else {
        c += (1.0 - smoothstep(0.0, 0.45, l)) * vec3(-0.020, 0.035, 0.025);
        c += smoothstep(0.45, 1.0, l) * vec3(0.045, 0.035, -0.025);
        c.b *= 0.95;
    }
    c = max(c, 0.0);
    return mix(col, c, clamp(a, 0.0, 1.0));
}

vec3 hueRotate(vec3 c, float ang) {
    if (abs(ang) < 1e-4) return c;
    const vec3 k = vec3(0.577350269);
    float ca = cos(ang), sa = sin(ang);
    return max(c * ca + cross(k, c) * sa + k * dot(k, c) * (1.0 - ca), 0.0);
}

void main() {
    float aB = bandBass(), aM = bandMid(), aH = bandHigh(), aLv = bandLevel(), aBt = bandBeat();
    float aspect = uResolution.x / max(1.0, uResolution.y);

    // --- source-space mirror fold (post.frag foldUV) --------------------------
    vec2 srcUv = vUv;
    if (uPostB.x > 0.5) {
        vec2 counts = vec2(max(1.0, uPostB.y), max(1.0, uPostB.z));
        vec2 off = vec2(0.11 * sin(uTime * 0.17), 0.07 * cos(uTime * 0.13));
        srcUv = foldUV(vUv, counts, off);
    }

    // --- MATA 2D transform pipeline on aspect-corrected coordinates -----------
    vec2 c = srcUv - 0.5;
    c.x *= aspect;
    float detailGain = uAxes.x;
    float structureGain = uAxes.y;
    float massGain = uAxes.z;

    float zoom = uFxEF.z * (1.0 + (massGain - 1.0) * 0.18);
    zoom = clamp(zoom, 0.45, 2.2);
    c *= zoom;

    // pitch oscillation (beat-synchronised LFO)
    float lfoHz = 1.0 / max(0.16, uFxTiming.x * 4.0);
    float lfo = sin(uTime * lfoHz * PI2 + uFxTiming.y * PI2);
    c *= 1.0 + 0.055 * uFxEF.w * lfo;

    float radius = length(c);
    float spiralAmt = uFxAB.x;
    if (spiralAmt > 0.0001) {
        float ang = spiralAmt * (0.45 + 0.35 * sin(uTime * 0.7 + uFxTiming.y * PI2)) * radius * 3.4;
        c = rot2(ang) * c;
    }
    float helixAmt = uFxAB.y;
    if (helixAmt > 0.0001) {
        float side = c.x >= 0.0 ? 1.0 : -1.0;
        float ang = helixAmt * side * (c.y * 2.6 + 0.35 * sin(c.y * 8.0 + uTime * 0.9 + uFxTiming.y * PI2));
        c = rot2(ang) * c;
        c.y += helixAmt * 0.035 * sin(c.x * 9.0 - uTime * 0.8);
    }
    float mobiusCycle = max(0.25, uFxTiming.x * 4.0);
    if (uFxGH.x > 0.0001) {
        float ph = fract(uTime / mobiusCycle);
        float wrap = fract(c.x / max(aspect, 1.0) + 0.5 + ph * 2.0);
        c.x = mix(c.x, (wrap - 0.5) * aspect, clamp(uFxGH.x, 0.0, 1.0) * 0.85);
        c.y += uFxGH.x * 0.02 * sin(wrap * 18.85 + uTime * 3.0);
    }
    if (uFxGH.y > 0.0001) {
        float ph = fract(uTime / mobiusCycle);
        float tri = 1.0 - 4.0 * abs(ph - 0.5);
        float folded = 1.0 - 2.0 * abs(fract(c.y * 0.5 + 0.25 + tri * 0.5) - 0.5);
        c.y = mix(c.y, folded, clamp(uFxGH.y, 0.0, 1.0) * 0.7);
        c.x += uFxGH.y * 0.03 * tri * sin(c.y * 12.0);
    }
    if (uFxAB.z > 0.0001) {
        c.y += uFxAB.z * 0.018 * sin((srcUv.y * 42.0 + srcUv.x * 3.0) + uTime * 7.0 + uFxTiming.y * PI2);
    }
    if (abs(uFxIJ.z) > 0.0001) {
        vec2 ctrlW = vec2(
            sin((vUv.y * 2.6 + vUv.x * 1.1) * 3.14159 + uTime * 0.9 + uFxTiming.y * PI2),
            0.6 * cos((vUv.x * 2.2 - vUv.y) * 3.14159 + uTime * 0.7 + uFxTiming.y * PI2)
        );
        c += ctrlW * uFxIJ.z * 0.045;
    }
    // key-shift twist + crossfader balance parallax
    c += vec2(uKey.y * 0.16 * c.y, -uKey.y * 0.10 * c.x);
    c.x += uKey.z * 0.012;
    if (uFxIJ.y > 0.0001) {
        vec2 warp = vec2(
            sin(vUv.y * 31.0 + uTime * 9.0 + hash21(floor(vec2(vUv.x * 7.0, vUv.y * 4.0)) + floor(uTime * 20.0)) * 6.28),
            cos(vUv.x * 27.0 - uTime * 7.0)
        );
        c += warp * uFxIJ.y * 0.022;
    }
    vec2 sceneUV = vec2(c.x / aspect + 0.5, c.y + 0.5);
    float crush = clamp(uFxGH.z, 0.0, 1.0);
    if (crush > 0.0001) {
        vec2 cells = max(vec2(8.0), uResolution / (1.0 + crush * 46.0));
        sceneUV = (floor(sceneUV * cells) + 0.5) / cells;
    }
    sceneUV = clamp(sceneUV, 0.001, 0.999);
    vec2 edgeOut = smoothstep(vec2(0.0), vec2(0.012), sceneUV) * smoothstep(vec2(0.0), vec2(0.012), 1.0 - sceneUV);
    float inFrame = edgeOut.x * edgeOut.y;

    // --- base colour sample (RGB split for flanger / distortion) --------------
    float rgbSplit = (uFxAB.z * 0.006 + uFxIJ.x * 0.006 * sin(vUv.y * 30.0 + uTime * 8.0)) * (0.6 + 0.4 * sin(uTime * 3.0));
    vec2 ruv = clamp(sceneUV + vec2(rgbSplit, 0.0), 0.001, 0.999);
    vec2 buv = clamp(sceneUV - vec2(rgbSplit, 0.0), 0.001, 0.999);
    vec3 col;
    col.r = texture(uScene, ruv).r;
    col.g = texture(uScene, sceneUV).g;
    col.b = texture(uScene, buv).b;
    vec3 low = texture(uBlurScene, sceneUV).rgb;
    vec3 bloom = texture(uBloomHalf, sceneUV).rgb * 0.66 + texture(uBloomWide, sceneUV).rgb * 0.95;

    // --- phaser ghosts ---------------------------------------------------------
    if (uFxCD.x > 0.0001) {
        vec2 pc = sceneUV - 0.5;
        float t = uTime * 2.2 + uFxTiming.y * PI2;
        vec2 g1 = 0.5 + rot2(0.03 * sin(t + 0.8)) * (pc * (1.0 + 0.012 * sin(t)));
        vec2 g2 = 0.5 + rot2(-0.03 * sin(t * 0.9 + 2.1)) * (pc * (1.0 - 0.010 * sin(t + 1.3)));
        vec3 gh1 = texture(uScene, clamp(g1, 0.001, 0.999)).rgb;
        vec3 gh2 = texture(uScene, clamp(g2, 0.001, 0.999)).rgb;
        col += (gh1.gbr + gh2.brg - col * 0.9) * uFxCD.x * 0.35;
    }

    // --- detail / structure / mass post response ------------------------------
    vec3 high = col - low;
    col += high * (detailGain - 1.0) * 0.65;
    // structure gain adds a gentle refraction shimmer to edges
    col += high * (structureGain - 1.0) * 0.25 * sin(vUv.x * 20.0 + uTime * 1.7);

    // --- FILTER: LP erodes fine detail then mass; HP removes mass, lifts detail -
    float lp = clamp(uFxCD.y, 0.0, 1.0);
    float hp = clamp(uFxCD.z, 0.0, 1.0);
    float res = clamp(uFxEF.x, 0.0, 1.0);
    if (lp > 0.0001 || hp > 0.0001) {
        vec3 highPart = col - low;
        float lpHighKeep = 1.0 - smoothstep(0.0, 0.68, lp);
        float lpLowKeep = 1.0 - 0.92 * smoothstep(0.55, 1.0, lp);
        float hpLowKeep = 1.0 - 0.88 * hp;
        float hpHighBoost = 1.0 + 1.25 * hp;
        col = low * (lpLowKeep * hpLowKeep) + highPart * (lpHighKeep * hpHighBoost);
        col *= 1.0 - 0.30 * smoothstep(0.86, 1.0, lp);
    }
    if (res > 0.0001) {
        vec3 edgeCol = max(high, 0.0) * 1.5 + pal(0.9) * 0.15 * length(high);
        col += edgeCol * res * (0.75 + 0.25 * sin(uTime * 4.0));
    }

    // --- reverb diffusion (soft blurred mix) ----------------------------------
    float rev = clamp(uFxTiming.w, 0.0, 1.0);
    if (rev > 0.0001) {
        col = mix(col, low * 0.92 + col * 0.12, rev * 0.8);
    }

    // --- delayed repetitions / trails from the history buffer -----------------
    float echoMix = clamp(uEcho.x, 0.0, 1.0);
    float spaceMix = clamp(uFxSpace.x, 0.0, 1.0);
    if (uFxSpace.y > 0.5 && (echoMix > 0.0001 || spaceMix > 0.0001)) {
        int taps = int(clamp(uEcho.y, 1.0, 6.0));
        float offset = uEcho.z;
        vec2 tapDir = vec2(1.0, 0.22);
        vec3 echoAcc = vec3(0.0);
        float wsum = 0.0;
        for (int i = 1; i <= 6; i++) {
            if (i > taps) break;
            float fi = float(i);
            float sgn = 1.0;
            if (uEchoFlags.x > 0.5) {
                sgn = (mod(fi + uFxTiming.z, 2.0) < 0.5) ? 1.0 : -1.0;
            }
            vec2 uvt = sceneUV + tapDir * offset * fi * sgn;
            if (uvt.x < 0.001 || uvt.x > 0.999 || uvt.y < 0.001 || uvt.y > 0.999) continue;
            vec3 s = texture(uHistory, uvt).rgb;
            if (uEchoFlags.y > 0.5) {
                vec3 sLow = texture(uHistory, uvt + vec2(0.006, 0.004)).rgb;
                s = max(s - sLow * 0.85, 0.0) * 1.9;
            }
            float w = pow(1.0 - 0.13 * (fi - 1.0), 1.6);
            echoAcc += s * w;
            wsum += w;
        }
        if (wsum > 0.0) {
            echoAcc /= wsum;
            col += echoAcc * echoMix * (0.55 + 0.65 * clamp(echoMix, 0.0, 1.0));
        }
        if (spaceMix > 0.0001) {
            vec3 sp1 = texture(uHistory, clamp(sceneUV + vec2(0.035, 0.025), 0.001, 0.999)).rgb;
            vec3 sp2 = texture(uHistory, clamp(sceneUV - vec2(0.045, 0.020), 0.001, 0.999)).rgb;
            vec3 sp3 = texture(uHistory, clamp(0.5 + (sceneUV - 0.5) * 1.12, 0.001, 0.999)).rgb;
            col += (sp1 * 0.5 + sp2 * 0.35 + sp3 * 0.45) * spaceMix * 0.55;
        }
    }

    // --- bloom composite (Amazing VR: bloom * bloomIntensity * 0.42) ----------
    col += bloom * uPostA.x * 0.42;

    // --- trans gate, posterize, distortion, noise ------------------------------
    col *= clamp(uFxEF.y, 0.0, 1.0);
    float posterize = clamp(uFxGH.w, 0.0, 1.0);
    if (posterize > 0.0001) {
        float levels = mix(20.0, 3.0, posterize);
        col = floor(max(col, 0.0) * levels + 0.5) / levels;
    }
    float dist = clamp(uFxIJ.x, 0.0, 1.0);
    if (dist > 0.0001) {
        col = (col - 0.25) * (1.0 + 0.9 * dist) + 0.25;
    }
    if (uFxIJ.y > 0.0001) {
        float ng = hash21(vUv * uResolution / 4.0 + floor(uTime * 30.0));
        col += (ng - 0.5) * 0.12 * uFxIJ.y;
    }
    col *= inFrame;

    // --- finish: LUT, key hue, exposure, ACES, gamma, vignette, grain, depth, fader
    col = applyLut(col, uPostA.z, uPostA.w);
    col = hueRotate(col, uKey.x);
    float expo = clamp(uPostA.y + (uIntensity - 1.0) * 0.35, -3.0, 3.0);
    col *= exp2(expo);
    col = max(col, 0.0);
    vec3 x = col * 0.72;
    vec3 mapped = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
    col = clamp(mapped, 0.0, 1.0);
    col = sqrt(col);

    if (uPostC.y > 0.5) {
        // MATA 2D depth grade: five palette strata from a radial depth proxy.
        vec2 dc = (vUv - 0.5) * vec2(1.3, 1.0);
        float rN = clamp(length(dc) * 1.55 + 0.12 * sin(vUv.x * 9.0 + uTime * 0.4) * (structureGain - 1.0), 0.0, 1.0);
        float q = floor(rN * 5.0 + 0.5) / 5.0;
        vec3 tint = pal(q);
        float l = luma(col);
        vec3 graded = col * (0.50 + 0.68 * tint) + tint * (0.045 + 0.12 * l) * (0.4 + q);
        graded += pal(0.95 - 0.1 * q) * 0.06 * (0.5 + 0.5 * sin(rN * 22.0));
        col = mix(col, graded, 0.74);
    }

    // crossfader balance shading (left brighter when balance > 0, right when < 0)
    col *= 1.0 + uKey.z * 0.14 * (0.5 - vUv.x) * 2.0;

    // vignette and film grain
    float vr = length(vUv * 2.0 - 1.0);
    col *= 1.0 - 0.26 * pow(clamp(vr * 0.82, 0.0, 1.0), 2.3);
    col += (hash21(vUv * vec2(1931.0, 1097.0) + floor(uTime * 24.0) * 7.13) - 0.5) * 0.018;

    // fader overlay (black or white)
    col = mix(col, vec3(uPostC.x > 0.5 ? 1.0 : 0.0), clamp(uPostB.w, 0.0, 1.0));
    outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`
