-- Prove del trasferimento telefono → PC "In poltrona", modalità A (migrazione 0015). Solo dati sintetici.
\set ON_ERROR_STOP 1

create or replace function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'FALLITO: %', what; end if;
  raise notice 'ok: %', what;
end $$;

-- Esegue l'istruzione e restituisce il messaggio d'errore ('' se è passata).
create or replace function pg_temp.err(stmt text) returns text language plpgsql as $$
begin
  execute stmt;
  return '';
exception when others then
  return sqlerrm;
end $$;

-- Impronta del segreto come la calcola il PC: primi 16 byte di sha256(segreto UTF-8), in esadecimale per l'insert.
create or replace function pg_temp.h(secret text) returns text language sql as $$
  select '\x' || encode(substring(sha256(convert_to(secret, 'UTF8')) from 1 for 16), 'hex')
$$;
-- Chiave pubblica P-256 finta ma ben formata (65 byte, prefisso 04).
create or replace function pg_temp.pub(n int) returns text language sql as $$
  select '\x04' || repeat(lpad(to_hex(n), 2, '0'), 64)
$$;

create or replace function pg_temp.as_anon() returns void language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', '{"role":"anon"}', false);
  execute 'set role anon';
end $$;

create or replace function pg_temp.new_session(id text, secret text, minutes int default 10) returns text language plpgsql as $$
begin
  return pg_temp.err(format(
    'insert into public.poltrona_sessions (id, pc_secret_hash, phone_pub, expires_at) values (%L, %L, %L, now() + %L::interval)',
    id, pg_temp.h(secret), pg_temp.pub(1), minutes || ' minutes'));
end $$;

create or replace function pg_temp.put(id text, session text, len int default 100) returns text language plpgsql as $$
begin
  return pg_temp.err(format(
    'insert into public.poltrona_transfers (id, session_id, seq, ciphertext) values (%L, %L, 1, %L)', id, session, repeat('A', len)));
end $$;

reset role;
insert into auth.users (id, email) values
  ('a1a1a1a1-0000-4000-8000-000000000001', 'poltrona-a@example.com'),
  ('b2b2b2b2-0000-4000-8000-000000000002', 'poltrona-b@example.com')
on conflict do nothing;

\set A '''a1a1a1a1-0000-4000-8000-000000000001'''
\set B '''b2b2b2b2-0000-4000-8000-000000000002'''
\set SEC '''segreto-sintetico-pc-0001'''

-- ===== Struttura: nessuna colonna in chiaro oltre il contratto =====
select pg_temp.check((select array_agg(column_name::text order by column_name) from information_schema.columns
  where table_schema = 'public' and table_name = 'poltrona_sessions')
  = array['created_at','expires_at','id','mode','owner_id','pc_failures','pc_secret_hash','pc_seen_at','phone_pub','revoked','sent_at','taken_at'],
  'poltrona_sessions: solo le colonne del contratto (nessuna etichetta, nessun nome, nessun testo)');
select pg_temp.check((select array_agg(column_name::text order by column_name) from information_schema.columns
  where table_schema = 'public' and table_name = 'poltrona_transfers')
  = array['ciphertext','created_at','expires_at','id','owner_id','seq','session_id'],
  'poltrona_transfers: solo testo cifrato e metadati');
select pg_temp.check((select array_agg(column_name::text order by column_name) from information_schema.columns
  where table_schema = 'public' and table_name = 'poltrona_usage')
  = array['day','owner_id','sends','sessions'], 'poltrona_usage: solo contatori');
select pg_temp.check((select bool_and(relrowsecurity) from pg_class where relname in ('poltrona_sessions','poltrona_transfers','poltrona_usage')),
  'RLS attiva sulle tre tabelle');

