// Anmelden, Registrieren und Passwort vergessen: nur Benutzername und Passwort (migration-23.sql).
// Supabase Auth braucht intern eine E-Mail-Adresse. Neue Konten bekommen eine unsichtbare Kennung
// u<32 Hex>@<projekt>.supabase.co, an die nie eine Mail geht. Angemeldet wird mit dem Benutzernamen: login_email()
// liefert die Kennung dazu. Ältere Konten mit echter E-Mail melden sich ein letztes Mal mit der E-Mail an und werden
// dann umgestellt (use_username_login). Wer sein Passwort vergisst, nutzt den Wiederherstellungscode oder fragt den Admin.
import { SUPABASE_URL } from './config.js';

let C;   // { sb, consent, signupMeta, startApp, openModal, closeModal, toast, ico }
const $ = s => document.querySelector(s);
const mk = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };

// Domain der internen Kennung: der Host des Supabase-Projekts (existiert, gehört zum Projekt, bekommt nie Mail von uns)
export const LOGIN_DOMAIN = (() => { try { return new URL(SUPABASE_URL).hostname.toLowerCase(); } catch { return 'nutzer.chat'; } })();
const USER_RE = /^[A-Za-z0-9_.-]{3,20}$/;
const missing = e => /PGRST202|Could not find the function|Funktion fehlt/i.test(String(e?.message || e?.code || '') + ' ' + (e?.code || ''));

function internalEmail() {
  const b = new Uint8Array(16); crypto.getRandomValues(b);
  return 'u' + [...b].map(x => x.toString(16).padStart(2, '0')).join('') + '@' + LOGIN_DOMAIN;
}

// Verständliche Meldungen statt der englischen Texte von Supabase
export function authError(err) {
  const t = String(err?.message || err || '');
  if (/Invalid login credentials/i.test(t)) return 'Benutzername oder Passwort stimmt nicht.';
  if (/Failed to fetch|NetworkError|Load failed|network|fetch/i.test(t)) return 'Keine Verbindung zum Server. Prüfe dein Internet und versuch es nochmal.';
  if (/rate limit|too many|429/i.test(t)) return 'Zu viele Versuche. Warte eine Minute und versuch es dann nochmal.';
  if (/Password should be at least|weak password|weak_password/i.test(t)) return 'Das Passwort ist zu kurz oder zu einfach. Nimm mindestens 6 Zeichen.';
  if (/should be different from the old/i.test(t)) return 'Das neue Passwort muss anders sein als das alte.';
  if (/banned/i.test(t)) return 'Dieses Konto ist gesperrt.';
  if (/Email not confirmed/i.test(t)) return 'Das Konto ist noch nicht freigeschaltet. Der Admin muss in Supabase „Confirm email“ ausschalten.';
  if (/already registered|already exists|Database error saving new user|duplicate key/i.test(t)) return 'Dieser Benutzername ist schon vergeben.';
  if (/Signups not allowed|signup.*disabled/i.test(t)) return 'Registrieren ist gerade ausgeschaltet.';
  if (/reauthentication|nonce/i.test(t)) return 'Bitte melde dich einmal ab und wieder an, dann klappt das Ändern.';
  return t || 'Etwas ist schiefgelaufen. Versuch es nochmal.';
}

// Auge im Passwortfeld: zeigt oder versteckt das Passwort
export function eyeToggle(input, btn) {
  const set = on => {
    input.type = on ? 'text' : 'password';
    btn.replaceChildren(C.ico(on ? 'eyeoff' : 'eye'));
    btn.setAttribute('aria-pressed', String(on));
    btn.title = on ? 'Passwort verbergen' : 'Passwort anzeigen'; btn.setAttribute('aria-label', btn.title);
  };
  btn.onclick = () => { set(input.type === 'password'); input.focus(); };
  set(false);
  return () => set(false);
}
function pwField(label, ac, ph) {
  const l = mk('label', 'pw-label'); l.append(mk('span', null, label));
  const w = mk('span', 'pw-wrap'), i = mk('input'), b = mk('button', 'pw-eye');
  i.type = 'password'; i.autocomplete = ac; i.maxLength = 72; i.placeholder = ph || 'mind. 6 Zeichen'; b.type = 'button';
  w.append(i, b); l.append(w); eyeToggle(i, b);
  return { el: l, input: i };
}

