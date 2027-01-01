# Chat

Eleganter Chat mit Gruppen, Privatchats, Bildern, Sprachnachrichten, Reaktionen, Antworten,
Bearbeiten, Suche, angepinnten Nachrichten, Einladungslinks, Gruppen-Rollen, Profilbild, Status
und Lesebestätigung. Läuft als statische Seite auf GitHub Pages, Daten und Live-Chat über Supabase (kostenlos).

## Einrichtung

1. **Supabase-Projekt** anlegen. Im **SQL Editor** nacheinander ausführen:
   1. `supabase.sql` (Grundlage)
   2. `migration-2.sql` (Bilder, Sprache, Pins, Einladungslinks, Profil)
   3. `migration-3.sql` (Push-Nachrichten, nur im Zusammenhang mit dem Abschnitt „Push-Nachrichten“ unten ausführen)
   4. `migration-4.sql` (Gruppenbild und Gruppenname ändern, siehe „Profil und Gruppen bearbeiten“)
   5. `migration-5.sql` (eigenen Namen ändern, siehe „Profil und Gruppen bearbeiten“)
   6. `migration-6.sql` (Zwischenspeicher für die Link-Vorschau, siehe „Links und Link-Vorschau“)
   7. `migration-7.sql` (Admin-Bereich für den Betreiber, siehe „Admin-Bereich“)
   8. `migration-8.sql` (Soundboard, inzwischen aus der App entfernt; siehe „Soundboard (entfernt)“)
   9. `migration-11.sql` (Umfragen, Sprachnachrichten mit Wellenform, Weiterleiten, siehe „Umfragen, Sprachnachrichten, Medien, Erwähnungen“)
   10. weitere Migrationen der Reihe nach bis `migration-18.sql` (Rechtliches und Sicherheit, siehe „Rechtliches und Sicherheit“)
   11. `migration-19.sql` (Leistung: Chatliste in einer Abfrage, Indizes, siehe „Leistung“)
   12. `migration-20.sql` (Online-Status: „zuletzt online“ und Verbergen, siehe „Wer ist online?“)
   13. `migration-21.sql` (Fragen an alle als Pflicht-Popup, siehe „Fragen an alle“)
   14. `migration-22.sql` (mehr Admin-Rechte über Nutzer und Gruppen, siehe „Admin-Bereich“)
   15. `migration-23.sql` (Anmelden nur mit Benutzername und Passwort, siehe „Anmelden“)
   16. `migration-25.sql` (Videos: Links von YouTube/TikTok/Instagram/Vimeo, Folgen, Mitteilungen, siehe „Videos“)
2. **Authentication → Providers → Email**: *Confirm email* ausschalten (Pflicht: neue Konten haben keine echte
   E-Mail-Adresse und könnten eine Bestätigungsmail nie bekommen).
3. **Project Settings → API**: URL und publishable/anon Key in `config.js` eintragen
   (der Key ist für den Browser gedacht und darf öffentlich sein).
4. **GitHub Pages**: Settings → Pages → Deploy from a branch → `main` / root.
5. **Authentication → URL Configuration**: Site URL auf die GitHub-Pages-Adresse setzen.

## Anmelden (`migration-23.sql`)

- **Nur Benutzername und Passwort.** Registrieren fragt keine E-Mail mehr ab. Weil Supabase Auth für die
  Passwort-Anmeldung eine E-Mail-Adresse braucht, bekommt jedes neue Konto eine unsichtbare Kennung
  `u<32 Zeichen>@<projekt>.supabase.co`. An sie geht nie eine Mail (Bestätigung ist aus, „Passwort vergessen“ läuft
  ohne Mail). Beim Anmelden fragt die App `login_email(name)` nach der Kennung zum Benutzernamen; echte Adressen gibt
  die Funktion nie heraus. Umbenennen (auch durch den Admin) ändert nichts an der Anmeldung.
- **Ältere Konten** mit echter E-Mail melden sich ein letztes Mal mit der E-Mail-Adresse an (das Feld nimmt beides).
  Danach stellt die App das Konto auf die interne Kennung um, die echte Adresse wird gelöscht, und es geht nur noch
  mit dem Benutzernamen.
- **Passwort vergessen:** Bei der Registrierung bekommt man einmal einen Wiederherstellungscode
  (`XXXX-XXXX-XXXX-XXXX`, gespeichert nur als bcrypt-Hash). Damit setzt man unter „Passwort vergessen?“ selbst ein neues
  Passwort; danach gibt es einen neuen Code, und alle anderen Geräte werden abgemeldet. Nach 5 falschen Codes ist
  15 Minuten Pause. Ältere Konten bekommen den Code nach der Anmeldung angeboten, neu erstellen geht unter
  Einstellungen → Konto.
- **Ohne Code:** Der Admin setzt im Admin-Bereich unter Nutzer → Person → „Passwort zurücksetzen“ ein vorläufiges
  Passwort (wird einmal angezeigt, steht im Protokoll ohne das Passwort). Die Person wird überall abgemeldet.
- **Passwort ändern** unter Einstellungen → Konto. Im Anmeldefenster zeigt das Auge das Passwort an.
- **Angemeldet bleiben:** Die Anmeldung liegt im Browser-Speicher und wird automatisch erneuert. Ohne Internet meldet
  die App niemanden mehr ab, sondern versucht es weiter. In Supabase unter *Authentication → Sessions* keine
  Zeitbegrenzung („Time-box“) und keinen Inaktivitäts-Timeout setzen. Hinweis iPhone/iPad: Safari und die App auf dem
  Home-Bildschirm speichern getrennt, dort meldet man sich einmal extra an.

Test: `node tests/smoke/login.mjs`, `tests/sql/55-login-tests.sql`.

## Als App installieren (iPad/iPhone)
In Safari auf Teilen → **Zum Home-Bildschirm**. Dann startet der Chat im Vollbild wie eine App.

## Push-Nachrichten (auch bei geschlossener App)

Echte Web-Push-Nachrichten (VAPID). Am wichtigsten: iPad/iPhone mit der als Home-Bildschirm-App installierten Seite
(iOS 16.4 oder neuer), außerdem Desktop-Chrome und Android. Ablauf: Neue Nachricht → Datenbank-Trigger →
Edge Function `send-push` → Push-Dienst von Apple/Google → Gerät.

Einmalig einrichten, in dieser Reihenfolge:

1. **VAPID-Schlüssel erzeugen** (auf einem Rechner mit Node.js):
   ```
   npx web-push generate-vapid-keys
   ```
   Den **Public Key** in `config.js` bei `VAPID_PUBLIC_KEY` eintragen und committen. Der **Private Key** gehört
   nur in die Secrets der Edge Function (Schritt 3), niemals ins Repo.
2. **Webhook-Geheimwort wählen**, z. B. mit `openssl rand -hex 32` (nur Buchstaben und Zahlen). Es sichert die Edge
   Function ab, sodass nur dein Datenbank-Trigger sie aufrufen kann.
3. **Edge Function ausliefern** (Supabase CLI, im Repo-Ordner):
   ```
   supabase login
   supabase link --project-ref rikdgmekrzedxjkjosdl
   supabase secrets set WEBHOOK_SECRET=<Geheimwort aus Schritt 2> \
                        VAPID_PUBLIC_KEY=<Public Key> \
                        VAPID_PRIVATE_KEY=<Private Key> \
                        VAPID_SUBJECT=mailto:deine@mailadresse.de
   supabase functions deploy send-push --no-verify-jwt
   ```
   `--no-verify-jwt` ist nötig, weil der Aufruf vom Datenbank-Trigger kommt und nicht vom Browser; geschützt ist die
   Function stattdessen durch den Header `x-webhook-secret`. `VAPID_SUBJECT` muss mit `mailto:` oder `https://`
   beginnen (Apple lehnt sonst ab). `SUPABASE_URL` und `SUPABASE_SERVICE_ROLE_KEY` sind in Edge Functions automatisch da.
4. **`migration-3.sql` im SQL Editor ausführen. Vorher** in der Datei den Platzhalter `DEIN_WEBHOOK_SECRET` durch das
   Geheimwort aus Schritt 2 ersetzen (genau der Wert aus `WEBHOOK_SECRET`). Das echte Geheimwort darf **nicht** ins
   Repo: ersetze es nur im SQL Editor, nicht in der Datei auf GitHub. Kommt die Meldung, dass
   `supabase_functions.http_request` fehlt, im Dashboard unter *Database → Webhooks* einmal *Enable webhooks* wählen und
   das Skript erneut ausführen.
5. **Auf jedem Gerät aktivieren:** Seite öffnen (auf iPad/iPhone zuerst in Safari *Teilen → Zum Home-Bildschirm*, dann die
   Home-Bildschirm-App starten), anmelden, *Einstellungen → Hinweise bei neuen Nachrichten → An* und die Abfrage
   bestätigen. Danach kommen Nachrichten auch bei geschlossener App an; ein Tipp auf die Benachrichtigung öffnet den Chat.

Fehlersuche: Im Dashboard unter *Edge Functions → send-push → Logs* stehen Aufrufe und Fehler. `401` heißt, das Geheimwort im
Trigger (SQL) und `WEBHOOK_SECRET` stimmen nicht überein. Abgemeldete oder abgelaufene Geräte werden automatisch aus
`push_subscriptions` entfernt. Beim Abmelden wird das Gerät vom Konto getrennt.

## Wer ist online?

- **Jetzt online:** Oben in der Chatliste stehen alle, die die App gerade offen haben (Tipp öffnet das Profil). Ein grüner
  Punkt am Bild zeigt es auch in der Chatliste, in „Neuer Chat“, im Gruppen-Info und im Profil; im Kopf einer Gruppe steht
  „… online“. Das läuft live über den Realtime-Kanal `presence`, ohne Datenbank-Schreibzugriffe. Wer die App länger als eine
  Minute im Hintergrund hat, gilt als offline (siehe „Akku“).
- **Zuletzt online** (mit `migration-20.sql`): Im Kopf eines Privatchats, im Profil und im Gruppen-Info steht z. B.
  „zuletzt online heute um 14:32“. Gespeichert wird je Person nur ein Zeitpunkt in `user_seen` (überschrieben, nicht
  gesammelt), gesetzt beim Öffnen und Wegwechseln der App und alle 5 Minuten bei offener App (höchstens alle 30 s).
- **Einstellungen → Privatsphäre → Online-Status zeigen:** ausgeschaltet meldet sich die App nicht im Kanal an, der
  Zeitpunkt wird gelöscht und nicht mehr gespeichert, andere sehen weder „online“ noch „zuletzt online“. Gesperrte Konten
  zeigen nie einen Status. Ohne die Migration gibt es nur „online“, ohne „zuletzt“.
- Test: `node tests/smoke/online.mjs`, SQL: `tests/sql/52-online-tests.sql`.

## Profil und Gruppen bearbeiten

- **Profil ansehen:** Ein Tipp auf Avatar oder Name öffnet das Profil (in Nachrichten, in der Mitgliederliste des Gruppen-Infos,
  im Reaktions-Popover, auf dem Bild eines Privatchats in der Chatliste und im Kopf eines Privatchats). Es zeigt Bild, Status,
  ob die Person gerade online ist und seit wann sie dabei ist, nie die E-Mail-Adresse. Von dort geht es mit
  *Nachricht schreiben* direkt in den Privatchat, beim eigenen Profil mit *Profil bearbeiten* in die Einstellungen.
- **Gruppenname und Gruppenbild** ändern nur Admins: Gruppe öffnen → ⓘ → Stift am Bild oder am Namen. Das Bild wird auf
  512 × 512 px zugeschnitten und verkleinert (Datei-Dialog oder Kamera). *Bild entfernen* bringt den Anfangsbuchstaben zurück.
  Im Chat erscheint dazu eine Meldung („✏️ hat die Gruppe in … umbenannt“, „🖼️ hat das Gruppenbild geändert“).
- **Eigenen Namen ändern:** *Einstellungen → Name* (Stift) oder der Stift am Namen im eigenen Profil. Es gelten dieselben Regeln wie bei
  der Registrierung: 3 bis 20 Zeichen aus Buchstaben, Zahlen, `_`, `.`, `-`, eindeutig ohne Beachtung der Groß-/Kleinschreibung.
  Die App zeigt beim Tippen, ob der Name frei ist. Nur die Schreibweise des eigenen Namens zu ändern ist erlaubt. Eine Änderung
  ist einmal alle 24 Stunden möglich. Der neue Name erscheint bei allen sofort, auch in Push-Nachrichten. Dafür einmalig
  `migration-5.sql` im Supabase **SQL Editor** ausführen (kann gefahrlos mehrfach laufen). Sie legt `profiles.username_changed_at`, die
  Funktion `set_username` und, falls es keine Namens-Dubletten gibt, einen eindeutigen Index auf `lower(username)` an.
- **Einmalig:** `migration-4.sql` im Supabase **SQL Editor** ausführen (kann gefahrlos mehrfach laufen). Sie legt die Spalte
  `rooms.avatar_path`, die Funktion `update_group`, die Speicher-Regeln für `groups/<Gruppen-ID>/…` im Bucket `avatars` und
  die Live-Updates für `rooms` an. Wer die Push-Nachrichten nutzt, liefert danach die Function neu aus
  (`supabase functions deploy send-push --no-verify-jwt`), damit das Gruppenbild auch im Push erscheint. Ohne diesen Schritt
  funktionieren Pushes unverändert weiter.