-- ===== Anonimo (il PC): niente tabelle =====
select pg_temp.as_anon();
select test_expect_denied('select * from public.poltrona_sessions', 'anon non legge poltrona_sessions');
select test_expect_denied('select * from public.poltrona_transfers', 'anon non legge poltrona_transfers');
select test_expect_denied('select * from public.poltrona_usage', 'anon non legge poltrona_usage');
select test_expect_denied($$insert into public.poltrona_sessions (id, pc_secret_hash, phone_pub, expires_at) values (gen_random_uuid(), '\x00', '\x00', now())$$, 'anon non crea sessioni');
select test_expect_denied($$select public.poltrona_phone_status(gen_random_uuid())$$, 'anon non chiama poltrona_phone_status');
select test_expect_denied($$select public.poltrona_check(gen_random_uuid(), 'x')$$, 'anon non chiama poltrona_check');
select pg_temp.check(public.poltrona_pc_poll('c0c0c0c0-0000-4000-8000-000000000000', 'qualsiasi-segreto-xx') ->> 'status' = 'waiting',
  'poll su sessione non ancora creata: waiting');

-- ===== aal1: rifiutato =====
select test_login(:A, 'aal1');
select pg_temp.check(pg_temp.new_session('c1000000-0000-4000-8000-000000000001', :SEC) like '%row-level security%', 'aal1 non crea sessioni');
select pg_temp.check((select count(*) = 0 from public.poltrona_sessions), 'aal1 non vede sessioni');

-- ===== Flusso normale =====
select test_login(:A);
select pg_temp.check(pg_temp.new_session('c1000000-0000-4000-8000-000000000001', :SEC) = '', 'il telefono (aal2) crea la sessione');
select pg_temp.check((select mode = 'A' and not revoked and pc_failures = 0 and taken_at is null and sent_at is null
  and expires_at <= created_at + interval '15 minutes' from public.poltrona_sessions where id = 'c1000000-0000-4000-8000-000000000001'),
  'valori iniziali decisi dal server');
select pg_temp.check((public.poltrona_phone_status('c1000000-0000-4000-8000-000000000001') ->> 'pc_seen_at') is null, 'phone_status: PC non ancora visto');

select pg_temp.as_anon();
select pg_temp.check((select r ->> 'status' = 'paired' and r ->> 'phone_pub' = translate(encode(decode(substring(pg_temp.pub(1) from 3), 'hex'), 'base64'), E'\n', '')
  and r -> 'pending' = '[]'::jsonb and position(E'\n' in r ->> 'phone_pub') = 0
  from (select public.poltrona_pc_poll('c1000000-0000-4000-8000-000000000001', :SEC) as r) x), 'poll del PC: paired, chiave del telefono in base64 senza a capo');

select test_login(:A);
select pg_temp.check((public.poltrona_phone_status('c1000000-0000-4000-8000-000000000001') ->> 'pc_seen_at') is not null, 'phone_status: PC visto');
select pg_temp.check(pg_temp.put('d1000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001') = '', 'il telefono carica la nota cifrata');
select pg_temp.check((public.poltrona_phone_status('c1000000-0000-4000-8000-000000000001') ->> 'pending')::int = 1, 'phone_status: 1 in attesa');
select pg_temp.check(pg_temp.put('d1000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-000000000001') = 'gia-inviata', 'modalità A: una sola nota per sessione');
select test_expect_denied($$update public.poltrona_transfers set ciphertext = 'manomesso-manomesso-x'$$, 'il telefono non modifica la nota caricata');
select test_expect_denied($$update public.poltrona_sessions set expires_at = now() + interval '1 day'$$, 'il telefono non allunga la scadenza');
select test_expect_denied($$update public.poltrona_sessions set taken_at = now()$$, 'il telefono non segna il ritiro');
select test_expect_denied($$update public.poltrona_sessions set pc_failures = 0$$, 'il telefono non azzera gli errori');

select pg_temp.as_anon();
select pg_temp.check((select r -> 'pending' = '[{"id": "d1000000-0000-4000-8000-000000000001", "seq": 1}]'::jsonb
  from (select public.poltrona_pc_poll('c1000000-0000-4000-8000-000000000001', :SEC) as r) x), 'poll: la nota in attesa, senza testo cifrato');
