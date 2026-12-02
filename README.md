# Salon · Chat

Eleganter Chat mit Gruppen, Privatchats, Reaktionen, Antworten, Online-Status und "schreibt…"-Anzeige.
Läuft als statische Seite auf GitHub Pages, Daten und Live-Chat über Supabase (kostenlos).

## Einrichtung (ca. 5 Minuten)

### 1. Supabase-Projekt
1. Auf supabase.com kostenlos registrieren, **New project**.
2. Links **SQL Editor → New query**, den kompletten Inhalt von `supabase.sql` einfügen, **Run**.
3. Links **Authentication → Providers → Email**: **Confirm email** ausschalten (sonst muss jeder erst eine Bestätigungsmail anklicken).
4. Links **Project Settings → API**: **Project URL** und **anon public key** kopieren.

### 2. config.js ausfüllen
Die beiden Werte in `config.js` eintragen. Der anon-Key ist für den Browser gedacht und darf öffentlich sein.

### 3. GitHub Pages
Im Repo: **Settings → Pages → Source: Deploy from a branch → main / (root)**. Nach etwa 1 Minute ist die Seite live.

### 4. Supabase-Adresse erlauben
Supabase: **Authentication → URL Configuration → Site URL** auf die GitHub-Pages-Adresse setzen.
