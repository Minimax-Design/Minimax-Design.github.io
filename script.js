const flowPanel = document.getElementById('flowPanel');
let gl;
let shaderProgram;
let buffer;
let uTime;
let uRes;
let uField;
let uFieldSize;
let uMagMax;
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

// Fragment shader: visualizes steady potential flow around an airfoil-like body
const fragmentSrc = `
precision highp float;

uniform vec2 u_res;
uniform float u_time;
uniform sampler2D u_field;
uniform vec2 u_domainMin;
uniform vec2 u_domainMax;
uniform float u_magMax;

// Map screen pixel -> world coordinates (simulation domain)
vec2 screenToWorld(vec2 frag) {
  vec2 uv = frag / u_res;             // [0,1]x[0,1]
  return mix(u_domainMin, u_domainMax, uv);
}

// Simple “airfoil” SDF: stretched circle with sharp trailing edge
float airfoilSDF(vec2 p) {
  // Must match the geometry used in JS simulateField()
  vec2 c = vec2(0.0, 0.0);
  float chord    = 1.2;   // length in x
  float thickness = 0.25; // max thickness in y

  vec2 d = (p - c) / vec2(chord * 0.5, thickness * 0.5);
  float body = length(d) - 1.0;

  // Sharpen trailing edge
  float sharp = (p.x - c.x) - chord * 0.5;
  return max(body, sharp);
}

// CFD-ish color ramp (blue -> cyan -> green -> yellow -> red)
vec3 jet(float t) {
  t = clamp(t, 0.0, 1.0);
  return vec3(
    smoothstep(0.35, 0.8, t),
    smoothstep(0.0, 0.55, t) * (1.0 - smoothstep(0.75, 1.0, t)) + smoothstep(0.45, 0.9, t),
    1.0 - smoothstep(0.2, 0.7, t)
  );
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 p    = screenToWorld(frag);

  // Sample precomputed field: (vx, vy, |v|, phi)
  vec2 uvField = (p - u_domainMin) / (u_domainMax - u_domainMin);
  uvField = clamp(uvField, vec2(0.0), vec2(1.0));
  vec4 field = texture2D(u_field, uvField);

  vec2 v   = field.xy;
  float mag = field.z;
  float phi = field.w;

  // Base color from speed
  float n = clamp(mag / u_magMax, 0.0, 1.0);
  vec3 col = jet(n);

  // Draw potential-flow streamlines (iso-contours of phi)
  // Small time scroll to make them drift to the right
  float t = u_time * 0.0004;
  float iso = abs(fract((phi - t) * 10.0) - 0.5);
  float lines = smoothstep(0.45, 0.5, 0.5 - iso);  // thin white-ish lines
  col = mix(col, vec3(1.0), lines * 0.5);

  // Airfoil occlusion and slight glow
  float dAir = airfoilSDF(p);
  float bodyMask = smoothstep(-0.002, 0.002, -dAir);
  float glow = exp(-abs(dAir) * 40.0);

  col = mix(col, vec3(0.02, 0.02, 0.02), bodyMask);
  col += vec3(0.6, 0.8, 1.0) * glow * 0.2;

  // Subtle grain so it doesn’t look too flat
  vec2 ncoord = frag / u_res * 256.0;
  float noise = fract(sin(dot(ncoord, vec2(12.9898,78.233))) * 43758.5453);
  col += (noise - 0.5) * 0.02;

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
  gl.uniform1f(uTime, now);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, fieldTexture);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  requestAnimationFrame(renderFrame);
}

function setupFieldTexture() {
  const sim = simulateField();
  const { width, height, data, magMax, domainMin, domainMax } = sim;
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
  gl.uniform2f(uDomainMin, domainMin[0], domainMin[1]);
  gl.uniform2f(uDomainMax, domainMax[0], domainMax[1]);
}

// Analytic potential flow field: uniform left->right flow around a stretched cylinder (airfoil-like)
function simulateField() {
  const W = 260;
  const H = 130;

  // World domain (in meters-ish units)
  const domainMin = [-2.5, -1.0];
  const domainMax = [ 2.5,  1.0];

  const dx = (domainMax[0] - domainMin[0]) / (W - 1);
  const dy = (domainMax[1] - domainMin[1]) / (H - 1);

  // Airfoil geometry (must match shader SDF)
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

  function worldCoord(x, y) {
    return [
      domainMin[0] + x * dx,
      domainMin[1] + y * dy
    ];
  }

  // Same SDF as shader, in JS
  function airfoilSDFGrid(px, py) {
    const dX = (px - foilCx) / a;
    const dY = (py - foilCy) / b;
    const body = Math.hypot(dX, dY) - 1.0;
    const sharp = (px - foilCx) - chord * 0.5;
    return Math.max(body, sharp);
  }

  // Analytic potential flow: uniform flow + doublet (cylinder), in stretched coords
  function sampleFlow(px, py) {
    // Stretch to make an ellipse: map world -> cylinder plane
    const xs = (px - foilCx) / a;
    const ys = (py - foilCy) / b;

    const r = Math.hypot(xs, ys);
    const R = 1.0; // radius of the "cylinder" in stretched space

    if (r <= R) {
      // Inside the body -> solid region
      return { inside: true, vx: 0.0, vy: 0.0, phi: 0.0 };
    }

    const theta = Math.atan2(ys, xs);

    // Classic potential flow around a cylinder
    // v_r and v_theta in the cylinder frame
    const v_r = U * (1.0 - (R * R) / (r * r)) * Math.cos(theta);
    const v_t = -U * (1.0 + (R * R) / (r * r)) * Math.sin(theta);

    // Convert to Cartesian in stretched space
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    const vx_s = v_r * cosT - v_t * sinT;
    const vy_s = v_r * sinT + v_t * cosT;

    // Roughly map velocities back to world: X is unchanged, Y re-scaled
    const vx = vx_s;
    const vy = vy_s * (b / a);

    // Potential (up to a constant) – useful for iso-contour spacing
    const phi = U * (r + (R * R) / r) * Math.cos(theta);

    return { inside: false, vx, vy, phi };
  }

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const id = y * W + x;
      const id4 = id * 4;

      const [wx, wy] = worldCoord(x, y);

      const sdf = airfoilSDFGrid(wx, wy);
      if (sdf < 0.0) {
        // Inside the foil: zero velocity, just mark as solid
        data[id4 + 0] = 0.0;
        data[id4 + 1] = 0.0;
        data[id4 + 2] = 0.0;
        data[id4 + 3] = 0.0;
        continue;
      }

      const { inside, vx, vy, phi } = sampleFlow(wx, wy);

      const mag = Math.hypot(vx, vy);
      magMax = Math.max(magMax, mag);

      data[id4 + 0] = vx;
      data[id4 + 1] = vy;
      data[id4 + 2] = mag;
      data[id4 + 3] = phi;
    }
  }

  return { width: W, height: H, data, magMax, domainMin, domainMax };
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
