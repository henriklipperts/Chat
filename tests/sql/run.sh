#!/bin/sh
# SQL-Tests auf einem Wegwerf-Postgres. Aufruf: tests/sql/run.sh  (PGHOST/PGPORT/PGUSER setzen, Standard: lokaler Socket)
# Legt die Datenbank chat_test neu an, spielt Supabase-Attrappen, supabase.sql und alle Migrationen ein
# (migration-7.sql bis migration-45.sql jeweils zweimal, um die Idempotenz zu prüfen) und führt danach die Prüfungen aus.
set -e
cd "$(dirname "$0")/../.."
P="psql -X -v ON_ERROR_STOP=1 -q"
$P -d postgres -c 'drop database if exists chat_test' -c 'create database chat_test'
# Rollen gelten clusterweit: nur anlegen, wenn sie fehlen
if $P -d postgres -tAc "select 1 from pg_roles where rolname='anon'" | grep -q 1; then
  sed '/^create role/d;/^grant anon, authenticated/d' tests/sql/00-supabase-stub.sql | $P -d chat_test
else
  $P -d chat_test -f tests/sql/00-supabase-stub.sql
fi
for f in supabase.sql migration-2.sql migration-3.sql migration-4.sql migration-5.sql migration-6.sql migration-7.sql migration-7.sql migration-8.sql migration-8.sql migration-9.sql migration-9.sql migration-11.sql migration-11.sql migration-12.sql migration-12.sql migration-13.sql migration-13.sql migration-14.sql migration-14.sql migration-15.sql migration-15.sql migration-16.sql migration-16.sql migration-17.sql migration-17.sql migration-18.sql migration-18.sql migration-19.sql migration-19.sql migration-20.sql migration-20.sql migration-21.sql migration-21.sql migration-22.sql migration-22.sql migration-23.sql migration-23.sql migration-24.sql migration-24.sql migration-25.sql migration-25.sql migration-26.sql migration-26.sql migration-27.sql migration-27.sql migration-28.sql migration-28.sql migration-29.sql migration-29.sql migration-30.sql migration-30.sql migration-31.sql migration-31.sql migration-32.sql migration-32.sql migration-33.sql migration-33.sql migration-34.sql migration-34.sql migration-35.sql migration-35.sql migration-36.sql migration-36.sql migration-37.sql migration-37.sql migration-38.sql migration-38.sql migration-39.sql migration-39.sql migration-40.sql migration-40.sql migration-41.sql migration-41.sql migration-42.sql migration-42.sql migration-43.sql migration-43.sql migration-44.sql migration-44.sql migration-45.sql migration-45.sql; do
  echo "== $f"; $P -d chat_test -f "$f"
done
echo "== Prüfungen"
$P -d chat_test -f tests/sql/10-admin-tests.sql
$P -d chat_test -f tests/sql/20-sound-tests.sql
$P -d chat_test -f tests/sql/20-video-tests.sql
$P -d chat_test -f tests/sql/20-media-tests.sql
$P -d chat_test -f tests/sql/50-umfragen-tests.sql
$P -d chat_test -f tests/sql/40-game-tests.sql
$P -d chat_test -f tests/sql/45-chess-tests.sql
$P -d chat_test -f tests/sql/46-chess-clock-tests.sql
$P -d chat_test -f tests/sql/47-call-tests.sql
$P -d chat_test -f tests/sql/48-call-settings-tests.sql
$P -d chat_test -f tests/sql/49-legal-security-tests.sql
$P -d chat_test -f tests/sql/51-perf-tests.sql
$P -d chat_test -f tests/sql/52-online-tests.sql
$P -d chat_test -f tests/sql/53-question-tests.sql
$P -d chat_test -f tests/sql/54-admin-powers-tests.sql
$P -d chat_test -f tests/sql/55-login-tests.sql
$P -d chat_test -f tests/sql/56-privacy-tests.sql
$P -d chat_test -f tests/sql/57-question-reach-tests.sql
$P -d chat_test -f tests/sql/58-rank-tests.sql
$P -d chat_test -f tests/sql/59-video-follow-tests.sql
$P -d chat_test -f tests/sql/60-imposter-tests.sql
$P -d chat_test -f tests/sql/61-tour-tests.sql
$P -d chat_test -f tests/sql/62-rps-tests.sql
$P -d chat_test -f tests/sql/63-snake-tests.sql
$P -d chat_test -f tests/sql/64-awards-tests.sql
$P -d chat_test -f tests/sql/65-imposter-plus-tests.sql
$P -d chat_test -f tests/sql/66-award-prefs-tests.sql
$P -d chat_test -f tests/sql/68-display-name-tests.sql
$P -d chat_test -f tests/sql/70-streak-tests.sql
$P -d chat_test -f tests/sql/71-status-tests.sql
$P -d chat_test -f tests/sql/72-handschrift-tests.sql
$P -d chat_test -f tests/sql/73-ki-tests.sql
$P -d chat_test -f tests/sql/74-ki-ohne-limit-tests.sql
$P -d chat_test -f tests/sql/75-fair-games-tests.sql
$P -d chat_test -f tests/sql/76-game-push-tests.sql
$P -d chat_test -f tests/sql/77-files-tests.sql
$P -d chat_test -f tests/sql/78-upload-guard-tests.sql
$P -d chat_test -f tests/sql/79-shooter-tests.sql
node tests/sql/chess-random.mjs 40 | $P -d chat_test
node tests/sql/chess-legal-compare.mjs 120 | $P -d chat_test
