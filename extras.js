// Chat-Extras: kleines Menü, Wischen zum Antworten, Weiterleiten, @-Erwähnungen.
// app.js ruft initExtras(ctx) einmal auf und hängt sich mit kleinen Haken an diese Funktionen.
let C = null;
export function initExtras(ctx) { C = ctx; }

/* ---------- Kleines Menü an einem Knopf (z. B. Anhängen: Foto oder Umfrage) ---------- */
let menuEl = null;
export function closeMenu() { menuEl?.remove(); menuEl = null; }
document.addEventListener('click', e => { if (menuEl && !e.target.closest?.('.amenu')) closeMenu(); }, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });
export function popMenu(anchor, items) {
  closeMenu();
  const m = C.mk('div', 'amenu'); m.setAttribute('role', 'menu');
  items.forEach(([icon, label, fn]) => {
    const b = C.mk('button'); b.type = 'button'; b.setAttribute('role', 'menuitem');
    b.append(C.ico(icon), C.mk('span', null, label));
    b.onclick = ev => { ev.stopPropagation(); closeMenu(); fn(); };
    m.append(b);
  });
  document.body.append(m); menuEl = m;
  const r = anchor.getBoundingClientRect(), v = window.visualViewport, vw = v?.width || innerWidth, vy = v?.offsetTop || 0;
  m.style.left = Math.max(8, Math.min(vw - m.offsetWidth - 8, r.left)) + 'px';
  m.style.top = Math.max(vy + 8, r.top - m.offsetHeight - 8) + 'px';
  m.querySelector('button')?.focus({ preventScroll: true });
}
