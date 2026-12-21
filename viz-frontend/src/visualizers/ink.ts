import { Visualizer, VisualizerParams } from "./types";
import { colorWithAlpha, discRadius, drawAlbumDisc, vividColor } from "./visualizerUtils";

// Ink: coloured ink drifting in water around the record.
//
// A small fluid simulation runs on the graphics card (WebGL 1, so it also runs
// in a TV's older browser). The spinning record stirs the water around it;
// each bass hit pushes a plume of ink, in the album's colours, out from the
// record's edge; quiet passages let it settle into slow curls and fade. The
// simulation is drawn at a fraction of the screen's resolution and scaled up,
// which keeps it cheap and keeps the ink soft.
//
// Colours are tone-mapped so plumes that overlap stay coloured instead of
// adding up to white.

const SIM_HEIGHT = 72; // velocity grid rows (columns follow the screen's shape)
const DYE_HEIGHT = 288; // ink grid rows
const PRESSURE_ITERATIONS = 18;
const VELOCITY_FADE = 0.35; // per second
const INK_FADE = 0.34; // per second: a plume lasts about six seconds

const VERTEX = `
precision highp float;
attribute vec2 aPosition;
varying vec2 vUv;
varying vec2 vL;
varying vec2 vR;
varying vec2 vT;
varying vec2 vB;
uniform vec2 texelSize;
void main () {
  vUv = aPosition * 0.5 + 0.5;
  vL = vUv - vec2(texelSize.x, 0.0);
  vR = vUv + vec2(texelSize.x, 0.0);
  vT = vUv + vec2(0.0, texelSize.y);
  vB = vUv - vec2(0.0, texelSize.y);
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

const SPLAT = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uTarget;
uniform float aspect;
uniform vec3 color;
uniform vec2 point;
uniform float radius;
void main () {
  vec2 p = vUv - point;
  p.x *= aspect;
  vec3 splat = exp(-dot(p, p) / radius) * color;
  gl_FragColor = vec4(texture2D(uTarget, vUv).xyz + splat, 1.0);
}`;

// The record stirring the water: a swirl in a band just outside its edge.
const STIR = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uVelocity;
uniform float aspect;
uniform float ringRadius;
uniform float swirl;
void main () {
  vec2 p = vUv - 0.5;
  p.x *= aspect;
  float r = max(length(p), 1e-4);
  float band = exp(-pow((r - ringRadius * 1.18) / (ringRadius * 0.38), 2.0));
  vec2 tangent = vec2(p.y, -p.x) / r; // clockwise, like the record
  vec2 v = texture2D(uVelocity, vUv).xy + band * tangent * swirl;
  gl_FragColor = vec4(v, 0.0, 1.0);
}`;

const ADVECT = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uVelocity;
uniform sampler2D uSource;
uniform vec2 texelSize;
uniform vec2 dyeTexelSize;
uniform float dt;
uniform float fade;
vec4 bilerp (sampler2D sam, vec2 uv, vec2 tsize) {
  vec2 st = uv / tsize - 0.5;
  vec2 iuv = floor(st);
  vec2 fuv = fract(st);
  vec4 a = texture2D(sam, (iuv + vec2(0.5, 0.5)) * tsize);
  vec4 b = texture2D(sam, (iuv + vec2(1.5, 0.5)) * tsize);
  vec4 c = texture2D(sam, (iuv + vec2(0.5, 1.5)) * tsize);
  vec4 d = texture2D(sam, (iuv + vec2(1.5, 1.5)) * tsize);
  return mix(mix(a, b, fuv.x), mix(c, d, fuv.x), fuv.y);
}
void main () {
#ifdef MANUAL_FILTERING
  vec2 coord = vUv - dt * bilerp(uVelocity, vUv, texelSize).xy * texelSize;
  vec4 result = bilerp(uSource, coord, dyeTexelSize);
#else
  vec2 coord = vUv - dt * texture2D(uVelocity, vUv).xy * texelSize;
  vec4 result = texture2D(uSource, coord);
#endif
  gl_FragColor = result / (1.0 + fade * dt);
}`;

