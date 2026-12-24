// Prove della logica pura: node --test supabase/pipeline/logica.prova.mjs
// (il nome non è *.test.mjs perché le prove dell'app, con vitest, non devono raccoglierle)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ambienteProtetto, avvisi, candidate, classifica, connessione, controllaFile, controllaSql, controllaVerifica, controlloPrima, controlloStato, errorePubblico, istruzioni, piano, righeCalate, ripulisci, stessaLista, toccaDati, varianti } from './logica.mjs'

const config = { primaControllata: '0003', rinviate: { '0002': 'x' }, numeriRiservati: { '0005': 'x' }, fuoriOrdine: ['0005'], maiApplicate: {} }
const ok = (file, extra = {}) => controllaFile({ file, base: null, verifiche: {}, config, ...extra })
const catena = { '0001_a.sql': 'select 1', '0002_b.sql': 'select 1', '0003_c.sql': 'create table t(i int);' }

test('istruzioni: commenti, stringhe e corpi non sono comandi', () => {
  const t = (s) => istruzioni(s).map((x) => x.testo)
  assert.deepEqual(t("-- drop table a;\n/* x /* y */ ; */ select ';' ; select 'it''s; ok'"), ["select ''", "select ''"])
  assert.deepEqual(t("select E'\\'; drop table a;'; select 2"), ["select e''", 'select 2'])
  assert.deepEqual(t("select 'a\\'; select 2"), ["select ''", 'select 2'])
  assert.deepEqual(t('do $x$ begin delete from a; $$ ; $$ end $x$; select $1'), ["do ''", 'select $1'])
  assert.deepEqual(t('select a$b$c; select "x;y"'), ['select a$b$c', 'select "x y"'])
  for (const rotto of ["select 'a", 'do $$ begin', '/* a', 'select "a']) assert.throws(() => istruzioni(rotto))
})

test('SQL vietato e distruttivo', () => {
  for (const s of ['begin; select 1; commit;', 'ROLLBACK', 'create index concurrently i on t(a)', 'vacuum t', 'alter system set a = 1', 'set role anon', 'copy t from stdin', '\\i altro.sql', 'delete from supabase_migrations.schema_migrations', 'create /* x */ index /* y */ concurrently i on t(a)', '', '-- solo commento'])
    assert.ok(controllaSql(s).length, s)
  const distruttive = ['drop table a', 'DROP  TABLE if exists a', 'drop schema a cascade', 'truncate a', 'delete from a', 'alter table a drop column b', 'alter table a drop b', 'alter table a add c int, drop if exists b', 'alter table a alter column b type text', 'alter table a alter b set data type text', 'alter table a rename to b', 'with x as (delete from a returning *) insert into b select * from x', 'merge into a using b on true when matched then delete', 'drop owned by postgres', 'do $$ begin if true then drop table a; end if; end $$', "do $$ begin execute 'drop table a'; end $$", 'do $$ begin drop table a; end $$', 'drop function f() cascade']
  for (const s of distruttive) {
    assert.ok(controllaSql(s).length, s)
    assert.deepEqual(controllaSql(`-- DISTRUTTIVA: colonna mai usata, copia fatta\n${s}`), [], s)
    assert.ok(controllaSql(`-- DISTRUTTIVA:\n${s}`).length, `senza motivo: ${s}`)
  }
  for (const s of ['alter table a disable row level security', 'alter table a no force row level security', 'alter role anon bypassrls', 'grant select on a to anon', 'grant select (x) on table a to authenticated, public', 'grant all on all tables in schema public to anon', 'grant service_role to anon', 'drop policy if exists p on a', 'drop policy p on a; create policy q on a using (true)', 'do $$ begin alter table a disable row level security; end $$']) {
    assert.match(controllaSql(s).join(), /SICUREZZA/, s)
    assert.deepEqual(controllaSql(`-- SICUREZZA: tabella pubblica di proposito\n${s}`), [], s)
  }
  for (const s of ['grant execute on function f() to anon', 'revoke truncate on a from anon', 'drop policy if exists p on public.a; create policy p on a using (true)', 'grant select on a to authenticated', 'create policy p on a for delete to authenticated using (true)', "do $$ begin execute 'select cron.schedule(''x'', ''* * * * *'', ''delete from a'')'; end $$", 'alter table a drop constraint if exists c', 'alter table a alter b drop default', 'create function f() returns void language plpgsql as $$ begin delete from a; truncate b; end $$', 'set local lock_timeout = 1', "comment on table a is 'drop table a; begin;'", 'alter table a enable row level security'])
    assert.deepEqual(controllaSql(s), [], s)
})

