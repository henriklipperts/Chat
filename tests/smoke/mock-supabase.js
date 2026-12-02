// Attrappe für supabase-js im Browser (nur für den Smoke-Test). Daten und RPC-Antworten kommen aus window.__MOCK.
const M = () => window.__MOCK;
const log = (...a) => (window.__calls ||= []).push(a);
const clone = x => JSON.parse(JSON.stringify(x));

class Q {
  constructor(t) { this.t = t; this.f = []; this.sel = '*'; this.op = 'select'; this.lim = null; this.ord = null; this.one = null; this.head = false; }
  select(s = '*', o = {}) { if (this.op === 'select') this.sel = s; else this.ret = s; if (o.head) this.head = true; return this; }
  eq(k, v) { this.f.push(r => r[k] === v); return this; }
  neq(k, v) { this.f.push(r => r[k] !== v); return this; }
  gt(k, v) { this.f.push(r => r[k] > v); return this; }
  in(k, v) { this.f.push(r => v.includes(r[k])); return this; }
  ilike(k, p) { const re = new RegExp('^' + p.replace(/\\(.)/g, '$1').replace(/[.*+?^${}()|[\]]/g, '\\$&').replace(/%/g, '.*') + '$', 'i'); this.f.push(r => re.test(r[k] || '')); return this; }
  order(k, o = {}) { this.ord = [k, o.ascending !== false]; return this; }
  limit(n) { this.lim = n; return this; }
  single() { this.one = 'single'; return this; }
  maybeSingle() { this.one = 'maybe'; return this; }
  insert(row) { this.op = 'insert'; this.row = row; return this; }
  update(v) { this.op = 'update'; this.val = v; return this; }
  delete() { this.op = 'delete'; return this; }
  then(res, rej) { return Promise.resolve().then(() => this.run()).then(res, rej); }
  run() {
    const db = M().db; const rows = db[this.t] ||= [];
    log('from', this.t, this.op, this.sel);
    if (this.op === 'insert') {
      if (M().banned && ['messages', 'reactions'].includes(this.t)) return { data: null, error: { message: 'Dein Konto ist gesperrt' } };
      const r = { id: Date.now(), created_at: new Date().toISOString(), reactions: [], ...this.row };
      rows.push(r); return { data: this.one ? clone(r) : [clone(r)], error: null };
    }
    let out = rows.filter(r => this.f.every(f => f(r)));
    if (this.op === 'update') { out.forEach(r => Object.assign(r, this.val)); return { data: null, error: null }; }
    if (this.op === 'delete') { db[this.t] = rows.filter(r => !out.includes(r)); return { data: null, error: null }; }
    if (this.head) return { data: null, count: out.length, error: null };
    out = clone(out);
    if (this.ord) { const [k, asc] = this.ord; out.sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * (asc ? 1 : -1)); }
    if (this.lim != null) out = out.slice(0, this.lim);
    const byId = (t, id) => clone((db[t] || []).find(x => x.id === id) || null);
    out.forEach(r => {
      if (this.sel.includes('rooms(')) r.rooms = byId('rooms', r.room_id);
      if (this.sel.includes('profiles(')) r.profiles = byId('profiles', r.user_id);
      if (this.sel.includes('messages(')) r.messages = byId('messages', r.message_id);
      if (this.sel.includes('reactions(')) r.reactions = (db.reactions || []).filter(x => x.message_id === r.id).map(x => ({ emoji: x.emoji, user_id: x.user_id }));
    });
    if (this.one) return { data: out[0] || null, error: null };
    return { data: out, error: null };
  }
}

function channel() {
  const ch = { on() { return ch; }, subscribe(cb) { setTimeout(() => cb && cb('SUBSCRIBED'), 0); return ch; }, send() {}, track: async () => {}, presenceState: () => M().presence || {} };
  return ch;
}

export function createClient() {
  return {
    auth: {
      getSession: async () => ({ data: { session: M().me ? { user: { id: M().me } } : null } }),
      onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; },
      signOut: async () => ({}),
    },
    from: t => new Q(t),
    rpc: async (name, args) => {
      log('rpc', name, args);
      const h = M().rpc[name];
      if (!h) return { data: null, error: { message: 'Funktion fehlt: ' + name, code: 'PGRST202' } };
      try { return { data: await h(args || {}), error: null }; } catch (e) { return { data: null, error: { message: e.message } }; }
    },
    storage: {
      from: b => ({
        getPublicUrl: p => ({ data: { publicUrl: 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#7a9"/></svg>`) } }),
        createSignedUrl: async (p, s) => { log('sign', b, p, s); return { data: { signedUrl: 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="260"><rect width="400" height="260" fill="#9ab"/><text x="20" y="140" font-size="28" fill="#fff">${p.split('/').pop()}</text></svg>`) }, error: null }; },
        upload: async () => ({ error: null }),
        remove: async paths => { log('remove', b, paths); return { data: [], error: null }; },
      }),
    },
    channel,
    removeChannel() {},
  };
}
