// Run with: node --test
const { test } = require('node:test');
const assert = require('node:assert');
const { School, SIGHT } = require('../sim.js');

// Average agreement in heading between each fish and its neighbours: 0 random, 1 identical.
function localOrder(s) {
  let total = 0, n = 0;
  for (let i = 0; i < s.count; i += 5) {
    let hx = 0, hy = 0, k = 0;
    for (let j = 0; j < s.count; j++) {
      let dx = Math.abs(s.x[j] - s.x[i]), dy = Math.abs(s.y[j] - s.y[i]);
      dx = Math.min(dx, s.width - dx); dy = Math.min(dy, s.height - dy);
      if (dx * dx + dy * dy > SIGHT * SIGHT) continue;
      const v = Math.hypot(s.vx[j], s.vy[j]);
      hx += s.vx[j] / v; hy += s.vy[j] / v; k++;
    }
    if (k > 3) { total += Math.hypot(hx, hy) / k; n++; }
  }
  return { order: total / n, inSchool: n / Math.ceil(s.count / 5) };
}
function fill(s, n) { for (let i = 0; i < n; i++) s.add(Math.random() * s.width, Math.random() * s.height); }

for (const groups of [1, 4]) test(`scattered fish form aligned schools (groups=${groups})`, () => {
  // Averaged, because a single run can end while two schools are merging.
  const runs = 4;
  let before = 0, order = 0, inSchool = 0;
  for (let r = 0; r < runs; r++) {
    const s = new School(2000, 1200, 1500);
    s.groups = groups;
    fill(s, 1500);
    before += localOrder(s).order / runs;
    for (let i = 0; i < 60 * 20; i++) s.step(1 / 60);
    const after = localOrder(s);
    order += after.order / runs; inSchool += after.inSchool / runs;
  }
  console.log('alignment before', before.toFixed(2), 'after', order.toFixed(2));
  assert.ok(before < 0.6);
  assert.ok(order > 0.88);
  assert.ok(inSchool > 0.85);
});

test('fish stay finite, in bounds, and are never lost', () => {
  const s = new School(1000, 700, 5000);
  for (let i = 0; i < 5000; i++) s.add(500, 350); // worst case: all in one spot
  const seeds = Float32Array.from(s.seed).sort();
  for (let i = 0; i < 600; i++) s.step(1 / 30);
  assert.deepStrictEqual(Float32Array.from(s.seed).sort(), seeds);
  for (let i = 0; i < s.count; i++) {
    assert.ok(s.x[i] >= 0 && s.x[i] <= s.width && s.y[i] >= 0 && s.y[i] <= s.height);
  }
});

test('a lone fish swims, and capacity is respected', () => {
  const s = new School(1000, 700, 1);
  assert.ok(s.add(-5, 710));
  assert.ok(!s.add(1, 1));
  const x = s.x[0], y = s.y[0];
  for (let i = 0; i < 60; i++) s.step(1 / 60);
  assert.ok(Math.hypot(s.x[0] - x, s.y[0] - y) > 20);
});

function speeds(s) {
  return Array.from({ length: s.count }, (_, i) => Math.hypot(s.vx[i], s.vy[i]) / s.tuning.cruise).sort((a, b) => a - b);
}

