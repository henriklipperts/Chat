// Einführungs-Tour für Imposter (läuft auf der gemeinsamen Tour-Engine tour.js).
// Jede Person sieht sie einmal: erst zwei Erklär-Fenster mit kleinen Animationen, dann springt die Tour in den Spiele-Tab,
// markiert „Imposter starten“, die Gruppenwahl und die Einstellungen und zeigt zum Schluss, wie die Einladung im Chat aussieht.
// Inhalte (Texte und Bilder) stehen hier, das Spotlight und das „gesehen“ macht tour.js.

import { registerTour } from './tour.js';

export const TOUR_ID = 'imposter-1';

// kleines DOM-Hilfsmittel: h('div.klasse', 'Text' | Kinder…)
function h(tag, ...kids) {
  const [t, ...cls] = tag.split('.');
  const el = document.createElement(t || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const k of kids.flat()) if (k != null) el.append(k);
  return el;
}
const hide = el => { el.setAttribute('aria-hidden', 'true'); return el; };

/* ---------- Bilder (nur CSS-Animationen, kein Laden von Dateien) ---------- */
// 1) Vier Karten fächern auf: drei zeigen das Wort, eine nur die Kategorie mit Fragezeichen (der Imposter)
export function artCards() {
  const card = (cls, big, small) => h('div.it-card ' + cls, h('div.it-in', h('b', big), h('small', small)));
  return hide(h('div.it-art.it-cards',
    card('c1', '🍕', 'Pizza'), card('c2', '🍕', 'Pizza'), card('c3 imp', '❓', 'Essen'), card('c4', '🍕', 'Pizza'),
    h('div.it-spy', '🕵️')));
}
// 2) So läuft eine Runde: Hinweise erscheinen nacheinander, einer wackelt (der Imposter blufft), dann Stimmen
export function artRound() {
  const clue = (cls, who, txt) => h('div.it-clue ' + cls, h('i', who), h('span', txt));
  return hide(h('div.it-art.it-round',
    clue('k1', 'B', 'Hat Käse drauf'),
    clue('k2', 'C', 'Kommt aus Italien'),
    clue('k3 sus', 'D', 'Ist… lecker?'),
    h('div.it-votes', h('span.v1', '🗳️'), h('span.v2', '🗳️'), h('span.v3', '🗳️'), h('em', 'D ist der Imposter!'))));
}
// 3) Die Einladung im Chat: Mitmachen pulsiert, Leute kommen dazu, dann „Los geht's“
export function artInvite() {
  return hide(h('div.it-art.it-invite',
    h('div.it-ic', h('b', '🕵️ Imposter'), h('small', 'Essen · 2 Runden · 60 s pro Hinweis')),
    h('div.it-people', h('i.p1', 'A'), h('i.p2', 'B'), h('i.p3', 'C'), h('i.p4', 'D')),
    h('div.it-btns', h('span.it-join', 'Mitmachen'), h('span.it-go', "Los geht's (4)"))));
}

/* ---------- Texte ---------- */
export const TEXT = {
  intro: { title: 'Neu: Imposter 🕵️', text: 'Das neue Wortspiel für eure Gruppen. 3 bis 10 Leute, alles wird getippt, kein Ton nötig. Alle bekommen geheim dasselbe Wort, nur der Imposter kennt bloß die Kategorie.' },
  rules: { title: 'So geht eine Runde', text: 'Reihum tippt jede Person einen kurzen Hinweis zum Wort, ohne es zu verraten. Dann stimmt ihr ab, wer der Imposter ist. Wird er erwischt, darf er das Wort noch raten und so doch gewinnen.' },
  tab: { title: 'Hier startest du ein Spiel', text: 'Im Tab „Spiele“ gibt es jetzt den Bereich Imposter. Tippe auf „Imposter starten“.' },
  group: { title: 'Gruppe wählen', text: 'Such dir die Gruppe aus, in der ihr spielen wollt. Dort erscheint die Einladung.' },
  noGroup: { title: 'Erst eine Gruppe', text: 'Imposter spielt ihr in einer Gruppe mit mindestens 3 Leuten. Erstelle eine unter Chats → Neue Gruppe, dann kannst du hier loslegen.' },
  settings: { title: 'Einstellungen', text: 'Runden, Zeit pro Hinweis und die Kategorie (oder Zufall). Deine Wahl wird gemerkt.' },
  start: { title: 'Einladung senden', text: 'Mit „Spiel starten“ kommt eine Einladung in den Gruppenchat. Für die Tour starten wir jetzt noch nichts.' },
  invite: { title: 'Mitmachen und los', text: 'Die anderen tippen in der Karte auf „Mitmachen“. Ab 3 Leuten startest du mit „Los geht\'s“. Schneller Weg im Gruppenchat: ＋ → Spiel → Imposter. Viel Spaß!' },
};

