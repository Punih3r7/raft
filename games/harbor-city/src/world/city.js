// City layout as plain data: blocks, buildings, the road graph, points of
// interest and where the land ends. No three.js and no DOM here, so the unit
// tests can generate a city under Node and assert on it.
//
// Axes: +x is east, +z is south. The harbor is on the south side and the one
// bridge leaves the south road at x = 0 for a docks island.

import { GRID, HARBOR, SEED } from '../config.js';
import { rng, clamp } from '../core/math.js';

const N = GRID.blocks;
const PITCH = GRID.block + GRID.road;

export const HALF = (N * GRID.block + (N + 1) * GRID.road) / 2;
export const roadAt = (i) => -HALF + GRID.road / 2 + i * PITCH;
export const blockCentre = (k) => roadAt(k) + GRID.road / 2 + GRID.block / 2;

// The seawall runs round the city; the quay is deeper on the harbor side.
export const SHORE = {
  west: -HALF - GRID.promenade,
  north: -HALF - GRID.promenade,
  east: HALF + GRID.promenade,
  south: HALF + GRID.quay,
};

// Landmark blocks, addressed as [column, row].
export const LANDMARKS = {
  park: [[2, 2]],
  plaza: [[4, 3]],
  hospital: [6, 1],
  police: [5, 5],
  depot: [2, 5],        // where the mission starts
  drop: [6, 6],         // where the package is delivered
  pickup: [1, 1],
};

// One named block each so the minimap and the mission text can refer to them.
const PALETTES = {
  glass: [0x51657a, 0x3f5568, 0x6a7f8f, 0x2f4257],
  brick: [0x8a5a44, 0x9a6a50, 0x74503f, 0xa37a5e],
  concrete: [0x8d8f93, 0x7b7e84, 0xa0a2a6, 0x6c7078],
  stucco: [0xc9b79a, 0xd4c4a8, 0xb9a78a, 0xcbbfae],
  industrial: [0x5c6068, 0x6b5d4e, 0x4d5a5e],
};

function blockKind(c, r) {
  for (const [name, cells] of Object.entries(LANDMARKS)) {
    if (Array.isArray(cells[0])) {
      if (cells.some(([cc, rr]) => cc === c && rr === r)) return name;
    } else if (cells[0] === c && cells[1] === r) return name;
  }
  return 'city';
}

// Split a square into lots by cutting the longer side, until each lot is small
// enough. Returns rectangles in block-local coordinates centred on the block.
function subdivide(rnd, size, minLot, maxLot) {
  const out = [];
  const stack = [{ x: -size / 2, z: -size / 2, w: size, d: size }];
  while (stack.length) {
    const lot = stack.pop();
    const long = Math.max(lot.w, lot.d);
    if (long <= maxLot && (long <= minLot * 1.6 || rnd() < 0.3)) { out.push(lot); continue; }
    const cut = rnd.range(0.38, 0.62);
    if (lot.w >= lot.d) {
      const a = Math.round(lot.w * cut);
      if (a < minLot || lot.w - a < minLot) { out.push(lot); continue; }
      stack.push({ x: lot.x, z: lot.z, w: a, d: lot.d });
      stack.push({ x: lot.x + a, z: lot.z, w: lot.w - a, d: lot.d });
    } else {
      const a = Math.round(lot.d * cut);
      if (a < minLot || lot.d - a < minLot) { out.push(lot); continue; }
      stack.push({ x: lot.x, z: lot.z, w: lot.w, d: a });
      stack.push({ x: lot.x, z: lot.z + a, w: lot.w, d: lot.d - a });
    }
  }
  return out;
}

// --- road graph --------------------------------------------------------------
// Nodes are junction centres. Edges are road stretches between them. A car
// drives on the right, so each edge has a lane line offset from the centreline.