test('stragglers burst to catch a bigger school, then settle to a slower pace', () => {
  let caught = 0;
  for (let run = 0; run < 10; run++) {
    const s = new School(3000, 2000, 206);
    for (let i = 0; i < 200; i++) s.add(1500 + Math.random() * 120, 1000 + Math.random() * 120, 0);
    for (let i = 0; i < 6; i++) s.add(1310 + Math.random() * 25, 1050 + Math.random() * 25, 0);
    const tags = new Set(s.seed.slice(200, 206));
    let top = 0;
    for (let k = 0; k < 60 * 10; k++) {
      s.step(1 / 60);
      for (let i = 0; i < s.count; i++) if (tags.has(s.seed[i])) top = Math.max(top, Math.hypot(s.vx[i], s.vy[i]));
    }
    assert.ok(top > 2 * s.tuning.cruise, `burst reached ${top}`);
    let joined = 0;
    for (let i = 0; i < s.count; i++) {
      if (!tags.has(s.seed[i])) continue;
      let near = 0;
      for (let j = 0; j < s.count; j++) if (Math.hypot(s.x[j] - s.x[i], s.y[j] - s.y[i]) < SIGHT) near++;
      if (near > 10) joined++;
    }
    if (joined === 6) caught++;
    const sp = speeds(s);
    assert.ok(sp[sp.length >> 1] < 1, `settled median ${sp[sp.length >> 1]}`);
  }
  console.log('groups that fully caught up:', caught, '/ 10');
  assert.ok(caught >= 8);
});

test('bursts are short and rare in an established ocean', () => {
  const s = new School(2000, 1200, 2000);
  fill(s, 2000);
  for (let i = 0; i < 60 * 30; i++) s.step(1 / 60);
  const sp = speeds(s), at = q => sp[Math.floor(q * (sp.length - 1))].toFixed(2);
  console.log('speed x cruise: min', at(0), 'p10', at(.1), 'median', at(.5), 'p90', at(.9), 'max', at(1));
  assert.ok(sp.filter(v => v > 1.6).length < s.count * 0.15);
  assert.ok(at(0.1) < 0.8);
});

test('a travelling school is longer than it is wide', () => {
  let ratio = 0;
  const runs = 6;
  for (let r = 0; r < runs; r++) {
    const s = new School(3000, 2000, 150);
    for (let i = 0; i < 150; i++) s.add(1500 + Math.random() * 130, 1000 + Math.random() * 130, 0);
    for (let i = 0; i < 60 * 15; i++) s.step(1 / 60);
    // Offsets are taken from fish 0 so a school crossing the wrap still measures correctly.
    const near = (d, size) => d - size * Math.round(d / size);
    const pts = Array.from({ length: s.count }, (_, i) => [near(s.x[i] - s.x[0], s.width), near(s.y[i] - s.y[0], s.height)]);
    const mean = a => a.reduce((p, q) => p + q, 0) / a.length;
    const cx = mean(pts.map(p => p[0])), cy = mean(pts.map(p => p[1]));
    let hx = mean([...s.vx]), hy = mean([...s.vy]);
    const h = Math.hypot(hx, hy); hx /= h; hy /= h;
    const long = mean(pts.map(([x, y]) => ((x - cx) * hx + (y - cy) * hy) ** 2));
    const wide = mean(pts.map(([x, y]) => ((x - cx) * hy - (y - cy) * hx) ** 2));
    ratio += Math.log(Math.sqrt(long / wide)) / runs;
  }
  console.log('length / width', Math.exp(ratio).toFixed(2));
  assert.ok(ratio > 0);
});

test('two schools meeting head-on merge instead of passing through', () => {
  const near = (d, size) => d - size * Math.round(d / size);
  const runs = 8;
  let merged = 0;
  for (let r = 0; r < runs; r++) {
    const s = new School(3000, 3000, 300);
    s.time = r * 60; // different currents each run
    for (const side of [-1, 1]) for (let i = 0; i < 150; i++) {
      s.add(1500 + side * 200 + Math.random() * 120 - 60, 1500 + Math.random() * 120 - 60, side < 0 ? 0 : Math.PI);
    }
    for (let i = 0; i < 60 * 20; i++) s.step(1 / 60);
    // Flood fill outward from one fish: a single school reaches nearly all of them.
    const seen = new Set([0]), queue = [0];
    while (queue.length) {
      const i = queue.pop();
      for (let j = 0; j < s.count; j++) {
        if (seen.has(j)) continue;
        if (Math.hypot(near(s.x[i] - s.x[j], s.width), near(s.y[i] - s.y[j], s.height)) < 30) { seen.add(j); queue.push(j); }
      }
    }
    if (seen.size > 270) merged++;
  }
  console.log('head-on meetings that merged:', merged, '/', runs);
  assert.ok(merged >= 6);
});

