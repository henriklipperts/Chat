// Rechtliches: Nutzungsbedingungen, Datenschutz, Impressum, Jugendschutz; Zustimmung bei Registrierung und nach
// neuen Versionen; Melden; eigene Daten herunterladen und Konto löschen.
// Die Texte sind eine sorgfältige Vorlage, aber keine Rechtsberatung: vor dem Livebetrieb prüfen lassen (README).
// Betreiberdaten kommen aus config.js (BETREIBER). Alles wird mit DOM-Methoden gebaut (kein HTML aus Strings).
import { BETREIBER as B } from './config.js';

// Neue Version = alle sehen beim nächsten Start den Zustimmungs-Dialog. Bei inhaltlichen Änderungen hochsetzen.
export const LEGAL_VERSION = '2026-12-04b';
const STAND = '4. Dezember 2026';

let C = null;   // Hilfen aus app.js: sb, mk, ico, toast, openModal, closeModal, me, profile
export function initLegal(ctx) { C = ctx; }
const mk = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };

/* ---------- Texte ---------- */
// Bausteine: ['h', Überschrift], ['p', Absatz], ['ul', [Punkte]], ['addr'] (Anschrift). In Texten wird {feld} durch
// BETREIBER.feld ersetzt; nicht ausgefüllte Platzhalter ([…]) erscheinen rot markiert.
const PAGES = {
  agb: { title: 'Nutzungsbedingungen', body: [
    ['p', `Stand: ${STAND} · Version ${LEGAL_VERSION}`],
    ['h', '1. Worum es geht'],
    ['p', 'Diese App (Chat mit Gruppen, Privatchats, Fotos, Sprachnachrichten, Soundboard, Videos, Spielen und Videoanrufen) wird privat, kostenlos und ohne Gewinnabsicht betrieben von {name} („Betreiber“). Mit der Registrierung erkennst du diese Bedingungen an.'],
    ['h', '2. Mindestalter und Konto'],
    ['ul', [
      'Du musst mindestens 13 Jahre alt sein.',
      'Bist du 13, 14 oder 15 Jahre alt, brauchst du die Zustimmung deiner Eltern (oder anderer Sorgeberechtigter). Mit deiner Bestätigung bei der Registrierung versicherst du, dass sie einverstanden sind.',
      'Gib dein Alter wahrheitsgemäß an. Pro Person ein Konto. Halte dein Passwort geheim; für alles, was über dein Konto passiert, bist zunächst du verantwortlich.',
      'Es gibt keinen Anspruch auf ein Konto.',
    ]],
    ['h', '3. Kostenlos, ohne Garantie'],
    ['ul', [
      'Die App wird so angeboten, wie sie ist. Es gibt keinen Anspruch darauf, dass sie jederzeit erreichbar ist, fehlerfrei läuft oder bestimmte Funktionen behält.',
      'Der Betreiber darf Funktionen ändern, einschränken oder die App ganz einstellen. Wenn möglich, kündigt er das vorher an.',
      'Es gibt keine Garantie, dass Nachrichten, Fotos, Videos oder andere Inhalte erhalten bleiben. Der Speicher ist begrenzt. Sichere Wichtiges selbst (z. B. mit „Meine Daten herunterladen“).',
      'Die Nutzung erfolgt auf eigene Verantwortung.',
    ]],
    ['h', '4. Deine Inhalte'],
    ['ul', [
      'Für alles, was du schreibst, hochlädst oder sendest, bist du selbst verantwortlich. Der Betreiber macht sich Inhalte der Nutzer nicht zu eigen.',
      'Du erlaubst dem Betreiber, deine Inhalte zu speichern, zu übertragen und den Personen anzuzeigen, für die sie bestimmt sind (z. B. den Mitgliedern eines Chats oder allen Nutzern bei Sounds und Videos). Weitere Rechte bekommt der Betreiber nicht.',
      'Lade nur Inhalte hoch, an denen du die nötigen Rechte hast. Fotos, Videos oder Aufnahmen anderer Personen nur mit deren Einverständnis.',
    ]],
    ['h', '5. Was nicht erlaubt ist'],
    ['ul', [
      'Inhalte oder Handlungen, die gegen Gesetze verstoßen, insbesondere Beleidigung, Bedrohung, Erpressung, Mobbing, Hass und Hetze, Volksverhetzung und verbotene Kennzeichen.',
      'Gewaltdarstellungen, Pornografie und alles, was für Kinder und Jugendliche gefährdend ist. Sexualisierte Darstellungen von Minderjährigen werden sofort gelöscht und angezeigt.',
      'Private Daten anderer veröffentlichen (Adressen, Telefonnummern, Fotos) und heimliche Aufnahmen, auch von Videoanrufen.',
      'Verletzung von Urheber- und Persönlichkeitsrechten.',
      'Spam, Werbung, Kettenbriefe, Schadsoftware, Phishing-Links.',
      'Fremde Konten benutzen, sich als jemand anderes ausgeben, Sicherheitsfunktionen umgehen oder die App absichtlich überlasten.',
    ]],
    ['h', '6. Melden und Moderation'],
    ['ul', [
      'Über „Melden“ (bei Nachrichten, Sounds, Videos, Kommentaren und im Profil) kannst du Verstöße melden. Die gemeldete Person erfährt nicht, wer gemeldet hat.',
      'Der Betreiber darf Inhalte löschen sowie Konten vorübergehend oder dauerhaft sperren oder löschen, wenn gegen diese Bedingungen oder Gesetze verstoßen wird. Er entscheidet nach sachlicher Abwägung im Einzelfall und berücksichtigt dabei auch die Interessen der betroffenen Person.',
      'Bei Straftaten kann der Betreiber Behörden informieren, soweit das gesetzlich erlaubt oder vorgeschrieben ist.',
    ]],
    ['h', '7. Haftung'],
    ['ul', [
      'Der Betreiber haftet unbeschränkt bei Vorsatz und grober Fahrlässigkeit, bei Verletzung von Leben, Körper oder Gesundheit und nach dem Produkthaftungsgesetz.',
      'Im Übrigen ist die Haftung ausgeschlossen, soweit das gesetzlich zulässig ist. Das gilt insbesondere für den Verlust von Daten, für die ständige Erreichbarkeit der App und für Schäden durch Inhalte anderer Nutzer.',
      'Für Inhalte anderer Nutzer und für verlinkte fremde Webseiten ist der Betreiber nicht verantwortlich. Rechtswidrige Inhalte entfernt er, sobald er davon erfährt.',
    ]],
    ['h', '8. Konto beenden'],
    ['p', 'Du kannst dein Konto jederzeit unter Einstellungen → Rechtliches und Daten → Konto löschen selbst löschen. Dabei werden deine Daten gelöscht (Details in der Datenschutzerklärung).'],
    ['h', '9. Änderungen'],
    ['p', 'Ändern sich diese Bedingungen oder die Datenschutzerklärung, zeigt die App beim nächsten Start die neue Version. Du kannst zustimmen oder dein Konto löschen.'],
    ['h', '10. Recht'],
    ['p', 'Es gilt deutsches Recht. Zwingende Verbraucherschutzvorschriften deines Wohnsitzlandes bleiben unberührt.'],
  ] },

  datenschutz: { title: 'Datenschutzerklärung', body: [
    ['p', `Stand: ${STAND} · Version ${LEGAL_VERSION}`],
    ['h', '1. Verantwortlicher'],
    ['addr'],
    ['p', 'Die App wird privat und ohne Gewinnabsicht betrieben. Es gibt keine Werbung, kein Tracking, keine Analyse-Werkzeuge und keine Weitergabe von Daten zu Werbezwecken.'],
    ['h', '2. Welche Daten verarbeitet werden'],
    ['ul', [
      'Konto: Benutzername, Passwort (nur verschlüsselt als Hash gespeichert), Zeitpunkt der Registrierung, freiwillig Profilbild, Status und Avatar-Farbe. Eine E-Mail-Adresse wird nicht abgefragt: Für die Anmeldung legt die App intern eine zufällige Kennung an, an die nie eine Mail geht. Ältere Konten, die noch mit E-Mail-Adresse erstellt wurden, werden bei der nächsten Anmeldung umgestellt; die E-Mail-Adresse wird dabei gelöscht.',
      'Wiederherstellungscode: freiwillig, nur verschlüsselt als Hash gespeichert, dazu die Zahl falscher Eingaben (gegen Ausprobieren). Setzt der Betreiber dein Passwort zurück, wird das im Moderationsprotokoll vermerkt, das Passwort selbst nicht.',
      'Zustimmung: Version der Texte, Zeitpunkt, Altersgruppe (16+ oder 13–15) und ob die Eltern zugestimmt haben.',
      'Inhalte: Nachrichten, Fotos, Videos, Dateien (mit Dateiname, Größe und Typ), Sprachnachrichten, Reaktionen, Antworten, angepinnte Nachrichten, Umfragen und Stimmen, Spiele (auch getippte Imposter-Hinweise) und Schach-Wertung, Sounds und Favoriten, Videos und Video-Links, Kommentare, Likes, gespeicherte Videos, wem du folgst und Mitteilungen zu Videos (werden nach 60 Tagen gelöscht).',
      'Nutzungsdaten: in welchen Chats du bist, Zeitpunkte von Nachrichten, bis wohin du gelesen hast (sehen die anderen im Chat als Lesebestätigung), Einladungslinks.',
      'Online-Status: Ob du die App gerade offen hast, wird nur live an andere übertragen. Gespeichert wird ein einziger Zeitpunkt, wann du zuletzt online warst (er wird jeweils überschrieben). In den Einstellungen unter „Online-Status zeigen“ kannst du das ausschalten: Dann sehen andere weder, ob du online bist, noch wann zuletzt, und der Zeitpunkt wird gelöscht und nicht mehr gespeichert. „Schreibt gerade“ wird nur live übertragen, nicht gespeichert.',
      'Chat-Anfragen, Blockieren, Stummschalten: Gespeichert werden offene und abgelehnte Chat-Anfragen (wer, an wen, wann; abgelehnte höchstens zur Sperre neuer Anfragen für 30 Tage), wen du blockiert hast, welche Chats du stumm geschaltet hast und deine Einstellung „Wer darf mich anschreiben?“. Wen du blockierst, sieht das nicht als Liste; die App zeigt der Person nur keinen Online-Status mehr von dir und lässt sie dir nicht mehr schreiben. Alles ist im Datenexport enthalten und wird mit dem Konto gelöscht.',
      'Status: Die frühere Status-Funktion (Text oder Foto für 24 Stunden) gibt es nicht mehr. Noch gespeicherte Status, Aufrufe und Status-Fotos werden gelöscht. Antworten auf einen Status, die als Nachricht verschickt wurden, bleiben wie andere Nachrichten im Chat.',
      'Videoanrufe: wer wann einen Anruf gestartet hat, beigetreten ist oder abgelehnt hat und wie lange er dauerte. Für den Verbindungsaufbau werden kurzzeitig technische Verbindungsdaten (inkl. IP-Adressen) über die Datenbank ausgetauscht. Bild und Ton gehen verschlüsselt direkt zwischen den Geräten und werden nicht aufgezeichnet oder gespeichert.',
      'Shooter mit Freunden: wer eine Runde eröffnet hat und mitspielt sowie die Ergebnisse (Kills und Tode). Während der Runde sind die Geräte der Mitspieler direkt verschlüsselt verbunden. Dafür werden wie bei Videoanrufen kurzzeitig technische Verbindungsdaten (inkl. IP-Adressen) über die Datenbank ausgetauscht; klappt keine direkte Verbindung, leitet Cloudflare die verschlüsselten Spieldaten weiter.',
      'Push-Nachrichten (nur wenn du sie einschaltest): eine Adresse beim Push-Dienst deines Geräts (Apple, Google oder Mozilla) und zugehörige Schlüssel.',
      'Link-Vorschau: Enthält eine Nachricht einen Link, ruft unser Server die Seite ab und speichert Titel, Beschreibung und Bildadresse bis zu 7 Tage. Das Vorschaubild lädt dein Gerät direkt von der fremden Seite, die dabei deine IP-Adresse erfährt.',
      'Meldungen: wer was wann gemeldet hat und warum. Meldest du eine Nachricht, wird ihr Text an den Betreiber übermittelt, auch aus einem Privatchat.',
      'Fragen vom Betreiber: Stellt der Betreiber eine Frage an alle (z. B. Umfrage, Ja/Nein, Bewertung, Freitext oder Ankündigung), erscheint sie als Vollbild und muss einmal beantwortet oder bestätigt werden. Gespeichert werden deine Antwort und der Zeitpunkt, zusammen mit deinem Konto. Deine Antwort und die Ergebnisse sieht nur der Betreiber, keine anderen Nutzer. Damit der Betreiber sieht, wie viele die Frage schon gesehen haben, wird auch gespeichert, wann sie dir angezeigt wurde. Hast du Push eingeschaltet, kommt eine neue Frage als Push-Mitteilung.',
      'Moderation: Sperren (mit Grund) und ein Protokoll der Admin-Aktionen.',
      'Technische Daten: Beim Aufruf speichern die Server-Anbieter (siehe Punkt 4) kurzzeitig IP-Adresse, Zeitpunkt und Browser-Angaben in Protokollen. Auf deinem Gerät speichert die App die Anmeldung, Einstellungen (Design, Ton) und einen Zwischenspeicher für schnelleres Laden. Cookies für Werbung oder Statistik gibt es nicht.',
    ]],
    ['h', '3. Zwecke und Rechtsgrundlagen'],
    ['ul', [
      'Bereitstellung der App mit allen Funktionen nach den Nutzungsbedingungen: Art. 6 Abs. 1 lit. b DSGVO.',
      'Sicherheit, Schutz vor Missbrauch, Moderation, Bearbeitung von Meldungen und Server-Protokolle: berechtigtes Interesse an einem sicheren Betrieb, Art. 6 Abs. 1 lit. f DSGVO.',
      'Push-Nachrichten, Kamera und Mikrofon: deine Einwilligung (Art. 6 Abs. 1 lit. a DSGVO), die du in den Geräte- oder App-Einstellungen jederzeit widerrufen kannst.',
      'Nachweis der Zustimmung und rechtliche Pflichten: Art. 6 Abs. 1 lit. c und f DSGVO.',
    ]],
    ['h', '4. Wer die Daten bekommt'],
    ['ul', [
      'Andere Nutzer: Mitglieder eines Chats sehen dessen Inhalte. Profil (Name, Bild, Status, Online-Status und „zuletzt online“, sofern du sie nicht verbirgst), Sounds und Videos samt Kommentaren sowie wer wem folgt sehen alle angemeldeten Nutzer.',
      'Rangliste: Aus bereits gespeicherten Daten werden Zahlen pro Person berechnet und allen angemeldeten Nutzern gezeigt (heute, diese Woche, gesamt): Anzahl gesendeter Nachrichten, Minuten in Videoanrufen, erhaltene Likes, neue Follower, Spielergebnisse und Schach-Elo sowie die meistgelikten Videos. Inhalte von Nachrichten werden dafür nicht gelesen; gespeichert wird nur das fertige Ergebnis für jeweils eine Minute.',
      'Betreiber (Site-Admin): sieht zur Moderation Kennzahlen, Nutzerlisten (ohne Anmeldekennung oder E-Mail-Adressen) und Inhalte von Gruppen. Privatchats kann er nicht lesen, das verhindert die Datenbank. Ausnahme: Nachrichten, die jemand meldet. Antworten auf seine Fragen sieht er mit Namen.',
      'Supabase Inc. (USA) betreibt als Auftragsverarbeiter Datenbank, Dateispeicher, Anmeldung und Server-Funktionen. Speicherort der Daten: {supabaseRegion}. Für mögliche Zugriffe aus den USA gelten die EU-Standardvertragsklauseln des Auftragsverarbeitungsvertrags von Supabase.',
      'GitHub Inc. (USA, GitHub Pages) liefert die Dateien der App aus und erhält dabei technische Daten wie die IP-Adresse.',
      'Video-Links im Videos-Tab (YouTube, TikTok, Instagram, Vimeo): Gespeichert werden nur Link, Titel und die Adresse des Vorschaubilds, nicht das Video. Beim Ansehen lädt die App den offiziellen Player und das Vorschaubild direkt vom jeweiligen Anbieter (Google/YouTube im erweiterten Datenschutzmodus über youtube-nocookie.com, TikTok, Meta/Instagram, Vimeo, teils mit Sitz in den USA oder China). Diese Anbieter erhalten dabei deine IP-Adresse und Gerätedaten und können eigene Cookies oder ähnliche Techniken nutzen; es gelten ihre Datenschutzerklärungen. Ein Player wird erst geladen, wenn das Video im Feed auf dem Bildschirm ist (Instagram erst nach Tippen auf „Hier abspielen“). Für Titel und Vorschaubild ruft der Server (Supabase) die Seite des Links einmal auf.',
      'Videoanrufe: Cloudflare und Google stellen Server bereit, über die Geräte ihre öffentliche Adresse ermitteln (STUN). Klappt keine direkte Verbindung, leitet Cloudflare das verschlüsselte Bild und den Ton weiter (TURN), ohne es lesen zu können.',
      'KI-Hilfe im Tab „Schrift“ (nur wenn du sie benutzt): Deine Aufgabe, ein Foto davon und die gewählten Einstellungen schickt der Server (Supabase) ohne deinen Namen an Google (Gemini API, Google LLC/Google Ireland). Im kostenlosen Tarif kann Google diese Inhalte zur Verbesserung seiner Dienste auswerten, auch durch Menschen. Gib dort deshalb keine Namen oder anderen persönlichen Daten ein. Gespeichert wird bei uns nur, wie viele Anfragen du an einem Tag gestellt hast (30 Tage lang).',
      'Push-Nachrichten laufen über den Push-Dienst deines Geräteherstellers (Apple, Google oder Mozilla). Er sieht dabei Absender-Name und Vorschau der Nachricht.',
      'Behörden nur, wenn eine gesetzliche Pflicht besteht.',
    ]],
    ['h', '5. Wie lange gespeichert wird'],
    ['ul', [
      'Inhalte bleiben gespeichert, bis du sie löschst, der Betreiber sie bei Verstößen entfernt oder dein Konto gelöscht wird. Antworten auf Fragen des Betreibers: bis er die Frage löscht oder dein Konto gelöscht wird.',
      'Kontolöschung: Anmeldung, Wiederherstellungscode, Profil, deine Nachrichten, Fotos, Sprachnachrichten, Reaktionen, Stimmen, Antworten auf Fragen des Betreibers, Sounds, Videos, Kommentare, Push-Geräte und Zustimmungen werden sofort gelöscht. Meldungen, die du abgegeben hast, bleiben ohne deinen Namen erhalten.',
      'Link-Vorschauen: 7 Tage. Signale für den Anrufaufbau: wenige Minuten bis Stunden.',
      'Meldungen und Admin-Protokoll: solange sie zur Bearbeitung und zum Nachweis nötig sind, höchstens 12 Monate nach Erledigung.',
      'Server-Protokolle der Anbieter: nach deren Vorgaben, in der Regel wenige Tage bis Wochen.',
    ]],
    ['h', '6. Deine Rechte'],
    ['ul', [
      'Auskunft (Art. 15) und Datenübertragbarkeit (Art. 20): Einstellungen → Rechtliches und Daten → „Meine Daten herunterladen“ (JSON-Datei).',
      'Berichtigung (Art. 16): Name, Bild und Status änderst du selbst in den Einstellungen.',
      'Löschung (Art. 17): einzelne Inhalte selbst löschen oder das ganze Konto unter „Konto löschen“.',
      'Einschränkung (Art. 18) und Widerspruch gegen Verarbeitung aus berechtigtem Interesse (Art. 21): per E-Mail an {email}.',
      'Widerruf einer Einwilligung (Art. 7 Abs. 3), z. B. Push in den Einstellungen ausschalten. Der Widerruf gilt für die Zukunft.',
      'Beschwerde bei einer Datenschutz-Aufsichtsbehörde (Art. 77), z. B. bei der oder dem Landesbeauftragten für Datenschutz in {bundesland}.',
    ]],
    ['h', '7. Kinder und Jugendliche'],
    ['p', 'Die App ist ab 13 Jahren. Wer 13 bis 15 Jahre alt ist, darf sie nur mit Zustimmung der Eltern nutzen. Eltern können sich jederzeit an {email} wenden, z. B. um das Konto ihres Kindes löschen zu lassen.'],
    ['h', '8. Sicherheit'],
    ['p', 'Alle Verbindungen sind verschlüsselt (HTTPS). Zugriffsregeln in der Datenbank sorgen dafür, dass nur Berechtigte Inhalte sehen. Nachrichten sind nicht Ende-zu-Ende-verschlüsselt: Sie liegen verschlüsselt beim Anbieter, technisch könnten Betreiber und Anbieter darauf zugreifen. Teile deshalb keine besonders sensiblen Daten (Passwörter, Gesundheitsdaten, Ausweise).'],
    ['h', '9. Keine automatisierten Entscheidungen'],
    ['p', 'Es gibt keine automatisierte Entscheidungsfindung und kein Profiling im Sinne von Art. 22 DSGVO.'],
  ] },

  impressum: { title: 'Impressum', body: [
    ['h', 'Angaben gemäß § 5 Digitale-Dienste-Gesetz (DDG)'],
    ['addr'],
    ['p', 'Privates, nicht-kommerzielles Angebot.'],
    ['h', 'Verantwortlich für den Inhalt'],
    ['p', '{name}, Anschrift wie oben. Für Inhalte der Nutzer sind die jeweiligen Nutzer verantwortlich.'],
    ['h', 'Hinweise auf rechtswidrige Inhalte'],
    ['p', 'Bitte über „Melden“ in der App oder per E-Mail an {email}.'],
  ] },

  jugendschutz: { title: 'Jugendschutz und Hilfe', body: [
    ['p', 'Hier sind auch Kinder und Jugendliche ab 13 Jahren unterwegs. Deshalb gilt:'],
    ['ul', [
      'Keine Gewalt, keine Pornografie, kein Mobbing, keine Inhalte, die Jüngeren schaden können.',
      'Triff dich nicht allein mit Personen, die du nur aus dem Chat kennst, und schicke niemandem Nacktbilder oder private Daten.',
      'Fühlst du dich bedrängt, beleidigt oder unwohl: Nachricht oder Person melden (Nachricht antippen → Melden, oder im Profil). Rede mit deinen Eltern oder einer Vertrauensperson.',
      'Eltern: Unter 16 nur mit eurer Zustimmung. Fragen oder Löschwünsche an {email}.',
    ]],
    ['h', 'Hilfe, kostenlos und anonym'],
    ['ul', [
      'Nummer gegen Kummer, Kinder- und Jugendtelefon: 116 111',
      'Nummer gegen Kummer, Elterntelefon: 0800 111 0 550',
      'Rechtswidrige Inhalte im Netz melden: jugendschutz.net und internet-beschwerdestelle.de',
      'In akuter Gefahr: Polizei 110',
    ]],
  ] },
};
const ORDER = [['agb', 'Bedingungen'], ['datenschutz', 'Datenschutz'], ['impressum', 'Impressum'], ['jugendschutz', 'Jugendschutz']];
export const LEGAL_PAGES = Object.keys(PAGES);