## Links und Link-Vorschau

- **Anklickbare Links:** In Nachrichten werden `http://`, `https://`, `www.`, Adressen wie `beispiel.de/pfad` und E-Mail-Adressen
  (`mailto:`) automatisch zu Links, rein im Browser (`links.js`). Der Text wird nie als HTML eingefügt; andere Protokolle
  (`javascript:`, `data:` …) bleiben normaler Text. Links öffnen in einem neuen Tab bzw. auf iOS in Safari. Ein Tipp auf einen Link öffnet nicht das
  Nachrichtenmenü. In Zitaten, der Pin-Leiste, Suchtreffern und der Chatliste bleibt der Text ohne Link; beim Bearbeiten steht der Rohtext im Eingabefeld.
- **Link-Vorschau:** Unter Nachrichten mit Link erscheint eine Karte (Titel, Beschreibung, Bild, Domain) für den ersten Link. Dafür holt die
  Edge Function `link-preview` die Seite serverseitig (dein Gerät ruft die fremde Seite nur für das Vorschaubild ab). Einrichten:
  1. `migration-6.sql` im SQL Editor ausführen (Tabelle `link_previews`, Zwischenspeicher; kein Zugriff aus dem Browser).
  2. Function ausliefern, **ohne** `--no-verify-jwt`, denn nur angemeldete Nutzer dürfen sie aufrufen:
     ```
     supabase functions deploy link-preview
     ```
     Zusätzliche Secrets sind nicht nötig. Ohne diese Function bleiben Links trotzdem anklickbar, es gibt nur keine Karte.
  Schutz: nur http/https auf Port 80/443, Auflösung per DNS und Sperre für private, Loopback-, Link-Local- und Metadaten-Adressen (auch bei jeder
  Weiterleitung, höchstens 3), 5 Sekunden Zeitlimit, höchstens 1 MB, nur HTML wird gelesen. Bilder lädt die Function nicht, sie liefert nur
  https-Bild-URLs. Ergebnisse werden 7 Tage zwischengespeichert (fehlgeschlagene 1 Stunde). Direkte Links auf Bilddateien bekommen keine Karte,
  YouTube-Links nutzen oEmbed. Fehlersuche: *Edge Functions → link-preview → Logs*.
## Admin-Bereich

Ein Bereich nur für den Betreiber der App (Site-Admin). Er erscheint unter *Einstellungen → Admin → Admin-Bereich*, und zwar nur
für Konten, die in der Tabelle `site_admins` stehen. Für alle anderen ist nichts davon sichtbar, `admin.js` wird nie geladen.
Die Sicherheit hängt nicht an der Oberfläche: Jede Funktion `admin_*` in der Datenbank prüft selbst `is_site_admin()`.

- **Übersicht:** Nutzer (gesamt, neu heute und in 7 Tagen), aktive Nutzer, Jetzt online, Nachrichten, Anteil Text/Bild/Audio,
  Reaktionen, Gruppen, Privatchats, Push-Geräte, Speicher und Datenbankgröße, zwei Diagramme (Nachrichten und neue Nutzer pro Tag,
  30 Tage, Zahl beim Antippen) und die aktivsten Gruppen. Aktualisiert sich jede Minute, solange der Reiter offen ist.
- **Gruppen:** alle Gruppen, auch private, mit Suche und Sortierung. Ein Tipp öffnet die Gruppe schreibgeschützt (Nachrichten, Bilder,
  Sprachnachrichten, Reaktionen, Antworten, Pins). Die Mitglieder sehen davon nichts. Neue Nachrichten kommen alle 10 Sekunden.
- **Privatchats:** nur Metadaten (Teilnehmer, Anzahl Nachrichten und Medien, erste und letzte Aktivität). Inhalte von Privatchats
  sind nicht einsehbar. Das erzwingt die Datenbank, nicht nur die App.
- **Nutzer:** Liste mit Suche, Details (ohne E-Mail-Adresse), Sperren mit Grund und Entsperren. Gesperrte Konten können lesen, aber
  nicht mehr senden, bearbeiten, reagieren, Gruppen erstellen oder beitreten, und die Anmeldung ist gesperrt. Site-Admins können
  nicht gesperrt werden.
- **Moderation:** Nachricht löschen, Mitglied entfernen, Gruppe umbenennen und löschen (mit Eintippen des Gruppennamens, die
  Standardgruppe „Allgemein“ ist ausgenommen). Jede Aktion steht im **Protokoll**.

**Einrichtung:** `migration-7.sql` im Supabase **SQL Editor** ausführen (kann gefahrlos mehrfach laufen). Sie trägt niemanden als
Admin ein. Das geschieht einmalig von Hand im SQL Editor, über die Nutzer-ID:

```sql
-- Nutzer-ID nachschlagen: Authentication → Users, oder
select id, username from public.profiles where username = 'DEIN_NAME';
insert into public.site_admins (user_id) values ('NUTZER-ID') on conflict do nothing;
```

Weitere Admins werden genauso eingetragen, entfernt mit `delete from public.site_admins where user_id = '…';`. Nach dem Eintragen
einmal die App neu laden. Bilder und Sprachnachrichten in Gruppen lädt der Admin über eine eng begrenzte Speicher-Regel, die nur für
Ordner von Gruppen gilt (nie für Privatchats).

### Mehr Admin-Rechte (`migration-22.sql`)

Im Nutzer-Detail (Reiter **Nutzer** → Person antippen) kann der Site-Admin zusätzlich:
Namen ändern (gleiche Regeln wie bei der Registrierung, eindeutig; danach 24 Std. keine eigene Änderung),
Status ändern oder löschen, Profilbild löschen (auch die Datei im Speicher), die Person in eine Gruppe aufnehmen,
sie **auf allen Geräten abmelden** (Anmeldungen und Push-Geräte werden gelöscht, offene Apps melden sich sofort ab)
und **alle ihre Gruppennachrichten löschen** (z. B. Spam; Privatchats bleiben unberührt, Bestätigung durch Eintippen des Namens).
In der Gruppenansicht: Mitglieder zum Gruppen-Admin machen oder zurückstufen, Gruppenbild entfernen (Stift-Knopf).
Jede Aktion fragt vorher nach und landet im **Protokoll**. Alles läuft über `admin_*`-Funktionen, die selbst `is_site_admin()` prüfen.
Test: `node tests/smoke/admin-powers.mjs`, `tests/sql/54-admin-powers-tests.sql`.

## Fragen an alle

Im Admin-Bereich unter **Fragen** stellt der Admin eine Frage an alle oder an ausgewählte Personen: Umfrage mit
Antwortmöglichkeiten (2 bis 10), Ja/Nein, Freitext, Sterne-Bewertung (1 bis 5) oder Ankündigung mit „Verstanden“. Optional mit Text
und Enddatum. Vor dem Senden zeigt **Vorschau**, wie es bei den anderen aussieht.

- Die Frage erscheint **sofort als Vollbild**: bei allen, die die App gerade offen haben, live über Realtime, bei allen anderen beim
  nächsten Öffnen (auch nach dem Akku-Schlaf der Verbindung wird beim Zurückkommen nachgesehen). Sie lässt sich erst schließen,
  wenn sie beantwortet ist. Mehrere offene Fragen kommen nacheinander. Jede Person antwortet genau einmal.
- **Antworten sieht nur der Admin.** Auf die Antwort-Tabelle hat niemand direkten Zugriff, auch nicht auf die eigene Antwort.
  Antworten gehen nur über `answer_question()` (nur die eigene, nur einmal, nur für offene Fragen an einen selbst), Ergebnisse nur über
  `admin_question_results()`, die `is_site_admin()` prüft. Die Frage selbst können nur die lesen, an die sie geht.
- Ergebnisse: Anzahl und Prozent je Antwort, Durchschnitt bei Sternen, Freitext-Antworten mit Namen, wer was geantwortet hat und
  wer noch fehlt. Der Admin kann eine Frage **beenden** (Antworten bleiben) oder **löschen** (mit allen Antworten). Steht im Protokoll.
- Gesperrte Konten und der Admin selbst bekommen keine Fragen. Die eigenen Antworten stehen im Datenexport, beim Löschen des Kontos
  werden sie mit gelöscht.

**Einrichtung:** `migration-21.sql` im SQL Editor ausführen (mehrfach ausführbar). Ohne sie zeigt der Reiter einen Hinweis, und in der
App passiert nichts.
- Test: `node tests/smoke/fragen.mjs`, SQL: `tests/sql/53-question-tests.sql`.

### Schneller verteilen: Push, Erinnerung, Reichweite (`migration-27.sql`)

Ohne Push sah eine Frage nur, wer die App gerade offen hatte; alle anderen erst beim nächsten Öffnen. Deshalb jetzt:

- **Push:** Jede neue Frage schickt „❓ Neue Frage vom Admin“ (bzw. „📢 Neue Ankündigung“) an alle Empfänger mit eingeschaltetem
  Push, auch wenn der Chat stumm ist. Tippen öffnet die App, die Frage erscheint sofort. Der Trigger `site_questions_push` übernimmt
  Adresse und Geheimwort vom Nachrichten-Trigger `messages_push` (migration-3.sql), das Geheimwort steht also in keiner Datei.
- **Erinnern:** Im Ergebnis einer offenen Frage schickt **Erinnern** den Push noch einmal, nur an die, die noch nicht geantwortet
  haben (höchstens alle 10 Minuten, steht im Protokoll).
- **Reichweite:** Die App meldet, wann jemand die Frage auf dem Bildschirm hatte. Im Ergebnis stehen beantwortet / gesehen, noch
  offen / noch nicht gesehen, wie viele Push an haben, und bei jedem, der fehlt: gesehen vor …, oder nicht gesehen, zuletzt online,
  kein Push.
- **App:** Sieht nach beim Start, beim Zurückkommen (sichtbar, Fokus, pageshow), wenn das Netz zurück ist, bei Live-Ereignis, bei
  Push und alle 90 s, solange die App sichtbar ist (im Hintergrund nie, Akku).

**Einrichtung:** `migration-27.sql` im SQL Editor ausführen (mehrfach ausführbar), danach
`supabase functions deploy send-push --no-verify-jwt`. Ohne neue Edge Function kommt kein Frage-Push an (die alte ignoriert ihn).
Ohne Migration läuft alles wie vorher. Test: `tests/sql/57-question-reach-tests.sql`, `node tests/smoke/fragen.mjs`.

## Soundboard (entfernt)

Das Soundboard (Tab, Lautsprecher-Knopf im Chat, `sounds.js`) ist aus der App entfernt. Die Datenbank bleibt unverändert:
`migration-8.sql` mit den Tabellen `sounds`, `sound_favorites`, der Spalte `messages.sound_id` und dem Bucket `sounds`
wird nicht zurückgebaut (Test `tests/sql/20-sound-tests.sql` läuft weiter). Alte Sound-Nachrichten stehen im Chat als
„🔊 Name“, ohne Abspielen. Meldungen und das Löschen gemeldeter Sounds im Admin-Bereich funktionieren weiter.

## Chat: Fotos, Senden, Verbindung

**Mehrere Fotos:** Über das Kamera-Symbol bis zu 10 Fotos auswählen (auf dem Computer auch einfügen oder in den Chat ziehen). Sie erscheinen als Leiste über der Eingabe: mit x entfernen, mit + weitere hinzufügen. Gesendet wird erst mit dem Senden-Knopf; der Text im Eingabefeld wird zur Bildunterschrift. Die Fotos werden vor dem Hochladen auf höchstens 1600 px verkleinert (spart Speicher im Free-Plan) und gehen als **eine** Nachricht raus: ein Foto groß, mehrere als Raster (ab 5 mit „+n“). Antippen öffnet die Großansicht zum Durchwischen.

**Datenbank:** Dafür `migration-12.sql` einmal im Supabase SQL Editor ausführen (kann gefahrlos mehrfach laufen). Sie fügt `messages.media` (Liste der Fotos mit Größe) und `messages.client_id` (keine Doppelten beim Wiederholen) hinzu, erlaubt das Löschen eigener Uploads (gelöschte Nachrichten geben ihren Speicher frei) und zählt Ungelesenes mit einer Abfrage. Ohne die Migration läuft die App weiter; mehrere Fotos gehen dann als einzelne Nachrichten raus. Die Edge Function `send-push` zeigt bei Fotos jetzt auch die Bildunterschrift; dafür sie neu bereitstellen (`supabase functions deploy send-push`), sonst bleibt es bei „📷 Foto“.

**Stabiler und schneller:**
- Die Liste springt nicht mehr: Reaktionen, Bearbeitungen und neue Nachrichten ändern nur die betroffene Nachricht. Wer weiter oben liest, bleibt dort; unten rechts erscheint ein Knopf mit der Zahl neuer Nachrichten.
- Nachrichten erscheinen beim Senden sofort (mit Uhr-Symbol), gehen der Reihe nach raus und zeigen bei Problemen „Nicht gesendet · Erneut senden“. Sobald das Netz zurück ist, wird automatisch neu gesendet.
- Nach Standby, Netzwechsel oder Verbindungsabbruch baut die App die Live-Verbindung neu auf und holt Verpasstes nach (neue, geänderte und gelöschte Nachrichten).
- Ein Chat lädt zuerst die letzten 80 Nachrichten; ältere kommen beim Hochscrollen. Antippen eines Zitats springt zur Nachricht, auch wenn sie älter ist.
- Weniger Anfragen: Foto-Links werden gebündelt signiert, Profile gesammelt geladen, „gelesen“ wird gebündelt gespeichert.

