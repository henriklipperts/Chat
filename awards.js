// Wochensieger-Belohnungen (migration-32.sql): Banner, Krone und Abzeichen im Profil, Banner-Editor und „Du bist Wochensieger!“.
// Wird erst geladen, wenn ein Profil aufgeht (app.js openProfile) oder jemand gerade Wochensieger geworden ist.
// Die Krone am Profilbild selbst zeichnet app.js (avatar → crownOn), damit sie überall ohne dieses Modul erscheint.

let cssP = null;
function loadCss() {
  cssP ||= new Promise(res => {
    if (document.querySelector('link[href="awards.css"]')) return res();
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'awards.css';
    l.onload = l.onerror = () => res(); document.head.append(l);
    setTimeout(res, 3000);
  });
  return cssP;
}

const CACHE = new Map();   // user_id → { at, data }
const TTL = 60e3;
async function awardsOf(C, id, fresh) {
  const c = CACHE.get(id);
  if (!fresh && c && Date.now() - c.at < TTL) return c.data;
  const { data, error } = await C.sb.rpc('profile_awards', { p_user: id });
  if (error) throw error;
  CACHE.set(id, { at: Date.now(), data });
  return data;
}

export const PRESETS = [
  ['Lila', '#7928ca', '#ff0080', 135], ['Sonnenuntergang', '#ff7e5f', '#feb47b', 135], ['Ozean', '#2193b0', '#6dd5ed', 120],
  ['Wald', '#134e5e', '#71b280', 135], ['Gold', '#f7971e', '#ffd200', 120], ['Nacht', '#0f2027', '#2c5364', 160],
  ['Bonbon', '#f093fb', '#f5576c', 135], ['Eis', '#a1c4fd', '#c2e9fb', 120], ['Feuer', '#f12711', '#f5af19', 45],
  ['Galaxie', '#3a1c71', '#d76d77', 135], ['Minze', '#00b09b', '#96c93d', 135], ['Schiefer', '#434343', '#000000', 160],
];
const PATTERNS = ['⭐', '✨', '👑', '🔥', '💜', '⚡', '🏆', '🎮', '♟️', '🌈', '💎', '🍀', '🐍', '✌️', '💬', '🎬'];

// Banner als Element (auch für die Vorschau im Editor)
export function bannerEl(C, b, imgUrl) {
  const el = C.mk('div', 'aw-banner');
  paint(C, el, b, imgUrl);
  return el;
}
function paint(C, el, b, imgUrl) {
  el.replaceChildren();
  const g = `linear-gradient(${b.ang}deg, ${b.c1}, ${b.c2})`;
  const url = imgUrl || (b.img ? C.avatarUrl(b.img) : null);
  el.style.backgroundImage = url ? `url("${url}"), ${g}` : g;
  el.classList.toggle('img', !!url);
  if (b.pat) {
    const p = C.mk('div', 'aw-pat'); p.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 140; i++) p.append(C.mk('span', null, b.pat));
    el.append(p);
  }
}

const fmtWeek = w => {
  const d = new Date(w + 'T12:00:00Z');
  return d.toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
};
const plain = t => t || '';

