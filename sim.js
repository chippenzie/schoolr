// Schooling simulation. No DOM or rendering in here, so it also runs in Node.
//
// Each fish reacts only to neighbours within SIGHT. Three things keep that cheap:
//   1. Fish are sorted into a grid every step, so only the 9 nearest cells are checked.
//   2. In crowded cells a fish looks at a rotating sample of neighbours, not all of them.
//   3. Under load, only 1/groups of the fish re-decide their steering each step.
//      Every fish still moves every step, so motion stays smooth.
(function (root) {
  'use strict';

  const Predator = typeof module !== 'undefined' ? require('./predator.js').Predator : root.Predator;

  const { updatePods } = typeof module !== 'undefined' ? require('./pod.js') : root;

  const TUNING = {
    cruise: 85,       // preferred speed, world units per second
    separation: 500,  // push away from fish closer than `space`
    space: 11,
    alignment: 2.6,   // match neighbours' velocity
    cohesion: 170,    // move toward neighbours' centre
    stretch: 0.6,     // 0 = round schools, toward 1 = long ones
    gather: 120,      // pull toward the wider area's fish, so nearby schools merge
    follow: 1.5,      // match the wider area's heading
    lure: 160,        // pull of a whole school toward the nearest other school
    regroup: 0.4,     // hurry when that school is ahead, wait when it is behind
    lureRange: 450,   // how wide a gap schools will close
    fullSize: 1500,   // schools don't seek to grow past this, and bigger ones drift apart
    settle: 2,        // turn this much harder when neighbours disagree on direction
    brake: 0.5,       // and slow by up to this share, rather than pass through
    current: 0.22,    // slow drifting currents that keep schools turning
    wander: 45,       // individual restlessness
    maxAccel: 320,
    gripMin: 0.2,     // share of maxAccel left when barely moving

    // Speeds below are multiples of `cruise`.
    idle: 0.7,        // pace when settled in a crowd
    slowest: 0.3,
    keepUp: 0.1,      // hurry when the group is ahead, ease off when it is behind
    burst: 2.6,       // top speed in a burst
    burstTime: 1.3,   // seconds a full burst lasts
    restTime: 4,      // seconds to recover before the next one
    chase: 220,       // pull toward a bigger school in the distance
    smallGroup: 25,   // fish with fewer neighbours than this look for a bigger school

    flee: 1100,       // push away from a predator
    fleeAccel: 3,     // frightened fish turn this many times harder
    fleeRest: 0.5,    // how rested a fish must be to burst away; tired ones get caught
    fleeTired: 1.25,  // speed when too tired to burst
    squeeze: 400,     // how hard a herded school packs together
    pinned: 3,        // how firmly the ring stops the ball as a whole from swimming off
    hemmed: 0.85,     // share of the urge to flee outward that herded fish give up
    fleeHerded: 1.7,  // their top speed, with no open water to run into
  };
  const SIGHT = 42;   // how far a fish can see; also the grid cell size
  const SAMPLE = 12;  // most neighbours examined per cell
  const BLOCK = 4;    // cells per side of the coarse blocks used to spot distant schools
  // pace:   speed the fish wants right now, as a multiple of cruise
  // energy: 0..1 is recovering (1 = rested); 1..2 is bursting, running down to 1
  const FIELDS = ['x', 'y', 'vx', 'vy', 'ax', 'ay', 'seed', 'pace', 'energy'];
  const SCHOOL_MIN = 20;   // fish needed to count as a school
  const SURVEY_EVERY = 6;  // steps between looks at which schools exist
  const ROOM = 50;         // area each fish gets in a new blob
  const TAU = Math.PI * 2;
  const NONE = [];

  class School {
    constructor(width, height, capacity) {
      this.cols = Math.max(3, Math.round(width / SIGHT));
      this.rows = Math.max(3, Math.round(height / SIGHT));
      this.width = this.cols * SIGHT;
      this.height = this.rows * SIGHT;
      this.capacity = capacity;
      this.count = 0;
      this.predators = [];
      this.pods = [];
      this.schools = []; // the sizeable ones, refreshed every few steps
      this.cellSize = SIGHT;
      this.time = 0;
      this.tick = 0;
      this.groups = 1;
      this.tuning = { ...TUNING };
      this.spare = {};
      for (const f of FIELDS) {
        this[f] = new Float32Array(capacity);
        this.spare[f] = new Float32Array(capacity);
      }
      this.cellOf = new Uint32Array(capacity);
      this.cellStart = new Uint32Array(this.cols * this.rows + 1);
      this.cursor = new Uint32Array(this.cols * this.rows);
      this.blockCols = Math.ceil(this.cols / BLOCK);
      this.blockRows = Math.ceil(this.rows / BLOCK);
      const cells = this.cols * this.rows;
      this.schoolOf = new Int32Array(cells); // which school each cell belongs to, -1 for none
      this.queue = new Int32Array(cells);
      this.queueX = new Int32Array(cells);
      this.queueY = new Int32Array(cells);
      this.lureX = new Float32Array(cells);  // direction from each cell's school to the next one
      this.lureY = new Float32Array(cells);
      this.bond = new Float32Array(cells).fill(1); // 1 = keen to stay together, 0 = school is full
      // Per block: number of fish, then their mean x, y, vx, vy.
      this.blocks = new Float64Array(this.blockCols * this.blockRows * 5);
    }

    // The ocean wraps: leaving one edge means arriving at the opposite one.
    add(x, y, heading = Math.random() * TAU) {
      if (this.count >= this.capacity) return false;
      const i = this.count++;
      const speed = this.tuning.cruise * (0.8 + Math.random() * 0.4);
      this.x[i] = wrap(x, this.width);
      this.y[i] = wrap(y, this.height);
      this.vx[i] = Math.cos(heading) * speed;
      this.vy[i] = Math.sin(heading) * speed;
      this.ax[i] = this.ay[i] = 0;
      this.seed[i] = Math.random();
      this.pace[i] = 1;
      this.energy[i] = Math.random();
      return true;
    }

    // A round blob of fish, all heading roughly the same way, so it is a school from the start.
    addBlob(n, x, y) {
      const radius = Math.sqrt(n * ROOM / Math.PI), heading = Math.random() * TAU;
      for (let i = 0; i < n; i++) {
        const r = radius * Math.sqrt(Math.random()), a = Math.random() * TAU;
        if (!this.add(x + Math.cos(a) * r, y + Math.sin(a) * r, heading + (Math.random() - 0.5) * 0.5)) return;
      }
    }

    addPredator(kind, x, y, heading) {
      const p = new Predator(kind, this.wrapX(x), this.wrapY(y), heading);
      this.predators.push(p);
      return p;
    }

    clear() { this.count = 0; this.predators.length = 0; this.pods.length = 0; this.schools.length = 0; }

    wrapX(x) { return wrap(x, this.width); }
    wrapY(y) { return wrap(y, this.height); }
    // Calls back with every fish within `range` of a point.
    eachFish(px, py, range, visit) {
      const { x, y, cellStart, cols, rows } = this, reach = Math.ceil(range / SIGHT);
      const cx = Math.floor(px / SIGHT), cy = Math.floor(py / SIGHT);
      for (let gy = cy - reach; gy <= cy + reach; gy++) for (let gx = cx - reach; gx <= cx + reach; gx++) {
        const c = ((gy % rows) + rows) % rows * cols + ((gx % cols) + cols) % cols;
        for (let i = cellStart[c]; i < cellStart[c + 1]; i++) {
          const dx = this.across(x[i] - px), dy = this.down(y[i] - py), d2 = dx * dx + dy * dy;
          if (d2 <= range * range) visit(i, dx, dy, d2);
        }
      }
    }

    // Shortest way between two points, given their difference: it may be across the wrap.
    across(dx) { return dx - this.width * Math.round(dx / this.width); }
    down(dy) { return dy - this.height * Math.round(dy / this.height); }

    step(dt) {
      this.time += dt;
      this.tick++;
      if (!this.count && !this.predators.length) return;
      this.sortIntoCells();
      this.surveyBlocks();
      if (this.tick % SURVEY_EVERY === 0) this.pairSchools();
      const eaten = this.hunt(dt);
      this.steer(dt);
      this.move(dt);
      // Last, because removing a fish puts the grid out of date.
      for (const i of eaten.sort((a, b) => b - a)) this.remove(i);
    }

    // Moves the predators. Returns the fish they caught.
    hunt(dt) {
      const eaten = [];
      updatePods(this, dt);
      for (const p of this.predators) {
        if (!p.dead) eaten.push(...p.step(this, dt, eaten));
      }
      if (this.predators.some(p => p.dead)) this.predators = this.predators.filter(p => !p.dead);
      return eaten;
    }

    remove(i) {
      const last = --this.count;
      for (const f of FIELDS) this[f][i] = this[f][last];
    }

    // Counting sort. Neighbours end up next to each other in memory too.
    sortIntoCells() {
      const { x, y, cellOf, cellStart, cursor, cols, rows, count: n } = this;
      cellStart.fill(0);
      for (let i = 0; i < n; i++) {
        const cx = Math.min(cols - 1, (x[i] / SIGHT) | 0);
        const cy = Math.min(rows - 1, (y[i] / SIGHT) | 0);
        const c = cy * cols + cx;
        cellOf[i] = c;
        cellStart[c + 1]++;
      }
      for (let c = 0; c < cursor.length; c++) {
        cursor[c] = cellStart[c];
        cellStart[c + 1] += cellStart[c];
      }
      for (let i = 0; i < n; i++) cellOf[i] = cursor[cellOf[i]]++; // now: destination slot
      for (const f of FIELDS) {
        const from = this[f], to = this.spare[f];
        for (let i = 0; i < n; i++) to[cellOf[i]] = from[i];
        this[f] = to;
        this.spare[f] = from;
      }
    }

    surveyBlocks() {
      const { x, y, vx, vy, cellStart, cols, rows, blockCols, blocks } = this;
      blocks.fill(0);
      for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
        const c = cy * cols + cx, end = cellStart[c + 1];
        const b = (((cy / BLOCK) | 0) * blockCols + ((cx / BLOCK) | 0)) * 5;
        let sx = 0, sy = 0, svx = 0, svy = 0;
        for (let i = cellStart[c]; i < end; i++) { sx += x[i]; sy += y[i]; svx += vx[i]; svy += vy[i]; }
        blocks[b] += end - cellStart[c];
        blocks[b + 1] += sx; blocks[b + 2] += sy; blocks[b + 3] += svx; blocks[b + 4] += svy;
      }
      for (let b = 0; b < blocks.length; b += 5) {
        const n = blocks[b] || 1;
        for (let k = 1; k < 5; k++) blocks[b + k] /= n;
      }
    }

    // A school is a patch of touching occupied cells. Find them all, then point each one at
    // its nearest neighbour.
    pairSchools() {
      const { x, y, cellStart, cols, rows, width, height, schoolOf, queue, queueX, queueY, lureX, lureY, bond } = this;
      const { lureRange, fullSize } = this.tuning;
      const schools = [];
      schoolOf.fill(-1);
      for (let start = 0; start < schoolOf.length; start++) {
        if (schoolOf[start] >= 0 || cellStart[start] === cellStart[start + 1]) continue;
        const id = schools.length;
        let head = 0, tail = 0, n = 0, sx = 0, sy = 0, sq = 0;
        schoolOf[start] = id;
        queue[tail] = start; queueX[tail] = start % cols; queueY[tail++] = (start / cols) | 0;
        while (head < tail) {
          // gx, gy may run past the edge, so a school lying across the wrap stays in one piece.
          const c = queue[head], gx = queueX[head], gy = queueY[head++];
          const shiftX = (gx - c % cols) * SIGHT, shiftY = (gy - ((c / cols) | 0)) * SIGHT;
          for (let i = cellStart[c]; i < cellStart[c + 1]; i++) {
            const px = x[i] + shiftX, py = y[i] + shiftY;
            n++; sx += px; sy += py; sq += px * px + py * py;
          }
          for (let ny = gy - 1; ny <= gy + 1; ny++) for (let nx = gx - 1; nx <= gx + 1; nx++) {
            const nc = (((ny % rows) + rows) % rows) * cols + ((nx % cols) + cols) % cols;
            if (schoolOf[nc] >= 0 || cellStart[nc] === cellStart[nc + 1]) continue;
            schoolOf[nc] = id;
            queue[tail] = nc; queueX[tail] = nx; queueY[tail++] = ny;
          }
        }
        const cx = sx / n, cy = sy / n;
        schools.push({ n, cx, cy, radius: Math.sqrt(2 * Math.max(0, sq / n - cx * cx - cy * cy)), dx: 0, dy: 0 });
      }

      const big = this.schools = schools.filter(s => s.n >= SCHOOL_MIN);
      for (const a of big) {
        let nearest = lureRange;
        for (const b of big) {
          if (a === b || a.n + b.n > fullSize) continue;
          let dx = b.cx - a.cx, dy = b.cy - a.cy;
          dx -= width * Math.round(dx / width); dy -= height * Math.round(dy / height);
          const d = Math.sqrt(dx * dx + dy * dy) || 1, gap = d - a.radius - b.radius;
          if (gap < nearest) { nearest = gap; a.dx = dx / d; a.dy = dy / d; }
        }
      }
      for (let c = 0; c < schoolOf.length; c++) {
        const s = schools[schoolOf[c]];
        lureX[c] = s ? s.dx : 0;
        lureY[c] = s ? s.dy : 0;
        bond[c] = s && s.n > fullSize ? 0 : 1;
      }
    }

    // What a fish here senses of the wider area: the way to its centre of mass, and the
    // average velocity. Nearer blocks count more, fading to nothing at the edge of view.
    senseArea(cx, cy, out) {
      const { blocks, blockCols, blockRows, width, height } = this;
      const px = (cx + 0.5) * SIGHT, py = (cy + 0.5) * SIGHT;
      const bx = (cx / BLOCK) | 0, by = (cy / BLOCK) | 0, range = BLOCK * SIGHT * 1.6;
      let total = 0, mx = 0, my = 0, mvx = 0, mvy = 0;
      for (let j = by - 1; j <= by + 1; j++) for (let i = bx - 1; i <= bx + 1; i++) {
        const b = (((j + blockRows) % blockRows) * blockCols + (i + blockCols) % blockCols) * 5;
        if (!blocks[b]) continue;
        let dx = blocks[b + 1] - px, dy = blocks[b + 2] - py;
        dx -= width * Math.round(dx / width); dy -= height * Math.round(dy / height);
        const fade = 1 - (dx * dx + dy * dy) / (range * range);
        if (fade <= 0) continue;
        const w = blocks[b] * fade;
        total += w; mx += dx * w; my += dy * w;
        mvx += blocks[b + 3] * w; mvy += blocks[b + 4] * w;
      }
      const inv = total ? 1 / total : 0;
      out[0] = mx * inv / range; out[1] = my * inv / range;
      out[2] = mvx * inv; out[3] = mvy * inv;
    }

    // The most attractive school around a cell: big and close. Returns how many fish it
    // has, and puts the direction to where it is heading in this.aimX, this.aimY.
    findSchool(cx, cy) {
      const { blocks, blockCols, blockRows, width, height } = this;
      const px = (cx + 0.5) * SIGHT, py = (cy + 0.5) * SIGHT;
      const bx = (cx / BLOCK) | 0, by = (cy / BLOCK) | 0;
      let best = 0, size = 0;
      for (let j = by - 1; j <= by + 1; j++) for (let i = bx - 1; i <= bx + 1; i++) {
        const b = (((j + blockRows) % blockRows) * blockCols + (i + blockCols) % blockCols) * 5;
        const n = blocks[b];
        if (!n) continue;
        let dx = blocks[b + 1] - px, dy = blocks[b + 2] - py;
        dx -= width * Math.round(dx / width); dy -= height * Math.round(dy / height);
        const dist = Math.sqrt(dx * dx + dy * dy), score = n / (dist + SIGHT);
        if (score <= best) continue;
        best = score; size = n;
        const lead = Math.min(1.5, dist / (this.tuning.cruise * 2)); // aim ahead of it
        dx += blocks[b + 3] * lead; dy += blocks[b + 4] * lead;
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        this.aimX = dx / d; this.aimY = dy / d;
      }
      return size;
    }

    steer(dt) {
      const { x, y, vx, vy, ax, ay, seed, pace, energy, cellStart, cols, rows, width, height, groups, tick, time } = this;
      const T = this.tuning;
      const sight2 = SIGHT * SIGHT, space2 = T.space * T.space;
      const turn = tick % groups;
      // Fish hold a decision for `groups` steps. Pushing apart on stale positions overshoots
      // and feeds wobble into the school, so damp in proportion to how stale they get.
      const alignment = T.alignment + T.separation / T.space * dt * (groups - 1) / 2;
      // The nine cells around the current one, and the offset to apply when wrapping.
      const from = new Int32Array(9), to = new Int32Array(9), stride = new Int32Array(9);
      const area = new Float64Array(4);
      const ox = new Float64Array(9), oy = new Float64Array(9);

      for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
        const c = cy * cols + cx, first = cellStart[c], last = cellStart[c + 1];
        if (first === last) continue;

        let k = 0;
        for (let gy = cy - 1; gy <= cy + 1; gy++) for (let gx = cx - 1; gx <= cx + 1; gx++) {
          const wx = (gx + cols) % cols, wy = (gy + rows) % rows, nc = wy * cols + wx;
          const a = cellStart[nc], b = cellStart[nc + 1];
          if (a === b) continue;
          from[k] = a; to[k] = b;
          stride[k] = Math.ceil((b - a) / SAMPLE);
          ox[k] = gx < 0 ? -width : gx >= cols ? width : 0;
          oy[k] = gy < 0 ? -height : gy >= rows ? height : 0;
          k++;
        }

        // Current direction here: whole-number waves so it lines up across the wrap.
        const u = (cx / cols) * TAU, v = (cy / rows) * TAU;
        const flow = 2.2 * Math.sin(u + time * 0.05) + 2.0 * Math.sin(v - time * 0.04)
          + 1.3 * Math.sin(2 * u - v + time * 0.07) + time * 0.02;
        let fx = Math.cos(flow), fy = Math.sin(flow);
        // Lively and lazy patches of ocean drift about, so whole schools change pace together.
        let mood = 0.25 * Math.sin(2 * u + v + time * 0.21) * Math.sin(u - 2 * v - time * 0.17);
        // Shared heading: where the wider area is going. When schools meet head-on that
        // averages out to nothing, and the current, which both feel, breaks the tie.
        this.senseArea(cx, cy, area);
        let lureX = this.lureX[c], lureY = this.lureY[c];
        const gather = T.gather * this.bond[c], follow = T.follow * this.bond[c];
        const herd = this.herdAround(cx, cy);
        if (herd) { // too busy with the hunters to look for other schools
          const free = 1 - herd.grip;
          lureX *= free; lureY *= free; mood *= free;
          area[0] *= free; area[1] *= free;
        }
        const pullX = area[0] * gather + lureX * T.lure, pullY = area[1] * gather + lureY * T.lure;
        let hx = area[2] / T.cruise + 0.3 * fx, hy = area[3] / T.cruise + 0.3 * fy;
        const hl = Math.sqrt(hx * hx + hy * hy) || 1;
        hx /= hl; hy /= hl;
        if (herd) { // nowhere to go but round and round
          const dx = this.across((cx + 0.5) * SIGHT - herd.x), dy = this.down((cy + 0.5) * SIGHT - herd.y);
          const d = Math.sqrt(dx * dx + dy * dy) || 1, g = herd.grip * Math.min(1, d / SIGHT) * herd.spin;
          const free = 1 - herd.grip;
          hx = hx * free - dy / d * g; hy = hy * free + dx / d * g;
          fx = fx * free - dy / d * g; fy = fy * free + dx / d * g;
        }
        const threats = this.threatsNear(cx, cy);
        let schoolSize = -1, aimX = 0, aimY = 0; // looked up only if a fish here needs it

        for (let i = first; i < last; i++) {
          if (groups > 1 && ((seed[i] * 4096) | 0) % groups !== turn) continue;
          const px = x[i], py = y[i], pvx = vx[i], pvy = vy[i];
          let sx = 0, sy = 0, mx = 0, my = 0, mvx = 0, mvy = 0, mv2 = 0, near = 0;

          for (let q = 0; q < k; q++) {
            const s = stride[q], dox = ox[q] - px, doy = oy[q] - py, end = to[q];
            for (let j = from[q] + (s > 1 ? (i + tick) % s : 0); j < end; j += s) {
              const dx = x[j] + dox, dy = y[j] + doy, d2 = dx * dx + dy * dy;
              if (d2 >= sight2 || j === i) continue;
              near += s;
              mx += dx * s; my += dy * s;
              const vxj = vx[j], vyj = vy[j];
              mvx += vxj * s; mvy += vyj * s;
              mv2 += (vxj * vxj + vyj * vyj) * s;
              if (d2 < space2 && d2 > 1e-6) {
                const d = Math.sqrt(d2), push = s * (1 - d / T.space) / d;
                sx -= dx * push; sy -= dy * push;
              }
            }
          }

          const speed = Math.sqrt(pvx * pvx + pvy * pvy) || 1e-6;
          let fxi = (fx * speed - pvx) * T.current + (hx * speed - pvx) * follow + pullX;
          let fyi = (fy * speed - pvy) * T.current + (hy * speed - pvy) * follow + pullY;
          let want = 1 + mood + T.regroup * (lureX * pvx + lureY * pvy) / speed, align = alignment;

          if (near < T.smallGroup) {
            if (schoolSize < 0) { schoolSize = this.findSchool(cx, cy); aimX = this.aimX; aimY = this.aimY; }
            if (schoolSize > 3 * (near + 1)) {
              fxi += aimX * T.chase; fyi += aimY * T.chase;
              want = 1.15;
              // Burst once rested, or sooner if the neighbours are already racing off,
              // and only when roughly facing the right way.
              const facing = (pvx * aimX + pvy * aimY) / speed;
              const rushed = near && Math.sqrt(mvx * mvx + mvy * mvy) > near * T.cruise * 1.4;
              if (energy[i] <= 1 && facing > 0.6 && energy[i] >= (rushed ? 0.4 : 1)) energy[i] += 1;
              if (energy[i] > 1) { want = T.burst; align *= 0.4; }
            }
          }
          const w = T.wander * Math.sin(time * (0.5 + seed[i]) + seed[i] * 97) / T.cruise;
          fxi -= pvy * w; fyi += pvx * w;
          if (near) {
            const inv = 1 / near, pull = T.cohesion / SIGHT * inv;
            // Close ranks sideways more than nose to tail, so schools stretch out as they swim.
            const along = T.stretch * (mx * pvx + my * pvy) / (speed * speed);
            // 0 when neighbours all swim the same way, 1 when they cancel out.
            const clash = 1 - Math.sqrt((mvx * mvx + mvy * mvy) / (near * mv2 + 1e-9));
            align *= 1 + T.settle * clash;
            const goalX = mvx * inv + hx * T.cruise * clash, goalY = mvy * inv + hy * T.cruise * clash;
            if (want < T.burst) {
              // Relax in a crowd; hurry if the group is ahead, ease off if it is behind.
              want += (T.idle - 1) * Math.min(1, near / 40)
                + T.keepUp * (mx * pvx + my * pvy) * inv / (SIGHT * speed);
              want *= 1 - T.brake * clash;
            }
            fxi += (goalX - pvx) * align + (mx - pvx * along) * pull + sx * T.separation;
            fyi += (goalY - pvy) * align + (my - pvy * along) * pull + sy * T.separation;
          }
          let outX = 0, outY = 0;
          if (herd) { // press toward the middle, where it is safest
            const dx = this.across(herd.x - px), dy = this.down(herd.y - py), d = Math.sqrt(dx * dx + dy * dy) || 1;
            const press = T.squeeze * herd.grip * Math.max(0, Math.min(1, d / herd.tight - 0.5));
            outX = -dx / d; outY = -dy / d;
            fxi -= outX * press + herd.vx * T.pinned * herd.grip;
            fyi -= outY * press + herd.vy * T.pinned * herd.grip;
          }
          let reach = 1; // how much harder than usual this fish may push
          for (const p of threats) {
            // Distance to the body, not just its centre: it is a long animal.
            const hx = Math.cos(p.heading), hy = Math.sin(p.heading), half = p.kind.length / 2;
            let dx = this.across(px - p.x), dy = this.down(py - p.y);
            const along = dx * hx + dy * hy, side = dy * hx - dx * hy;
            const on = along > half ? half : along < -half ? -half : along;
            dx -= hx * on; dy -= hy * on;
            const d = Math.sqrt(dx * dx + dy * dy) || 1e-6;
            const scare = p.bursting ? p.kind.scareBurst : p.kind.scare;
            if (d >= scare) continue;
            // Those in its path also dodge sideways, so the school splits around it.
            const dodge = along > 0 ? (side < 0 ? -0.7 : 0.7) : 0;
            const push = T.flee * (1.2 - d / scare);
            let pushX = (dx / d - hy * dodge) * push, pushY = (dy / d + hx * dodge) * push;
            if (herd) { // hemmed in: slip around the attacker, rather than break out
              const out = (pushX * outX + pushY * outY) * herd.grip * T.hemmed;
              if (out > 0) { pushX -= outX * out; pushY -= outY * out; }
            }
            fxi += pushX; fyi += pushY;
            reach = T.fleeAccel;
            if (p.bursting && energy[i] <= 1 && energy[i] >= T.fleeRest) energy[i] += 1;
            want = energy[i] > 1 ? T.burst : Math.max(want, T.fleeTired);
            if (herd) want = Math.min(want, T.burst + (T.fleeHerded - T.burst) * herd.grip);
          }
          const a2 = fxi * fxi + fyi * fyi;
          // Slow fish push less water, so they turn more gently. Without this, crowds jitter.
          const grip = Math.min(1, T.gripMin + (1 - T.gripMin) * speed / T.cruise), most = T.maxAccel * grip * reach;
          if (a2 > most * most) { const f = most / Math.sqrt(a2); fxi *= f; fyi *= f; }
          ax[i] = fxi; ay[i] = fyi;
          pace[i] = want;
        }
      }
    }

    // The pod herding the fish in this cell, if any.
    herdAround(cx, cy) {
      for (const pod of this.pods) {
        const dx = this.across((cx + 0.5) * SIGHT - pod.x), dy = this.down((cy + 0.5) * SIGHT - pod.y);
        const far = pod.radius + 80;
        if (dx * dx + dy * dy < far * far) return pod;
      }
      return null;
    }

    // Predators close enough to frighten a fish in this cell.
    threatsNear(cx, cy) {
      if (!this.predators.length) return NONE;
      const px = (cx + 0.5) * SIGHT, py = (cy + 0.5) * SIGHT;
      return this.predators.filter(p => {
        const far = p.kind.scareBurst + p.kind.length / 2 + SIGHT;
        const dx = this.across(px - p.x), dy = this.down(py - p.y);
        return dx * dx + dy * dy < far * far;
      });
    }

    move(dt) {
      const { x, y, vx, vy, ax, ay, pace, energy, width, height, count: n } = this;
      const { cruise, slowest, burst, burstTime, restTime } = this.tuning;
      const min = cruise * slowest, max = cruise * burst;
      // Quick to accelerate, slow to glide back down.
      const kick = Math.min(1, dt * 5), glide = Math.min(1, dt * 1.3);
      const drain = dt / burstTime, rest = dt / restTime;
      for (let i = 0; i < n; i++) {
        let vxi = vx[i] + ax[i] * dt, vyi = vy[i] + ay[i] * dt;
        const speed = Math.sqrt(vxi * vxi + vyi * vyi) || 1e-6;
        const goal = pace[i] * cruise;
        let want = speed + (goal - speed) * (goal > speed ? kick : glide);
        want = want < min ? min : want > max ? max : want;
        vxi *= want / speed; vyi *= want / speed;
        vx[i] = vxi; vy[i] = vyi;
        const e = energy[i];
        if (e > 1) energy[i] = e - drain > 1 ? e - drain : 0;
        else energy[i] = Math.min(1, e + rest);
        x[i] = wrap(x[i] + vxi * dt, width);
        y[i] = wrap(y[i] + vyi * dt, height);
      }
    }
  }

  function wrap(v, size) {
    if (v >= 0 && v < size) return v;
    return ((v % size) + size) % size;
  }

  if (typeof module !== 'undefined') module.exports = { School, SIGHT };
  else root.School = School;
})(globalThis);