// --- Predators ---------------------------------------------------------------

function crowd(n, sharks) {
  const s = new School(1500, 1000, n);
  for (let i = 0; i < n; i++) s.add(Math.random() * s.width, Math.random() * s.height);
  for (let i = 0; i < sharks; i++) s.addPredator('hammerhead', Math.random() * s.width, Math.random() * s.height);
  return s;
}

test('a shark with nothing to eat gets hungry faster than it tires, and its burst weakens', () => {
  const s = crowd(0, 1), p = s.predators[0];
  p.hunger = 0; p.energy = 1;
  const fresh = p.topSpeed;
  assert.strictEqual(fresh, s.tuning.burst); // as fast as a bursting fish
  for (let i = 0; i < 60 * 30; i++) s.step(1 / 60);
  assert.ok(p.hunger > 1 - p.energy && p.energy < 1);
  assert.ok(p.topSpeed < fresh);
  for (let i = 0; i < 60 * 200; i++) s.step(1 / 60);
  assert.strictEqual(p.hunger, 1);
  assert.strictEqual(p.energy, 0);
});

test('hunger and low energy each lower the burst speed', () => {
  const p = crowd(0, 1).predators[0];
  const at = (energy, hunger) => { p.energy = energy; p.hunger = hunger; return p.topSpeed; };
  assert.ok(at(1, 0) > at(0.5, 0) && at(1, 0) > at(1, 0.5) && at(0.5, 0.5) > at(0, 1));
});

test('sharks catch one fish at a time, and each meal helps', () => {
  const s = crowd(1500, 3);
  s.seed.forEach((_, i) => { s.seed[i] = i / 1500; }); // all different, to tell fish apart
  const seeds = new Set(s.seed.slice(0, s.count));
  let meals = 0;
  const lastMeal = new Map();
  for (let k = 0; k < 60 * 60; k++) {
    const before = s.predators.map(p => ({ eaten: p.eaten, hunger: p.hunger, energy: p.energy }));
    s.step(1 / 60);
    s.predators.forEach((p, i) => {
      const n = p.eaten - before[i].eaten;
      assert.ok(n <= 1);
      if (!n) return;
      meals++;
      assert.ok(p.hunger < before[i].hunger);
      assert.ok(p.energy > before[i].energy || p.energy === 1);
      if (lastMeal.has(p)) assert.ok(k - lastMeal.get(p) >= p.kind.chew * 60 - 2);
      lastMeal.set(p, k);
    });
  }
  console.log('fish eaten by 3 sharks in a minute:', meals);
  assert.ok(meals > 0);
  assert.strictEqual(s.count, 1500 - meals);
  for (let i = 0; i < s.count; i++) assert.ok(seeds.delete(s.seed[i]) && Number.isFinite(s.x[i])); // the rest are intact
});

test('a cruising shark is slower than fish', () => {
  const s = crowd(1500, 1), p = s.predators[0];
  p.hunger = 0; p.hunting = false; // not hunting, just passing through
  for (let k = 0; k < 60 * 20; k++) s.step(1 / 60);
  const sp = speeds(s);
  assert.ok(p.speed <= 0.51 && p.speed < sp[sp.length >> 1]);
});

