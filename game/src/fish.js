// The pool's inhabitants. Depth is 0 (surface) to 1 (the dark bottom);
// deeper water holds rarer, stronger, better-paying fish.

export const SPECIES = [
  { id: 'minnow',  name: 'Pale Minnow',    depth: [0.05, 0.35], rarity: 30, weight: [0.1, 0.6],  value: 4,   strength: 0.35, body: '#b8d4e8', fin: '#7fa8c9', belly: '#eef6fb', pattern: 'plain' },
  { id: 'perch',   name: 'Amber Perch',    depth: [0.15, 0.5],  rarity: 24, weight: [0.4, 1.6],  value: 9,   strength: 0.5,  body: '#e8a33d', fin: '#c4742a', belly: '#f7ddae', pattern: 'stripes' },
  { id: 'darter',  name: 'Reed Darter',    depth: [0.2, 0.55],  rarity: 18, weight: [0.3, 1.1],  value: 12,  strength: 0.65, body: '#4fae7a', fin: '#2f7d54', belly: '#d9f0df', pattern: 'spots' },
  { id: 'trout',   name: 'Glass Trout',    depth: [0.35, 0.7],  rarity: 14, weight: [0.8, 2.8],  value: 20,  strength: 0.75, body: '#7fc4c9', fin: '#4a9099', belly: '#e6f4f2', pattern: 'spots' },
  { id: 'catfish', name: 'Mudwhisker',     depth: [0.55, 0.9],  rarity: 9,  weight: [1.5, 5.0],  value: 34,  strength: 0.95, body: '#6b5b8f', fin: '#4a3f68', belly: '#cfc4e8', pattern: 'plain', whiskers: true },
  { id: 'koi',     name: 'Ember Koi',      depth: [0.3, 0.65],  rarity: 5,  weight: [1.0, 3.4],  value: 55,  strength: 0.85, body: '#f2f0e6', fin: '#e4572e', belly: '#ffffff', pattern: 'patches' },
  { id: 'eel',     name: 'Lantern Eel',    depth: [0.7, 1.0],  rarity: 4,  weight: [0.9, 3.0],  value: 80,  strength: 1.1,  body: '#2e6f6a', fin: '#ffd166', belly: '#bfe8dd', pattern: 'glow', eel: true },
  { id: 'moon',    name: 'Moonpool Leviathan', depth: [0.8, 1.0], rarity: 1.2, weight: [6.0, 14.0], value: 220, strength: 1.45, body: '#31456e', fin: '#9fc2ff', belly: '#dbe7ff', pattern: 'glow' },
];

/** Pick a species whose depth band covers `depth`, weighted by rarity and lure quality. */
export function pickSpecies(rng, depth, lureLevel) {
  const pool = SPECIES.filter((s) => depth >= s.depth[0] - 0.08 && depth <= s.depth[1] + 0.08);
  const list = pool.length ? pool : SPECIES;
  let total = 0;
  const weights = list.map((s) => {
    // Better lures tilt the odds toward the rare end of the band.
    const w = s.rarity * (1 + lureLevel * 0.55 * (30 / (s.rarity + 6)));
    total += w;
    return w;
  });
  let roll = rng() * total;
  for (let i = 0; i < list.length; i += 1) {
    roll -= weights[i];
    if (roll <= 0) return list[i];
  }
  return list[list.length - 1];
}

export function rollWeight(rng, species) {
  const [lo, hi] = species.weight;
  // Skew small: a fish near the top of its range is a story, not a routine.
  const t = Math.pow(rng(), 1.6);
  return Math.round((lo + (hi - lo) * t) * 10) / 10;
}

export function fishValue(species, weight) {
  const [lo, hi] = species.weight;
  const sizeBonus = 1 + ((weight - lo) / Math.max(0.1, hi - lo)) * 1.2;
  return Math.max(1, Math.round(species.value * sizeBonus));
}
