import type { SimulationConfig, TelemetryStats, XRayLayer } from "./types";

const SIM_W = 256;
const SIM_H = 160;
const SIM_COUNT = SIM_W * SIM_H;

interface RainParticle {
  x: number; // 0..1
  y: number; // 0..1
  z: number; // 0 (far) .. 1 (near)
  speed: number;
  length: number;
  opacity: number;
}

interface SnowParticle {
  x: number;
  y: number;
  z: number;
  size: number;
  speed: number;
  phase: number;
  drift: number;
}

interface Ripple {
  x: number;
  y: number;
  age: number;
  maxRadius: number;
  strength: number;
}

interface SplashDrop {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
}

const VERT_SHADER = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAG_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_photo;
uniform sampler2D u_depth;
uniform sampler2D u_normals;
uniform sampler2D u_weather;
uniform sampler2D u_sim; // R=waterDepth, G=wetness, B=snowDepth, A=ripple

uniform float u_time;
uniform float u_wind;
uniform float u_intensity;
uniform int u_mode; // 0=rain, 1=snow, 2=storm
uniform int u_layer; // 0=live, 1=perm, 2=windFlex, 3=openSky, 4=depth, 5=normals
uniform float u_wipeX; // < 0 disabled, 0..1 vertical X-ray wipe position
uniform int u_wipeLayer; // X-ray layer shown on left of u_wipeX (1..5, or 6=raw Weather RGB)
uniform vec2 u_res;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i + vec2(0.0, 0.0)), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

vec3 decodeNormal(vec3 rgb) {
  vec3 n = vec3(
    1.0 - 2.0 * rgb.r,
    2.0 * rgb.g - 1.0,
    2.0 * rgb.b - 1.0
  );
  return normalize(n + vec3(0.0, 0.0, 1e-4));
}

