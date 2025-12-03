const flowPanel = document.getElementById('flowPanel');
let gl;
let shaderProgram;
let buffer;
let uTime;
let uRes;
let uField;
let uFieldSize;
let uMagMax;
let uMagMin;
let uDomainMin;
let uDomainMax;
let fieldTexture;
let lastFrame = 0;

const vertexSrc = `
attribute vec2 position;
void main() {
  gl_Position = vec4(position, 0.0, 1.0);
}
`;

// Fragment shader: potential flow, NACA-like airfoil, zoomed-in & new colors
const fragmentSrc = `
precision highp float;

uniform vec2 u_res;
uniform float u_time;
uniform sampler2D u_field;
uniform vec2 u_domainMin;
uniform vec2 u_domainMax;
uniform float u_magMax;
uniform float u_magMin;

// Map screen pixel -> world coordinates (simulation domain)
vec2 screenToWorld(vec2 frag) {
  vec2 uv = frag / u_res;             // [0,1]x[0,1]
  return mix(u_domainMin, u_domainMax, uv);
}

// Approximate NACA-like airfoil SDF (visual only)
// chord ~ 1.2, centered at (0,0), x in [-0.6, 0.6]
float airfoilSDF(vec2 p) {
  vec2 c = vec2(0.0, 0.0);
  float chord    = 1.2;
  p -= c;

  float x = p.x / chord + 0.5; // 0..1 along chord
  x = clamp(x, 0.0, 1.0);

  // NACA 4-digit-ish thickness distribution (t ~ 0.12)
  float t = 0.12;
  float yt = 5.0 * t * (0.2969*sqrt(x) - 0.1260*x - 0.3516*x*x
                        + 0.2843*x*x*x - 0.1015*x*x*x*x);

  // Simple camber line (m, pCam)
  float m = 0.02;
  float pCam = 0.4;
  float camber;
  if (x < pCam)
    camber = m/(pCam*pCam) * (2.0*pCam*x - x*x);
  else
    camber = m/((1.0-pCam)*(1.0-pCam)) * ((1.0-2.0*pCam) + 2.0*pCam*x - x*x);

  float upper = camber + yt;
  float lower = camber - yt;

  float y = p.y;

  float distUpper = y - upper;
  float distLower = lower - y;
  float distStrip = max(distUpper, distLower);

  // small round caps at leading/trailing edge
  float leading  = length(p - vec2(-0.5*chord, 0.0)) - 0.02;
  float trailing = length(p - vec2( 0.5*chord, 0.0)) - 0.02;

  float distCaps = min(leading, trailing);
  return min(distStrip, distCaps);
}

// Smooth, cool color map: navy -> teal -> light grey
vec3 flowColormap(float t) {
  t = clamp(t, 0.0, 1.0);
  vec3 c1 = vec3(0.03, 0.06, 0.15);  // low speed: dark navy
  vec3 c2 = vec3(0.0, 0.60, 0.78);   // mid speed: teal
  vec3 c3 = vec3(0.94, 0.96, 0.95);  // high speed: light neutral
  if (t < 0.5) {
    return mix(c1, c2, t * 2.0);
  } else {
    return mix(c2, c3, (t - 0.5) * 2.0);
  }
}

// Simple hash-noise
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 p    = screenToWorld(frag);

  // Sample precomputed field: (vx, vy, |v|, phi)
  vec2 uvField = (p - u_domainMin) / (u_domainMax - u_domainMin);
  uvField = clamp(uvField, vec2(0.0), vec2(1.0));
  vec4 field = texture2D(u_field, uvField);

  vec2 v    = field.xy;
  float mag = field.z;
  float phi = field.w;

  // Time in seconds
  float tSec = u_time * 0.001;

  // Flow factor: 0 until 1s, ramps to 1 by 2s
  float flowFactor = smoothstep(1.0, 2.0, tSec);

  // Color from velocity magnitude (auto-contrast using min/max)
  float denom = max(u_magMax - u_magMin, 1e-5);
  float n = clamp((mag - u_magMin) / denom, 0.0, 1.0);
  n = pow(n, 0.6); // a bit of gamma to emphasize variations
  vec3 col = flowColormap(n);

  // Moving streamlines: iso-contours of phi
  float scroll = max(0.0, tSec - 1.0) * flowFactor;
  float iso = abs(fract((phi - scroll * 0.8) * 10.0) - 0.5);
  float lines = smoothstep(0.48, 0.5, 0.5 - iso);
  col = mix(col, vec3(1.0), lines * 0.35 * flowFactor);

  // Advection-like noise streaks that move with v
  vec2 advCoord = p - v * 0.35 * max(0.0, tSec - 1.0);
  float noise1 = hash(advCoord * 40.0);
  float noise2 = hash(advCoord * 80.0 + 13.7);
  float streak = smoothstep(0.75, 1.0, noise1 * 0.6 + noise2 * 0.4);
  col += vec3(0.25, 0.4, 0.5) * streak * 0.25 * flowFactor;

  // Airfoil occlusion & glow
  float dAir = airfoilSDF(p);
  float bodyMask = smoothstep(-0.003, 0.003, -dAir);
  float inner = clamp(-dAir / 0.03, 0.0, 1.0);  // lighter towards center
  vec3 bodyCol = mix(vec3(0.03, 0.03, 0.03), vec3(0.18, 0.18, 0.20), inner);
  float glow = exp(-abs(dAir) * 40.0);

  col = mix(col, bodyCol, bodyMask);
  col += vec3(0.55, 0.85, 1.0) * glow * 0.22;

  // Subtle static grain
  vec2 gcoord = frag / u_res * 256.0;
  float g = hash(gcoord);
  col += (g - 0.5) * 0.02;

  gl_FragColor = vec4(col, 1.0);
}
`;

