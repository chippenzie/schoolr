// Draws every fish in a single WebGL2 instanced draw call, then the predators one by one.
(function (root) {
  'use strict';

  // One fish, nose at +x, 1 unit long: tapered body plus tail fin.
  const SHAPE = new Float32Array([
     0.50, 0.00,   0.12, 0.17,   0.12, -0.17,
     0.12, 0.17,  -0.34, 0.00,   0.12, -0.17,
    -0.26, 0.00,  -0.50, 0.15,  -0.50, -0.15,
  ]);
  const FIELDS = ['x', 'y', 'vx', 'vy', 'seed'];
  const TAU = Math.PI * 2;
  const FISH_LENGTH = 9;      // world units
  const MIN_LENGTH_PX = 3.6;  // never shrink below this on screen

  const VERTEX = `#version 300 es
    in vec2 shape;
    in float x, y, vx, vy, seed;
    uniform vec2 camera, world, viewport;
    uniform float zoom, len, time;
    out vec4 tint;
    void main() {
      vec2 dir = normalize(vec2(vx, vy) + 1e-6);
      vec2 p = shape * len * (0.85 + 0.3 * seed);
      p.y += sin(time * 14.0 + seed * 40.0 + shape.x * 4.0) * (0.5 - shape.x) * len
        * clamp(length(vec2(vx, vy)) / 85.0, 0.4, 2.0) * 0.11; // faster fish beat harder
      // Draw the copy of this fish nearest the camera, so the ocean has no visible edge.
      vec2 d = vec2(x, y) - camera;
      d -= world * round(d / world);
      vec2 px = d * zoom + mat2(dir, vec2(-dir.y, dir.x)) * p;
      gl_Position = vec4(px / viewport * vec2(2.0, -2.0), 0.0, 1.0);
      // Flanks catch the light depending on heading, so schools flash as they turn.
      float shine = pow(0.5 + 0.5 * dot(dir, vec2(0.5, -0.866)), 2.0);
      vec3 c = mix(vec3(0.42, 0.68, 0.72), vec3(1.0, 0.95, 0.82), shine);
      tint = vec4(c * (0.88 + 0.12 * seed), 1.0);
    }`;
  const FRAGMENT = `#version 300 es
    precision mediump float;
    in vec4 tint; out vec4 color;
    void main() { color = tint; }`;

  // Seen from above, nose at +x, 1 unit long. Each vertex is x, y, shade.
  // Shade blends from `dark` to `light`. `wag` is how much it swims by bending side to side;
  // whales beat up and down instead, which from above only shows as the tail shortening.
  const LOOKS = {
    hammerhead: { shape: hammerheadShape(), dark: [0.10, 0.17, 0.21], light: [0.64, 0.70, 0.70], wag: 1 },
    orca: { shape: orcaShape(), dark: [0.015, 0.03, 0.05], light: [0.93, 0.96, 0.96], wag: 0.15 },
  };
  const MIN_PREDATOR_PX = 34;
  const PREDATOR_VERTEX = `#version 300 es
    in vec3 shape;
    uniform vec2 at, dir, camera, world, viewport;
    uniform float zoom, len, swim, bend, wag;
    uniform vec3 dark, light;
    out vec4 tint;
    void main() {
      // A wave runs down the body, growing toward the tail.
      float back = 0.5 - shape.x;
      vec2 p = shape.xy;
      float beat = sin(swim + shape.x * 5.0) * back * back;
      p.y += wag * (beat * 0.085 + sin(swim + shape.x * 5.0) * 0.012);
      p.x += (1.0 - wag) * beat * 0.045;
      // In a turn the body curves along the path the head took.
      float behind = max(0.0, 0.42 - shape.x);
      p += vec2(bend * bend * behind / 6.0, bend / 2.0) * behind * behind;
      vec2 d = at - camera;
      d -= world * round(d / world);
      // Four copies, so one crossing the ocean's edge shows on both sides.
      vec2 other = vec2(gl_InstanceID & 1, gl_InstanceID >> 1);
      d -= other * world * mix(vec2(-1.0), vec2(1.0), step(0.0, d));
      vec2 px = d * zoom + mat2(dir, vec2(-dir.y, dir.x)) * p * len;
      gl_Position = vec4(px / viewport * vec2(2.0, -2.0), 0.0, 1.0);
      tint = vec4(mix(dark, light, shape.z), 1.0);
    }`;

  function hammerheadShape() {
    const out = [];
    const tri = (...points) => { for (const p of points) out.push(...p); };
    // Fins first, so the body covers where they join. Mirrored left and right.
    for (const m of [1, -1]) {
      tri([0.20, 0.05 * m, 0.55], [0.02, 0.25 * m, 0.3], [0.07, 0.05 * m, 0.5]);    // pectoral
      tri([-0.13, 0.03 * m, 0.5], [-0.22, 0.085 * m, 0.3], [-0.19, 0.02 * m, 0.45]); // pelvic
    }
    tri([-0.36, 0, 0.55], [-0.56, 0.115, 0.3], [-0.44, 0, 0.5]); // tail, longer upper lobe
    tri([-0.36, 0, 0.55], [-0.50, -0.07, 0.3], [-0.44, 0, 0.5]);
    // Body: pale along the spine, darker at the flanks. Pairs are x, half width.
    const body = [[0.44, 0.045], [0.36, 0.052], [0.25, 0.070], [0.12, 0.078], [0, 0.068], [-0.12, 0.05],
      [-0.24, 0.031], [-0.34, 0.017], [-0.44, 0.008]];
    for (let i = 1; i < body.length; i++) {
      const [xa, wa] = body[i - 1], [xb, wb] = body[i];
      for (const m of [1, -1]) {
        tri([xa, 0, 0.85], [xa, wa * m, 0.45], [xb, 0, 0.85]);
        tri([xb, 0, 0.85], [xa, wa * m, 0.45], [xb, wb * m, 0.45]);
      }
    }
    // Hammer: swept back toward the tips. Rows are y, front x, back x.
    const hammer = [[0, 0.500, 0.40], [0.05, 0.496, 0.405], [0.10, 0.484, 0.412], [0.145, 0.462, 0.408], [0.16, 0.445, 0.415]];
    for (let i = 1; i < hammer.length; i++) {
      const [ya, fa, ba] = hammer[i - 1], [yb, fb, bb] = hammer[i];
      for (const m of [1, -1]) {
        tri([fa, ya * m, 0.55], [ba, ya * m, 0.8], [fb, yb * m, 0.55]);
        tri([fb, yb * m, 0.55], [ba, ya * m, 0.8], [bb, yb * m, 0.7]);
      }
    }
    for (const m of [1, -1]) tri([0.462, 0.158 * m, 0], [0.438, 0.168 * m, 0], [0.432, 0.150 * m, 0]); // eyes
    tri([0.13, 0, 0.25], [-0.03, 0.012, 0.25], [-0.03, -0.012, 0.25]); // dorsal fin, edge on
    return new Float32Array(out);
  }

  function orcaShape() {
    const out = [];
    const tri = (...points) => { for (const p of points) out.push(...p); };
    const quad = (a, b, c, d) => { tri(a, b, c); tri(a, c, d); };
    for (const m of [1, -1]) {
      quad([0.24, 0.07 * m, 0.1], [0.14, 0.215 * m, 0.16], [0.07, 0.20 * m, 0.16], [0.12, 0.07 * m, 0.08]); // paddle
      tri([-0.40, 0, 0.12], [-0.50, 0.155 * m, 0.2], [-0.455, 0, 0.1]); // flukes lie flat, so they show from above
    }
    // Body: black back, with a lighter edge so it stands out from dark water.
    const body = [[0.50, 0.012], [0.47, 0.042], [0.41, 0.068], [0.32, 0.088], [0.2, 0.102], [0.06, 0.104], [-0.08, 0.09],
      [-0.2, 0.066], [-0.31, 0.037], [-0.4, 0.018], [-0.45, 0.014]];
    for (let i = 1; i < body.length; i++) {
      const [xa, wa] = body[i - 1], [xb, wb] = body[i];
      for (const m of [1, -1]) {
        quad([xa, 0, 0.13], [xa, wa * 0.75 * m, 0.04], [xb, wb * 0.75 * m, 0.04], [xb, 0, 0.13]);
        quad([xa, wa * 0.75 * m, 0.04], [xa, wa * m, 0.34], [xb, wb * m, 0.34], [xb, wb * 0.75 * m, 0.04]);
      }
    }
    for (const m of [1, -1]) {
      quad([0.385, 0.052 * m, 1], [0.35, 0.074 * m, 1], [0.275, 0.074 * m, 1], [0.31, 0.050 * m, 1]); // eye patch
      quad([-0.02, 0.012 * m, 0.5], [-0.06, 0.062 * m, 0.42], [-0.13, 0.05 * m, 0.38], [-0.10, 0.006 * m, 0.5]); // saddle
    }
    tri([0.11, 0, 0.3], [-0.05, 0.014, 0], [-0.05, -0.014, 0]); // dorsal fin, edge on
    return new Float32Array(out);
  }

  function createProgram(gl, vertex, uniforms) {
    const program = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    const uniform = {};
    for (const n of uniforms) uniform[n] = gl.getUniformLocation(program, n);
    return { program, uniform };
  }

  function createRenderer(canvas, capacity) {
    const gl = canvas.getContext('webgl2', { antialias: true });
    if (!gl) return null;
    const camera = ['camera', 'world', 'viewport', 'zoom', 'len'];
    const fish = createProgram(gl, VERTEX, [...camera, 'time']);
    const hunter = createProgram(gl, PREDATOR_VERTEX, [...camera, 'at', 'dir', 'swim', 'bend', 'wag', 'dark', 'light']);

    function attribute(program, name, size, data, usage, divisor) {
      const buffer = gl.createBuffer(), loc = gl.getAttribLocation(program, name);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, usage);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(loc, divisor);
      return buffer;
    }
    const fishArrays = gl.createVertexArray();
    gl.bindVertexArray(fishArrays);
    attribute(fish.program, 'shape', 2, SHAPE, gl.STATIC_DRAW, 0);
    const buffers = FIELDS.map(f => attribute(fish.program, f, 1, capacity * 4, gl.DYNAMIC_DRAW, 1));
    const hunterArrays = {};
    for (const species in LOOKS) {
      gl.bindVertexArray(hunterArrays[species] = gl.createVertexArray());
      attribute(hunter.program, 'shape', 3, LOOKS[species].shape, gl.STATIC_DRAW, 0);
    }

    function use({ program, uniform }, arrays, school, view) {
      gl.useProgram(program);
      gl.bindVertexArray(arrays);
      gl.uniform2f(uniform.camera, view.x, view.y);
      gl.uniform2f(uniform.world, school.width, school.height);
      gl.uniform2f(uniform.viewport, view.width, view.height);
      gl.uniform1f(uniform.zoom, view.zoom);
    }

    return function draw(school, view) {
      const dpr = Math.min(2, devicePixelRatio || 1);
      const w = Math.round(view.width * dpr), h = Math.round(view.height * dpr);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (school.count) drawFish(school, view);
      if (school.predators.length) drawPredators(school, view);
    };

    function drawFish(school, view) {
      use(fish, fishArrays, school, view);
      FIELDS.forEach((f, i) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, buffers[i]);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, school[f], 0, school.count);
      });
      gl.uniform1f(fish.uniform.len, Math.max(FISH_LENGTH * view.zoom, MIN_LENGTH_PX));
      gl.uniform1f(fish.uniform.time, school.time % 1000);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, SHAPE.length / 2, school.count);
    }

    function drawPredators(school, view) {
      use(hunter, null, school, view);
      for (const p of school.predators) {
        const look = LOOKS[p.species];
        gl.bindVertexArray(hunterArrays[p.species]);
        gl.uniform3fv(hunter.uniform.dark, look.dark);
        gl.uniform3fv(hunter.uniform.light, look.light);
        gl.uniform1f(hunter.uniform.wag, look.wag);
        gl.uniform2f(hunter.uniform.at, p.x, p.y);
        gl.uniform2f(hunter.uniform.dir, Math.cos(p.heading), Math.sin(p.heading));
        gl.uniform1f(hunter.uniform.len, predatorPixels(p, view));
        gl.uniform1f(hunter.uniform.swim, p.swim % TAU);
        gl.uniform1f(hunter.uniform.bend, p.bend);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, look.shape.length / 3, 4);
      }
    }
  }

  // Length on screen.
  function predatorPixels(p, view) { return Math.max(p.kind.length * view.zoom, MIN_PREDATOR_PX); }

  root.createRenderer = createRenderer;
  root.predatorPixels = predatorPixels;
})(globalThis);