function buildGraph() {
  const nodes = [];
  const edges = [];
  const id = (i, j) => i * (N + 1) + j;
  for (let i = 0; i <= N; i++) {
    for (let j = 0; j <= N; j++) {
      nodes.push({ id: id(i, j), x: roadAt(i), z: roadAt(j), i, j, links: [], signal: true });
    }
  }
  const link = (a, b, extra = {}) => {
    const na = nodes[a], nb = nodes[b];
    const len = Math.hypot(na.x - nb.x, na.z - nb.z);
    const e = { id: edges.length, a, b, len, ...extra };
    edges.push(e);
    na.links.push(e.id);
    nb.links.push(e.id);
    return e;
  };
  for (let i = 0; i <= N; i++) {
    for (let j = 0; j <= N; j++) {
      if (i < N) link(id(i, j), id(i + 1, j), { axis: 'x' });   // runs along x
      if (j < N) link(id(i, j), id(i, j + 1), { axis: 'z' });   // runs along z
    }
  }
  // The bridge: from the middle of the south road down to the island.
  const mid = Math.floor(N / 2);
  const bridgeTop = id(mid, N);
  const deck = { x: HARBOR.bridgeX, z: (roadAt(N) + HARBOR.loopMinZ) / 2, w: HARBOR.bridgeWidth, d: HARBOR.loopMinZ - roadAt(N) + GRID.road };
  const islandNode = (x, z, key) => {
    const node = { id: nodes.length, x, z, links: [], signal: false, island: true };
    nodes.push(node);
    void key;
    return node.id;
  };
  const b0 = islandNode(HARBOR.bridgeX, HARBOR.loopMinZ);
  const b1 = islandNode(HARBOR.loopMaxX, HARBOR.loopMinZ);
  const b2 = islandNode(HARBOR.loopMaxX, HARBOR.loopMaxZ);
  const b3 = islandNode(HARBOR.loopMinX, HARBOR.loopMaxZ);
  const b4 = islandNode(HARBOR.loopMinX, HARBOR.loopMinZ);
  link(bridgeTop, b0, { axis: 'z', bridge: true });
  link(b0, b1, { axis: 'x' });
  link(b1, b2, { axis: 'z' });
  link(b2, b3, { axis: 'x' });
  link(b3, b4, { axis: 'z' });
  link(b4, b0, { axis: 'x' });
  return { nodes, edges, deck, bridgeTop, mid };
}

// Shortest route over the road graph from one point to another, as a list of
// node ids. Dijkstra over a few hundred nodes is cheap enough to call often.
export function route(graph, from, to) {
  const { nodes, edges } = graph;
  const nearest = (p) => {
    let best = 0, bd = Infinity;
    for (const n of nodes) {
      const d = Math.hypot(n.x - p.x, n.z - p.z);
      if (d < bd) { bd = d; best = n.id; }
    }
    return best;
  };
  const start = nearest(from), goal = nearest(to);
  if (start === goal) return [start];
  const dist = new Array(nodes.length).fill(Infinity);
  const prev = new Array(nodes.length).fill(-1);
  const done = new Array(nodes.length).fill(false);
  dist[start] = 0;
  for (;;) {
    let cur = -1, best = Infinity;
    for (let n = 0; n < nodes.length; n++) if (!done[n] && dist[n] < best) { best = dist[n]; cur = n; }
    if (cur < 0 || cur === goal) break;
    done[cur] = true;
    for (const eid of nodes[cur].links) {
      const e = edges[eid];
      const next = e.a === cur ? e.b : e.a;
      const nd = dist[cur] + e.len;
      if (nd < dist[next]) { dist[next] = nd; prev[next] = cur; }
    }
  }
  if (dist[goal] === Infinity) return [start];
  const path = [];
  for (let n = goal; n !== -1; n = prev[n]) path.push(n);
  return path.reverse();
}

// The point a car should aim for when it is `along` metres down edge `e`,
// travelling from node `from` towards the other end, in the right-hand lane.
export function lanePoint(graph, e, from, along) {
  const a = graph.nodes[from];
  const b = graph.nodes[e.a === from ? e.b : e.a];
  const dx = (b.x - a.x) / e.len, dz = (b.z - a.z) / e.len;
  // Right of the direction of travel, with +z south and +x east: (-dz, dx).
  const t = clamp(along, 0, e.len);
  return {
    x: a.x + dx * t - dz * GRID.laneOffset,
    z: a.z + dz * t + dx * GRID.laneOffset,
    dx, dz,
  };
}

