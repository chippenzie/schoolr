// Run with: node bench.js   (60 fps leaves 16.7 ms per frame)
const { School } = require('./sim.js');
for (const n of [10000, 50000, 100000]) for (const groups of [1, 4, 8]) {
  const s = new School(4096, 2560, n);
  s.groups = groups;
  for (let i = 0; i < n; i++) s.add(Math.random() * s.width, Math.random() * s.height);
  for (let i = 0; i < 150; i++) s.step(1 / 60);
  const t = performance.now();
  for (let i = 0; i < 40; i++) s.step(1 / 60);
  console.log(`${n} fish, groups=${groups}: ${((performance.now() - t) / 40).toFixed(1)} ms/step`);
}
