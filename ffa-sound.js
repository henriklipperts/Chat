// Free for All Shooter: alle Töne entstehen im Gerät (WebAudio), es werden keine Dateien geladen.
let A = null, out = null, noise = null, on = true;
export const setSound = v => { on = v; if (out) out.gain.value = v ? .5 : 0; };
// erst nach einer Berührung erlaubt (iOS)
export function wake() {
  try {
    if (!A) {
      A = new (window.AudioContext || window.webkitAudioContext)(); out = A.createGain(); out.gain.value = on ? .5 : 0; const c = A.createDynamicsCompressor(); out.connect(c); c.connect(A.destination);
      noise = A.createBuffer(1, A.sampleRate, A.sampleRate); const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (A.state !== 'running') A.resume().catch(() => {});
  } catch { A = null; }
}
export function stop() { try { A?.close(); } catch {} A = out = noise = null; }
function bus(v, pan) { const g = A.createGain(); g.gain.value = v; if (pan && A.createStereoPanner) { const p = A.createStereoPanner(); p.pan.value = pan; g.connect(p); p.connect(out); } else g.connect(out); return g; }
function hiss(to, { f = 1500, q = .7, len = .15, v = 1, type = 'lowpass', at = 0, end = null }) {
  const t = A.currentTime + at, s = A.createBufferSource(), b = A.createBiquadFilter(), g = A.createGain(); s.buffer = noise; s.loop = true; b.type = type; b.Q.value = q; b.frequency.setValueAtTime(f, t); if (end) b.frequency.exponentialRampToValueAtTime(end, t + len);
  g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.001, t + len); s.connect(b); b.connect(g); g.connect(to); s.start(t, Math.random() * .8); s.stop(t + len + .02);
}
function tone(to, { f = 440, e = null, len = .12, v = .5, type = 'sine', at = 0 }) {
  const t = A.currentTime + at, o = A.createOscillator(), g = A.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); if (e) o.frequency.exponentialRampToValueAtTime(e, t + len);
  g.gain.setValueAtTime(.0001, t); g.gain.linearRampToValueAtTime(v, t + .006); g.gain.exponentialRampToValueAtTime(.001, t + len); o.connect(g); g.connect(to); o.start(t); o.stop(t + len + .02);
}
const S = {
  pistol: b => { hiss(b, { f: 3200, end: 500, len: .13, v: .8 }); tone(b, { f: 210, e: 60, len: .1, v: .6, type: 'square' }); },
  rifle: b => { hiss(b, { f: 2600, end: 400, len: .11, v: .75 }); tone(b, { f: 160, e: 50, len: .09, v: .6, type: 'sawtooth' }); },
  shotgun: b => { hiss(b, { f: 2200, end: 160, len: .34, v: 1.2 }); tone(b, { f: 120, e: 34, len: .25, v: 1 }); hiss(b, { f: 2500, q: 3, type: 'bandpass', len: .05, v: .5, at: .42 }); hiss(b, { f: 1800, q: 3, type: 'bandpass', len: .05, v: .5, at: .55 }); },
  sniper: b => { hiss(b, { f: 5200, end: 200, len: .5, v: 1.2 }); tone(b, { f: 190, e: 30, len: .32, v: 1 }); hiss(b, { f: 900, end: 200, len: .9, v: .25, at: .08 }); },
  step: b => hiss(b, { f: 520, len: .07, v: .5 }), thud: b => { hiss(b, { f: 300, len: .14, v: .9 }); tone(b, { f: 90, e: 45, len: .12, v: .5 }); }, jump: b => hiss(b, { f: 700, len: .08, v: .3 }),
  land: b => { hiss(b, { f: 420, len: .25, v: 1 }); tone(b, { f: 100, e: 40, len: .2, v: .7 }); },
  reload: b => { hiss(b, { f: 2600, q: 5, type: 'bandpass', len: .05, v: .9 }); hiss(b, { f: 1700, q: 5, type: 'bandpass', len: .05, v: .7, at: .16 }); }, reloaded: b => { hiss(b, { f: 3000, q: 6, type: 'bandpass', len: .05, v: 1 }); tone(b, { f: 720, len: .04, v: .15, type: 'square' }); },
  swap: b => hiss(b, { f: 2100, q: 3, type: 'bandpass', len: .07, v: .5 }), empty: b => tone(b, { f: 900, e: 700, len: .03, v: .25, type: 'square' }),
  hit: b => tone(b, { f: 1250, e: 900, len: .06, v: .4, type: 'triangle' }), head: b => { tone(b, { f: 1900, len: .1, v: .45, type: 'triangle' }); tone(b, { f: 2850, len: .12, v: .2, at: .02 }); },
  hurt: b => { tone(b, { f: 240, e: 110, len: .16, v: .7, type: 'sawtooth' }); hiss(b, { f: 700, len: .1, v: .5 }); },
  kill: b => { [660, 880, 1320].forEach((f, i) => tone(b, { f, len: .16, v: .4, type: 'triangle', at: i * .07 })); }, dead: b => { [330, 262, 196].forEach((f, i) => tone(b, { f, len: .26, v: .45, type: 'triangle', at: i * .13 })); },
  chest: b => { [523, 659, 784, 1047].forEach((f, i) => tone(b, { f, len: .18, v: .3, type: 'triangle', at: i * .06 })); }, heal: b => tone(b, { f: 380, e: 520, len: .3, v: .2 }), healed: b => { tone(b, { f: 620, len: .14, v: .35 }); tone(b, { f: 930, len: .2, v: .35, at: .1 }); },
  zone: b => { [0, .28].forEach(at => tone(b, { f: 440, e: 330, len: .24, v: .4, type: 'square', at })); }, burn: b => hiss(b, { f: 1800, end: 600, len: .2, v: .4 }),
  end: b => { [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(b, { f, len: .28, v: .35, type: 'triangle', at: i * .13 })); }, tick: b => tone(b, { f: 880, len: .06, v: .25 }),
};
// name, eigene Position und Blickrichtung (me) und Ort des Tons (p); ohne p direkt am Ohr
export function play(name, me, p, vol = 1) {
  if (!A || !on || A.state !== 'running' || !S[name]) return; let v = vol, pan = 0;
  if (p && p !== me) { const dx = p.x - me.x, dz = p.z - me.z, d = Math.hypot(dx, dz, p.y - me.y), far = name === 'step' ? 14 : 75; if (d > far) return; v *= Math.pow(1 - d / far, 1.6); pan = d > 1 ? (dx * Math.cos(me.yaw) - dz * Math.sin(me.yaw)) / d * .75 : 0; }
  if (v < .01) return; try { S[name](bus(v, pan)); } catch {}
}