void main() {
  vec2 uv = v_uv;

  int activeLayer = u_layer;
  if (u_wipeX >= 0.0 && uv.x < u_wipeX) {
    activeLayer = u_wipeLayer;
  }

  // ---- X-RAY DIAGNOSTIC VIEWS (only fetch extra maps when in X-Ray mode) ----
  if (activeLayer != 0) {
    vec3 rawPhoto = texture(u_photo, uv).rgb;
    vec3 rawWeather = texture(u_weather, uv).rgb;

    if (activeLayer == 1) {
      float perm = rawWeather.r;
      float lum = dot(rawPhoto, vec3(0.299, 0.587, 0.114));
      vec3 col;
      if (perm < 0.25) {
        col = mix(vec3(0.05, 0.10, 0.24), vec3(0.14, 0.28, 0.52), perm / 0.25);
      } else if (perm < 0.78) {
        col = mix(vec3(0.16, 0.56, 0.34), vec3(0.92, 0.68, 0.16), (perm - 0.25) / 0.53);
      } else {
        col = mix(vec3(0.10, 0.85, 0.95), vec3(0.85, 1.0, 1.0), (perm - 0.78) / 0.22);
      }
      outColor = vec4(mix(col, col * (0.55 + 0.75 * lum), 0.35), 1.0);
      return;
    }
    if (activeLayer == 2) {
      float flex = rawWeather.g;
      float lum = dot(rawPhoto, vec3(0.299, 0.587, 0.114));
      vec3 base = vec3(lum * 0.28, lum * 0.30, lum * 0.36);
      vec3 flexCol = mix(vec3(0.08, 0.75, 0.38), vec3(0.68, 1.0, 0.24), flex);
      outColor = vec4(mix(base, flexCol, smoothstep(0.06, 0.85, flex)), 1.0);
      return;
    }
    if (activeLayer == 3) {
      float sky = rawWeather.b;
      float lum = dot(rawPhoto, vec3(0.299, 0.587, 0.114));
      vec3 shelteredCol = vec3(0.95, 0.28, 0.38) * (0.55 + 0.55 * lum);
      vec3 exposedCol = vec3(0.14, 0.68, 0.95) * (0.45 + 0.65 * lum);
      outColor = vec4(mix(shelteredCol, exposedCol, smoothstep(0.18, 0.82, sky)), 1.0);
      return;
    }
    if (activeLayer == 4) {
      float rawDepth = texture(u_depth, uv).r;
      outColor = vec4(mix(vec3(0.03, 0.05, 0.14), vec3(0.96, 0.98, 1.0), rawDepth), 1.0);
      return;
    }
    if (activeLayer == 6) {
      // Raw Weather-Physics RGB contract map directly from Nano Banana 3
      outColor = vec4(rawWeather, 1.0);
      return;
    }
    outColor = vec4(texture(u_normals, uv).rgb, 1.0);
    return;
  }

  // ---- LIVE WEATHER RENDERING (fast single-fetch path for rigid pixels) ----
  vec3 weather = texture(u_weather, uv).rgb;
  float flexHere = weather.g;
  vec2 finalUV = uv;

  // 1. Wind Sway UV Displacement only runs on flexible pixels (G > 0.08)
  if (flexHere > 0.08 && u_wind > 0.01) {
    float windAmp = u_wind * (u_mode == 2 ? 1.5 : 1.0);
    float gustWave =
      sin(u_time * (2.5 + windAmp * 3.8) + uv.x * 10.5 + uv.y * 4.5) * 0.65 +
      sin(u_time * (5.1 + windAmp * 5.0) + uv.x * 22.0 - uv.y * 13.0) * 0.35;
    float flutter = (noise2(uv * 28.0 + vec2(u_time * (1.8 + windAmp * 3.0), 0.0)) - 0.5) * 0.6;

    vec2 swayOffset = vec2(
      -(windAmp * 0.004 + (gustWave + flutter) * windAmp * 0.011),
      abs(gustWave) * windAmp * 0.0025
    ) * smoothstep(0.10, 0.95, flexHere);

    vec2 swayedUV = clamp(uv + swayOffset, vec2(0.001), vec2(0.999));
    vec3 swayedW = texture(u_weather, swayedUV).rgb;
    float useSway = smoothstep(0.12, 0.55, min(flexHere, swayedW.g + 0.25)) * smoothstep(0.10, 0.40, flexHere);
    finalUV = mix(uv, swayedUV, useSway);
    weather = mix(weather, swayedW, useSway);
  }

  vec3 photo = texture(u_photo, finalUV).rgb;
  float depth = texture(u_depth, finalUV).r;
  vec3 normal = decodeNormal(texture(u_normals, finalUV).rgb);

  float perm = weather.r;
  float openSky = weather.b;

  vec4 sim = texture(u_sim, finalUV);
  float waterDepth = sim.r; // 0..1
  float wetness = sim.g;    // 0..1
  float snowDepth = sim.b;  // 0..1
  float rippleVal = sim.a;  // 0..1

  // Subtle overcast lighting mood
  float weatherMood = clamp(u_intensity * 0.65 + (u_mode == 2 ? 0.25 : 0.0), 0.0, 1.0);
  vec3 moodTint = u_mode == 1
    ? vec3(0.92, 0.96, 1.02)
    : (u_mode == 2 ? vec3(0.73, 0.80, 0.90) : vec3(0.84, 0.89, 0.96));
  vec3 col = photo * mix(vec3(1.0), moodTint, weatherMood * 0.52);

  // 2. Wet-Surface Darkening & Clean Specular Sheen on Wet Slopes (zero grid artifacts!)
  float effectiveWet = clamp(wetness + waterDepth * 1.4, 0.0, 1.0);
  // Prevent 256x160 bilinear wetness bleed from overhangs onto dry sheltered vertical windows/walls
  if (openSky < 0.25 && waterDepth < 0.05) {
    effectiveWet = 0.0;
  }
  if (effectiveWet > 0.01) {
    // Rich dark wet-stone darkening + deeper color saturation
    float darkenStrength = mix(0.42, 0.24, smoothstep(0.35, 0.85, perm));
    vec3 wetCol = col * (1.0 - effectiveWet * darkenStrength);
    float luma = dot(wetCol, vec3(0.299, 0.587, 0.114));
    wetCol = mix(vec3(luma), wetCol, 1.0 + effectiveWet * 0.24);

    // Smooth physically based specular sheen (crisp on wet stone/concrete, very subtle on foliage/soil)
    float glossMask = 1.0 - smoothstep(0.22, 0.65, perm);
    vec3 viewDir = normalize(vec3(0.0, 0.22, 1.0));
    vec3 lightDir = normalize(vec3(0.32, 0.84, 0.44));
    vec3 halfVec = normalize(lightDir + viewDir);
    float ndh = max(dot(normal, halfVec), 0.0);
    float spec = (pow(ndh, 36.0) * 0.28 + pow(ndh, 8.0) * 0.06) * (0.20 + 0.80 * glossMask);
    float fresnel = pow(1.0 - max(dot(normal, viewDir), 0.0), 3.6) * (0.25 + 0.75 * glossMask);
    vec3 sheenCol = u_mode == 2 ? vec3(0.58, 0.70, 0.86) : vec3(0.76, 0.88, 1.0);

    col = wetCol + sheenCol * effectiveWet * (spec + fresnel * 0.14 * max(normal.y, 0.0));
  }

  // 3. Localized Mirror-Like Puddle Reflections (branch-skipped unless waterDepth > 0.14)
  if (waterDepth > 0.14 && normal.y > 0.48 && perm < 0.82) {
    float puddleEdgeNoise = (noise2(uv * vec2(52.0, 36.0)) - 0.5) * 0.06;
    float puddleMask = smoothstep(0.22, 0.48, waterDepth + puddleEdgeNoise)
                     * smoothstep(0.50, 0.78, normal.y)
                     * (1.0 - smoothstep(0.48, 0.82, perm));

    if (puddleMask > 0.005) {
      float n1 = noise2(uv * vec2(95.0, 165.0) + vec2(u_time * (1.3 + u_wind * 3.8), u_time * 0.7));
      float n2 = noise2(uv * vec2(180.0, 290.0) - vec2(u_time * 1.9, u_time * (1.5 + u_intensity * 2.5)));
      float rings = sin((uv.x * 230.0 + n1 * 8.0) + u_time * 9.5) * sin((uv.y * 340.0 + n2 * 8.0) - u_time * 8.0);
      float rippleAmp = (u_mode != 1 ? u_intensity : 0.06) * 0.45 + rippleVal * 1.35;

      vec2 reflDisp = vec2(
        (n1 - 0.5) * 0.009 + rings * 0.003 * rippleAmp,
        (n2 - 0.5) * 0.013 + rings * 0.004 * rippleAmp
      );

      float mirrorDist = clamp((uv.y - 0.42) * 0.82, 0.04, 0.46);
      vec2 reflUV = clamp(vec2(uv.x, uv.y - mirrorDist * 1.45) + reflDisp, vec2(0.004), vec2(0.996));
      vec3 sceneRefl = texture(u_photo, reflUV).rgb * mix(vec3(1.0), moodTint, 0.65);

      vec3 skyRefl = u_mode == 2 ? vec3(0.32, 0.44, 0.58) : vec3(0.46, 0.62, 0.78);
      vec3 reflection = mix(sceneRefl * 0.82, skyRefl, 0.34);

      float depthDarken = mix(0.84, 0.62, clamp(waterDepth, 0.0, 1.0));
      vec3 submerged = col * depthDarken;
      float fresnelRefl = mix(0.42, 0.68, smoothstep(0.28, 0.85, waterDepth));

      float sparkle = pow(max(0.0, n1 * 0.55 + n2 * 0.45 + rippleVal * 0.4), 7.0) * (0.24 + rippleAmp * 0.36);
      vec3 puddleCol = mix(submerged, reflection, fresnelRefl) + vec3(0.82, 0.93, 1.0) * sparkle;

      float shore = smoothstep(0.18, 0.27, waterDepth + puddleEdgeNoise)
                  * (1.0 - smoothstep(0.27, 0.40, waterDepth + puddleEdgeNoise));
      col = mix(col, puddleCol, puddleMask) + vec3(0.60, 0.74, 0.88) * shore * 0.12;
    }
  }

  // 4. Crisp Snow Accumulation (strictly upward-facing ny > 0.45 & sky-exposed B > 128)
  if (snowDepth > 0.01 && normal.y > 0.42 && openSky > 0.45) {
    float snowEligibility = smoothstep(0.43, 0.52, normal.y) * smoothstep(0.46, 0.56, openSky);
    float effectiveSnow = snowDepth * snowEligibility;
    if (effectiveSnow > 0.01) {
      float grain = noise2(finalUV * vec2(190.0, 130.0));
      float snowCov = smoothstep(0.03, 0.25, effectiveSnow + (grain - 0.5) * 0.07);

      vec3 snowSunDir = normalize(vec3(0.32, 0.84, 0.44));
      float ndl = clamp(dot(normal, snowSunDir), 0.0, 1.0);
      vec3 shadowSnow = vec3(0.74, 0.83, 0.94);
      vec3 litSnow = vec3(0.97, 0.985, 1.00);
      vec3 snowCol = mix(shadowSnow, litSnow, 0.40 + 0.60 * ndl);

      float sparkle = pow(noise2(finalUV * vec2(520.0, 340.0) + vec2(0.0, u_time * 0.05)), 15.0) * 0.45;
      snowCol += vec3(sparkle);

      col = mix(col, snowCol, snowCov * 0.94);
    }
  }

  // 5. Subtle Depth-Aware Atmospheric Mist
  float farMask = 1.0 - smoothstep(0.06, 0.72, depth);
  vec3 mistCol = u_mode == 1
    ? vec3(0.84, 0.90, 0.96)
    : (u_mode == 2 ? vec3(0.34, 0.42, 0.54) : vec3(0.54, 0.64, 0.76));
  float mistAmt = farMask * u_intensity * (u_mode == 2 ? 0.34 : 0.18);
  col = mix(col, mistCol, mistAmt);

  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

const LAYER_INDEX: Record<XRayLayer, number> = {
  live: 0,
  permeability: 1,
  windFlex: 2,
  openSky: 3,
  depth: 4,
  normals: 5,
};

const MODE_INDEX = {
  rain: 0,
  snow: 1,
  storm: 2,
} as const;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = (e) => reject(e);
    img.src = src;
  });
}