test('dati: quali migrazioni chiedono una verifica', () => {
  for (const s of ['insert into a values (1)', 'with x as (select 1) insert into a select * from x', 'select public.riempi()', 'do $$ begin update a set b = 1; end $$', 'do $$ begin perform f(); end $$']) assert.ok(toccaDati(s), s)
  for (const s of ['create table a(i int)', "create function f() returns void language sql as 'delete from a'"]) assert.ok(!toccaDati(s), s)
})

test('file: nomi, numeri, modifiche a quelli già su main', () => {
  assert.deepEqual(ok(catena), [])
  assert.match(ok({ ...catena, '4_x.sql': '' })[0], /nome/)
  assert.match(ok({ ...catena, '0003_d.sql': 'create table u(i int)' }).join(), /due file/)
  assert.match(ok({ '0001_a.sql': '', '0003_c.sql': catena['0003_c.sql'] }).join(), /0002: numero mancante/)
  const sei = { ...catena, '0004_d.sql': 'create table d(i int)', '0006_f.sql': 'create table f(i int)' }
  assert.deepEqual(ok(sei), [])
  const base = { base: catena, numeriBase: ['0001', '0002', '0003'] }
  assert.deepEqual(ok(sei, base), [])
  assert.match(ok({ ...catena, '0001_a.sql': 'select 2' }, base).join(), /non si può modificare/)
  assert.deepEqual(ok({ ...catena, '0003_c.sql': 'create table t2(i int)' }, { ...base, config: { ...config, maiApplicate: { '0003': 'fallita' } } }), [])
  assert.match(ok({ '0001_a.sql': 'select 1', '0002_b2.sql': 'select 1', '0003_c.sql': catena['0003_c.sql'] }, base).join(), /cancellare o rinominare/)
  assert.deepEqual(ok({ ...sei, '0005_e.sql': 'create table e(i int)' }, { base: sei, numeriBase: ['0006'] }), [])
  assert.match(ok(sei, { ...base, numeriBase: ['0003', '0007'] }).join(), /più basso/)
  assert.match(ok({ ...catena, '0004_d.sql': 'insert into t values (1)' }).join(), /verifiche\/0004/)
  assert.deepEqual(ok({ ...catena, '0004_d.sql': 'insert into t values (1)' }, { verifiche: { '0004': 'select 1' } }), [])
  assert.match(ok({ ...catena, '0004_d.sql': 'insert into t values (1)' }, { verifiche: { '0004': '-- niente' } }).join(), /è vuota/)
})

const S0 = {}, S1 = { a: '1' }, S2 = { a: '1', b: '1' }, S3 = { a: '2', b: '1' }
const passi = [{ file: '0001_a.sql', prima: S0, dopo: S1 }, { file: '0002_b.sql', prima: S1, dopo: S2 }, { file: '0003_v.sql', prima: S2, dopo: S2 }, { file: '0004_c.sql', prima: S2, dopo: S3 }]
const stati = (reale) => classifica(passi, reale).map((c) => c.stato)

test('riconciliazione: chi è presente, superato, assente, parziale', () => {
  assert.deepEqual(stati(S3), ['superata', 'presente', 'vuota', 'presente'])
  assert.deepEqual(stati(S2), ['presente', 'presente', 'vuota', 'assente'])
  assert.deepEqual(stati(S0), ['assente', 'assente', 'vuota', 'assente'])
  assert.deepEqual(stati({ a: 'x', b: '1' }), ['assente', 'presente', 'vuota', 'assente'])
  const due = [{ file: '0001_a.sql', prima: {}, dopo: { a: '1', b: '1' } }]
  assert.deepEqual(classifica(due, { a: '1' })[0], { file: '0001_a.sql', stato: 'parziale', mancanti: ['b'], delta: ['a', 'b'] })
  assert.deepEqual(candidate(classifica(passi, S3), () => true).V, ['0001_a.sql', '0002_b.sql', '0003_v.sql', '0004_c.sql'])
  assert.deepEqual(candidate(classifica(passi, S3), () => false).V, ['0001_a.sql', '0002_b.sql', '0004_c.sql'])
  assert.deepEqual(candidate(classifica(passi, S2), () => true).V, ['0001_a.sql', '0002_b.sql'], 'una vuota dopo l’ultima presente non si dà per fatta')
})