// Text mit {feld}-Platzhaltern als Knoten; offene Platzhalter ([…]) markiert
function fill(parent, text) {
  text.split(/(\{[a-zA-Z]+\})/).forEach(part => {
    const m = /^\{([a-zA-Z]+)\}$/.exec(part);
    if (!m) { if (part) parent.append(document.createTextNode(part)); return; }
    const v = String(B?.[m[1]] ?? `[${m[1]}]`);
    if (/^\[.*\]$/.test(v.trim()) || !v.trim()) parent.append(mk('mark', 'lg-ph', v.trim() || `[${m[1]}]`));
    else parent.append(document.createTextNode(v));
  });
  return parent;
}
export function placeholdersOpen() {
  return ['name', 'strasse', 'ort', 'email'].some(k => !B?.[k] || /^\[.*\]$/.test(String(B[k]).trim()));
}
function renderPage(key, into) {
  const P = PAGES[key]; into.replaceChildren();
  into.append(mk('h2', null, P.title));
  P.body.forEach(([t, v]) => {
    if (t === 'h') into.append(mk('h3', null, v));
    else if (t === 'p') into.append(fill(mk('p'), v));
    else if (t === 'ul') { const ul = mk('ul'); v.forEach(x => ul.append(fill(mk('li'), x))); into.append(ul); }
    else if (t === 'addr') {
      const a = mk('address');
      ['{name}', '{strasse}', '{ort}'].forEach(x => { a.append(fill(mk('span'), x), mk('br')); });
      a.append(fill(mk('span'), 'E-Mail: {email}'));
      if (B?.telefon) { a.append(mk('br')); a.append(fill(mk('span'), 'Telefon: {telefon}')); }
      into.append(a);
    }
  });
}