/* ---------- Anmeldeseite ---------- */
let mode = 'login', resetEye = () => {};
const TXT = {
  login: { go: 'Anmelden', pass: 'Passwort', ac: 'current-password', hint: 'Älteres Konto mit E-Mail? Dann einmal mit der E-Mail-Adresse anmelden, danach geht es mit dem Benutzernamen.' },
  signup: { go: 'Konto erstellen', pass: 'Passwort', ac: 'new-password', hint: 'Keine E-Mail nötig. Merk dir deinen Benutzernamen und dein Passwort gut. Einen Anzeigenamen mit Emoji und Leerzeichen kannst du danach im Profil wählen.' },
  forgot: { go: 'Passwort neu setzen', pass: 'Neues Passwort', ac: 'new-password', hint: 'Keinen Code? Frag den Admin. Er kann dir ein neues Passwort geben.' },
};
function setMode(m) {
  mode = m;
  document.querySelectorAll('#auth-tabs button').forEach(x => x.classList.toggle('on', x.dataset.m === m));
  $('#auth-tabs').classList.toggle('hidden', m === 'forgot');
  $('#a-title').classList.toggle('hidden', m !== 'forgot');
  $('#lbl-code').classList.toggle('hidden', m !== 'forgot');
  C.consent.el.classList.toggle('hidden', m !== 'signup');
  const t = TXT[m];
  $('#a-go').textContent = t.go; $('#a-pass-t').textContent = t.pass; $('#a-pass').autocomplete = t.ac;
  $('#a-user').placeholder = m === 'login' ? 'dein_name' : m === 'signup' ? 'z. B. dein_name (3–20 Zeichen)' : 'dein_name';
  $('#a-forgot').textContent = m === 'forgot' ? 'Zurück zum Anmelden' : 'Passwort vergessen?';
  $('#a-forgot').parentElement.classList.toggle('hidden', m === 'signup');
  $('#a-hint').textContent = t.hint;
  $('#a-msg').textContent = ''; $('#a-msg').className = 'msg-line';
  if (m !== 'forgot') $('#a-code').value = '';
  resetEye();
}
const say = (t, good) => { const m = $('#a-msg'); m.className = 'msg-line' + (good ? ' ok' : ''); m.textContent = t; };

export function initLogin(ctx) {
  C = ctx;
  resetEye = eyeToggle($('#a-pass'), $('#a-eye'));
  document.querySelectorAll('#auth-tabs button').forEach(b => b.onclick = () => setMode(b.dataset.m));
  $('#a-forgot').onclick = () => setMode(mode === 'forgot' ? 'login' : 'forgot');
  // Code beim Tippen in Blöcke teilen: abcd efgh → ABCD-EFGH
  $('#a-code').addEventListener('input', e => {
    const raw = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
    e.target.value = raw.match(/.{1,4}/g)?.join('-') || '';
  });
  $('#auth-form').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = $('#a-go'); say('');
    btn.disabled = true; btn.classList.add('busy');
    try {
      if (mode === 'signup') await signup();
      else if (mode === 'forgot') await forgot();
      else await login();
    } catch (err) { say(authError(err)); }
    finally { btn.disabled = false; btn.classList.remove('busy'); }
  });
  setMode('login');
}

async function login() {
  const id = $('#a-user').value.trim(), pass = $('#a-pass').value;
  if (!id) throw new Error('Gib deinen Benutzernamen ein.');
  if (!pass) throw new Error('Gib dein Passwort ein.');
  let email, legacy = false;
  if (id.includes('@')) { email = id.toLowerCase(); legacy = true; }
  else {
    const { data, error } = await C.sb.rpc('login_email', { p_username: id });
    if (error) {
      if (missing(error)) throw new Error('Anmelden mit Benutzername ist noch nicht eingerichtet (migration-23.sql). Melde dich vorerst mit deiner E-Mail an.');
      throw error;
    }
    if (!data) throw new Error(USER_RE.test(id) ? `Den Benutzernamen „${id}“ gibt es nicht. Vertippt?` : 'Angemeldet wird mit deinem Benutzernamen (nur Buchstaben, Zahlen, _ . -), nicht mit dem Anzeigenamen. Den Benutzernamen siehst du in der App unter Einstellungen → Konto.');
    if (data === 'email') { legacy = true; throw new Error('Dein Konto nutzt noch eine E-Mail-Adresse. Melde dich bitte einmal mit der E-Mail an, danach klappt es mit dem Benutzernamen.'); }
    email = data;
  }
  const { data, error } = await C.sb.auth.signInWithPassword({ email, password: pass });
  if (error) throw error;
  let converted = false;
  if (legacy) {
    const { error: e2 } = await C.sb.rpc('use_username_login', { p_domain: LOGIN_DOMAIN });
    converted = !e2;
  }
  keepSession();
  await C.startApp(data.user);
  if (converted) C.toast('Ab jetzt meldest du dich mit deinem Benutzernamen an.');
  offerCode(converted);
}