test('piano: storico, rinviate, fuori ordine', () => {
  const f = ['0001_a.sql', '0002_b.sql', '0003_c.sql', '0004_d.sql', '0005_e.sql', '0006_f.sql']
  const h = (...v) => v.map((x) => ({ version: x, name: f.find((n) => n.startsWith(x))?.slice(5, -4) ?? 'boh' }))
  const p = (storico, tabelleEsistono = true) => piano({ file: f, storico, tabelleEsistono, config })
  assert.match(p([]).blocco, /riconciliazione/)
  assert.deepEqual(p([], false).P, f.filter((x) => x !== '0002_b.sql'))
  assert.match(p(h('0001', '0099')).blocco, /0099/)
  assert.match(p([{ version: '0001', name: 'altro' }]).blocco, /altro/)
  assert.deepEqual(p(h('0001', '0003')), { H: ['0001_a.sql', '0003_c.sql'], P: ['0004_d.sql', '0005_e.sql', '0006_f.sql'], rinviate: ['0002_b.sql'], includeAll: false })
  assert.deepEqual(p(h('0001', '0002', '0003')).rinviate, [])
  assert.equal(p(h('0001', '0003', '0004', '0006')).includeAll, true)
  assert.match(p(h('0001', '0004')).blocco, /fuori ordine.*0003/)
})

test('una "vuota" già nello storico ci resta, una nuova no', () => {
  const classi = [{ file: '0001_a.sql', stato: 'presente' }, { file: '0002_dati.sql', stato: 'vuota' }]
  assert.deepEqual(candidate(classi, () => true).V, ['0001_a.sql'])
  assert.deepEqual(candidate(classi, () => false, (f) => f === '0002_dati.sql').V, ['0001_a.sql', '0002_dati.sql'])
})

test('comandi nascosti nei blocchi DO', () => {
  const corpi = ['begin delete from public.records where deleted = case when true then true else false end; end',
    'begin for r in delete from public.records returning * loop perform 1; end loop; end',
    'begin merge into a using b on a.i = b.i when matched then delete; end',
    'begin alter table a alter column b type int using case when true then 1 else 2 end; end']
  for (const c of corpi) assert.match(controllaSql(`do $$ ${c} $$`).join(), /DISTRUTTIVA/, c)
  for (const c of [...corpi.slice(0, 3), "begin update a set b = case when true then '' else b end; end"]) assert.ok(toccaDati(`do $$ ${c} $$`), c)
  assert.deepEqual(controllaSql("do $$ begin if not exists (select 1 from pg_type) then create type t as enum ('a'); end if; end $$"), [])
})

test('prima di applicare: cambi a mano, oggetti già presenti, estranei', () => {
  const v = { z: '0' }, H = { z: '0', 'tabella:public.a': '1' }, HP = { ...H, 'tabella:public.b': '1' }
  const c = (reale) => controlloPrima({ vergine: v, attesoH: H, attesoHP: HP, reale })
  assert.deepEqual(c({ ...H, z: 'altra versione di Supabase', 'tabella:public.mia': '1' }).blocco, '')
  assert.match(c(HP).blocco, /già presenti/)
  assert.match(c({ z: '0', 'tabella:public.a': '2' }).blocco, /fuori dalle migrazioni/)
  assert.match(c({ z: '0' }).blocco, /fuori dalle migrazioni/)
  assert.deepEqual(c({ ...H, 'regola:public.a.aperta': '1' }).diff, [{ chiave: 'regola:public.a.aperta', tipo: 'estraneo' }])
})

test('facoltative, estensioni accese a mano, controlli di sempre', () => {
  const v = { 'ruolo:anon': 'membro di=nessuno' }, atteso = { ...v, 'tabella:public.a': '1', 'sveglia:s': 'x' }
  const c = (reale) => controlloStato({ vergine: v, atteso, reale, facoltative: { 'sveglia:s': 'motivo' }, altre: ['estensione:e'] })
  assert.equal(c(atteso).blocco, '')
  const senza = c({ ...v, 'tabella:public.a': '1', 'estensione:e': 'extensions' })
  assert.equal(senza.blocco, '')
  assert.equal(senza.facoltative.length, 2)
  assert.ok(c({ ...atteso, 'sveglia:s': 'diversa' }).blocco)
  assert.ok(c({ ...atteso, 'ruolo:anon': 'SALTA LA RLS; membro di=nessuno' }).blocco)
  assert.ok(c({ ...atteso, 'riscrittura:public.a.spia': '1' }).blocco)
  assert.deepEqual(avvisi(v, { ...v, 'vista:public.b': '1' }, new Set()).map((x) => x.chiave), ['vista:public.b'])
  const p = [{ file: '0001_a.sql', prima: {}, dopo: { 'estensione:e': 'x', 'tabella:public.a': '1', 'sveglia:s': 'x' } }]
  assert.equal(classifica(p, { 'estensione:e': 'x' }, {})[0].stato, 'assente')
  assert.equal(classifica(p, { 'estensione:e': 'x', 'tabella:public.a': '1' }, { 'sveglia:s': '' })[0].stato, 'presente')
})

