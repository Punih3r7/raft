// Every tunable number in the game lives here. Nothing else hard-codes a
// speed, a count or a damage value.

export const SEED = 20260;

export const GRID = {
  blocks: 8,            // city is blocks x blocks
  block: 64,            // block edge, sidewalks included
  road: 14,             // carriageway width
  sidewalk: 4,          // pavement ring inside the block
  laneOffset: 2.7,      // lane centre from the road centreline
  promenade: 10,        // strip between the outer road and the seawall (W/N/E)
  quay: 18,             // the same strip on the harbor (south) side
  seawall: 1.1,         // wall height
};

export const HARBOR = {
  bridgeX: 0,           // the bridge leaves the south road at x = 0
  bridgeWidth: 14,
  islandMinX: -110, islandMaxX: 110,
  islandMinZ: 397, islandMaxZ: 509,
  loopMinX: -76, loopMaxX: 76,
  loopMinZ: 421, loopMaxZ: 485,
};

export const TIME = {
  dayLength: 360,       // seconds for a full 24 hour cycle (6 minutes)
  startHour: 9,
};

export const PHYSICS = {
  hz: 60,
  maxSubSteps: 4,
  gravity: -22,         // heavier than real so jumps and cars feel snappy
};

export const QUALITY = {
  low: { label: 'Low', pixelRatio: 0.75, shadows: false, shadowSize: 0, traffic: 6, peds: 10, fogFar: 330, particles: 0.5, antialias: false },
  medium: { label: 'Medium', pixelRatio: 1, shadows: true, shadowSize: 1024, traffic: 10, peds: 18, fogFar: 430, particles: 1, antialias: true },
  high: { label: 'High', pixelRatio: 1.5, shadows: true, shadowSize: 2048, traffic: 14, peds: 26, fogFar: 560, particles: 1.5, antialias: true },
};

export const PLAYER = {
  radius: 0.4,
  height: 1.8,
  eye: 1.6,
  walk: 4.2,
  sprint: 7.4,
  jump: 7.2,
  accel: 60,
  airControl: 0.25,
  maxHealth: 100,
  maxArmor: 100,
  regenDelay: 6,       // seconds without damage before regen starts
  regenRate: 4,        // health per second, up to half
  regenCap: 0.5,
  respawnCost: 0.1,    // share of cash lost on death
  startCash: 250,
  enterRange: 3.2,
};

export const CAMERA = {
  fov: 62,
  distance: 4.6,
  height: 1.55,
  shoulder: 0.55,
  carDistance: 8.5,
  carHeight: 2.6,
  sensitivity: 0.0022,
  minPitch: -1.2,
  maxPitch: 1.1,
  aimFov: 46,
};

export const WEAPONS = {
  pistol: { name: 'Pistol', key: '1', slot: 0, damage: 26, interval: 0.24, automatic: false, mag: 12, reserve: 60, reload: 1.2, spread: 0.012, aimSpread: 0.004, range: 120, sound: 'pistol', heat: 7, recoil: 0.02 },
  smg: { name: 'SMG', key: '2', slot: 1, damage: 15, interval: 0.085, automatic: true, mag: 30, reserve: 120, reload: 1.7, spread: 0.028, aimSpread: 0.012, range: 90, sound: 'smg', heat: 4, recoil: 0.012 },
};
export const WEAPON_ORDER = ['pistol', 'smg'];