function createShader(glCtx, source, type) {
  const shader = glCtx.createShader(type);
  glCtx.shaderSource(shader, source);
  glCtx.compileShader(shader);
  if (!glCtx.getShaderParameter(shader, glCtx.COMPILE_STATUS)) {
    console.error(glCtx.getShaderInfoLog(shader));
    glCtx.deleteShader(shader);
    return null;
  }
  return shader;
}

function initFlowScene() {
  if (!flowPanel) return;
  const canvas = document.createElement('canvas');
  canvas.className = 'flow-canvas';
  flowPanel.appendChild(canvas);
  gl = canvas.getContext('webgl');
  if (!gl) return;

  const floatExt = gl.getExtension('OES_texture_float');
  if (!floatExt) {
    console.warn('No float textures; fallback look may differ.');
  }

  const vs = createShader(gl, vertexSrc, gl.VERTEX_SHADER);
  const fs = createShader(gl, fragmentSrc, gl.FRAGMENT_SHADER);
  shaderProgram = gl.createProgram();
  gl.attachShader(shaderProgram, vs);
  gl.attachShader(shaderProgram, fs);
  gl.linkProgram(shaderProgram);
  if (!gl.getProgramParameter(shaderProgram, gl.LINK_STATUS)) {
    console.error('Shader link failed:', gl.getProgramInfoLog(shaderProgram));
    return;
  }
  gl.useProgram(shaderProgram);

  buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  const vertices = new Float32Array([
    -1, -1,
    3, -1,
    -1, 3
  ]);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);

  const positionLocation = gl.getAttribLocation(shaderProgram, 'position');
  gl.enableVertexAttribArray(positionLocation);
  gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);

  uTime = gl.getUniformLocation(shaderProgram, 'u_time');
  uRes = gl.getUniformLocation(shaderProgram, 'u_res');
  uField = gl.getUniformLocation(shaderProgram, 'u_field');
  uFieldSize = gl.getUniformLocation(shaderProgram, 'u_fieldSize');
  uMagMax = gl.getUniformLocation(shaderProgram, 'u_magMax');
  uMagMin = gl.getUniformLocation(shaderProgram, 'u_magMin');
  uDomainMin = gl.getUniformLocation(shaderProgram, 'u_domainMin');
  uDomainMax = gl.getUniformLocation(shaderProgram, 'u_domainMax');

  setupFieldTexture();
  gl.uniform1i(uField, 0);

  resizeFlow();
  lastFrame = performance.now();
  requestAnimationFrame(renderFrame);
  window.addEventListener('resize', resizeFlow);
}

function resizeFlow() {
  if (!gl || !flowPanel) return;
  const { clientWidth, clientHeight } = flowPanel;
  const canvas = gl.canvas;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = clientWidth * dpr;
  canvas.height = clientHeight * dpr;
  canvas.style.width = `${clientWidth}px`;
  canvas.style.height = `${clientHeight}px`;
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.uniform2f(uRes, canvas.width, canvas.height);
}