/* ---------- Tour ---------- */

// eigenes Stylesheet einmal laden
function css() {
  if (document.querySelector('link[data-tour="imposter"]')) return;
  const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = './tour-imposter.css'; l.dataset.tour = 'imposter';
  document.head.append(l);
}
const visible = el => !!el && !!(el.offsetParent || el.getClientRects().length);
// Läuft gerade ein eigenes Spiel (Hinweis tippen, abstimmen, raten, großes Schachbrett, Spiel gegen den Computer)? Dann nicht stören.
export function playing() {
  return [...document.querySelectorAll('.im-in, .im-vote, .gm-big-st, .gm-board.live')].some(visible);
}
const modalOpen = () => !document.getElementById('modal')?.classList.contains('hidden');
const startBtn = () => document.querySelector('[data-view="games"] .im-start');
const firstGroup = () => document.querySelector('#modal .im-groups .gm-row');
let noGroups = false;   // in der Gruppenwahl stand „keine Gruppe mit mindestens 3 Leuten“
const noPick = () => noGroups || !modalOpen();   // ohne Gruppe (oder Konto gesperrt, dann geht gar kein Fenster auf) die Schritte im Fenster auslassen
// Nur Fenster schließen, die die Tour selbst geöffnet hat (Gruppenwahl, Einstellungen)
const closeOurs = ctx => { if (modalOpen() && document.querySelector('#box .im-groups, #box .im-sets, #box .im-nogroup')) ctx.closeModal(); };

export const STEPS = [
  { ...TEXT.intro, art: artCards(), next: 'Zeig’s mir' },
  { ...TEXT.rules, art: artRound() },
  { ...TEXT.tab, tab: 'games', target: startBtn, action: 'click', place: 'top',
    after: async () => { noGroups = false; await waitFor(() => modalOpen()); noGroups = modalOpen() && !firstGroup(); } },
  { ...TEXT.noGroup, skip: () => !noGroups, after: async ctx => closeOurs(ctx) },
  { ...TEXT.group, skip: noPick, target: firstGroup, action: 'click' },
  { ...TEXT.settings, skip: noPick, target: () => document.querySelector('#modal .im-sets'), place: 'top',
    before: async () => { await waitFor(() => document.querySelectorAll('#modal .im-sets .im-set').length >= 3, 3000); } },
  { ...TEXT.start, skip: noPick, target: () => [...document.querySelectorAll('#modal .gm-acts .gold')].find(b => /Spiel starten/.test(b.textContent)),
    after: async ctx => closeOurs(ctx) },
  { ...TEXT.invite, art: artInvite(), back: false, next: 'Los geht’s', before: async ctx => closeOurs(ctx) },
];
function waitFor(fn, ms = 1500) {
  return new Promise(res => {
    const t0 = Date.now();
    (function poll() { if (fn() || Date.now() - t0 > ms) return res(); setTimeout(poll, 50); })();
  });
}

css();
registerTour({
  id: TOUR_ID,
  title: 'Imposter',
  order: 20,                       // nach der Video-Tour (10)
  ready: () => !!document.getElementById('tab-games') && !playing(),
  steps: STEPS,
  end: closeOurs,
});
