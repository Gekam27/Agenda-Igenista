#!/usr/bin/env bash
# Prova tutte le migrazioni su un PostgreSQL vuoto (mai su Supabase vero).
# Uso: PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/run.sh
# Ordine: imitazione di Supabase, migrazioni fino alla 0009, dati "di oggi",
# migrazioni successive, prove. La 0006 (pg_cron) si salta: serve Supabase vero.
# Tutto si ripete con i privilegi predefiniti "storici" e "nuovi" di Supabase
# (tests/01_privilegi_*.sql): le migrazioni devono essere sicure e funzionare in entrambi.
set -euo pipefail
cd "$(dirname "$0")/.."
db=""
trap '[ -z "$db" ] || psql -q -d postgres -c "drop database if exists $db" >/dev/null' EXIT
run() {
  echo "== $1"
  local out
  if ! out=$(psql -q -tA -v ON_ERROR_STOP=1 -d "$db" -f "$1" 2>&1); then
    echo "$out" | grep -v '^$'; echo "ERRORE in $1"; exit 1
  fi
  echo "$out" | grep -E 'ok: |WARNING' | sed 's/.*NOTICE:  /  /' || true
}
for privilegi in storici nuovi; do
  echo "######## Privilegi predefiniti di Supabase: $privilegi"
  db="prova_migrazioni_$$_$privilegi"
  psql -q -v ON_ERROR_STOP=1 -d postgres -c "create database $db"
  run tests/00_shim_supabase.sql
  run "tests/01_privilegi_$privilegi.sql"
  for f in migrations/*.sql; do
    n=$(basename "$f" | cut -c1-4)
    [ "$n" = "0006" ] && continue
    [ "$n" = "0010" ] && run tests/05_utenti_esistenti.sql
    run "$f"
  done
  for f in tests/[1-9]*.sql; do run "$f"; done
  # Le migrazioni si devono poter rieseguire senza danni, e i permessi devono restare giusti.
  for f in migrations/*.sql; do n=$(basename "$f" | cut -c1-4); [ "$n" = "0006" ] || run "$f"; done
  run tests/21_permessi.sql
  psql -q -d postgres -c "drop database $db" >/dev/null; db=""
done
echo "Tutte le prove del database sono passate."
