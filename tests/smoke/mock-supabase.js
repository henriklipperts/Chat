// Attrappe für supabase-js im Browser (nur für den Smoke-Test). Daten und RPC-Antworten kommen aus window.__MOCK.
const M = () => window.__MOCK;
// Einführungs-Touren (tour.js) würden sonst in jedem Test über der App liegen; nur tests/smoke/tour.mjs schaltet sie ein
if (!M()?.tours) window.__toursOff = true;
const log = (...a) => (window.__calls ||= []).push(a);
const clone = x => JSON.parse(JSON.stringify(x));
const wait = () => (M()?.latency ? new Promise(r => setTimeout(r, M().latency)) : Promise.resolve());
// Kurzer Ton als WAV-Data-URL (für Sound-Dateien im Bucket "sounds"), damit Abspielen im Test wirklich klappt
const WAV_URL = (() => {
  const rate = 8000, n = rate * 0.8, b = new Uint8Array(44 + n * 2), dv = new DataView(b.buffer);
  const str = (o, t) => [...t].forEach((c, i) => dv.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, rate, true); dv.setUint32(28, rate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); str(36, 'data'); dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) dv.setInt16(44 + i * 2, Math.sin(i / rate * 2 * Math.PI * 440) * 3000, true);
  let bin = ''; b.forEach(x => { bin += String.fromCharCode(x); }); return 'data:audio/wav;base64,' + btoa(bin);
})();

