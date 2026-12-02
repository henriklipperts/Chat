# Chat

Eleganter Chat mit Gruppen, Privatchats, Bildern, Sprachnachrichten, Reaktionen, Antworten,
Bearbeiten, Suche, angepinnten Nachrichten, Einladungslinks, Gruppen-Rollen, Profilbild, Status
und Lesebestätigung. Läuft als statische Seite auf GitHub Pages, Daten und Live-Chat über Supabase (kostenlos).

## Einrichtung

1. **Supabase-Projekt** anlegen. Im **SQL Editor** nacheinander ausführen:
   1. `supabase.sql` (Grundlage)
   2. `migration-2.sql` (Bilder, Sprache, Pins, Einladungslinks, Profil)
2. **Authentication → Providers → Email**: *Confirm email* ausschalten.
3. **Project Settings → API**: URL und publishable/anon Key in `config.js` eintragen
   (der Key ist für den Browser gedacht und darf öffentlich sein).
4. **GitHub Pages**: Settings → Pages → Deploy from a branch → `main` / root.
5. **Authentication → URL Configuration**: Site URL auf die GitHub-Pages-Adresse setzen.

## Als App installieren (iPad/iPhone)
In Safari auf Teilen → **Zum Home-Bildschirm**. Dann startet der Chat im Vollbild wie eine App.

## Hinweise
- Bilder werden vor dem Hochladen verkleinert (max. 1600 px), Sprachnachrichten dauern höchstens 2 Minuten.
- Der Speicher im kostenlosen Supabase-Plan ist 1 GB.
- Einladungslink: Gruppe öffnen → ⓘ → *Link erzeugen und kopieren* (nur für Admins).