export class WeatherEngine {
  private glCanvas: HTMLCanvasElement;
  private overlayCanvas: HTMLCanvasElement;
  private overlayCtx: CanvasRenderingContext2D;

  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;

  private texPhoto: WebGLTexture | null = null;
  private texDepth: WebGLTexture | null = null;
  private texNormals: WebGLTexture | null = null;
  private texWeather: WebGLTexture | null = null;
  private texSim: WebGLTexture | null = null;

  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private fallbackPhotoCanvas: HTMLCanvasElement | null = null;
  private snowBokehSprite: HTMLCanvasElement | null = null;

  // Simulation grids (256 x 160)
  private depthGrid = new Float32Array(SIM_COUNT);
  private nxGrid = new Float32Array(SIM_COUNT);
  private nyGrid = new Float32Array(SIM_COUNT);
  private nzGrid = new Float32Array(SIM_COUNT);
  private permGrid = new Uint8Array(SIM_COUNT);
  private flexGrid = new Uint8Array(SIM_COUNT);
  private skyGrid = new Uint8Array(SIM_COUNT);

  // Dynamic hydrology & snow state
  private water = new Float32Array(SIM_COUNT);
  private waterNext = new Float32Array(SIM_COUNT);
  private wetness = new Float32Array(SIM_COUNT);
  private snow = new Float32Array(SIM_COUNT);
  private rippleField = new Float32Array(SIM_COUNT);
  private simTexBytes = new Uint8Array(SIM_COUNT * 4);

  // Particles
  private rainDrops: RainParticle[] = [];
  private snowFlakes: SnowParticle[] = [];
  private ripples: Ripple[] = [];
  private splashes: SplashDrop[] = [];

  private config: SimulationConfig = {
    mode: "rain",
    intensity: 0.72,
    windStrength: 0.35,
    accumulation: 0.68,
    layer: "live",
    pourActive: true,
  };

  private rafId: number | null = null;
  private lastTime = 0;
  private elapsed = 0;
  private frameCounter = 0;
  private fpsAccum = 0;
  private currentFps = 60;
  private drainedVolume = 0;
  private sceneLoaded = false;

  private pourState: { active: boolean; x: number; y: number } = {
    active: false,
    x: 0.5,
    y: 0.5,
  };

  private meltingRate = 0;
  private simAccum = 0;
  private simDirty = true;
  private wipeX = -1;
  private wipeLayer = 4;
  private onTelemetry?: (stats: TelemetryStats) => void;
  private lastTelemetryTime = 0;

  private preserveBuffer: boolean;

  constructor(
    glCanvas: HTMLCanvasElement,
    overlayCanvas: HTMLCanvasElement,
    onTelemetry?: (stats: TelemetryStats) => void,
    options?: { preserveDrawingBuffer?: boolean }
  ) {
    this.glCanvas = glCanvas;
    this.overlayCanvas = overlayCanvas;
    this.preserveBuffer = Boolean(options?.preserveDrawingBuffer);
    const ctx = overlayCanvas.getContext("2d", { alpha: true });
    if (!ctx) throw new Error("Failed to acquire 2D overlay context");
    this.overlayCtx = ctx;
    this.onTelemetry = onTelemetry;

    this.initParticles();
    this.initSnowBokehSprite();
    this.initWebGL2();
  }

  private initSnowBokehSprite() {
    const size = 48;
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const half = size * 0.5;
    const g = ctx.createRadialGradient(half, half, 0, half, half, half);
    g.addColorStop(0.0, "rgba(255, 255, 255, 1.0)");
    g.addColorStop(0.28, "rgba(248, 252, 255, 0.82)");
    g.addColorStop(0.62, "rgba(236, 246, 255, 0.30)");
    g.addColorStop(1.0, "rgba(230, 242, 255, 0.0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    this.snowBokehSprite = c;
  }

  private initParticles() {
    this.rainDrops = [];
    for (let i = 0; i < 460; i++) {
      const z = Math.pow(Math.random(), 0.85);
      this.rainDrops.push({
        x: Math.random(),
        y: Math.random(),
        z,
        speed: 0.62 + z * 1.4,
        length: 0.015 + z * 0.042,
        opacity: 0.14 + z * 0.42,
      });
    }
    this.rainDrops.sort((a, b) => a.z - b.z);

    this.snowFlakes = [];
    for (let i = 0; i < 360; i++) {
      const z = Math.random();
      this.snowFlakes.push({
        x: Math.random(),
        y: Math.random(),
        z,
        size: 1.2 + z * 3.8,
        speed: 0.06 + z * 0.14,
        phase: Math.random() * Math.PI * 2,
        drift: 0.5 + Math.random() * 1.1,
      });
    }
    this.snowFlakes.sort((a, b) => a.z - b.z);
  }

  private initWebGL2() {
    try {
      const glCanvas = this.glCanvas;
      const gl = glCanvas.getContext("webgl2", {
        antialias: false,
        depth: false,
        alpha: false,
        powerPreference: "high-performance",
        preserveDrawingBuffer: this.preserveBuffer,
      });
      if (!gl) return;

      const vs = this.compileShader(gl, gl.VERTEX_SHADER, VERT_SHADER);
      const fs = this.compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SHADER);
      if (!vs || !fs) return;

      const prog = gl.createProgram()!;
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        console.warn("WebGL2 link failed:", gl.getProgramInfoLog(prog));
        return;
      }

      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      const buf = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
        gl.STATIC_DRAW
      );
      const loc = gl.getAttribLocation(prog, "a_pos");
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

