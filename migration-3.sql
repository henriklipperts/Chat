-- ============================================================
-- Chat · Migration 3
-- Echte Push-Nachrichten (Web Push): Geräte-Anmeldungen speichern und
-- bei jeder neuen Nachricht die Edge Function "send-push" aufrufen.
--
-- VOR DEM AUSFÜHREN: Weiter unten den Platzhalter DEIN_WEBHOOK_SECRET
-- durch dein eigenes Geheimwort ersetzen (z. B. Ausgabe von
-- `openssl rand -hex 32`, nur Buchstaben und Zahlen, keine Anführungszeichen).
-- Exakt derselbe Wert muss als Secret WEBHOOK_SECRET an der Edge Function
-- hinterlegt werden (siehe README).
--
-- Kann gefahrlos mehrfach ausgeführt werden.
-- ============================================================

-- ---------- Geräte-Anmeldungen für Push ----------
create table if not exists public.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user on public.push_subscriptions(user_id);

alter table public.push_subscriptions enable row level security;

drop policy if exists push_select on public.push_subscriptions;
create policy push_select on public.push_subscriptions for select to authenticated using (user_id = auth.uid());
drop policy if exists push_insert on public.push_subscriptions;
create policy push_insert on public.push_subscriptions for insert to authenticated with check (user_id = auth.uid());
drop policy if exists push_update on public.push_subscriptions;
create policy push_update on public.push_subscriptions for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists push_delete on public.push_subscriptions;
create policy push_delete on public.push_subscriptions for delete to authenticated using (user_id = auth.uid());

grant select, insert, update, delete on public.push_subscriptions to authenticated;

-- Die Edge Function läuft mit dem Service-Role-Key. In neueren Supabase-Projekten bekommt service_role
-- Tabellenrechte nicht mehr automatisch, deshalb hier ausdrücklich (ohne diese Zeilen kommt kein Push an).
grant usage on schema public to service_role;
grant select on public.room_members, public.profiles, public.rooms to service_role;
grant select, delete on public.push_subscriptions to service_role;

-- Gerät speichern. Ein Gerät (endpoint) kann nacheinander von verschiedenen Konten
-- genutzt werden (Abmelden/Anmelden). Eine fremde Zeile könnte der Browser wegen RLS
-- nicht überschreiben, deshalb übernimmt diese Funktion die Zeile für das aktuelle Konto.
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  insert into public.push_subscriptions as s (endpoint, user_id, p256dh, auth)
  values (p_endpoint, auth.uid(), p_p256dh, p_auth)
  on conflict (endpoint) do update
    set user_id = auth.uid(), p256dh = excluded.p256dh, auth = excluded.auth;
end $$;
revoke execute on function public.save_push_subscription(text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text) to authenticated;

-- ---------- Trigger: neue Nachricht → Edge Function send-push ----------
-- supabase_functions.http_request legt Supabase an, sobald "Database Webhooks" aktiv sind.
do $$ begin
  if to_regprocedure('supabase_functions.http_request()') is null then
    raise exception 'supabase_functions.http_request fehlt. Im Dashboard unter Database → Webhooks einmal "Enable webhooks" wählen und dieses Skript erneut ausführen.';
  end if;
end $$;

drop trigger if exists messages_push on public.messages;
create trigger messages_push
after insert on public.messages
for each row execute function supabase_functions.http_request(
  'https://rikdgmekrzedxjkjosdl.supabase.co/functions/v1/send-push',
  'POST',
  '{"Content-Type":"application/json","x-webhook-secret":"DEIN_WEBHOOK_SECRET"}',
  '{}',
  '5000'
);
