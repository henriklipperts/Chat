// Free for All Shooter: 3D-Ego-Shooter im Klötzchen-Look (von games.js erst beim Öffnen geladen).
// Allein gegen Computer-Gegner (alles nur auf diesem Gerät) oder mit Freunden (ffa-net.js, migration-45.sql).
// Hier: Fenster, Menü, Steuerung (Touch, Maus, Tastatur), Anzeigen und die Bildschleife.
// Regeln: ffa-rules.js · Computer-Gegner: ffa-bots.js · Map: ffa-world.js · 3D: ffa-gfx.js · Töne: ffa-sound.js
import { makeWorld, buildNav, B, LOOK, SX, SY, SZ, PLACES } from './ffa-world.js';
import { newGame, step, ranking, noInput, weapon, WEAPONS, WKEYS, HEALS, ROUND, RESPAWN, SHIP, MAX_HP, MAX_SH, outside, spreadOf, healCount, canSee, dirOf } from './ffa-rules.js';
import { think } from './ffa-bots.js';
import { makeGfx } from './ffa-gfx.js';
import { gunIcon } from './ffa-models.js';
import * as SND from './ffa-sound.js';
import * as FR from './ffa-room.js';
import { makeNet, MAX } from './ffa-net.js';

let C = null, S = null, W = null;                  // Hilfen aus app.js, offenes Spiel, Map (bleibt im Speicher)
const mk = (...a) => C.mk(...a);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const LEVELS = [['easy', 'Leicht'], ['medium', 'Mittel'], ['hard', 'Schwer']];
const hex = c => '#' + c.toString(16).padStart(6, '0');
const coarse = () => matchMedia('(pointer:coarse)').matches || navigator.maxTouchPoints > 0 && !matchMedia('(pointer:fine)').matches;

/* ---------- Gemerkte Einstellungen (nur auf diesem Gerät) ---------- */
const DEF = { load: ['rifle', 'shotgun'], heal: 'band', bots: 5, level: 'medium', sens: 1, lefty: false, sound: true, fps: false, q: 1, rounds: 0, wins: 0, best: 0 };
function prefs() {
  let p = {}; try { p = JSON.parse(C.lsGet('ffa-v1', '{}')) || {}; } catch {}
  p = { ...DEF, ...p };
  if (!Array.isArray(p.load) || p.load.length !== 2 || p.load.some(k => !WEAPONS[k]) || p.load[0] === p.load[1]) p.load = [...DEF.load];
  if (!HEALS[p.heal]) p.heal = 'band'; if (!LEVELS.some(l => l[0] === p.level)) p.level = 'medium';
  p.bots = clamp(Math.round(+p.bots) || 5, 1, 7); p.sens = clamp(+p.sens || 1, .3, 2.5); p.q = clamp(+p.q || 1, .5, 1);
  return p;
}
const save = () => C.lsSet('ffa-v1', JSON.stringify(S.p));

function css() {
  return new Promise(res => {
    if (document.querySelector('link[href="ffa.css"]')) return res();
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'ffa.css'; l.onload = l.onerror = () => res(); document.head.append(l);
  });
}
function btn(cls, txt, fn, label) { const b = mk('button', cls, txt); b.type = 'button'; if (label) { b.setAttribute('aria-label', label); b.title = label; } if (fn) b.onclick = e => { e.stopPropagation(); SND.wake(); fn(e); }; return b; }

/* ---------- Öffnen und Schließen ---------- */
export async function open(ctx, o = {}) {
  C = ctx; if (S) { if (o.join && S.net?.row.id !== o.join && S.mode === 'menu') enterRoom(o.join); return; }
  await css();
  const root = mk('div', 'ffa'); root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'Free for All Shooter');
  const cv = mk('canvas', 'ffa-cv'), hud = mk('div', 'ffa-hud'), ov = mk('div', 'ffa-ov'); root.append(cv, hud, ov); document.body.append(root); document.body.classList.add('ffa-on');
  S = { root, cv, hud, ov, o, p: prefs(), mode: 'load', G: null, net: null, gfx: null, raf: 0, last: 0, yaw: 0, pitch: 0, keys: new Set(), roles: new Map(), joy: null, inp: noInput(), mouse: { fire: false, ads: false }, touch: coarse(), t: 0, el: {}, cache: {}, fpsN: 0, fpsT: 0, slow: 0, wl: null, off: [] };
  SND.setSound(S.p.sound);
  const ld = mk('div', 'ffa-load'); ld.append(mk('b', null, 'Free for All Shooter'), mk('span', null, 'Die Insel wird gebaut…')); ov.append(ld);
  const st = S; await new Promise(r => setTimeout(r, 40)); if (S !== st) return;
  try { W ||= makeWorld(); buildNav(W); S.gfx = makeGfx(cv, W); }
  catch (e) { console.warn('ffa', e); close(); C.toast('Dieses Gerät kann das 3D-Spiel nicht anzeigen.'); return; }
  bind(); buildHud(); S.demo = newGame(W, { bots: 0, seed: 7 }); S.off.push(FR.onRow(g => S?.net?.update(g))); layout(); menu();
  S.last = performance.now(); S.raf = requestAnimationFrame(frame);
  if (o.join) enterRoom(o.join); else if (o.room) openRoom(o.room);
}
export function close() {
  const s = S; if (!s) return; s.net?.leave(); S = null;
  cancelAnimationFrame(s.raf); s.off.forEach(f => f()); if (document.pointerLockElement) document.exitPointerLock?.(); s.wl?.release?.().catch?.(() => {});
  try { s.gfx?.dispose(); } catch {} SND.stop(); s.root.remove(); document.body.classList.remove('ffa-on'); s.o.closed?.();
}
// Tab verlassen oder Anruf angenommen: anhalten (mit Freunden läuft die Runde weiter, ein Spielleiter im Hintergrund gibt ab)
export function hide() { if (S?.net && document.hidden) S.net.handOver(); if (S?.mode === 'play') pause(); }
export const pauseLive = () => S?.net?.pauseLive();
export const resumeLive = () => S?.net?.wake();
export const isOpen = () => !!S;

function on(t, ev, fn, opt) { t.addEventListener(ev, fn, opt); S.off.push(() => t.removeEventListener(ev, fn, opt)); }