**Akku sparen:**
- Ist die App länger als eine Minute im Hintergrund, schließt sie die Live-Verbindung (Nachrichten, Tippen, Online-Status, Anrufe, Spiele, Umfragen). Beim Zurückkommen öffnet sie alles neu und holt Verpasstes nach (Nachrichten, laufende Spiele, Umfrage-Stimmen). Das passiert nur, wenn Push an ist oder Ton und Benachrichtigungen aus sind: Ohne Push bleibt die Verbindung offen, damit Ton und Hinweis im Hintergrund weiter kommen. Während eines Anrufs oder Klingelns bleibt sie immer offen. Wer im Hintergrund ist, erscheint nach dieser Minute für andere nicht mehr als online.
- Keine Dauer-Timer mehr: Die Tipp-Anzeige läuft nur, solange jemand tippt; die Schachuhr wacht nur auf, wenn sich die Anzeige ändert (im Hintergrund höchstens einmal pro Sekunde); die Anrufdauer wird im Hintergrund nicht gezeichnet.
- Der Benachrichtigungston nutzt einen einzigen Audio-Kanal, der danach wieder schläft (vorher blieb pro Nachricht einer offen).
- Der grüne Puls bei laufenden Anrufen läuft auf der Grafikkarte statt den Schatten ständig neu zu malen; Kopfzeile und Tab-Leiste ohne Weichzeichner (dahinter liegt nichts, es sieht gleich aus). Mit „Bewegung reduzieren“ im System sind Animationen aus.
- Videos: Es spielt nur das sichtbare Video, nur das nächste wird vorgeladen, beim Verlassen des Tabs oder der App wird pausiert (war schon so).

Test: `node tests/smoke/chat.mjs [--shots <ordner>]`.

## Rechtliches und Sicherheit

**Einrichtung:** `migration-18.sql` im Supabase **SQL Editor** ausführen (kann gefahrlos mehrfach laufen, braucht migration-2 bis 17).
Danach in `config.js` bei `BETREIBER` Name, Anschrift, E-Mail, Bundesland und die Supabase-Region eintragen (Region:
*Project Settings → General*). Solange Platzhalter wie `[E-MAIL]` drinstehen, erscheinen sie in den Texten rot markiert, und
Site-Admins sehen in den Einstellungen einen Hinweis.

**Wichtig:** Die Texte in `legal.js` sind eine sorgfältige Vorlage, aber keine Rechtsberatung. Vor dem Livebetrieb von einer
Fachperson oder mit einem Generator (z. B. eRecht24) prüfen lassen, besonders Mindestalter/Elternzustimmung und Haftung.
Wer die Texte inhaltlich ändert, setzt `LEGAL_VERSION` in `legal.js` hoch: dann sehen alle beim nächsten Start den Zustimmungs-Dialog.

- **Texte:** Nutzungsbedingungen, Datenschutzerklärung, Impressum, Jugendschutz und Hilfe. Erreichbar ohne Anmeldung (Links unter dem
  Login, direkt per `#impressum`, `#datenschutz`, `#agb`, `#jugendschutz`) und unter *Einstellungen → Rechtliches und Daten*.
- **Zustimmung:** Bei der Registrierung Pflicht: Alter (unter 13 nicht möglich, 13 bis 15 nur mit Häkchen „Eltern sind
  einverstanden“) und Häkchen für Bedingungen und Datenschutz. Gespeichert in `legal_consents` mit Version und Zeitpunkt vom Server.
  Bestehende Konten sehen beim nächsten Start einmal den Zustimmungs-Dialog (mit *Abmelden* und *Konto löschen* als Alternative).
- **Melden:** Nachricht antippen → Fahne, Profil → *Person melden*, Sound-Details → *Melden* (Videos und Kommentare wie bisher).
  Bei Nachrichten aus Privatchats wird nur der Text dieser einen Nachricht an den Admin übermittelt. Höchstens 20 Meldungen pro Stunde.
  Im **Admin-Bereich → Meldungen**: alle Meldungen (auch Videos) mit Text, Grund und Anzahl; *Löschen* (nur genau die gemeldete
  Nachricht bzw. den Sound), *Person* (zum Sperren), *Erledigt*. Alles steht im Protokoll.
- **Meine Daten:** *Einstellungen → Meine Daten → Herunterladen* lädt alle eigenen Daten als JSON (DSGVO Art. 15/20).
- **Konto löschen:** mit Eintippen des Benutzernamens. Löscht erst die eigenen Dateien über die Storage-API, dann Anmeldung, Profil
  und alle eigenen Inhalte. Wer einziger Gruppen-Admin war, gibt die Rolle an das älteste Mitglied ab. Site-Admins können sich nicht
  selbst löschen.

**Sicherheitsprüfung (Dezember 2026) und Fixes in migration-18.sql:**
- Kritisch: Gruppenmitglieder konnten ihre eigene Mitgliedszeile ändern und sich so zum Gruppen-Admin machen oder in fremde Chats
  (auch Privatchats) verschieben. Jetzt ist nur „zuletzt gelesen“ änderbar. Bei eigenen Nachrichten nur Text und Bearbeitungszeit.
- Nicht angemeldete Besucher haben keine Tabellenrechte mehr und dürfen nur noch `username_free` aufrufen.
- Zeitstempel neuer Nachrichten setzt der Server; Spam-Bremse 60 Nachrichten pro Minute.
- Uploads: Medien nur Bilder (JPEG/PNG/WebP/GIF) und Audio, Profilbilder nur Bilder (vorher z. B. auch HTML/SVG).
- Content-Security-Policy als Meta-Tag in `index.html` (Skripte nur von der eigenen Seite, auch supabase-js liegt seit migration-19 lokal in `vendor/`; Verbindungen nur zu Supabase).
  Ändert sich die Supabase-Adresse nicht, muss man daran nichts tun. Das Theme-Skript liegt dafür jetzt in `theme-init.js`.
- Geprüft und in Ordnung: RLS auf allen Tabellen, `search_path` bei allen SECURITY DEFINER-Funktionen, Privatchats für Admins
  unlesbar, Admin nur über `site_admins` (Nutzer-ID), keine HTML-Einfügung von Nutzertexten (alles über `textContent`, Links nur
  http/https/mailto), Edge Functions mit Prüfung (Webhook-Geheimwort bzw. Anmelde-Token), keine geheimen Schlüssel im Repo.

**Backup (Gratis-Plan hat keine automatischen Sicherungen):** etwa einmal im Monat auf einem Rechner mit der Supabase CLI:
```
supabase login
supabase link --project-ref rikdgmekrzedxjkjosdl
supabase db dump -f backup-$(date +%F).sql            # Tabellen und Funktionen
supabase db dump --data-only -f daten-$(date +%F).sql # Inhalte
```
Die Dateien enthalten persönliche Daten: verschlüsselt und nicht im Repo aufbewahren. Fotos, Sounds und Videos im Speicher sind
darin nicht enthalten (Dashboard → Storage → Bucket → Dateien herunterladen).

**Aufräumen alter Meldungen** (die Datenschutzerklärung sagt: höchstens 12 Monate nach Erledigung), gelegentlich im SQL Editor:
```sql
delete from public.reports where resolved_at < now() - interval '12 months';
delete from public.video_reports where resolved_at < now() - interval '12 months';
delete from public.admin_audit_log where created_at < now() - interval '12 months';
```

Tests: `tests/sql/49-legal-security-tests.sql` (in `run.sh`), `node tests/smoke/legal.mjs [--shots <ordner>]`.

## Videos

Der dritte Tab **Videos** zeigt kurze Videos der Nutzer im Vollbild, wie bei TikTok oder Reels. `videos.js` und `videos.css`
werden erst geladen, wenn der Tab zum ersten Mal geöffnet wird. Videos sehen nur angemeldete Nutzer.

- **Für dich:** zufällige Reihenfolge, ungesehene Videos zuerst, keine Wiederholung in einer Sitzung. Hochwischen für das
  nächste Video (am Computer: Pfeiltasten). Videos starten stumm (iOS erlaubt nichts anderes), **Tippen** schaltet den Ton
  an oder aus, **Doppeltippen** gibt ein Gefällt mir. Rechts: Profil, ❤️ Gefällt mir, 💬 Kommentare, 🔖 Speichern,
  Teilen (Link `#video=<id>` öffnet genau dieses Video), ⋯ (Melden, eigenes Video löschen, als Admin löschen).
- **Kommentare:** Bottom-Sheet mit Blasen wie im Chat, eine Ebene Antworten. Eigene Kommentare kann man löschen,
  fremde melden. Die Person, die das Video hochgeladen hat, ist als „Ersteller“ markiert.
- **Gespeichert** und **Meine:** Raster mit Vorschaubildern. Gespeichertes ist privat.
- **Hochladen (＋):** aus der Galerie oder direkt mit der Kamera, Beschreibung bis 150 Zeichen.

**Grenzen wegen des Gratis-Plans** (1 GB Speicher für alles, begrenzter Datenverkehr):

| Grenze | Wert | geprüft von |
|---|---|---|
| Länge | 30 Sekunden | App und Datenbank |
| Dateigröße | 15 MB | Bucket und Datenbank |
| Videos pro Person | keine Grenze | |
| alle Videos zusammen | 500 MB (die App zeigt beim Hochladen, wie viel frei ist) | Datenbank |

Vor dem Hochladen verkleinert die App das Video im Browser auf höchstens 720 p (kurze Seite) und etwa 1,2 Mbit/s
(Canvas + MediaRecorder, ohne Build-Schritt). Das dauert ungefähr so lange wie das Video, die App muss dabei offen bleiben.
Ergebnis: H.264/MP4, wo der Browser das kann (Safari, aktuelles Chrome), sonst WebM. Ein 30-Sekunden-Video wird so etwa
4 bis 6 MB groß. Klappt das Verkleinern nicht oder wird die Datei nicht kleiner, wird das Original genommen, wenn es unter
15 MB liegt. Damit der Datenverkehr reicht, lädt die App nur das aktuelle und das nächste Video und speichert jede Datei pro
Gerät im Browser-Cache (`vid-media-v1`, höchstens 40 Videos), sie wird also nur einmal heruntergeladen.

**Moderation:** Im Admin-Bereich gibt es den Tab **Videos** mit Anzahl, Speicherverbrauch, offenen Meldungen und der
Liste (gemeldete zuerst). Dort kann man ein Video ansehen, Meldungen lesen und erledigen, einzelne Kommentare oder das ganze
Video löschen (steht im Protokoll). Sperren geht wie bisher im Tab *Nutzer*: Gesperrte können nichts hochladen, liken,
kommentieren oder melden, aber weiter schauen. Die Übersicht zeigt den Speicher nach Bereichen und warnt ab 800 MB.

**Einrichtung:** `migration-9.sql` im Supabase **SQL Editor** ausführen (kann gefahrlos mehrfach laufen, braucht
`migration-7.sql`). Sie legt die Tabellen `videos`, `video_likes`, `video_saves`, `video_comments`, `video_reports`, die
Funktion `video_feed` und den privaten Bucket `videos` an (15 MB, nur MP4/WebM/MOV und JPEG für Vorschaubilder).

**Nur auf einem echten Gerät prüfbar:** Autoplay und Ton auf dem iPhone, Kamera-Aufnahme, Verkleinern in Safari (iOS 14.5
oder neuer) und das Wischgefühl. Hinweis: iPhones nehmen standardmäßig in HEVC auf. Klappt das Verkleinern auf einem iPhone
nicht und wird das Original (MOV/HEVC) hochgeladen, können manche Android-Geräte es nicht abspielen.

### Links, Folgen und Mitteilungen (`migration-25.sql`)

- **Link einfügen (＋ → Link einfügen):** YouTube (auch Shorts), TikTok (auch Kurzlinks `vm.tiktok.com`, die über die
  Link-Vorschau aufgelöst werden), Instagram (Reels und Beiträge) und Vimeo. Vorschau mit Titel und Bild, optional eine
  Beschreibung. Gespeichert werden nur Plattform, Kennung, Link, Titel und Adresse des Vorschaubilds (nur von den Bild-Servern
  der Plattformen); **es wird nichts heruntergeladen**, Link-Videos belegen keinen Speicher. Jeder Link nur einmal im Feed,
  höchstens 30 Links pro Person und Tag (prüft die Datenbank).
- **Abspielen:** im offiziellen Player der Plattform (YouTube über `youtube-nocookie.com`). Nur das gerade sichtbare Video hat
  einen Player, beim Weiterwischen, Tab-Wechsel oder im Hintergrund wird er entfernt (Akku, Datenverkehr). Start stumm, Tippen
  schaltet den Ton per Player-Befehl um (YouTube, TikTok, Vimeo). Instagram erlaubt keine Steuerung: dort „Hier abspielen“ und
  Bedienung im Player. Unten „Auf YouTube öffnen“ usw.
- **TikTok:** `autoplay=1` startet den TikTok-Player nicht von selbst. Die App schickt nach `onPlayerReady` stumm „play“ (mit
  Wiederholung) und schaltet den Ton erst ein, wenn er läuft. Verweigert der Browser den Ton (iOS), läuft er stumm weiter.
  Verweigert er jeden Start, kommt nichts oder will TikTok in der EU Cookies bestätigt haben (⋯ → „Im TikTok-Player
  bedienen“), bedient man den Player selbst (TikToks Abspiel-Knopf, „Fertig“ führt zurück). Gelöschte/private TikToks zeigen
  einen Hinweis mit Link.
