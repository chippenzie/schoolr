// Predators: big hunters that cruise slowly and catch fish in short bursts. No DOM in here.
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
      gulp: 13,          // and others this close go down with it,
      bite: 1,           // up to this many in all
      chew: 1.5,         // seconds before it can bite again
      hungerTime: 90,    // seconds from full to starving
      energyTime: 180,   // seconds from lively to exhausted
      mealHunger: 0.25,  // what one fish is worth
      mealEnergy: 0.12,
      peckish: 0.35,     // starts hunting above this hunger
      full: 0.1,         // and stops below this
      scare: 45,         // fish keep this far away when it is just cruising
      scareBurst: 110,   // and flee from this far when it attacks
      eats: [],          // other predators it will hunt
    },
    orca: {
      name: 'Orca',
      length: 150,
      cruise: 0.5,
      burst: 2.6,
      weakBurst: 1.7,
      burstTime: 3,
      restTime: 5,
      turn: 1.6,
      burstTurn: 2.8,
      sight: 1200,
      strike: 220,
      mouth: 15,
      gulp: 28,
      bite: 5,
      chew: 2,
      hungerTime: 90,
      energyTime: 180,
      mealHunger: 0.1,   // per fish; a bigger animal needs more of them
      mealEnergy: 0.05,
      peckish: 0.35,
      full: 0.1,
      scare: 55,
      scareBurst: 130,
      eats: ['hammerhead'],
      company: 1000,     // joins its own kind within this distance, and follows their leader
      calmTurn: 0.5,     // turns this gently when not after anything
      herds: true,       // teams up with others nearby; see pod.js
      desperate: 0.75,   // hunts other predators above this hunger
      quarrySight: 600,  // when they are this close
      quarryHunger: 0.7, // what one of them is worth
      quarryEnergy: 0.5,
    },
  };

  const DREAD = 260;     // predators flee from one that wants to eat them within this distance

  const BESIDE = 650;    // closer than this counts as swimming together; spans a V of five or so

  class Predator {
    constructor(kind, x, y, heading = Math.random() * TAU) {
      this.species = kind;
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
      this.eaten = 0;                // fish
      this.predatorsEaten = 0;
      this.active = false;           // going after something right now
      this.course = heading;         // direction it keeps to when there is nothing to chase
      this.leader = null;            // the one of its own kind it follows
      this.rank = 0;
      this.hungryFollower = false;
      this.aim = null;               // where the school it is heading for was last
      this.beside = 0;               // how many of its own kind are swimming with it
      this.pod = null;               // the team it is herding with
      this.solo = 0;                 // seconds before it will team up again
      this.dead = false;             // eaten by another predator
      this.bend = 0;                 // how curved the body is; positive toward +heading
      this.swim = Math.random() * TAU; // tail beat, for drawing
    }

    get bursting() { return this.stamina > 1; }

    // For showing to people. Only for kinds that live in groups.
    get doing() {
      if (!this.kind.company) return '';
      if (!this.active && this.beside && !this.leader) return `Herding, leading ${this.beside} other${this.beside === 1 ? '' : 's'}`;
      const others = this.pod ? this.pod.members.length - 1 : this.beside;
      const together = others ? ` with ${others} other${others === 1 ? '' : 's'}` : '';
      if (this.active) return 'Hunting' + together;
      return others ? 'Herding' + together : 'Swimming alone';
    }

    // Falls as energy runs down and as hunger rises.
    get topSpeed() {
      const { burst, weakBurst } = this.kind;
      return weakBurst + (burst - weakBurst) * (this.energy + 1 - this.hunger) / 2;
    }

    // Is it hungry enough to go after this other predator?
    wants(other) {
      return !other.dead && this.hunger > this.kind.desperate && this.kind.eats.includes(other.species);
    }

    // `ocean` is the School, with its grid freshly sorted.
    // `taken` lists fish other predators caught in this same step.
    // Returns the indices of the fish caught in this step.
    step(ocean, dt, taken) {
      const K = this.kind;
      this.hunger = Math.min(1, this.hunger + dt / K.hungerTime);
      this.energy = Math.max(0, this.energy - dt / K.energyTime);
      this.chewing = Math.max(0, this.chewing - dt);
      if (this.hunger > K.peckish) this.hunting = true;
      else if (this.hunger < K.full) this.hunting = false;

      const hx = Math.cos(this.heading), hy = Math.sin(this.heading);
      const mouthX = this.x + hx * K.length * 0.46, mouthY = this.y + hy * K.length * 0.46;
      const plan = this.pod ? this.pod.plan(this) : null;
      const alone = !plan || plan.charge; // free to go for fish
      const prey = alone && this.hunting && !this.chewing ? this.pickPrey(ocean, mouthX, mouthY, hx, hy, taken) : null;

      const quarry = !plan && this.hunting && !this.chewing ? this.pickQuarry(ocean, mouthX, mouthY) : null;
      const danger = this.findDanger(ocean);

      let caught = [];
      if (quarry && quarry.dist < K.mouth) {
        quarry.predator.dead = true;
        this.predatorsEaten++;
        this.swallow(K.quarryHunger, K.quarryEnergy);
      } else if (prey && prey.dist < K.mouth) {
        caught = this.gulp(ocean, mouthX, mouthY, prey.index, taken);
        this.eaten += caught.length;
        this.swallow(K.mealHunger * caught.length, K.mealEnergy * caught.length);
      }

      let goX = 0, goY = 0, pace = 1, calm = false;
      if (K.company) this.findLeader(ocean);
      if (this.chewing !== K.chew) this.active = !!(plan || quarry || prey);
      if (danger) {
        goX = -danger.dx; goY = -danger.dy;
        if (this.stamina === 1) this.stamina = 2;
      } else if (this.chewing === K.chew) { // just caught something: carry straight on
        goX = hx; goY = hy;
      } else if (plan && !(plan.charge && prey && prey.dist < 60)) {
        goX = plan.x; goY = plan.y;
        if (plan.charge) this.pounce(goX, goY, hx, hy, true);
      } else if (quarry && !(prey && prey.dist * 3 < quarry.dist)) { // unless fish are far easier
        const q = quarry.predator, speed = q.speed * ocean.tuning.cruise;
        const lead = Math.min(0.6, quarry.dist / (this.speed * ocean.tuning.cruise));
        goX = quarry.dx + Math.cos(q.heading) * speed * lead;
        goY = quarry.dy + Math.sin(q.heading) * speed * lead;
        this.pounce(goX, goY, hx, hy, quarry.dist < K.strike);
      } else if (prey) {
        this.target = ocean.seed[prey.index];
        const lead = Math.min(0.4, prey.dist / (this.speed * ocean.tuning.cruise));
        goX = prey.dx + ocean.vx[prey.index] * lead;
        goY = prey.dy + ocean.vy[prey.index] * lead;
        this.pounce(goX, goY, hx, hy, true);
      } else {
        this.target = -1;
        if (this.leader) { // go wherever she goes
          const place = this.followLeader(ocean);
          goX = place.x; goY = place.y;
          pace = 1 + Math.max(-0.4, Math.min(0.6, place.ahead / 200));
          this.active = this.leader.active;
          calm = true;
        } else {
          // A leader also looks for food when only her followers are hungry.
          const school = this.hunting || this.hungryFollower ? this.findSchool(ocean) : null;
          if (school) {
            goX = school.dx; goY = school.dy;
            this.active = true;
          } else {
            // Nothing to chase. Loners meander; those with company hold a course that hardly bends.
            if (K.company) this.course += Math.sin(ocean.time * 0.11 + this.course) * 0.02 * dt;
            const way = K.company ? this.course : this.heading + Math.sin(ocean.time * 0.35 + this.swim * 0.05) * 0.6;
            goX = Math.cos(way); goY = Math.sin(way);
          }
          calm = !!K.company;
        }
      }
      // Wherever it ends up pointing after a chase is its next course.
      if (!calm || this.active) this.course = this.heading;
      // Give other predators room.
      const gl = Math.hypot(goX, goY) || 1;
      goX /= gl; goY /= gl;
      for (const other of ocean.predators) {
        if (other === this || other.dead || this.wants(other)) continue;
        const dx = ocean.across(this.x - other.x), dy = ocean.down(this.y - other.y);
        const d = Math.hypot(dx, dy) || 1, room = K.length * (K.company && other.species === this.species ? 0.8 : 1.3);
        if (d < room) { goX += dx / d * 2 * (1 - d / room); goY += dy / d * 2 * (1 - d / room); }
      }

      let turn = Math.atan2(goY, goX) - this.heading;
      turn -= TAU * Math.round(turn / TAU);
      const most = (this.bursting ? K.burstTurn : calm ? K.calmTurn : K.turn) * dt;
      turn = Math.max(-most, Math.min(most, turn * Math.min(1, dt * 6)));
      this.heading += turn;

      const want = this.bursting ? this.topSpeed : plan ? plan.speed : K.cruise * pace;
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

    swallow(hunger, energy) {
      this.hunger = Math.max(0, this.hunger - hunger);
      this.energy = Math.min(1, this.energy + energy);
      this.chewing = this.kind.chew;
      this.target = -1;
      if (this.bursting) this.stamina -= 1; // keeps what is left of the burst
    }

    // Start a burst, if rested, close enough and roughly facing the right way.
    pounce(goX, goY, hx, hy, close) {
      const facing = (goX * hx + goY * hy) / (Math.hypot(goX, goY) || 1);
      if (close && this.stamina === 1 && facing > 0.8) this.stamina = 2;
    }

    // The nearest predator it would eat, measured from its mouth to the other's body.
    pickQuarry(ocean, mx, my) {
      let dist = this.kind.quarrySight, out = null;
      for (const other of ocean.predators) {
        if (other === this || !this.wants(other)) continue;
        const hx = Math.cos(other.heading), hy = Math.sin(other.heading), half = other.kind.length / 2;
        let dx = ocean.across(other.x - mx), dy = ocean.down(other.y - my);
        const along = Math.max(-half, Math.min(half, -(dx * hx + dy * hy)));
        dx += hx * along; dy += hy * along;
        const d = Math.hypot(dx, dy);
        if (d < dist) { dist = d; out = { predator: other, dx, dy, dist: d }; }
      }
      return out;
    }

    // The one to follow: whichever nearby has been in the ocean longest. That never changes
    // while they are together, and no two can end up following each other. Null if it is this one.
    findLeader(ocean) {
      let leader = null, rank = 0, older = true;
      this.beside = 0;
      this.hungryFollower = false;
      for (const other of ocean.predators) {
        if (other === this) { older = false; continue; }
        if (other.dead || other.species !== this.species) continue;
        const d = Math.hypot(ocean.across(other.x - this.x), ocean.down(other.y - this.y));
        if (d > this.kind.company) continue;
        if (d < BESIDE) this.beside++;
        if (!older) this.hungryFollower ||= other.hunting;
        else if (leader) rank++;
        else leader = other;
      }
      this.leader = leader;
      this.rank = rank; // place in line behind the leader
    }

    // The way to this one's place in the V behind its leader, and how far ahead that is.
    followLeader(ocean) {
      const { leader, rank } = this, L = this.kind.length;
      const hx = Math.cos(leader.heading), hy = Math.sin(leader.heading);
      const row = (rank >> 1) + 1, back = row * L * 0.75, side = (rank & 1 ? -1 : 1) * row * L * 0.95;
      const dx = ocean.across(leader.x - hx * back - hy * side - this.x);
      const dy = ocean.down(leader.y - hy * back + hx * side - this.y);
      const d = Math.hypot(dx, dy) || 1, pull = 1.5 * Math.min(1, d / 250) / d;
      return { x: hx + dx * pull, y: hy + dy * pull, ahead: dx * hx + dy * hy };
    }

    // The way to the nearest predator that is after this one, if any is close.
    findDanger(ocean) {
      let dist = DREAD, out = null;
      for (const other of ocean.predators) {
        if (other === this || other.dead || !other.wants(this)) continue;
        const dx = ocean.across(other.x - this.x), dy = ocean.down(other.y - this.y), d = Math.hypot(dx, dy);
        if (d < dist) { dist = d; out = { dx, dy }; }
      }
      return out;
    }

    // The fish caught along with `first`: the nearest to the mouth, as many as fit in one bite.
    gulp(ocean, mx, my, first, taken) {
      const { gulp, bite } = this.kind;
      if (bite === 1) return [first];
      const near = [];
      ocean.eachFish(mx, my, gulp, (i, dx, dy, d2) => { if (!taken.includes(i)) near.push([d2, i]); });
      return near.sort((a, b) => a[0] - b[0]).slice(0, bite).map(n => n[1]);
    }

    // The easiest fish within striking distance of the mouth: near, and preferably ahead.
    // Sticks with the one it is already chasing unless another is clearly easier.
    pickPrey(ocean, mx, my, hx, hy, taken) {
      const { strike, mouth } = this.kind;
      let best = Infinity, index = -1, bx = 0, by = 0, dist = 0;
      ocean.eachFish(mx, my, strike, (i, dx, dy, d2) => {
        if (taken.includes(i)) return;
        const d = Math.sqrt(d2);
        let cost = d * 1.7 - 0.7 * (dx * hx + dy * hy);
        if (ocean.seed[i] === this.target) cost -= 25;
        if (d < mouth) cost -= 1000;
        if (cost < best) { best = cost; index = i; bx = dx; by = dy; dist = d; }
      });
      return index < 0 ? null : { index, dx: bx, dy: by, dist };
    }

    // Way to the most tempting patch of fish in sight.
    findSchool(ocean) {
      const { blocks } = ocean;
      let best = 0, out = null, aim = null;
      for (let b = 0; b < blocks.length; b += 5) {
        if (!blocks[b]) continue;
        const dx = ocean.across(blocks[b + 1] - this.x), dy = ocean.down(blocks[b + 2] - this.y);
        const d = Math.hypot(dx, dy);
        let score = Math.sqrt(blocks[b]) / (d + 100);
        // Stick with the school it was already heading for, rather than dither between two.
        if (this.aim && Math.hypot(ocean.across(blocks[b + 1] - this.aim.x), ocean.down(blocks[b + 2] - this.aim.y)) < 200) score *= 1.6;
        if (d < this.kind.sight && score > best) {
          best = score;
          const lead = Math.min(2, d / ocean.tuning.cruise);
          aim = { x: blocks[b + 1], y: blocks[b + 2] };
          out = { dx: dx + blocks[b + 3] * lead, dy: dy + blocks[b + 4] * lead };
        }
      }
      this.aim = aim;
      return out;
    }
  }

  if (typeof module !== 'undefined') module.exports = { Predator, SPECIES };
  else root.Predator = Predator;
})(globalThis);
