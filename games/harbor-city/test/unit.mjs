// Pure checks on the generated city: no browser needed.
// Usage: node test/unit.mjs

import assert from 'node:assert/strict';
import { generateCity, HALF, roadAt, blockCentre, onLand, onRoad, route, lanePoint, nearestNode, BLOCKS } from '../src/world/city.js';
import { rng, rayBox, raySphere, formatClock, formatMoney, pointSegDist } from '../src/core/math.js';
import { GRID, HARBOR, CARS, WEAPONS, WANTED, QUALITY } from '../src/config.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`PASS  ${name}`); }
  catch (err) { failed++; console.log(`FAIL  ${name}\n      ${err.message}`); }
}

const city = generateCity();
const { graph } = city;

test('one block per grid cell', () => {
  assert.equal(city.blocks.length, BLOCKS * BLOCKS);
});

test('every block has buildings, or is a park or plaza', () => {
  for (const b of city.blocks) {
    assert.ok(b.buildings.length > 0 || b.kind === 'park', `${b.kind} at ${b.c},${b.r}`);
  }
});

test('no two buildings overlap', () => {
  const list = city.buildings;
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      const overlap = Math.abs(a.x - b.x) < (a.w + b.w) / 2 - 0.01 && Math.abs(a.z - b.z) < (a.d + b.d) / 2 - 0.01;
      assert.ok(!overlap, `${i} and ${j}`);
    }
  }
});

test('city buildings stay inside their block', () => {
  for (const b of city.buildings) {
    if (!b.block) continue;
    const half = GRID.block / 2 - GRID.sidewalk;
    assert.ok(Math.abs(b.x - b.block.cx) + b.w / 2 <= half + 0.01, `x in block ${b.block.c},${b.block.r}`);
    assert.ok(Math.abs(b.z - b.block.cz) + b.d / 2 <= half + 0.01, `z in block ${b.block.c},${b.block.r}`);
  }
});

test('no building stands on a road', () => {
  for (const b of city.buildings) {
    assert.ok(!onRoad(b.x, b.z), `building at ${b.x},${b.z}`);
    assert.ok(onLand(b.x, b.z), `building in the water at ${b.x},${b.z}`);
  }
});

test('road centres are roads and block centres are not', () => {
  assert.ok(onRoad(roadAt(3), roadAt(3) + 30));
  assert.ok(!onRoad(blockCentre(3), blockCentre(3)));
  assert.ok(!onRoad(blockCentre(3) - 30, blockCentre(3) + 4));   // on the pavement
});

test('the harbor is water, the island and the bridge are land', () => {
  assert.ok(!onLand(200, SHORE_SOUTH() + 30));
  assert.ok(onLand(0, SHORE_SOUTH() + 20));                       // on the bridge
  assert.ok(onLand(HARBOR.loopMaxX, HARBOR.loopMaxZ));            // on the island
  assert.ok(!onLand(HARBOR.islandMaxX + 20, 450));                // off the island
});

function SHORE_SOUTH() { return HALF + GRID.quay; }

test('the road graph is connected', () => {
  const seen = new Set([0]);
  const queue = [0];
  while (queue.length) {
    const n = queue.pop();
    for (const eid of graph.nodes[n].links) {
      const e = graph.edges[eid];
      const next = e.a === n ? e.b : e.a;
      if (!seen.has(next)) { seen.add(next); queue.push(next); }
    }
  }
  assert.equal(seen.size, graph.nodes.length);
});

test('a route crosses the bridge to the island', () => {
  const from = { x: roadAt(0), z: roadAt(0) };
  const to = { x: HARBOR.loopMaxX, z: HARBOR.loopMinZ };
  const path = route(graph, from, to);
  assert.ok(path.length > 4);
  assert.equal(path[path.length - 1], nearestNode(graph, to.x, to.z));
  for (let i = 1; i < path.length; i++) {
    assert.ok(graph.nodes[path[i - 1]].links.some((eid) => {
      const e = graph.edges[eid];
      return (e.a === path[i - 1] && e.b === path[i]) || (e.b === path[i - 1] && e.a === path[i]);
    }), 'consecutive nodes are linked');
  }
});

test('a route across town is no longer than a sensible detour', () => {
  const from = { x: roadAt(0), z: roadAt(0) };
  const to = { x: roadAt(BLOCKS), z: roadAt(BLOCKS) };
  const path = route(graph, from, to);
  let len = 0;
  for (let i = 1; i < path.length; i++) {
    len += Math.hypot(graph.nodes[path[i]].x - graph.nodes[path[i - 1]].x, graph.nodes[path[i]].z - graph.nodes[path[i - 1]].z);
  }
  const straight = Math.hypot(to.x - from.x, to.z - from.z);
  assert.ok(len >= straight - 0.01);
  assert.ok(len <= straight * 2, `route is ${len} for ${straight}`);
});