- **Für dich:** ungesehene Videos zuerst, darin beliebte und neue vorn (Likes, Kommentare, Alter, gefolgte Personen, etwas
  Zufall). Gesehenes merkt sich das Gerät; der Feed ist nie leer (danach kommen die schon gesehenen).
- **Folgen:** Plus am Profilbild im Feed, Profil (Tipp auf Name oder Bild) mit Videos, Followern, „Folgt“ und Likes. Bereich
  **Folge ich** zeigt nur Videos von Leuten, denen man folgt (neueste zuerst), sonst Vorschläge. **Ich** zeigt das eigene Profil
  mit *Meine Videos* und *Gespeichert*.
- **Mitteilungen (Glocke oben links):** Likes, Kommentare, Antworten, neue Follower und neue Videos von Gefolgten. Mehrere zum
  selben Video werden zu einer Zeile gebündelt („Dein Video gefällt caro und 2 weiteren“), bis man sie gelesen hat. Rote Zahl
  an der Glocke, an „Folge ich“ (neue Videos) und am **Videos-Tab** (beides zusammen; abgefragt beim Start, beim Zurückkommen
  und alle 3 Minuten, ohne eigenen Live-Kanal). Nach 60 Tagen werden Mitteilungen gelöscht.
- **Push:** eine Push-Mitteilung pro neuer Zeile (also nicht bei jedem weiteren Like). Abschaltbar je Art unter
  *Einstellungen → Mitteilungen → Videos* oder über das Zahnrad in der Glocke. Dafür einmal
  `supabase functions deploy send-push --no-verify-jwt` (neue Version). `migration-25.sql` übernimmt Adresse und Geheimwort
  vom Trigger `messages_push`; ohne eingerichtete Push-Nachrichten gibt es die Mitteilungen nur in der App.
- **Chat ↔ Feed:** *Teilen → In einen Chat senden* schickt das Video als Nachricht; im Chat erscheint eine Karte, ein Tipp öffnet
  es im Videos-Tab. Ein YouTube-/TikTok-/Instagram-/Vimeo-Link in einer Chat-Nachricht hat in der Aktionsleiste „In Videos posten“.
- **Moderation:** Link-Videos lassen sich wie andere melden; der Admin sieht sie im Tab *Videos* mit Vorschaubild und Link zum
  Original und kann sie löschen (das Original auf der Plattform bleibt).
- **Ohne `migration-25.sql`** läuft der Tab wie bisher; Link einfügen und Folgen zeigen einen Hinweis.
- Tests: `node tests/smoke/video-social.mjs`, `node tests/unit/video-links.test.mjs`, `tests/sql/59-video-follow-tests.sql`.

## Spiele

Zwei kleine Spiele: **Tic Tac Toe** und **Vier gewinnt**. `games.js` und `game-rules.js` werden erst geladen, wenn eine
Spiel-Karte im Chat erscheint oder der Tab *Spiele* geöffnet wird.

- **Im Chat:** ＋ links neben dem Eingabefeld → *Spiel* → Spiel wählen. Das Spiel erscheint als Karte im Verlauf.
  Im Privatchat spielt ihr sofort gegeneinander (wer startet, beginnt). In Gruppen spielt die erste Person mit, die auf
  *Mitspielen* tippt. Feld (bzw. Spalte bei Vier gewinnt) antippen ist der eigene Zug. Wer nicht dran ist, kann nichts tippen.
  Am Ende steht Sieg oder Unentschieden da, die Gewinnreihe ist markiert, und beide können *Revanche* starten (die Farben
  wechseln, wer vorher Zweiter war, beginnt). *Aufgeben* (zweimal tippen) zählt als Niederlage, ein wartendes Spiel kann man
  *zurückziehen*. Züge des Gegners kommen live an. Ist man woanders in der App, erscheint „Du bist dran“.
- **Tab *Spiele*:** *Gegen den Computer* in drei Stufen (Leicht, Mittel, Schwer; Tic Tac Toe auf Schwer ist unschlagbar,
  Vier gewinnt rechnet 6 Züge voraus). Wer beginnt, wechselt jede Partie. Diese Ergebnisse zählen nur auf dem Gerät,
  weil der Server sie nicht prüfen kann. *Jemanden herausfordern* startet ein Spiel im Privatchat mit der gewählten Person.
  *Laufende Spiele* zeigt eigene offene Spiele („Du bist dran“ zuerst). Die *Bestenliste* gibt es für alle Chats oder pro
  Chat, für beide Spiele oder einzeln (Sieg 3 Punkte, Unentschieden 1 Punkt).

**Einrichtung:** `migration-13.sql` im Supabase **SQL Editor** ausführen (kann gefahrlos mehrfach laufen, braucht
`migration-7.sql`). Sie legt die Tabelle `games` und die Spalte `messages.game_id` an und schaltet Live-Updates für `games` ein.
Die Datenbank ist die Schiedsrichterin: Spiele und Züge gehen nur über die Funktionen `game_create`, `game_join`, `game_move`,
`game_resign`, `game_rematch`. Sie prüfen, wer dran ist, ob das Feld frei bzw. die Spalte nicht voll ist, und erkennen Sieg
und Unentschieden selbst. Direktes Schreiben in `games` ist gesperrt, Spiel-Karten kann man weder fälschen noch bearbeiten,
nur Mitglieder des Chats sehen das Spiel, gesperrte Konten können nicht spielen, und pro Person sind höchstens 10 offene Spiele
am Tag möglich. Ein neues Spiel der Art „n in einer Reihe“ braucht nur einen Eintrag in `game_spec()` und in `SPECS` (game-rules.js).

Tests: `tests/sql/40-game-tests.sql` (läuft mit `tests/sql/run.sh`, inkl. Schummelversuchen), `node tests/unit/game-rules.test.mjs`
(Regeln und Computer-Gegner) und `node tests/smoke/games.mjs [--shots ordner]`.

### Schach

- **Im Chat:** Über ＋ → *Spiel* → *Schach*. Wer startet, spielt Weiß und beginnt (Privatchat sofort, Gruppe per *Mitspielen*).
  Eigene Figur antippen, dann eines der markierten Zielfelder (Rochade: König, dann Zielfeld oder eigenen Turm). Wer Schwarz spielt, sieht das Brett gedreht. Erreicht ein Bauer
  die letzte Reihe, wählt man Dame, Turm, Läufer oder Springer. Die Karte zeigt den letzten Zug, *Vollbild* öffnet die
  Partie groß mit Zugliste (deutsche Notation) und geschlagenen Figuren. *Remis anbieten* kann der Gegner annehmen oder
  ablehnen; mit dem nächsten Zug verfällt das Angebot. *Aufgeben* und *Revanche* (Farben getauscht) wie bei den anderen Spielen.
- **Regeln:** alle Figurenzüge, Schach, Rochade, en passant, Umwandlung. Ende durch Schachmatt (Sieg, 3 Punkte), Patt,
  dreifache Wiederholung, 50-Züge-Regel, zu wenig Material oder vereinbartes Remis (je 1 Punkt in der Bestenliste).
- **Gegen den Computer** im Tab *Spiele*: Leicht (macht Fehler), Mittel (3 Züge tief), Schwer (bis 6 Züge tief, höchstens
  etwa 2,5 Sekunden). Rechnet in einem Web Worker, damit die App nicht hängt. *Zug zurück* nimmt den eigenen und den
  Computerzug zurück. Die Farbe wechselt jede Partie.

**Einrichtung:** `migration-14.sql` im SQL Editor ausführen (nach `migration-13.sql`, mehrfach ausführbar). Sie erlaubt
`kind = 'chess'`, ergänzt `games` um Rochaderechte, en passant, Zugliste und Remis-Angebot und legt `chess_move` und
`chess_draw` an. `chess_move` prüft jeden Zug in der Datenbank selbst (eigener König darf nie im Schach stehen) und erkennt
das Ende der Partie. Brett in `games.board`: 64 Felder von a8 bis h1, Figuren 1–6 Weiß (Bauer bis König), 7–12 Schwarz.

Dateien: `chess-rules.js` (Regeln, Notation, Computer), `chess-ui.js` (Brett, Karte, Computer-Partie), `chess-ai-worker.js`,
`chess-pieces.js` (Figuren „cburnett“ von Colin M.L. Burnett, Lizenz GPLv2+ / CC BY-SA 3.0, über lichess.org).

Tests: `tests/sql/45-chess-tests.sql`, `tests/sql/chess-random.mjs` (40 Zufallspartien) und `tests/sql/chess-legal-compare.mjs`
(legale Züge in rund 4000 Stellungen, viele mit König im Schach am Brettrand); Datenbank und chess-rules.js müssen genau
übereinstimmen, alles in `tests/sql/run.sh`, `node tests/unit/chess-rules.test.mjs` (Perft-Zählungen,
Sonderregeln, Computer) und `node tests/smoke/chess.mjs [--shots ordner]`.

### Schachuhr und Elo

- **Bedenkzeit:** Nach *Schach* im Start-Dialog (oder beim *Herausfordern*) wählen: Ohne Limit, 3 Min, 3 + 2 (2 Sekunden
  pro Zug dazu), 5 Min oder 10 Min. Die Uhren stehen in der Karte und groß im *Großen Brett*; unter 20 Sekunden wird die
  Uhr rot. Der erste Zug von Weiß kostet keine Zeit, danach läuft immer die Uhr der Person am Zug. *Revanche* behält die Zeit.
- **Kein Schummeln:** Die Datenbank führt die Uhr selbst (Restzeit + Startzeit des Zugs, Server-Zeit). Ein zu später Zug
  zählt nicht mehr, die Partie ist dann auf Zeit verloren. Ist die Zeit des Gegners abgelaufen, meldet die App das automatisch
  (`chess_flag`, die Datenbank prüft), sonst gibt es den Knopf *Zeit abgelaufen melden*. Partien, bei denen niemand mehr
  hinschaut, beendet die Datenbank beim nächsten Laden einer Bestenliste. Kann der Gegner nicht mehr matt setzen (nur König
  oder König + Läufer/Springer), endet Zeitablauf remis.
- **Elo-Rangliste:** Tab *Spiele* → Bestenliste → *Schach*. Alle starten mit 1200, K = 40 in den ersten 10 Partien, danach 32,
  nie unter 100. Gewertet wird jede beendete Partie zwischen zwei Personen (Matt, Remis, Aufgeben, Zeit), nicht gegen den
  Computer. Nach dem Ende zeigt die Karte die Änderung (z. B. *+16*). Die anderen Filter zeigen weiter Punkte (3/1).

**Einrichtung:** `migration-15.sql` im SQL Editor ausführen (nach `migration-14.sql`, mehrfach ausführbar). Neue Spalten in
`games` (`tc_base`, `tc_inc`, `clock_x`, `clock_o`, `turn_started`, `elo_*`), Tabelle `chess_ratings` (nur lesbar), Funktionen
`chess_create`, `chess_flag`, `chess_leaderboard`; `chess_move`, `chess_draw`, `game_resign`, `game_rematch` und
`game_leaderboard` werden um die Uhr ergänzt. Schon fertige Partien werden einmal nachgerechnet. Ohne die Migration läuft
Schach wie vorher (ohne Uhr und Elo). Tests: `tests/sql/46-chess-clock-tests.sql` (in `run.sh`), `node tests/smoke/chess-clock.mjs [--shots ordner]`.

### Imposter (stummer Modus, `migration-28.sql`)

Wortspiel für 3 bis 10 Leute in einer Gruppe, alles wird getippt (kein Ton nötig).

- **Start:** Im Gruppenchat ＋ → *Spiel* → *Imposter* oder Tab *Spiele* → *Imposter starten* (Gruppe wählen). Einstellbar:
  1 bis 3 Runden, 30/45/60/90 Sekunden pro Hinweis, Kategorie (Essen, Tiere, Orte, Schule, Gaming, Sport, Berufe, Zuhause,
  Feste) oder Zufall. Im Chat erscheint eine Karte, dort tippen die anderen *Mitmachen*; ab 3 Leuten *Los geht's*.
- **Ablauf:** Alle sehen ihr Wort auf dem eigenen Bildschirm (verdeckt, bis man tippt), der Imposter nur die Kategorie und
  fängt nie an. Reihum tippt jede Person einen Hinweis (höchstens 80 Zeichen); wer die Zeit verpasst, wird übersprungen.
  Danach 60 Sekunden Abstimmung (umentscheiden geht). Gleichstand oder falsche Person: Imposter gewinnt. Erwischt: 45 Sekunden
  zum Raten (Artikel, Groß/klein und einfache Pluralformen egal). Am Ende werden Wort, Imposter und alle Stimmen gezeigt;
  *Nochmal mit denselben Leuten* startet sofort die nächste Runde.
- **Schutz:** Wort und Imposter stehen in Tabellen, die niemand lesen kann (`imp_secret`, `imp_votes`); jede Person bekommt
  nur ihre eigene Rolle (`imp_role`). Hinweise mit Beleidigungen und Hinweise, die das Wort selbst enthalten, lehnt die
  Datenbank ab. Jeder Hinweis lässt sich melden (Admin-Bereich → Meldungen, als Meldung zur Person mit dem Hinweistext).
  Höchstens ein laufendes Spiel pro Gruppe; nach 30 Minuten ohne Aktion gilt ein Spiel als liegengeblieben.