select pg_temp.check((select r ->> 'status' = 'ok' and r ->> 'ciphertext' = repeat('A', 100) and (r ->> 'seq')::int = 1
  from (select public.poltrona_pc_take('c1000000-0000-4000-8000-000000000001', :SEC, 'd1000000-0000-4000-8000-000000000001') as r) x),
  'take: il PC ritira la nota');
select pg_temp.check(public.poltrona_pc_take('c1000000-0000-4000-8000-000000000001', :SEC, 'd1000000-0000-4000-8000-000000000001') ->> 'status' = 'used',
  'take due volte: used');
select pg_temp.check(public.poltrona_pc_take('c1000000-0000-4000-8000-000000000001', :SEC, gen_random_uuid()) ->> 'status' = 'used',
  'take di una nota inesistente: used');

reset role;
select pg_temp.check((select count(*) = 0 from public.poltrona_transfers), 'dopo il ritiro la riga è cancellata dal DB');
select pg_temp.check((select taken_at is not null from public.poltrona_sessions where id = 'c1000000-0000-4000-8000-000000000001'), 'taken_at segnato al ritiro');
select test_login(:A);
select pg_temp.check((select (r ->> 'taken_at') is not null and (r ->> 'pending')::int = 0 and not (r ->> 'revoked')::boolean
  from (select public.poltrona_phone_status('c1000000-0000-4000-8000-000000000001') as r) x), 'phone_status: ritirata');
select pg_temp.check(pg_temp.put('d1000000-0000-4000-8000-000000000003', 'c1000000-0000-4000-8000-000000000001') = 'gia-inviata', 'dopo il ritiro non si invia di nuovo');

select pg_temp.as_anon();
select pg_temp.check(public.poltrona_pc_end('c1000000-0000-4000-8000-000000000001', :SEC) ->> 'status' = 'gone', 'end dal PC');
select pg_temp.check(public.poltrona_pc_poll('c1000000-0000-4000-8000-000000000001', :SEC) ->> 'status' = 'gone', 'poll dopo end: gone');
select test_login(:A);
select pg_temp.check((public.poltrona_phone_status('c1000000-0000-4000-8000-000000000001') ->> 'revoked')::boolean, 'phone_status: chiusa dal PC');
select test_login(:A, 'aal1');
select pg_temp.check(public.poltrona_phone_status('c1000000-0000-4000-8000-000000000001') is null, 'aal1: lo stato non si legge nemmeno per il proprietario');
select test_login(:A);
select pg_temp.check(pg_temp.err($$update public.poltrona_sessions set revoked = false where id = 'c1000000-0000-4000-8000-000000000001'$$) = 'sessione-revocata',
  'una revoca non si annulla');

-- ===== Isolamento tra utenti =====
select test_login(:B);
select pg_temp.check((select count(*) = 0 from public.poltrona_sessions), 'B non vede le sessioni di A');
select pg_temp.check(public.poltrona_phone_status('c1000000-0000-4000-8000-000000000001') is null, 'B non legge lo stato della sessione di A');
select pg_temp.check(pg_temp.put('d2000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001') <> '', 'B non carica note nella sessione di A');
select pg_temp.check(pg_temp.err($$insert into public.poltrona_sessions (id, owner_id, pc_secret_hash, phone_pub, expires_at) values
  ('c2000000-0000-4000-8000-000000000009', 'a1a1a1a1-0000-4000-8000-000000000001', '\x00112233445566778899aabbccddeeff', ('\x04' || repeat('01', 64))::bytea, now() + interval '5 minutes')$$)
  <> '', 'B non crea sessioni a nome di A');
select test_login(:A);
select pg_temp.check(pg_temp.new_session('c1000000-0000-4000-8000-000000000002', :SEC) = '', 'A: seconda sessione');
select test_login(:B);
update public.poltrona_sessions set revoked = true where id = 'c1000000-0000-4000-8000-000000000002';
delete from public.poltrona_sessions where id = 'c1000000-0000-4000-8000-000000000002';
reset role;
select pg_temp.check((select not revoked from public.poltrona_sessions where id = 'c1000000-0000-4000-8000-000000000002'), 'B non revoca né cancella la sessione di A');
select test_login(:B);
select pg_temp.check(pg_temp.new_session('c1000000-0000-4000-8000-000000000002', :SEC) <> '', 'B non riusa l''id di una sessione di A');