export function generateCity(seed = SEED) {
  const rnd = rng(seed);
  const blocks = [];
  const buildings = [];
  const trees = [];
  const lamps = [];
  const pois = {};
  const lot = GRID.block - GRID.sidewalk * 2;

  const addBuilding = (b) => {
    buildings.push(b);
    return b;
  };

  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const cx = blockCentre(c), cz = blockCentre(r);
      const kind = blockKind(c, r);
      const block = { c, r, cx, cz, kind, buildings: [], surface: 'pave' };
      blocks.push(block);

      const fromCentre = Math.hypot(c - (N - 1) / 2, r - (N - 1) / 2) / (N / 1.4);
      const density = Math.max(0, 1 - fromCentre);

      if (kind === 'park') {
        block.surface = 'grass';
        for (let i = 0; i < 14; i++) {
          const tx = cx + rnd.range(-lot / 2 + 3, lot / 2 - 3);
          const tz = cz + rnd.range(-lot / 2 + 3, lot / 2 - 3);
          if (Math.hypot(tx - cx, tz - cz) < 8) continue;
          trees.push({ x: tx, z: tz, h: rnd.range(5.5, 9), r: rnd.range(2, 3.2) });
        }
        continue;
      }
      if (kind === 'plaza') {
        block.surface = 'plaza';
        const b = addBuilding({ x: cx, z: cz, w: 20, d: 20, h: 92, style: 'glass', color: 0x3f5568, block, landmark: 'tower' });
        block.buildings.push(b);
        continue;
      }

      const cfg = {
        hospital: { style: 'concrete', hMin: 18, hMax: 26, lot: [26, 40], inset: 1.5 },
        police: { style: 'concrete', hMin: 14, hMax: 20, lot: [26, 40], inset: 1.5 },
        depot: { style: 'industrial', hMin: 7, hMax: 10, lot: [26, 40], inset: 2 },
        drop: { style: 'stucco', hMin: 10, hMax: 14, lot: [40, 56], inset: 1 },
        pickup: { style: 'brick', hMin: 9, hMax: 13, lot: [26, 40], inset: 1.5 },
      }[kind] || {
        style: density > 0.55 ? 'glass' : (rnd() < 0.5 ? 'brick' : 'concrete'),
        hMin: 10 + density * 24, hMax: 16 + density * 58,
        lot: [18, 30], inset: 1.5,
      };

      for (const l of subdivide(rnd, lot, cfg.lot[0], cfg.lot[1])) {
        const w = l.w - cfg.inset * 2;
        const d = l.d - cfg.inset * 2;
        if (w < 6 || d < 6) continue;
        const b = addBuilding({
          x: cx + l.x + l.w / 2, z: cz + l.z + l.d / 2, w, d,
          h: Math.round(rnd.range(cfg.hMin, cfg.hMax)),
          style: cfg.style, color: rnd.pick(PALETTES[cfg.style]), block,
          setback: false,
        });
        block.buildings.push(b);
      }
    }
  }

  // Named places sit on the pavement in front of their landmark, so a marker
  // is always reachable on foot.
  const front = (cell, side) => {
    const cx = blockCentre(cell[0]), cz = blockCentre(cell[1]);
    const off = GRID.block / 2 - GRID.sidewalk / 2;
    if (side === 's') return { x: cx, z: cz + off };
    if (side === 'n') return { x: cx, z: cz - off };
    if (side === 'e') return { x: cx + off, z: cz };
    return { x: cx - off, z: cz };
  };
  pois.hospital = front(LANDMARKS.hospital, 's');
  pois.police = front(LANDMARKS.police, 's');
  pois.depot = front(LANDMARKS.depot, 'n');
  pois.drop = front(LANDMARKS.drop, 'n');
  pois.pickup = front(LANDMARKS.pickup, 's');
  pois.park = { x: blockCentre(2), z: blockCentre(2) + 14 };
  pois.tower = { x: blockCentre(4), z: blockCentre(3) + 20 };

  // Warehouses on the island, inside and outside the loop road.
  const roadBand = GRID.road / 2 + 3;
  const islandLots = [
    { x: -34, z: 453, w: 44, d: 40 },
    { x: 34, z: 453, w: 44, d: 40 },
    { x: -96, z: 453, w: 22, d: 60 },
    { x: 96, z: 453, w: 22, d: 60 },
    { x: -48, z: 403, w: 36, d: 10 },
    { x: 48, z: 403, w: 36, d: 10 },
    { x: -48, z: 502, w: 36, d: 10 },
    { x: 48, z: 502, w: 36, d: 10 },
  ];
  for (const l of islandLots) {
    // Never place a warehouse on the loop road or on the bridge approach.
    const onLoop = Math.abs(l.x - HARBOR.loopMinX) < l.w / 2 + roadBand
      || Math.abs(l.x - HARBOR.loopMaxX) < l.w / 2 + roadBand
      || Math.abs(l.z - HARBOR.loopMinZ) < l.d / 2 + roadBand
      || Math.abs(l.z - HARBOR.loopMaxZ) < l.d / 2 + roadBand;
    if (onLoop) continue;
    addBuilding({ x: l.x, z: l.z, w: l.w, d: l.d, h: Math.round(rnd.range(7, 12)), style: 'industrial', color: rnd.pick(PALETTES.industrial), block: null, island: true });
  }
  pois.docks = { x: 0, z: HARBOR.loopMinZ + 22 };

  // Street lights: two per block side, on the kerb.
  for (const b of blocks) {
    const off = GRID.block / 2 - 0.6;
    for (const [sx, sz, along] of [[-1, -1, 0], [1, -1, 0], [-1, 1, 0], [1, 1, 0]]) {
      lamps.push({ x: b.cx + sx * off, z: b.cz + sz * off, dx: -sx, dz: -sz, h: 7.5 });
      void along;
    }
  }

  const graph = buildGraph();
  return { seed, half: HALF, shore: SHORE, blocks, buildings, trees, lamps, pois, graph, island: HARBOR };
}

