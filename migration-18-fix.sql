-- ============================================================
-- Chat · Reparatur für Migration 18 (Gruppen, Chats und Nachrichten wieder sichtbar)
-- Ursache: Migration 18 hat allen Funktionen das allgemeine Ausführungsrecht (PUBLIC) entzogen.
-- Die ältesten Funktionen aus supabase.sql und migration-2 bis -6 hatten kein eigenes Recht für angemeldete
-- Nutzer (authenticated), sondern nur über PUBLIC. Darunter is_member(), die in den Zugriffsregeln (RLS)
-- für Gruppen, Mitglieder und Nachrichten steckt. Ohne dieses Recht bricht jede Abfrage der App mit
-- „permission denied for function is_member“ ab, und die Chatliste bleibt leer. Gelöscht wurde nichts.
-- Diese Datei gibt angemeldeten Nutzern genau diese Funktionen zurück (nicht anon, nicht PUBLIC).
-- Ändert keine Daten. Kann gefahrlos mehrfach ausgeführt werden.
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- ============================================================
do $$
declare f text;
begin
  foreach f in array array[
    'public.is_member(uuid)',
    'public.is_room_admin(uuid)',
    'public.is_group_avatar_admin(text)',
    'public.create_group(text, boolean, text[])',
    'public.start_dm(text)',
    'public.join_room(uuid)',
    'public.add_member(uuid, text)',
    'public.remove_member(uuid, uuid)',
    'public.pin_message(bigint, boolean)',
    'public.get_invite_code(uuid)',
    'public.reset_invite_code(uuid)',
    'public.join_by_code(text)',
    'public.set_member_role(uuid, uuid, text)'
  ] loop
    if to_regprocedure(f) is not null then
      execute format('grant execute on function %s to authenticated', f);
    else
      raise notice 'Funktion % nicht gefunden, übersprungen', f;
    end if;
  end loop;
end $$;

-- Kontrolle: muss überall „true“ zeigen
select f as funktion, has_function_privilege('authenticated', f, 'execute') as app_darf_ausfuehren
  from unnest(array['public.is_member(uuid)', 'public.is_room_admin(uuid)', 'public.create_group(text, boolean, text[])',
                    'public.start_dm(text)', 'public.join_by_code(text)']) f;