async function signup() {
  const user = $('#a-user').value.trim(), pass = $('#a-pass').value;
  if (!USER_RE.test(user)) throw new Error(user.length < 3 || user.length > 20 ? 'Benutzername: 3 bis 20 Zeichen.' : 'Benutzername: nur Buchstaben, Zahlen und _ . - (keine Leerzeichen oder Umlaute).');
  if (pass.length < 6) throw new Error('Passwort: mindestens 6 Zeichen.');
  const consent = C.consent.read();
  // migration-36.sql: der Benutzername darf weder als Benutzername noch als Anzeigename vergeben sein (er ist anfangs beides)
  let { data: free, error: fe } = await C.sb.rpc('login_name_free', { p: user });
  if (fe && missing(fe)) ({ data: free, error: fe } = await C.sb.rpc('username_free', { p: user }));
  if (fe && !missing(fe)) throw fe;
  if (free === false) throw new Error(`„${user}“ ist schon vergeben. Nimm einen anderen Benutzernamen.`);
  const { data, error } = await C.sb.auth.signUp({ email: internalEmail(), password: pass, options: { data: { username: user, ...C.signupMeta(consent) } } });
  if (error) throw error;
  if (!data.session) throw new Error('Konto erstellt, aber noch nicht freigeschaltet: Der Admin muss in Supabase „Confirm email“ ausschalten.');
  keepSession();
  await C.startApp(data.user, consent);
  const { data: code, error: ce } = await C.sb.rpc('new_recovery_code');
  if (!ce && code) showRecoveryCode(code, { first: true });
}

async function forgot() {
  const user = $('#a-user').value.trim(), code = $('#a-code').value.trim(), pass = $('#a-pass').value;
  if (!user) throw new Error('Gib deinen Benutzernamen ein.');
  if (code.replace(/[^A-Za-z0-9]/g, '').length !== 16) throw new Error('Der Wiederherstellungscode hat 16 Zeichen (XXXX-XXXX-XXXX-XXXX).');
  if (pass.length < 6) throw new Error('Das neue Passwort braucht mindestens 6 Zeichen.');
  const { data, error } = await C.sb.rpc('reset_password_with_code', { p_username: user, p_code: code, p_password: pass, p_domain: LOGIN_DOMAIN });
  if (error) throw new Error(missing(error) ? 'Passwort zurücksetzen ist noch nicht eingerichtet (migration-23.sql). Frag den Admin.' : authError(error));
  if (!data?.ok) throw new Error(data?.error || 'Das hat nicht geklappt.');
  const { data: s, error: e2 } = await C.sb.auth.signInWithPassword({ email: data.email, password: pass });
  if (e2) throw e2;
  keepSession();
  await C.startApp(s.user);
  C.toast('Neues Passwort gespeichert');
  if (data.code) showRecoveryCode(data.code, { replaced: true });
}

// Angemeldet bleiben: den Browser bitten, die gespeicherte Anmeldung nicht bei Platzmangel zu löschen
export function keepSession() { try { navigator.storage?.persist?.().catch(() => {}); } catch {} }

// Nach dem Anmelden: wer noch keinen Code hat (ältere Konten, vom Admin zurückgesetzt), bekommt einen angeboten
async function offerCode(force) {
  const { data: has, error } = await C.sb.rpc('has_recovery_code');
  if (error || has) return;
  C.openModal(box => {
    box.classList.add('rc-box');
    box.append(mk('h3', null, force ? 'Neu: Anmelden ohne E-Mail' : 'Wiederherstellungscode'));
    box.append(mk('p', null, (force ? 'Ab jetzt meldest du dich nur noch mit deinem Benutzernamen und Passwort an. ' : '')
      + 'Mit einem Wiederherstellungscode kannst du selbst ein neues Passwort setzen, falls du es einmal vergisst. Ohne Code hilft nur der Admin.'));
    const go = mk('button', 'gold', 'Code erstellen'); go.type = 'button';
    go.onclick = async () => {
      go.disabled = true;
      const { data, error: e } = await C.sb.rpc('new_recovery_code');
      if (e) { go.disabled = false; return C.toast(authError(e)); }
      showRecoveryCode(data, { first: true });
    };
    const later = mk('button', 'ghost', 'Später (Einstellungen → Konto)'); later.type = 'button'; later.onclick = () => C.closeModal();
    box.append(go, later);
  });
}