test('lane points keep to the right of the direction of travel', () => {
  const e = graph.edges.find((x) => x.axis === 'x' && !x.bridge);
  const a = graph.nodes[e.a], b = graph.nodes[e.b];
  const p = lanePoint(graph, e, e.a, e.len / 2);
  const dx = Math.sign(b.x - a.x), dz = Math.sign(b.z - a.z);
  // Right of +x (east) is +z (south); right of -z (north) is +x (east).
  if (dx > 0) assert.ok(p.z > a.z, 'eastbound lane is south of the centreline');
  if (dx < 0) assert.ok(p.z < a.z, 'westbound lane is north of the centreline');
  const e2 = graph.edges.find((x) => x.axis === 'z' && !x.bridge);
  const p2 = lanePoint(graph, e2, e2.a, e2.len / 2);
  const dz2 = Math.sign(graph.nodes[e2.b].z - graph.nodes[e2.a].z);
  if (dz2 > 0) assert.ok(p2.x < graph.nodes[e2.a].x, 'southbound lane is west of the centreline');
  if (dz2 < 0) assert.ok(p2.x > graph.nodes[e2.a].x, 'northbound lane is east of the centreline');
});

test('named places are on land and clear of buildings', () => {
  for (const [name, p] of Object.entries(city.pois)) {
    assert.ok(onLand(p.x, p.z), `${name} is in the water`);
    for (const b of city.buildings) {
      const inside = p.x > b.x - b.w / 2 - 0.3 && p.x < b.x + b.w / 2 + 0.3 && p.z > b.z - b.d / 2 - 0.3 && p.z < b.z + b.d / 2 + 0.3;
      assert.ok(!inside, `${name} is inside a building`);
    }
  }
});

test('the mission points are far enough apart to be a drive', () => {
  const { depot, pickup, drop } = city.pois;
  assert.ok(Math.hypot(depot.x - pickup.x, depot.z - pickup.z) > 100);
  assert.ok(Math.hypot(pickup.x - drop.x, pickup.z - drop.z) > 100);
});

test('the same seed gives the same city', () => {
  const again = generateCity();
  assert.equal(again.buildings.length, city.buildings.length);
  assert.deepEqual(again.buildings[7], city.buildings[7]);
  assert.deepEqual(again.trees[2], city.trees[2]);
});

test('a different seed gives a different city', () => {
  const other = generateCity(999);
  assert.notDeepEqual(other.buildings[7], city.buildings[7]);
});

test('rng is uniform enough to be useful', () => {
  const r = rng(42);
  const buckets = new Array(10).fill(0);
  for (let i = 0; i < 20000; i++) buckets[Math.floor(r() * 10)]++;
  for (const b of buckets) assert.ok(Math.abs(b - 2000) < 200, `bucket ${b}`);
});

test('ray helpers behave', () => {
  const t = rayBox({ x: 0, y: 1, z: -5 }, { x: 0, y: 0, z: 1 }, -2, 0, -1, 2, 10, 1);
  assert.ok(Math.abs(t - 4) < 1e-9);
  assert.equal(rayBox({ x: 0, y: 1, z: -5 }, { x: 0, y: 1, z: 0 }, -2, 0, -1, 2, 10, 1), null);
  const s = raySphere({ x: 0, y: 0, z: -5 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 0 }, 1, 100);
  assert.ok(Math.abs(s - 4) < 1e-9);
  assert.equal(raySphere({ x: 0, y: 0, z: -5 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 0 }, 1, 2), null);
});

test('misc helpers', () => {
  assert.equal(formatClock(9.5), '09:30');
  assert.equal(formatClock(24), '00:00');
  assert.equal(formatMoney(1234567), '$1,234,567');
  assert.ok(Math.abs(pointSegDist(0, 3, -5, 0, 5, 0) - 3) < 1e-9);
});

test('config is consistent', () => {
  assert.equal(WEAPONS.pistol.key, '1');
  assert.equal(WEAPONS.smg.key, '2');
  for (let i = 1; i < WANTED.thresholds.length; i++) assert.ok(WANTED.thresholds[i] > WANTED.thresholds[i - 1]);
  assert.equal(WANTED.thresholds.length, 5);
  assert.equal(WANTED.unitCounts.length, 5);
  for (const [name, c] of Object.entries(CARS)) {
    assert.ok(c.l > c.w, `${name} is longer than it is wide`);
    assert.ok(c.w < GRID.road / 2, `${name} fits a lane`);
  }
  assert.ok(QUALITY.low.traffic < QUALITY.medium.traffic && QUALITY.medium.traffic < QUALITY.high.traffic);
  assert.ok(QUALITY.low.peds < QUALITY.medium.peds && QUALITY.medium.peds < QUALITY.high.peds);
  assert.ok(HARBOR.islandMinZ > HALF + GRID.quay, 'the island is across the water');
});

console.log(`\n${passed} checks passed${failed ? `, ${failed} failed` : ''}`);
process.exitCode = failed ? 1 : 0;
