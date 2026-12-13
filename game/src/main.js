// Moonpool Angler — a complete fishing game in one canvas.
// Cast from the dock, sink the lure to the depth where the fish you want
// lives, strike when it bites, then work the tension: hold to reel, ease
// off when the line sings. Sell the catch, upgrade the tackle, fish again
// tomorrow. Everything is drawn with canvas shapes; every sound is
// synthesized. No network, no libraries, no image files.
import { SPECIES, pickSpecies, rollWeight, fishValue } from './fish.js';
import { sfx, setMuted, isMuted } from './audio.js';

const W = 1280;
const H = 720;
const SURFACE = 302;          // water line, logical pixels
const BOTTOM = 706;
const ANGLER = { x: 218, y: SURFACE };
const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');
let seed = Number(params.get('seed') || 20261213) >>> 0;
function rng() {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const rand = (lo, hi) => lo + rng() * (hi - lo);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
function announce(text) { if (statusEl) statusEl.textContent = text; }

// ---------------------------------------------------------------- state
const UPGRADES = [
  { id: 'rod', name: 'Willow Rod', desc: 'Reels fish in faster', costs: [40, 90, 180] },
  { id: 'line', name: 'Braided Line', desc: 'Tension climbs slower, snaps later', costs: [35, 80, 160] },
  { id: 'lure', name: 'Glow Lure', desc: 'Quicker bites, rarer fish', costs: [45, 100, 200] },
  { id: 'lantern', name: 'Dock Lantern', desc: 'Draws deep fish up toward your lure', costs: [60, 140, 260] },
];

const G = {
  screen: 'title',        // title | play | dayend
  phase: 'idle',          // idle | charging | casting | waiting | bite | fight | caught | message
  shopOpen: false,
  day: 1,
  castsLeft: 12,
  castsPerDay: 12,
  coins: 0,
  dayCoins: 0,
  dayCatches: 0,
  totalCatches: 0,
  biggest: 0,
  upgrades: { rod: 0, line: 0, lure: 0, lantern: 0 },
  log: {},                // speciesId -> { count, best, value }
  dayLog: [],
  aim: 0.62,              // rod angle, radians above horizontal
  power: 0,
  powerDir: 1,
  castT: 0,
  bobber: { x: 0, y: 0 },
  lure: { x: 760, depth: 0.45 },
  biteIn: 4,
  biteWindow: 0,
  approaching: null,
  hooked: null,           // { species, weight, value, x, y, stamina }
  tension: 0,
  progress: 0,
  surge: 0,
  surgeIn: 2,
  overTension: 0,
  slackTime: 0,
  message: '',
  messageSub: '',
  messageT: 0,
  lastCatch: null,
  fish: [],
  particles: [],
  ripples: [],
  buttons: [],
  time: 0,
  reelClickT: 0,
};

function spawnFish() {
  G.fish = [];
  for (let i = 0; i < 15; i += 1) {
    const species = SPECIES[Math.floor(rng() * (SPECIES.length - 1))];
    const depth = rand(species.depth[0], species.depth[1]);
    G.fish.push({
      species,
      x: rand(400, 1230),
      y: SURFACE + 26 + depth * (BOTTOM - SURFACE - 60),
      homeY: 0,
      dir: rng() < 0.5 ? -1 : 1,
      speed: rand(14, 34),
      size: rand(0.55, 1.15),
      phase: rand(0, Math.PI * 2),
      flee: 0,
    });
    const f = G.fish[G.fish.length - 1];
    f.homeY = f.y;
  }
}
spawnFish();

function lurePos() {
  return { x: G.lure.x, y: SURFACE + 18 + G.lure.depth * (BOTTOM - SURFACE - 46) };
}
function rodTip() {
  const bend = G.phase === 'fight' ? G.tension / 100 * 0.55 : G.phase === 'charging' ? G.power / 100 * 0.22 : 0.06;
  const a = G.aim - bend;
  return { x: ANGLER.x + 34 + Math.cos(a) * 148, y: ANGLER.y - 74 - Math.sin(a) * 148, angle: a };
}

// ---------------------------------------------------------------- flow
function startDay() {
  G.screen = 'play';
  G.phase = 'idle';
  G.castsLeft = G.castsPerDay;
  G.dayCoins = 0;
  G.dayCatches = 0;
  G.dayLog = [];
  G.shopOpen = false;
  spawnFish();
  announce(`Day ${G.day}. ${G.castsLeft} casts. Hold mouse or Space to charge a cast.`);
}

function beginCharge() {
  if (G.screen !== 'play' || G.shopOpen) return;
  if (G.phase === 'idle' && G.castsLeft > 0) {
    G.phase = 'charging';
    G.power = 0;
    G.powerDir = 1;
  } else if (G.phase === 'bite') {
    hookFish();
  }
}

function releaseCast() {
  if (G.phase !== 'charging') return;
  G.phase = 'casting';
  G.castT = 0;
  G.castsLeft -= 1;
  G.lure.x = clamp(450 + G.power * 7.4, 450, 1190);
  G.lure.depth = clamp(0.18 + G.power / 100 * 0.35, 0.1, 0.9);
  sfx.cast();
}

function landCast() {
  G.phase = 'waiting';
  G.biteIn = rand(2.6, 5.6) / (1 + G.upgrades.lure * 0.28);
  G.approaching = null;
  splash(G.lure.x, SURFACE, 14);
  sfx.splash(false);
  announce('Lure in the water. W and S change its depth. Wait for the bite.');
}

function startBite() {
  G.phase = 'bite';
  G.biteWindow = 0.95 + G.upgrades.lure * 0.08;
  splash(G.lure.x, SURFACE, 10);
  sfx.bite();
  announce('Bite! Press Space or click to strike.');
}

function hookFish() {
  const depth = G.lure.depth;
  const species = pickSpecies(rng, depth, G.upgrades.lure + G.upgrades.lantern * 0.4);
  const weight = rollWeight(rng, species);
  const pos = lurePos();
  G.hooked = { species, weight, value: fishValue(species, weight), x: pos.x, y: pos.y, stamina: 1 };
  G.phase = 'fight';
  G.tension = 34;
  G.progress = 0.04;
  G.surge = 0;
  G.surgeIn = rand(1.4, 2.6);
  G.overTension = 0;
  G.slackTime = 0;
  splash(G.lure.x, SURFACE, 18);
  sfx.splash(true);
  announce(`Hooked a ${species.name}, about ${weight} kilos. Hold to reel, keep tension in the green.`);
}

function endFight(result) {
  const h = G.hooked;
  G.hooked = null;
  G.approaching = null;
  if (result === 'caught' && h) {
    G.coins += h.value;
    G.dayCoins += h.value;
    G.dayCatches += 1;
    G.totalCatches += 1;
    G.biggest = Math.max(G.biggest, h.weight);
    const entry = G.log[h.species.id] || { count: 0, best: 0, value: 0 };
    entry.count += 1;
    entry.best = Math.max(entry.best, h.weight);
    entry.value += h.value;
    G.log[h.species.id] = entry;
    G.dayLog.unshift({ name: h.species.name, weight: h.weight, value: h.value });
    G.lastCatch = h;
    G.phase = 'caught';
    splash(ANGLER.x + 150, SURFACE, 26);
    sfx.caught(h.species.rarity <= 5);
    sfx.coin();
    announce(`Caught ${h.species.name}, ${h.weight} kilos, worth ${h.value} coins. Catch number ${G.totalCatches}.`);
    return;
  }
  G.message = result === 'snap' ? 'The line snapped!' : 'It slipped the hook…';
  G.messageSub = h ? `The ${h.species.name} is gone. ${G.castsLeft} casts left today.` : '';
  G.messageT = 2.2;
  G.phase = 'message';
  if (result === 'snap') sfx.snap(); else sfx.escape();
  announce(G.message);
}

function afterCatch() {
  G.lastCatch = null;
  if (G.castsLeft <= 0) {
    G.screen = 'dayend';
    G.phase = 'idle';
    announce(`Day ${G.day} over. ${G.dayCatches} fish, ${G.dayCoins} coins.`);
  } else {
    G.phase = 'idle';
  }
}

function buyUpgrade(index) {
  const up = UPGRADES[index];
  const level = G.upgrades[up.id];
  if (level >= up.costs.length) { sfx.deny(); return; }
  const cost = up.costs[level];
  if (G.coins < cost) { sfx.deny(); announce(`Need ${cost} coins for ${up.name}.`); return; }
  G.coins -= cost;
  G.upgrades[up.id] += 1;
  sfx.buy();
  announce(`${up.name} upgraded to level ${G.upgrades[up.id]}.`);
}

function splash(x, y, count) {
  for (let i = 0; i < count; i += 1) {
    G.particles.push({
      x: x + rand(-8, 8), y,
      vx: rand(-70, 70), vy: rand(-190, -50),
      life: rand(0.35, 0.8), t: 0, r: rand(1.6, 3.6),
    });
  }
  G.ripples.push({ x, y: y + 3, r: 6, t: 0 });
}

// ---------------------------------------------------------------- update
const keys = new Set();
let holding = false;

function update(dt) {
  G.time += dt;
  // ambient fish
  for (const f of G.fish) {
    f.phase += dt * (2 + f.speed / 18);
    if (G.approaching === f && (G.phase === 'waiting' || G.phase === 'bite')) {
      const p = lurePos();
      const dx = p.x - f.x;
      const dy = p.y - f.y;
      const d = Math.hypot(dx, dy) || 1;
      const sp = G.phase === 'bite' ? 30 : 68;
      if (d > 34) { f.x += (dx / d) * sp * dt; f.y += (dy / d) * sp * dt; }
      f.dir = dx >= 0 ? 1 : -1;
    } else {
      f.x += f.dir * f.speed * (f.flee > 0 ? 4.5 : 1) * dt;
      f.y += Math.sin(f.phase) * 7 * dt + (f.homeY - f.y) * 0.25 * dt;
      if (f.x > 1252) f.dir = -1;
      if (f.x < 372) f.dir = 1;
    }
    if (f.flee > 0) f.flee -= dt;
  }
  // particles & ripples
  for (const p of G.particles) { p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 520 * dt; }
  G.particles = G.particles.filter((p) => p.t < p.life);
  for (const r of G.ripples) { r.t += dt; r.r += 46 * dt; }
  G.ripples = G.ripples.filter((r) => r.t < 1.6);

  if (G.screen !== 'play' || G.shopOpen) return;

  if (G.phase === 'idle') {
    if (keys.has('ArrowUp') || keys.has('KeyW')) G.aim = clamp(G.aim + dt * 0.9, 0.12, 1.25);
    if (keys.has('ArrowDown') || keys.has('KeyS')) G.aim = clamp(G.aim - dt * 0.9, 0.12, 1.25);
  } else if (G.phase === 'charging') {
    G.power += G.powerDir * dt * 118;
    if (G.power >= 100) { G.power = 100; G.powerDir = -1; }
    if (G.power <= 0) { G.power = 0; G.powerDir = 1; }
  } else if (G.phase === 'casting') {
    G.castT += dt / 0.85;
    const tip = rodTip();
    const t = clamp(G.castT, 0, 1);
    G.bobber.x = lerp(tip.x, G.lure.x, t);
    G.bobber.y = lerp(tip.y, SURFACE, t) - Math.sin(t * Math.PI) * (120 + G.power * 1.1);
    if (G.castT >= 1) landCast();
  } else if (G.phase === 'waiting') {
    if (keys.has('KeyW') || keys.has('ArrowUp')) G.lure.depth = clamp(G.lure.depth - dt * 0.42, 0.04, 0.98);
    if (keys.has('KeyS') || keys.has('ArrowDown')) G.lure.depth = clamp(G.lure.depth + dt * 0.42, 0.04, 0.98);
    if (!G.approaching && G.biteIn < 1.6) {
      // the nearest fish at a similar depth comes to look
      const p = lurePos();
      let best = null; let bestD = 1e9;
      for (const f of G.fish) {
        const d = Math.hypot(f.x - p.x, (f.y - p.y) * 1.6);
        if (d < bestD) { bestD = d; best = f; }
      }
      G.approaching = best;
    }
    G.biteIn -= dt * (G.approaching ? 1.25 : 0.8);
    if (G.biteIn <= 0) startBite();
  } else if (G.phase === 'bite') {
    G.biteWindow -= dt;
    if (G.biteWindow <= 0) {
      if (G.approaching) G.approaching.flee = 1.2;
      G.approaching = null;
      G.phase = 'waiting';
      G.biteIn = rand(2.2, 4.4) / (1 + G.upgrades.lure * 0.28);
      sfx.plip();
      announce('Too slow — it took the bait and left. Still fishing.');
    }
  } else if (G.phase === 'fight' && G.hooked) {
    const h = G.hooked;
    const strength = h.species.strength * (0.75 + h.weight / 14);
    G.surgeIn -= dt;
    if (G.surgeIn <= 0) { G.surge = rand(0.7, 1.25); G.surgeIn = rand(1.8, 3.4) / Math.max(0.5, strength); splash(h.x, SURFACE, 8); }
    if (G.surge > 0) G.surge -= dt;
    const surging = G.surge > 0;
    if (holding) {
      G.tension += (24 + strength * 17 + (surging ? 26 : 0) - G.upgrades.line * 3.2) * dt;
      G.reelClickT -= dt;
      if (G.reelClickT <= 0) { sfx.reelClick(); G.reelClickT = 0.09; }
    } else {
      G.tension -= (30 - strength * 6) * dt;
    }
    if (surging && !holding) G.tension += 7 * dt;
    G.tension = clamp(G.tension, 0, 100);
    const inZone = G.tension >= 26 && G.tension <= 78;
    if (inZone) {
      G.progress += dt * (0.085 + G.upgrades.rod * 0.022) * (1.25 - strength * 0.32) * (holding ? 1.25 : 0.75);
      h.stamina = Math.max(0.25, h.stamina - dt * 0.05);
    } else if (G.tension > 78) {
      G.progress += dt * 0.028;
      if (rng() < dt * 6) sfx.strain();
    } else {
      G.progress -= dt * 0.045;
    }
    G.progress = clamp(G.progress, 0, 1);
    // the fish is drawn toward the dock as progress grows, fighting sideways
    const targetX = lerp(G.lure.x, ANGLER.x + 168, G.progress);
    h.x += (targetX - h.x) * Math.min(1, dt * 2.2) + Math.sin(G.time * 5.2) * (surging ? 46 : 16) * dt;
    h.y += ((SURFACE + 60 + (1 - G.progress) * 190) - h.y) * Math.min(1, dt * 1.6) + Math.cos(G.time * 6.1) * 22 * dt;
    h.y = clamp(h.y, SURFACE + 34, BOTTOM - 26);
    if (G.tension >= 99.5) G.overTension += dt; else G.overTension = Math.max(0, G.overTension - dt * 2);
    if (G.tension <= 6) G.slackTime += dt; else G.slackTime = Math.max(0, G.slackTime - dt * 2);
    if (G.overTension > 0.32 + G.upgrades.line * 0.14) endFight('snap');
    else if (G.slackTime > 1.15) endFight('escape');
    else if (G.progress >= 1) endFight('caught');
  } else if (G.phase === 'message') {
    G.messageT -= dt;
    if (G.messageT <= 0) {
      if (G.castsLeft <= 0) { G.screen = 'dayend'; G.phase = 'idle'; }
      else G.phase = 'idle';
    }
  }
}

// ---------------------------------------------------------------- drawing
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function text(str, x, y, size, color, align = 'left', weight = 600) {
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}
function panel(x, y, w, h, fill = 'rgba(10,22,38,0.82)') {
  rr(x, y, w, h, 16);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = 'rgba(159,194,255,0.35)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
}
function button(x, y, w, h, label, action, accent = false) {
  rr(x, y, w, h, 12);
  ctx.fillStyle = accent ? '#f2b544' : 'rgba(23,44,70,0.92)';
  ctx.fill();
  ctx.strokeStyle = accent ? '#ffe1a1' : 'rgba(159,194,255,0.45)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  text(label, x + w / 2, y + h / 2 + 1, 19, accent ? '#33230a' : '#eaf2ff', 'center', 700);
  G.buttons.push({ x, y, w, h, action });
}

function dayFraction() {
  return clamp(1 - G.castsLeft / G.castsPerDay, 0, 1);
}

function drawScene() {
  const t = G.time;
  const frac = G.screen === 'title' ? 0.72 : dayFraction();
  // sky: dawn gold -> afternoon blue -> dusk violet as casts run out
  const sky = ctx.createLinearGradient(0, 0, 0, SURFACE);
  const stops = frac < 0.5
    ? ['#2b4a73', '#7fb0d8', '#f6cf8f']
    : ['#141d3d', '#4a3a6e', '#e88a5a'];
  sky.addColorStop(0, stops[0]);
  sky.addColorStop(0.62, stops[1]);
  sky.addColorStop(1, stops[2]);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, SURFACE);
  // stars fade in toward dusk
  if (frac > 0.35) {
    ctx.fillStyle = `rgba(255,255,255,${(frac - 0.35) * 1.1})`;
    for (let i = 0; i < 90; i += 1) {
      const sx = (i * 173) % W;
      const sy = (i * 97) % 210;
      ctx.fillRect(sx, sy, 2, 2);
    }
  }
  // moon
  const moonX = 1085; const moonY = 84;
  const glow = ctx.createRadialGradient(moonX, moonY, 8, moonX, moonY, 130);
  glow.addColorStop(0, 'rgba(255,244,200,0.55)');
  glow.addColorStop(1, 'rgba(255,244,200,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(moonX - 140, moonY - 140, 280, 280);
  ctx.beginPath(); ctx.arc(moonX, moonY, 34, 0, Math.PI * 2);
  ctx.fillStyle = '#fdf3cf'; ctx.fill();
  ctx.beginPath(); ctx.arc(moonX - 12, moonY - 8, 7, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(220,200,150,0.6)'; ctx.fill();
  ctx.beginPath(); ctx.arc(moonX + 13, moonY + 12, 5, 0, Math.PI * 2); ctx.fill();
  // far mountains + pine shore
  ctx.fillStyle = 'rgba(30,44,74,0.85)';
  ctx.beginPath();
  ctx.moveTo(0, SURFACE);
  const peaks = [[0, 238], [150, 168], [300, 226], [470, 138], [640, 214], [820, 152], [990, 222], [1140, 164], [1280, 228], [1280, SURFACE]];
  for (const [x, y] of peaks) ctx.lineTo(x, y);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(16,34,44,0.95)';
  for (let i = 0; i < 46; i += 1) {
    const x = 330 + i * 21 + ((i * 37) % 9);
    const h = 34 + ((i * 53) % 30);
    ctx.beginPath();
    ctx.moveTo(x, SURFACE); ctx.lineTo(x + 8, SURFACE - h); ctx.lineTo(x + 16, SURFACE);
    ctx.closePath(); ctx.fill();
  }
  // water body
  const water = ctx.createLinearGradient(0, SURFACE, 0, H);
  water.addColorStop(0, '#2e7d9b');
  water.addColorStop(0.35, '#1d5a7d');
  water.addColorStop(1, '#0a2c4a');
  ctx.fillStyle = water;
  ctx.fillRect(0, SURFACE, W, H - SURFACE);
  // moonlight path + light rays
  ctx.fillStyle = 'rgba(255,240,190,0.10)';
  ctx.beginPath();
  ctx.moveTo(moonX - 26, SURFACE); ctx.lineTo(moonX + 26, SURFACE);
  ctx.lineTo(moonX + 120, H); ctx.lineTo(moonX - 120, H);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(180,225,255,0.055)';
  for (let i = 0; i < 5; i += 1) {
    const x = 430 + i * 190 + Math.sin(t * 0.3 + i) * 14;
    ctx.beginPath();
    ctx.moveTo(x, SURFACE); ctx.lineTo(x + 52, SURFACE);
    ctx.lineTo(x + 150, H); ctx.lineTo(x + 30, H);
    ctx.closePath(); ctx.fill();
  }
  // surface shimmer
  ctx.strokeStyle = 'rgba(220,245,255,0.5)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let x = 0; x <= W; x += 16) {
    const y = SURFACE + Math.sin(x * 0.045 + t * 2.2) * 2.2;
    if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(190,230,250,0.16)';
  for (let row = 0; row < 7; row += 1) {
    ctx.beginPath();
    const yy = SURFACE + 26 + row * 52;
    for (let x = 330; x <= W; x += 42) {
      const y = yy + Math.sin(x * 0.03 + t * 1.4 + row * 1.7) * 3;
      if (x === 330) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // pool floor, rocks, weeds
  ctx.fillStyle = '#123a33';
  ctx.beginPath();
  ctx.moveTo(0, H);
  for (let x = 0; x <= W; x += 80) ctx.lineTo(x, BOTTOM + 6 + Math.sin(x * 0.012) * 9);
  ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
  for (let i = 0; i < 22; i += 1) {
    const x = 360 + i * 43 + ((i * 61) % 23);
    const sway = Math.sin(t * 1.3 + i * 1.9) * 7;
    ctx.strokeStyle = i % 3 ? 'rgba(64,160,120,0.75)' : 'rgba(96,190,140,0.8)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(x, BOTTOM + 8);
    ctx.quadraticCurveTo(x + sway, BOTTOM - 34, x + sway * 1.7, BOTTOM - 58 - (i % 4) * 11);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(70,90,110,0.9)';
  for (const [x, y, r] of [[470, 694, 30], [820, 700, 40], [1130, 692, 34], [660, 704, 22]]) {
    ctx.beginPath(); ctx.ellipse(x, y, r, r * 0.45, 0, 0, Math.PI * 2); ctx.fill();
  }
  // lily pads + reeds at the surface
  for (const [x, r] of [[520, 30], [905, 38], [1160, 27]]) {
    ctx.fillStyle = '#2f7d54';
    ctx.beginPath(); ctx.ellipse(x, SURFACE + 5 + Math.sin(t * 1.6 + x) * 1.6, r, r * 0.26, 0, 0.35, Math.PI * 2 - 0.35);
    ctx.lineTo(x, SURFACE + 5); ctx.closePath(); ctx.fill();
  }
  ctx.fillStyle = '#f4a7c3';
  ctx.beginPath(); ctx.arc(905, SURFACE - 3, 7, 0, Math.PI * 2); ctx.fill();
}

function drawFishShape(species, x, y, size, dir, wag, alpha = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(dir * size, size);
  ctx.globalAlpha = alpha;
  const tail = Math.sin(wag) * 0.34;
  if (species.eel) {
    ctx.strokeStyle = species.body;
    ctx.lineWidth = 15;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i <= 6; i += 1) {
      const px = 34 - i * 15;
      const py = Math.sin(wag - i * 0.85) * 9;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.fillStyle = species.fin;
    for (let i = 1; i < 6; i += 1) {
      ctx.beginPath();
      ctx.arc(34 - i * 15, Math.sin(wag - i * 0.85) * 9 - 8, 3.4, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // tail
    ctx.fillStyle = species.fin;
    ctx.beginPath();
    ctx.moveTo(-30, 0);
    ctx.lineTo(-56, -19 + tail * 26);
    ctx.lineTo(-50, 0);
    ctx.lineTo(-56, 19 + tail * 26);
    ctx.closePath(); ctx.fill();
    // body
    const grad = ctx.createLinearGradient(0, -22, 0, 22);
    grad.addColorStop(0, species.body);
    grad.addColorStop(0.72, species.body);
    grad.addColorStop(1, species.belly);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(42, 0);
    ctx.quadraticCurveTo(18, -24, -16, -17);
    ctx.quadraticCurveTo(-38, -8, -36, 0);
    ctx.quadraticCurveTo(-38, 8, -16, 17);
    ctx.quadraticCurveTo(18, 24, 42, 0);
    ctx.fill();
    // dorsal + side fin
    ctx.fillStyle = species.fin;
    ctx.beginPath();
    ctx.moveTo(2, -19); ctx.quadraticCurveTo(-8, -33, -22, -18); ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(8, 6); ctx.quadraticCurveTo(-4, 24 + tail * 10, -16, 12); ctx.closePath(); ctx.fill();
    if (species.pattern === 'stripes') {
      ctx.strokeStyle = 'rgba(90,45,10,0.55)';
      ctx.lineWidth = 5;
      for (const px of [14, 0, -14]) {
        ctx.beginPath(); ctx.moveTo(px, -16); ctx.quadraticCurveTo(px - 5, 0, px, 16); ctx.stroke();
      }
    } else if (species.pattern === 'spots') {
      ctx.fillStyle = 'rgba(20,60,60,0.5)';
      for (const [px, py] of [[16, -8], [2, 4], [-12, -6], [24, 6], [-24, 5]]) {
        ctx.beginPath(); ctx.arc(px, py, 3.2, 0, Math.PI * 2); ctx.fill();
      }
    } else if (species.pattern === 'patches') {
      ctx.fillStyle = species.fin;
      for (const [px, py, r] of [[12, -7, 9], [-14, 6, 11], [26, 7, 6]]) {
        ctx.beginPath(); ctx.ellipse(px, py, r, r * 0.62, 0.4, 0, Math.PI * 2); ctx.fill();
      }
    } else if (species.pattern === 'glow') {
      ctx.fillStyle = 'rgba(190,225,255,0.95)';
      for (let i = 0; i < 5; i += 1) {
        ctx.beginPath(); ctx.arc(24 - i * 13, -6 + (i % 2) * 11, 3, 0, Math.PI * 2); ctx.fill();
      }
    }
    if (species.whiskers) {
      ctx.strokeStyle = species.belly;
      ctx.lineWidth = 2.4;
      for (const s of [-1, 1]) {
        ctx.beginPath(); ctx.moveTo(40, s * 4);
        ctx.quadraticCurveTo(56, s * 12, 66, s * 7 + tail * 8); ctx.stroke();
      }
    }
  }
  // eye + mouth
  ctx.fillStyle = '#10202e';
  ctx.beginPath(); ctx.arc(29, -5, 3.6, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(30.2, -6.2, 1.3, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(16,32,46,0.65)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(39, 2, 4.5, 0.4, 2.2); ctx.stroke();
  ctx.restore();
}

function drawDockAndAngler() {
  const t = G.time;
  // dock posts + planks
  ctx.fillStyle = '#4a3524';
  for (const x of [36, 150, 262]) ctx.fillRect(x, SURFACE - 6, 16, 150);
  ctx.fillStyle = '#6e4f33';
  ctx.fillRect(0, SURFACE - 16, 318, 18);
  ctx.strokeStyle = 'rgba(40,26,16,0.65)';
  ctx.lineWidth = 2;
  for (let x = 26; x < 318; x += 34) {
    ctx.beginPath(); ctx.moveTo(x, SURFACE - 16); ctx.lineTo(x, SURFACE + 2); ctx.stroke();
  }
  ctx.fillStyle = '#5b4028';
  ctx.fillRect(0, SURFACE - 22, 318, 7);
  // crate + bucket of the day's catch
  ctx.fillStyle = '#7d5a38';
  ctx.fillRect(52, SURFACE - 58, 52, 36);
  ctx.strokeStyle = '#4a3524';
  ctx.strokeRect(52, SURFACE - 58, 52, 36);
  ctx.beginPath(); ctx.moveTo(52, SURFACE - 58); ctx.lineTo(104, SURFACE - 22);
  ctx.moveTo(104, SURFACE - 58); ctx.lineTo(52, SURFACE - 22); ctx.stroke();
  ctx.fillStyle = '#3f6d8e';
  ctx.beginPath();
  ctx.moveTo(122, SURFACE - 48); ctx.lineTo(158, SURFACE - 48);
  ctx.lineTo(152, SURFACE - 20); ctx.lineTo(128, SURFACE - 20);
  ctx.closePath(); ctx.fill();
  if (G.dayCatches > 0) {
    drawFishShape(SPECIES[1], 140, SURFACE - 50, 0.42, 1, t * 7);
  }
  // lantern post (brighter with the lantern upgrade)
  const lamp = 0.55 + G.upgrades.lantern * 0.3;
  ctx.fillStyle = '#3c2b1d';
  ctx.fillRect(292, SURFACE - 132, 8, 116);
  ctx.fillRect(292, SURFACE - 132, 34, 7);
  const lg = ctx.createRadialGradient(322, SURFACE - 112, 4, 322, SURFACE - 112, 105 * lamp);
  lg.addColorStop(0, `rgba(255,196,92,${0.5 * lamp})`);
  lg.addColorStop(1, 'rgba(255,196,92,0)');
  ctx.fillStyle = lg;
  ctx.fillRect(322 - 120, SURFACE - 232, 240, 240);
  rr(310, SURFACE - 126, 24, 30, 5);
  ctx.fillStyle = '#ffd98a'; ctx.fill();
  ctx.strokeStyle = '#3c2b1d'; ctx.lineWidth = 3; ctx.stroke();
  // angler
  const ax = ANGLER.x; const ay = ANGLER.y - 18;
  ctx.strokeStyle = '#24344d';
  ctx.lineWidth = 13;
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(ax - 4, ay - 52); ctx.lineTo(ax - 12, ay); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(ax + 6, ay - 52); ctx.lineTo(ax + 18, ay); ctx.stroke();
  // coat
  ctx.fillStyle = '#c65b39';
  ctx.beginPath();
  ctx.moveTo(ax - 20, ay - 46);
  ctx.quadraticCurveTo(ax - 24, ay - 104, ax - 2, ay - 112);
  ctx.quadraticCurveTo(ax + 24, ay - 106, ax + 20, ay - 46);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#a84a2e';
  ctx.fillRect(ax - 20, ay - 62, 40, 8);
  // scarf + head + hat
  ctx.fillStyle = '#f2b544';
  ctx.fillRect(ax - 12, ay - 118, 27, 10);
  ctx.beginPath(); ctx.arc(ax + 2, ay - 128, 15, 0, Math.PI * 2);
  ctx.fillStyle = '#eec39a'; ctx.fill();
  ctx.fillStyle = '#2e5e4e';
  ctx.beginPath(); ctx.ellipse(ax + 2, ay - 140, 24, 6.5, -0.08, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(ax + 2, ay - 141, 14, Math.PI, 0); ctx.fill();
  // arms to the rod grip
  const grip = { x: ax + 34, y: ay - 56 };
  ctx.strokeStyle = '#b34f31';
  ctx.lineWidth = 11;
  ctx.beginPath(); ctx.moveTo(ax + 12, ay - 100); ctx.lineTo(grip.x, grip.y); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(ax + 8, ay - 88); ctx.lineTo(grip.x - 8, grip.y + 14); ctx.stroke();
  // rod (bends under tension)
  const tip = rodTip();
  ctx.strokeStyle = '#5b4028';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(grip.x - 16, grip.y + 22);
  ctx.quadraticCurveTo(
    grip.x + Math.cos(G.aim) * 92, grip.y - Math.sin(G.aim) * 92,
    tip.x, tip.y,
  );
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,225,170,0.8)';
  ctx.lineWidth = 1.6;
  for (let i = 1; i <= 4; i += 1) {
    const f = i / 4;
    const gx = lerp(grip.x, tip.x, f);
    const gy = lerp(grip.y, tip.y, f) - Math.sin(f * Math.PI) * 8;
    ctx.beginPath(); ctx.arc(gx, gy, 3.4, 0, Math.PI * 2); ctx.stroke();
  }
  return tip;
}

function drawLineAndLure(tip) {
  const t = G.time;
  let end = null;
  if (G.phase === 'casting') end = G.bobber;
  else if (G.phase === 'waiting' || G.phase === 'bite') end = lurePos();
  else if (G.phase === 'fight' && G.hooked) end = { x: G.hooked.x - 40, y: G.hooked.y - 6 };
  else if (G.phase === 'caught' && G.lastCatch) end = { x: ANGLER.x + 150, y: SURFACE - 66 };
  if (!end) {
    // lure dangling from the tip while idle
    const dangle = { x: tip.x + Math.sin(t * 1.8) * 5, y: tip.y + 44 };
    ctx.strokeStyle = 'rgba(240,248,255,0.75)';
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(tip.x, tip.y); ctx.lineTo(dangle.x, dangle.y); ctx.stroke();
    drawLure(dangle.x, dangle.y);
    return;
  }
  const sag = G.phase === 'fight' ? 8 + (100 - G.tension) * 0.35 : 46;
  ctx.strokeStyle = G.phase === 'fight' && G.tension > 82 ? 'rgba(255,120,110,0.95)' : 'rgba(240,248,255,0.85)';
  ctx.lineWidth = G.phase === 'fight' ? 2.2 : 1.7;
  ctx.beginPath();
  ctx.moveTo(tip.x, tip.y);
  ctx.quadraticCurveTo((tip.x + end.x) / 2, Math.max(tip.y, end.y) + sag, end.x, end.y);
  ctx.stroke();
  if (G.phase === 'waiting' || G.phase === 'bite') {
    // bobber on the surface, lure below
    const bobY = SURFACE + Math.sin(t * 2.6) * 2.4 + (G.phase === 'bite' ? Math.sin(t * 26) * 4 : 0);
    ctx.strokeStyle = 'rgba(240,248,255,0.55)';
    ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(G.lure.x, bobY); ctx.lineTo(end.x, end.y); ctx.stroke();
    ctx.beginPath(); ctx.arc(G.lure.x, bobY, 9, Math.PI, 0);
    ctx.fillStyle = '#e4572e'; ctx.fill();
    ctx.beginPath(); ctx.arc(G.lure.x, bobY, 9, 0, Math.PI);
    ctx.fillStyle = '#fdf6e8'; ctx.fill();
    drawLure(end.x, end.y);
    if (G.phase === 'bite') {
      text('!', G.lure.x, SURFACE - 46, 54, '#ffd166', 'center', 900);
    }
  }
  if (G.phase === 'casting') drawLure(end.x, end.y);
}

function drawLure(x, y) {
  const glow = ctx.createRadialGradient(x, y, 1, x, y, 26 + G.upgrades.lure * 8);
  glow.addColorStop(0, 'rgba(255,209,102,0.75)');
  glow.addColorStop(1, 'rgba(255,209,102,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(x - 34, y - 34, 68, 68);
  ctx.fillStyle = '#ffd166';
  ctx.beginPath(); ctx.ellipse(x, y, 7, 4.6, 0.5, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#dfe9f2';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(x + 4, y + 6, 5, -0.4, 2.4); ctx.stroke();
}

function drawHUD() {
  panel(18, 16, 470, 62);
  text(`Day ${G.day}`, 38, 48, 26, '#ffe1a1', 'left', 800);
  // casts left as bobbers
  for (let i = 0; i < G.castsPerDay; i += 1) {
    const x = 128 + i * 21;
    ctx.globalAlpha = i < G.castsLeft ? 1 : 0.22;
    ctx.beginPath(); ctx.arc(x, 42, 7.5, Math.PI, 0);
    ctx.fillStyle = '#e4572e'; ctx.fill();
    ctx.beginPath(); ctx.arc(x, 42, 7.5, 0, Math.PI);
    ctx.fillStyle = '#fdf6e8'; ctx.fill();
    ctx.globalAlpha = 1;
  }
  text(`${G.castsLeft} casts`, 128, 66, 14, '#bcd4ee', 'left', 600);
  // coins + catch count
  panel(884, 16, 378, 62);
  ctx.beginPath(); ctx.arc(916, 47, 13, 0, Math.PI * 2);
  ctx.fillStyle = '#f2b544'; ctx.fill();
  ctx.strokeStyle = '#b97e1e'; ctx.lineWidth = 2.5; ctx.stroke();
  text('c', 916, 48, 15, '#7a520d', 'center', 900);
  text(`${G.coins}`, 940, 48, 27, '#ffe1a1', 'left', 800);
  text(`caught ${G.totalCatches} · today ${G.dayCatches} (+${G.dayCoins}c)`, 1244, 48, 16, '#cfe3f7', 'right', 650);
  // recent catch log strip, top centre
  if (G.dayLog.length && G.screen === 'play') {
    const lines = G.dayLog.slice(0, 3);
    panel(512, 16, 300, 34 + lines.length * 24);
    text("TODAY'S LOG", 532, 36, 14, '#9fc2ff', 'left', 800);
    lines.forEach((entry, i) => {
      text(`${entry.name}  ${entry.weight} kg`, 532, 62 + i * 24, 16, '#eaf2ff', 'left', 600);
      text(`+${entry.value}c`, 792, 62 + i * 24, 16, '#ffd166', 'right', 750);
    });
  }
}

function drawPrompt() {
  let msg = '';
  if (G.screen !== 'play' || G.shopOpen) return;
  if (G.phase === 'idle') msg = 'Hold SPACE / mouse to charge · release to cast · ↑↓ aim · TAB log & shop';
  else if (G.phase === 'charging') msg = 'Release to cast — further casts reach deeper water';
  else if (G.phase === 'waiting') msg = 'W / S sink or raise the lure · deep water, rarer fish · R reel in';
  else if (G.phase === 'bite') msg = 'STRIKE! Space or click, now!';
  else if (G.phase === 'fight') msg = 'Hold to reel · ease off in the red · slack line lets it escape';
  if (!msg) return;
  const w = ctx.measureText(msg).width;
  panel(W / 2 - 330, H - 52, 660, 38, 'rgba(8,18,32,0.72)');
  text(msg, W / 2, H - 32, 17.5, G.phase === 'bite' ? '#ffd166' : '#dcebfb', 'center', 650);
  void w;
}

function drawPowerBar() {
  if (G.phase !== 'charging') return;
  const x = ANGLER.x - 60; const y = 120; const w = 300; const h = 26;
  panel(x - 14, y - 40, w + 28, 84);
  text('CAST POWER', x, y - 18, 15, '#9fc2ff', 'left', 800);
  rr(x, y, w, h, 8);
  ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.fill();
  const grad = ctx.createLinearGradient(x, 0, x + w, 0);
  grad.addColorStop(0, '#57c785'); grad.addColorStop(0.7, '#f2b544'); grad.addColorStop(1, '#e4572e');
  rr(x, y, w * G.power / 100, h, 8);
  ctx.fillStyle = grad; ctx.fill();
  text(`${Math.round(G.power)}%`, x + w + 4, y + h / 2, 17, '#ffe1a1', 'left', 800);
}

function drawFightBar() {
  if (G.phase !== 'fight' || !G.hooked) return;
  const x = 340; const y = H - 118; const w = 600; const h = 30;
  panel(x - 22, y - 58, w + 44, 118);
  const hkd = G.hooked;
  text(`${hkd.species.name} · ${hkd.weight} kg · worth ${hkd.value}c`, x, y - 34, 20, '#ffe1a1', 'left', 800);
  text(G.surge > 0 ? 'IT SURGES — EASE OFF!' : holding ? 'reeling…' : 'hold to reel', x + w, y - 34, 17,
    G.surge > 0 ? '#ff9d8a' : '#bcd4ee', 'right', 750);
  // tension track with the green zone
  rr(x, y, w, h, 9);
  ctx.fillStyle = '#274b73'; ctx.fill();
  rr(x + w * 0.26, y, w * 0.52, h, 6);
  ctx.fillStyle = 'rgba(87,199,133,0.85)'; ctx.fill();
  rr(x + w * 0.82, y, w * 0.18, h, 6);
  ctx.fillStyle = 'rgba(228,87,46,0.85)'; ctx.fill();
  const mx = x + w * G.tension / 100;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(mx, y - 8); ctx.lineTo(mx - 9, y - 22); ctx.lineTo(mx + 9, y - 22);
  ctx.closePath(); ctx.fill();
  ctx.fillRect(mx - 2.5, y - 4, 5, h + 8);
  text('slack', x + 4, y + h / 2, 13, '#cfe3f7', 'left', 700);
  text('GREEN = gaining', x + w * 0.52, y + h / 2, 14, '#0d2c1c', 'center', 850);
  text('SNAP', x + w - 6, y + h / 2, 13, '#fff', 'right', 850);
  // progress to the dock
  rr(x, y + h + 12, w, 13, 6);
  ctx.fillStyle = 'rgba(255,255,255,0.16)'; ctx.fill();
  rr(x, y + h + 12, w * G.progress, 13, 6);
  ctx.fillStyle = '#ffd166'; ctx.fill();
  text(`to the dock ${Math.round(G.progress * 100)}%`, x + w, y + h + 19, 13.5, '#ffe1a1', 'right', 700);
}

function drawCaughtCard() {
  if (G.phase !== 'caught' || !G.lastCatch) return;
  const c = G.lastCatch;
  const x = 764; const y = 92; const w = 462; const h = 376;
  panel(x, y, w, h, 'rgba(10,24,42,0.93)');
  text('CAUGHT!', x + w / 2, y + 42, 34, '#ffd166', 'center', 900);
  // a little pool inside the card so the fish swims in water
  rr(x + 26, y + 72, w - 52, 132, 14);
  const grad = ctx.createLinearGradient(0, y + 72, 0, y + 204);
  grad.addColorStop(0, '#2e7d9b'); grad.addColorStop(1, '#123f63');
  ctx.fillStyle = grad; ctx.fill();
  ctx.save();
  rr(x + 26, y + 72, w - 52, 132, 14);
  ctx.clip();
  drawFishShape(c.species, x + w / 2, y + 140, 2.15, 1, G.time * 6);
  ctx.restore();
  text(c.species.name, x + w / 2, y + 232, 29, '#ffffff', 'center', 850);
  text(`${c.weight} kg   ·   sold for ${c.value} coins   ·   catch #${G.totalCatches}`, x + w / 2, y + 266, 18, '#cfe3f7', 'center', 650);
  const entry = G.log[c.species.id];
  text(`In your log: ${entry.count} × ${c.species.name}, best ${entry.best} kg, ${entry.value}c all-time`,
    x + w / 2, y + 294, 15.5, '#9fc2ff', 'center', 600);
  button(x + w / 2 - 120, y + h - 58, 240, 44, G.castsLeft > 0 ? `Keep fishing (${G.castsLeft} casts)` : 'See the day', () => afterCatch(), true);
}

function drawMessage() {
  if (G.phase !== 'message') return;
  panel(W / 2 - 300, 120, 600, 104, 'rgba(10,24,42,0.9)');
  text(G.message, W / 2, 158, 32, '#ff9d8a', 'center', 850);
  text(G.messageSub, W / 2, 196, 18, '#cfe3f7', 'center', 600);
}

function drawShop() {
  if (!G.shopOpen) return;
  ctx.fillStyle = 'rgba(4,10,20,0.55)';
  ctx.fillRect(0, 0, W, H);
  const x = 150; const y = 78; const w = 980; const h = 564;
  panel(x, y, w, h, 'rgba(9,20,36,0.96)');
  text('Catch log & dock shop', x + 36, y + 44, 32, '#ffe1a1', 'left', 850);
  text(`Day ${G.day} so far: ${G.dayCatches} fish · ${G.dayCoins} coins · ${G.castsLeft} casts left`,
    x + 36, y + 80, 18, '#cfe3f7', 'left', 600);
  text(`${G.coins} coins`, x + w - 36, y + 44, 26, '#ffd166', 'right', 850);
  // log table (left)
  const lx = x + 36; let ly = y + 128;
  text('SPECIES', lx, ly, 14, '#9fc2ff', 'left', 800);
  text('COUNT', lx + 238, ly, 14, '#9fc2ff', 'right', 800);
  text('BEST', lx + 322, ly, 14, '#9fc2ff', 'right', 800);
  text('EARNED', lx + 420, ly, 14, '#9fc2ff', 'right', 800);
  ly += 14;
  let totalValue = 0;
  for (const s of SPECIES) {
    ly += 34;
    const entry = G.log[s.id];
    drawFishShape(s, lx + 30, ly, 0.5, 1, 1.2, entry ? 1 : 0.28);
    text(entry ? s.name : '??? undiscovered', lx + 72, ly, 17, entry ? '#eaf2ff' : '#5f7896', 'left', 650);
    if (entry) {
      totalValue += entry.value;
      text(`${entry.count}`, lx + 238, ly, 17, '#eaf2ff', 'right', 700);
      text(`${entry.best} kg`, lx + 322, ly, 17, '#eaf2ff', 'right', 600);
      text(`${entry.value}c`, lx + 420, ly, 17, '#ffd166', 'right', 750);
    }
  }
  ly += 44;
  ctx.strokeStyle = 'rgba(159,194,255,0.3)';
  ctx.beginPath(); ctx.moveTo(lx, ly - 22); ctx.lineTo(lx + 420, ly - 22); ctx.stroke();
  text(`All-time: ${G.totalCatches} fish · biggest ${G.biggest} kg · ${totalValue}c earned`,
    lx, ly, 17.5, '#ffe1a1', 'left', 750);
  // shop (right)
  const sx = x + 520;
  text('TACKLE SHOP — keys 1-4 or click', sx, y + 128, 14, '#9fc2ff', 'left', 800);
  UPGRADES.forEach((up, i) => {
    const uy = y + 156 + i * 92;
    const level = G.upgrades[up.id];
    const maxed = level >= up.costs.length;
    rr(sx, uy, 424, 80, 14);
    ctx.fillStyle = 'rgba(23,44,70,0.85)'; ctx.fill();
    ctx.strokeStyle = 'rgba(159,194,255,0.35)'; ctx.stroke();
    text(`${i + 1}. ${up.name}`, sx + 18, uy + 26, 20, '#ffffff', 'left', 800);
    text(up.desc, sx + 18, uy + 54, 15, '#bcd4ee', 'left', 550);
    for (let p = 0; p < 3; p += 1) {
      ctx.beginPath(); ctx.arc(sx + 252 + p * 24, uy + 26, 8, 0, Math.PI * 2);
      ctx.fillStyle = p < level ? '#ffd166' : 'rgba(255,255,255,0.18)';
      ctx.fill();
    }
    if (maxed) text('MAX', sx + 406, uy + 52, 17, '#57c785', 'right', 850);
    else {
      const cost = up.costs[level];
      button(sx + 300, uy + 38, 106, 34, `${cost}c`, () => buyUpgrade(i), G.coins >= cost);
    }
  });
  button(x + w / 2 - 110, y + h - 62, 220, 44, 'Back to fishing (Tab)', () => { G.shopOpen = false; sfx.ui(); }, true);
}

function drawTitle() {
  if (G.screen !== 'title') return;
  panel(330, 92, 620, 392, 'rgba(8,18,34,0.88)');
  text('MOONPOOL', W / 2, 168, 64, '#ffe9b8', 'center', 900);
  text('A N G L E R', W / 2, 226, 40, '#9fc2ff', 'center', 800);
  text('Cast into the moonlit pool. Sink the lure deep for rare fish,', W / 2, 282, 19, '#dcebfb', 'center', 600);
  text('strike on the bite, and work the tension without snapping.', W / 2, 310, 19, '#dcebfb', 'center', 600);
  text('12 casts a day · sell every catch · upgrade your tackle', W / 2, 348, 17, '#ffd166', 'center', 700);
  text('Hold SPACE / mouse: charge cast · W/S: lure depth · TAB: log & shop · M: mute',
    W / 2, 384, 15.5, '#9db8d6', 'center', 600);
  button(W / 2 - 130, 408, 260, 54, 'Start fishing', () => { sfx.ui(); startDay(); }, true);
}

function drawDayEnd() {
  if (G.screen !== 'dayend') return;
  ctx.fillStyle = 'rgba(4,10,20,0.45)';
  ctx.fillRect(0, 0, W, H);
  const x = 340; const y = 104; const w = 600; const h = 500;
  panel(x, y, w, h, 'rgba(9,20,36,0.95)');
  text(`Day ${G.day} — the day's worth`, W / 2, y + 52, 34, '#ffe1a1', 'center', 850);
  text(`${G.dayCatches} fish caught · ${G.dayCoins} coins earned · ${G.coins} coins in purse`,
    W / 2, y + 94, 19, '#dcebfb', 'center', 650);
  let ly = y + 140;
  if (!G.dayLog.length) {
    text('An empty bucket. The pool keeps its secrets tonight.', W / 2, ly + 30, 18, '#9db8d6', 'center', 600);
    ly += 80;
  }
  for (const entry of G.dayLog.slice(0, 8)) {
    text(entry.name, x + 70, ly, 19, '#eaf2ff', 'left', 650);
    text(`${entry.weight} kg`, x + 380, ly, 19, '#bcd4ee', 'right', 600);
    text(`+${entry.value}c`, x + w - 70, ly, 19, '#ffd166', 'right', 800);
    ly += 36;
  }
  if (G.dayLog.length > 8) {
    text(`…and ${G.dayLog.length - 8} more in the log`, W / 2, ly, 16, '#9db8d6', 'center', 600);
    ly += 32;
  }
  text(`All-time: ${G.totalCatches} fish · biggest ${G.biggest} kg · ${SPECIES.filter((s) => G.log[s.id]).length}/${SPECIES.length} species found`,
    W / 2, y + h - 128, 17, '#9fc2ff', 'center', 650);
  button(W / 2 - 250, y + h - 86, 240, 52, 'Shop & log', () => { G.shopOpen = true; sfx.ui(); });
  button(W / 2 + 10, y + h - 86, 240, 52, `Start day ${G.day + 1}`, () => { G.day += 1; sfx.ui(); startDay(); }, true);
}

function draw() {
  G.buttons = [];
  drawScene();
  // ambient fish
  for (const f of G.fish) {
    if (G.hooked && f === G.approaching) continue;
    drawFishShape(f.species, f.x, f.y, f.size, f.dir, f.phase * 3);
  }
  // bubbles
  ctx.fillStyle = 'rgba(210,240,255,0.5)';
  for (let i = 0; i < 26; i += 1) {
    const bx = 380 + ((i * 211) % 860);
    const by = BOTTOM - ((G.time * (14 + (i % 5) * 5) + i * 67) % 380);
    ctx.beginPath(); ctx.arc(bx + Math.sin(G.time * 2 + i) * 4, by, 1.8 + (i % 3), 0, Math.PI * 2); ctx.fill();
  }
  const tip = drawDockAndAngler();
  drawLineAndLure(tip);
  if (G.phase === 'fight' && G.hooked) {
    const h = G.hooked;
    const size = 0.85 + h.weight * 0.09;
    drawFishShape(h.species, h.x, h.y, size, h.x > ANGLER.x + 200 ? -1 : 1, G.time * 11);
    // spray where the line meets the surface
    if (rng() < 0.35) splash(h.x - 30, SURFACE, 2);
  }
  if (G.phase === 'caught' && G.lastCatch) {
    drawFishShape(G.lastCatch.species, ANGLER.x + 150, SURFACE - 66, 0.95, -1, G.time * 9);
  }
  // ripples + splash particles
  ctx.strokeStyle = 'rgba(220,245,255,0.55)';
  for (const r of G.ripples) {
    ctx.globalAlpha = Math.max(0, 0.7 - r.t * 0.45);
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(r.x, r.y, r.r, r.r * 0.24, 0, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(225,246,255,0.9)';
  for (const p of G.particles) {
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
  }
  // fireflies over the dock
  ctx.fillStyle = 'rgba(255,230,150,0.85)';
  for (let i = 0; i < 14; i += 1) {
    const fx = 60 + ((i * 149) % 700) + Math.sin(G.time * 0.7 + i * 2.1) * 22;
    const fy = 180 + ((i * 83) % 110) + Math.cos(G.time * 0.9 + i * 1.7) * 14;
    ctx.globalAlpha = 0.35 + 0.65 * Math.abs(Math.sin(G.time * 1.4 + i));
    ctx.beginPath(); ctx.arc(fx, fy, 2.4, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  if (G.screen !== 'title') drawHUD();
  drawPowerBar();
  drawFightBar();
  drawCaughtCard();
  drawMessage();
  drawPrompt();
  drawTitle();
  drawDayEnd();
  drawShop();
}

// ---------------------------------------------------------------- input
function toLogical(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) / rect.width * W,
    y: (event.clientY - rect.top) / rect.height * H,
  };
}
function pressButton(pos) {
  for (const b of G.buttons) {
    if (pos.x >= b.x && pos.x <= b.x + b.w && pos.y >= b.y && pos.y <= b.y + b.h) {
      b.action();
      return true;
    }
  }
  return false;
}
canvas.addEventListener('pointerdown', (event) => {
  const pos = toLogical(event);
  if (pressButton(pos)) return;
  if (G.screen === 'title') { startDay(); return; }
  if (G.phase === 'caught') { afterCatch(); return; }
  holding = true;
  beginCharge();
});
window.addEventListener('pointerup', () => {
  if (holding && G.phase === 'charging') releaseCast();
  holding = false;
});
canvas.addEventListener('pointermove', (event) => {
  if (G.screen === 'play' && G.phase === 'idle' && !G.shopOpen) {
    const pos = toLogical(event);
    const dx = pos.x - (ANGLER.x + 34);
    const dy = (ANGLER.y - 92) - pos.y;
    if (dx > 30) G.aim = clamp(Math.atan2(dy, dx), 0.12, 1.25);
  }
});
window.addEventListener('keydown', (event) => {
  if (event.code === 'Tab') event.preventDefault();
  if (event.repeat) return;
  keys.add(event.code);
  if (event.code === 'KeyM') { setMuted(!isMuted()); announce(isMuted() ? 'Muted.' : 'Sound on.'); }
  if (event.code === 'Tab' && G.screen !== 'title') {
    G.shopOpen = !G.shopOpen;
    sfx.ui();
    return;
  }
  if (G.shopOpen) {
    const digit = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(event.code);
    if (digit >= 0) buyUpgrade(digit);
    if (event.code === 'Escape') G.shopOpen = false;
    return;
  }
  if (event.code === 'Space') {
    event.preventDefault();
    if (G.screen === 'title') { startDay(); return; }
    if (G.screen === 'dayend') { G.day += 1; startDay(); return; }
    if (G.phase === 'caught') { afterCatch(); return; }
    holding = true;
    beginCharge();
  }
  if (event.code === 'Enter') {
    if (G.screen === 'title') startDay();
    else if (G.phase === 'caught') afterCatch();
    else if (G.screen === 'dayend') { G.day += 1; startDay(); }
  }
  if (event.code === 'KeyR' && (G.phase === 'waiting' || G.phase === 'bite')) {
    G.phase = 'idle';
    G.approaching = null;
    sfx.plip();
    announce('Reeled in. Cast again when ready.');
  }
});
window.addEventListener('keyup', (event) => {
  keys.delete(event.code);
  if (event.code === 'Space') {
    if (holding && G.phase === 'charging') releaseCast();
    holding = false;
  }
});

// ---------------------------------------------------------------- shots
// Deterministic screenshot scenes (?shot=title|fight|caught|shop): real
// game states staged through the same functions play uses, so the frame
// is honest and the same seed always gives the same picture.
function stageShot(name) {
  G.time = 14.25;
  if (name === 'title') {
    G.screen = 'title';
    G.castsLeft = 4;
    return;
  }
  startDay();
  G.day = 2;
  G.castsLeft = 7;
  G.coins = 186;
  G.dayCoins = 96;
  G.dayCatches = 4;
  G.totalCatches = 13;
  G.biggest = 3.9;
  G.upgrades = { rod: 1, line: 1, lure: 2, lantern: 1 };
  G.log = {
    minnow: { count: 4, best: 0.5, value: 21 },
    perch: { count: 3, best: 1.4, value: 38 },
    darter: { count: 2, best: 1.0, value: 29 },
    trout: { count: 2, best: 2.6, value: 57 },
    catfish: { count: 1, best: 3.9, value: 48 },
    koi: { count: 1, best: 2.2, value: 74 },
  };
  G.dayLog = [
    { name: 'Ember Koi', weight: 2.2, value: 74 },
    { name: 'Glass Trout', weight: 1.8, value: 31 },
    { name: 'Amber Perch', weight: 1.1, value: 14 },
  ];
  if (name === 'fight') {
    G.lure.x = 880;
    G.lure.depth = 0.62;
    const species = SPECIES.find((s) => s.id === 'catfish');
    G.hooked = { species, weight: 3.9, value: 58, x: 760, y: 470, stamina: 0.7 };
    G.phase = 'fight';
    G.tension = 64;
    G.progress = 0.46;
    G.surge = 0;
    holding = true;
    splash(724, SURFACE, 16);
  } else if (name === 'caught') {
    const species = SPECIES.find((s) => s.id === 'koi');
    G.lastCatch = { species, weight: 2.2, value: 74, x: 0, y: 0, stamina: 0 };
    G.phase = 'caught';
    splash(ANGLER.x + 150, SURFACE, 22);
  } else if (name === 'shop') {
    G.phase = 'idle';
    G.shopOpen = true;
  }
}
if (SHOT) stageShot(SHOT);

// ---------------------------------------------------------------- loop
function resize() {
  const scale = Math.min(window.innerWidth / W, window.innerHeight / H);
  canvas.width = Math.round(W * scale * (window.devicePixelRatio || 1));
  canvas.height = Math.round(H * scale * (window.devicePixelRatio || 1));
  canvas.style.width = `${W * scale}px`;
  canvas.style.height = `${H * scale}px`;
  canvas.style.margin = `${(window.innerHeight - H * scale) / 2}px ${(window.innerWidth - W * scale) / 2}px`;
}
window.addEventListener('resize', resize);
resize();

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!SHOT) update(dt);
  else {
    // keep splash particles alive in shot scenes, freeze the rest
    for (const p of G.particles) { p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 520 * dt; }
    G.particles = G.particles.filter((p) => p.t < p.life);
    for (const r of G.ripples) { r.t += dt; r.r += 46 * dt; }
    G.ripples = G.ripples.filter((r) => r.t < 1.6);
  }
  const sx = canvas.width / W;
  const sy = canvas.height / H;
  ctx.setTransform(sx, 0, 0, sy, 0, 0);
  draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