/* ---------- Code anzeigen (einmalig) ---------- */
export function showRecoveryCode(code, { first, replaced } = {}) {
  C.openModal(box => {
    box.classList.add('rc-box');
    box.append(mk('h3', null, replaced ? 'Dein neuer Wiederherstellungscode' : 'Dein Wiederherstellungscode'));
    box.append(mk('p', null, (replaced ? 'Der alte Code gilt nicht mehr. ' : '')
      + 'Falls du dein Passwort vergisst, kannst du damit unter „Passwort vergessen?“ ein neues setzen. Er wird nur jetzt angezeigt.'));
    const c = mk('div', 'rc-code', code); c.setAttribute('aria-label', 'Code ' + code.split('').join(' '));
    box.append(c);
    const acts = mk('div', 'rc-acts');
    const cp = mk('button', 'ghost', 'Kopieren'); cp.type = 'button';
    cp.onclick = async () => { try { await navigator.clipboard.writeText(code); C.toast('Code kopiert'); } catch { C.toast('Kopieren ging nicht. Schreib ihn bitte ab.'); } };
    const dl = mk('button', 'ghost', 'Als Datei sichern'); dl.type = 'button';
    dl.onclick = () => {
      const txt = `Chat – Wiederherstellungscode\n\nBenutzername: ${C.profile()?.username || ''}\nCode: ${code}\n\nNutzen unter „Passwort vergessen?“ auf der Anmeldeseite. Nicht weitergeben.\n`;
      const url = URL.createObjectURL(new Blob([txt], { type: 'text/plain' }));
      const a = mk('a'); a.href = url; a.download = 'chat-wiederherstellungscode.txt'; document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    };
    acts.append(cp, dl); box.append(acts);
    box.append(mk('p', 'hint', 'Tipp: Aufschreiben oder ein Foto davon machen. Gib den Code niemandem, auch nicht Freunden.'));
    const chk = mk('label', 'rc-ok'), cb = mk('input'); cb.type = 'checkbox'; cb.id = 'rc-ok';
    chk.append(cb, mk('span', null, 'Ich habe den Code aufgeschrieben oder gespeichert'));
    const done = mk('button', 'gold', 'Fertig'); done.type = 'button'; done.disabled = true;
    cb.onchange = () => { done.disabled = !cb.checked; };
    done.onclick = () => C.closeModal();
    box.append(chk, done);
    if (first) box.querySelector('.mbar')?.classList.add('hidden');   // beim ersten Mal nicht aus Versehen wegklicken
  });
}

/* ---------- Einstellungen → Konto ---------- */
export function openChangePassword() {
  C.openModal(box => {
    box.classList.add('rc-box');
    box.append(mk('h3', null, 'Passwort ändern'));
    const a = pwField('Neues Passwort', 'new-password'), b = pwField('Neues Passwort wiederholen', 'new-password', 'nochmal eingeben');
    // verstecktes Benutzername-Feld, damit Passwort-Manager das neue Passwort dem richtigen Konto zuordnen
    const u = mk('input'); u.type = 'text'; u.autocomplete = 'username'; u.value = C.profile()?.username || ''; u.hidden = true; u.style.display = 'none'; u.tabIndex = -1;
    const f = mk('form', 'rc-form'); f.noValidate = true;
    const msg = mk('p', 'msg-line'), go = mk('button', 'gold', 'Speichern'); go.type = 'submit';
    f.append(u, a.el, b.el, go, msg);
    f.onsubmit = async e => {
      e.preventDefault(); msg.textContent = '';
      if (a.input.value.length < 6) { msg.textContent = 'Mindestens 6 Zeichen.'; return; }
      if (a.input.value !== b.input.value) { msg.textContent = 'Die beiden Passwörter sind nicht gleich.'; return; }
      go.disabled = true;
      const { error } = await C.sb.auth.updateUser({ password: a.input.value });
      go.disabled = false;
      if (error) { msg.textContent = authError(error); return; }
      C.closeModal(); C.toast('Passwort geändert');
    };
    box.append(f);
    box.append(mk('p', 'hint', 'Auf anderen Geräten bleibst du angemeldet.'));
  });
}

// true/false, null = noch nicht eingerichtet (migration-23.sql)
export async function hasRecoveryCode() {
  const { data, error } = await C.sb.rpc('has_recovery_code');
  return error ? null : !!data;
}

export function newRecoveryCode(had) {
  const make = async () => {
    const { data, error } = await C.sb.rpc('new_recovery_code');
    if (error) return C.toast(missing(error) ? 'Noch nicht eingerichtet (migration-23.sql).' : authError(error));
    showRecoveryCode(data, { replaced: had });
  };
  if (!had) return make();
  C.openModal(box => {
    box.append(mk('h3', null, 'Neuen Code erstellen?'));
    box.append(mk('p', null, 'Dein bisheriger Wiederherstellungscode gilt dann nicht mehr.'));
    const go = mk('button', 'gold', 'Neuen Code erstellen'); go.type = 'button'; go.onclick = make;
    box.append(go);
  });
}