test('a school parts around a shark swimming straight at it', () => {
  // Average number of fish touching the shark, over several runs because each one varies a lot.
  function touching(afraid) {
    const runs = 8;
    let touches = 0;
    for (let r = 0; r < runs; r++) {
      const s = new School(1500, 1000, 600);
      s.addBlob(600, 750, 500);
      const h = Math.atan2(s.vy[0], s.vx[0]);
      const p = s.addPredator('hammerhead', 750 + Math.cos(h) * 250, 500 + Math.sin(h) * 250, h + Math.PI);
      p.hunger = 0; p.hunting = false;
      if (!afraid) p.kind = { ...p.kind, scare: 0, scareBurst: 0 };
      for (let k = 0; k < 600; k++) {
        s.step(1 / 60);
        const hx = Math.cos(p.heading), hy = Math.sin(p.heading), half = p.kind.length / 2;
        for (let i = 0; i < s.count; i++) {
          const dx = s.across(s.x[i] - p.x), dy = s.down(s.y[i] - p.y);
          const on = Math.max(-half, Math.min(half, dx * hx + dy * hy));
          if (Math.hypot(dx - hx * on, dy - hy * on) < 12) touches += 1 / 600 / runs;
        }
      }
    }
    return touches;
  }
  const afraid = touching(true), unafraid = touching(false);
  console.log('fish touching the shark:', afraid.toFixed(1), 'if unafraid:', unafraid.toFixed(1));
  assert.ok(afraid < unafraid / 2);
});

test('a shark turns about its head, with the body following', () => {
  const s = crowd(0, 1), p = s.predators[0];
  const head = () => [p.x + Math.cos(p.heading) * p.kind.length * 0.42, p.y + Math.sin(p.heading) * p.kind.length * 0.42];
  let turned = 0;
  p.course += 2; // a new course, so it has to turn
  for (let k = 0; k < 600; k++) {
    const [x, y] = head(), before = p.heading;
    s.step(1 / 60);
    const [nx, ny] = head(), turn = p.heading - before;
    const dx = s.across(nx - x), dy = s.down(ny - y);
    // The head goes straight ahead, never sideways.
    assert.ok(Math.abs(dx * Math.sin(p.heading) - dy * Math.cos(p.heading)) < 1e-6);
    turned += Math.abs(turn);
  }
  assert.ok(turned > 0.5 && Math.abs(p.bend) <= 0.9);
});

test('a blob of fish is a school from the start, and stays one', () => {
  for (const n of [100, 1000]) {
    const s = new School(3000, 2000, n + 50);
    s.addBlob(n, 20, 20); // across the wrap
    assert.strictEqual(s.count, n);
    for (const seconds of [0, 1, 9]) {
      for (let i = 0; i < 60 * seconds; i++) s.step(1 / 60);
      const { order, inSchool } = localOrder(s);
      console.log(`blob of ${n}, +${seconds} s: alignment ${order.toFixed(2)}, in school ${inSchool.toFixed(2)}`);
      assert.ok(order > 0.85 && inSchool > 0.9);
    }
    s.addBlob(n, 500, 500);
    assert.strictEqual(s.count, n + 50); // stops at capacity
  }
});

// --- Orcas -------------------------------------------------------------------

test('orcas eat several fish at once, but never more than five', () => {
  const s = new School(1500, 1000, 1500);
  s.addBlob(1500, 750, 500);
  for (let i = 0; i < 3; i++) s.addPredator('orca', 300 + i * 400, 200);
  let meals = 0, eaten = 0, most = 0;
  for (let k = 0; k < 60 * 60; k++) {
    const before = s.predators.map(p => p.eaten);
    s.step(1 / 60);
    s.predators.forEach((p, i) => {
      const n = p.eaten - before[i];
      if (n) { meals++; eaten += n; most = Math.max(most, n); }
    });
  }
  console.log(`orca bites: ${meals}, fish per bite ${(eaten / meals).toFixed(1)}, most ${most}`);
  assert.ok(most > 1 && most <= 5);
  assert.strictEqual(s.count, 1500 - eaten);
});

// One orca near one hammerhead, no fish. Returns whether the shark got eaten.
function duel(hunger) {
  const s = crowd(0, 0);
  const shark = s.addPredator('hammerhead', 700, 500), orca = s.addPredator('orca', 500, 500, 0);
  for (let k = 0; k < 60 * 60; k++) {
    orca.hunger = hunger;
    s.step(1 / 60);
    if (shark.dead) {
      assert.deepStrictEqual(s.predators, [orca]);
      assert.strictEqual(orca.predatorsEaten, 1);
      assert.ok(orca.hunger < hunger);
      return true;
    }
  }
  return false;
}