- **Wertung:** Sieg 3 Punkte (Imposter oder alle anderen). Bestenliste im Tab *Spiele* (Filter *Imposter*) und Kategorie
  *Imposter* in der Rangliste (zählt auch zu *Alle Spiele*).

**Einrichtung:** `migration-28.sql` im SQL Editor ausführen (nach `migration-26.sql`, mehrfach ausführbar). Tests:
`tests/sql/60-imposter-tests.sql` (in `run.sh`), `node tests/smoke/imposter.mjs [--shots ordner]`.

**Seit `migration-33.sql`:**
- **Abstimmen nach jeder Runde:** Runden heißt jetzt *höchstens* 1 bis 5 Runden. Nach jeder Hinweisrunde wird abgestimmt, mit
  Knopf *Überspringen, noch eine Runde*. Eine Person fliegt raus, wenn sie mehr Stimmen hat als jede andere und als
  *Überspringen*; sonst (Überspringen vorn, Gleichstand) geht es weiter, wer nicht abstimmt, überspringt. Die Stimmen jeder
  übersprungenen Runde stehen offen zwischen den Hinweisen (`imp_games.polls`). In der letzten Runde kein Überspringen,
  Gleichstand = Imposter entkommt.
- **Mehr Wörter:** 12 neue Kategorien (Promis, Memes & Internet, Filme & Serien, Länder & Städte, Marken, Musik, Fahrzeuge,
  Kleidung, Hobbys, Süßigkeiten, Natur & Wetter, Fantasy & Märchen) und mehr Wörter in den alten. Bei Namen reicht beim
  Raten der Nachname, und der Nachname im Hinweis verrät das Wort.
- **Eigene Wörter pro Gruppe** (Start-Dialog → *✏️ Eigene Wörter*, Tabelle `imp_custom`, nur über `imp_word_add/list/del`,
  `imp_cat_clear`, `imp_cats`): neue Kategorie oder bestehende ergänzen, ab 3 Wörtern spielbar. Man sieht nur die eigenen
  Wörter; wer ein Wort eingetragen hat, wird bei diesem Wort nie Imposter. Gruppen-Admins können eine Kategorie leeren.
  Grenzen: 2 bis 30 Zeichen, 400 Wörter und 15 neue Kategorien pro Gruppe, 150 Wörter pro Person und Tag, Beleidigungsfilter.
- Tests: `tests/sql/65-imposter-plus-tests.sql`, `node tests/smoke/imposter.mjs` (Abschnitte 6 und 7).

### Schere, Stein, Papier (zu zweit im Chat, `migration-30.sql`)

- **Start:** Im Chat ＋ → *Spiel* → *Schere, Stein, Papier* → *Eine Runde* oder *Best of 3* (wer zuerst 2 Runden gewinnt),
  oder Tab *Spiele* → *Jemanden herausfordern*. Privatchat: sofort los; Gruppe: wer zuerst *Mitspielen* tippt.
- **Ablauf:** Beide tippen geheim ✊ ✋ ✌️. Man sieht nur, dass der andere schon gewählt hat. Haben beide gewählt, deckt die
  Datenbank auf (kurze Schnick-Schnack-Schnuck-Animation, Punktestand, Verlauf). Gleiche Wahl: Runde wird wiederholt,
  nach 15 Runden ohne Entscheidung unentschieden. Aufgeben und Revanche (gleiche Rundenzahl) wie bei den anderen Spielen.
- **Schutz:** Die Wahl steht in `rps_picks`, die niemand lesen kann; nur `rps_pick()` deckt auf, `rps_my_pick()` gibt nur die
  eigene Wahl zurück (nach Neuladen). In `games` stehen nur aufgedeckte Runden (`rps_rounds`) und wer gewählt hat (`rps_ready`).
- **Wertung:** Sieg 3 Punkte, Unentschieden 1 Punkt (Bestenliste, Filter *Schere, Stein, Papier*), in der Rangliste bei
  *Alle Spiele* und als eigene Kategorie (`rank_merge_rps`). Gegen den Computer (Leicht/Mittel/Schwer) nur auf diesem Gerät.
- **Rangliste erweitern:** `rank_board()` ruft seit `migration-30.sql` jede Funktion `public.rank_merge_<name>(res jsonb)` auf.

**Einrichtung:** `migration-30.sql` im SQL Editor ausführen (nach `migration-26.sql`, mehrfach ausführbar; nach erneutem
Ausführen von `migration-13/14/26/28.sql` noch einmal). Tests: `tests/sql/62-rps-tests.sql` (in `run.sh`),
`node tests/smoke/rps.mjs [--shots ordner]`.

### Snake (Solo, `migration-31.sql`)

- **Start:** Tab *Spiele* → *Snake spielen*. Feld 18 × 18, 1 Punkt pro Apfel, mit jedem Apfel etwas schneller (150 ms bis 70 ms pro Schritt).
- **Steuerung:** Wischen auf dem Spielfeld, Pfeil-Knöpfe darunter, Pfeiltasten oder WASD; Leertaste/P oder ⏸ pausiert. Ein Wisch lenkt schon, während der Finger sich bewegt (ab 12 px), bis zu 3 schnelle Richtungswünsche werden der Reihe nach ausgeführt. Kommt eine Kurve, bevor der Kopf sichtbar im nächsten Feld ist, biegt die Schlange noch im aktuellen Feld ab (späte Kurve, `lateTurn`).
  Beim Tab-Wechsel oder wenn die App in den Hintergrund geht, pausiert das Spiel von selbst.
- **Halt vor dem Aufprall:** Würde der nächste Schritt in die Wand oder in den Körper führen, bleibt die Schlange einen Schritt lang stehen (der Kopf gleitet beim Zeichnen erst während eines Schritts in sein Feld, sonst wäre die Runde vorbei, sobald man ihn im Randfeld sieht). Eine Kurve in diesem Moment geht sofort weiter, sonst ist beim nächsten Schritt Schluss.
- **Wertung:** Gespielt wird auf dem Gerät (`snake.js`, `snake.css`). Jede Runde mit Punkten geht per `snake_submit` an die
  Datenbank (grobe Prüfung: höchstens 321 Punkte, mindestens 60 ms pro Punkt, höchstens 30 Runden pro Minute; die Tabelle
  `snake_scores` kann niemand direkt lesen oder schreiben). Bestenliste im Tab *Spiele* (Filter *Snake*, bester Lauf pro Person)
  und Kategorie *Snake* in der Rangliste (bester Lauf heute / Woche / gesamt, über `rank_merge_snake`, das `rank_board` aus
  `migration-30.sql` von selbst aufruft). Zählt nicht zu *Alle Spiele*. Ohne `migration-31.sql` wird der Bestwert nur lokal gemerkt.
- **Tests:** `node tests/unit/snake.test.mjs`, `node tests/smoke/snake.mjs`, `tests/sql/63-snake-tests.sql`.

### Free for All Shooter (3D, allein oder mit Freunden, `migration-45.sql`)

- **Start:** Tab *Spiele* → *Shooter spielen* → *Gegen Computer* oder *Mit Freunden*; im Chat auch über ＋ → *Spiel* → *Shooter*. Für alle sichtbar.
- **Mit Freunden:** Gruppe oder Chat wählen, dort erscheint eine Karte zum Mitmachen. Im Warteraum sucht jeder seine Waffen aus, wer die
  Runde eröffnet hat, stellt die Bots ein und startet. Bis zu 8 Figuren, Nachzügler kommen mitten in der Runde dazu und ersetzen Bots.
  Danach geht es mit denselben Leuten in die nächste Runde. Pause zeigt nur das Menü, das Spiel läuft weiter.
- **Technik mit Freunden:** Die Geräte sind direkt verbunden (WebRTC-Datenkanäle, `ffa-link.js`; STUN/TURN wie bei Videoanrufen). Ein Gerät ist
  Spielleiter und entscheidet Leben, Kills, Kisten, Zone und Bots (`ffa-net.js`); ist es weg oder im Hintergrund, übernimmt ein anderes.
  Treffer meldet das Gerät, das schießt, der Spielleiter prüft nur grob. Supabase bekommt nur Karte, Verbindungsaufbau und Ergebnis
  (`ffa_games`, `ffa_signals`, RPCs `ffa_*`). `ffa-room.js` zeichnet die Karte im Chat.
- **Runde:** 5 Minuten, jeder gegen jeden, Sieger ist, wer die meisten Kills hat. Vor dem Start zwei von vier Waffen, ein Heilmittel und
  1 bis 7 Computer-Gegner (leicht, mittel, schwer) wählen. Absprung aus dem Ballon, Kisten mit Munition und Heilung, Kill = +50 Leben,
  schrumpfende Zone, nach dem Tod 3 s warten, neuer Absprung und 3 s Schutz. Keine Rangliste, die Statistik bleibt auf dem Gerät (`ffa-v1`).
- **Steuerung:** Touch mit Joystick, Wischen zum Zielen und Knöpfen; hochkant gehaltene Handys zeigen das Spiel quer (`.ffa.rot`).
  Am Computer WASD, Maus, Leertaste, 1/2 oder Q, R (laden), H (heilen), Esc. Tab-Wechsel, Hintergrund und Videoanruf halten das Spiel an (allein).
- **Aufbau:** `ffa-rules.js` rechnet das Spiel ohne Grafik (`step`), auf dem Gerät des Spielleiters für alle.
  `ffa-world.js` Karte, Kollision und Wegsuche, `ffa-bots.js` Gegner, `ffa-gfx.js`/`ffa-models.js` Grafik, `ffa-sound.js` erzeugte Töne,
  `ffa.js`/`ffa.css` Menü, Anzeige, Eingabe. Karte, Figuren, Waffen und Töne sind selbst gemacht.
- **Leistung:** Der ganze Shooter samt `vendor/three.js` (three.js 0.188.0, MIT, Lizenz daneben) lädt erst beim Öffnen und steht nicht in der
  Vorab-Liste von `sw.js`. Die Auflösung passt sich an, wenn das Gerät nicht mitkommt. Bilder pro Sekunde lassen sich in den Einstellungen anzeigen.
- **Tests:** `node tests/unit/ffa.test.mjs`, `node tests/smoke/ffa.mjs [--only computer|handy|ipad] [--shots ordner [--scharf]]`,
  `node tests/smoke/ffa-net.mjs [--shots ordner]` (drei Browser, echte Verbindungen), `tests/sql/79-shooter-tests.sql` (in `run.sh`).
- **Einrichtung:** `migration-45.sql` im SQL Editor ausführen (mehrfach ausführbar). Ohne sie geht nur *Gegen Computer*.

### Vollbild für alle Spiele

- **Im Chat:** Jede Spiel-Karte (Tic Tac Toe, Vier gewinnt, Schach, Schere Stein Papier, Imposter) hat den Knopf *Vollbild*.
  Er öffnet das Spiel bildschirmfüllend mit großem Brett bzw. großen Knöpfen; man spielt dort weiter, alles aktualisiert sich live.
  Schließen mit ✕ oder Esc (`games.js` `fullBtn`/`openFull`/`openBig`, CSS `.gm-fullbox`).
- **Tab *Spiele*:** Gegen den Computer und Snake gibt es oben rechts einen Vollbild-Knopf: Kopfzeile und Tab-Leiste verschwinden,
  das Spielfeld wird größer. Nochmal tippen, Esc, *Zurück* oder Tab-Wechsel beendet es (`setFs`, CSS `#games.gm-fs`).
- **Tests:** Abschnitt 4b in `node tests/smoke/games.mjs`, dazu Prüfungen in `rps.mjs`, `imposter.mjs`, `snake.mjs`.

### Einführungs-Touren („Neu in der App“, `migration-29.sql`)

Kurze Einführung, die jede Person nach dem Öffnen der App **einmal** sieht: Karten mit Text und Bild, die Schritt für Schritt
durch eine neue Funktion führen und dabei die echten Knöpfe markieren (Spotlight). Tippen aufs markierte Feld oder *Weiter*
geht zum nächsten Schritt, *Zurück* und *Überspringen* gehen immer. Kommt erst nach der Zustimmung zu den Rechtstexten und
nach offenen Fragen vom Admin, nie während eines Anrufs; kommt so etwas während der Tour dazu, pausiert sie.
Unter *Einstellungen → Einführungen* lässt sich jede Tour nochmal ansehen.

- **Videos per Link** (`tour-videos.js`): Ankündigung → Videos-Tab → ＋ → *Link einfügen* → Feld → *Posten* →
  Für dich / Folge ich / Ich → Folgen und Teilen → Ton → Mitteilungen.
- **Imposter** (`tour-imposter.js`, Bilder in `tour-imposter.css`, nach der Video-Tour): Ankündigung → Regeln → Spiele-Tab →
  *Imposter starten* → Gruppe → Einstellungen → *Spiel starten* (nur gezeigt, es wird kein Spiel angelegt) → Einladung.
  Ohne Gruppe mit 3 Leuten ein Hinweis statt Gruppenwahl. Kommt nicht, solange man selbst gerade spielt.
- **Free for All Shooter** (`tour-shooter.js`, `tour-shooter.css`): Erklärvideo aus kurzen echten Spielszenen ohne Ton (`media-ffa/`, zusammen
  knapp 900 KB, geladen erst mit ihrem Schritt), zum Schluss ist *Shooter spielen* markiert. Auch im Menü des Shooters unter *Einführung ansehen*.