-- ===== Segreto sbagliato: gone, 5 errori → revoca (e la nota sparisce) =====
select test_login(:A);
select pg_temp.check(pg_temp.put('d1000000-0000-4000-8000-000000000010', 'c1000000-0000-4000-8000-000000000002') = '', 'A carica una nota (sessione 2)');
select pg_temp.as_anon();
select pg_temp.check(public.poltrona_pc_poll('c1000000-0000-4000-8000-000000000002', 'segreto-sbagliato-000001') ->> 'status' = 'gone', 'segreto sbagliato: gone');
select pg_temp.check(public.poltrona_pc_take('c1000000-0000-4000-8000-000000000002', 'segreto-sbagliato-000002', 'd1000000-0000-4000-8000-000000000010') ->> 'status' = 'gone',
  'take con segreto sbagliato: gone');
select pg_temp.check(public.poltrona_pc_poll('c1000000-0000-4000-8000-000000000002', null) ->> 'status' = 'gone', 'segreto mancante: gone');
select pg_temp.check(public.poltrona_pc_poll('c1000000-0000-4000-8000-000000000002', :SEC) ->> 'status' = 'paired', 'dopo 3 errori il segreto giusto funziona ancora');
reset role;
select pg_temp.check((select pc_failures = 3 and not revoked from public.poltrona_sessions where id = 'c1000000-0000-4000-8000-000000000002'), '3 errori contati');
select pg_temp.as_anon();
select pg_temp.check(public.poltrona_pc_end('c1000000-0000-4000-8000-000000000002', 'segreto-sbagliato-000004') ->> 'status' = 'gone', 'end con segreto sbagliato: gone (4° errore)');
select pg_temp.check(public.poltrona_pc_poll('c1000000-0000-4000-8000-000000000002', 'x') ->> 'status' = 'gone', 'segreto troppo corto: gone (5° errore)');
reset role;
select pg_temp.check((select pc_failures = 5 and revoked from public.poltrona_sessions where id = 'c1000000-0000-4000-8000-000000000002'), '5 errori: sessione revocata');
select pg_temp.check((select count(*) = 0 from public.poltrona_transfers where session_id = 'c1000000-0000-4000-8000-000000000002'), 'revoca per errori: nota cancellata');
select pg_temp.as_anon();
select pg_temp.check(public.poltrona_pc_poll('c1000000-0000-4000-8000-000000000002', :SEC) ->> 'status' = 'gone', 'dopo la revoca anche il segreto giusto: gone');
select pg_temp.check(public.poltrona_pc_take('c1000000-0000-4000-8000-000000000002', :SEC, 'd1000000-0000-4000-8000-000000000010') ->> 'status' = 'gone', 'take dopo revoca: gone');

-- ===== Revoca dal telefono: la nota non ritirata sparisce =====
select test_login(:A);
select pg_temp.check(pg_temp.new_session('c1000000-0000-4000-8000-000000000003', :SEC) = '', 'A: terza sessione');
select pg_temp.check(pg_temp.put('d1000000-0000-4000-8000-000000000020', 'c1000000-0000-4000-8000-000000000003') = '', 'nota caricata');
update public.poltrona_sessions set revoked = true where id = 'c1000000-0000-4000-8000-000000000003';
select pg_temp.check((select count(*) = 0 from public.poltrona_transfers where session_id = 'c1000000-0000-4000-8000-000000000003'), 'revoca dal telefono: nota non ritirata cancellata');
select pg_temp.check(pg_temp.put('d1000000-0000-4000-8000-000000000021', 'c1000000-0000-4000-8000-000000000003') = 'sessione-revocata', 'dopo la revoca non si carica');
select pg_temp.as_anon();
select pg_temp.check(public.poltrona_pc_take('c1000000-0000-4000-8000-000000000003', :SEC, 'd1000000-0000-4000-8000-000000000020') ->> 'status' = 'gone', 'take dopo revoca dal telefono: gone');