// Profil ergänzen: Banner oben, Krone der letzten Woche, Abzeichen, eigener Knopf „Banner gestalten“
export async function decorate(C, w, u, mine, reopen) {
  let a;
  try { [a] = await Promise.all([awardsOf(C, u.id), loadCss()]); } catch { return; }
  if (!w.isConnected || !a) return;
  const anchor = [...w.children].find(e => e.tagName === 'BUTTON') || null;
  const put = el => w.insertBefore(el, anchor);
  if (a.banner) {
    w.classList.add('has-banner');
    const b = bannerEl(C, a.banner);
    if (a.banner.img) { b.classList.add('clk'); b.onclick = () => lightbox(C, C.avatarUrl(a.banner.img)); }
    w.prepend(b);
  }
  if (a.crown?.length) {
    const c = C.mk('div', 'aw-crown');
    c.append(C.mk('b', null, '👑 Wochensieger letzte Woche'));
    c.append(C.mk('span', null, a.crown.map(k => `${k[2] || ''} ${plain(k[1])}`.trim()).join(' · ')));
    put(c);
  }
  if (a.badges?.length) {
    const sec = C.mk('section', 'aw-badges');
    sec.append(C.mk('h4', null, `Abzeichen (${a.badges.reduce((n, b) => n + b.n, 0)})`));
    const grid = C.mk('div', 'aw-grid');
    a.badges.forEach(b => {
      const el = C.mk('div', 'aw-b' + (b.n >= 5 ? ' aw-t5' : b.n >= 3 ? ' aw-t3' : ''));
      el.title = `Zuletzt: Woche vom ${fmtWeek(b.last)}`;
      el.append(C.mk('span', 'aw-be', b.e || '🏅'));
      const t = C.mk('div', 'aw-bt');
      t.append(C.mk('b', null, `${b.n}× ${plain(b.t)}`), C.mk('small', null, 'Wochensieger'));
      t.title = `${b.n}× Wochensieger ${plain(b.t)}`;
      el.append(t);
      grid.append(el);
    });
    sec.append(grid);
    put(sec);
  }
  if (mine) {
    if (a.wins > 0) {
      const b = C.mk('button', 'ghost aw-edit', a.banner ? '🎨 Banner ändern' : '🎨 Banner gestalten'); b.type = 'button';
      b.onclick = () => openEditor(C, a.banner, reopen);
      put(b);
    } else {
      put(C.mk('p', 'aw-hint', 'Werde in einer Kategorie der Rangliste Wochensieger: Dann trägst du eine Woche lang die Krone 👑, bekommst ein Abzeichen und kannst dein eigenes Profil-Banner gestalten.'));
    }
  }
}

function lightbox(C, url) {
  const lb = C.mk('div', 'lightbox'); const img = C.mk('img'); img.src = url; img.alt = 'Banner';
  lb.append(img); lb.onclick = () => lb.remove(); document.body.append(lb);
}