test('an orca eats hammerheads only when very hungry', () => {
  let kills = 0;
  for (let r = 0; r < 20; r++) {
    assert.ok(!duel(0.6));
    if (duel(0.9)) kills++;
  }
  console.log('hammerheads caught by a very hungry orca within a minute:', kills, '/ 20');
  assert.ok(kills >= 5);
});

test('starving hammerheads never eat orcas, and starving orcas never eat each other', () => {
  for (const other of ['hammerhead', 'orca']) {
    const s = crowd(0, 0);
    for (let i = 0; i < 4; i++) s.addPredator(i < 2 ? 'orca' : other, 700 + i * 30, 500);
    for (let k = 0; k < 60 * 60; k++) {
      // With hammerheads around, the orcas are kept from getting hungry enough to eat them.
      s.predators.forEach((p, i) => { p.hunger = other === 'hammerhead' && i < 2 ? 0.5 : 1; });
      s.step(1 / 60);
    }
    assert.strictEqual(s.predators.length, 4);
  }
});

// --- Pods --------------------------------------------------------------------

// A settled school with orcas near it, `spread` apart from each other.
function podScene(fish, orcas, spread) {
  const s = new School(4096, 2560, fish);
  s.addBlob(fish, 2000, 1280);
  for (let i = 0; i < 300; i++) s.step(1 / 60);
  const { cx, cy } = s.schools[0];
  for (let i = 0; i < orcas; i++) s.addPredator('orca', cx + 400, cy + (i - (orcas - 1) / 2) * spread);
  return s;
}

test('orcas team up only when close together, and hammerheads never do', () => {
  const close = podScene(400, 3, 150), far = podScene(400, 2, 900), sharks = podScene(400, 0, 0);
  for (let i = 0; i < 3; i++) sharks.addPredator('hammerhead', 1900 + i * 100, 1000);
  for (const s of [close, far, sharks]) s.step(1 / 60);
  assert.strictEqual(close.pods.length, 1);
  assert.strictEqual(close.pods[0].members.length, 3);
  assert.strictEqual(far.pods.length, 0);
  assert.strictEqual(sharks.pods.length, 0);
});

test('a pod packs the school into a ball, takes turns, and parts once fed', () => {
  const runs = 4;
  let ate = 0, allFed = 0, parted = 0;
  for (let r = 0; r < runs; r++) {
    const s = podScene(500, 3, 150), start = s.count;
    let balled = false, over = false;
    for (let k = 0; k < 60 * 75 && !over; k++) {
      const before = s.predators.map(p => p.eaten), pod = s.pods[0];
      // Only the one whose turn it is may eat.
      const turn = pod && pod.charger;
      s.step(1 / 60);
      s.predators.forEach((p, i) => {
        if (p.eaten > before[i] && pod && pod.members.includes(p)) assert.ok(p === turn || p === pod.charger);
      });
      if (pod && pod.grip === 1 && pod.radius < pod.tight * 1.6) balled = true;
      over = k > 600 && !s.pods.length;
    }
    assert.ok(balled);
    const eaten = s.predators.map(p => p.eaten);
    assert.strictEqual(s.count, start - eaten.reduce((a, b) => a + b, 0));
    if (eaten.every(n => n > 0)) allFed++;
    if (over) { parted++; assert.ok(s.predators.every(p => !p.pod)); }
    ate += eaten.reduce((a, b) => a + b, 0) / runs;
  }
  console.log(`pods where all three ate: ${allFed}/${runs}, parted once fed: ${parted}/${runs}, fish eaten per pod: ${ate.toFixed(0)}`);
  assert.ok(allFed >= 3 && parted >= 2);
});