-- ===== Scadenza =====
select test_login(:A);
select pg_temp.check(pg_temp.new_session('c1000000-0000-4000-8000-000000000004', :SEC) = '', 'A: sessione che scadrà');
select pg_temp.check(pg_temp.put('d1000000-0000-4000-8000-000000000030', 'c1000000-0000-4000-8000-000000000004') = '', 'nota caricata');
reset role;
select pg_temp.check((select t.expires_at <= s.expires_at from public.poltrona_transfers t join public.poltrona_sessions s on s.id = t.session_id
  where t.id = 'd1000000-0000-4000-8000-000000000030'), 'la nota non dura più della sessione');
update public.poltrona_sessions set created_at = now() - interval '12 minutes', expires_at = now() - interval '1 second' where id = 'c1000000-0000-4000-8000-000000000004';
select pg_temp.as_anon();
select pg_temp.check(public.poltrona_pc_poll('c1000000-0000-4000-8000-000000000004', :SEC) ->> 'status' = 'gone', 'poll dopo la scadenza: gone');
select pg_temp.check(public.poltrona_pc_take('c1000000-0000-4000-8000-000000000004', :SEC, 'd1000000-0000-4000-8000-000000000030') ->> 'status' = 'gone', 'take dopo la scadenza: gone');
select test_login(:A);
select pg_temp.check(pg_temp.put('d1000000-0000-4000-8000-000000000031', 'c1000000-0000-4000-8000-000000000005') = 'sessione-scaduta', 'carico su sessione inesistente: sessione-scaduta');

-- Limiti di scadenza: mai oltre 15 minuti, mai nel passato.
select pg_temp.check(pg_temp.new_session('c1000000-0000-4000-8000-000000000006', :SEC, 600) = '', 'scadenza chiesta a 10 ore: accettata ma ridotta');
select pg_temp.check((select expires_at <= now() + interval '15 minutes' from public.poltrona_sessions where id = 'c1000000-0000-4000-8000-000000000006'),
  'scadenza ridotta a 15 minuti al massimo');
select pg_temp.check(pg_temp.new_session('c1000000-0000-4000-8000-000000000007', :SEC, -1) = 'sessione-scaduta', 'scadenza nel passato: rifiutata');
select pg_temp.check(pg_temp.err($$insert into public.poltrona_sessions (id, pc_secret_hash, phone_pub, expires_at) values
  ('c1000000-0000-4000-8000-000000000008', '\x0011', ('\x04' || repeat('01', 64))::bytea, now() + interval '5 minutes')$$) = 'qr-non-valido', 'impronta del segreto di lunghezza sbagliata: rifiutata');
select pg_temp.check(pg_temp.err($$insert into public.poltrona_sessions (id, pc_secret_hash, phone_pub, expires_at) values
  ('c1000000-0000-4000-8000-000000000008', '\x00112233445566778899aabbccddeeff', ('\x02' || repeat('01', 64))::bytea, now() + interval '5 minutes')$$) = 'qr-non-valido', 'chiave del telefono non P-256 non compressa: rifiutata');
select pg_temp.check(pg_temp.err($$insert into public.poltrona_sessions (id, pc_secret_hash, phone_pub, expires_at, revoked, taken_at, pc_failures) values
  ('c1000000-0000-4000-8000-000000000008', '\x00112233445566778899aabbccddeeff', ('\x04' || repeat('01', 64))::bytea, now() + interval '5 minutes', true, now(), 4)$$) = '', 'inserimento con campi del server forzati');
select pg_temp.check((select not revoked and taken_at is null and pc_failures = 0 from public.poltrona_sessions where id = 'c1000000-0000-4000-8000-000000000008'),
  'i campi del server non si forzano dal telefono');

