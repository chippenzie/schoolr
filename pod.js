// Pods: predators of a kind that `herds`, working together. They circle a school until it
// packs into a tight ball, then take turns charging through it while the rest hold the ring.
(function (root) {
  'use strict';

  const TAU = Math.PI * 2;

  const POD = {
    range: 700,        // this close together, they team up
    most: 6,           // members per pod
    sight: 1200,       // how far off a school may be
    fewest: 40,        // schools worth herding: at least this many fish,
    widest: 260,       // and no wider than they can get around (radius)
    speed: 1.15,       // while herding, as a multiple of fish cruise: faster than a relaxed school
    margin: 75,        // gap between the ball and the ring
    packed: 32,        // area per fish in a tight ball
    gather: 5,         // seconds of circling to pack the ball
    pause: 0.8,        // seconds between charges
    chargeTime: 5,     // give up on a charge after this long
    patience: 45,      // give up on the school after this long without a catch,
    sulk: 10,          // and hunt alone for a while
  };

  class Pod {
    constructor(members, school) {
      this.members = members;
      for (const m of members) m.pod = this;
      this.x = school.cx; this.y = school.cy; // middle of the ball
      this.vx = 0; this.vy = 0;
      this.radius = school.radius;
      this.count = school.n;
      this.spin = Math.random() < 0.5 ? 1 : -1;
      this.grip = 0;          // 0 = school roams free, 1 = packed into a ball
      this.charger = null;
      this.charging = 0;      // seconds into the charge
      this.wait = 0;
      this.sinceCatch = 0;
      this.over = false;
    }

    // Radius of the ball when tightly packed.
    get tight() { return Math.sqrt(this.count * POD.packed / Math.PI); }
    get ring() { return Math.max(this.radius + POD.margin, this.members.length * 130 / TAU); }

    disband(sulk = 0) {
      this.over = true;
      for (const m of this.members) { m.pod = null; m.solo = sulk; }
    }

    update(ocean, dt) {
      this.members = this.members.filter(m => !m.dead);
      this.sinceCatch += dt;
      if (this.sinceCatch > POD.patience) return this.disband(POD.sulk);
      // Members that have had enough keep circling until everyone is fed.
      if (this.members.length < 2 || !this.members.some(m => m.hunting)) return this.disband();
      if (!this.watchSchool(ocean, dt)) return this.disband();

      let inPlace = 0;
      for (const m of this.members) {
        m.podX = ocean.across(m.x - this.x); m.podY = ocean.down(m.y - this.y);
        m.podAngle = Math.atan2(m.podY, m.podX);
        if (Math.hypot(m.podX, m.podY) < this.ring + 90) inPlace++;
      }
      const hold = inPlace / this.members.length;
      this.grip = Math.max(0, Math.min(1, this.grip + (inPlace >= 2 ? hold : -1) * dt / POD.gather));

      if (this.charger) {
        this.charging += dt;
        const c = this.charger;
        if (c.dead || c.chewing || this.charging > POD.chargeTime) {
          if (c.chewing) this.sinceCatch = 0;
          this.charger = null;
          this.wait = POD.pause;
        }
      } else if ((this.wait -= dt) <= 0 && this.grip > 0.95 && this.radius < this.tight * 1.6) {
        // Hungriest first. A meal makes it less hungry, so the turn passes on.
        const ready = this.members.filter(m => m.hunting && !m.chewing && m.stamina === 1);
        this.charger = ready.sort((a, b) => b.hunger - a.hunger)[0] || null;
        this.charging = 0;
      }
    }

    // Finds the ball again: the fish in and just around where it was.
    watchSchool(ocean, dt) {
      const reach = this.radius + 60;
      let n = 0, sx = 0, sy = 0, sq = 0, svx = 0, svy = 0;
      ocean.eachFish(this.x, this.y, reach, (i, dx, dy, d2) => {
        n++; sx += dx; sy += dy; sq += d2; svx += ocean.vx[i]; svy += ocean.vy[i];
      });
      this.count = n;
      if (n < POD.fewest / 2) return false;
      const mx = sx / n, my = sy / n, ease = Math.min(1, dt * 4);
      this.vx = svx / n; this.vy = svy / n;
      this.x = ocean.wrapX(this.x + mx * ease + this.vx * dt);
      this.y = ocean.wrapY(this.y + my * ease + this.vy * dt);
      const radius = Math.sqrt(2 * Math.max(0, sq / n - mx * mx - my * my));
      this.radius += (radius - this.radius) * ease;
      return this.radius < POD.widest * 1.3;
    }

    // Where a member should head, and how fast.
    plan(m) {
      if (m === this.charger) return { x: -m.podX, y: -m.podY, speed: POD.speed, charge: true };
      const others = this.members.filter(o => o !== m && o !== this.charger);
      // Keep even gaps: hurry if the one in front is far off, ease up if it is close.
      let gap = TAU;
      for (const o of others) {
        const ahead = (((o.podAngle - m.podAngle) * this.spin) % TAU + TAU) % TAU;
        gap = Math.min(gap, ahead);
      }
      const even = TAU / (others.length + 1);
      const hurry = Math.max(-0.35, Math.min(0.35, (gap - even) * 0.4));
      const a = m.podAngle + this.spin * 0.55, r = this.ring;
      return {
        x: Math.cos(a) * r - m.podX + this.vx * 0.5,
        y: Math.sin(a) * r - m.podY + this.vy * 0.5,
        speed: POD.speed * (1 + hurry), charge: false,
      };
    }
  }

  // Team up those that are close together, then run every pod.
  function updatePods(ocean, dt) {
    const free = [];
    for (const p of ocean.predators) {
      if (!p.kind.herds) continue;
      p.solo = Math.max(0, p.solo - dt);
      if (!p.pod && !p.dead && p.hunting && !p.solo) free.push(p);
    }
    const near = (a, b) => Math.hypot(ocean.across(a.x - b.x), ocean.down(a.y - b.y)) < POD.range;
    for (const p of free) {
      if (p.pod) continue;
      const pod = ocean.pods.find(q => q.members.length < POD.most && q.members[0].species === p.species && near(p, q));
      if (pod) { pod.members.push(p); p.pod = pod; continue; }
      const team = [p, ...free.filter(q => q !== p && !q.pod && q.species === p.species && near(p, q))].slice(0, POD.most);
      if (team.length < 2) continue;
      const school = pickSchool(ocean, p);
      if (school) ocean.pods.push(new Pod(team, school));
    }
    for (const pod of ocean.pods) pod.update(ocean, dt);
    ocean.pods = ocean.pods.filter(p => !p.over);
  }

  function pickSchool(ocean, p) {
    let best = 0, out = null;
    for (const s of ocean.schools) {
      if (s.n < POD.fewest || s.radius > POD.widest) continue;
      if (ocean.pods.some(q => Math.hypot(ocean.across(q.x - s.cx), ocean.down(q.y - s.cy)) < q.ring + s.radius)) continue;
      const d = Math.hypot(ocean.across(s.cx - p.x), ocean.down(s.cy - p.y)), score = Math.sqrt(s.n) / (d + 200);
      if (d < POD.sight && score > best) { best = score; out = s; }
    }
    return out;
  }

  const api = { Pod, POD, updatePods };
  if (typeof module !== 'undefined') module.exports = api;
  else Object.assign(root, api);
})(globalThis);
