-- COPIA PER IL COLLAUDO della 0015 della PR 52 (ramo claude/in-poltrona-fase4). Non è una migrazione:
-- la usa solo supabase/pipeline/collaudo.mjs su un database finto. L'originale starà in supabase/migrations.
-- In poltrona, Fase 4 — trasferimento temporaneo telefono → PC dello studio (modalità A: una nota, un
-- abbinamento, un invio). NON APPLICATA: si prova solo in locale (supabase/tests/18_poltrona.sql) e si applica
-- a mano seguendo docs/in-poltrona/FASE4-CONTRATTO.md, "Privacy e sessioni" → "Applicare la 0015".
--
-- Modello:
-- - Il PC è anonimo e non crea righe. La sessione la crea il telefono (utente aal2, RLS owner) con l'id letto
--   dal QR, i primi 16 byte di sha256(pc_secret) e la propria chiave pubblica P-256 (65 byte).
-- - Il PC prova di essere "quel PC" con pc_secret (solo nella sua memoria, mai al server prima del poll):
--   il server conosce solo l'impronta. 5 segreti sbagliati → sessione revocata.
-- - Il server vede solo testo cifrato end-to-end (HPKE), dimensioni e orari. Nessun testo in chiaro, nessuna
--   etichetta della postazione, nessun nome: le colonne sono tutte qui sotto.
-- - Una sola nota per sessione (modalità A). Il ritiro la CANCELLA (delete … returning): lettura unica.
-- - La revoca (telefono, 5 errori, fine dal PC) cancella subito le note non ritirate.
--
-- Messaggi d'errore stabili (= TransferErrorCode in src/transfer/types.ts), letti da supabaseRemote:
--   troppe-postazioni (≥ 3 sessioni attive o limite giornaliero), sessione-scaduta, sessione-revocata,
--   gia-inviata, troppo-grande, qr-non-valido (lunghezze), errore-server (altro).
-- Formati via PostgREST: bytea in ingresso come "\x<esadecimale>"; in uscita dalle RPC phone_pub è base64
-- standard senza a capo. Il segreto viaggia SOLO nel corpo della POST (mai in URL o query string).

create table if not exists public.poltrona_sessions (
  id             uuid primary key,                          -- generato dal PC, nel QR
  owner_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  mode           text not null default 'A' check (mode = 'A'),
  pc_secret_hash bytea not null check (length(pc_secret_hash) = 16),
  phone_pub      bytea not null check (length(phone_pub) = 65),
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null,
  revoked        boolean not null default false,
  pc_seen_at     timestamptz,
  pc_failures    integer not null default 0 check (pc_failures between 0 and 5),
  sent_at        timestamptz,                               -- nota caricata (una sola volta)
  taken_at       timestamptz,                               -- nota ritirata dal PC (NON "letta")
  check (expires_at > created_at),
  check (expires_at <= created_at + interval '15 minutes')
);
create index if not exists poltrona_sessions_owner on public.poltrona_sessions (owner_id);
create index if not exists poltrona_sessions_expires on public.poltrona_sessions (expires_at);

create table if not exists public.poltrona_transfers (
  id          uuid primary key,
  session_id  uuid not null unique references public.poltrona_sessions (id) on delete cascade, -- 1 per sessione
  owner_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  seq         integer not null check (seq = 1),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '10 minutes',
  ciphertext  text not null check (length(ciphertext) between 20 and 65536),
  check (expires_at <= created_at + interval '15 minutes')
);

-- Contatori giornalieri anti-abuso (solo numeri, nessun contenuto). Le note ritirate si cancellano, quindi il
-- limite di 300 invii al giorno non si può contare sulle righe dei trasferimenti.
create table if not exists public.poltrona_usage (
  owner_id uuid not null references auth.users (id) on delete cascade,
  day      date not null,
  sessions integer not null default 0,
  sends    integer not null default 0,
  primary key (owner_id, day)
);

alter table public.poltrona_sessions  enable row level security;
alter table public.poltrona_transfers enable row level security;
alter table public.poltrona_usage     enable row level security;

