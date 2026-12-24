# Stack locale "In poltrona" (Fase 4) — Postgres + PostgREST, senza Supabase

Serve a provare il trasferimento telefono → PC **senza** un secondo progetto Supabase e **senza** toccare quello di
produzione. Tutto gira sul computer, in una cartella temporanea cancellata alla fine. Solo utenti e dati sintetici.

## Cosa c'è dentro

| Pezzo | Cosa fa | Fedeltà a Supabase |
|---|---|---|
| PostgreSQL 16 | database in `/tmp/poltrona-stack-*`, porta 54332 | stesso motore |
| `supabase/tests/00_shim_supabase.sql` | ruoli `anon`/`authenticated`, `auth.users`, `auth.uid()`, `auth.jwt()` | come quella usata dalla CI `database` |
| migrazioni 0001…0015 (tranne 0006) | le stesse dei test del DB; la 0006 vuole pg_cron | identiche |
| PostgREST (porta 54331) | lo stesso server REST che usa Supabase, JWT HS256 con un segreto **locale** | identico (RLS, ruoli, RPC) |
| proxy (porta **54321**) | `/rest/v1/*` → PostgREST (apikey/Authorization come il gateway di Supabase); `/auth/v1/*` minimo | `/auth/v1` è **simulato** |

`/auth/v1` simulato: accesso con email e password degli utenti sintetici qui sotto; il token è già **aal2** (come
dopo il codice TOTP), firmato con il segreto locale e verificato davvero da PostgREST. Niente iscrizioni, niente
e-mail, niente TOTP vero: il secondo fattore si prova già con i test e2e `sync.spec.ts`.

Utenti sintetici:

| email | password |
|---|---|
| `telefono-a@prova.local` | `prova-poltrona-a` |
| `telefono-b@prova.local` | `prova-poltrona-b` |

## Requisiti

- PostgreSQL 16 (`initdb`, `pg_ctl`, `psql`): Linux `/usr/lib/postgresql/16/bin`, Mac `brew install postgresql@16`,
  oppure `PG_BIN=/percorso/bin`.
- PostgREST: nell'ordine `POSTGREST_BIN`, il `PATH` (Mac: `brew install postgrest`), Nix (`nixpkgs#postgrest`, scaricato
  da cache.nixos.org con firma verificata da Nix: è il modo usato nel container di sviluppo, PostgREST 16.4), oppure la
  release di GitHub (`POSTGREST_URL`, con `POSTGREST_SHA256` per verificarla).
- Come root (container) Postgres parte come utente `postgres` (`runuser`).

## Avvio

```sh
node e2e/poltrona-stack/stack.mjs          # avvia; stampa indirizzo, chiave anon, utenti e token aal2; Ctrl-C ferma e cancella
node e2e/poltrona-stack/stack.mjs --env    # solo le variabili per la build (la chiave anon è deterministica)
```

Build dell'app che parla con lo stack (in un'altra cartella, per non toccare `dist/`):

```sh
env $(node e2e/poltrona-stack/stack.mjs --env) npx vite build --outDir dist-poltrona
npx vite preview --outDir dist-poltrona --port 4175 --strictPort
# telefono: http://localhost:4175/   PC: http://localhost:4175/pc.html
```

La CSP della build mette `http://localhost:54321` in `connect-src`, quindi telefono e PC parlano solo con lo stack.

Porte: `POLTRONA_STACK_PORT` (54321), `POLTRONA_PGRST_PORT` (54331), `POLTRONA_PG_PORT` (54332).

## Uso dalle prove

```js
import { startStack } from './e2e/poltrona-stack/stack.mjs'
const stack = await startStack({ port: 54341, pgrstPort: 54342, pgPort: 54343 })
stack.url            // "http://localhost:54341" (come https://<progetto>.supabase.co)
stack.anonKey        // chiave anon locale
stack.jwtFor(stack.users[0], 'aal2')   // token di un utente sintetico (anche 'aal1' per le prove di rifiuto)
stack.sql('select count(*) from public.poltrona_transfers')  // verifica come amministratore
stack.requests       // metodo + percorso di ogni richiesta (mai corpi): per controllare che nulla finisca negli URL
await stack.stop()   // ferma Postgres e PostgREST e cancella la cartella
```

- `src/transfer/stack.integration.test.ts`: telefono (supabase-js aal2 → `phoneRemoteFrom`) e PC (`pcTransferRemote`,
  solo fetch) veri su questo stack: `POLTRONA_STACK=1 npx vitest run src/transfer/stack.integration.test.ts`.
- Prova tra due browser (agente 3): due processi Chromium separati sulla build `dist-poltrona`.
- `/__stack/health` e `/__stack/requests` esistono solo qui.

## Cosa NON prova

- Il gateway vero di Supabase (Kong/Envoy), i suoi limiti e i suoi log; Supabase Auth vero (TOTP, refresh dei token).
- `pg_cron` (pulizia ogni 10 minuti): qui la pulizia avviene all'inserimento di una sessione, come nella 0015.
- Prestazioni e rete reale (iPhone ↔ MacBook): vedi le istruzioni in `docs/in-poltrona/FASE4-CONTRATTO.md`.
