// Erklärvideo für den Free for All Shooter (läuft auf der gemeinsamen Tour-Engine tour.js, mit „Überspringen“).
// Jede Person sieht es einmal: kurze echte Spielszenen ohne Ton (media-ffa/*.mp4, je etwa 4 s), zum Schluss wird
// „Shooter spielen“ im Spiele-Tab markiert. Nochmal ansehen: Einstellungen → Einführungen oder im Menü des Shooters.
// Die Videos lädt erst der Schritt, der sie zeigt; bei „weniger Bewegung“ steht dort nur das Bild.

import { registerTour } from './tour.js';
import { playing } from './tour-imposter.js';

export const TOUR_ID = 'shooter-1';

const mk = (t, cls, txt) => { const e = document.createElement(t); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const calm = () => matchMedia('(prefers-reduced-motion:reduce)').matches;
// wie in ffa.js: Finger oder Maus?
const touch = () => navigator.maxTouchPoints > 0 && !matchMedia('(hover:hover) and (pointer:fine)').matches;
const open = () => !!document.querySelector('.ffa[data-mode]');   // aus dem Menü des Spiels gestartet: dort bleiben
const startBtn = () => document.querySelector('[data-view="games"] .ffa-start');

// Spielszene; labels: [[Text, Klasse]] steht über den Knöpfen im Bild
function clip(name, labels = []) {
  const a = mk('div', 'ts-art'), src = `./media-ffa/${name}`;
  a.setAttribute('aria-hidden', 'true');
  if (calm()) { const i = mk('img'); i.src = src + '.jpg'; i.alt = ''; a.append(i); }
  else {
    const v = mk('video');
    v.muted = true; v.defaultMuted = true; v.loop = true; v.autoplay = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.setAttribute('muted', '');
    v.disablePictureInPicture = true; v.poster = src + '.jpg'; v.src = src + '.mp4';
    a.append(v);
    setTimeout(() => v.play?.().catch(() => {}), 60);   // verbietet das Gerät es (Stromsparmodus), bleibt das Bild stehen
  }
  for (const [t, cls] of labels) a.append(mk('span', 'ts-lb ' + cls, t));
  return a;
}
// Tasten für die Maus-Steuerung
function keys() {
  const row = (k, t) => { const r = mk('div', 'ts-key'); const s = mk('span'); k.forEach(x => s.append(mk('kbd', null, x))); r.append(s, mk('em', null, t)); return r; };
  const a = mk('div', 'ts-keys');
  a.append(row(['W', 'A', 'S', 'D'], 'Laufen'), row(['Maus'], 'Umschauen'), row(['Linksklick'], 'Schießen'), row(['Rechtsklick'], 'Zielen'), row(['Leertaste'], 'Springen'), row(['H'], 'Heilen'));
  return a;
}

// Tippt man im letzten Schritt gleich auf „Shooter spielen“, ist die Einführung fertig
const tapped = e => { if (e.target.closest?.('.ffa-start')) document.querySelector('.tour .tour-next')?.click(); };

// Bild als Getter: jedes Mal ein frisches Video, geladen wird es erst beim Anzeigen
export const STEPS = [
  { title: 'Neu: Free for All Shooter', text: 'Jeder gegen jeden auf einer Insel aus Klötzchen. Wer nach 5 Minuten die meisten Kills hat, gewinnt.',
    get art() { return clip('kampf'); }, next: 'Zeig’s mir' },
  { title: 'Spring ab', text: 'Zuerst suchst du dir zwei Waffen und ein Heilmittel aus. Dann fliegst du mit dem Ballon über die Insel und springst ab, wo du willst.',
    get art() { return clip('absprung'); } },
  { title: 'So steuerst du',
    get text() { return touch() ? 'Links läufst du, rechts wischst du zum Umschauen. Halte den roten Knopf gedrückt, um zu schießen. Auf dem Handy am besten quer halten.' : 'Mit Maus und Tastatur. Mit Esc machst du Pause.'; },
    get art() { return touch() ? clip('kampf', [['Laufen', 'l'], ['Schießen', 'r']]) : keys(); } },
  { title: 'Kisten und Heilung', text: 'Stell dich an eine Kiste, dann geht sie auf. Darin sind Heilung, Schild oder Munition. Für jeden Kill bekommst du 50 Leben dazu.',
    get art() { return clip('kiste'); } },
  { title: 'Bleib in der Zone', text: 'Die Zone wird immer kleiner. Draußen verlierst du Leben. Wirst du erwischt, bist du nach ein paar Sekunden wieder dabei und kurz geschützt.',
    get art() { return clip('zone'); } },
  { title: 'Spielt zusammen', text: '„Mit Freunden“ schickt eine Einladung in eure Gruppe. Bis zu 8 Leute können mitspielen, und Bots füllen auf. Allein geht es mit „Gegen Computer“.',
    get tab() { return open() ? null : 'games'; }, get target() { return open() ? null : startBtn; }, get art() { return clip('kampf'); },
    next: 'Alles klar',
    before: async () => { removeEventListener('click', tapped, true); addEventListener('click', tapped, true); } },
];

if (!document.querySelector('link[data-tour="shooter"]')) {
  const l = mk('link'); l.rel = 'stylesheet'; l.href = './tour-shooter.css'; l.dataset.tour = 'shooter'; document.head.append(l);
}
registerTour({
  id: TOUR_ID,
  title: 'Free for All Shooter',
  order: 30,                       // nach Videos (10) und Imposter (20)
  ready: () => !!document.getElementById('tab-games') && !playing(),
  steps: STEPS,
  end: () => removeEventListener('click', tapped, true),
});
