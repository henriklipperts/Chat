// Trage hier die Werte aus Supabase ein: Project Settings → API
// (Der "anon public" Key ist für den Browser gedacht und darf öffentlich sein.)
export const SUPABASE_URL = 'https://rikdgmekrzedxjkjosdl.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_wI4jyUIW5JAL2niT0leIvQ_o6GRtVFu';

// Öffentlicher VAPID-Schlüssel für Push-Nachrichten (siehe README, Abschnitt "Push-Nachrichten").
// Erzeugen mit:  npx web-push generate-vapid-keys   (nur den PUBLIC Key hier eintragen!)
export const VAPID_PUBLIC_KEY = 'BMseoIQFWTLBolnOEnB36GP2jz0vPdMKZ5NyUlLsmK7iaYnE9JsLgcl3ZFNppcZtKT-jycCLlHMCgm1b8f-LbGg';

// Videoanrufe (calls.js): STUN-Server für den Verbindungsaufbau. Reicht in den meisten WLANs.
// In strengen Netzen (Schule, manche Mobilfunknetze) braucht es zusätzlich TURN: dafür die Edge Function
// "turn-credentials" einrichten (README, Abschnitt "Videoanrufe"). Ist sie nicht eingerichtet, wird nur STUN benutzt.
// Eigene TURN-Server mit festen Zugangsdaten kann man hier auch direkt eintragen, z. B.
//   { urls: 'turn:turn.example.com:3478', username: '…', credential: '…' }
export const ICE_SERVERS = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
export const TURN_FUNCTION = 'turn-credentials';   // '' = Edge Function nicht benutzen

// ---------- Betreiber (Impressum, Datenschutz, Nutzungsbedingungen) ----------
// BITTE AUSFÜLLEN: Die Platzhalter in eckigen Klammern erscheinen sonst rot markiert in den Rechtstexten der App.
// Ladungsfähige Anschrift (kein Postfach). Die E-Mail muss erreichbar sein, Anfragen innerhalb eines Monats beantworten.
export const BETREIBER = {
  name: '[VORNAME NACHNAME]',
  strasse: '[STRASSE HAUSNUMMER]',
  ort: '[PLZ ORT]',
  email: '[E-MAIL]',
  telefon: '',                                  // freiwillig, leer lassen = wird nicht angezeigt
  bundesland: '[BUNDESLAND]',                   // für die zuständige Datenschutz-Aufsichtsbehörde
  supabaseRegion: '[REGION, z. B. EU (Frankfurt)]',   // Supabase Dashboard → Project Settings → General → Region
};