/* ---------- Größe, Drehung, Auflösung ---------- */
function layout() {
  if (!S?.gfx) return; const vw = innerWidth, vh = innerHeight, rot = (S.mode === 'play' || S.mode === 'pause') && S.touch && vh > vw && vw < 600;
  S.rot = rot; S.root.classList.toggle('rot', rot); S.root.classList.toggle('lefty', S.p.lefty); S.root.classList.toggle('touch', S.touch);
  S.w = rot ? vh : vw; S.h = rot ? vw : vh; S.root.classList.toggle('slim', S.w < 760); S.root.style.width = S.w + 'px'; S.root.style.height = S.h + 'px'; S.vw = vw;
  const cap = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(2.4e6 / (S.w * S.h))); S.gfx.size(S.w, S.h, Math.max(.5, cap * S.p.q));
}
const pt = e => S.rot ? { x: e.clientY, y: S.vw - e.clientX } : { x: e.clientX, y: e.clientY };
// Wird es ruckelig, sinkt die Auflösung von selbst (und bleibt für das nächste Mal gemerkt)
function adapt(ms) {
  S.fpsN++; S.fpsT += ms; if (S.fpsT < 1000) return;
  const fps = S.fpsN * 1000 / S.fpsT; S.fps = fps; S.fpsN = S.fpsT = 0;
  if (S.p.fps) set('fps', Math.round(fps) + ' Bilder/s · ' + Math.round(S.p.q * 100) + ' %' + (S.net && S.mode === 'play' && !S.net.isHost() ? ' · ' + S.net.ping() + ' ms' : ''));
  if (S.mode !== 'play') return;
  if (fps < 48) { if (++S.slow >= 2 && S.p.q > .5) { S.p.q = Math.max(.5, S.p.q * .86); S.slow = 0; save(); layout(); } } else S.slow = 0;
}

/* ---------- Eingaben ---------- */
function bind() {
  const r = S.root;
  on(window, 'resize', () => setTimeout(() => S && layout(), 60)); on(window, 'orientationchange', () => setTimeout(() => S && layout(), 250));
  on(document, 'visibilitychange', () => { if (document.hidden) hide(); else if (S.net) { S.net.wake(); wakeLock(); } }); on(window, 'pagehide', () => S.net?.leave()); on(window, 'blur', () => { S.keys.clear(); S.mouse.fire = S.mouse.ads = false; });
  on(window, 'keydown', key, true); on(window, 'keyup', e => { S.keys.delete(e.code); if (S.mode === 'play') e.stopPropagation(); }, true);
  on(r, 'contextmenu', e => e.preventDefault());
  on(r, 'touchmove', e => { if (S.mode === 'play') e.preventDefault(); }, { passive: false }); on(r, 'touchstart', e => { if (S.mode === 'play' && e.cancelable) e.preventDefault(); }, { passive: false });
  on(r, 'pointerdown', down); on(r, 'pointermove', moveP); on(r, 'pointerup', up); on(r, 'pointercancel', up);
  on(r, 'wheel', e => { if (S.mode === 'play') S.inp.slot = 1 - me().cur; }, { passive: true });
  on(document, 'mousemove', e => { if (S.mode === 'play' && document.pointerLockElement === S.cv) turn(e.movementX, e.movementY, .0022); });
  on(document, 'pointerlockchange', () => { if (document.pointerLockElement === S.cv) S.locked = true; else if (S.locked) { S.locked = false; if (S.mode === 'play') pause(); } });
  on(S.cv, 'webglcontextlost', e => { e.preventDefault(); hide(); });
}
const me = () => S.G.me;
function turn(dx, dy, k) {
  if (me().st === 'dead') return; const s = k * S.p.sens * (S.gfx.fov / 62) * (S.assist || 1);
  S.yaw -= dx * s; S.pitch = clamp(S.pitch - dy * s, -1.5, 1.5);
}
function key(e) {
  if (!S || document.querySelector('#modal:not(.hidden)')) return;
  if (e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); if (S.mode === 'play') pause(); else if (S.mode === 'pause') resume(); else if (S.mode === 'menu' || S.mode === 'end') close(); return; }
  if (S.mode !== 'play' || e.metaKey || e.altKey) return;
  e.stopPropagation(); if (/^(Space|Tab|Arrow|Digit|Key)/.test(e.code) && !e.ctrlKey) e.preventDefault();
  S.keys.add(e.code); if (e.repeat) return;
  if (e.code === 'Digit1') S.inp.slot = 0; else if (e.code === 'Digit2') S.inp.slot = 1; else if (e.code === 'KeyQ') S.inp.slot = 1 - me().cur; else if (e.code === 'KeyR') S.inp.reload = true; else if (e.code === 'KeyH') S.inp.heal = true;
}
function lock() { if (S.touch || document.pointerLockElement === S.cv) return; try { S.cv.requestPointerLock?.()?.catch?.(() => {}); } catch {} }
function down(e) {
  if (S.mode !== 'play') return; if (e.target.closest?.('.ffa-ov button, .ffa-ov input, .ffa-pick')) return;
  SND.wake(); const act = e.target.closest?.('[data-act]')?.dataset.act, p = pt(e);
  if (e.pointerType === 'mouse') {
    if (act) { press(act); return; } if (!S.locked) lock();
    if (e.button === 0) S.mouse.fire = true; if (e.button === 2) S.mouse.ads = true; return;
  }
  if (!S.touch) { S.touch = true; layout(); }
  if (act === 'fire') { S.roles.set(e.pointerId, { r: 'fire', ...p }); S.el.fire.classList.add('on'); return; }
  if (act === 'jump') { S.roles.set(e.pointerId, { r: 'jump', ...p }); return; }
  if (act) { press(act); return; }
  const left = S.p.lefty ? p.x > S.w * .58 : p.x < S.w * .42;
  if (left && ![...S.roles.values()].some(r => r.r === 'joy')) { S.roles.set(e.pointerId, { r: 'joy', ...p, x0: p.x, y0: p.y }); S.joy = [0, 0]; const j = S.el.joy; j.style.left = p.x + 'px'; j.style.top = p.y + 'px'; j.classList.add('on'); }
  else S.roles.set(e.pointerId, { r: 'look', ...p });
}
const JR = 52;
function moveP(e) {
  if (S.mode !== 'play') return; const r = S.roles.get(e.pointerId);
  if (!r) return;
  const p = pt(e), dx = p.x - r.x, dy = p.y - r.y; r.x = p.x; r.y = p.y;
  if (r.r === 'joy') {
    let x = p.x - r.x0, y = p.y - r.y0; const l = Math.hypot(x, y); if (l > JR) { r.x0 += x * (1 - JR / l); r.y0 += y * (1 - JR / l); x *= JR / l; y *= JR / l; const j = S.el.joy; j.style.left = r.x0 + 'px'; j.style.top = r.y0 + 'px'; }
    const k = l < 7 ? 0 : Math.min(1, l / (JR * .8)) / (Math.hypot(x, y) || 1); S.joy = [x * k, -y * k]; S.el.nub.style.transform = `translate(${x}px,${y}px)`;
  } else turn(dx, dy, .0062);                                                // auch auf dem Schießen-Knopf weiter zielen
}
function up(e) {
  if (e.pointerType === 'mouse') { if (e.button === 0) S.mouse.fire = false; if (e.button === 2) S.mouse.ads = false; }
  const r = S.roles.get(e.pointerId); if (!r) return; S.roles.delete(e.pointerId);
  if (r.r === 'joy') dropJoy(); if (r.r === 'fire') S.el.fire.classList.remove('on');
}
function dropJoy() { S.joy = null; S.el.joy.classList.remove('on'); S.el.nub.style.transform = ''; }
function press(a) {
  if (a === 'ads') S.adsOn = !S.adsOn; else if (a === 'reload') S.inp.reload = true; else if (a === 'heal') S.inp.heal = true; else if (a === 'w0') S.inp.slot = 0; else if (a === 'w1') S.inp.slot = 1; else if (a === 'pause') pause(); else if (a === 'jump') S.jumpOnce = true;
}
function clearInput() { S.keys.clear(); S.roles.clear(); S.mouse.fire = S.mouse.ads = false; S.adsOn = false; S.jumpOnce = false; S.inp = noInput(); if (S.el.joy) { dropJoy(); S.el.fire.classList.remove('on'); } }
function gather() {
  const k = S.keys, has = c => k.has(c), i = S.inp, r = [...S.roles.values()];
  i.mx = (has('KeyD') || has('ArrowRight') ? 1 : 0) - (has('KeyA') || has('ArrowLeft') ? 1 : 0); i.mz = (has('KeyW') || has('ArrowUp') ? 1 : 0) - (has('KeyS') || has('ArrowDown') ? 1 : 0);
  if (S.joy) { i.mx = S.joy[0]; i.mz = S.joy[1]; }
  i.jump = has('Space') || S.jumpOnce || r.some(x => x.r === 'jump'); i.fire = S.mouse.fire || r.some(x => x.r === 'fire'); i.ads = S.mouse.ads || !!S.adsOn; i.yaw = S.yaw; i.pitch = S.pitch; return i;
}

