// Input, camera and the frame loop.
(function () {
  'use strict';

  const MAX_FISH = 100000;
  const MAX_PREDATORS = 50;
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

  for (const el of [canvas, $('card')]) el.addEventListener('wheel', e => {
    e.preventDefault();
    const wx = toWorldX(e.clientX), wy = toWorldY(e.clientY);
    const pixels = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    setZoom(view.zoom * Math.exp(-pixels * (e.ctrlKey ? 0.01 : 0.0015)));
    view.x += wx - toWorldX(e.clientX); // keep the point under the cursor still
    view.y += wy - toWorldY(e.clientY);
  }, { passive: false });

  // --- Clicking: add fish, add predators, or inspect one -------------------
  let pour = null, pan = null, selected = null;
  const adding = () => document.querySelector('[name=adds]:checked').value;

  // Where a predator is on screen, for the copy nearest the camera.
  function onScreen(p) {
    return {
      x: view.width / 2 + school.across(p.x - view.x) * view.zoom,
      y: view.height / 2 + school.down(p.y - view.y) * view.zoom,
    };
  }
  function predatorAt(sx, sy, slack = 8) {
    let best = 1, found = null;
    for (const p of school.predators) {
      const dx = school.across(toWorldX(sx) - p.x) * view.zoom, dy = school.down(toWorldY(sy) - p.y) * view.zoom;
      const hx = Math.cos(p.heading), hy = Math.sin(p.heading), size = predatorPixels(p, view);
      // An oval around the body, a little generous because they move.
      const off = Math.hypot((dx * hx + dy * hy) / (size / 2 + slack), (dx * hy - dy * hx) / (size * 0.2 + slack));
      if (off < best) { best = off; found = p; }
    }
    return found;
  }
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  function press(x, y, id, hit) {
    if (hit) {
      selected = hit === selected ? null : hit;
    } else if (selected) {
      selected = null; // this click only closes the card
    } else if (adding() !== 'fish') {
      if (school.predators.length < MAX_PREDATORS) school.addPredator(adding(), toWorldX(x), toWorldY(y));
    } else {
      school.add(toWorldX(x), toWorldY(y));
      pour = { id, x, y, startX: x, startY: y, held: 0, owed: 0 };
    }
    showCount();
  }
  canvas.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch') return touchDown(e);
    if (pour || pan) return;
    if (e.button === 0) press(e.clientX, e.clientY, e.pointerId, predatorAt(e.clientX, e.clientY));
    else pan = { id: e.pointerId, x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', e => {
    if (e.pointerType === 'touch') touchMove(e);
    else if (!pour && !pan) canvas.style.cursor = predatorAt(e.clientX, e.clientY) ? 'pointer' : '';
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
    if (e.pointerType === 'touch') touchUp(e);
    if (pour && pour.id === e.pointerId) pour = null;
    if (pan && pan.id === e.pointerId) pan = null;
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);

  // --- Touch: one finger adds, two fingers zoom and pan ----------------------
  // A first finger waits a moment before it adds anything, as it may be half of a pinch.
  const fingers = new Map();
  let finger = null, pinch = null;
  function measurePinch() {
    const [a, b] = fingers.values();
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, spread: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)) };
  }
  function touchDown(e) {
    const x = e.clientX, y = e.clientY;
    fingers.set(e.pointerId, { x, y });
    canvas.setPointerCapture(e.pointerId);
    if (fingers.size === 1) {
      finger = { id: e.pointerId, x, y, held: 0, moved: false, hit: predatorAt(x, y, 18) };
    } else {
      finger = pour = null;
      pinch = measurePinch();
    }
  }
  function touchMove(e) {
    const f = fingers.get(e.pointerId);
    if (!f) return;
    f.x = e.clientX; f.y = e.clientY;
    if (finger && Math.hypot(f.x - finger.x, f.y - finger.y) > 10) finger.moved = true;
    if (!pinch) return;
    const wx = toWorldX(pinch.x), wy = toWorldY(pinch.y), now = measurePinch();
    setZoom(view.zoom * now.spread / pinch.spread);
    view.x += wx - toWorldX(now.x); // the water under the fingers moves with them
    view.y += wy - toWorldY(now.y);
    pinch = now;
  }
  function touchUp(e) {
    fingers.delete(e.pointerId);
    pinch = fingers.size > 1 ? measurePinch() : null;
    if (finger && finger.id === e.pointerId) {
      if (e.type === 'pointerup' && !finger.moved) press(finger.x, finger.y, finger.id, finger.hit); // a tap
      finger = null;
    }
  }
  // Holding or dragging one finger pours fish.
  function holdFinger(dt) {
    finger.held += dt;
    if (finger.hit || adding() !== 'fish' || finger.held < (finger.moved ? 0.08 : 0.3)) return;
    const at = fingers.get(finger.id);
    press(at.x, at.y, finger.id, null);
    if (pour) pour.held = 1;
    finger = null;
  }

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

  addEventListener('keydown', e => { if (e.key === 'Escape') selected = null; });

  // --- Predator card: floats beside the selected one -------------------------
  const card = $('card');
  // On press, not click: the card moves with the shark and could slip out from under the cursor.
  for (const el of [card, $('bar')]) el.addEventListener('pointerdown', () => { selected = null; });
  function showCard() {
    card.hidden = !selected;
    if (!selected) return;
    const p = selected, at = onScreen(p), gap = predatorPixels(p, view) / 2 + 14;
    $('kind').textContent = p.kind.name;
    $('doing').textContent = p.doing;
    for (const level of ['energy', 'hunger']) {
      const percent = Math.round(p[level] * 100);
      $(level).value = percent;
      $(level + 'Text').textContent = percent + '%';
    }
    $('eaten').textContent = p.eaten.toLocaleString('en-US');
    $('sharksRow').hidden = !p.kind.eats.length;
    $('sharksEaten').textContent = p.predatorsEaten;
    const w = card.offsetWidth, h = card.offsetHeight, floor = $('bar').offsetTop;
    let x = at.x + gap, y = at.y - h / 2; // right of it, else left, else below, else above
    if (x + w > view.width - 8) x = at.x - gap - w;
    if (x < 8) {
      x = at.x - w / 2;
      y = at.y + gap + h < floor - 8 ? at.y + gap : at.y - gap - h;
    }
    const clamp = (v, max) => Math.max(8, Math.min(max - 8, v));
    card.style.transform = `translate(${clamp(x, view.width - w)}px, ${clamp(y, floor - h)}px)`;
  }

  // --- Controls -------------------------------------------------------------
  let paused = false;
  const addButtons = [...document.querySelectorAll('[data-add]')];
  let shownFish = -1, shownPredators = -1;
  function showCount() {
    shownFish = school.count;
    shownPredators = school.predators.length;
    const orcas = school.predators.filter(p => p.species === 'orca').length, sharks = shownPredators - orcas;
    $('predators').textContent = `${sharks} ${sharks === 1 ? 'shark' : 'sharks'}, ${orcas} ${orcas === 1 ? 'orca' : 'orcas'}`;
    $('count').textContent = school.count.toLocaleString('en-US');
    $('hint').classList.toggle('gone', school.count + school.predators.length > 0);
    for (const b of addButtons) b.disabled = school.count >= MAX_FISH;
  }
  for (const b of addButtons) b.addEventListener('click', () => {
    const n = +b.dataset.add;
    if (document.querySelector('[name=place]:checked').value === 'grouped') {
      // Somewhere in view, but not right at the edge.
      const spot = size => size * (0.2 + 0.6 * Math.random());
      school.addBlob(n, toWorldX(spot(view.width)), toWorldY(spot(view.height)));
    } else {
      for (let i = 0; i < n; i++) school.add(Math.random() * school.width, Math.random() * school.height);
    }
    showCount();
  });
  $('clear').addEventListener('click', () => { school.clear(); selected = null; showCount(); });
  $('pause').addEventListener('click', () => {
    paused = !paused;
    $('pause').textContent = paused ? 'Resume' : 'Pause';
  });

  // --- Frame loop -------------------------------------------------------------
  let last = performance.now(), cost = 0, sinceAdjust = 0;
  function frame(now) {
    // Capped, so a slow frame slows the fish down instead of making them jump.
    const dt = Math.min(0.033, Math.max(0, (now - last) / 1000));
    last = now;
    if (finger) holdFinger(dt);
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
    if (school.count !== shownFish || school.predators.length !== shownPredators) showCount(); // some were eaten
    if (selected && selected.dead) selected = null;
    draw(school, view);
    showCard();
    requestAnimationFrame(frame);
  }
  showCount();
  requestAnimationFrame(frame);

  window.schoolr = { school, view, get stepMs() { return cost; } }; // for poking at in the console
})();