function renderFrame(now) {
  const dt = Math.min(60, now - lastFrame) || 16;
  lastFrame = now;
  gl.uniform1f(uTime, now);          // ms
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, fieldTexture);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  requestAnimationFrame(renderFrame);
}

function setupFieldTexture() {
  const sim = simulateField();
  const { width, height, data, magMax, magMin, domainMin, domainMax } = sim;
  fieldTexture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, fieldTexture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.FLOAT, data);

  gl.uniform2f(uFieldSize, width, height);
  gl.uniform1f(uMagMax, magMax);
  gl.uniform1f(uMagMin, magMin);
  gl.uniform2f(uDomainMin, domainMin[0], domainMin[1]);
  gl.uniform2f(uDomainMax, domainMax[0], domainMax[1]);
}

// Analytic potential flow: uniform left->right flow around a stretched cylinder.
// Domain is chosen so the airfoil takes ~50% of the window width.
function simulateField() {
  const W = 260;
  const H = 130;

  // Smaller world domain -> zoomed view
  const domainMin = [-1.2, -0.6];
  const domainMax = [ 1.2,  0.6];

  const dx = (domainMax[0] - domainMin[0]) / (W - 1);
  const dy = (domainMax[1] - domainMin[1]) / (H - 1);

  // Elliptic "cylinder" geometry (centered at origin)
  const foilCx = 0.0;
  const foilCy = 0.0;
  const chord = 1.2;
  const thickness = 0.25;

  const a = chord * 0.5;     // semi-chord
  const b = thickness * 0.5; // semi-thickness

  // Uniform free-stream speed (left -> right)
  const U = 1.0;

  const data = new Float32Array(W * H * 4);
  let magMax = 1e-4;
  let magMin = 1e9;

  function worldCoord(x, y) {
    return [
      domainMin[0] + x * dx,
      domainMin[1] + y * dy
    ];
  }

  function ellipseSDF(px, py) {
    const dx = (px - foilCx) / a;
    const dy = (py - foilCy) / b;
    return Math.hypot(dx, dy) - 1.0;
  }

  function sampleFlow(px, py) {
    const xs = (px - foilCx) / a;
    const ys = (py - foilCy) / b;

    const r = Math.hypot(xs, ys);
    const R = 1.0; // cylinder radius in stretched space

    if (r <= R) {
      return { vx: 0.0, vy: 0.0, phi: 0.0 };
    }

    const theta = Math.atan2(ys, xs);

    const v_r = U * (1.0 - (R * R) / (r * r)) * Math.cos(theta);
    const v_t = -U * (1.0 + (R * R) / (r * r)) * Math.sin(theta);

    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    const vx_s = v_r * cosT - v_t * sinT;
    const vy_s = v_r * sinT + v_t * cosT;

    const vx = vx_s;
    const vy = vy_s * (b / a);

    const phi = U * (r + (R * R) / r) * Math.cos(theta);

    return { vx, vy, phi };
  }

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const id = y * W + x;
      const id4 = id * 4;

      const [wx, wy] = worldCoord(x, y);

      const sdf = ellipseSDF(wx, wy);
      if (sdf < 0.0) {
        data[id4 + 0] = 0.0;
        data[id4 + 1] = 0.0;
        data[id4 + 2] = 0.0;
        data[id4 + 3] = 0.0;
        continue;
      }

      const { vx, vy, phi } = sampleFlow(wx, wy);

      const mag = Math.hypot(vx, vy);
      magMax = Math.max(magMax, mag);
      magMin = Math.min(magMin, mag);

      data[id4 + 0] = vx;
      data[id4 + 1] = vy;
      data[id4 + 2] = mag;
      data[id4 + 3] = phi;
    }
  }

  if (!isFinite(magMin)) magMin = 0.0;

  return { width: W, height: H, data, magMax, magMin, domainMin, domainMax };
}

function initScrollEffects() {
  const overlay = document.querySelector('.hero-overlay');
  if (!overlay) return;

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('visible');
        }
      });
    },
    { threshold: 0.25 }
  );

  document.querySelectorAll('.reveal').forEach((el) => observer.observe(el));

  const update = () => {
    const parallax = window.scrollY * 0.08;
    overlay.style.transform = `translateY(${parallax}px)`;
  };

  update();
  window.addEventListener('scroll', update);
}

initFlowScene();
initScrollEffects();
resizeFlow();