export const CARS = {
  sedan: { name: 'Sedan', mass: 1250, w: 1.9, h: 1.35, l: 4.6, engine: 4200, brake: 46, topSpeed: 38, grip: 3.2, steer: 0.5, health: 320, value: 800, colors: [0x8c2f2a, 0x2f4f8c, 0xc9ccd1, 0x22262b, 0x6f7680, 0x2f6b52] },
  sports: { name: 'Sports', mass: 1100, w: 1.95, h: 1.15, l: 4.4, engine: 6800, brake: 58, topSpeed: 56, grip: 4.2, steer: 0.55, health: 260, value: 2600, colors: [0xc0392b, 0xe0b020, 0x1f6fb2, 0xf2f2f2, 0x7d2f9a] },
  van: { name: 'Van', mass: 1900, w: 2.1, h: 2.1, l: 5.3, engine: 4600, brake: 44, topSpeed: 31, grip: 2.8, steer: 0.45, health: 440, value: 900, colors: [0xe6e6e6, 0x59616b, 0x2c4a6b, 0x7a6a52], boxy: true },
  taxi: { name: 'Taxi', mass: 1300, w: 1.9, h: 1.4, l: 4.6, engine: 4300, brake: 46, topSpeed: 38, grip: 3.2, steer: 0.5, health: 330, value: 700, colors: [0xe2b33d], sign: true },
  police: { name: 'Police', mass: 1500, w: 1.95, h: 1.4, l: 4.8, engine: 7400, brake: 60, topSpeed: 52, grip: 4.4, steer: 0.55, health: 420, value: 0, colors: [0x1b2a44], siren: true, police: true },
};
export const TRAFFIC_MIX = ['sedan', 'sedan', 'sedan', 'taxi', 'van', 'sports'];

export const CAR = {
  wheelRadius: 0.34,
  suspensionRest: 0.32,
  suspensionStiffness: 34,
  dampingCompression: 3.2,
  dampingRelaxation: 4.4,
  rollInfluence: 0.08,
  maxSuspensionTravel: 0.3,
  engineBrake: 1.4,
  reverseFactor: 0.45,
  steerSpeedFalloff: 0.75,   // how fast steering is reduced at speed
  crashDamage: 9,             // health lost per m/s of impact above the threshold
  crashThreshold: 4,
  burnTime: 4.5,              // seconds a wreck burns before it is spent
  wreckLife: 40,
  explosionRadius: 8,
  explosionDamage: 140,
  explosionImpulse: 2600,
  smokeBelow: 0.5,
  fireBelow: 0.25,
  hitPedestrianDamage: 22,    // m/s that kills outright
};

export const TRAFFIC = {
  cruise: 10.5,           // m/s
  turnSpeed: 6.5,
  accel: 3.2,
  followGap: 7,           // metres kept behind the car in front
  stopLine: 3.2,          // metres before the junction edge
  signalCycle: 14,
  allRed: 2.2,
  spawnMin: 60,
  spawnMax: 130,
  despawn: 170,
  panicTime: 12,
};

export const PEDESTRIANS = {
  walk: 1.5,
  run: 4.6,
  health: 60,
  fleeTime: 10,
  spawnMin: 30,
  spawnMax: 85,
  despawn: 115,
  maxRagdolls: 8,
};

export const WANTED = {
  thresholds: [10, 30, 60, 100, 150],   // heat needed for 1..5 stars
  crimes: { shoot: 6, hitPed: 14, killPed: 26, stealCar: 16, hitCop: 30, killCop: 50, ramPolice: 14, destroyCar: 18 },
  decay: 0.5,            // heat lost per second when nobody has seen anything
  loseAfter: 20,         // seconds out of sight before the stars drop
  unitCounts: [1, 2, 3, 4, 6],           // police cars per star level
  officersPerCar: [1, 2, 2, 2, 2],
  roadblockStars: 3,
  roadblockEvery: 14,    // seconds between roadblocks
  roadblockDistance: 90,
  seenRange: 75,
  bustedTime: 1.5,
  bustedRange: 2.6,
};

export const COP = {
  health: 90,
  damage: 7,
  fireInterval: 0.7,
  accuracy: 0.55,
  range: 40,
  speed: 4.8,
};

export const MISSION = {
  start: { x: -96, z: -128 },        // overridden by the city generator
  timeLimit: 150,
  reward: 1200,
  stars: 2,
};

export const AUDIO = { master: 0.55 };

export const UI = {
  colors: { health: '#57d38c', armor: '#6aa8ff', cash: '#9be36b', warn: '#e2543d', gold: '#ffd24a' },
};