- **Eigene Tour:** neue Datei mit `registerTour({ id, title, order, steps })` (Aufbau oben in `tour.js`), in `app.js` bei
  `TOUR_FILES` eintragen und in `sw.js` aufnehmen. Neue Version einer Tour = neue `id`.
- **Gesehen:** `tour_seen` (nur über `tour_seen_list()` / `tour_seen_mark()`), damit die Tour auf allen Geräten nur einmal kommt.
  Ohne Migration merkt sich jedes Gerät das selbst.

**Einrichtung:** `migration-29.sql` im SQL Editor ausführen (mehrfach ausführbar). Tests: `tests/sql/61-tour-tests.sql`
(in `run.sh`), `node tests/smoke/tour.mjs [--shots ordner]`, `node tests/smoke/tour-imposter.mjs [--shots ordner]`,
`node tests/smoke/tour-shooter.mjs [--shots ordner]`.

## Videoanrufe

Im Privatchat und in Gruppen: Kamera-Knopf oben im Chat. Bild (und auf Wunsch Ton) gehen **direkt von Gerät zu Gerät** (WebRTC),
nicht über Supabase. Supabase vermittelt nur den Verbindungsaufbau (kleine Nachrichten, nur an die angesprochene Person).
Speicher und Datenverkehr im Gratisplan werden dadurch praktisch nicht belastet.

- **Klingeln:** Vollbild mit Annehmen/Ablehnen, Klingelton und Vibration (wenn das Gerät es erlaubt), 60 Sekunden lang.
  Bei geschlossener App kommt eine Push-Mitteilung („… ruft dich an“), ein Tipp öffnet den Chat; dort steht der Anruf als Karte.
- **Ton:** Der Anruf startet nur mit Kamera, das Mikrofon ist aus. Mit dem Mikrofon-Knopf schaltet man den Ton zu (ohne neuen
  Verbindungsaufbau). Die anderen sehen ein durchgestrichenes Mikrofon, solange der Ton aus ist.
- **Im Anruf:** Kamera an/aus, Mikrofon an/aus, Kamera wechseln (vorne/hinten, wenn das Gerät zwei hat), Auflegen, Verkleinern
  (Anruf läuft weiter, die grüne Leiste über dem Chat führt zurück).
- **Gruppen:** standardmäßig höchstens 4 Personen gleichzeitig, einstellbar von 2 bis 8 (siehe unten). Wer später kommt, tritt
  über die Leiste „Videoanruf läuft · Beitreten“ oder die Karte im Chat bei. Ist der Anruf voll, steht dort „Voll“.
- **Mehr als 4 Personen:** Admin-Bereich → Übersicht → „Videoanrufe“ (braucht `migration-17.sql`), oder per SQL
  `update public.call_settings set max_people = 6;`. Jedes Gerät schickt sein Bild an alle anderen, bei 8 Personen also 7 Videos
  gleichzeitig. Die App senkt die Qualität automatisch (ab 3 anderen weniger Datenrate, ab 4 anderen halbe Auflösung und
  15 Bilder/s, ab 6 anderen 12 Bilder/s) und passt sie zusätzlich je Verbindung an Netz, Gerät und Kachelgröße an (siehe „Leistung“). Erfahrungswert: bis 4 flüssig, 5–6 auf neueren Handys mit gutem WLAN meist gut,
  7–8 ruckelt auf älteren Handys und im Mobilfunk oft, der Akku wird warm. Ab 5 Personen zeigt der Anruf einen Hinweis.
- **Im Chat:** jeder Anruf ist eine Karte: „Videoanruf läuft“, „Verpasster Videoanruf“, „Nicht angenommen“ oder die Dauer,
  mit „Zurückrufen“.
- **Regeln (Datenbank):** Nur Mitglieder sehen Anrufe, können anrufen, beitreten und Verbindungsdaten schicken. Gesperrte Konten
  können nichts davon; wer gesperrt wird oder die Gruppe verlässt, fliegt beim nächsten Lebenszeichen raus. Abgestürzte Geräte
  gelten nach 35 Sekunden ohne Lebenszeichen als aufgelegt. Unbeantwortete Anrufe enden nach spätestens 90 Sekunden.
- **iPhone/iPad:** Die App muss offen und der Bildschirm an bleiben (die App hält ihn an, solange es geht). Wird gesperrt oder
  die App gewechselt, stoppt iOS die Kamera. Ein echtes Klingeln wie bei FaceTime bei geschlossener App ist für Web-Apps nicht
  möglich, nur die Push-Mitteilung.

**Einrichtung:**

1. `migration-16.sql` im SQL Editor ausführen (nach `migration-15.sql`, mehrfach ausführbar). Legt `calls`, `call_participants`,
   `call_signals`, die Spalte `messages.call_id` und die Funktionen `call_start/join/decline/leave/heartbeat/signal` an.
2. Push-Mitteilung für Anrufe: `supabase functions deploy send-push --no-verify-jwt` (neue Version). Ohne das kommt die normale
   Mitteilung „📹 Videoanruf“.
3. **TURN (empfohlen):** Ohne TURN scheitert etwa jeder fünfte bis zehnte Anruf in strengen Netzen (Schul-WLAN, manche
   Mobilfunknetze). Kostenlos bei Cloudflare (1.000 GB im Monat frei):
   - Cloudflare-Konto anlegen, im Dashboard **Realtime → TURN Server → Create** (Name z. B. „chat“). Angezeigt werden
     eine **ID** und ein geheimer **Token** (der Token wird nur einmal gezeigt, gleich kopieren).
   - In Supabase unter **Edge Functions → Secrets** eintragen: `TURN_KEY_ID` = die ID, `TURN_KEY_API_TOKEN` = der Token.
   - `supabase functions deploy turn-credentials --no-verify-jwt` (die Funktion prüft die Anmeldung selbst).
   Die App holt sich die Zugangsdaten dann selbst. Ist die Funktion nicht eingerichtet, benutzt sie nur STUN aus `config.js`
   (`ICE_SERVERS`, `TURN_FUNCTION`). Andere TURN-Anbieter mit festen Zugangsdaten kann man direkt in `ICE_SERVERS` eintragen.

Tests: `tests/sql/47-call-tests.sql` und `48-call-settings-tests.sql` (in `run.sh`) und `node tests/smoke/calls.mjs` (echte Verbindungen zwischen zwei und drei
Browser-Seiten mit Test-Kamera).

## Umfragen, Sprachnachrichten, Medien, Erwähnungen

- **Umfragen (nur in Gruppen):** Kamera-Symbol → *Umfrage*. Frage, 2 bis 10 Antworten, auf Wunsch *Mehrere Antworten erlauben*.
  Antippen stimmt ab, nochmal antippen zieht die Stimme zurück, eine andere Antwort wechselt sie. Zahlen und Balken ändern sich bei
  allen sofort. *„N Personen haben abgestimmt“* zeigt, wer was gewählt hat (Stimmen sind nicht geheim). Wer die Umfrage erstellt hat
  und Gruppen-Admins können sie *beenden*, *wieder öffnen* und löschen. In Chatliste, Push und Suche erscheint sie als „📊 Frage“.
- **Sprachnachrichten:** eigener Player mit Wellenform. Tippen oder Wischen über die Wellenform spult, der Knopf rechts schaltet das
  Tempo 1× → 1,5× → 2× (gilt für alle Sprachnachrichten und wird gemerkt). Es läuft immer nur eine; direkt folgende Sprachnachrichten
  spielen automatisch weiter. Die Wellenform und die Dauer misst die App schon beim Aufnehmen (die Aufnahmeleiste zeigt den Pegel live)
  und speichert sie mit der Nachricht. Zum Anzeigen wird deshalb nichts heruntergeladen, erst beim Abspielen. Ältere Sprachnachrichten
  zeigen ein gleichmäßiges Ersatzmuster.
- **Geteilte Medien:** Bild-Symbol im Chat-Kopf oder ⓘ → *Medien, Links und Sprachnachrichten*. Reiter *Fotos* (nach Monaten, auch alle
  Fotos aus Nachrichten mit mehreren Fotos; Antippen öffnet das Vollbild, wischen oder Pfeiltasten blättern, nach unten wischen schließt,
  *Im Chat zeigen*, *Weiterleiten*), *Links* (alle Links aus Nachrichten, mit Titel aus der Link-Vorschau) und *Sprachnachrichten*.
  Geladen wird seitenweise, Bilder erst wenn sie sichtbar werden. `media.js` wird erst beim ersten Öffnen geladen.
- **Wischen zum Antworten:** Auf Handy und iPad eine Nachricht nach rechts ziehen, bis der Pfeil kräftig wird, dann loslassen.
  Am linken Bildschirmrand bleibt die Zurück-Geste von iOS frei.
- **Weiterleiten:** Nachricht antippen → Pfeil-Symbol. Bis zu 5 Chats auf einmal, mit Suche. Die Nachricht erscheint dort als neue
  Nachricht mit „Weitergeleitet“. Fotos und Sprachnachrichten werden dafür im Speicher in den Ordner des Ziel-Chats kopiert (die
  Speicher-Regeln erlauben Zugriff nur pro Chat); das belegt zusätzlichen Platz. Umfragen lassen sich nicht weiterleiten.
- **@-Erwähnungen (Gruppen):** `@` tippen zeigt die Mitglieder, Antippen (oder Enter/Tab) fügt den Namen ein. Erwähnte Namen sind
  hervorgehoben, Antippen öffnet das Profil. Nachrichten, die dich erwähnen, haben einen farbigen Rand, und in der Chatliste steht ein
  **@** neben der Zahl ungelesener Nachrichten. Push-Nachrichten lauten dann „bob hat dich in Klasse 8b erwähnt“.
- **Gesperrte Konten** können nicht abstimmen, keine Umfrage erstellen und nichts weiterleiten (die Datenbank prüft das, siehe
  `block_banned_writes`).

**Einrichtung:** `migration-11.sql` einmal im Supabase **SQL Editor** ausführen (kann gefahrlos mehrfach laufen, braucht `migration-7.sql`).
Sie legt die Tabellen `polls` und `poll_votes` (nur über die Funktionen `create_poll`, `vote_poll`, `close_poll`, `delete_poll`
beschreibbar), die Spalten `messages.media_duration`, `messages.waveform` und `messages.forwarded` und einen Index für die Medien an.
Ohne die Migration läuft die App weiter: Umfragen melden „noch nicht eingerichtet“, Sprachnachrichten werden ohne Wellenform gesendet,
Weiterleiten funktioniert ohne Etikett. Für den Erwähnungs-Push die Function neu ausliefern:
`supabase functions deploy send-push --no-verify-jwt` (ohne das kommt weiter der normale Push).

Tests: `tests/sql/run.sh` (enthält `tests/sql/50-umfragen-tests.sql`) und `node tests/smoke/extras.mjs [--shots <ordner>]`.

**Nur auf einem echten Gerät prüfbar:** Wischen mit dem Finger und die iOS-Zurück-Geste daneben, Vibration beim Wischen (iPhone
vibriert im Browser nicht, Android schon), Aufnahme mit dem echten Mikrofon auf iPhone/iPad (Pegel und Wellenform), Abspieltempo und
Sperrbildschirm-Steuerung in Safari, die Tastatur zusammen mit der @-Vorschlagsliste, Push-Nachricht bei Erwähnung.

## Dateien und Videos im Chat (`migration-43.sql`)

Im ＋-Menü des Chats gibt es neben „Fotos“ jetzt **Video** und **Datei** (auch per Einfügen oder Ziehen auf den Chat).
Pro Nachricht geht ein Video oder eine Datei, mit Text darunter.

- **Videos** bekommen ein Vorschaubild (JPEG) und ihre Dauer. Ist ein Video größer als 12 MB (und höchstens 5 Minuten
  lang), verkleinert die App es vor dem Senden im Browser (lange Seite 960 px, Bitrate passend für ~18 MB, MP4 wo der
  Browser es kann, sonst WebM). Das dauert so lange wie das Video; der Fortschritt steht im Entwurf und in der Nachricht.
  Höchstens 25 MB nach dem Verkleinern.
- **Dateien** bis 25 MB. Programme und Webseiten-Dateien (.exe, .apk, .html, .svg …) gehen nicht. PDF und Text öffnen
  sich im Browser, alles andere wird als `application/octet-stream` hochgeladen und nur heruntergeladen.
- **Speicher (Free-Plan 1 GB):** Videos und Dateien zählen je Person höchstens 150 MB; neue gibt es nur, solange der
  ganze Speicher unter 900 MB liegt (Fotos und Sprachnachrichten gehen immer). Regel `chat_media_quota` auf
  `storage.objects`, Stand über `chat_media_usage()`. Löschen einer Nachricht gibt den Platz frei.
- Speicherort `chat-media/<raum>/v-<zufall>.<endung>` (+ `-poster.jpg`) bzw. `f-<zufall>.<endung>`;
  `messages.media`: Video `[{p,w,h,d,s},{p,k:'poster'}]`, Datei `[{p,n,s,m}]`. Weiterleiten behält `v-`/`f-`.
- Push zeigt „🎬 Video“ bzw. „📎 Dateiname“, sobald `send-push` neu hochgeladen ist.
- **Hochladen mit Fortschritt:** Videos und Dateien gehen per `XMLHttpRequest` direkt an die Storage-API; die Nachricht
  zeigt „Wird hochgeladen… N %“, „Verwerfen“ bricht das Hochladen ab und räumt auf.
