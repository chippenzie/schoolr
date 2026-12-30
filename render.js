// Draws every fish in a single WebGL2 instanced draw call.
(function (root) {
  'use strict';

  // One fish, nose at +x, 1 unit long: tapered body plus tail fin.
  const SHAPE = new Float32Array([
     0.50, 0.00,   0.12, 0.17,   0.12, -0.17,
     0.12, 0.17,  -0.34, 0.00,   0.12, -0.17,
    -0.26, 0.00,  -0.50, 0.15,  -0.50, -0.15,
  ]);
  const FIELDS = ['x', 'y', 'vx', 'vy', 'seed'];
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

  function createRenderer(canvas, capacity) {
    const gl = canvas.getContext('webgl2', { antialias: true });
    if (!gl) return null;

    const program = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);

    const uniform = {};
    for (const n of ['camera', 'world', 'viewport', 'zoom', 'len', 'time']) uniform[n] = gl.getUniformLocation(program, n);

    function attribute(name, size, data, usage, divisor) {
      const buffer = gl.createBuffer(), loc = gl.getAttribLocation(program, name);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, usage);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(loc, divisor);
      return buffer;
    }
    attribute('shape', 2, SHAPE, gl.STATIC_DRAW, 0);
    const buffers = FIELDS.map(f => attribute(f, 1, capacity * 4, gl.DYNAMIC_DRAW, 1));

    return function draw(school, view) {
      const dpr = Math.min(2, devicePixelRatio || 1);
      const w = Math.round(view.width * dpr), h = Math.round(view.height * dpr);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (!school.count) return;
      FIELDS.forEach((f, i) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, buffers[i]);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, school[f], 0, school.count);
      });
      gl.uniform2f(uniform.camera, view.x, view.y);
      gl.uniform2f(uniform.world, school.width, school.height);
      gl.uniform2f(uniform.viewport, view.width, view.height);
      gl.uniform1f(uniform.zoom, view.zoom);
      gl.uniform1f(uniform.len, Math.max(FISH_LENGTH * view.zoom, MIN_LENGTH_PX));
      gl.uniform1f(uniform.time, school.time % 1000);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, SHAPE.length / 2, school.count);
    };
  }

  root.createRenderer = createRenderer;
})(globalThis);