/* ---------- Banner-Editor ---------- */
export async function openEditor(C, cur, back) {
  await loadCss();
  const me = C.me(), prof = C.myProfile() || C.users().get(me.id) || { id: me.id, username: '?' };
  const st = cur ? { ...cur } : { c1: PRESETS[0][1], c2: PRESETS[0][2], ang: PRESETS[0][3], pat: null, img: null };
  let file = null, fileUrl = null, dropImg = false, busy = false;
  const done = () => { if (fileUrl) URL.revokeObjectURL(fileUrl); back ? back() : C.closeModal(); };
  C.openModal(box => {
    box.classList.add('aw-box');
    box.append(C.mk('h3', null, 'Banner gestalten'));
    // Vorschau
    const prev = C.mk('div', 'aw-prev');
    const ban = C.mk('div', 'aw-banner');
    const pav = C.avatar(prof, 'aw-pav');
    prev.append(ban, pav, C.mk('b', 'aw-pname', prof.username));
    box.append(prev);
    const redraw = () => {
      paint(C, ban, { ...st, img: dropImg ? null : st.img }, file ? fileUrl : null);
      box.querySelectorAll('.aw-sw').forEach(b => b.classList.toggle('on', b.dataset.c1 === st.c1 && b.dataset.c2 === st.c2));
      box.querySelectorAll('.aw-pt').forEach(b => b.classList.toggle('on', (b.dataset.p || null) === (st.pat || null)));
      c1.value = st.c1; c2.value = st.c2; ang.value = st.ang; angV.textContent = `${st.ang}°`;
      const hasImg = !!file || (!!st.img && !dropImg);
      imgDel.classList.toggle('hidden', !hasImg);
      imgBtn.textContent = hasImg ? 'Anderes Bild' : 'Bild wählen';
    };

    box.append(C.mk('h4', null, 'Vorlagen'));
    const sws = C.mk('div', 'aw-sws');
    PRESETS.forEach(([n, a, b, g]) => {
      const s = C.mk('button', 'aw-sw'); s.type = 'button'; s.title = n; s.setAttribute('aria-label', 'Vorlage ' + n);
      s.dataset.c1 = a; s.dataset.c2 = b; s.style.backgroundImage = `linear-gradient(${g}deg, ${a}, ${b})`;
      s.onclick = () => { st.c1 = a; st.c2 = b; st.ang = g; redraw(); };
      sws.append(s);
    });
    box.append(sws);

    box.append(C.mk('h4', null, 'Eigene Farben'));
    const cols = C.mk('div', 'aw-cols');
    const colIn = (lbl, k) => {
      const l = C.mk('label', 'aw-col'); const i = C.mk('input'); i.type = 'color'; i.setAttribute('aria-label', lbl);
      i.oninput = () => { st[k] = i.value.toLowerCase(); redraw(); };
      l.append(i, C.mk('span', null, lbl)); cols.append(l); return i;
    };
    const c1 = colIn('Farbe 1', 'c1'), c2 = colIn('Farbe 2', 'c2');
    const al = C.mk('label', 'aw-ang'); const ang = C.mk('input'); ang.type = 'range'; ang.min = 0; ang.max = 345; ang.step = 15;
    ang.setAttribute('aria-label', 'Richtung'); const angV = C.mk('span', 'aw-angv');
    ang.oninput = () => { st.ang = Number(ang.value); redraw(); };
    al.append(C.mk('span', null, 'Richtung'), ang, angV); cols.append(al);
    box.append(cols);

    box.append(C.mk('h4', null, 'Muster'));
    const pts = C.mk('div', 'aw-pts');
    [null, ...PATTERNS].forEach(p => {
      const b = C.mk('button', 'aw-pt' + (p ? '' : ' none'), p || 'Keins'); b.type = 'button'; if (p) b.dataset.p = p;
      b.setAttribute('aria-label', p ? 'Muster ' + p : 'Kein Muster');
      b.onclick = () => { st.pat = p; redraw(); };
      pts.append(b);
    });
    box.append(pts);

    box.append(C.mk('h4', null, 'Eigenes Bild'));
    const ir = C.mk('div', 'aw-imgrow');
    const fi = C.mk('input'); fi.type = 'file'; fi.accept = 'image/*'; fi.className = 'hidden';
    const imgBtn = C.mk('button', 'ghost', 'Bild wählen'); imgBtn.type = 'button'; imgBtn.onclick = () => fi.click();
    const imgDel = C.mk('button', 'ghost danger', 'Bild entfernen'); imgDel.type = 'button';
    imgDel.onclick = () => { if (fileUrl) URL.revokeObjectURL(fileUrl); file = null; fileUrl = null; dropImg = true; redraw(); };
    fi.onchange = async () => {
      const f = fi.files?.[0]; fi.value = ''; if (!f) return;
      try {
        const blob = await cropBanner(f);
        if (fileUrl) URL.revokeObjectURL(fileUrl);
        file = blob; fileUrl = URL.createObjectURL(blob); dropImg = false; redraw();
      } catch { C.toast('Das Bild konnte nicht gelesen werden'); }
    };
    ir.append(fi, imgBtn, imgDel);
    box.append(ir, C.mk('p', 'aw-small', 'Das Bild wird auf 960 × 320 Pixel zugeschnitten und klein gespeichert. Alle Mitglieder sehen es. Farben und Muster liegen darunter.'));

    const btns = C.mk('div', 'aw-btns');
    const save = C.mk('button', 'gold', 'Speichern'); save.type = 'button';
    const cancel = C.mk('button', 'ghost', 'Abbrechen'); cancel.type = 'button'; cancel.onclick = done;
    btns.append(save, cancel);
    if (cur) {
      const rm = C.mk('button', 'ghost danger', 'Banner entfernen'); rm.type = 'button';
      rm.onclick = async () => {
        if (busy) return; busy = true; rm.disabled = true;
        const { data, error } = await C.sb.rpc('set_banner', { p: null });
        busy = false; rm.disabled = false;
        if (error) return C.toast(error.message || 'Entfernen fehlgeschlagen');
        if (data?.old_img) C.sb.storage.from('avatars').remove([data.old_img]).catch(() => {});
        CACHE.delete(me.id); C.toast('Banner entfernt'); done();
      };
      btns.append(rm);
    }
    box.append(btns);

    save.onclick = async () => {
      if (busy) return; busy = true; save.disabled = true; save.textContent = 'Speichere…';
      let path = dropImg ? null : (st.img || null), uploaded = null;
      try {
        if (file) {
          path = `${me.id}/banner-${Date.now()}.jpg`;
          const { error: e1 } = await C.sb.storage.from('avatars').upload(path, file, { contentType: 'image/jpeg' });
          if (e1) throw e1;
          uploaded = path;
        }
        const { data, error } = await C.sb.rpc('set_banner', { p: { c1: st.c1, c2: st.c2, ang: st.ang, pat: st.pat, img: path } });
        if (error) throw error;
        if (data?.old_img) C.sb.storage.from('avatars').remove([data.old_img]).catch(() => {});
        CACHE.delete(me.id); C.toast('Banner gespeichert'); done();
      } catch (e) {
        if (uploaded) C.sb.storage.from('avatars').remove([uploaded]).catch(() => {});
        C.toast('Speichern fehlgeschlagen: ' + (e.message || e));
      } finally { busy = false; save.disabled = false; save.textContent = 'Speichern'; }
    };
    redraw();
  });
}

