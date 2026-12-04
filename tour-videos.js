// Einführung „Videos per Link“ (tour.js): Neu im Videos-Tab sind Links von TikTok, YouTube Shorts, Instagram und Vimeo,
// Folgen, die Bereiche Für dich / Folge ich / Ich, Teilen in Chats und der Lautsprecher-Knopf.
// Der Ablauf führt durch die echte App: Videos-Tab → ＋ → „Link einfügen“ → Feld → Posten → Feed.
import { registerTour } from './tour.js';

// Sichtbares Element im Feed (es gibt mehrere Videos untereinander, gemeint ist das, das gerade zu sehen ist)
function inView(sel) {
  const H = innerHeight;
  for (const el of document.querySelectorAll('[data-view="vid"] ' + sel)) {
    const b = el.getBoundingClientRect();
    if (b.width && b.height && b.top >= 0 && b.bottom <= H) return el;
  }
  return null;
}
// Fenster, die die Tour selbst geöffnet hat (Video hinzufügen, Link einfügen), wieder schließen
const ourModal = () => !!document.querySelector('#box.vl-box, #box .vu-pick');
const closeOurs = ctx => { if (ourModal()) ctx.closeModal(); };

const INTRO_ART = `
<div class="tv-art" aria-hidden="true">
  <div class="tv-phone"><div class="tv-scr"><i class="tv-bar"></i><b class="tv-play">▶</b><i class="tv-line"></i><i class="tv-line s"></i></div></div>
  <span class="tv-chip tv-tt">TikTok</span>
  <span class="tv-chip tv-yt">YouTube Shorts</span>
  <span class="tv-chip tv-ig">Instagram</span>
  <span class="tv-link">🔗 Link einfügen</span>
</div>`;
const END_ART = `<div class="tv-end" aria-hidden="true"><span class="tour-emoji">🎉</span><i></i><i></i><i></i><i></i><i></i><i></i></div>`;

registerTour({
  id: 'videos-links-1',
  title: 'Videos per Link',
  order: 10,
  ready: () => !!document.getElementById('tab-vid'),
  end: closeOurs,
  steps: [
    {
      title: 'Neu: TikToks und Shorts teilen',
      text: 'Du kannst jetzt Videos von TikTok, YouTube Shorts, Instagram und Vimeo per Link in den Videos-Feed stellen. Sie laufen direkt hier in der App.\nWir zeigen dir kurz, wie das geht.',
      art: INTRO_ART,
      next: 'Zeig’s mir',
    },
    {
      tab: 'vid', before: closeOurs,
      target: '[data-view="vid"] .vf-up', action: 'click',
      title: 'Tippe auf das Plus',
      text: 'Oben rechts im Videos-Tab fügst du ein neues Video hinzu.',
    },
    {
      target: '#box .vu-pick button', action: 'click',
      title: '„Link einfügen“ wählen',
      text: 'Für TikTok, YouTube, Instagram und Vimeo. Eigene Videos hochladen geht wie bisher daneben.',
    },
    {
      before: async () => { await new Promise(r => setTimeout(r, 150)); document.activeElement?.blur?.(); },   // keine Tastatur über der Karte
      target: '#box.vl-box .vl-row',
      title: 'Link reinkopieren',
      text: 'In TikTok, YouTube oder Instagram beim Video auf Teilen → Link kopieren. Dann hier ins Feld einfügen oder auf „Einfügen“ tippen. Du siehst sofort eine Vorschau.',
    },
    {
      target: '#box.vl-box > button.gold',
      title: 'Posten',
      text: 'Wenn du magst, schreib noch eine Beschreibung dazu und tippe auf „Posten“. Schon ist das Video für alle im Feed.',
      after: closeOurs,
    },
    {
      tab: 'vid', before: closeOurs, back: false,
      target: '[data-view="vid"] .vf-seg',
      title: 'Für dich, Folge ich, Ich',
      text: '„Für dich“ zeigt alle Videos, „Folge ich“ nur die von Leuten, denen du folgst. Unter „Ich“ findest du deine Videos und alles, was du gespeichert hast.',
    },
    {
      target: () => inView('.vf-rail'), wait: 3000,
      title: 'Folgen, liken, teilen',
      text: 'Tippe auf das ＋ am Profilbild, um jemandem zu folgen. Mit „Teilen“ schickst du ein Video direkt in einen Chat.',
    },
    {
      target: () => inView('.vf-snd'), wait: 2000,
      title: 'Ton an',
      text: 'Videos starten leise. Tippe auf den Lautsprecher oder kurz aufs Video, dann läuft der Ton. Die App merkt sich das.',
    },
    {
      target: '[data-view="vid"] .vf-bell',
      title: 'Mitteilungen',
      text: 'Hier siehst du neue Likes, Kommentare und Follower. Was davon aufs Handy kommt, stellst du unter Einstellungen → Mitteilungen → Videos ein.',
    },
    {
      title: 'Fertig!',
      text: 'Viel Spaß beim Teilen. Diese Einführung findest du jederzeit wieder unter Einstellungen → Einführungen.',
      art: END_ART,
      next: 'Los geht’s',
    },
  ],
});