      this.gl = gl;
      this.program = prog;
      this.vao = vao;

      const uNames = [
        "u_photo",
        "u_depth",
        "u_normals",
        "u_weather",
        "u_sim",
        "u_time",
        "u_wind",
        "u_intensity",
        "u_mode",
        "u_layer",
        "u_wipeX",
        "u_wipeLayer",
        "u_res",
      ];
      for (const name of uNames) {
        this.uniforms[name] = gl.getUniformLocation(prog, name);
      }

      this.texSim = this.createTexture(gl, gl.LINEAR);
      gl.bindTexture(gl.TEXTURE_2D, this.texSim);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        SIM_W,
        SIM_H,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        this.simTexBytes
      );
    } catch (err) {
      console.warn("WebGL2 init fallback to 2D:", err);
      this.gl = null;
    }
  }

  private compileShader(
    gl: WebGL2RenderingContext,
    type: number,
    src: string
  ): WebGLShader | null {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.warn("Shader compile error:", gl.getShaderInfoLog(sh));
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  private createTexture(
    gl: WebGL2RenderingContext,
    filter: number
  ): WebGLTexture {
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    return tex;
  }

  private uploadImageTexture(
    img: HTMLImageElement,
    existing: WebGLTexture | null,
    filter: number
  ): WebGLTexture | null {
    if (!this.gl) return null;
    const gl = this.gl;
    const tex = existing ?? this.createTexture(gl, filter);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    return tex;
  }

  public async loadScene(maps: {
    photoPng: string;
    depthPng: string;
    normalsPng: string;
    weatherPng: string;
  }) {
    const [photoImg, depthImg, normalsImg, weatherImg] = await Promise.all([
      loadImage(maps.photoPng),
      loadImage(maps.depthPng),
      loadImage(maps.normalsPng),
      loadImage(maps.weatherPng),
    ]);

    const w = photoImg.naturalWidth || 1280;
    const h = photoImg.naturalHeight || 720;

    this.glCanvas.width = w;
    this.glCanvas.height = h;
    this.overlayCanvas.width = w;
    this.overlayCanvas.height = h;

    const fb = document.createElement("canvas");
    fb.width = w;
    fb.height = h;
    fb.getContext("2d")!.drawImage(photoImg, 0, 0, w, h);
    this.fallbackPhotoCanvas = fb;

    if (this.gl) {
      this.texPhoto = this.uploadImageTexture(photoImg, this.texPhoto, this.gl.LINEAR);
      this.texDepth = this.uploadImageTexture(depthImg, this.texDepth, this.gl.LINEAR);
      this.texNormals = this.uploadImageTexture(normalsImg, this.texNormals, this.gl.LINEAR);
      this.texWeather = this.uploadImageTexture(weatherImg, this.texWeather, this.gl.LINEAR);
    }

    this.decodeMapsToSimGrid(depthImg, normalsImg, weatherImg);
    this.resetDry();
    this.sceneLoaded = true;
  }

  private decodeMapsToSimGrid(
    depthImg: HTMLImageElement,
    normalsImg: HTMLImageElement,
    weatherImg: HTMLImageElement
  ) {
    const c = document.createElement("canvas");
    c.width = SIM_W;
    c.height = SIM_H;
    const ctx = c.getContext("2d", { willReadFrequently: true })!;

    ctx.clearRect(0, 0, SIM_W, SIM_H);
    ctx.drawImage(depthImg, 0, 0, SIM_W, SIM_H);
    const dBytes = ctx.getImageData(0, 0, SIM_W, SIM_H).data;

    ctx.clearRect(0, 0, SIM_W, SIM_H);
    ctx.drawImage(normalsImg, 0, 0, SIM_W, SIM_H);
    const nBytes = ctx.getImageData(0, 0, SIM_W, SIM_H).data;

    ctx.clearRect(0, 0, SIM_W, SIM_H);
    ctx.drawImage(weatherImg, 0, 0, SIM_W, SIM_H);
    const wBytes = ctx.getImageData(0, 0, SIM_W, SIM_H).data;

    for (let i = 0; i < SIM_COUNT; i++) {
      const o = i * 4;
      this.depthGrid[i] = dBytes[o] / 255;

      let nx = 1 - (2 * nBytes[o]) / 255;
      let ny = (2 * nBytes[o + 1]) / 255 - 1;
      let nz = (2 * nBytes[o + 2]) / 255 - 1;
      const len = Math.hypot(nx, ny, nz) || 1;
      this.nxGrid[i] = nx / len;
      this.nyGrid[i] = ny / len;
      this.nzGrid[i] = nz / len;

      this.permGrid[i] = wBytes[o];
      this.flexGrid[i] = wBytes[o + 1];
      this.skyGrid[i] = wBytes[o + 2];
    }
  }

  public updateConfig(next: Partial<SimulationConfig>) {
    this.config = { ...this.config, ...next };
  }

  public setPourPointer(active: boolean, normX = 0.5, normY = 0.5) {
    this.pourState.active = active;
    this.pourState.x = Math.max(0, Math.min(1, normX));
    this.pourState.y = Math.max(0, Math.min(1, normY));
  }

  public pourBurst(normX: number, normY: number, radiusCells = 6, amount = 0.45) {
    const cx = Math.floor(normX * SIM_W);
    const cy = Math.floor(normY * SIM_H);
    const r2 = radiusCells * radiusCells;
    for (let dy = -radiusCells; dy <= radiusCells; dy++) {
      const y = cy + dy;
      if (y < 1 || y >= SIM_H - 1) continue;
      for (let dx = -radiusCells; dx <= radiusCells; dx++) {
        const x = cx + dx;
        if (x < 1 || x >= SIM_W - 1) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 <= r2) {
          const falloff = 1 - Math.sqrt(d2) / (radiusCells + 0.5);
          const idx = y * SIM_W + x;
          this.water[idx] = Math.min(2.0, this.water[idx] + amount * falloff);
          this.wetness[idx] = Math.min(1, this.wetness[idx] + 0.65 * falloff);
          this.rippleField[idx] = Math.min(1, this.rippleField[idx] + 0.75 * falloff);
          if (this.snow[idx] > 0) {
            this.snow[idx] = Math.max(0, this.snow[idx] - amount * 0.6 * falloff);
          }
        }
      }
    }

    if (this.ripples.length < 48) {
      this.ripples.push({
        x: normX,
        y: normY,
        age: 0,
        maxRadius: 0.03 + Math.random() * 0.022,
        strength: 0.85,
      });
    }
    for (let i = 0; i < 4; i++) {
      if (this.splashes.length < 90) {
        this.splashes.push({
          x: normX + (Math.random() - 0.5) * 0.012,
          y: normY + (Math.random() - 0.5) * 0.012,
          vx: (Math.random() - 0.5) * 0.14,
          vy: -0.10 - Math.random() * 0.15,
          life: 1.0,
        });
      }
    }
  }

  public meltSnow() {
    this.meltingRate = 1.0;
  }

  public resetDry() {
    this.water.fill(0);
    this.waterNext.fill(0);
    this.wetness.fill(0);
    this.snow.fill(0);
    this.rippleField.fill(0);
    this.ripples = [];
    this.splashes = [];
    this.drainedVolume = 0;
    this.meltingRate = 0;
    this.packSimTexture();
    this.simDirty = true;
  }

  public start() {
    if (this.rafId !== null) return;
    this.lastTime = performance.now();
    const tick = (now: number) => {
      const rawDt = (now - this.lastTime) / 1000;
      this.lastTime = now;
      const dt = Math.min(0.05, Math.max(0.004, rawDt));
      this.elapsed += dt;

      this.frameCounter++;
      this.fpsAccum += rawDt;
      if (this.fpsAccum >= 0.45) {
        this.currentFps = Math.round(this.frameCounter / this.fpsAccum);
        this.frameCounter = 0;
        this.fpsAccum = 0;
      }

      if (this.sceneLoaded) {
        // Step 256x160 hydrology grid at ~30 Hz (smooth & half the CPU/GPU upload cost)
        this.simAccum += dt;
        if (this.simAccum >= 0.032 || this.pourState.active) {
          this.stepSimulation(Math.min(0.05, this.simAccum));
          this.simAccum = 0;
          this.simDirty = true;
        }
        // Step particles & render full-res WebGL2 + 2D overlay at full 60 FPS
        this.stepParticles(dt);
        this.render(dt);
        if (this.onTelemetry && now - this.lastTelemetryTime > 260) {
          this.lastTelemetryTime = now;
          this.onTelemetry(this.computeTelemetry());
        }
      }

      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public setXRayWipe(wipeX: number, layerIndex: number) {
    this.wipeX = wipeX;
    this.wipeLayer = layerIndex;
  }

  /**
   * Advances simulation & renders one exact deterministic frame (used for crisp video capture).
   */
  public renderDeterministicStep(dt: number) {
    if (!this.sceneLoaded) return;
    this.elapsed += dt;
    this.stepSimulation(dt);
    this.simDirty = true;
    this.stepParticles(dt);
    this.render(dt);
  }

  public stop() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public destroy() {
    this.stop();
    if (this.gl) {
      const gl = this.gl;
      if (this.texPhoto) gl.deleteTexture(this.texPhoto);
      if (this.texDepth) gl.deleteTexture(this.texDepth);
      if (this.texNormals) gl.deleteTexture(this.texNormals);
      if (this.texWeather) gl.deleteTexture(this.texWeather);
      if (this.texSim) gl.deleteTexture(this.texSim);
      if (this.program) gl.deleteProgram(this.program);
      if (this.vao) gl.deleteVertexArray(this.vao);
    }
  }

  private stepSimulation(dt: number) {
    const { mode, intensity, accumulation, pourActive } = this.config;
    const isRain = mode === "rain" || mode === "storm";
    const isSnow = mode === "snow";
    const rainRate = isRain
      ? intensity * (0.20 + accumulation * 0.80) * (mode === "storm" ? 1.35 : 1.0)
      : 0;
    const snowRate = isSnow ? intensity * (0.22 + accumulation * 0.85) : 0;

    if (pourActive && this.pourState.active) {
      this.pourBurst(this.pourState.x, this.pourState.y, 6, 0.36 * (dt * 60));
    }

    const meltActive = this.meltingRate > 0.01;
    let totalSnowLeft = 0;

    // 1. Deposition, Snow Accumulation, Melting & Drainage
    for (let i = 0; i < SIM_COUNT; i++) {
      const sky = this.skyGrid[i];
      const perm = this.permGrid[i];
      const ny = this.nyGrid[i];
      const depth = this.depthGrid[i];

      if (depth < 0.08) {
        this.water[i] = 0;
        this.wetness[i] = 0;
        this.snow[i] = 0;
        this.rippleField[i] = 0;
        continue;
      }

      // Rain deposits strictly on Open-Sky (B > 128) surfaces
      if (rainRate > 0 && sky > 128) {
        // Horizontal/upward surfaces collect water; vertical walls only get damp wetness film
        if (ny > 0.35) {
          const catchFactor = 0.4 + 0.6 * ny;
          const deposit = rainRate * catchFactor * dt * 0.24;
          this.water[i] = Math.min(1.6, this.water[i] + deposit);
          this.wetness[i] = Math.min(1.0, this.wetness[i] + deposit * 4.5);
        } else {
          // Vertical walls get damp sheen without flooding the ground beneath
          this.wetness[i] = Math.min(0.65, this.wetness[i] + rainRate * dt * 0.35);
        }

        if (this.snow[i] > 0) {
          const melted = Math.min(this.snow[i], rainRate * dt * 0.36);
          this.snow[i] -= melted;
          this.water[i] = Math.min(1.6, this.water[i] + melted * 0.75);
        }
      }

      // Snow accumulates strictly on upward-facing (ny > 0.45) and sky-exposed (B > 128) pixels
      if (snowRate > 0 && sky > 128 && ny > 0.45 && !meltActive) {
        const slopeWeight = Math.min(1, (ny - 0.45) / 0.35);
        const drainResist = perm > 220 ? 0.15 : 1.0;
        const maxSnow = 0.25 + accumulation * 0.75;
        this.snow[i] = Math.min(
          maxSnow,
          this.snow[i] + snowRate * slopeWeight * drainResist * dt * 0.42
        );
      }

      // Melt snow into live runoff water
      if (meltActive && this.snow[i] > 0) {
        const meltAmt = Math.min(this.snow[i], dt * 0.65);
        this.snow[i] -= meltAmt;
        this.water[i] = Math.min(1.6, this.water[i] + meltAmt * 0.95);
        this.wetness[i] = Math.min(1.0, this.wetness[i] + meltAmt * 2.4);
      }
      totalSnowLeft += this.snow[i];

      // Drainage & evaporation balance so slopes stay glistening wet while concave basins pool!
      let w = this.water[i];
      if (w > 0.0001) {
        let drain = 0;
        if (perm > 220) {
          // Storm drains / grates evacuate water almost instantaneously
          drain = Math.min(w, w * 12.0 * dt + 0.85 * dt);
        } else if (perm > 120) {
          // Permeable soil / grass / foliage drains steadily
          const soilFactor = (perm - 120) / 135;
          drain = Math.min(w, (0.45 + 1.6 * soilFactor) * dt * (0.45 + w));
        } else {
          // Impermeable stone/concrete:
          // Flat recessed basins (ny > 0.95) retain deep mirror puddles;
          // steeper slopes shed water faster into thin glistening sheet film
          const basinRetain = ny > 0.95 ? 0.035 : 0.14;
          drain = Math.min(w, (basinRetain * w + 0.012) * dt);
        }
        w -= drain;
        this.drainedVolume += drain;
        this.water[i] = w;
        if (w > 0.01) {
          this.wetness[i] = Math.min(1.0, this.wetness[i] + w * dt * 4.5);
        }
      } else {
        const dryRate = rainRate > 0 && sky > 128 ? 0.0 : 0.06 * dt;
        this.wetness[i] = Math.max(0, this.wetness[i] - dryRate);
      }

      this.rippleField[i] = Math.max(0, this.rippleField[i] - dt * 1.9);
    }

    if (meltActive && totalSnowLeft < 1.5) {
      this.meltingRate = 0;
    }

    // 2. Depth-Aware Shallow-Water Advection + Open-Boundary Outflow
    this.waterNext.fill(0);
    const pourDown = this.pourState.active;

    for (let y = 1; y < SIM_H - 1; y++) {
      const rowOff = y * SIM_W;
      for (let x = 1; x < SIM_W - 1; x++) {
        const i = rowOff + x;
        const w = this.water[i];
        if (w <= 0.0005) continue;

        const nx = this.nxGrid[i];
        const ny = this.nyGrid[i];
        const nz = this.nzGrid[i];
        const perm = this.permGrid[i];
        const dSrc = this.depthGrid[i];
        const skySrc = this.skyGrid[i];

        // Compute downhill tangent velocity in screen space (zero allocations)
        const flatSteepness = Math.max(0, 1 - ny * ny);
        const vx = nx * (ny > 0.2 ? 1.85 : 0.45);
        const vyDir = nz < -0.18 ? -1.05 : 1.0;
        const vy = ny > 0.965 ? 0 : vyDir * flatSteepness * 2.25;
        const speed = Math.sqrt(vx * vx + vy * vy);

        // Basin retention vs slope runoff
        const isBasinFloor = perm < 50 && ny > 0.95;
        const advectFrac = isBasinFloor
          ? Math.min(0.28, speed * 0.25)
          : Math.min(0.88, 0.24 + speed * 0.68);

        const stay = w * (1 - advectFrac);
        const move = w * advectFrac;

        // Open-boundary outflow
        const tx = x + vx * 1.25;
        const ty = y + vy * 1.25;
        if (tx < 1 || tx >= SIM_W - 2 || ty < 1 || ty >= SIM_H - 2) {
          this.drainedVolume += move;
        } else {
          const x0 = tx | 0;
          const y0 = ty | 0;
          const iTarget = y0 * SIM_W + x0;

          const depthJump = Math.abs(this.depthGrid[iTarget] - dSrc) > 0.16;
          const enteringShelterFromRain =
            skySrc > 128 && this.skyGrid[iTarget] < 40 && !pourDown;

          if (depthJump || enteringShelterFromRain) {
            this.drainedVolume += move;
          } else {
            const fx = tx - x0;
            const fy = ty - y0;
            const oneMinusFx = 1 - fx;
            const oneMinusFy = 1 - fy;
            this.waterNext[iTarget] += move * oneMinusFx * oneMinusFy;
            this.waterNext[iTarget + 1] += move * fx * oneMinusFy;
            this.waterNext[iTarget + SIM_W] += move * oneMinusFx * fy;
            this.waterNext[iTarget + SIM_W + 1] += move * fx * fy;
          }
        }

        // Zero-allocation hydrostatic puddle leveling among compatible flat neighbors
        if (stay > 0.0005) {
          if (ny > 0.55) {
            const spread = stay * 0.22;
            const keep = stay - spread;
            this.waterNext[i] += keep;

            const nL = i - 1;
            const nR = i + 1;
            const nU = i - SIM_W;
            const nD = i + SIM_W;

            let wL = 0;
            if (
              this.nyGrid[nL] > 0.5 &&
              Math.abs(this.depthGrid[nL] - dSrc) <= 0.14 &&
              !(skySrc > 128 && this.skyGrid[nL] < 40 && !pourDown)
            ) {
              wL = Math.max(0.04, w - this.water[nL] + 0.06);
            }
            let wR = 0;
            if (
              this.nyGrid[nR] > 0.5 &&
              Math.abs(this.depthGrid[nR] - dSrc) <= 0.14 &&
              !(skySrc > 128 && this.skyGrid[nR] < 40 && !pourDown)
            ) {
              wR = Math.max(0.04, w - this.water[nR] + 0.06);
            }
            let wU = 0;
            if (
              this.nyGrid[nU] > 0.5 &&
              Math.abs(this.depthGrid[nU] - dSrc) <= 0.14 &&
              !(skySrc > 128 && this.skyGrid[nU] < 40 && !pourDown)
            ) {
              wU = Math.max(0.04, w - this.water[nU] + 0.06);
            }
            let wD = 0;
            if (
              this.nyGrid[nD] > 0.5 &&
              Math.abs(this.depthGrid[nD] - dSrc) <= 0.14 &&
              !(skySrc > 128 && this.skyGrid[nD] < 40 && !pourDown)
            ) {
              wD = Math.max(0.04, w - this.water[nD] + 0.06);
            }

            const wSum = wL + wR + wU + wD;
            if (wSum > 0.0001) {
              const inv = spread / wSum;
              if (wL > 0) this.waterNext[nL] += wL * inv;
              if (wR > 0) this.waterNext[nR] += wR * inv;
              if (wU > 0) this.waterNext[nU] += wU * inv;
              if (wD > 0) this.waterNext[nD] += wD * inv;
            } else {
              this.waterNext[i] += spread;
            }
          } else {
            this.waterNext[i] += stay;
          }
        }
      }
    }

    // Swap buffers & propagate wetness along runoff trails
    for (let i = 0; i < SIM_COUNT; i++) {
      const wn = Math.min(1.6, this.waterNext[i]);
      this.water[i] = wn;
      if (wn > 0.025) {
        this.wetness[i] = Math.min(1.0, this.wetness[i] + wn * 0.4);
      }
    }

    // 3. Raindrop Ripple Impacts strictly on open-sky puddles
    if (isRain && intensity > 0.05) {
      const attempts = Math.ceil(intensity * 12);
      for (let k = 0; k < attempts; k++) {
        const rx = Math.random();
        const ry = Math.random();
        const sx = Math.floor(rx * SIM_W);
        const sy = Math.floor(ry * SIM_H);
        const idx = sy * SIM_W + sx;
        if (this.water[idx] > 0.22 && this.skyGrid[idx] > 128 && this.nyGrid[idx] > 0.55) {
          this.rippleField[idx] = 1.0;
          if (this.ripples.length < 44) {
            this.ripples.push({
              x: rx,
              y: ry,
              age: 0,
              maxRadius: 0.011 + this.depthGrid[idx] * 0.019,
              strength: 0.45 + intensity * 0.42,
            });
          }
        }
      }
    }

    for (let i = this.ripples.length - 1; i >= 0; i--) {
      this.ripples[i].age += dt * 1.5;
      if (this.ripples[i].age >= 1) this.ripples.splice(i, 1);
    }

    for (let i = this.splashes.length - 1; i >= 0; i--) {
      const sp = this.splashes[i];
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.vy += 0.65 * dt;
      sp.life -= dt * 2.5;
      if (sp.life <= 0) this.splashes.splice(i, 1);
    }

    this.packSimTexture();
  }

  private stepParticles(dt: number) {
    const { mode, intensity, windStrength } = this.config;
    const effectiveWind = windStrength * (mode === "storm" ? 1.55 : 1.0);

    if (mode === "rain" || mode === "storm") {
      const speedMult = 0.78 + intensity * 0.68 + (mode === "storm" ? 0.35 : 0);
      for (let i = 0; i < this.rainDrops.length; i++) {
        const p = this.rainDrops[i];
        p.y += p.speed * speedMult * dt;
        p.x += effectiveWind * (0.28 + p.z * 0.55) * dt;
        if (p.y > 1.05) {
          p.y = -0.05 - Math.random() * 0.1;
          p.x = Math.random();
        }
        if (p.x > 1.12) p.x -= 1.24;
        if (p.x < -0.12) p.x += 1.24;
      }
    } else if (mode === "snow") {
      const speedMult = 0.65 + intensity * 0.7;
      for (let i = 0; i < this.snowFlakes.length; i++) {
        const s = this.snowFlakes[i];
        s.phase += dt * (1.8 + s.drift);
        s.y += s.speed * speedMult * dt;
        s.x += (effectiveWind * (0.22 + s.z * 0.38) + Math.sin(s.phase) * 0.045 * s.drift) * dt;
        if (s.y > 1.05) {
          s.y = -0.04;
          s.x = Math.random();
        }
        if (s.x > 1.08) s.x -= 1.16;
        if (s.x < -0.08) s.x += 1.16;
      }
    }
  }

  private packSimTexture() {
    for (let i = 0; i < SIM_COUNT; i++) {
      const o = i * 4;
      this.simTexBytes[o] = Math.min(255, Math.round((this.water[i] / 0.9) * 255));
      this.simTexBytes[o + 1] = Math.min(255, Math.round(this.wetness[i] * 255));
      this.simTexBytes[o + 2] = Math.min(255, Math.round(this.snow[i] * 255));
      this.simTexBytes[o + 3] = Math.min(255, Math.round(this.rippleField[i] * 255));
    }
  }

  private render(_dt: number) {
    const w = this.glCanvas.width;
    const h = this.glCanvas.height;

    if (this.gl && this.program && this.vao && this.texPhoto) {
      const gl = this.gl;
      gl.viewport(0, 0, w, h);
      gl.useProgram(this.program);
      gl.bindVertexArray(this.vao);

      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, this.texSim);
      if (this.simDirty) {
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          0,
          0,
          0,
          SIM_W,
          SIM_H,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          this.simTexBytes
        );
        this.simDirty = false;
      }

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texPhoto);
      gl.uniform1i(this.uniforms.u_photo, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.texDepth);
      gl.uniform1i(this.uniforms.u_depth, 1);

      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.texNormals);
      gl.uniform1i(this.uniforms.u_normals, 2);

      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.texWeather);
      gl.uniform1i(this.uniforms.u_weather, 3);

      gl.uniform1i(this.uniforms.u_sim, 4);
      gl.uniform1f(this.uniforms.u_time, this.elapsed);
      gl.uniform1f(this.uniforms.u_wind, this.config.windStrength);
      gl.uniform1f(this.uniforms.u_intensity, this.config.intensity);
      gl.uniform1i(this.uniforms.u_mode, MODE_INDEX[this.config.mode]);
      gl.uniform1i(this.uniforms.u_layer, LAYER_INDEX[this.config.layer]);
      gl.uniform1f(this.uniforms.u_wipeX, this.wipeX);
      gl.uniform1i(this.uniforms.u_wipeLayer, this.wipeLayer);
      gl.uniform2f(this.uniforms.u_res, w, h);

      gl.drawArrays(gl.TRIANGLES, 0, 6);

      // Clear transparent 2D overlay (zero WebGL-to-2D GPU readback!)
      this.overlayCtx.clearRect(0, 0, w, h);
    } else if (this.fallbackPhotoCanvas) {
      this.overlayCtx.drawImage(this.fallbackPhotoCanvas, 0, 0, w, h);
    }

    if (this.config.layer !== "live") return;
    this.renderOverlayParticles(w, h);
  }

  private renderOverlayParticles(w: number, h: number) {
    const ctx = this.overlayCtx;
    const { mode, intensity, windStrength, pourActive } = this.config;

    // 1. Puddle Ripple Rings
    if (this.ripples.length > 0) {
      ctx.save();
      for (let i = 0; i < this.ripples.length; i++) {
        const rp = this.ripples[i];
        const rx = rp.age * rp.maxRadius * w;
        const ry = rx * 0.32;
        const alpha = (1 - rp.age) * rp.strength * 0.58;
        ctx.strokeStyle = `rgba(220, 240, 255, ${alpha.toFixed(3)})`;
        ctx.lineWidth = 1.1 + (1 - rp.age) * 0.85;
        ctx.beginPath();
        ctx.ellipse(rp.x * w, rp.y * h, rx, ry, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 2. Photorealistic Soft Head-to-Tail Gradient Rain Streaks (thin, subtle opacity 0.22-0.38)
    if ((mode === "rain" || mode === "storm") && intensity > 0.02) {
      const activeCount = Math.floor(
        this.rainDrops.length * Math.min(1, intensity * (mode === "storm" ? 1.15 : 0.92))
      );
      const effectiveWind = windStrength * (mode === "storm" ? 1.55 : 1.0);
      const lenScale = h * (0.90 + intensity * 0.45);
      const intensityAlpha = 0.58 + intensity * 0.42;

      ctx.save();
      ctx.lineCap = "round";
      for (let i = 0; i < activeCount; i++) {
        const p = this.rainDrops[i];
        const sx = Math.max(0, Math.min(SIM_W - 1, (p.x * SIM_W) | 0));
        const sy = Math.max(0, Math.min(SIM_H - 1, (p.y * SIM_H) | 0));
        const idx = sy * SIM_W + sx;
        if (p.z + 0.12 < this.depthGrid[idx]) continue;
        if (this.skyGrid[idx] < 60 && p.z < 0.86) continue;

        const px = p.x * w;
        const py = p.y * h;
        const len = p.length * lenScale;
        const dx = effectiveWind * len * 0.46;
        const dy = len;

        // Subtle camera-captured opacity (0.20..0.38 range scaled by depth & intensity)
        const peakAlpha = (0.16 + p.z * 0.22) * intensityAlpha;
        const grad = ctx.createLinearGradient(px, py, px + dx, py + dy);
        grad.addColorStop(0.0, "rgba(218, 236, 252, 0)");
        grad.addColorStop(0.35, `rgba(218, 236, 252, ${(peakAlpha * 0.45).toFixed(3)})`);
        grad.addColorStop(0.84, `rgba(232, 245, 255, ${peakAlpha.toFixed(3)})`);
        grad.addColorStop(1.0, "rgba(232, 245, 255, 0)");

        // 50% thinner streaks for realistic optical motion blur
        ctx.strokeStyle = grad;
        ctx.lineWidth = 0.35 + p.z * 0.58;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + dx, py + dy);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 3. Soft Radial-Gradient Bokeh Snowflakes (natural photographic depth-of-field)
    if (mode === "snow" && intensity > 0.02) {
      const activeCount = Math.floor(this.snowFlakes.length * Math.min(1, intensity * 1.05));
      const sizeScale = 0.85 + intensity * 0.35;
      const alphaScale = 0.55 + intensity * 0.45;
      const sprite = this.snowBokehSprite;

      ctx.save();
      for (let i = 0; i < activeCount; i++) {
        const s = this.snowFlakes[i];
        const sx = Math.max(0, Math.min(SIM_W - 1, (s.x * SIM_W) | 0));
        const sy = Math.max(0, Math.min(SIM_H - 1, (s.y * SIM_H) | 0));
        const idx = sy * SIM_W + sx;
        if (s.z + 0.16 < this.depthGrid[idx]) continue;
        if (this.skyGrid[idx] < 60 && s.z < 0.85) continue;

        // Varied bokeh sizes & soft depth opacities (foreground flakes larger & softer)
        const baseR = (1.6 + s.z * 4.4) * (0.72 + (s.drift - 0.5) * 0.45) * sizeScale;
        const px = s.x * w;
        const py = s.y * h;
        const flakeAlpha = (0.20 + (1.0 - Math.abs(s.z - 0.55)) * 0.48) * alphaScale;

        if (sprite) {
          ctx.globalAlpha = Math.max(0.12, Math.min(0.72, flakeAlpha));
          ctx.drawImage(sprite, px - baseR, py - baseR, baseR * 2, baseR * 2);
        } else {
          const g = ctx.createRadialGradient(px, py, 0, px, py, baseR);
          g.addColorStop(0, `rgba(255,255,255,${flakeAlpha.toFixed(3)})`);
          g.addColorStop(1, "rgba(240,248,255,0)");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(px, py, baseR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    // 4. Sleek Minimal Glowing White/Cyan Pour Ring Cursor with Subtle Ripple Pulse
    if (pourActive && this.pourState.active) {
      const px = this.pourState.x * w;
      const py = this.pourState.y * h;
      const pulse = (this.elapsed * 1.9) % 1.0;

      ctx.save();
      // Subtle ambient radial halo
      const halo = ctx.createRadialGradient(px, py, 2, px, py, 22);
      halo.addColorStop(0, "rgba(224, 246, 255, 0.28)");
      halo.addColorStop(0.55, "rgba(56, 189, 248, 0.12)");
      halo.addColorStop(1, "rgba(56, 189, 248, 0)");
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(px, py, 22, 0, Math.PI * 2);
      ctx.fill();

      // Expanding tiny ripple pulse ring (foreshortened gently on ground plane)
      const pulseR = 9 + pulse * 17;
      ctx.strokeStyle = `rgba(186, 236, 255, ${((1 - pulse) * 0.55).toFixed(3)})`;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.ellipse(px, py, pulseR, pulseR * 0.52, 0, 0, Math.PI * 2);
      ctx.stroke();

      // Crisp sleek outer white/cyan cursor ring
      ctx.shadowColor = "rgba(56, 189, 248, 0.75)";
      ctx.shadowBlur = 8;
      ctx.strokeStyle = "rgba(240, 250, 255, 0.92)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(px, py, 10.5, 0, Math.PI * 2);
      ctx.stroke();

      // Minimal center pinpoint dot
      ctx.shadowBlur = 0;
      ctx.fillStyle = "rgba(186, 238, 255, 0.95)";
      ctx.beginPath();
      ctx.arc(px, py, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private computeTelemetry(): TelemetryStats {
    let valid = 0;
    let wetCount = 0;
    let puddleCount = 0;
    let snowCount = 0;

    for (let i = 0; i < SIM_COUNT; i++) {
      if (this.depthGrid[i] < 0.08) continue;
      valid++;
      if (this.wetness[i] > 0.14) wetCount++;
      if (this.water[i] > 0.24 && this.nyGrid[i] > 0.55 && this.permGrid[i] < 50) {
        puddleCount++;
      }
      if (this.snow[i] > 0.12 && this.nyGrid[i] > 0.45 && this.skyGrid[i] > 128) {
        snowCount++;
      }
    }

    const denom = Math.max(1, valid);
    return {
      fps: this.currentFps,
      wetCoverage: Math.round((wetCount / denom) * 100),
      puddleCoverage: Math.round((puddleCount / denom) * 100),
      snowCoverage: Math.round((snowCount / denom) * 100),
      drainedVolume: Math.round(this.drainedVolume * 10) / 10,
    };
  }
}