-- ===== Limiti =====
-- Attive ora per A: 6 e 8 (1, 2, 3 revocate, 4 scaduta) → la terza passa, la quarta no.
select pg_temp.check(pg_temp.new_session('c1000000-0000-4000-8000-000000000009', :SEC) = '', 'terza postazione attiva');
select pg_temp.check(pg_temp.new_session('c1000000-0000-4000-8000-00000000000a', :SEC) = 'troppe-postazioni', 'quarta postazione attiva: troppe-postazioni');
select test_login(:B);
select pg_temp.check(pg_temp.new_session('c2000000-0000-4000-8000-000000000001', :SEC) = '', 'il limite è per utente: B crea la sua');
select pg_temp.check(pg_temp.put('d2000000-0000-4000-8000-000000000002', 'c2000000-0000-4000-8000-000000000001', 65537) = 'troppo-grande', 'testo cifrato oltre 64 KB: troppo-grande');
select pg_temp.check(pg_temp.put('d2000000-0000-4000-8000-000000000002', 'c2000000-0000-4000-8000-000000000001', 10) like '%check constraint%', 'testo cifrato troppo corto: rifiutato');
select pg_temp.check(pg_temp.err($$insert into public.poltrona_transfers (id, session_id, seq, ciphertext) values
  ('d2000000-0000-4000-8000-000000000003', 'c2000000-0000-4000-8000-000000000001', 2, repeat('A', 100))$$) like '%check constraint%', 'modalità A: seq solo 1');
select pg_temp.check(pg_temp.put('d2000000-0000-4000-8000-000000000002', 'c2000000-0000-4000-8000-000000000001', 65536) = '', 'testo cifrato di 64 KB esatti: accettato');
-- 300 invii al giorno (contatore che sopravvive al ritiro).
reset role;
update public.poltrona_usage set sends = 300 where owner_id = :B and day = current_date;
select test_login(:B);
select pg_temp.check(pg_temp.new_session('c2000000-0000-4000-8000-000000000002', :SEC) = '', 'B: altra sessione');
select pg_temp.check(pg_temp.put('d2000000-0000-4000-8000-000000000004', 'c2000000-0000-4000-8000-000000000002') = 'troppe-postazioni', '301° invio del giorno: rifiutato');
reset role;
update public.poltrona_usage set sessions = 300 where owner_id = :B and day = current_date;
update public.poltrona_sessions set revoked = true where owner_id = :B;
select test_login(:B);
select pg_temp.check(pg_temp.new_session('c2000000-0000-4000-8000-000000000003', :SEC) = 'troppe-postazioni', '301° abbinamento del giorno: rifiutato');
select test_expect_denied('select * from public.poltrona_usage', 'il telefono non legge né azzera i contatori');

-- ===== Pulizia =====
reset role;
update public.poltrona_sessions set created_at = now() - interval '100 minutes', expires_at = now() - interval '90 minutes' where id = 'c1000000-0000-4000-8000-000000000004';
select test_login(:A);
update public.poltrona_sessions set revoked = true where id = 'c1000000-0000-4000-8000-000000000009';
select pg_temp.check(pg_temp.new_session('c1000000-0000-4000-8000-00000000000b', :SEC) = '', 'A: nuova sessione dopo una revoca');
reset role;
select pg_temp.check((select count(*) = 0 from public.poltrona_sessions where id = 'c1000000-0000-4000-8000-000000000004')
  and (select count(*) = 0 from public.poltrona_transfers where session_id = 'c1000000-0000-4000-8000-000000000004'),
  'sessioni scadute da più di un''ora (e le loro note) cancellate al primo inserimento');

-- ===== Cancellazione dell'account: tutto via =====
delete from auth.users where id in (:A, :B);
select pg_temp.check((select count(*) = 0 from public.poltrona_sessions) and (select count(*) = 0 from public.poltrona_transfers)
  and (select count(*) = 0 from public.poltrona_usage), 'cancellazione dell''account: sessioni, note e contatori cancellati');