// Bild auf 3:1 zuschneiden (Mitte), höchstens 960 × 320, als JPEG (meist 30-80 KB)
async function cropBanner(f) {
  const url = URL.createObjectURL(f);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const sw0 = img.naturalWidth, sh0 = img.naturalHeight;
    if (!sw0 || !sh0) throw new Error('Bild');
    let sw = sw0, sh = Math.max(1, Math.round(sw0 / 3));
    if (sh > sh0) { sh = sh0; sw = Math.min(sw0, sh0 * 3); }
    const sx = (sw0 - sw) / 2, sy = (sh0 - sh) / 2;
    const W = Math.max(3, Math.min(960, Math.round(sw))), H = Math.max(1, Math.round(W / 3));
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const g = cv.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, sx, sy, sw, sh, 0, 0, W, H);
    return await new Promise((res, rej) => cv.toBlob(b => (b ? res(b) : rej(new Error('Bild'))), 'image/jpeg', 0.8));
  } finally { URL.revokeObjectURL(url); }
}

/* ---------- „Du bist Wochensieger!“ (einmal pro Woche, app.js crownCheer) ---------- */
export async function cheer(C, ks) {
  await loadCss();
  const me = C.me();
  C.openModal(box => {
    box.classList.add('aw-box');
    const w = C.mk('div', 'aw-cheer');
    w.append(C.mk('div', 'aw-cbig', '👑'));
    w.append(C.mk('h3', null, 'Du bist Wochensieger!'));
    const list = C.mk('div', 'aw-clist');
    ks.forEach(k => list.append(C.mk('span', 'aw-chip', `${k[2] || '🏅'} ${plain(k[1])}`)));
    w.append(list);
    w.append(C.mk('p', null, 'Letzte Woche lagst du vorne. Eine Woche lang trägst du die Krone an deinem Profilbild, das Abzeichen bleibt für immer in deinem Profil. Und du kannst jetzt dein eigenes Profil-Banner gestalten.'));
    const b1 = C.mk('button', 'gold', '🎨 Banner gestalten'); b1.type = 'button';
    b1.onclick = async () => { let cur = null; try { cur = (await awardsOf(C, me.id, true))?.banner || null; } catch {} openEditor(C, cur, () => C.openProfile(me.id)); };
    const b2 = C.mk('button', 'ghost', 'Mein Profil ansehen'); b2.type = 'button'; b2.onclick = () => C.openProfile(me.id);
    w.append(b1, b2);
    box.append(w);
  });
}