/* ---------- Anzeigen im Spiel ---------- */
function set(k, v, prop = 'textContent') { const c = k + prop; if (S.cache[c] === v || !S.el[k]) return; S.cache[c] = v; if (prop === 'textContent') S.el[k].textContent = v; else S.el[k].style.setProperty(prop, v); }
function cls(k, c, v) { const id = k + '.' + c; if (S.cache[id] === v) return; S.cache[id] = v; S.el[k].classList.toggle(c, v); }
function buildHud() {
  const h = S.hud, E = S.el = {}, el = (k, c, par = h, tag = 'div', txt) => { const x = mk(tag, c, txt); E[k] = x; par.append(x); return x; };
  el('vig', 'ffa-vig'); el('scope', 'ffa-scope'); el('cross', 'ffa-cross'); for (let i = 0; i < 4; i++) E.cross.append(mk('i')); el('mark', 'ffa-mark'); for (let i = 0; i < 4; i++) E.mark.append(mk('i')); el('dirs', 'ffa-dirs'); el('nums', 'ffa-nums');
  const tl = el('tl', 'ffa-tl'); const mapc = el('map', 'ffa-map', tl, 'canvas'); mapc.width = mapc.height = 192; el('place', 'ffa-place', tl); el('fps', 'ffa-fps', tl);
  const tc = el('tc', 'ffa-tc'); el('time', 'ffa-time', tc, 'b'); el('zone', 'ffa-zone', tc, 'span');
  const tr = el('tr', 'ffa-tr'); const row = mk('div', 'ffa-trow'); tr.append(row); el('rank', 'ffa-rank', row, 'span'); const pb = btn('ffa-ib', '❚❚', null, 'Pause'); pb.dataset.act = 'pause'; row.append(pb); el('feed', 'ffa-feed', tr);
  el('msg', 'ffa-msg'); E.msg.setAttribute('aria-live', 'polite'); const pr = el('prog', 'ffa-prog'); el('progT', null, pr, 'span'); const pbx = mk('div', 'ffa-pb'); pr.append(pbx); el('progB', null, pbx, 'i');
  const bl = el('bars', 'ffa-bars'); for (const [k, c] of [['sh', 'sh'], ['hp', 'hp']]) { const r = mk('div', 'ffa-bar ' + c), i = mk('i'), n = mk('b'); r.append(i, n); bl.append(r); E[k + 'B'] = i; E[k + 'N'] = n; } el('prot', 'ffa-prot', bl, 'span', 'Geschützt');
  const wp = el('weap', 'ffa-weap'); for (const i of [0, 1]) { const b = btn('ffa-slot', null, null, 'Waffe ' + (i + 1)); b.dataset.act = 'w' + i; const ic = mk('span', 'ffa-ic'), n = mk('span', 'ffa-am'); b.append(ic, n); wp.append(b); E['s' + i] = b; E['si' + i] = ic; E['sn' + i] = n; }
  const hb = btn('ffa-slot ffa-heal', null, null, 'Heilen'); hb.dataset.act = 'heal'; hb.append(mk('span', 'ffa-plus', '✚')); el('healN', 'ffa-am', hb, 'span'); E.heal = hb; wp.append(hb);
  const pad = el('pad', 'ffa-pad'); for (const [k, t, l] of [['fire', '', 'Schießen'], ['ads', '', 'Zielen'], ['jump', '', 'Springen'], ['reload', '', 'Nachladen']]) { const b = btn('ffa-btn ffa-b-' + k, t, null, l); b.dataset.act = k; b.append(sym(k)); pad.append(b); E[k] = b; }
  const j = el('joy', 'ffa-joy'); el('nub', 'ffa-nub', j);
  // Kartenbild: Farbe des obersten Blocks
  const img = mk('canvas'); img.width = SX; img.height = SZ; const x = img.getContext('2d'), d = x.createImageData(SX, SZ);
  for (let z = 0; z < SZ; z++) for (let i = 0; i < SX; i++) { let y = SY - 1; while (y > 0 && !W.get(i, y, z)) y--; const b = W.get(i, y, z), c = y < 3 ? 0x3F9FD0 : LOOK[b][0], k = y < 3 ? 1 : .72 + Math.min(.4, y * .03) + (W.get(i - 1, y, z) ? 0 : .08), o = (z * SX + i) * 4; d.data[o] = Math.min(255, (c >> 16) * k); d.data[o + 1] = Math.min(255, (c >> 8 & 255) * k); d.data[o + 2] = Math.min(255, (c & 255) * k); d.data[o + 3] = 255; }
  x.putImageData(d, 0, 0); S.mapImg = img;
}
function sym(k) {
  const P = { fire: '<circle cx="12" cy="12" r="4.2" fill="currentColor"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>', ads: '<circle cx="12" cy="12" r="8"/><path d="M12 8v8M8 12h8"/>', jump: '<path d="M6 13l6-6 6 6M6 19l6-6 6 6"/>', reload: '<path d="M19 12a7 7 0 1 1-2.2-5.1M19 3v4.5h-4.5"/>' };
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = P[k]; return s;
}
const fmt = s => { s = Math.max(0, Math.ceil(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
let msgT = 0;
function say(t, c = '', ms = 1700) { const m = S.el.msg; m.textContent = t; m.className = 'ffa-msg on ' + c; clearTimeout(msgT); msgT = setTimeout(() => m.classList.remove('on'), ms); }
function hudTick(dt) {
  const G = S.G, p = me(), w = weapon(p), z = G.zone, fight = p.st === 'alive';
  set('time', fmt(ROUND - G.t)); cls('time', 'late', ROUND - G.t < 30);
  const out = fight && z.dmg && outside(G, p); set('zone', out ? `Raus aus der Zone! −${z.dmg} pro Sekunde` : z.shrinking ? 'Zone schrumpft: ' + fmt(z.wait) : z.next ? 'Zone schrumpft in ' + fmt(z.wait) : 'Letzte Zone'); cls('zone', 'warn', !!out || z.shrinking); cls('vig', 'zone', !!out);
  const rk = ranking(G); set('rank', `${rk.indexOf(p) + 1}. Platz · ${p.kills} ${p.kills === 1 ? 'Kill' : 'Kills'}`);
  set('hpN', String(Math.ceil(p.hp))); set('shN', String(Math.ceil(p.sh))); set('hpB', p.hp / MAX_HP * 100 + '%', 'width'); set('shB', p.sh / MAX_SH * 100 + '%', 'width'); cls('hpB', 'low', p.hp <= 30); cls('prot', 'on', p.prot > 0 && fight); cls('vig', 'low', p.hp <= 25 && fight);
  for (const i of [0, 1]) { const a = p.ammo[i], k = p.load[i]; if (S.cache['g' + i] !== k) { S.cache['g' + i] = k; S.el['si' + i].replaceChildren(gunIcon(k)); S.el['s' + i].title = WEAPONS[k].t; } set('sn' + i, `${a.mag} / ${a.res}`); cls('s' + i, 'on', p.cur === i); cls('s' + i, 'empty', !a.mag && !a.res); }
  set('healN', String(healCount(p))); cls('heal', 'empty', !healCount(p));
  // Fadenkreuz: Abstand = Streuung
  const scoped = fight && p.ads && w.scope && S.gfx.adsK > .75, gap = Math.tan(spreadOf(p)) / Math.tan(S.gfx.fov * Math.PI / 360) * S.h / 2; S.gap = (S.gap ?? gap) + (gap - (S.gap ?? gap)) * Math.min(1, dt * 18); set('cross', S.gap.toFixed(1) + 'px', '--gap'); cls('cross', 'hide', !fight || !!scoped || !!p.healing); cls('scope', 'on', !!scoped); cls('ads', 'on', !!S.adsOn);
  // Fortschritt: Heilen, Nachladen, Kiste
  const q = !fight ? null : p.healing ? [HEALS[p.healing].t, 1 - p.healT / HEALS[p.healing].time] : p.reload > 0 ? ['Nachladen', 1 - p.reload / w.load] : p.open > 0 ? ['Kiste öffnen', p.open / .7] : null; cls('prog', 'on', !!q); if (q) { set('progT', q[0]); set('progB', Math.round(q[1] * 100) + '%', 'width'); }
  cls('pad', 'ship', p.st === 'ship'); cls('pad', 'drop', p.st === 'drop');
  if (p.st === 'dead' && S.deadEl) S.deadEl.textContent = String(Math.max(1, Math.ceil(p.dead)));
  // kleine Karte (Norden oben)
  if ((S.mapT = (S.mapT || 0) - dt) <= 0) {
    S.mapT = .066; const x = S.el.map.getContext('2d'), k = 192 / 64, ox = 96 - p.x * k, oz = 96 - p.z * k; x.fillStyle = '#3F9FD0'; x.fillRect(0, 0, 192, 192); x.imageSmoothingEnabled = false; x.drawImage(S.mapImg, ox, oz, SX * k, SZ * k);
    if (z.r < 49.9 || z.next) { x.lineWidth = 4; if (z.r < 49.9) { x.strokeStyle = '#C45BFF'; x.beginPath(); x.arc(ox + z.x * k, oz + z.z * k, z.r * k, 0, 7); x.stroke(); } if (z.next) { x.lineWidth = 2.5; x.strokeStyle = '#fff'; x.beginPath(); x.arc(ox + z.next.x * k, oz + z.next.z * k, z.next.r * k, 0, 7); x.stroke(); } }
    x.save(); x.translate(96, 96); x.rotate(-S.yaw); x.fillStyle = '#fff'; x.strokeStyle = '#15151A'; x.lineWidth = 3; x.beginPath(); x.moveTo(0, -11); x.lineTo(8, 9); x.lineTo(0, 4); x.lineTo(-8, 9); x.closePath(); x.stroke(); x.fill(); x.restore();
    let b = null, bd = 17; for (const q of PLACES) { const d = Math.hypot(q[1] - p.x, q[2] - p.z); if (d < bd) { bd = d; b = q[0]; } } set('place', b || 'Insel');
  }
}
function feed(e) {
  const r = mk('div', 'ffa-fd' + (e.by === me() ? ' mine' : e.p === me() ? ' me' : '')), nm = p => { const s = mk('b', null, p === me() ? 'Du' : p.name); return s; };
  if (e.by) r.append(nm(e.by), e.w ? gunIcon(e.w) : mk('span', null, 'Zone'), nm(e.p)); else r.append(nm(e.p), mk('span', null, 'blieb außerhalb der Zone'));
  S.el.feed.prepend(r); while (S.el.feed.children.length > 4) S.el.feed.lastChild.remove(); setTimeout(() => r.remove(), 5000);
}
function number(at, n, c) { const q = S.gfx.project(at); if (!q) return; const d = mk('span', c, String(n)); d.style.left = q[0] * 100 + Math.random() * 3 - 1.5 + '%'; d.style.top = q[1] * 100 - 3 + '%'; S.el.nums.append(d); setTimeout(() => d.remove(), 700); while (S.el.nums.children.length > 12) S.el.nums.firstChild.remove(); }
function mark(c) { const m = S.el.mark; m.className = 'ffa-mark'; void m.offsetWidth; m.className = 'ffa-mark on ' + c; }

/* ---------- Was im Spiel passiert ist ---------- */
function handle(ev) {
  const p = me(), G = S.G;
  for (const e of ev) {
    const at = e.p;
    if (e.e === 'shot') { SND.play(e.w, p, e.p, e.p === p ? .8 : .7); if (e.p === p) { const w = WEAPONS[e.w]; S.pitch = clamp(S.pitch + w.kick * (p.ads ? .75 : 1), -1.5, 1.5); S.yaw += (Math.random() - .5) * w.kick * .5; } }
    else if (e.e === 'hurt') {
      if (e.echo) mark('kill');                                               // Treffer wurde beim Schießen schon angezeigt
      else if (e.by === p && e.p !== p) { if (!e.zone) { number(e.at || [e.p.x, e.p.y + 1.6, e.p.z], e.n, e.head ? 'head' : e.p.sh > 0 ? 'sh' : ''); mark(e.kill ? 'kill' : e.head ? 'head' : ''); SND.play(e.head ? 'head' : 'hit', p, null, .8); } }
      else if (e.p === p) { SND.play(e.zone ? 'burn' : 'hurt', p, null, .7); const v = S.el.vig; v.classList.remove('hit'); void v.offsetWidth; v.classList.add('hit'); if (e.by) { const a = Math.atan2(-(e.by.x - p.x), -(e.by.z - p.z)), d = mk('i'); d.style.transform = `rotate(${(S.yaw - a) * 180 / Math.PI}deg)`; S.el.dirs.append(d); setTimeout(() => d.remove(), 900); } }
    } else if (e.e === 'kill') {
      feed(e);
      if (e.by === p) { SND.play('kill', p, null, .9); say(`${e.p.name} ausgeschaltet  +50`, 'good'); }
      if (e.p === p) { SND.play('dead', p, null, .9); dead(e, S.mode !== 'play'); }
    } else if (e.e === 'spawn' && e.p === p) { S.yaw = p.yaw; S.pitch = p.pitch; if (S.mode === 'play') S.ov.replaceChildren(); S.deadEl = null; }
    else if (e.e === 'leave' && e.p === p) say(S.touch ? 'Lenke mit dem Joystick' : 'Lenke mit W A S D', '', 2200);
    else if (e.e === 'land') { SND.play('land', p, at, .8); if (at === p) { S.level = .35; say('Los!', 'good', 900); } }
    else if (['step', 'jump', 'thud', 'reload', 'reloaded', 'swap', 'heal', 'healed'].includes(e.e)) { if (e.p === p || ['step', 'thud'].includes(e.e)) SND.play(e.e, p, at, e.e === 'step' ? (e.p === p ? .28 : .9) : .6); if (e.p === p && (e.e === 'reload' || e.e === 'swap')) S.adsOn = false; }
    else if (e.e === 'empty' && e.p === p) { SND.play('empty', p, null); say('Keine Munition, wechsle die Waffe', 'bad'); }
    else if (e.e === 'noheal' && e.p === p) say(healCount(p) ? 'Du bist schon ganz gesund' : 'Kein Heilmittel, such eine Kiste');
    else if (e.e === 'blocked' && e.by === p) say(`${e.p.name} ist noch geschützt`, '', 900);
    else if (e.e === 'chest') { SND.play('chest', p, at, .8); if (e.p === p) say({ band: '+2 Verbände', shield: '+1 Schildtrank', medi: '+1 Medikoffer', ammo: 'Viel Munition' }[e.kind] + (e.kind === 'ammo' ? '' : ' und Munition'), 'good'); }
    else if (e.e === 'zone') { SND.play('zone', p, null, .6); say(e.stage === 3 ? 'Die Zone schrumpft zum letzten Mal' : 'Die Zone schrumpft', 'warn', 2400); }
    else if (['join', 'back', 'gone'].includes(e.e) && e.p.uid && e.p !== p) say(e.p.name + (e.e === 'gone' ? ' ist weg' : ' ist dabei'), '', 1500);
    else if (e.e === 'end') finish(e.rank);
  }
}

/* ---------- Bildschleife ---------- */
function frame(now) {
  if (!S) return; S.raf = requestAnimationFrame(frame); const ms = now - S.last; S.last = now; const dt = clamp(ms / 1000, 0, S.net ? .25 : .05);
  if (S.mode === 'play' && document.body.classList.contains('in-call')) pause();
  adapt(ms);
  if (S.mode === 'play' || (S.mode === 'pause' && S.net)) tick(dt, ms);
  else if (S.mode === 'pause') S.gfx.draw(S.G, view(), 0);
  else if (S.mode === 'menu' || S.mode === 'lobby' || S.mode === 'end') { S.t += dt; S.gfx.draw(S.demo, { mode: 'orbit', me: S.demo.me, t: S.t }, dt); }
}
const view = () => ({ mode: me().st === 'dead' ? 'dead' : 'play', me: me(), yaw: S.yaw, pitch: S.pitch });
function tick(dt, ms) {
  const G = S.G, p = me(), N = S.net;
  if (S.level > 0) { S.level -= dt; S.pitch *= Math.exp(-12 * dt); }           // nach der Landung wieder geradeaus schauen
  assist(dt);
  N?.before(dt, ms); if (!S || S.G !== G) return;
  const inputs = new Map([[p.id, S.mode === 'play' ? gather() : { ...noInput(), yaw: S.yaw, pitch: S.pitch }]]); for (const b of G.players) if (b.bot && !b.net && b.st !== 'gone') inputs.set(b.id, think(G, b, dt));
  step(G, dt, inputs); S.inp.slot = -1; S.inp.reload = S.inp.heal = false; S.jumpOnce = false;
  const ev = G.ev; G.ev = []; N?.after(ev, dt); S.gfx.events(ev, p); handle(ev); if (!S || S.G !== G || (S.mode !== 'play' && S.mode !== 'pause')) return;
  if (N && N.quiet > 1.5 && !N.isHost()) { if (!S.stall) say('Verbindung stockt…', 'bad', 60000); S.stall = true; } else if (S.stall) { S.stall = false; S.el.msg.classList.remove('on'); }
  if (Math.ceil(ROUND - G.t) !== S.sec) { S.sec = Math.ceil(ROUND - G.t); if (S.sec <= 10 && S.sec > 0 && !G.over) SND.play('tick', p, null, .6); }
  S.gfx.draw(G, view(), dt); hudTick(dt);
}
// Zielhilfe nur am Touchscreen: Das Umsehen wird langsamer, wenn das Fadenkreuz über einem sichtbaren Gegner liegt
function assist(dt) {
  if (!S.touch) { S.assist = 1; return; } if ((S.asT = (S.asT || 0) - dt) > 0) return; S.asT = .08;
  const p = me(), d = dirOf(S.yaw, S.pitch); S.assist = 1; if (p.st !== 'alive') return;
  for (const q of S.G.players) { if (q === p || q.st !== 'alive') continue; const x = q.x - p.x, y = q.y + 1.1 - p.y - 1.62, z = q.z - p.z, l = Math.hypot(x, y, z); if (l < 60 && Math.acos(clamp((x * d[0] + y * d[1] + z * d[2]) / l, -1, 1)) < .035 + .75 / l && canSee(S.G, p, q)) { S.assist = .5; return; } }
}

/* ---------- Menü, Pause, Ende ---------- */
function mode(m) { S.mode = m; S.root.dataset.mode = m; layout(); }
function start() { enter(newGame(W, { me: { name: 'Du', load: S.p.load, heal: S.p.heal }, bots: S.p.bots, level: S.p.level, seed: S.o.seed })); }
function enter(G) {
  S.gfx.reset(); S.cache = {}; S.el.feed.replaceChildren(); S.el.nums.replaceChildren(); S.el.msg.classList.remove('on'); clearInput();
  S.G = G; S.stall = false;
  S.yaw = Math.atan2(-S.G.ship.dx, -S.G.ship.dz); S.pitch = -.35; S.level = 0; S.deadEl = null; S.sec = 0; S.ov.replaceChildren(); mode('play'); lock(); wakeLock();
  if (me().st !== 'ship') { S.pitch = -.9; S.deadBy = 'Die Runde läuft schon, du springst gleich ab'; dead(null); return; }
  const portrait = S.rot; say(portrait ? 'Dreh dein Handy quer. Spring ab, wann du willst!' : S.touch ? 'Tippe auf ⇈ zum Abspringen' : 'Leertaste zum Abspringen', '', 3600);
}
async function wakeLock() { try { const s = S, l = await navigator.wakeLock?.request('screen'); if (S === s) s.wl = l; else l?.release(); } catch {} }
function pause() { if (S.mode !== 'play') return; clearInput(); mode('pause'); if (document.pointerLockElement) document.exitPointerLock(); S.wasDead = S.deadEl; pausePanel(); }
function resume() { if (S.mode !== 'pause') return; S.ov.replaceChildren(); if (me().st === 'dead') dead(null); mode('play'); S.last = performance.now(); lock(); wakeLock(); }
function panel(cl, title) { const b = mk('div', 'ffa-panel ' + cl); if (title) b.append(mk('h2', null, title)); S.ov.replaceChildren(b); S.ov.scrollTop = 0; return b; }
function pausePanel() {
  const b = panel('small', 'Pause'); if (S.net) b.append(mk('p', 'ffa-sub', 'Die Runde läuft weiter, du bist noch auf der Insel.')); b.append(settings());
  const a = mk('div', 'ffa-acts'); a.append(btn('gold ffa-go', 'Weiterspielen', resume), btn('ghost', S.net ? 'Runde verlassen' : 'Runde beenden', () => { clearInput(); menu(); })); b.append(a);
}
// Waffen: genau zwei. Eine dritte ersetzt die zuerst gewählte.
function picker(load, change, small) {
  const g = mk('div', 'ffa-pick' + (small ? ' small' : '')); g.setAttribute('role', 'group'); g.setAttribute('aria-label', 'Zwei Waffen');
  const draw = () => { [...g.children].forEach(c => { const i = load.indexOf(c.dataset.k); c.classList.toggle('on', i >= 0); c.setAttribute('aria-pressed', String(i >= 0)); c.querySelector('.ffa-num').textContent = i >= 0 ? String(i + 1) : ''; }); };
  for (const k of WKEYS) { const w = WEAPONS[k], c = btn('ffa-card', null, () => { const i = load.indexOf(k); if (i >= 0) return; load.shift(); load.push(k); draw(); change(); }); c.dataset.k = k; c.append(mk('span', 'ffa-num'), gunIcon(k), mk('b', null, w.t)); if (!small) c.append(mk('small', null, w.hint)); g.append(c); }
  draw(); return g;
}
function seg(label, list, cur, fn) {
  const g = mk('div', 'ffa-seg'); g.setAttribute('role', 'radiogroup'); g.setAttribute('aria-label', label);
  list.forEach(([k, t]) => { const b = btn('chip' + (k === cur ? ' on' : ''), t, () => { [...g.children].forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', String(x === b)); }); fn(k); }); b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(k === cur)); g.append(b); }); return g;
}
function settings() {
  const d = mk('div', 'ffa-set'), r = mk('label', 'ffa-row'); r.append(mk('span', null, 'Empfindlichkeit')); const s = mk('input'); s.type = 'range'; s.min = .3; s.max = 2.5; s.step = .05; s.value = S.p.sens; s.oninput = () => { S.p.sens = +s.value; save(); }; r.append(s); d.append(r);
  for (const [k, t] of [['sound', 'Ton'], ['lefty', 'Linkshänder (Knöpfe links)'], ['fps', 'Bilder pro Sekunde anzeigen']]) { if (k === 'lefty' && !S.touch) continue; const l = mk('label', 'ffa-row'), c = mk('input'); c.type = 'checkbox'; c.checked = !!S.p[k]; c.onchange = () => { S.p[k] = c.checked; save(); if (k === 'sound') SND.setSound(c.checked); if (k === 'fps' && !c.checked) set('fps', ''); layout(); }; l.append(mk('span', null, t), c); d.append(l); }
  return d;
}
function menu() {
  S.net?.leave(); S.net = null; S.G = null; S.gfx.reset(); mode('menu'); S.wl?.release?.().catch?.(() => {}); if (document.pointerLockElement) document.exitPointerLock();
  const b = panel('menu'), top = mk('div', 'ffa-mtop'); top.append(mk('h2', null, 'Free for All Shooter'), btn('ffa-ib', '✕', close, 'Schließen')); b.append(top);
  b.append(mk('p', 'ffa-sub', S.p.rounds ? `Gespielt: ${S.p.rounds} · Gewonnen: ${S.p.wins} · Meiste Kills: ${S.p.best}` : 'Jeder gegen jeden, 5 Minuten. Wer die meisten Kills hat, gewinnt.'));
  const open = mk('div', 'ffa-open'); b.append(open); openList(open); kit(b, save);
  b.append(mk('h3', null, 'Computer-Gegner')); const o = mk('div', 'ffa-opp'); o.append(seg('Anzahl', [1, 2, 3, 4, 5, 6, 7].map(n => [n, String(n)]), S.p.bots, n => { S.p.bots = n; save(); }), seg('Stärke', LEVELS, S.p.level, k => { S.p.level = k; save(); })); b.append(o);
  const dt = mk('details', 'ffa-more'); dt.append(mk('summary', null, 'Einstellungen und Steuerung'), settings(), help(), btn('ghost ffa-tour', 'Einführung ansehen', () => C.startTour?.('shooter-1'))); b.append(dt);
  const a = mk('div', 'ffa-acts stick'); a.append(btn('gold ffa-go', 'Gegen Computer', start), btn('gold ffa-fr', 'Mit Freunden', friends)); b.append(a);
}
// Auswahl von Waffen und Heilmittel (Menü und Warteraum)
function kit(b, changed) {
  b.append(mk('h3', null, 'Such dir zwei Waffen aus'), picker(S.p.load, changed));
  b.append(mk('h3', null, 'Dein Heilmittel')); const hs = mk('div', 'ffa-heals'); hs.setAttribute('role', 'radiogroup'); hs.setAttribute('aria-label', 'Heilmittel');
  for (const k in HEALS) { const c = btn('ffa-card' + (S.p.heal === k ? ' on' : ''), null, () => { S.p.heal = k; changed(); [...hs.children].forEach(x => { x.classList.toggle('on', x === c); x.setAttribute('aria-checked', String(x === c)); }); }); c.setAttribute('role', 'radio'); c.setAttribute('aria-checked', String(S.p.heal === k)); c.append(mk('b', null, HEALS[k].t), mk('small', null, HEALS[k].hint)); hs.append(c); } b.append(hs);
}
function help() {
  const u = mk('ul', 'ffa-help'); (S.touch ? ['Linker Daumen: laufen', 'Rechter Daumen: umsehen', 'Großer Knopf: schießen, dabei weiter zielen', 'Auf eine Waffe tippen: wechseln', 'Kisten öffnen sich, wenn du danebenstehst'] : ['W A S D: laufen, Maus: umsehen', 'Links klicken: schießen, rechts klicken: zielen', 'Leertaste: springen, R: nachladen, H: heilen', '1, 2, Q oder Mausrad: Waffe wechseln', 'Kisten öffnen sich, wenn du danebenstehst', 'Esc: Pause']).forEach(t => u.append(mk('li', null, t))); return u;
}
function dead(e, silent) {
  S.adsOn = false; S.mouse.fire = false; if (e) S.deadBy = e.by ? `${e.by.name} hat dich ausgeschaltet` : e.zone === false ? 'Du bist ausgeschieden' : 'Du warst zu lange außerhalb der Zone'; if (silent) return;
  const b = mk('div', 'ffa-dead'); b.append(mk('p', null, S.deadBy)); const n = mk('b', 'ffa-cnt', String(RESPAWN)); S.deadEl = n; b.append(n, mk('small', null, 'Neue Waffen für den nächsten Absprung?')); const p = me(); b.append(picker(p.load, () => { S.p.load = [...p.load]; save(); }, true)); S.ov.replaceChildren(b); S.ov.scrollTop = 0;
}
function finish(rank) {
  const p = me(), pl = rank.indexOf(p) + 1; SND.play('end', p, null, .8); S.p.rounds++; if (pl === 1) S.p.wins++; S.p.best = Math.max(S.p.best, p.kills); save(); clearInput(); if (document.pointerLockElement) { S.locked = false; document.exitPointerLock(); } S.wl?.release?.().catch?.(() => {}); mode('end');
  const b = panel('end', pl === 1 ? 'Du hast gewonnen! 🏆' : `${rank[0].name} gewinnt`); b.append(mk('p', 'ffa-sub', pl === 1 ? 'Meiste Kills der Runde.' : `Du bist auf Platz ${pl} von ${rank.length}.`));
  const t = mk('div', 'ffa-tbl'); t.setAttribute('role', 'table'); const row = (c, a) => { const r = mk('div', 'ffa-tr2' + c); r.setAttribute('role', 'row'); a.forEach(x => { const s = mk('span'); s.setAttribute('role', 'cell'); if (x instanceof Node) s.append(x); else s.textContent = x; r.append(s); }); t.append(r); };
  row(' head', ['', 'Name', 'Kills', 'Tode', 'Schaden']); rank.forEach((q, i) => { const n = mk('span', 'ffa-nm'), d = mk('i'); d.style.background = hex(q.color); n.append(d, q === p ? 'Du' : q.name); row(q === p ? ' me' : '', [String(i + 1), n, String(q.kills), String(q.deaths), String(Math.round(q.dmgDone))]); }); b.append(t);
  if (p.shots) b.append(mk('p', 'ffa-sub', `Deine Trefferquote: ${Math.round(p.hits / p.shots * 100)} %`));
  const a = mk('div', 'ffa-acts'); a.append(...(S.net ? [btn('gold ffa-go', 'Zum Warteraum', lobby), btn('ghost', 'Verlassen', menu)] : [btn('gold ffa-go', 'Nochmal', start), btn('ghost', 'Waffen ändern', menu), btn('ghost', 'Schließen', close)])); b.append(a);
  S.net?.endRound();
}

/* ---------- Mit Freunden: Chat wählen, Warteraum ---------- */
const fail = e => { if (C.isBanError?.(e)) C.setBanned?.(true); C.toast(FR.errText(e)); };
async function openList(box) {
  let l = null; try { l = await FR.openGames(); } catch {} if (!l?.length || !box.isConnected) return;
  for (const g of l.slice(0, 4)) { const r = mk('div', 'ffa-or'), t = mk('div', 'grow'), n = g.players.length, mine = g.players.includes(C.me.id); t.append(mk('b', null, FR.roomName(g.room_id)), mk('small', null, (g.status === 'playing' ? 'Runde läuft' : 'Warteraum') + ` · ${n} von ${MAX} dabei`)); r.append(t); if (mine || n < MAX) r.append(btn('gold', 'Mitspielen', () => enterRoom(g.id))); box.append(r); }
}
function friends() {
  if (C.isBanned?.()) return C.toast('Dein Konto ist gesperrt'); const b = panel('small', 'Mit wem willst du spielen?');
  const l = mk('div', 'ffa-rooms'), rs = [...C.rooms().values()].sort((a, c) => C.roomTitle(a).localeCompare(C.roomTitle(c), 'de'));
  b.append(mk('p', 'ffa-sub', rs.length ? 'Im Chat erscheint eine Einladung. Mitspielen können bis zu 8 Leute, freie Plätze übernehmen auf Wunsch Computer-Gegner.' : 'Du brauchst zuerst eine Gruppe oder einen Privatchat.'));
  for (const r of rs) { const x = btn('ffa-rm', null, () => openRoom(r.id)); x.append(C.roomAvatar ? C.roomAvatar(r, 'sm') : mk('span', 'avatar sm', '#'), mk('b', 'grow', C.roomTitle(r))); l.append(x); } b.append(l);
  const a = mk('div', 'ffa-acts'); a.append(btn('ghost', 'Zurück', menu)); b.append(a);
}
async function openRoom(rid) { const s = S; S.ov.querySelectorAll('.ffa-rm').forEach(x => { x.disabled = true; }); try { const id = await FR.create(rid); if (S === s) await enterRoom(id); } catch (e) { if (S === s) { fail(e); menu(); } } }
async function enterRoom(id) {
  const s = S; if (!window.RTCPeerConnection) return C.toast('Dieser Browser kann keine direkten Verbindungen aufbauen.'); if (S.busy) return; S.busy = true;
  try {
    const row = await FR.load(id); if (S !== s) return; if (!row) throw new Error('Runde nicht gefunden'); S.net?.leave();
    let N = null; N = S.net = makeNet(C, W, row, () => C.iceServers?.(), { lobby: () => { if (S === s && s.net === N && s.mode === 'lobby') lobbyDraw(); }, start: G => { if (S === s && s.net === N) enter(G); }, pref: () => ({ load: [...s.p.load], heal: s.p.heal }),
      closed: t => { if (S === s && s.net === N) { s.net = null; C.toast(t); menu(); } }, lost: () => { if (S === s && s.net === N) lost(); } });
    lobby(); wakeLock(); const g = await N.join(); if (S === s && g && !['lobby', 'playing'].includes(g.status) && s.net) { s.net = null; C.toast('Diese Runde ist schon vorbei.'); menu(); }
  } catch (e) { if (S === s) { fail(e); S.net?.leave(true); S.net = null; menu(); } } finally { s.busy = false; }
}
function lost() {
  clearInput(); if (document.pointerLockElement) { S.locked = false; document.exitPointerLock(); } S.net.G = null; mode('lobby'); const b = panel('small', 'Verbindung verloren'); b.append(mk('p', 'ffa-sub', 'Die anderen sind gerade nicht erreichbar. Prüfe dein Internet.'));
  const a = mk('div', 'ffa-acts'); a.append(btn('gold ffa-go', 'Neu verbinden', () => { lobby(); S.net.join().catch(fail); }), btn('ghost', 'Verlassen', menu)); b.append(a);
}
function lobby() {
  S.G = null; S.gfx.reset(); mode('lobby'); const N = S.net, b = panel('menu lobby'), top = mk('div', 'ffa-mtop'); top.append(mk('h2', null, 'Warteraum'), btn('ffa-ib', '✕', menu, 'Warteraum verlassen')); b.append(top);
  S.lb = { key: '', info: mk('p', 'ffa-sub'), who: mk('div', 'ffa-who'), bots: mk('div', 'ffa-bots'), acts: mk('div', 'ffa-acts stick') }; S.lb.info.setAttribute('aria-live', 'polite');
  b.append(S.lb.info, S.lb.who, S.lb.bots); kit(b, () => { save(); N.greet(); }); const dt = mk('details', 'ffa-more'); dt.append(mk('summary', null, 'Einstellungen und Steuerung'), settings(), help()); b.append(dt, S.lb.acts); lobbyDraw();
}
function lobbyDraw() {
  const N = S.net, L = S.lb; if (!N?.links || !L?.who.isConnected) return; const g = N.row, h = N.lobbyHost(), mine = h === C.me.id, ps = g.players, on = ps.filter(u => N.state(u) === 'ok').length, run = g.status === 'playing', most = Math.min(7, MAX - Math.max(1, on)), bots = Math.min(N.set.bots, most);
  const nm = u => u === C.me.id ? 'Du' : C.users.get(u)?.username || '…', key = JSON.stringify([ps.map(u => [nm(u), N.state(u)]), h, run, g.round, N.set, on]); if (key === L.key) return; L.key = key;
  L.info.textContent = `${FR.roomName(g.room_id)} · ` + (run ? `Runde ${g.round} läuft, du kommst gleich dazu` : ps.length < 2 ? 'Die Einladung steht im Chat. Warte auf die anderen oder starte mit Bots.' : mine ? 'Du kannst starten, sobald alle da sind.' : h ? `${nm(h)} startet die Runde.` : 'Verbinde mit den anderen…');
  L.who.replaceChildren(...ps.map(u => { const c = mk('div', 'ffa-pl ' + N.state(u)), x = C.users.get(u); c.append(x ? C.avatar(x, 'sm') : mk('span', 'avatar sm', '?'), mk('b', null, nm(u)), mk('small', null, { ok: u === h ? 'startet' : 'bereit', wait: 'verbindet…', off: 'nicht erreichbar' }[N.state(u)])); return c; }));
  const lv = LEVELS.find(x => x[0] === N.set.level)[1];
  if (mine && !run) { const o = mk('div', 'ffa-opp'); o.append(seg('Anzahl der Bots', Array.from({ length: most + 1 }, (_, i) => [i, String(i)]), bots, n => N.change({ bots: n })), seg('Stärke der Bots', LEVELS, N.set.level, k => N.change({ level: k }))); L.bots.replaceChildren(mk('h3', null, 'Bots dazu'), o); }
  else L.bots.replaceChildren(mk('p', 'ffa-sub', bots ? `Dazu ${bots} ${bots === 1 ? 'Bot' : 'Bots'} (${lv})` : 'Ohne Bots'));
  const go = btn('gold ffa-go', run ? 'Runde läuft…' : mine ? 'Los geht’s' : 'Warte auf den Start', async () => { go.disabled = true; try { await N.start(); } catch (e) { fail(e); L.key = ''; if (S?.mode === 'lobby') lobbyDraw(); } }); go.disabled = !mine || run || on + bots < 2;
  L.acts.replaceChildren(go);
}
export const _state = () => S;                     // nur für die Tests
