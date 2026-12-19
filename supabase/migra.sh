#!/usr/bin/env bash
# Applica al database le migrazioni numerate non ancora eseguite, una per volta,
# ciascuna in una transazione: o va tutta o non cambia nulla.
# Registro in public.migrazioni_applicate (numero, nome, impronta del file, data).
#
# Uso:
#   SUPABASE_DB_URL='postgresql://…' supabase/migra.sh            # applica le mancanti
#   SUPABASE_DB_URL='…' supabase/migra.sh --solo-elenco            # mostra cosa farebbe
#   SUPABASE_DB_URL='…' supabase/migra.sh --gia-applicate 0009     # progetto nato a mano:
#        registra 0001…0009 come già eseguite senza rieseguirle (una volta sola)
#
# La 0006 (sveglia pg_cron) richiede i segreti nel Vault: si salta finché il
# progetto non ha 'agenda_url' nel Vault (vedi LEGGIMI.md).
set -euo pipefail
cd "$(dirname "$0")"
: "${SUPABASE_DB_URL:?manca SUPABASE_DB_URL (stringa di connessione del database)}"
mode=applica; baseline=""
case "${1:-}" in
  --solo-elenco) mode=elenco ;;
  --gia-applicate) baseline="${2:?numero dopo --gia-applicate}" ;;
  "") ;;
  *) echo "opzione sconosciuta: $1" >&2; exit 2 ;;
esac
q() { PGOPTIONS="-c client_min_messages=warning" psql "$SUPABASE_DB_URL" -X -q -tA -v ON_ERROR_STOP=1 "$@"; }

q -c "create table if not exists public.migrazioni_applicate (
  numero text primary key, nome text not null, sha256 text not null,
  applicata_il timestamptz not null default now());
  alter table public.migrazioni_applicate enable row level security;
  revoke all on public.migrazioni_applicate from anon, authenticated;" >/dev/null

for f in migrations/[0-9][0-9][0-9][0-9]_*.sql; do
  n=$(basename "$f" | cut -c1-4); name=$(basename "$f")
  sha=$(sha256sum "$f" | cut -d' ' -f1)
  done_sha=$(q -c "select sha256 from public.migrazioni_applicate where numero = '$n'")
  if [ -n "$done_sha" ]; then
    [ "$done_sha" != "$sha" ] && echo "ATTENZIONE: $name è cambiata dopo essere stata applicata (non si riesegue)."
    continue
  fi
  if [ -n "$baseline" ]; then
    if [[ "$n" < "$baseline" || "$n" == "$baseline" ]]; then
      q -c "insert into public.migrazioni_applicate (numero, nome, sha256) values ('$n', '$name', '$sha')" >/dev/null
      echo "registrata come già applicata: $name"
    fi
    continue
  fi
  if [ "$n" = "0006" ] && [ "$(q -c "select count(*) from vault.secrets where name = 'agenda_url'" 2>/dev/null || echo 0)" = "0" ]; then
    echo "saltata (manca la configurazione della notifica del mattino): $name"; continue
  fi
  if [ "$mode" = elenco ]; then echo "da applicare: $name"; continue; fi
  echo "applico: $name"
  { echo "begin;"; cat "$f"; echo;
    echo "insert into public.migrazioni_applicate (numero, nome, sha256) values ('$n', '$name', '$sha');";
    echo "commit;"; } | q -f - >/dev/null
done
echo "Database aggiornato."
