// Input, camera and the frame loop.
(function () {
  'use strict';

  const MAX_FISH = 100000;
  const OCEAN_AREA = 4096 * 2560;  // world units; shaped to match the window at load
  const MAX_ZOOM = 5;
  const POUR_PER_SECOND = 400;
  const SIM_BUDGET_MS = 9;         // steer fewer fish per step when a step costs more than this
  const MAX_GROUPS = 8;

  const $ = id => document.getElementById(id);
  const canvas = $('sea');
  const aspect = Math.min(3, Math.max(1 / 3, innerWidth / innerHeight || 1.6));
  const school = new School(Math.sqrt(OCEAN_AREA * aspect), Math.sqrt(OCEAN_AREA / aspect), MAX_FISH);
  const view = { x: school.width / 2, y: school.height / 2, zoom: 0, width: 1, height: 1 };

  const draw = createRenderer(canvas, MAX_FISH);
  if (!draw) {
    $('hint').innerHTML = '<strong>schoolr needs WebGL2</strong>Turn on hardware acceleration or try another browser.';
    $('bar').hidden = true;
    return;
  }

  // --- Camera -------------------------------------------------------------
  // Fully zoomed out, the ocean exactly covers the window.
  const minZoom = () => Math.max(view.width / school.width, view.height / school.height);
  function setZoom(z) { view.zoom = Math.min(MAX_ZOOM, Math.max(minZoom(), z)); }
  function resize() {
    const wasFit = !view.zoom || view.zoom <= minZoom() * 1.001;
    view.width = innerWidth || 1;
    view.height = innerHeight || 1;
    setZoom(wasFit ? 0 : view.zoom);
  }
  addEventListener('resize', resize);
  resize();

  const toWorldX = sx => view.x + (sx - view.width / 2) / view.zoom;
  const toWorldY = sy => view.y + (sy - view.height / 2) / view.zoom;

  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const wx = toWorldX(e.clientX), wy = toWorldY(e.clientY);
    const pixels = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    setZoom(view.zoom * Math.exp(-pixels * (e.ctrlKey ? 0.01 : 0.0015)));
    view.x += wx - toWorldX(e.clientX); // keep the point under the cursor still
    view.y += wy - toWorldY(e.clientY);
  }, { passive: false });

  // --- Adding fish and panning ---------------------------------------------
  let pour = null, pan = null;
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('pointerdown', e => {
    if (pour || pan) return;
    if (e.button === 0) {
      school.add(toWorldX(e.clientX), toWorldY(e.clientY));
      pour = { id: e.pointerId, x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY, held: 0, owed: 0 };
    } else {
      pan = { id: e.pointerId, x: e.clientX, y: e.clientY };
    }
    canvas.setPointerCapture(e.pointerId);
    showCount();
  });
  canvas.addEventListener('pointermove', e => {
    if (pour && pour.id === e.pointerId) {
      pour.x = e.clientX; pour.y = e.clientY;
      if (Math.hypot(pour.x - pour.startX, pour.y - pour.startY) > 6) pour.held = 1;
    }
    if (pan && pan.id === e.pointerId) {
      view.x -= (e.clientX - pan.x) / view.zoom;
      view.y -= (e.clientY - pan.y) / view.zoom;
      pan.x = e.clientX; pan.y = e.clientY;
    }
  });
  const release = e => {
    if (pour && pour.id === e.pointerId) pour = null;
    if (pan && pan.id === e.pointerId) pan = null;
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);

  function pourFish(dt) {
    pour.held += dt;
    if (pour.held < 0.3) return; // a plain click stays a single fish
    pour.owed += dt * POUR_PER_SECOND;
    for (; pour.owed >= 1; pour.owed--) {
      const r = 14 * Math.sqrt(Math.random()), a = Math.random() * Math.PI * 2;
      school.add(toWorldX(pour.x + Math.cos(a) * r), toWorldY(pour.y + Math.sin(a) * r));
    }
    showCount();
  }

  // --- Controls -------------------------------------------------------------
  let paused = false;
  const addButtons = [...document.querySelectorAll('[data-add]')];
  function showCount() {
    $('count').textContent = school.count.toLocaleString('en-US');
    $('hint').classList.toggle('gone', school.count > 0);
    for (const b of addButtons) b.disabled = school.count >= MAX_FISH;
  }
  for (const b of addButtons) b.addEventListener('click', () => {
    for (let i = +b.dataset.add; i > 0; i--) school.add(Math.random() * school.width, Math.random() * school.height);
    showCount();
  });
  $('clear').addEventListener('click', () => { school.clear(); showCount(); });
  $('pause').addEventListener('click', () => {
    paused = !paused;
    $('pause').textContent = paused ? 'Resume' : 'Pause';
  });

  // --- Frame loop -------------------------------------------------------------
  let last = performance.now(), cost = 0, sinceAdjust = 0, frames = 0, fpsFrom = last;
  function frame(now) {
    // Capped, so a slow frame slows the fish down instead of making them jump.
    const dt = Math.min(0.033, Math.max(0, (now - last) / 1000));
    last = now;
    if (pour) pourFish(dt);
    if (!paused) {
      const t = performance.now();
      school.step(dt);
      cost += (performance.now() - t - cost) * 0.1;
      if (++sinceAdjust > 30) {
        if (cost > SIM_BUDGET_MS && school.groups < MAX_GROUPS) { school.groups++; sinceAdjust = 0; }
        else if (cost < SIM_BUDGET_MS * 0.5 && school.groups > 1) { school.groups--; sinceAdjust = 0; }
      }
    }
    draw(school, view);
    frames++;
    if (now - fpsFrom > 500) {
      $('fps').textContent = Math.round(frames * 1000 / (now - fpsFrom)) + ' fps';
      frames = 0; fpsFrom = now;
    }
    requestAnimationFrame(frame);
  }
  showCount();
  requestAnimationFrame(frame);

  window.schoolr = { school, view, get stepMs() { return cost; } }; // for poking at in the console
})();