test('a pod carries on when a member is gone, and clearing the ocean ends it', () => {
  const s = podScene(400, 3, 150);
  for (let i = 0; i < 600; i++) s.step(1 / 60);
  s.predators[0].dead = true;
  for (let i = 0; i < 60; i++) s.step(1 / 60);
  assert.strictEqual(s.predators.length, 2);
  for (const pod of s.pods) assert.ok(pod.members.every(m => s.predators.includes(m)));
  s.clear();
  s.step(1 / 60);
  assert.ok(!s.pods.length && !s.predators.length);
});

test('orcas that find each other swim together, and say what they are doing', () => {
  const s = new School(4096, 2560, 500);
  const [a, b] = [s.addPredator('orca', 1000, 1200, 0), s.addPredator('orca', 1800, 1200, 2)];
  const shark = s.addPredator('hammerhead', 3500, 300);
  const apart = () => Math.hypot(s.across(a.x - b.x), s.down(a.y - b.y));
  s.step(1 / 60);
  assert.strictEqual(a.doing, 'Swimming alone');
  for (let k = 0; k < 60 * 40; k++) {
    a.hunger = b.hunger = 0.5; // not hungry enough to bother the shark
    shark.x = 3500; shark.y = 300; // kept away, as orcas swerve for one that crosses their path
    s.step(1 / 60);
    if (k > 60 * 30) {
      assert.ok(apart() < 300, `${apart()} apart`);
      // Hungry, but there is nothing to hunt.
      assert.strictEqual(a.doing, 'Herding, leading 1 other');
      assert.strictEqual(b.doing, 'Herding with 1 other');
    }
  }
  const heading = Math.cos(a.heading - b.heading);
  assert.ok(heading > 0.7, `headings agree ${heading}`);
  s.addBlob(500, a.x + 500, a.y);
  for (let k = 0; k < 30; k++) s.step(1 / 60);
  assert.strictEqual(a.doing, 'Hunting with 1 other');
  assert.strictEqual(shark.doing, '');
});

test('orcas follow one leader, and swim nearly straight when there is nothing to chase', () => {
  const s = new School(4096, 2560, 1);
  const pod = [0, 1, 2, 3].map(i => s.addPredator('orca', 1500 + i * 220, 1200 + i * 90));
  const [leader, ...followers] = pod;
  for (let k = 0; k < 60 * 30; k++) s.step(1 / 60); // settle in
  let x = 0, y = 0, length = 0;
  for (let k = 0; k < 60 * 10; k++) {
    const px = leader.x, py = leader.y;
    s.step(1 / 60);
    const dx = s.across(leader.x - px), dy = s.down(leader.y - py);
    x += dx; y += dy; length += Math.hypot(dx, dy);
  }
  assert.ok(Math.hypot(x, y) > length * 0.95, 'the leader holds her course');
  assert.strictEqual(leader.leader, null);
  // Turn the leader around: the others have to come along.
  leader.course += 2;
  for (let k = 0; k < 60 * 30; k++) s.step(1 / 60);
  for (const f of followers) {
    assert.strictEqual(f.leader, leader);
    assert.ok(Math.cos(f.heading - leader.heading) > 0.9);
    const ahead = s.across(f.x - leader.x) * Math.cos(leader.heading) + s.down(f.y - leader.y) * Math.sin(leader.heading);
    assert.ok(ahead < 0, 'followers stay behind her');
  }
  // Without her, the next oldest takes over.
  leader.dead = true;
  for (let k = 0; k < 3; k++) s.step(1 / 60);
  assert.strictEqual(followers[0].leader, null);
  assert.ok(followers.slice(1).every(f => f.leader === followers[0]));
});

test('a hammerhead with nothing to chase swims nearly straight', () => {
  const s = new School(4096, 2560, 1), p = s.addPredator('hammerhead', 1000, 1000);
  let x = 0, y = 0, length = 0;
  for (let k = 0; k < 60 * 20; k++) {
    const px = p.x, py = p.y;
    s.step(1 / 60);
    const dx = s.across(p.x - px), dy = s.down(p.y - py);
    x += dx; y += dy; length += Math.hypot(dx, dy);
  }
  assert.ok(Math.hypot(x, y) > length * 0.95);
});