const DIVERGENCE = `
precision highp float;
varying vec2 vUv;
varying vec2 vL;
varying vec2 vR;
varying vec2 vT;
varying vec2 vB;
uniform sampler2D uVelocity;
void main () {
  float L = texture2D(uVelocity, vL).x;
  float R = texture2D(uVelocity, vR).x;
  float T = texture2D(uVelocity, vT).y;
  float B = texture2D(uVelocity, vB).y;
  vec2 C = texture2D(uVelocity, vUv).xy;
  if (vL.x < 0.0) { L = -C.x; }
  if (vR.x > 1.0) { R = -C.x; }
  if (vT.y > 1.0) { T = -C.y; }
  if (vB.y < 0.0) { B = -C.y; }
  gl_FragColor = vec4(0.5 * (R - L + T - B), 0.0, 0.0, 1.0);
}`;

const CURL = `
precision highp float;
varying vec2 vUv;
varying vec2 vL;
varying vec2 vR;
varying vec2 vT;
varying vec2 vB;
uniform sampler2D uVelocity;
void main () {
  float L = texture2D(uVelocity, vL).y;
  float R = texture2D(uVelocity, vR).y;
  float T = texture2D(uVelocity, vT).x;
  float B = texture2D(uVelocity, vB).x;
  gl_FragColor = vec4(0.5 * (R - L - T + B), 0.0, 0.0, 1.0);
}`;

// Vorticity confinement: puts back the small curls the coarse grid smooths
// away, which is what makes the ink curl rather than smear.
const VORTICITY = `
precision highp float;
varying vec2 vUv;
varying vec2 vL;
varying vec2 vR;
varying vec2 vT;
varying vec2 vB;
uniform sampler2D uVelocity;
uniform sampler2D uCurl;
uniform float curl;
uniform float dt;
void main () {
  float L = texture2D(uCurl, vL).x;
  float R = texture2D(uCurl, vR).x;
  float T = texture2D(uCurl, vT).x;
  float B = texture2D(uCurl, vB).x;
  float C = texture2D(uCurl, vUv).x;
  vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
  force /= length(force) + 0.0001;
  force *= curl * C;
  force.y *= -1.0;
  vec2 v = texture2D(uVelocity, vUv).xy + force * dt;
  v = clamp(v, -1000.0, 1000.0);
  gl_FragColor = vec4(v, 0.0, 1.0);
}`;

