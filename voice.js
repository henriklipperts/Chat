// Sprachnachrichten: Player mit Wellenform, Tempo (1x, 1,5x, 2x) und Spulen per Wisch über die Wellenform.
// Die Wellenform wird beim Aufnehmen gemessen und mit der Nachricht gespeichert (migration-11.sql), damit zum
// Anzeigen nichts heruntergeladen werden muss. Ältere Nachrichten ohne Wellenform zeigen ein ruhiges Ersatzmuster.
let C = null;
export function initVoice(ctx) { C = ctx; }

const BARS = 40;           // Balken im Player
export const WAVE_LEN = 48; // gespeicherte Werte (0 bis 100)
const RATES = [1, 1.5, 2];
const lsGet = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
let rate = RATES.includes(+lsGet('voice_rate', '1')) ? +lsGet('voice_rate', '1') : 1;
const rateTxt = r => String(r).replace('.', ',') + '×';

// Zustand je Datei (Pfad). Überlebt das Neuzeichnen der Nachrichtenliste, damit die Wiedergabe weiterläuft.
const ST = new Map();   // path → { audio, dur, t, playing, seekTo, m }
let current = null;     // Pfad, der gerade spielt
const st = (path, m) => { let s = ST.get(path); if (!s) { s = { audio: null, dur: 0, t: 0, playing: false, seekTo: null, m }; ST.set(path, s); } if (m) s.m = m; return s; };
const fmt = s => { s = Math.max(0, Math.round(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

// Balkenhöhen (0..1) aus der gespeicherten Wellenform, auf BARS Balken gebracht. Ohne Daten: ruhiges, festes Muster.
function heights(m) {
  const w = Array.isArray(m.waveform) && m.waveform.length >= 4 ? m.waveform : null;
  if (!w) {
    let x = Number(String(m.id).replace(/\D/g, '').slice(-6)) || 7;
    return Array.from({ length: BARS }, () => { x = (x * 9301 + 49297) % 233280; return 0.22 + 0.28 * (x / 233280); });
  }
  return Array.from({ length: BARS }, (_, i) => {
    const a = Math.floor(i * w.length / BARS), b = Math.max(a + 1, Math.floor((i + 1) * w.length / BARS));
    let v = 0; for (let k = a; k < b; k++) v = Math.max(v, w[k] || 0);
    return Math.max(0.08, Math.min(1, v / 100));
  });
}

export function voicePlayer(m) {
  const path = m.media_path, s = st(path, m);
  if (!s.dur && m.media_duration > 0) s.dur = m.media_duration;
  C.mediaUrl(path);   // signierte URL schon holen, damit der Tipp auf Play sofort (iOS: in derselben Geste) abspielen kann
  const el = C.mk('div', 'vp'); el.dataset.key = path;
  el.addEventListener('click', ev => ev.stopPropagation());   // Player-Tipps öffnen nicht das Nachrichtenmenü
  const play = C.mk('button', 'vp-play'); play.type = 'button';
  const main = C.mk('div', 'vp-main');
  const wave = C.mk('div', 'vp-wave' + (Array.isArray(m.waveform) && m.waveform.length >= 4 ? '' : ' est'));
  wave.tabIndex = 0; wave.setAttribute('role', 'slider'); wave.setAttribute('aria-label', 'Position in der Sprachnachricht');
  heights(m).forEach(h => { const b = C.mk('i'); b.style.height = Math.round(h * 100) + '%'; wave.append(b); });
  const meta = C.mk('div', 'vp-meta'), time = C.mk('span', 'vp-t');
  const sp = C.mk('button', 'vp-rate', rateTxt(rate)); sp.type = 'button'; sp.title = 'Abspielgeschwindigkeit'; sp.setAttribute('aria-label', 'Abspielgeschwindigkeit ' + rateTxt(rate));
  meta.append(time, sp); main.append(wave, meta); el.append(play, main);
  play.onclick = () => toggle(path);
  sp.onclick = () => { rate = RATES[(RATES.indexOf(rate) + 1) % RATES.length]; lsSet('voice_rate', String(rate)); ST.forEach(x => { if (x.audio) x.audio.playbackRate = rate; }); syncAll(); };
  // Spulen: Tippen oder Wischen über die Wellenform. Senkrechtes Wischen scrollt weiter die Liste (touch-action: pan-y).
  let drag = false;
  const at = ev => { const r = wave.getBoundingClientRect(); return Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)); };
  wave.addEventListener('pointerdown', ev => { if (ev.button > 0) return; drag = true; wave.setPointerCapture?.(ev.pointerId); seek(path, at(ev)); el.classList.add('scrub'); });
  wave.addEventListener('pointermove', ev => { if (drag) seek(path, at(ev)); });
  const end = () => { drag = false; el.classList.remove('scrub'); };
  wave.addEventListener('pointerup', end); wave.addEventListener('pointercancel', end);
  wave.addEventListener('keydown', ev => {
    const d = s.dur || 0; if (!d) return;
    if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') { ev.preventDefault(); seek(path, Math.max(0, Math.min(1, (cur(s) + (ev.key === 'ArrowRight' ? 5 : -5)) / d))); }
    else if (ev.key === ' ' || ev.key === 'Enter') { ev.preventDefault(); toggle(path); }
  });
  sync(el, s);
  return el;
}
const cur = s => s.audio ? s.audio.currentTime : s.t;

function ensureAudio(path) {
  const s = st(path);
  if (s.audio) return s.audio;
  const a = new Audio(); a.preload = 'metadata'; s.audio = a;
  const url = C.mediaUrlCached(path);
  if (url) a.src = url; else C.mediaUrl(path).then(u => { if (u && !a.src) { a.src = u; if (s.playing) a.play().catch(() => fail(path)); } });
  a.playbackRate = rate;
  a.addEventListener('loadedmetadata', () => {
    if (isFinite(a.duration) && a.duration > 0) { if (!s.dur || Math.abs(s.dur - a.duration) > 0.5) s.dur = a.duration; }
    else { s.fixDur = true; a.currentTime = 1e7; }   // WebM aus Chrome kennt seine Länge erst am Ende
    if (s.seekTo != null && !s.fixDur) { a.currentTime = s.seekTo * (s.dur || a.duration || 0); s.seekTo = null; }
    syncAll(path);
  });
  a.addEventListener('durationchange', () => {
    if (s.fixDur && isFinite(a.duration) && a.duration > 0) {
      s.fixDur = false; s.dur = a.duration; a.currentTime = s.seekTo != null ? s.seekTo * s.dur : 0; s.seekTo = null; syncAll(path);
    }
  });
  a.addEventListener('timeupdate', () => { if (!s.fixDur) { s.t = a.currentTime; syncAll(path); } });
  a.addEventListener('play', () => { a.playbackRate = rate; });
  a.addEventListener('pause', () => { s.playing = false; if (current === path) current = null; syncAll(path); });
  a.addEventListener('ended', () => { s.playing = false; s.t = 0; a.currentTime = 0; if (current === path) current = null; syncAll(path); playNext(path); });
  a.addEventListener('error', () => { if (s.playing) fail(path); });
  return a;
}
function fail(path) { const s = st(path); s.playing = false; syncAll(path); C.toast('Sprachnachricht konnte nicht abgespielt werden.'); }

export function toggle(path) {
  const s = st(path), a = ensureAudio(path);
  if (s.playing) { a.pause(); return; }
  if (current && current !== path) ST.get(current)?.audio?.pause();   // immer nur eine Sprachnachricht gleichzeitig
  current = path; s.playing = true; a.playbackRate = rate;
  if (s.t && !s.fixDur && Math.abs(a.currentTime - s.t) > 0.3 && a.readyState > 0) a.currentTime = s.t;
  else if (s.t && a.readyState === 0) s.seekTo = s.dur ? s.t / s.dur : null;
  if (a.src) a.play().catch(() => fail(path));
  mediaSession(s);
  syncAll(path);
}
function seek(path, frac) {
  const s = st(path), a = ensureAudio(path);
  if (s.dur) s.t = frac * s.dur;
  if (a.readyState > 0 && !s.fixDur && isFinite(a.duration || s.dur)) a.currentTime = frac * (s.dur || a.duration);
  else s.seekTo = frac;
  syncAll(path);
}
// Nach dem Ende automatisch die nächste Sprachnachricht im selben Chat abspielen (wie gewohnt aus Messengern)
function playNext(path) {
  const all = [...document.querySelectorAll('#msgs .vp')]; const i = all.findIndex(x => x.dataset.key === path);
  const next = i >= 0 ? all[i + 1] : null;
  if (next && next.closest('.m')?.previousElementSibling === all[i].closest('.m')) toggle(next.dataset.key);
}
function mediaSession(s) {
  if (!('mediaSession' in navigator) || !window.MediaMetadata) return;
  try { navigator.mediaSession.metadata = new MediaMetadata({ title: 'Sprachnachricht', artist: s.m ? C.nameOf(s.m.user_id) : '', album: 'Chat' }); } catch {}
}

function syncAll(path) { document.querySelectorAll(path ? `.vp[data-key="${CSS.escape(path)}"]` : '.vp').forEach(el => sync(el, st(el.dataset.key))); }
function sync(el, s) {
  const t = cur(s), d = s.dur || 0, frac = d ? Math.min(1, t / d) : 0, on = Math.round(frac * BARS);
  el.classList.toggle('playing', s.playing);
  const play = el.querySelector('.vp-play'); play.replaceChildren(C.ico(s.playing ? 'pause' : 'play'));
  play.title = s.playing ? 'Pause' : 'Abspielen'; play.setAttribute('aria-label', play.title);
  el.querySelectorAll('.vp-wave i').forEach((b, i) => b.classList.toggle('on', i < on));
  const wave = el.querySelector('.vp-wave'); wave.setAttribute('aria-valuemin', '0'); wave.setAttribute('aria-valuemax', String(Math.round(d))); wave.setAttribute('aria-valuenow', String(Math.round(t)));
  wave.setAttribute('aria-valuetext', `${fmt(t)} von ${d ? fmt(d) : 'unbekannt'}`);
  el.querySelector('.vp-t').textContent = (s.playing || t > 0) ? fmt(t) : d ? fmt(d) : '–:––';
  const sp = el.querySelector('.vp-rate'); sp.textContent = rateTxt(rate); sp.setAttribute('aria-label', 'Abspielgeschwindigkeit ' + rateTxt(rate));
}

/* ---------- Aufnahme: Pegel messen (für die Wellenform und die Live-Anzeige) ---------- */
// prepare() muss direkt im Tipp auf das Mikrofon laufen (iOS erlaubt AudioContext nur dort), attach(stream) danach.
export function waveRecorder() {
  let ac = null, an = null, iv = 0, buf = null; const peaks = [];
  try { const AC = window.AudioContext || window.webkitAudioContext; ac = new AC(); ac.resume?.(); } catch { ac = null; }
  return {
    attach(stream, onLevel) {
      if (!ac) return;
      try {
        const src = ac.createMediaStreamSource(stream); an = ac.createAnalyser(); an.fftSize = 1024; src.connect(an);
        buf = new Uint8Array(an.fftSize);
        iv = setInterval(() => {
          an.getByteTimeDomainData(buf); let p = 0;
          for (let i = 0; i < buf.length; i++) { const v = Math.abs(buf[i] - 128); if (v > p) p = v; }
          const lvl = p / 128; peaks.push(lvl); onLevel?.(lvl);
        }, 60);
      } catch {}
    },
    // Ergebnis: WAVE_LEN Werte 0..100 (oder null, wenn nichts gemessen wurde)
    stop() {
      clearInterval(iv); try { ac?.close(); } catch {}
      if (peaks.length < 4 || Math.max(...peaks) < 0.01) return null;
      const out = [], mx = Math.max(...peaks);
      for (let i = 0; i < WAVE_LEN; i++) {
        const a = Math.floor(i * peaks.length / WAVE_LEN), b = Math.max(a + 1, Math.floor((i + 1) * peaks.length / WAVE_LEN));
        let v = 0; for (let k = a; k < b && k < peaks.length; k++) v = Math.max(v, peaks[k]);
        out.push(Math.max(4, Math.min(100, Math.round(Math.sqrt(v / mx) * 100))));   // Wurzel: leise Stellen bleiben sichtbar
      }
      return out;
    },
  };
}
// Live-Pegel in der Aufnahmeleiste (laufende Balken)
export function liveWave(box) {
  const n = 28, bars = Array.from({ length: n }, () => { const b = C.mk('i'); box.append(b); return b; }); const lv = Array(n).fill(0.06);
  return lvl => { lv.shift(); lv.push(Math.max(0.06, Math.min(1, Math.sqrt(lvl) * 1.3))); bars.forEach((b, i) => { b.style.height = Math.round(lv[i] * 100) + '%'; }); };
}