drop policy if exists poltrona_sessions_owner on public.poltrona_sessions;
create policy poltrona_sessions_owner on public.poltrona_sessions for all to authenticated
  using      (owner_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2')
  with check (owner_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2');
drop policy if exists poltrona_transfers_owner on public.poltrona_transfers;
create policy poltrona_transfers_owner on public.poltrona_transfers for all to authenticated
  using      (owner_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2')
  with check (owner_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2');
-- poltrona_usage: nessuna policy e nessun permesso, la usano solo le funzioni qui sotto.

revoke all on public.poltrona_sessions, public.poltrona_transfers, public.poltrona_usage from public, anon, authenticated;
-- Il telefono crea, legge, revoca (solo la colonna revoked) e cancella le proprie sessioni; carica e
-- cancella le proprie note (mai modificarle). Il PC (anon) non tocca le tabelle: solo le RPC.
grant select, insert, delete on public.poltrona_sessions to authenticated;
grant update (revoked) on public.poltrona_sessions to authenticated;
grant select, insert, delete on public.poltrona_transfers to authenticated;

-- Regole all'inserimento: valori decisi dal server, limiti anti-abuso, coerenza con la sessione.
create or replace function public.poltrona_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  s public.poltrona_sessions%rowtype;
  u public.poltrona_usage%rowtype;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('poltrona:' || new.owner_id::text));
  if tg_table_name = 'poltrona_sessions' then
    -- pulizia: sessioni scadute da più di un'ora (di tutti) e contatori vecchi
    delete from public.poltrona_sessions where expires_at < now() - interval '1 hour';
    delete from public.poltrona_usage where day < current_date - 2;
    new.mode := 'A';
    new.created_at := now();
    new.revoked := false;
    new.pc_seen_at := null;
    new.pc_failures := 0;
    new.sent_at := null;
    new.taken_at := null;
    if new.expires_at is null or new.expires_at <= now() then
      raise exception 'sessione-scaduta' using detail = 'scadenza nel passato';
    end if;
    new.expires_at := least(new.expires_at, now() + interval '15 minutes');
    if new.pc_secret_hash is null or length(new.pc_secret_hash) <> 16
       or new.phone_pub is null or length(new.phone_pub) <> 65 or get_byte(new.phone_pub, 0) <> 4 then
      raise exception 'qr-non-valido' using detail = 'lunghezze o formato delle chiavi';
    end if;
    if (select count(*) from public.poltrona_sessions
         where owner_id = new.owner_id and not revoked and expires_at > now()) >= 3 then
      raise exception 'troppe-postazioni' using detail = 'al massimo 3 postazioni attive';
    end if;
    select * into u from public.poltrona_usage where owner_id = new.owner_id and day = current_date;
    if coalesce(u.sessions, 0) >= 300 then
      raise exception 'troppe-postazioni' using detail = 'limite giornaliero di abbinamenti';
    end if;
    insert into public.poltrona_usage (owner_id, day, sessions) values (new.owner_id, current_date, 1)
      on conflict (owner_id, day) do update set sessions = public.poltrona_usage.sessions + 1;
    return new;
  end if;

  -- poltrona_transfers
  if new.ciphertext is null or length(new.ciphertext) > 65536 then
    raise exception 'troppo-grande' using detail = 'testo cifrato oltre 64 KB';
  end if;
  select * into s from public.poltrona_sessions where id = new.session_id for update;
  if not found or s.owner_id <> new.owner_id then
    raise exception 'sessione-scaduta' using detail = 'sessione inesistente';
  end if;
  if s.revoked then raise exception 'sessione-revocata'; end if;
  if s.expires_at <= now() then raise exception 'sessione-scaduta'; end if;
  if s.sent_at is not null or s.taken_at is not null then
    raise exception 'gia-inviata' using detail = 'modalità A: una nota per sessione';
  end if;
  select * into u from public.poltrona_usage where owner_id = new.owner_id and day = current_date;
  if coalesce(u.sends, 0) >= 300 then
    raise exception 'troppe-postazioni' using detail = 'limite giornaliero di invii (300)';
  end if;
  insert into public.poltrona_usage (owner_id, day, sends) values (new.owner_id, current_date, 1)
    on conflict (owner_id, day) do update set sends = public.poltrona_usage.sends + 1;
  update public.poltrona_sessions set sent_at = now() where id = s.id;
  new.created_at := now();
  new.expires_at := least(coalesce(new.expires_at, s.expires_at), s.expires_at);
  return new;
end $$;
revoke all on function public.poltrona_guard() from public, anon, authenticated;
drop trigger if exists poltrona_sessions_guard on public.poltrona_sessions;
create trigger poltrona_sessions_guard before insert on public.poltrona_sessions
  for each row execute function public.poltrona_guard();
drop trigger if exists poltrona_transfers_guard on public.poltrona_transfers;
create trigger poltrona_transfers_guard before insert on public.poltrona_transfers
  for each row execute function public.poltrona_guard();

-- Una revoca non si annulla. Quando arriva, le note non ritirate spariscono subito.
create or replace function public.poltrona_on_revoke() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.revoked and not new.revoked then
    raise exception 'sessione-revocata' using detail = 'una revoca non si annulla';
  end if;
  if new.revoked and not old.revoked then
    delete from public.poltrona_transfers where session_id = new.id;
  end if;
  return new;
end $$;
revoke all on function public.poltrona_on_revoke() from public, anon, authenticated;
drop trigger if exists poltrona_sessions_revoke on public.poltrona_sessions;
create trigger poltrona_sessions_revoke before update of revoked on public.poltrona_sessions
  for each row execute function public.poltrona_on_revoke();

-- Verifica del segreto del PC (interna). Restituisce la sessione o una riga vuota; 5 errori → revoca.
create or replace function public.poltrona_check(p_session uuid, p_secret text)
returns public.poltrona_sessions
language plpgsql security definer set search_path = '' as $$
declare s public.poltrona_sessions%rowtype; ok boolean;
begin
  select * into s from public.poltrona_sessions where id = p_session for update;
  if not found then return null; end if;
  ok := p_secret is not null and length(p_secret) between 16 and 64
        and substring(pg_catalog.sha256(convert_to(p_secret, 'UTF8')) from 1 for 16) = s.pc_secret_hash;
  if not ok then
    if not s.revoked then
      update public.poltrona_sessions
         set pc_failures = least(pc_failures + 1, 5), revoked = (pc_failures + 1 >= 5)
       where id = p_session;
    end if;
    return null;
  end if;
  return s;
end $$;
revoke all on function public.poltrona_check(uuid, text) from public, anon, authenticated;

-- PC: stato della sessione e note in attesa (mai il testo cifrato qui).
create or replace function public.poltrona_pc_poll(p_session uuid, p_secret text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.poltrona_sessions%rowtype;
begin
  if not exists (select 1 from public.poltrona_sessions where id = p_session) then
    return jsonb_build_object('status', 'waiting');           -- QR non ancora letto (o id inesistente)
  end if;
  s := public.poltrona_check(p_session, p_secret);
  if s.id is null or s.revoked or s.expires_at <= now() then
    return jsonb_build_object('status', 'gone');
  end if;
  update public.poltrona_sessions set pc_seen_at = now() where id = p_session;
  return jsonb_build_object(
    'status', 'paired',
    'expires_at', s.expires_at,
    'phone_pub', translate(encode(s.phone_pub, 'base64'), E'\n', ''),
    'pending', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'seq', t.seq) order by t.seq)
                           from public.poltrona_transfers t
                          where t.session_id = p_session and t.expires_at > now()), '[]'::jsonb));