/* ---------- Vollbild-Ansicht der Texte (auch ohne Anmeldung, per #impressum usw.) ---------- */
let view = null;
export function openLegal(key = 'agb') {
  if (!PAGES[key]) key = 'agb';
  if (!view) {
    const root = mk('div', 'lg-view'); root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Rechtliches');
    const head = mk('header', 'lg-head');
    const x = mk('button', 'icon lg-x'); x.type = 'button'; x.title = 'Schließen'; x.setAttribute('aria-label', 'Schließen');
    x.append(C?.ico ? C.ico('close') : '×'); x.onclick = closeLegal;
    const tabs = mk('nav', 'tabs lg-tabs'); tabs.setAttribute('role', 'tablist'); tabs.style.gridTemplateColumns = `repeat(${ORDER.length},1fr)`;
    const art = mk('article', 'lg-text'); art.tabIndex = -1;
    const btns = ORDER.map(([k, t]) => { const b = mk('button', null, t); b.type = 'button'; b.setAttribute('role', 'tab'); b.dataset.k = k; b.onclick = () => show(k); tabs.append(b); return b; });
    head.append(tabs, x);
    root.append(head, art);
    document.body.append(root);
    const show = k => { btns.forEach(b => { const on = b.dataset.k === k; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); }); renderPage(k, art); art.scrollTop = 0; };
    view = { root, show };
    document.addEventListener('keydown', onKey, true);
  }
  view.show(key);
  view.root.classList.remove('hidden');
}
function onKey(e) { if (e.key === 'Escape' && view && !view.root.classList.contains('hidden')) { e.stopPropagation(); closeLegal(); } }
export function closeLegal() {
  if (!view) return;
  view.root.classList.add('hidden');
  if (/^#(impressum|datenschutz|agb|jugendschutz)$/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search);
}
export function legalFromHash() { const m = /^#(impressum|datenschutz|agb|jugendschutz)$/.exec(location.hash); if (m) openLegal(m[1]); return !!m; }

// Kleine Linkzeile (Login-Seite, Zustimmungs-Dialog)
export function legalLinks() {
  const n = mk('nav', 'lg-links'); n.setAttribute('aria-label', 'Rechtliches');
  [['impressum', 'Impressum'], ['datenschutz', 'Datenschutz'], ['agb', 'Nutzungsbedingungen'], ['jugendschutz', 'Jugendschutz']].forEach(([k, t]) => {
    const a = mk('a', null, t); a.href = '#' + k; a.onclick = e => { e.preventDefault(); openLegal(k); }; n.append(a);
  });
  return n;
}

/* ---------- Zustimmung: Felder (Registrierung und Dialog) ---------- */
// Liefert { el, read() } – read() gibt { age, parent } zurück oder wirft einen Fehler mit verständlichem Text
export function consentFields() {
  const el = mk('div', 'lg-consent');
  const link = (k, t) => { const a = mk('a', null, t); a.href = '#' + k; a.onclick = e => { e.preventDefault(); openLegal(k); }; return a; };
  el.append(mk('div', 'lg-q', 'Wie alt bist du?'));
  const ages = mk('div', 'tabs lg-age'); ages.setAttribute('role', 'radiogroup'); ages.setAttribute('aria-label', 'Alter'); ages.style.gridTemplateColumns = 'repeat(3,1fr)';
  let age = null;
  const parent = mk('label', 'lg-check hidden'); const pc = mk('input'); pc.type = 'checkbox'; pc.id = 'lg-parent';
  parent.append(pc, mk('span', null, 'Meine Eltern sind einverstanden, dass ich die App nutze.'));
  const under = mk('p', 'lg-under hidden', 'Die App ist erst ab 13 Jahren. Frag gern noch einmal, wenn du alt genug bist.');
  const opts = [['13-', 'unter 13'], ['13-15', '13 bis 15'], ['16+', '16 oder älter']];
  const bs = opts.map(([k, t]) => {
    const b = mk('button', null, t); b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', 'false'); b.dataset.age = k;
    b.onclick = () => {
      age = k; bs.forEach(x => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-checked', String(on)); });
      parent.classList.toggle('hidden', k !== '13-15'); under.classList.toggle('hidden', k !== '13-');
    };
    ages.append(b); return b;
  });
  const terms = mk('label', 'lg-check'); const tc = mk('input'); tc.type = 'checkbox'; tc.id = 'lg-terms';
  const ts = mk('span'); ts.append('Ich akzeptiere die ', link('agb', 'Nutzungsbedingungen'), ' und habe die ', link('datenschutz', 'Datenschutzerklärung'), ' gelesen.');
  terms.append(tc, ts);
  el.append(ages, under, parent, terms);
  return {
    el,
    read() {
      if (!age) throw new Error('Bitte gib an, wie alt du bist.');
      if (age === '13-') throw new Error('Die App ist erst ab 13 Jahren.');
      if (age === '13-15' && !pc.checked) throw new Error('Unter 16 brauchst du die Zustimmung deiner Eltern.');
      if (!tc.checked) throw new Error('Bitte akzeptiere die Nutzungsbedingungen und die Datenschutzerklärung.');
      return { age, parent: age === '13-15' };
    },
  };
}

// Für die Registrierung: Daten, die mit signUp in die Nutzer-Metadaten gehen (handle_new_user speichert sie)
export function signupMeta(c) { return { legal_version: LEGAL_VERSION, age_group: c.age, parent_consent: c.parent }; }

/* ---------- Zustimmung prüfen (beim Start) ---------- */
// Zeigt den Dialog, wenn es noch keine oder eine ältere Zustimmung gibt. Fehlt migration-18.sql, passiert nichts.
// pending: Angaben aus der gerade abgeschickten Registrierung (falls der Server sie nicht schon gespeichert hat)
export async function checkConsent(pending) {
  const { data, error } = await C.sb.rpc('legal_status');
  if (error) return true;   // Funktion fehlt (Migration noch nicht ausgeführt) oder Netzfehler: nicht blockieren
  if (data?.version === LEGAL_VERSION) return true;
  if (pending) {
    const { error: e2 } = await C.sb.rpc('accept_terms', { p_version: LEGAL_VERSION, p_age: pending.age, p_parent: pending.parent });
    if (!e2) return true;
  }
  return gate(!!data);
}
function gate(update) {
  return new Promise(resolve => {
    const root = mk('div', 'screen lg-gate'); root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-labelledby', 'lg-gate-t');
    const p = mk('div', 'panel');
    const h = mk('h2', null, update ? 'Neue Nutzungsbedingungen' : 'Kurz zustimmen, dann geht es weiter'); h.id = 'lg-gate-t';
    p.append(mk('div', 'logo', 'Chat'), h,
      mk('p', 'lg-lead', update
        ? 'Wir haben die Nutzungsbedingungen oder die Datenschutzerklärung aktualisiert. Bitte lies sie und stimme zu, um den Chat weiter zu nutzen.'
        : 'Damit alle sicher chatten können, gibt es jetzt Nutzungsbedingungen und eine Datenschutzerklärung. Bitte lies sie und stimme zu.'));
    const f = consentFields(); p.append(f.el);
    const msg = mk('p', 'msg-line');
    const go = mk('button', 'gold', 'Zustimmen und weiter'); go.type = 'button';
    go.onclick = async () => {
      msg.textContent = '';
      let c; try { c = f.read(); } catch (e) { msg.textContent = e.message; return; }
      go.disabled = true;
      const { error } = await C.sb.rpc('accept_terms', { p_version: LEGAL_VERSION, p_age: c.age, p_parent: c.parent });
      go.disabled = false;
      if (error) { msg.textContent = 'Speichern fehlgeschlagen: ' + error.message; return; }
      root.remove(); resolve(true);
    };
    const alt = mk('div', 'lg-alt');
    const out = mk('button', 'ghost', 'Abmelden'); out.type = 'button'; out.onclick = () => C.signOut();
    const del = mk('button', 'ghost danger', 'Konto löschen'); del.type = 'button'; del.onclick = () => openDelete();
    alt.append(out, del);
    p.append(go, msg, alt, legalLinks());
    root.append(p); document.body.append(root);
  });
}

/* ---------- Melden ---------- */
const REASONS = ['Beleidigung oder Mobbing', 'Bedrohung oder Gewalt', 'Unangemessen oder nicht jugendfrei', 'Spam oder Betrug', 'Private Daten von jemandem', 'Sonstiges'];
// kind: 'message' | 'sound' | 'user'; target: ID; what: kurzer Text zur Anzeige; dm: Nachricht aus einem Privatchat
export function openReport(kind, target, what, dm) {
  const titles = { message: 'Nachricht melden', sound: 'Sound melden', user: 'Person melden' };
  C.openModal(box => {
    box.append(mk('h3', null, titles[kind] || 'Melden'));
    if (what) box.append(mk('p', 'lg-what', what));
    box.append(mk('p', null, kind === 'message'
      ? `Der Betreiber sieht den Text dieser Nachricht${dm ? ' (nur diese, nicht den restlichen Privatchat)' : ''} und entscheidet, ob sie gelöscht oder die Person gesperrt wird. Wer gemeldet hat, erfährt niemand.`
      : 'Der Betreiber schaut es sich an und entscheidet, ob gelöscht oder gesperrt wird. Wer gemeldet hat, erfährt niemand.'));
    const list = mk('div', 'lg-reasons');
    REASONS.forEach(r => {
      const b = mk('button', 'ghost', r); b.type = 'button';
      b.onclick = async () => {
        list.querySelectorAll('button').forEach(x => { x.disabled = true; });
        const { data, error } = await C.sb.rpc('report_content', { p_kind: kind, p_target: String(target), p_reason: r });
        C.closeModal();
        if (error) return C.toast(/PGRST202|Could not find|Funktion fehlt/i.test(error.message) ? 'Melden ist noch nicht eingerichtet (migration-18.sql).' : 'Melden fehlgeschlagen: ' + error.message);
        C.toast(data === 'schon' ? 'Schon gemeldet. Danke!' : 'Danke! Der Betreiber schaut es sich an.');
      };
      list.append(b);
    });
    box.append(list);
    box.append(mk('p', 'hint', 'In akuter Gefahr: Polizei 110. Hilfe für Kinder und Jugendliche: Nummer gegen Kummer 116 111.'));
  });
}

/* ---------- Einstellungen: Rechtliches und Daten ---------- */
export async function downloadMyData() {
  const { data, error } = await C.sb.rpc('export_my_data');
  if (error) return C.toast(/PGRST202|Could not find|Funktion fehlt/i.test(error.message) ? 'Noch nicht eingerichtet (migration-18.sql).' : 'Export fehlgeschlagen: ' + error.message);
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const name = `chat-meine-daten-${new Date().toISOString().slice(0, 10)}.json`;
  const url = URL.createObjectURL(blob);
  const a = mk('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  C.toast('Deine Daten werden heruntergeladen');
}

export function openDelete() {
  const me = C.profile();
  C.openModal(box => {
    box.classList.add('lg-del');
    box.append(mk('h3', null, 'Konto löschen'));
    box.append(mk('p', null, 'Das kann nicht rückgängig gemacht werden. Gelöscht werden sofort:'));
    const ul = mk('ul', 'lg-list');
    ['deine Anmeldung und dein Profil', 'alle deine Nachrichten, Fotos und Sprachnachrichten (auch in Gruppen und Privatchats)', 'deine Reaktionen, Stimmen, Sounds, Videos, Kommentare und Likes', 'deine Push-Geräte und Einstellungen']
      .forEach(t => ul.append(mk('li', null, t)));
    box.append(ul);
    box.append(mk('p', null, 'Nachrichten anderer bleiben in den Chats stehen. Bist du einziger Admin einer Gruppe, wird das am längsten dabei gewesene Mitglied Admin. Tipp: Lade vorher deine Daten herunter.'));
    const dl = mk('button', 'ghost', 'Meine Daten herunterladen'); dl.type = 'button'; dl.onclick = downloadMyData; box.append(dl);
    box.append(mk('p', 'lg-q', `Tippe zur Bestätigung deinen Benutzernamen ein (${me?.username || ''}):`));
    const inp = mk('input'); inp.type = 'text'; inp.autocomplete = 'off'; inp.autocapitalize = 'none'; inp.spellcheck = false; inp.placeholder = me?.username || 'Benutzername'; inp.setAttribute('aria-label', 'Benutzername zur Bestätigung');
    const msg = mk('p', 'msg-line');
    const go = mk('button', 'gold danger-fill', 'Konto endgültig löschen'); go.type = 'button'; go.disabled = true;
    inp.addEventListener('input', () => { go.disabled = inp.value.trim().toLowerCase() !== String(me?.username || '').toLowerCase(); });
    go.onclick = async () => {
      go.disabled = true; inp.disabled = true; msg.className = 'msg-line ok'; msg.textContent = 'Dateien werden gelöscht…';
      try {
        await deleteAccount(inp.value.trim(), t => { msg.textContent = t; });
        msg.textContent = 'Konto gelöscht.';
        C.afterDelete();
      } catch (e) {
        msg.className = 'msg-line'; msg.textContent = String(e.message || e); go.disabled = false; inp.disabled = false;
      }
    };
    box.append(inp, go, msg);
  });
}
async function deleteAccount(confirmName, step) {
  const { data: adm } = await C.sb.rpc('is_site_admin');
  if (adm === true) throw new Error('Site-Admins können ihr Konto nicht selbst löschen (erst aus site_admins austragen).');
  // 1) Dateien über die Storage-API löschen (per SQL ginge es nicht: die Dateien blieben sonst im Speicher liegen)
  const { data: files, error } = await C.sb.rpc('my_storage_files');
  if (error) throw new Error(/PGRST202|Could not find|Funktion fehlt/i.test(error.message) ? 'Konto löschen ist noch nicht eingerichtet (migration-18.sql).' : 'Dateien konnten nicht gelesen werden: ' + error.message);
  const by = new Map();
  (files || []).forEach(f => { if (!by.has(f.bucket)) by.set(f.bucket, []); by.get(f.bucket).push(f.name); });
  let done = 0; const total = (files || []).length;
  for (const [bucket, names] of by) {
    for (let i = 0; i < names.length; i += 100) {
      const part = names.slice(i, i + 100);
      await C.sb.storage.from(bucket).remove(part);   // Fehler einzelner Dateien halten das Löschen nicht auf
      done += part.length; if (total > 20) step(`Dateien werden gelöscht… ${done}/${total}`);
    }
  }
  // 2) Konto und alle Daten in der Datenbank
  step('Konto wird gelöscht…');
  const { error: e2 } = await C.sb.rpc('delete_my_account', { p_confirm: confirmName });
  if (e2) throw new Error('Löschen fehlgeschlagen: ' + e2.message);
}