- **Schutz (`migration-44.sql`):** Regel `chat_media_guard` auf `storage.objects`: kein Hochladen in `chat-media` für
  gesperrte Konten, in Privatchats mit Blockieren (egal wer wen) und solange eine Chat-Anfrage offen ist.
  Meldungen von Video-/Datei-Nachrichten ohne Text zeigen „🎬 Video“ bzw. „📎 Datei: Name“.
- **Medien-Übersicht:** eigener Reiter „Videos & Dateien“.

Dateien: `files.js` (Auswahl, Verkleinern, Hochladen, Anzeige). Tests: `tests/sql/77-files-tests.sql` und `78-upload-guard-tests.sql` (in `run.sh`),
`node tests/smoke/files.mjs [--shots ordner]`.

## Status (entfernt)

Die Status-Funktion wie bei WhatsApp (`migration-37.sql`) ist wieder aus der App entfernt: keine Leiste in der Chatliste,
kein `status.js`/`status.css`, kein stündliches `status_cleanup()` mehr. Alte Nachrichten mit Antwort auf einen Status
(`messages.status_ref`) zeigen ihr Zitat weiter an. In der Datenbank bleiben die Tabellen `status_posts`/`status_views`,
die RPCs, `privacy_settings.status_policy` und der Speicher `status` stehen (keine Migration wird gelöscht);
`migration-43.sql` leert nur die Tabellen. Die Fotos im Speicher `status` löscht man einmal von Hand im Supabase-Dashboard
(Storage → status → Empty bucket), weil die Datenbank keine Speicherdateien löschen darf. `tests/sql/71-status-tests.sql`
prüft die Datenbank-Seite weiter.

## Chat-Anfragen, Blockieren, Stummschalten (`migration-24.sql`)

Bei vielen Nutzern kann nicht mehr jede Person jede andere einfach anschreiben:

- **Chat-Anfragen:** Wer jemandem zum ersten Mal privat schreibt und kein Kontakt ist, schickt eine Anfrage. Kontakt heißt:
  schon ein Privatchat oder eine gemeinsame **private** Gruppe (öffentliche Gruppen wie „Allgemein“ zählen nicht).
  Bis zum Annehmen gehen höchstens 5 Textnachrichten (keine Fotos, Sprachnachrichten, Spiele, Anrufe). Die angefragte
  Person ist noch kein Mitglied: kein Push, kein Ton, kein Zähler im Tab, nur der Eintrag „Chat-Anfragen“ oben in der
  Chatliste. Annehmen macht einen normalen Chat daraus. Ablehnen löscht den Chat; 30 Tage keine neue Anfrage derselben
  Person. Höchstens 10 neue Anfragen pro Person und Tag. Wer selbst anfragt, kann die Anfrage zurückziehen.
  Schreibt die angefragte Person zurück (Profil → Nachricht schreiben), gilt die Anfrage als angenommen.
  Bestehende Privatchats bleiben unverändert.
- **Wer darf mich anschreiben?** (Einstellungen → Privatsphäre): Alle (über Anfrage), Kontakte, Niemand. Bestehende Chats bleiben.
- **Blockieren** (Profil, Info eines Privatchats, oder direkt bei einer Anfrage): keine Nachrichten (auch nicht im alten
  Privatchat), keine Anfragen, nicht zu Gruppen hinzufügen, kein Online-Status. Liste mit Entsperren unter
  Einstellungen → Privatsphäre → Blockierte Personen.
- **Stumm schalten** (Info eines Chats): kein Push, kein Ton, grauer Zähler, zählt nicht im Tab mit. @-Erwähnungen und Anrufe kommen trotzdem.
- Site-Admins dürfen immer direkt schreiben und können nicht blockiert werden. Alles wird in der Datenbank erzwungen.

Einrichten: `migration-24.sql` im SQL Editor ausführen. Damit stumme Chats keinen Push mehr bekommen, zusätzlich
`supabase functions deploy send-push --no-verify-jwt` (ohne das kommt der Push in stummen Chats weiter, alles andere geht).
Test: `node tests/smoke/privacy.mjs`, `tests/sql/56-privacy-tests.sql`.

## Aussehen

Modernes, helles Design (System-Schrift, keine externen Schriften). Unter *Einstellungen → Aussehen* gibt es:
- **Design:** *System* (Standard, folgt dem Gerät), *Hell* oder *Dunkel*.
- **Akzentfarbe:** Violett (Standard), Blau, Grün, Rosa, Orange oder **Gold**. Gold bringt das frühere goldene Farbschema mit
  warmen Flächen und Serifenschrift zurück.

Beides wird auf dem Gerät gespeichert (`localStorage`). Auf dem Handy sind Chatliste und Chat getrennte Ansichten; der
Zurück-Wisch von iOS führt aus dem Chat zurück zur Liste. Ab 760 px Breite stehen beide nebeneinander. Die Farben und Größen
stehen als CSS-Variablen ganz oben in `style.css`.

## Leistung

- **Start:** `supabase-js` liegt als eine Datei in `vendor/supabase.js` (vorher eine Kette von rund 9 Dateien von jsDelivr).
  `index.html` lädt alle Start-Module gleichzeitig (`modulepreload`). Profil, Chatliste, Zustimmung und Admin-Status werden
  gleichzeitig geladen; die Chatliste kommt mit `migration-19.sql` in **einer** Abfrage (`my_chat_list()`), ohne die Migration
  wie bisher in vier. Wer schon angemeldet war, sieht die Chatliste vom letzten Mal sofort (auf dem Gerät gemerkt, beim Abmelden
  gelöscht), sie wird im Hintergrund aufgefrischt. Anrufe (`calls.js`) werden erst geladen, wenn die Liste steht.
- **Chat:** Live-Nachrichten werden pro Bild gesammelt eingefügt, ältere Nachrichten beim Hochscrollen oben angefügt statt die
  ganze Liste neu zu bauen, die Chatliste höchstens einmal pro Bild gezeichnet.
- **Fotos:** Signierte Links werden auf dem Gerät gemerkt (gleicher Link = Browser-Zwischenspeicher). Der Service Worker
  speichert Chat-Fotos nach dem ersten Laden (höchstens 400, die ältesten fliegen raus): spart Ladezeit und Supabase-Datenvolumen.
  App-Dateien: Netz zuerst, bei langsamem Netz nach 3 s der gespeicherte Stand.
- **Videoanrufe:** Kamera, TURN-Daten (vorab geholt und gemerkt) und Beitreten laufen gleichzeitig; ein Transportweg für Bild
  und Ton, erste Verbindungsdaten nach 30 ms. Die Qualität passt sich je Verbindung an (Personenzahl, Kachelgröße beim anderen,
  Messung von Paketverlust, Bandbreite und CPU alle 3 s), Ton hat Vorrang. Verkleinerter Anruf oder App im Hintergrund: die
  anderen schicken kein Bild. H.264 wird bevorzugt, wenn das Gerät es in Hardware kann. Bei Netzwechsel oder Abbruch verbindet
  die App nach 3 s neu (ICE-Neustart, bis zu 4 Versuche). Die Anzeige baut laufende Videos nicht mehr neu auf.
  Simulcast bringt hier nichts: Es hilft nur mit einem Server, der die Videos verteilt (SFU); die App verbindet Geräte direkt.
- **Messen:** `node tests/perf/perf.mjs` (Start, Chat, Live-Nachrichten; simuliertes Handy) und `node tests/perf/calls-perf.mjs`
  (Anrufe). Mit `--root <ordner>` lässt sich eine ältere Fassung gleich messen (Vorher/Nachher).

## Hinweise
- Bilder werden vor dem Hochladen verkleinert (max. 1600 px), Sprachnachrichten dauern höchstens 2 Minuten.
- Der Speicher im kostenlosen Supabase-Plan ist 1 GB.
- Reaktionen: Nachricht antippen → ☺ → Schnellleiste oder ＋ für alle Emojis (Suche z. B. „herz“). Wer womit reagiert hat, zeigt langes Drücken auf den Chip (Touch), Rechtsklick oder Klick auf die Zahl (Maus). Die Emoji-Liste steht in `emoji.js`.
- Einladungslink: Gruppe öffnen → ⓘ → *Link erzeugen und kopieren* (nur für Admins).

## Rangliste

Der Tab **Rangliste** (ganz rechts) zeigt für **Heute**, **Woche** und **Gesamt** (deutsche Zeit, Woche ab Montag 0 Uhr)
oben die **Sieger** jeder Kategorie, dann **Video des Tages / der Woche / All-Time** (meiste Likes im Zeitraum, Tippen
öffnet das Video) und je Kategorie die ganze Rangliste mit Medaillen, Gleichstand (gleicher Platz), der eigenen Zeile und
„Alle Mitglieder anzeigen“ (auch wer noch nichts hat). Kategorien: Nachrichten, Anrufminuten, Likes erhalten, Neue
Follower (sobald es `public.follows` gibt), Alle Spiele, Tic Tac Toe, Vier gewinnt, Schach (Sieg 3, Remis 1 Punkt) und
Schach-Elo (Gesamt = Elo-Zahl, Heute/Woche = Elo-Plus/-Minus). Gesperrte Konten erscheinen nicht.

`rank.js`/`rank.css` werden erst beim Öffnen geladen. Alles kommt aus **einer** Abfrage `rank_board()`; der Server rechnet
höchstens einmal pro Minute (Merker `rank_cache`), die App merkt sich das Ergebnis ebenfalls eine Minute und zeigt beim
Öffnen sofort den letzten Stand. Anrufminuten kommen aus den Zeiten, die `migration-16.sql` schon speichert.

**Einrichten:** `migration-26.sql` im SQL Editor ausführen (braucht migration-9 und 13–16). **Neue Kategorie:** in
`rank_compute()` eine Zeile in `meta` und eine Abfrage in `r` ergänzen, die App zeigt sie ohne Änderung an.
Tests: `tests/sql/58-rank-tests.sql` (in `run.sh`), `node tests/smoke/rank.mjs [--shots ordner]`.

### Wochensieger-Belohnungen (`migration-32.sql`)

Ist eine Woche vorbei (Montag 0 Uhr, deutsche Zeit), wertet die Datenbank sie beim ersten Öffnen der App **einmal genau**
aus (`rank_week_settle`, Ergebnis in `rank_week_wins`): In jeder Ranglisten-Kategorie (auch jedes Spiel, Snake, Schach-Elo,
alles, was über `rank_merge_*` dazukommt) und beim **Video der Woche** ist Wochensieger, wer vorne lag; bei Gleichstand alle
Ersten. Gezählt wird nur die Woche selbst (`rank_compute_at(Wochenende, Wochenanfang)`: Woche minus „seit Wochenende“).
Beim ersten Ausführen werden die letzten bis zu 12 Wochen rückwirkend ausgewertet.

- **Krone 👑** am Profilbild, überall in der App, eine Woche lang (bis zum nächsten Montag). `rank_crowns()` beim Start,
  danach höchstens stündlich und zum Wochenwechsel, gemerkt in localStorage `crowns-v1`; gezeichnet in `app.js avatar()`.
- **„Du bist Wochensieger!“** einmal pro Woche (localStorage `crown-cheer:<id>`), erst wenn Fragen/Touren durch sind.
- **Abzeichen** im Profil mit Zähler („3× Nachrichten · Wochensieger“), für immer (`profile_awards(user)`).
- **Profil-Banner:** wer mindestens einmal Wochensieger war, gestaltet es dauerhaft: 12 Vorlagen, zwei eigene Farben,
  Richtung, Emoji-Muster, optional eigenes Bild (3:1 zugeschnitten, höchstens 960 × 320 JPEG, meist unter 80 KB, im Ordner
  `avatars/<id>/banner-<zeit>.jpg`, altes Bild wird gelöscht). `set_banner(p)`; der Admin kann es im Admin-Bereich löschen
  (`admin_clear_banner`).
- **Rangliste → Woche:** zusätzlich „Sieger letzte Woche“ mit Wert je Kategorie.

`awards.js`/`awards.css` werden erst geladen, wenn ein Profil aufgeht. Ohne `migration-32.sql` bleibt alles wie vorher.
Tests: `tests/sql/64-awards-tests.sql` (in `run.sh`), `node tests/smoke/awards.mjs [--shots ordner]`.

### Flammen 🔥 in Privatchats (`migration-35.sql`)

Wie bei Snapchat: Ein Tag zählt, wenn **beide** an diesem Tag (deutsche Zeit) mindestens eine Nachricht in den Privatchat
geschrieben haben (alles zählt: Text, Foto, Sprachnachricht, Sound, Spiel, Anruf). Die Flamme zählt die Tage hintereinander;
fehlt ein ganzer Tag, beginnt sie wieder bei 0. Gruppen haben keine Flammen, blockierte Personen auch nicht.

- Ab **3 Tagen** steht `12🔥` in der Chatliste (neben der Uhrzeit) und im Chat-Kopf; Tippen im Chat-Kopf erklärt sie.
- **⌛** daneben, solange heute noch jemand fehlt (die Erklärung sagt, wer). Ab **100 Tagen** zusätzlich 💯.
- Datenbank: ein Trigger trägt pro Person, Privatchat und Tag eine kleine Zeile in `streak_days` ein (nicht direkt lesbar);
  `my_streaks()` liefert `{day, s: {Chat: [Tage bis gestern, heute 1=ich|2=andere|3=beide]}}` nur für Chats ab 2 Tagen.
  Beim ersten Ausführen werden alle bisherigen Privatnachrichten nachgetragen.
