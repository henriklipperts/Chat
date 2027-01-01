// Free for All Shooter: direkte Verbindungen zwischen den Geräten (WebRTC-Datenkanäle, jede Person mit jeder).
// Supabase vermittelt nur den Aufbau (ffa_signal / ffa_signals, migration-45.sql), Spieldaten laufen nie darüber.
// Wer zuletzt beitritt, bietet allen anderen eine Verbindung an. So gibt es nie zwei Angebote gleichzeitig.
// Zwei Kanäle je Verbindung: „r“ sicher und in Reihenfolge (JSON), „u“ schnell und verlustbehaftet (Positionen, binär).
const FALLBACK = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
const now = () => performance.now();

// o: { me, ice() → Promise, signal(to, kind, payload) → Promise, open(uid), close(uid), json(uid, msg), bin(uid, DataView) }
export function makeLinks(o) {
  const L = new Map(); let ice = FALLBACK, dead = false, chain = Promise.resolve(); const seen = new Set();
  const iceP = Promise.resolve().then(o.ice).then(l => { if (Array.isArray(l) && l.length) ice = l; }).catch(() => {});

  function make(uid, sid, offerer) {
    drop(uid);
    const pc = new RTCPeerConnection({ iceServers: ice }), l = { uid, sid, offerer, pc, ok: false, heard: 0, rtt: 0, pend: [], out: [], outT: 0, t0: now(), tries: 0, discT: 0, r: pc.createDataChannel('r', { negotiated: true, id: 0 }), u: pc.createDataChannel('u', { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 }) };
    l.u.binaryType = l.r.binaryType = 'arraybuffer';
    const mine = () => L.get(uid) === l, ready = () => { if (!mine() || l.ok || l.r.readyState !== 'open' || l.u.readyState !== 'open') return; l.ok = true; l.heard = now(); o.open(uid); };
    l.r.onopen = l.u.onopen = ready; l.r.onclose = () => { if (mine() && l.ok) { l.ok = false; o.close(uid); } };
    l.r.onmessage = e => { if (!mine()) return; l.heard = now(); let m; try { m = JSON.parse(e.data); } catch { return; } if (m && typeof m === 'object') o.json(uid, m); };
    l.u.onmessage = e => { if (!mine() || !(e.data instanceof ArrayBuffer) || !e.data.byteLength) return; l.heard = now(); const d = new DataView(e.data), k = d.getUint8(0); if (k === 3) { d.setUint8(0, 4); raw(l, e.data); } else if (k === 4 && d.byteLength === 9) l.rtt = l.rtt ? l.rtt * .7 + (now() - d.getFloat64(1)) * .3 : now() - d.getFloat64(1); else o.bin(uid, d); };
    pc.onicecandidate = e => { if (!e.candidate) return; l.out.push(e.candidate.toJSON()); l.outT ||= setTimeout(() => { l.outT = 0; if (mine()) send(uid, 'ice', { sid, c: l.out.splice(0) }); }, 60); };
    pc.onconnectionstatechange = () => {
      if (!mine()) return; clearTimeout(l.discT); const s = pc.connectionState;
      if (s === 'connected') l.tries = 0; else if (s === 'disconnected') l.discT = setTimeout(() => again(l), 2500); else if (s === 'failed') again(l);
    };
    L.set(uid, l); return l;
  }
  // Netz gewechselt oder weg: Wer angeboten hat, startet die Verbindung neu (erst sanft, dann ganz neu)
  async function again(l) {
    if (dead || L.get(l.uid) !== l || !l.offerer || l.tries >= 4) return; l.tries++;
    if (l.tries > 1) { const t = l.tries; await offer(l.uid); const n = L.get(l.uid); if (n) n.tries = t; return; }
    try { await l.pc.setLocalDescription(await l.pc.createOffer({ iceRestart: true })); await send(l.uid, 'offer', { sid: l.sid, sdp: l.pc.localDescription.sdp }); } catch {}
  }
  const send = (uid, kind, payload) => Promise.resolve(o.signal(uid, kind, payload)).catch(e => console.warn('ffa_signal', kind, e?.message || e));
  async function offer(uid) {
    await iceP; if (dead) return; const l = make(uid, Math.random().toString(36).slice(2, 12), true);
    try { await l.pc.setLocalDescription(await l.pc.createOffer()); if (L.get(uid) === l) await send(uid, 'offer', { sid: l.sid, sdp: l.pc.localDescription.sdp }); } catch (e) { console.warn('ffa offer', e); }
  }
  // Zeile aus ffa_signals (Echtzeit oder nachgeladen), jede nur einmal, der Reihe nach
  function signal(row) {
    if (dead || !row?.id || seen.has(row.id)) return; seen.add(row.id);
    chain = chain.then(async () => {
      if (dead) return; const uid = row.from_user, p = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload || {}; let l = L.get(uid);
      if (row.kind === 'offer') {
        await iceP; if (!l || l.sid !== p.sid) l = make(uid, p.sid, false);
        await l.pc.setRemoteDescription({ type: 'offer', sdp: p.sdp }); await flush(l); await l.pc.setLocalDescription(await l.pc.createAnswer()); send(uid, 'answer', { sid: l.sid, sdp: l.pc.localDescription.sdp });
      } else if (!l || l.sid !== p.sid) return;
      else if (row.kind === 'answer') { if (l.pc.signalingState === 'have-local-offer') { await l.pc.setRemoteDescription({ type: 'answer', sdp: p.sdp }); await flush(l); } }
      else if (row.kind === 'ice') { l.pend.push(...(Array.isArray(p.c) ? p.c : [])); if (l.pc.remoteDescription) await flush(l); }
    }).catch(e => console.warn('ffa signal', e?.message || e));
  }
  async function flush(l) { for (const c of l.pend.splice(0)) try { await l.pc.addIceCandidate(c); } catch {} }
  function drop(uid) { const l = L.get(uid); if (!l) return; L.delete(uid); clearTimeout(l.discT); clearTimeout(l.outT); try { l.pc.close(); } catch {} if (l.ok) o.close(uid); }
  function raw(l, buf) { if (l.u.readyState === 'open' && l.u.bufferedAmount < 48e3) try { l.u.send(buf); } catch {} }
  const json = (uid, m) => { const l = L.get(uid); if (l?.ok) try { l.r.send(typeof m === 'string' ? m : JSON.stringify(m)); } catch {} };
  // Lebenszeichen und Laufzeit; nicht zustande gekommene Verbindungen nach 12 s neu versuchen
  const beat = setInterval(() => { for (const l of L.values()) { if (l.ok) { const d = new DataView(new ArrayBuffer(9)); d.setUint8(0, 3); d.setFloat64(1, now()); raw(l, d.buffer); } else if (l.offerer && now() - l.t0 > 12000) { l.t0 = now(); l.tries = Math.max(1, l.tries); again(l); } } }, 1000);
  return {
    offer, signal, drop, json,
    all: m => { const s = JSON.stringify(m); for (const u of L.keys()) json(u, s); },
    bin: (uid, buf) => { const l = L.get(uid); if (l?.ok) raw(l, buf); }, binAll: buf => { for (const l of L.values()) if (l.ok) raw(l, buf); },
    ok: uid => !!L.get(uid)?.ok, alive: (uid, ms = 4000) => { const l = L.get(uid); return !!l?.ok && now() - l.heard < ms; }, has: uid => L.has(uid), age: uid => { const l = L.get(uid); return l ? now() - l.t0 : 0; }, rtt: uid => L.get(uid)?.rtt || 0,
    list: () => [...L.values()].filter(l => l.ok).map(l => l.uid),
    lastId: () => Math.max(0, ...seen),
    close: () => { dead = true; clearInterval(beat); [...L.keys()].forEach(u => { const l = L.get(u); L.delete(u); clearTimeout(l.discT); clearTimeout(l.outT); try { l.pc.close(); } catch {} }); },
  };
}