// --- ground queries ----------------------------------------------------------

// Is this point on land (city, bridge deck or island)?
export function onLand(x, z) {
  if (x >= SHORE.west && x <= SHORE.east && z >= SHORE.north && z <= SHORE.south) return true;
  if (x >= HARBOR.islandMinX && x <= HARBOR.islandMaxX && z >= HARBOR.islandMinZ && z <= HARBOR.islandMaxZ) return true;
  const d = HARBOR.bridgeWidth / 2;
  if (Math.abs(x - HARBOR.bridgeX) <= d && z > SHORE.south && z < HARBOR.islandMinZ) return true;
  return false;
}

// Is this point on a carriageway (as opposed to a pavement, a lot or a park)?
export function onRoad(x, z) {
  if (Math.abs(x) > HALF || Math.abs(z) > HALF) {
    // The bridge deck.
    if (Math.abs(x - HARBOR.bridgeX) <= HARBOR.bridgeWidth / 2 && z > HALF && z < HARBOR.loopMinZ + GRID.road / 2) return true;
    // The island loop: a rectangular ring road.
    const half = GRID.road / 2;
    const inOuter = Math.abs(x) <= HARBOR.loopMaxX + half && z >= HARBOR.loopMinZ - half && z <= HARBOR.loopMaxZ + half;
    const inInner = Math.abs(x) < HARBOR.loopMaxX - half && z > HARBOR.loopMinZ + half && z < HARBOR.loopMaxZ - half;
    return inOuter && !inInner;
  }
  const local = (v) => {
    const t = v - roadAt(0);
    const i = Math.floor(t / PITCH);
    if (i < 0 || i >= N) return null;
    return v - (roadAt(i) + GRID.road / 2);
  };
  const lx = local(x), lz = local(z);
  if (lx === null || lz === null) return false;
  return lx < 0 || lx > GRID.block || lz < 0 || lz > GRID.block;
}

// The nearest junction to a point, by straight-line distance.
export function nearestNode(graph, x, z) {
  let best = 0, bd = Infinity;
  for (const n of graph.nodes) {
    const d = Math.hypot(n.x - x, n.z - z);
    if (d < bd) { bd = d; best = n.id; }
  }
  return best;
}

export { N as BLOCKS, PITCH };