test('elenchi, righe calate, verifiche, ambiente GitHub', () => {
  assert.ok(stessaLista(['b', 'a'], ['a', 'b']) && !stessaLista(['a'], ['a', 'b']) && !stessaLista(['a', 'c'], ['a', 'b']))
  assert.deepEqual(righeCalate({ a: 100, b: 1, c: 1, d: 5, e: 300, f: 100, g: 7 }, { a: 95, b: 0, d: 1, e: 280, f: 89, g: 9 }, ['d']), { gravi: ['b', 'c', 'e', 'f'], lievi: ['a'] })
  assert.equal(controllaVerifica('select 1 where false'), '')
  for (const s of ['', '-- niente', 'delete from a', 'with x as (delete from a returning 1) select * from x']) assert.ok(controllaVerifica(s), s)
  const amb = (protected_branches, custom_branch_policies) => ({ deployment_branch_policy: { protected_branches, custom_branch_policies } })
  assert.equal(ambienteProtetto(amb(false, true), { branch_policies: [{ name: 'main', type: 'branch' }] }), '')
  for (const [a, r] of [[{ deployment_branch_policy: null }, null], [amb(true, false), null], [amb(false, true), { branch_policies: [] }], [amb(false, true), { branch_policies: [{ name: 'main' }, { name: '*' }] }], [amb(false, true), { branch_policies: [{ name: 'main', type: 'tag' }] }]]) assert.ok(ambienteProtetto(a, r))
})

test('errori SQL del database vero: solo frasi fisse', () => {
  const e = (t) => errorePubblico(t, 2)
  assert.equal(e('ERROR: relation "a" already exists (SQLSTATE 42P07)\nAt statement: 3\ncreate table a'), 'errore SQL 42P07 · relation "a" already exists · istruzione 2 del file')
  assert.match(e('ERROR: canceling statement due to lock timeout (SQLSTATE 55P03)'), /lock timeout/)
  for (const t of ['ERROR: caso Mario Rossi (SQLSTATE P0001)', 'ERROR: invalid input syntax for type json (SQLSTATE 22P02)\nToken "Mario" is invalid.', 'ERROR: malformed array literal: "Mario" (SQLSTATE 22P02)', 'ERROR: syntax error at or near "Mario" (SQLSTATE 42601)', 'ERROR: duplicate key value violates unique constraint "x" (SQLSTATE 23505)\nKey (name)=(Mario) already exists.'])
    assert.ok(!e(t).includes('Mario'), e(t))
})

test('connessione: solo il progetto giusto, solo con TLS', () => {
  const env = { SUPABASE_DB_PASSWORD: 'p@ss/w%rd', SUPABASE_DB_HOST: 'aws-1-eu-central-1.pooler.supabase.com', SUPABASE_PROJECT_REF: 'a'.repeat(20) }
  assert.deepEqual({ ...connessione(env, 'a'.repeat(20)), password: 0 }, { host: env.SUPABASE_DB_HOST, porta: '5432', utente: `postgres.${'a'.repeat(20)}`, db: 'postgres', password: 0, tls: true })
  for (const [k, val] of [['SUPABASE_DB_PASSWORD', ''], ['SUPABASE_DB_PASSWORD', 'riga\nriga2'], ['SUPABASE_DB_HOST', 'evil.com'], ['SUPABASE_DB_HOST', 'aws-0-x.pooler.supabase.com.evil.com'], ['SUPABASE_DB_HOST', 'evil.com/aws-0-x.pooler.supabase.com'], ['SUPABASE_PROJECT_REF', 'ABC'], ['TARGET_LOCALE_URL', 'postgresql://a:b@127.0.0.1/x']])
    assert.throws(() => connessione({ ...env, [k]: val }), k)
  assert.throws(() => connessione(env, 'b'.repeat(20)), /non è il progetto/)
  assert.equal(connessione({ TARGET_LOCALE_URL: 'postgresql://u:p%2F@localhost:5/d' }).password, 'p/')
  for (const u of ['postgresql://a:b@db.example.com/x', 'postgresql://a:b@localhost/x?host=evil.com', 'http://localhost/x']) assert.throws(() => connessione({ TARGET_LOCALE_URL: u }), undefined, u)
})

test('i messaggi non mostrano segreti né dati', () => {
  const p = 'p@ss/w%"rd'
  const t = ripulisci(`x ${p} ${encodeURIComponent(p)} ${JSON.stringify(p)} postgresql://u:zzz@h/d Key (email)=(mario (a)) already exists. invalid input syntax for type uuid: "segreto" a.b@c.it\nDETAIL: Failing row contains (1, Mario, (x)).`, varianti(p))
  for (const s of ['p@ss', 'p%40ss', 'zzz', 'mario', 'Mario', 'segreto', 'a.b@c.it']) assert.ok(!t.includes(s), `${s} in: ${t}`)
})