end $$;

-- PC: ritiro a lettura unica (la riga si cancella nella stessa istruzione che la restituisce).
create or replace function public.poltrona_pc_take(p_session uuid, p_secret text, p_transfer uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.poltrona_sessions%rowtype; c text; n integer;
begin
  s := public.poltrona_check(p_session, p_secret);
  if s.id is null or s.revoked or s.expires_at <= now() then
    return jsonb_build_object('status', 'gone');
  end if;
  delete from public.poltrona_transfers
   where id = p_transfer and session_id = p_session and expires_at > now()
  returning ciphertext, seq into c, n;
  if c is null then return jsonb_build_object('status', 'used'); end if;
  update public.poltrona_sessions set taken_at = now(), pc_seen_at = now() where id = p_session;
  return jsonb_build_object('status', 'ok', 'seq', n, 'ciphertext', c);
end $$;

-- PC: fine sessione (dopo il ritiro o "Chiudi"). Con il segreto giusto la sessione si revoca.
create or replace function public.poltrona_pc_end(p_session uuid, p_secret text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.poltrona_sessions%rowtype;
begin
  s := public.poltrona_check(p_session, p_secret);
  if s.id is not null and not s.revoked then
    update public.poltrona_sessions set revoked = true where id = p_session;
  end if;
  return jsonb_build_object('status', 'gone');
end $$;

revoke all on function public.poltrona_pc_poll(uuid, text), public.poltrona_pc_take(uuid, text, uuid),
                       public.poltrona_pc_end(uuid, text) from public;
grant execute on function public.poltrona_pc_poll(uuid, text), public.poltrona_pc_take(uuid, text, uuid),
                          public.poltrona_pc_end(uuid, text) to anon, authenticated;

-- Telefono: stato della propria sessione in una chiamata (security invoker: valgono RLS e aal2).
-- null se la sessione non esiste o non è dell'utente.
create or replace function public.poltrona_phone_status(p_session uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
           'revoked', s.revoked, 'expires_at', s.expires_at, 'pc_seen_at', s.pc_seen_at,
           'sent_at', s.sent_at, 'taken_at', s.taken_at,
           'pending', (select count(*) from public.poltrona_transfers t where t.session_id = s.id and t.expires_at > now()))
    from public.poltrona_sessions s where s.id = p_session;
$$;
revoke all on function public.poltrona_phone_status(uuid) from public, anon;
grant execute on function public.poltrona_phone_status(uuid) to authenticated;

-- Pulizia periodica se pg_cron c'è (su Supabase dalla 0006); altrimenti basta quella all'inserimento.
do $do$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $q$select cron.unschedule('poltrona-pulizia') where exists (select 1 from cron.job where jobname = 'poltrona-pulizia')$q$;
    execute $q$select cron.schedule('poltrona-pulizia', '*/10 * * * *', $c$
      delete from public.poltrona_transfers where expires_at < now();
      delete from public.poltrona_sessions where expires_at < now() - interval '1 hour';
      delete from public.poltrona_usage where day < current_date - 2;
    $c$)$q$;
  end if;
end $do$;