- App: `streaks.js`, eine Abfrage beim Start, nach Standby (höchstens alle 5 Minuten) und am neuen Tag, gemerkt in
  localStorage `streaks-v1`. Eigene und live ankommende Nachrichten rechnet die App selbst dazu.

Ohne `migration-35.sql` bleibt alles wie vorher.
Tests: `tests/sql/70-streak-tests.sql` (in `run.sh`), `node tests/smoke/streaks.mjs [--shots ordner]`.

### Belohnungen einstellen, Banner in der Chatliste (`migration-34.sql`)

- **Einstellungen → 🏆 Meine Belohnungen** (auch im eigenen Profil): Banner ändern, Banner in der Chatliste an/aus,
  Krone am Profilbild an/aus, ein **Lieblings-Abzeichen** neben dem Namen, einzelne Abzeichen im Profil ausblenden.
  Gespeichert in `award_prefs` über `set_award_prefs(p)`; `profile_awards` und `rank_crowns` beachten es
  (eigene Siege kommen in `rank_crowns().me`, damit der Glückwunsch auch mit ausgeschalteter Krone kommt).
- **Banner in Zeilen:** das Banner der anderen Person liegt abgedunkelt hinter ihrer Zeile in der Chatliste (Privatchats),
  hinter der eigenen Zeile unten links und in der Mitgliederliste von Gruppen. Lieblings-Abzeichen in Chatliste,
  Chat-Kopf, Profil und Mitgliederliste. Daten: `profile_decor()` zusammen mit den Kronen (Start, stündlich, nach
  eigenen Änderungen), localStorage `decor-v1`. Ohne `migration-34.sql` bleibt alles wie vorher.
Tests: `tests/sql/66-award-prefs-tests.sql`, `node tests/smoke/award-prefs.mjs [--shots ordner]`.

## Anzeigename und Benutzername (`migration-36.sql`)

Der **Anzeigename** (`profiles.username`, den alle sehen, erwähnen und suchen) darf Emoji, Leerzeichen, Umlaute und
Sonderzeichen enthalten: 2 bis 24 Zeichen, ein Emoji zählt als eins (auch 👨‍👩‍👧 oder 👍🏽). Nicht erlaubt sind nur `@`
(Erwähnungen) und unsichtbare Steuer- oder Richtungszeichen; mehrere Leerzeichen werden zu einem. Er bleibt eindeutig
(ohne Groß-/Kleinschreibung) und ist einmal alle 24 Stunden änderbar. Regeln: `display_name_clean()` in SQL,
`cleanName()` in `extras.js`.

Angemeldet wird mit dem getrennten **Benutzernamen** (Tabelle `login_names`, strenge Regeln wie früher: 3 bis 20 Zeichen,
`A-Z a-z 0-9 _ . -`). Jedes bestehende Konto bekommt dabei seinen jetzigen Namen, das Anmelden ändert sich also für
niemanden. Neue Konten bekommen den Namen aus der Registrierung (der zugleich der erste Anzeigename ist,
`login_name_free()`). Sehen kann ihn nur die Person selbst (Einstellungen → Konto → Benutzername, dort auch änderbar,
einmal alle 24 Stunden) und der Site-Admin (Nutzerdetail, „Passwort zurücksetzen“ zeigt ihn zum Weitergeben).
`login_email`, `reset_password_with_code` und `admin_reset_password` suchen jetzt in `login_names`.

@-Erwähnungen erkennen Namen mit Leerzeichen und Emoji („@Max 🔥 Mustermann“), die Vorschläge suchen auch nach einem
Leerzeichen weiter. Profilbild- und Gruppenbild-Buchstabe zeigen ein ganzes Emoji.

**Einrichten:** `migration-36.sql` im SQL Editor ausführen. Für Push bei Erwähnungen von Namen mit Umlaut am Ende
optional `supabase functions deploy send-push --no-verify-jwt` (die alte Version erkennt die übrigen Erwähnungen auch).
Ohne die Migration gelten in der App die alten Regeln.
Tests: `tests/sql/68-display-name-tests.sql` (in `run.sh`), `node tests/smoke/names.mjs [--shots ordner]`.

## Schrift: Text in der eigenen Handschrift (`migration-38.sql`)

Tab „Schrift“ (unten rechts). Wie Conwrite: Jeder nimmt seine eigene Handschrift auf, danach setzt die App jeden getippten Text damit.

- **Meine Handschrift:** Jedes Zeichen 3, 4 oder 5 Mal schreiben (je ein Kästchen mit Hilfslinien), mit Finger oder Apple Pencil.
  Reihenfolge: Kleinbuchstaben, Großbuchstaben, Umlaute/ß, Ziffern, Satzzeichen, Buchstabenpaare (en, er, ch, ei …).
  Gespeichert werden die Striche mit Druck und Zeit (Finger/Maus: Druck aus dem Tempo). Mit Stift wird die Hand ignoriert.
  Umlaute ohne eigene Aufnahme entstehen aus a/o/u mit zwei Punkten, ß notfalls als ss, fehlende Zeichen nennt die Vorschau.
- **Schreiben:** Text eintippen, Vorlage (liniert, liniert mit Rand, kariert, Punkte, blanko), A4/A5/Letter, hoch/quer,
  Zeilenabstand, Papierfarbe, Tinte, Stiftdicke, Größe, Unruhe, Neigung, Abstände; „Neu würfeln“ für andere Varianten.
  Langer Text läuft automatisch auf mehrere Seiten. Was echt wirkt: nie zweimal dieselbe Variante hintereinander, Paare als Ganzes,
  kleine Schwankungen bei Größe, Neigung, Drehung, Grundlinie, Abstand und Form, schiefe/wandernde Zeile, zum Seitenende lockerer.
- **Export nur aufs Gerät** (Teilen-Menü des Geräts bzw. Download, nichts im Chat):
  - `.goodnotes`: komplett im Browser gebaut (`hw-goodnotes.js`, nach goodnotes-codec, MIT). Jeder Strich ist Kugelschreiber-Tinte
    und in GoodNotes einzeln radierbar; das Papier liegt als PDF-Hintergrund darunter. Format inoffiziell: kann sich mit GoodNotes-Updates ändern.
  - PDF (`hw-pdf.js`): Vektoren, Strichbreite folgt dem Druck. In GoodNotes nur Hintergrund, nicht radierbar.
- **Privat:** `hw_glyphs`/`hw_profile` ohne Tabellenrechte, nur `hw_font`, `hw_stamp`, `hw_glyph_add`, `hw_glyph_delete`, `hw_glyph_clear`,
  `hw_settings_set`, alle nur fürs eigene Konto (auch der Admin sieht nichts). Grenzen: 12 Varianten je Zeichen, 1500 Zeichen, 40 Striche/24 KB je Zeichen.
  Ohne migration-38 bleibt die Handschrift nur auf dem Gerät (localStorage).
- Dateien: `hw.js`, `hw.css`, `hw-engine.js` (Textsatz), `hw-paper.js` (Vorlagen), `hw-pdf.js`, `hw-goodnotes.js`.
- Tests: `node tests/unit/hw.test.mjs [--out ordner]` (prüft die .goodnotes-Datei gegen den Aufbau eines echten GoodNotes-Exports),
  `node tests/smoke/handschrift.mjs`, `tests/sql/72-handschrift-tests.sql`.

## KI-Hilfe im Tab „Schrift“ (`migration-39.sql`, Edge Function `schrift-ki`)

Oben in „Schreiben“: Aufgabe eintippen oder abfotografieren, Art wählen (Aufsatz/Erörterung, Mathe mit Rechenweg, Vokabeln,
Zusammenfassung, Protokoll, Fragen beantworten), dazu Klasse, Länge und Ton. Google Gemini (kostenloser Tarif) schreibt einen
Vorschlag, den man bearbeitet oder mit „Kürzer“, „Länger“, „Anders formulieren“, „Einfacher“ ändern lässt. „In Handschrift“
übernimmt ihn ins Textfeld und stellt auf Wunsch die passende Vorlage ein (Mathe kariert, Vokabeln/Protokoll liniert mit Rand,
sonst liniert). Export wie gewohnt als PDF oder .goodnotes.

- **Schlüssel nur auf dem Server:** Die App ruft `schrift-ki` auf, nur dort liegt `GEMINI_API_KEY` (Supabase-Secret).
- **Tageslimit pro Person** (Standard 10), **Ein/Aus** und **Modell** (Standard `gemini-3.5-flash-lite`, großzügigstes
  Gratis-Kontingent) im Admin-Bereich → Übersicht → „KI im Tab Schrift“. Gibt es das Modell nicht mehr, probiert die Funktion
  `gemini-flash-lite-latest`, dann `gemini-flash-latest`. Fehlgeschlagene Anfragen werden zurückgebucht.
- **Kontingent von Google aufgebraucht:** freundliche Meldung („ab etwa 9 Uhr morgen früh wieder“, Google setzt um Mitternacht
  pazifischer Zeit zurück).
- Fotos werden im Browser auf 1600 px verkleinert und nirgends gespeichert. Gespeichert wird nur die Zahl der Anfragen pro Tag (30 Tage).
- Ohne `migration-39.sql` oder wenn ausgeschaltet, erscheint die Karte nicht.

Einrichten: `migration-39.sql` im SQL Editor ausführen, Schlüssel in Google AI Studio holen, dann
`supabase secrets set GEMINI_API_KEY=…` und `supabase functions deploy schrift-ki --no-verify-jwt`.

Tests: `tests/sql/73-ki-tests.sql` (in `run.sh`), `node --experimental-strip-types tests/unit/ki.test.mjs`, `node tests/smoke/ki.mjs [--shots ordner]`.

## Faire Spiele: Schach erst nach Annahme (`migration-41.sql`)

Bisher lief eine Schachpartie im Privatchat sofort los. Mit Zeitlimit konnte man so einen Zug machen, die Uhr der anderen
Person ablaufen lassen und Sieg, Punkte und Elo bekommen, obwohl sie nie mitgespielt hatte.

- **Schach ist zuerst eine Einladung.** Im Privatchat und bei jeder Revanche sieht die andere Person „… fordert dich heraus“ mit
  **Annehmen** und **Ablehnen**. Erst nach dem Annehmen läuft die Partie (die Uhr startet wie bisher erst nach dem ersten Zug von Weiß).
  In Gruppen kann weiter jedes Mitglied „Mitspielen“.
- **Abbruch statt Wertung:** Endet ein Spiel, bevor beide mindestens einmal gezogen haben (Aufgeben, Zeit, Remis), heißt es
  „Abgebrochen · zählt nicht“. Keine Elo, keine Punkte, nicht in Bestenliste, Rangliste oder Wochensieger. Gilt für alle Spiele
  (Schere, Stein, Papier: vor der ersten aufgedeckten Runde). Der Knopf heißt dann „Abbrechen“ statt „Aufgeben“.
- **Alte Farm-Partien** werden beim Einspielen einmal abgebrochen; war Schach dabei, werden alle Elo-Zahlen einmal neu gerechnet.

Einrichten: `migration-41.sql` im SQL Editor ausführen (nach migration-15 und migration-30; wird eine davon erneut ausgeführt,
danach migration-41 noch einmal). Tests: `tests/sql/75-fair-games-tests.sql` (in `run.sh`), `node tests/smoke/chess.mjs` (Abschnitt 1e).

## Schach wie im großen Schachportal: Spielgefühl, Push, Spielbericht, Computer-Gegner (`migration-42.sql`)

- **Spielgefühl** (`chess-feel.js`): Figuren ziehen per Finger oder Maus (oder tippen), Gleit-Animation, eigene Töne (Web Audio,
  keine Dateien), Vorauszüge, Pfeile und Kreise mit Rechtsklick, sechs Brettfarben, Koordinaten an/aus. Einstellungen über das
  Zahnrad „Brett einstellen“, gespeichert in `localStorage` (`chess_prefs`).
- **Push** (`migration-42.sql`, Tabelle `game_pushes`, Trigger `games_push_after`): „Du bist dran“ (Schach/TTT/Vier gewinnt,
  nicht bei Blitz unter 10 Minuten, höchstens alle 3 Minuten, nicht in stummgeschalteten Chats), Remis-Angebot, Herausforderung
  angenommen/abgelehnt, Spiel vorbei. Danach die Edge Function `send-push` neu deployen (`supabase functions deploy send-push`).
- **Spielbericht** (`chess-review.js`): nach der Partie Züge vor- und zurückblättern, Bewertungsbalken, jeder Zug als Bester Zug /
  Gut / Ungenau / Fehler / Patzer, Genauigkeit in Prozent und Verlaufsgrafik. Die Analyse läuft im Web Worker und wird lokal
  gespeichert (`cs-review-v1`).
- **Computer-Gegner**: acht Bots von Emil (400) bis Greta (2000) mit eigenen Sprüchen, Tipp-Knopf (grüner Pfeil), Zurücknehmen.
  Stärkere Engine in `chess-rules.js` (Transpositionstabelle, Killerzüge, Nullzug, Schach-Verlängerung).

Einrichten: `migration-42.sql` im SQL Editor ausführen (nach migration-41). Tests: `tests/sql/76-game-push-tests.sql`,
`node tests/unit/chess-rules.test.mjs`, `node tests/smoke/chess.mjs`.
