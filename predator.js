// Predators: big, slow hunters that catch one fish at a time. No DOM in here.
(function (root) {
  'use strict';

  const TAU = Math.PI * 2;
  const HEAD = 0.42;     // how far ahead of the middle the head is, in body lengths
  const MAX_BEND = 0.9;  // most the body curves, head to tail, in radians

  // One entry per species. Speeds are multiples of the fish's cruising speed.
  const SPECIES = {
    hammerhead: {
      name: 'Hammerhead',
      length: 100,       // world units; a fish is about 9
      cruise: 0.5,       // slower than its prey, even a school that is idling
      burst: 2.6,        // as fast as a bursting fish, but only when fed and full of energy
      weakBurst: 1.7,    // burst speed when starving and exhausted
      burstTime: 2.6,    // seconds
      restTime: 5,       // seconds between bursts
      turn: 1.8,         // radians per second
      burstTurn: 3,
      sight: 1200,       // notices schools from this far
      strike: 200,       // goes for a single fish from this far
      mouth: 13,         // a fish this close to the mouth is caught
      chew: 1.5,         // seconds before it can bite again
      hungerTime: 90,    // seconds from full to starving
      energyTime: 180,   // seconds from lively to exhausted
      mealHunger: 0.25,  // what one fish is worth
      mealEnergy: 0.12,
      peckish: 0.35,     // starts hunting above this hunger
      full: 0.1,         // and stops below this
      scare: 45,         // fish keep this far away when it is just cruising
      scareBurst: 110,   // and flee from this far when it attacks
    },
  };

  class Predator {
    constructor(kind, x, y, heading = Math.random() * TAU) {
      this.kind = SPECIES[kind];
      this.x = x; this.y = y;
      this.heading = heading;
      this.speed = this.kind.cruise; // multiple of fish cruise, like everything in SPECIES
      this.energy = 0.9;             // 0 exhausted, 1 lively
      this.hunger = 0.5;             // 0 full, 1 starving
      this.stamina = 1;              // 0..1 resting, 1..2 mid-burst, running down to 1
      this.hunting = true;
      this.chewing = 0;              // seconds left
      this.target = -1;              // seed of the fish being chased
      this.eaten = 0;
      this.bend = 0;                 // how curved the body is; positive toward +heading
      this.swim = Math.random() * TAU; // tail beat, for drawing
    }

    get bursting() { return this.stamina > 1; }

    // Falls as energy runs down and as hunger rises.
    get topSpeed() {
      const { burst, weakBurst } = this.kind;
      return weakBurst + (burst - weakBurst) * (this.energy + 1 - this.hunger) / 2;
    }

    // `ocean` is the School, with its grid freshly sorted.
    // `taken` lists fish other predators caught in this same step.
    // Returns the index of the fish caught in this step, or -1.
    step(ocean, dt, taken) {
      const K = this.kind;
      this.hunger = Math.min(1, this.hunger + dt / K.hungerTime);
      this.energy = Math.max(0, this.energy - dt / K.energyTime);
      this.chewing = Math.max(0, this.chewing - dt);
      if (this.hunger > K.peckish) this.hunting = true;
      else if (this.hunger < K.full) this.hunting = false;

      const hx = Math.cos(this.heading), hy = Math.sin(this.heading);
      const mouthX = this.x + hx * K.length * 0.46, mouthY = this.y + hy * K.length * 0.46;
      const prey = this.hunting && !this.chewing ? this.pickPrey(ocean, mouthX, mouthY, hx, hy, taken) : null;

      let caught = -1;
      if (prey && prey.dist < K.mouth) {
        caught = prey.index;
        this.eaten++;
        this.hunger = Math.max(0, this.hunger - K.mealHunger);
        this.energy = Math.min(1, this.energy + K.mealEnergy);
        this.chewing = K.chew;
        this.target = -1;
        if (this.bursting) this.stamina -= 1; // keeps what is left of the burst
      }

      let goX = 0, goY = 0;
      if (caught < 0 && prey) {
        this.target = ocean.seed[prey.index];
        const lead = Math.min(0.4, prey.dist / (this.speed * ocean.tuning.cruise));
        goX = prey.dx + ocean.vx[prey.index] * lead;
        goY = prey.dy + ocean.vy[prey.index] * lead;
        const facing = (goX * hx + goY * hy) / (Math.hypot(goX, goY) || 1);
        if (this.stamina === 1 && facing > 0.8) this.stamina = 2;
      } else {
        this.target = -1;
        const school = this.hunting ? this.findSchool(ocean) : null;
        if (school) { goX = school.dx; goY = school.dy; }
        else { // nothing to chase: meander
          const bend = this.heading + Math.sin(ocean.time * 0.35 + this.swim * 0.05) * 0.6;
          goX = Math.cos(bend); goY = Math.sin(bend);
        }
      }
      // Give other predators room.
      const gl = Math.hypot(goX, goY) || 1;
      goX /= gl; goY /= gl;
      for (const other of ocean.predators) {
        if (other === this) continue;
        const dx = ocean.across(this.x - other.x), dy = ocean.down(this.y - other.y);
        const d = Math.hypot(dx, dy) || 1, room = K.length * 1.3;
        if (d < room) { goX += dx / d * 2 * (1 - d / room); goY += dy / d * 2 * (1 - d / room); }
      }

      let turn = Math.atan2(goY, goX) - this.heading;
      turn -= TAU * Math.round(turn / TAU);
      const most = (this.bursting ? K.burstTurn : K.turn) * dt;
      turn = Math.max(-most, Math.min(most, turn * Math.min(1, dt * 6)));
      this.heading += turn;

      const want = this.bursting ? this.topSpeed : K.cruise;
      this.speed += (want - this.speed) * Math.min(1, dt * (want > this.speed ? 5 : 1.5));
      if (this.bursting) {
        this.stamina -= dt / K.burstTime;
        if (this.stamina <= 1) this.stamina = 0;
      } else this.stamina = Math.min(1, this.stamina + dt / K.restTime);

      // Turn about the head: it only ever moves forward, and the rest of the body swings in behind.
      const head = K.length * HEAD, go = this.speed * ocean.tuning.cruise * dt;
      const nx = Math.cos(this.heading), ny = Math.sin(this.heading);
      this.x = ocean.wrapX(this.x + (hx - nx) * head + nx * go);
      this.y = ocean.wrapY(this.y + (hy - ny) * head + ny * go);
      // The body lies along the path the head took, as far as a shark can bend.
      const curve = go > 0 ? turn * K.length / go : 0;
      this.bend += (Math.max(-MAX_BEND, Math.min(MAX_BEND, curve)) - this.bend) * Math.min(1, dt * 4);
      this.swim += dt * (2 + 4 * this.speed);
      return caught;
    }

    // The easiest fish within striking distance of the mouth: near, and preferably ahead.
    // Sticks with the one it is already chasing unless another is clearly easier.
    pickPrey(ocean, mx, my, hx, hy, taken) {
      const { x, y, seed, cellStart, cols, rows, cellSize } = ocean;
      const { strike, mouth } = this.kind, reach = Math.ceil(strike / cellSize);
      const cx = Math.floor(mx / cellSize), cy = Math.floor(my / cellSize);
      let best = Infinity, index = -1, bx = 0, by = 0, dist = 0;
      for (let gy = cy - reach; gy <= cy + reach; gy++) for (let gx = cx - reach; gx <= cx + reach; gx++) {
        const c = ((gy % rows) + rows) % rows * cols + ((gx % cols) + cols) % cols;
        for (let i = cellStart[c]; i < cellStart[c + 1]; i++) {
          const dx = ocean.across(x[i] - mx), dy = ocean.down(y[i] - my), d2 = dx * dx + dy * dy;
          if (d2 > strike * strike || taken.includes(i)) continue;
          const d = Math.sqrt(d2);
          let cost = d * 1.7 - 0.7 * (dx * hx + dy * hy);
          if (seed[i] === this.target) cost -= 25;
          if (d < mouth) cost -= 1000;
          if (cost < best) { best = cost; index = i; bx = dx; by = dy; dist = d; }
        }
      }
      return index < 0 ? null : { index, dx: bx, dy: by, dist };
    }

    // Way to the most tempting patch of fish in sight.
    findSchool(ocean) {
      const { blocks } = ocean;
      let best = 0, out = null;
      for (let b = 0; b < blocks.length; b += 5) {
        if (!blocks[b]) continue;
        const dx = ocean.across(blocks[b + 1] - this.x), dy = ocean.down(blocks[b + 2] - this.y);
        const d = Math.hypot(dx, dy), score = Math.sqrt(blocks[b]) / (d + 100);
        if (d < this.kind.sight && score > best) {
          best = score;
          const lead = Math.min(2, d / ocean.tuning.cruise);
          out = { dx: dx + blocks[b + 3] * lead, dy: dy + blocks[b + 4] * lead };
        }
      }
      return out;
    }
  }

  if (typeof module !== 'undefined') module.exports = { Predator, SPECIES };
  else root.Predator = Predator;
})(globalThis);