class Q {
  constructor(t) { this.t = t; this.f = []; this.sel = '*'; this.op = 'select'; this.lim = null; this.ord = null; this.one = null; this.head = false; }
  select(s = '*', o = {}) { if (this.op === 'select') this.sel = s; else this.ret = s; if (o.head) this.head = true; return this; }
  eq(k, v) { this.f.push(r => r[k] === v); return this; }
  neq(k, v) { this.f.push(r => r[k] !== v); return this; }
  gt(k, v) { this.f.push(r => r[k] > v); return this; }
  lt(k, v) { this.f.push(r => r[k] < v); return this; }
  in(k, v) { this.f.push(r => v.includes(r[k])); return this; }
  ilike(k, p) { const re = new RegExp('^' + p.replace(/\\(.)/g, '$1').replace(/[.*+?^${}()|[\]]/g, '\\$&').replace(/%/g, '.*') + '$', 'i'); this.f.push(r => re.test(r[k] || '')); return this; }
  order(k, o = {}) { this.ord = [k, o.ascending !== false]; return this; }
  limit(n) { this.lim = n; return this; }
  range(a, b) { this.from0 = a; this.lim = b - a + 1; return this; }
  not(k, op, v) { this.f.push(r => !(op === 'is' && v === null ? r[k] == null : r[k] === v)); return this; }
  // nur „spalte.ilike.muster,…“ (geteilte Medien: Links)
  or(expr) { const parts = expr.split(',').map(x => x.includes('.eq.') ? [x.split('.eq.')[0], null, x.split('.eq.')[1]] : x.split('.ilike.')).map(([k, p, v]) => [k, p == null ? null : new RegExp('^' + p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*') + '$', 'i'), v]);
    this.f.push(r => parts.some(([k, re, v]) => re ? re.test(r[k] || '') : String(r[k]) === v)); return this; }   // „spalte.eq.wert“ (Spiele: player_x/player_o)
  single() { this.one = 'single'; return this; }
  maybeSingle() { this.one = 'maybe'; return this; }
  insert(row) { this.op = 'insert'; this.row = row; return this; }
  update(v) { this.op = 'update'; this.val = v; return this; }
  delete() { this.op = 'delete'; return this; }
  // M().latency (ms): simulierte Netzlaufzeit je Anfrage (Leistungsmessung tests/perf/perf.mjs), sonst sofort
  then(res, rej) { return wait().then(() => this.run()).then(res, rej); }
  run() {
    const db = M().db; const rows = db[this.t] ||= [];
    log('from', this.t, this.op, this.sel);
    if (this.op === 'insert') {
      if (M().banned && ['messages', 'reactions'].includes(this.t)) return { data: null, error: { message: 'Dein Konto ist gesperrt' } };
      if (this.t === 'messages') {
        // Chat-Test: Netzfehler, fehlende migration-12.sql (unbekannte Spalte), doppelte client_id
        if (M().failInsert) return { data: null, error: { message: 'Failed to fetch' } };
        const col = M().noMig12 && ['client_id', 'media'].find(k => k in this.row);
        if (col) return { data: null, error: { code: 'PGRST204', message: `Could not find the '${col}' column of 'messages' in the schema cache` } };
        if (this.row.client_id && rows.some(x => x.client_id === this.row.client_id && x.user_id === this.row.user_id)) return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "messages_user_client"' } };
      }
      const r = { id: this.t === 'sounds' ? crypto.randomUUID() : Date.now() + Math.floor(Math.random() * 1000), created_at: new Date().toISOString(), reactions: [], ...this.row };
      rows.push(r); return { data: this.one ? clone(r) : [clone(r)], error: null };
    }
    let out = rows.filter(r => this.f.every(f => f(r)));
    if (this.op === 'update') { out.forEach(r => Object.assign(r, this.val)); return { data: null, error: null }; }
    if (this.op === 'delete') { db[this.t] = rows.filter(r => !out.includes(r)); return { data: null, error: null }; }
    if (this.head) return { data: null, count: out.length, error: null };
    out = clone(out);
    if (this.ord) { const [k, asc] = this.ord; out.sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * (asc ? 1 : -1)); }
    if (this.lim != null) out = out.slice(this.from0 || 0, (this.from0 || 0) + this.lim);
    const byId = (t, id) => clone((db[t] || []).find(x => x.id === id) || null);
    out.forEach(r => {
      if (this.sel.includes('rooms(')) r.rooms = byId('rooms', r.room_id);
      if (this.sel.includes('profiles(')) r.profiles = byId('profiles', r.user_id);
      if (this.sel.includes('messages(')) r.messages = byId('messages', r.message_id);
      if (this.t === 'messages' && this.sel.includes('reactions(') && r.media_type === 'sound' && !r.reactions) r.reactions = [];
      if (this.sel.includes('poll_votes(')) r.poll_votes = (db.poll_votes || []).filter(x => x.poll_id === r.id).map(x => ({ user_id: x.user_id, option_idx: x.option_idx }));
      if (this.sel.includes('reactions(')) r.reactions = (db.reactions || []).filter(x => x.message_id === r.id).map(x => ({ emoji: x.emoji, user_id: x.user_id }));
    });
    if (this.one) return { data: out[0] || null, error: null };
    return { data: out, error: null };
  }
}

// Live-Kanäle: Handler werden gesammelt, der Test löst Ereignisse mit window.__emit(tabelle, ereignis, zeile) aus
function channel(name) {
  const hs = [];
  const ch = { name, on(kind, f, cb) { hs.push({ kind, f, cb }); return ch; }, subscribe(cb) { setTimeout(() => cb && cb('SUBSCRIBED'), 0); return ch; }, send() {}, track: async () => { log('track', name); }, untrack: async () => { log('untrack', name); }, presenceState: () => M().presence || {} };
  (window.__chs ||= []).push(ch); ch.hs = hs;
  return ch;
}
window.__emit = (table, type, row) => (window.__chs || []).forEach(ch => ch.hs.forEach(h => {
  if (h.kind === 'postgres_changes' && h.f.table === table && (h.f.event === '*' || h.f.event === type)) h.cb({ eventType: type, new: type === 'DELETE' ? {} : row, old: type === 'DELETE' ? row : {} });
}));
// Presence: window.__presence(['id1', …]) setzt, wer online ist, und löst „sync“ aus
window.__presence = ids => { M().presence = Object.fromEntries(ids.map(id => [id, [{}]])); (window.__chs || []).forEach(ch => ch.hs.forEach(h => { if (h.kind === 'presence' && h.f.event === 'sync') h.cb(); })); };
const svgUrl = p => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="260"><rect width="400" height="260" fill="#9ab"/><text x="20" y="140" font-size="28" fill="#fff">${p.split('/').pop()}</text></svg>`);

export function createClient() {
  return {
    auth: {
      getSession: async () => ({ data: { session: M().me ? { user: { id: M().me }, access_token: M().accessToken } : null } }),
      onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; },
      signOut: async o => { log('signOut', o); return {}; },
      signUp: async o => { log('signUp', o); await wait(); if (M().signUp) return M().signUp(o); return { data: { session: null, user: null }, error: null }; },
      // Anmelden: M().signIn(o) entscheidet (setzt bei Erfolg M().me), sonst „falsches Passwort“
      signInWithPassword: async o => { log('signIn', o); await wait(); if (M().signIn) return M().signIn(o); return { data: { user: null, session: null }, error: { message: 'Invalid login credentials', status: 400 } }; },
      updateUser: async o => { log('updateUser', o); await wait(); return M().updateUser ? M().updateUser(o) : { data: { user: { id: M().me } }, error: null }; },
    },
    from: t => new Q(t),
    // Edge Functions: M().functions[name](body) antwortet, sonst „nicht ausgeliefert“ (404)
    functions: {
      invoke: async (name, o) => {
        log('fn', name, o?.body); await wait();
        const h = M().functions?.[name];
        if (!h) return { data: null, error: { message: 'not found', context: { status: 404 } } };
        try { return { data: await h(o?.body || {}), error: null }; } catch (e) { return { data: null, error: { message: e.message } }; }
      },
    },
    rpc: async (name, args) => {
      log('rpc', name, args);
      await wait();
      const h = M().rpc[name];
      if (!h) return { data: null, error: { message: 'Funktion fehlt: ' + name, code: 'PGRST202' } };
      try { return { data: await h(args || {}), error: null }; } catch (e) { return { data: null, error: { message: e.message } }; }
    },
    storage: {
      from: b => ({
        getPublicUrl: p => ({ data: { publicUrl: 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#7a9"/></svg>`) } }),
        createSignedUrls: async (ps, s) => { log('signMany', b, ps.length, s, ps); await wait(); return { data: ps.map(p => ({ path: p, signedUrl: b === 'sounds' || /\.(m4a|webm|wav)$/.test(p) ? WAV_URL : (M().images?.[p] || svgUrl(p)), error: null })), error: null }; },
        createSignedUrl: async (p, s) => { log('sign', b, p, s); if (M().sign) { const u = M().sign(b, p); if (u) return { data: { signedUrl: u }, error: null }; } if (b === 'sounds' || /\.(m4a|webm|wav)$/.test(p)) return { data: { signedUrl: WAV_URL }, error: null }; return { data: { signedUrl: M().images?.[p] || svgUrl(p) }, error: null }; },
        upload: async (p, blob, o) => {
          log('upload', b, p, blob?.size, o?.contentType);
          if (M().failUpload) return { error: { message: 'Failed to fetch' } };
          if (M().uploadDelay) await new Promise(r => setTimeout(r, M().uploadDelay));
          (M().uploads ||= []).push({ bucket: b, path: p, size: blob?.size, type: o?.contentType }); return { error: null };
        },
        copy: async (from, to) => { log('copy', b, from, to); (M().copies ||= []).push({ bucket: b, from, to }); return { data: { path: to }, error: null }; },
        remove: async paths => { log('remove', b, paths); return { data: [], error: null }; },
      }),
    },
    channel,
    removeChannel(ch) { window.__chs = (window.__chs || []).filter(c => c !== ch); },
    async removeAllChannels() { log('removeAllChannels', (window.__chs || []).length); window.__chs = []; window.__rtConnected = false; return []; },
    realtime: { connect() { window.__rtConnected = true; }, disconnect() { window.__rtConnected = false; }, isConnected: () => window.__rtConnected !== false },
  };
}
