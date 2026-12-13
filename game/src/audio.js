// Every sound is synthesized with WebAudio: water, splashes, the reel's
// click, and a small plucked tune when a fish lands. No audio files.

let ctx = null;
let muted = false;

export function setMuted(value) { muted = value; }
export function isMuted() { return muted; }

function ensure() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return ctx; }
  try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { ctx = null; }
  return ctx;
}

function tone(freq, dur, type = 'sine', gain = 0.12, slideTo = null, delay = 0) {
  if (muted || !ensure()) return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t0 + dur);
  amp.gain.setValueAtTime(0, t0);
  amp.gain.linearRampToValueAtTime(gain, t0 + 0.015);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(amp).connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

function noise(dur, filterFreq, gain = 0.15, delay = 0) {
  if (muted || !ensure()) return;
  const t0 = ctx.currentTime + delay;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = filterFreq;
  const amp = ctx.createGain();
  amp.gain.value = gain;
  src.connect(filter).connect(amp).connect(ctx.destination);
  src.start(t0);
}

export const sfx = {
  cast() { noise(0.35, 1800, 0.06); tone(620, 0.3, 'sine', 0.04, 180); },
  splash(big = false) { noise(big ? 0.5 : 0.3, big ? 900 : 1400, big ? 0.22 : 0.12); tone(big ? 160 : 240, 0.25, 'sine', 0.08, 70); },
  plip() { tone(880, 0.12, 'sine', 0.07, 420); },
  bite() { tone(1180, 0.1, 'square', 0.05); tone(1180, 0.12, 'square', 0.05, null, 0.13); },
  reelClick() { noise(0.03, 3200, 0.05); },
  strain() { tone(90, 0.18, 'sawtooth', 0.035, 70); },
  snap() { noise(0.12, 4000, 0.2); tone(1400, 0.2, 'square', 0.06, 200); },
  escape() { noise(0.4, 700, 0.14); tone(300, 0.35, 'sine', 0.07, 110); },
  caught(rare = false) {
    const notes = rare ? [523, 659, 784, 1047, 1319] : [523, 659, 784];
    notes.forEach((n, i) => tone(n, 0.32, 'triangle', 0.11, null, i * 0.1));
    noise(0.45, 1000, 0.12);
  },
  coin() { tone(1320, 0.09, 'square', 0.045); tone(1760, 0.16, 'square', 0.045, null, 0.07); },
  buy() { sfx.coin(); tone(880, 0.2, 'triangle', 0.09, null, 0.14); },
  deny() { tone(180, 0.18, 'square', 0.05, 140); },
  ui() { tone(700, 0.06, 'triangle', 0.05); },
};
