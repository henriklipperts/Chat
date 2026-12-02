-- ============================================================
-- Chat · Migration 11
-- Umfragen in Gruppen, bessere Sprachnachrichten (Dauer und Wellenform),
-- Weiterleiten und ein Index für die geteilten Medien pro Chat.
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: supabase.sql und migration-2.sql bis migration-7.sql (Admin-Bereich, Sperren) wurden schon ausgeführt.
-- Gesperrte Konten können keine Umfrage erstellen, nicht abstimmen und nichts weiterleiten.
-- ============================================================

-- ---------- Umfragen ----------
-- Eine Umfrage hängt an einer normalen Nachricht (body = „📊 Frage“). Dadurch erscheinen Umfragen ohne
-- Sonderfall in der Chatliste, in Push-Nachrichten, in der Suche und im Admin-Bereich. Löschen der Nachricht löscht die Umfrage.
create table if not exists public.polls (
  id uuid primary key default gen_random_uuid(),
  message_id bigint not null unique references public.messages(id) on delete cascade,
  room_id uuid not null references public.rooms(id) on delete cascade,
  created_by uuid references public.profiles(id) on delete set null,
  question text not null check (char_length(question) between 1 and 200),
  options text[] not null check (array_length(options, 1) between 2 and 10),
  multi boolean not null default false,
  closed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists polls_room on public.polls(room_id, created_at desc);

create table if not exists public.poll_votes (
  poll_id uuid not null references public.polls(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  option_idx smallint not null check (option_idx between 0 and 9),
  created_at timestamptz not null default now(),
  primary key (poll_id, user_id, option_idx)
);

alter table public.polls enable row level security;
alter table public.poll_votes enable row level security;
-- Lesen: nur Mitglieder des Chats. Schreiben nur über die Funktionen unten (keine insert/update/delete-Rechte).
drop policy if exists polls_select on public.polls;
create policy polls_select on public.polls for select to authenticated using (public.is_member(room_id));
drop policy if exists poll_votes_select on public.poll_votes;
create policy poll_votes_select on public.poll_votes for select to authenticated
  using (exists (select 1 from public.polls p where p.id = poll_id and public.is_member(p.room_id)));
revoke all on public.polls, public.poll_votes from anon, authenticated;
grant select on public.polls, public.poll_votes to authenticated;

-- Sperre gilt auch hier (block_banned_writes aus migration-7.sql), zusätzlich zur Prüfung in den Funktionen
drop trigger if exists polls_ban_check on public.polls;
create trigger polls_ban_check before insert or update on public.polls
  for each row execute function public.block_banned_writes();
drop trigger if exists poll_votes_ban_check on public.poll_votes;
create trigger poll_votes_ban_check before insert on public.poll_votes
  for each row execute function public.block_banned_writes();

-- Umfrage erstellen (nur in Gruppen). Antworten werden getrimmt, leere entfernt, Dubletten abgelehnt.
create or replace function public.create_poll(p_room uuid, p_question text, p_options text[], p_multi boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare q text := trim(coalesce(p_question, '')); opts text[] := '{}'; o text; msg public.messages; pl public.polls;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  if public.is_banned(auth.uid()) then raise exception 'Dein Konto ist gesperrt'; end if;
  if not public.is_member(p_room) then raise exception 'Nicht erlaubt'; end if;
  if not exists (select 1 from public.rooms where id = p_room and kind = 'group') then
    raise exception 'Umfragen gibt es nur in Gruppen';
  end if;
  if char_length(q) < 1 or char_length(q) > 200 then raise exception 'Frage: 1 bis 200 Zeichen'; end if;
  foreach o in array coalesce(p_options, '{}') loop
    o := trim(coalesce(o, ''));
    continue when o = '';
    if char_length(o) > 80 then raise exception 'Antwort: höchstens 80 Zeichen'; end if;
    if exists (select 1 from unnest(opts) x where lower(x) = lower(o)) then raise exception 'Jede Antwort nur einmal'; end if;
    opts := opts || o;
  end loop;
  if coalesce(array_length(opts, 1), 0) < 2 then raise exception 'Mindestens 2 Antworten'; end if;
  if array_length(opts, 1) > 10 then raise exception 'Höchstens 10 Antworten'; end if;
  insert into public.messages (room_id, user_id, body) values (p_room, auth.uid(), '📊 ' || q) returning * into msg;
  insert into public.polls (message_id, room_id, created_by, question, options, multi)
    values (msg.id, p_room, auth.uid(), q, opts, coalesce(p_multi, false)) returning * into pl;
  return jsonb_build_object('message', to_jsonb(msg), 'poll', to_jsonb(pl));
end $$;

-- Abstimmen: ersetzt die eigenen Stimmen dieser Umfrage. Leeres Array = Stimme zurückziehen.
create or replace function public.vote_poll(p_poll uuid, p_options int[])
returns void language plpgsql security definer set search_path = public as $$
declare pl public.polls; opts int[];
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  select * into pl from public.polls where id = p_poll;
  if pl.id is null or not public.is_member(pl.room_id) then raise exception 'Nicht erlaubt'; end if;
  if public.is_banned(auth.uid()) then raise exception 'Dein Konto ist gesperrt'; end if;
  if pl.closed_at is not null then raise exception 'Die Umfrage ist beendet'; end if;
  select coalesce(array_agg(distinct x), '{}') into opts from unnest(coalesce(p_options, '{}')) x;
  if exists (select 1 from unnest(opts) x where x is null or x < 0 or x >= array_length(pl.options, 1)) then
    raise exception 'Ungültige Antwort';
  end if;
  if not pl.multi and coalesce(array_length(opts, 1), 0) > 1 then raise exception 'Nur eine Antwort möglich'; end if;
  delete from public.poll_votes where poll_id = p_poll and user_id = auth.uid();
  insert into public.poll_votes (poll_id, user_id, option_idx) select p_poll, auth.uid(), x from unnest(opts) x;
end $$;

-- Beenden (oder wieder öffnen): Ersteller oder Admin der Gruppe
create or replace function public.close_poll(p_poll uuid, p_closed boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
declare pl public.polls;
begin
  select * into pl from public.polls where id = p_poll;
  if pl.id is null or not public.is_member(pl.room_id) then raise exception 'Nicht erlaubt'; end if;
  if pl.created_by is distinct from auth.uid() and not public.is_room_admin(pl.room_id) then
    raise exception 'Nur wer die Umfrage erstellt hat oder Admins dürfen sie beenden';
  end if;
  update public.polls set closed_at = case when coalesce(p_closed, true) then coalesce(closed_at, now()) end
    where id = p_poll returning * into pl;
  return to_jsonb(pl);
end $$;

-- Löschen: Ersteller oder Admin der Gruppe. Löscht die Nachricht, die Umfrage und alle Stimmen.
create or replace function public.delete_poll(p_poll uuid)
returns void language plpgsql security definer set search_path = public as $$
declare pl public.polls;
begin
  select * into pl from public.polls where id = p_poll;
  if pl.id is null or not public.is_member(pl.room_id) then raise exception 'Nicht erlaubt'; end if;
  if pl.created_by is distinct from auth.uid() and not public.is_room_admin(pl.room_id) then
    raise exception 'Nur wer die Umfrage erstellt hat oder Admins dürfen sie löschen';
  end if;
  delete from public.messages where id = pl.message_id;
end $$;

revoke all on function public.create_poll(uuid, text, text[], boolean) from public, anon;
grant execute on function public.create_poll(uuid, text, text[], boolean) to authenticated;
revoke all on function public.vote_poll(uuid, int[]) from public, anon;
grant execute on function public.vote_poll(uuid, int[]) to authenticated;
revoke all on function public.close_poll(uuid, boolean) from public, anon;
grant execute on function public.close_poll(uuid, boolean) to authenticated;
revoke all on function public.delete_poll(uuid) from public, anon;
grant execute on function public.delete_poll(uuid) to authenticated;

-- ---------- Sprachnachrichten: Dauer und Wellenform ----------
-- Die App misst beides schon beim Aufnehmen. So muss zum Anzeigen nichts heruntergeladen werden (spart Datenvolumen).
alter table public.messages add column if not exists media_duration real;
alter table public.messages add column if not exists waveform smallint[];
alter table public.messages drop constraint if exists messages_media_duration_check;
alter table public.messages add constraint messages_media_duration_check
  check (media_duration is null or (media_duration >= 0 and media_duration <= 600));
alter table public.messages drop constraint if exists messages_waveform_check;
alter table public.messages add constraint messages_waveform_check
  check (waveform is null or (coalesce(array_length(waveform, 1), 0) <= 64 and 0 <= all(waveform) and 100 >= all(waveform)));

-- ---------- Weiterleiten ----------
-- Eine weitergeleitete Nachricht ist eine neue Nachricht im Ziel-Chat (Bilder und Sprachnachrichten werden
-- im Speicher in den Ordner des Ziel-Chats kopiert). Die Spalte steuert nur das Etikett „Weitergeleitet“.
alter table public.messages add column if not exists forwarded boolean not null default false;

-- ---------- Geteilte Medien pro Chat ----------
create index if not exists messages_room_media on public.messages(room_id, media_type, created_at desc) where media_path is not null;

-- ---------- Live-Updates ----------
do $$ begin
  begin alter publication supabase_realtime add table public.polls; exception when others then null; end;
  begin alter publication supabase_realtime add table public.poll_votes; exception when others then null; end;
end $$;