const SCALE = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uTexture;
uniform float value;
void main () {
  gl_FragColor = value * texture2D(uTexture, vUv);
}`;

const PRESSURE = `
precision highp float;
varying vec2 vUv;
varying vec2 vL;
varying vec2 vR;
varying vec2 vT;
varying vec2 vB;
uniform sampler2D uPressure;
uniform sampler2D uDivergence;
void main () {
  float L = texture2D(uPressure, vL).x;
  float R = texture2D(uPressure, vR).x;
  float T = texture2D(uPressure, vT).x;
  float B = texture2D(uPressure, vB).x;
  float divergence = texture2D(uDivergence, vUv).x;
  gl_FragColor = vec4((L + R + B + T - divergence) * 0.25, 0.0, 0.0, 1.0);
}`;

const GRADIENT = `
precision highp float;
varying vec2 vUv;
varying vec2 vL;
varying vec2 vR;
varying vec2 vT;
varying vec2 vB;
uniform sampler2D uPressure;
uniform sampler2D uVelocity;
void main () {
  float L = texture2D(uPressure, vL).x;
  float R = texture2D(uPressure, vR).x;
  float T = texture2D(uPressure, vT).x;
  float B = texture2D(uPressure, vB).x;
  vec2 v = texture2D(uVelocity, vUv).xy - vec2(R - L, T - B);
  gl_FragColor = vec4(v, 0.0, 1.0);
}`;

// Drawing the ink: tone-mapped per pixel so overlaps keep their colour, with a
// little light from above on the ink's folds so it reads as depth, not paint.
const DISPLAY = `
precision highp float;
varying vec2 vUv;
varying vec2 vL;
varying vec2 vR;
varying vec2 vT;
varying vec2 vB;
uniform sampler2D uTexture;
uniform vec2 texelSize;
vec3 tone (vec3 c) {
  float m = max(c.r, max(c.g, c.b));
  if (m <= 0.0) return vec3(0.0);
  vec3 col = c * ((1.0 - exp(-m * 1.25)) / m);
  float luma = dot(col, vec3(0.299, 0.587, 0.114));
  return max(mix(vec3(luma), col, 1.2), 0.0);
}
void main () {
  vec3 c = tone(texture2D(uTexture, vUv).rgb);
  float dx = length(tone(texture2D(uTexture, vR).rgb)) - length(tone(texture2D(uTexture, vL).rgb));
  float dy = length(tone(texture2D(uTexture, vT).rgb)) - length(tone(texture2D(uTexture, vB).rgb));
  vec3 n = normalize(vec3(dx, dy, length(texelSize) * 6.0));
  float light = clamp(dot(n, normalize(vec3(-0.3, 0.5, 1.0))) + 0.25, 0.72, 1.05);
  gl_FragColor = vec4(c * light, 1.0);
}`;

interface Target {
  texture: WebGLTexture;
  fbo: WebGLFramebuffer;
  width: number;
  height: number;
}

interface DoubleTarget {
  read: Target;
  write: Target;
  swap: () => void;
}

interface Program {
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

class InkSim {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext;
  private type: number;
  private programs: Record<string, Program> = {};
  private velocity!: DoubleTarget;
  private dye!: DoubleTarget;
  private pressure!: DoubleTarget;
  private divergence!: Target;
  private curl!: Target;
  private linear = true;
  private simW = 0;
  private dyeW = 0;
  aspect = 0;

  static create(): InkSim | null {
    try {
      const canvas = document.createElement("canvas");
      const gl = canvas.getContext("webgl", {
        alpha: false,
        depth: false,
        stencil: false,
        antialias: false,
        preserveDrawingBuffer: true,
        powerPreference: "low-power",
      }) as WebGLRenderingContext | null;
      if (!gl) return null;
      return new InkSim(canvas, gl);
    } catch {
      return null;
    }
  }

  private constructor(canvas: HTMLCanvasElement, gl: WebGLRenderingContext) {
    this.canvas = canvas;
    this.gl = gl;
    // Half floats where possible (lighter), full floats otherwise.
    const half = gl.getExtension("OES_texture_half_float");
    const halfLinear = gl.getExtension("OES_texture_half_float_linear");
    const full = gl.getExtension("OES_texture_float");
    const fullLinear = gl.getExtension("OES_texture_float_linear");
    let type = 0;
    let linear = false;
    if (half && this.renderable(half.HALF_FLOAT_OES)) {
      type = half.HALF_FLOAT_OES;
      linear = !!halfLinear;
    } else if (full && this.renderable(gl.FLOAT)) {
      type = gl.FLOAT;
      linear = !!fullLinear;
    } else {
      throw new Error("No float render targets");
    }
    this.type = type;
    this.linear = linear;

    const vertex = this.compile(gl.VERTEX_SHADER, VERTEX);
    const sources: Record<string, string> = {
      splat: SPLAT,
      stir: STIR,
      advect: (linear ? "" : "#define MANUAL_FILTERING\n") + ADVECT,
      divergence: DIVERGENCE,
      curl: CURL,
      vorticity: VORTICITY,
      scale: SCALE,
      pressure: PRESSURE,
      gradient: GRADIENT,
      display: DISPLAY,
    };
    for (const [name, source] of Object.entries(sources)) {
      this.programs[name] = this.link(vertex, this.compile(gl.FRAGMENT_SHADER, source));
    }

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(0);
  }

  get lost(): boolean {
    return this.gl.isContextLost();
  }

  private renderable(type: number): boolean {
    const gl = this.gl;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 4, 4, 0, gl.RGBA, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(texture);
    return ok;
  }

  private compile(kind: number, source: string): WebGLShader {
    const gl = this.gl;
    const shader = gl.createShader(kind)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || "shader");
    return shader;
  }

  private link(vertex: WebGLShader, fragment: WebGLShader): Program {
    const gl = this.gl;
    const program = gl.createProgram()!;
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.bindAttribLocation(program, 0, "aPosition");
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || "link");
    const uniforms: Record<string, WebGLUniformLocation | null> = {};
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < count; i++) {
      const name = gl.getActiveUniform(program, i)!.name;
      uniforms[name] = gl.getUniformLocation(program, name);
    }
    return { program, uniforms };
  }

  private target(width: number, height: number, filter: number): Target {
    const gl = this.gl;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, this.type, null);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return { texture, fbo, width, height };
  }

  private double(width: number, height: number, filter: number): DoubleTarget {
    const pair: DoubleTarget = {
      read: this.target(width, height, filter),
      write: this.target(width, height, filter),
      swap: () => {
        const t = pair.read;
        pair.read = pair.write;
        pair.write = t;
      },
    };
    return pair;
  }

  private free(t: Target): void {
    this.gl.deleteTexture(t.texture);
    this.gl.deleteFramebuffer(t.fbo);
  }

  /** (Re)builds the grids when the screen's shape changes; the ink starts over. */
  resize(aspect: number): void {
    const simW = Math.max(16, Math.round(SIM_HEIGHT * aspect));
    const dyeW = Math.max(32, Math.round(DYE_HEIGHT * aspect));
    if (simW === this.simW && dyeW === this.dyeW && this.velocity) return;
    if (this.velocity) {
      [this.velocity.read, this.velocity.write, this.dye.read, this.dye.write, this.pressure.read, this.pressure.write, this.divergence, this.curl].forEach((t) => this.free(t));
    }
    const gl = this.gl;
    const filter = this.linear ? gl.LINEAR : gl.NEAREST;
    this.simW = simW;
    this.dyeW = dyeW;
    this.aspect = aspect;
    this.velocity = this.double(simW, SIM_HEIGHT, filter);
    this.dye = this.double(dyeW, DYE_HEIGHT, filter);
    this.pressure = this.double(simW, SIM_HEIGHT, gl.NEAREST);
    this.divergence = this.target(simW, SIM_HEIGHT, gl.NEAREST);
    this.curl = this.target(simW, SIM_HEIGHT, gl.NEAREST);
    this.canvas.width = dyeW;
    this.canvas.height = DYE_HEIGHT;
  }

  private use(name: string, texel: { width: number; height: number }): Program {
    const p = this.programs[name];
    this.gl.useProgram(p.program);
    const loc = p.uniforms.texelSize;
    if (loc) this.gl.uniform2f(loc, 1 / texel.width, 1 / texel.height);
    return p;
  }

  private tex(p: Program, name: string, unit: number, t: Target): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t.texture);
    gl.uniform1i(p.uniforms[name], unit);
  }

  private blit(to: Target | null): void {
    const gl = this.gl;
    if (to) {
      gl.viewport(0, 0, to.width, to.height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo);
    } else {
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** Adds ink and/or a push at a point (uv, y up). radius is in screen heights. */
  splat(x: number, y: number, vx: number, vy: number, color: [number, number, number] | null, radius: number): void {
    const gl = this.gl;
    const r2 = radius * radius;
    let p = this.use("splat", this.velocity.read);
    this.tex(p, "uTarget", 0, this.velocity.read);
    gl.uniform1f(p.uniforms.aspect, this.aspect);
    gl.uniform2f(p.uniforms.point, x, y);
    gl.uniform3f(p.uniforms.color, vx, vy, 0);
    gl.uniform1f(p.uniforms.radius, r2);
    this.blit(this.velocity.write);
    this.velocity.swap();
    if (!color) return;
    p = this.use("splat", this.dye.read);
    this.tex(p, "uTarget", 0, this.dye.read);
    gl.uniform1f(p.uniforms.aspect, this.aspect);
    gl.uniform2f(p.uniforms.point, x, y);
    gl.uniform3f(p.uniforms.color, color[0], color[1], color[2]);
    gl.uniform1f(p.uniforms.radius, r2 * 0.8);
    this.blit(this.dye.write);
    this.dye.swap();
  }

  stir(ringRadius: number, swirl: number): void {
    const gl = this.gl;
    const p = this.use("stir", this.velocity.read);
    this.tex(p, "uVelocity", 0, this.velocity.read);
    gl.uniform1f(p.uniforms.aspect, this.aspect);
    gl.uniform1f(p.uniforms.ringRadius, ringRadius);
    gl.uniform1f(p.uniforms.swirl, swirl);
    this.blit(this.velocity.write);
    this.velocity.swap();
  }

  step(dt: number, curl: number): void {
    const gl = this.gl;
    const v = this.velocity;

    let p = this.use("curl", v.read);
    this.tex(p, "uVelocity", 0, v.read);
    this.blit(this.curl);

    p = this.use("vorticity", v.read);
    this.tex(p, "uVelocity", 0, v.read);
    this.tex(p, "uCurl", 1, this.curl);
    gl.uniform1f(p.uniforms.curl, curl);
    gl.uniform1f(p.uniforms.dt, dt);
    this.blit(v.write);
    v.swap();

    p = this.use("divergence", v.read);
    this.tex(p, "uVelocity", 0, v.read);
    this.blit(this.divergence);

    p = this.use("scale", this.pressure.read);
    this.tex(p, "uTexture", 0, this.pressure.read);
    gl.uniform1f(p.uniforms.value, 0.8);
    this.blit(this.pressure.write);
    this.pressure.swap();

    p = this.use("pressure", v.read);
    this.tex(p, "uDivergence", 1, this.divergence);
    for (let i = 0; i < PRESSURE_ITERATIONS; i++) {
      this.tex(p, "uPressure", 0, this.pressure.read);
      this.blit(this.pressure.write);
      this.pressure.swap();
    }

    p = this.use("gradient", v.read);
    this.tex(p, "uPressure", 0, this.pressure.read);
    this.tex(p, "uVelocity", 1, v.read);
    this.blit(v.write);
    v.swap();

    p = this.use("advect", v.read);
    gl.uniform2f(p.uniforms.dyeTexelSize, 1 / v.read.width, 1 / v.read.height);
    this.tex(p, "uVelocity", 0, v.read);
    this.tex(p, "uSource", 1, v.read);
    gl.uniform1f(p.uniforms.dt, dt);
    gl.uniform1f(p.uniforms.fade, VELOCITY_FADE);
    this.blit(v.write);
    v.swap();

    p = this.use("advect", v.read);
    gl.uniform2f(p.uniforms.dyeTexelSize, 1 / this.dye.read.width, 1 / this.dye.read.height);
    this.tex(p, "uVelocity", 0, v.read);
    this.tex(p, "uSource", 1, this.dye.read);
    gl.uniform1f(p.uniforms.dt, dt);
    gl.uniform1f(p.uniforms.fade, INK_FADE);
    this.blit(this.dye.write);
    this.dye.swap();
  }

  render(): void {
    const p = this.use("display", this.dye.read);
    this.tex(p, "uTexture", 0, this.dye.read);
    this.blit(null);
  }
}

// ---- Driving the simulation from the music.

let sim: InkSim | null = null;
let simFailed = false;
let lastTime = -1;
let spin = 0; // where the steady ink streams leave the record (turns with it)
let burstAngle = Math.random() * Math.PI * 2;
let lastEpoch = -1;

function rgbOf(color: string): [number, number, number] {
  const m = color.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  return m ? [Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255] : [0.6, 0.5, 0.9];
}

function scaled(c: [number, number, number], k: number): [number, number, number] {
  return [c[0] * k, c[1] * k, c[2] * k];
}

function drawFallback(params: VisualizerParams): void {
  // Without WebGL: soft clouds of the album's colours circling the record.
  const { ctx, canvas, music, gradientColors } = params;
  const t = performance.now() / 1000;
  const cx = canvas.width / 2;
  const cy = canvas.height / 2;
  const r = discRadius(params);
  ctx.save();
  ctx.globalCompositeOperation = "screen";
  for (let i = 0; i < 3; i++) {
    const a = t * 0.12 + (i * Math.PI * 2) / 3;
    const d = r * (1.6 + 0.4 * Math.sin(t * 0.3 + i));
    const x = cx + Math.cos(a) * d;
    const y = cy + Math.sin(a) * d;
    const size = r * (1.6 + music.low * 0.6);
    const glow = ctx.createRadialGradient(x, y, 0, x, y, size);
    glow.addColorStop(0, colorWithAlpha(vividColor(gradientColors, i), 0.22 + music.breath * 0.12));
    glow.addColorStop(1, colorWithAlpha(vividColor(gradientColors, i), 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.restore();
}

export const inkVisualizer: Visualizer = {
  name: "Ink",
  description: "Coloured ink drifting in water, stirred by the record and the bass",
  draw: (params) => {
    const { ctx, canvas, music, gradientColors } = params;

    if (!sim && !simFailed) {
      sim = InkSim.create();
      if (!sim) simFailed = true;
    }
    if (sim && sim.lost) {
      sim = null;
      simFailed = false;
    }
    if (!sim) {
      drawFallback(params);
      drawAlbumDisc(params);
      return;
    }

    const now = performance.now();
    const gap = lastTime < 0 ? 16 : now - lastTime;
    lastTime = now;
    // After a pause (hidden window, another look) carry on gently, not in a lurch.
    const dt = gap > 250 ? 1 / 60 : Math.min(gap, 40) / 1000;

    const aspect = canvas.width / canvas.height;
    sim.resize(aspect);

    // Positions are in the simulation's terms: x across 0..1, y up 0..1,
    // distances in screen heights.
    const ring = discRadius(params) / canvas.height;
    const playing = !music.silent;
    const low = music.low;
    const colors = [0, 1, 2].map((i) => rgbOf(vividColor(gradientColors, i)));

    // A new song: let the old song's ink fade as usual, but start the bursts
    // somewhere new.
    if (music.songEpoch !== lastEpoch) {
      lastEpoch = music.songEpoch;
      burstAngle = Math.random() * Math.PI * 2;
    }

    // The record stirs the water: always a little, more with the bass. The
    // water settles at the speed asked for here (in grid cells per second).
    sim.stir(ring, (playing ? 8 + low * 14 : 3) * VELOCITY_FADE * dt);

    // Steady streams of ink leave the record's edge from three points that turn
    // with it, fuller when the bass is up. Quiet music leaves only a thread.
    if (playing) {
      spin -= dt * 0.35; // clockwise, with the record
      for (let i = 0; i < 3; i++) {
        const a = spin + (i * Math.PI * 2) / 3;
        const dirX = Math.cos(a);
        const dirY = Math.sin(a);
        const x = 0.5 + (dirX * ring * 1.08) / aspect;
        const y = 0.5 + dirY * ring * 1.08;
        const amount = (0.12 + low * 0.9) * dt;
        const speed = (10 + low * 40) * dt * 4;
        // Out from the record and along its spin (clockwise: y up).
        const vx = (dirX * 0.8 + dirY * 0.6) * speed;
        const vy = (dirY * 0.8 - dirX * 0.6) * speed;
        sim.splat(x, y, vx, vy, scaled(colors[i], amount), 0.028);
      }
    }

    // Each bass hit throws plumes out from the edge; the first beat of a bar
    // throws more, and further.
    if (playing && music.pulse.fired) {
      const level = music.pulse.level;
      const plumes = music.pulse.downbeat ? 3 : 2;
      burstAngle += 2.4 + Math.random() * 0.8;
      for (let i = 0; i < plumes; i++) {
        const a = burstAngle + (i * Math.PI * 2) / plumes + (Math.random() - 0.5) * 0.5;
        const dirX = Math.cos(a);
        const dirY = Math.sin(a);
        const x = 0.5 + (dirX * ring * 1.12) / aspect;
        const y = 0.5 + dirY * ring * 1.12;
        const speed = (150 + 250 * level) * (music.pulse.downbeat ? 1.25 : 1);
        const vx = (dirX * 0.9 + dirY * 0.35) * speed;
        const vy = (dirY * 0.9 - dirX * 0.35) * speed;
        const color = colors[(i + (music.pulse.count % 3)) % 3];
        sim.splat(x, y, vx, vy, scaled(color, 0.55 + 0.6 * level), 0.042);
      }
    }

    // More treble, finer curls.
    sim.step(dt, 12 + music.highs * 22);
    sim.render();

    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.globalAlpha = 0.92;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(sim.canvas, 0, 0, canvas.width, canvas.height);
    ctx.restore();

    drawAlbumDisc(params);
  },
};
