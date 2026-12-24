#!/usr/bin/env node
// Collaudo della pipeline: una finta produzione (database temporaneo) nata a mano come quella
// vera, e tutti gli incidenti che la pipeline deve fermare. Mai collegato al Supabase vero.
//   node supabase/pipeline/collaudo.mjs            tutte le prove
//   node supabase/pipeline/collaudo.mjs 4 5        solo alcune
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const QUI = dirname(fileURLToPath(import.meta.url))
const VERE = join(QUI, '../migrations')
const PORTA = 55323 // finta produzione; il database di confronto usa la 55322
const PASSWORD = 'Finta/Segr3ta@%+"x'
const T = mkdtempSync(join(tmpdir(), 'collaudo-'))
const FILE = join(T, 'migrations')
const CONF = join(T, 'config.json')
const VERIF = join(T, 'verifiche')
const nudo = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(SUPABASE_(DB|PROJECT)|PG|GITHUB_STEP_SUMMARY)/.test(k)))
let uscite = ''

const url = `postgresql://postgres:${encodeURIComponent(PASSWORD)}@127.0.0.1:${PORTA}/postgres`
const env = { ...nudo, CARTELLA_MIGRAZIONI: FILE, CONFIG_PIPELINE: CONF, CARTELLA_VERIFICHE: VERIF, TARGET_LOCALE_URL: url, GITHUB_ACTIONS: '' }
const pipe = (...args) => {
  const r = spawnSync('node', [join(QUI, 'migrazioni.mjs'), ...args], { env, encoding: 'utf8', timeout: 180000 })
  uscite += r.stdout + r.stderr
  return { codice: r.status, testo: r.stdout + r.stderr }
}
function sql(testo, { utente = 'postgres', db = 'postgres', password = PASSWORD } = {}) {
  const r = spawnSync('psql', ['-XqtA', '-v', 'ON_ERROR_STOP=1', '-1'], { env: { ...nudo, PGHOST: '127.0.0.1', PGPORT: String(PORTA), PGUSER: utente, PGDATABASE: db, PGPASSWORD: password }, input: testo, encoding: 'utf8' })
  if (r.status) throw new Error(`preparazione: ${r.stderr}`)
  return r.stdout.trim()
}
function admin(...comandi) { adminIn('template1', ...comandi) }
function adminIn(db, ...comandi) {
  for (const c of comandi) {
    const r = spawnSync('psql', ['-Xqt', '-v', 'ON_ERROR_STOP=1', '-c', c], { env: { ...nudo, PGHOST: '127.0.0.1', PGPORT: String(PORTA), PGUSER: 'supabase_admin', PGDATABASE: db, PGPASSWORD: 'postgres' }, encoding: 'utf8' })
    if (r.status) throw new Error(`preparazione: ${r.stderr}`)
  }
}
const foto = (nome) => admin(`drop database if exists "${nome}" with (force)`, `alter database postgres with allow_connections false`,
  "select pg_terminate_backend(pid) from pg_stat_activity where datname = 'postgres'", `create database "${nome}" template postgres`, `alter database postgres with allow_connections true`)
const torna = (nome) => admin('drop database if exists postgres with (force)', `create database postgres template "${nome}" owner postgres`)

let falliti = 0
function verifica(cosa, vero, dettaglio = '') {
  console.log(`  ${vero ? 'ok' : 'FALLITO'}: ${cosa}`)
  if (!vero) { falliti++; console.log(dettaglio.replace(/^/gm, '      ')) }
}
const passa = (cosa, r, ...testi) => verifica(cosa, r.codice === 0 && testi.every((t) => r.testo.includes(t)), r.testo)
const ferma = (cosa, r, ...testi) => verifica(cosa, r.codice === 1 && r.testo.includes('BLOCCATO') && testi.every((t) => r.testo.includes(t)), r.testo)
const storico = () => sql("select coalesce(string_agg(version, ' ' order by version), '') from supabase_migrations.schema_migrations")
const senzaStorico = () => sql("select to_regclass('supabase_migrations.schema_migrations') is null") === 't'
const dati = () => sql(`select md5(string_agg(t, '|')) from (select (r.*)::text t from public.records r union all select (v.*)::text from public.vaults v
  union all select (o.*)::text from public.organizations o union all select (s.*)::text from public.subscriptions s union all select (u.id || u.email) from auth.users u order by 1) x`)

// Cartella delle migrazioni del finto repository: 0001-0014 più quelle della prova.
const vecchie = readdirSync(VERE).filter((f) => /^\d{4}_.*\.sql$/.test(f) && f < '0015').sort()
const vera15 = readdirSync(VERE).find((f) => f.startsWith('0015_'))
const F15 = '0015_poltrona_pc.sql'
const quindici = readFileSync(vera15 ? join(VERE, vera15) : join(QUI, 'collaudo/0015_poltrona_pc.copia.sql'), 'utf8')
function repo(extra = {}, config = {}, verifiche = {}) {
  rmSync(VERIF, { recursive: true, force: true })
  cpSync(join(QUI, 'verifiche'), VERIF, { recursive: true })
  for (const [n, s] of Object.entries(verifiche)) writeFileSync(join(VERIF, `${n}.sql`), s)
  rmSync(FILE, { recursive: true, force: true })
  mkdirSync(FILE)
  for (const f of vecchie) copyFileSync(join(VERE, f), join(FILE, f))
  for (const [f, s] of Object.entries(extra)) writeFileSync(join(FILE, f), s)
  writeFileSync(CONF, JSON.stringify({ ...JSON.parse(readFileSync(join(QUI, 'config.json'), 'utf8')), ...config }))
}
const TUTTE = vecchie.map((f) => f.slice(0, 4)).filter((n) => n !== '0006')
const cron6 = readFileSync(join(VERE, vecchie.find((f) => f.startsWith('0006'))), 'utf8')
const conf = JSON.parse(readFileSync(join(QUI, 'config.json'), 'utf8'))
const lancia = (args, extra = {}) => new Promise((ok) => {
  const p = spawn('node', [join(QUI, 'migrazioni.mjs'), ...args], { env: { ...env, ...extra } })
  let testo = ''
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (testo += d))
  p.on('close', (codice) => { uscite += testo; ok({ codice, testo }) })
})
const NUOVA = 'create table if not exists public.collaudo_nuova (id int primary key);\nalter table public.collaudo_nuova enable row level security;\n'

const prove = {
  1: ['nata a mano, storico vuoto: applica si ferma', () => {
    torna('mano')
    repo()
    ferma('applica bloccata', pipe('applica'), 'riconciliazione')
    passa('stato lo dice senza errore', pipe('stato'), 'riconciliazione')
    verifica('nessuno storico creato', senzaStorico())
  }],
  2: ['riconciliazione: registra solo ciò che è verificato', () => {
    torna('mano')
    repo({ [F15]: quindici })
    const prima = dati()
    passa('la prova elenca e non scrive', pipe('riconcilia'), 'niente è stato scritto', TUTTE.join(', '), '0006_cron_mattino.sql | rinviata')
    verifica('storico ancora assente', senzaStorico())
    passa('registra', pipe('riconcilia', '--registra'), 'Registrate nello storico')
    verifica('nello storico esattamente quelle eseguite', storico() === TUTTE.join(' '), storico())
    verifica('dati identici', dati() === prima)
    passa('ripeterla non fa niente', pipe('riconcilia', '--registra'), 'già allineato')
    repo()
    passa('poi applica trova tutto a posto', pipe('applica'), 'già aggiornato')
    passa('e stato conferma', pipe('stato'), 'esattamente quello previsto')
    // Permessi predefiniti storici, 0006 eseguita davvero e 0005 mai eseguita.
    torna('vergine_storici')
    for (const f of vecchie.filter((x) => !x.startsWith('0005'))) sql(readFileSync(join(VERE, f), 'utf8'))
    passa('riconosce la 0006 presente, la 0005 assente e i permessi storici', pipe('riconcilia', '--registra'), '0005_notifica_mattino.sql | non presente', 'permessi "storici"')
    verifica('storico giusto', storico() === vecchie.map((f) => f.slice(0, 4)).filter((n) => n !== '0005').join(' '), storico())
  }],
  3: ['effetto mancante o cambiato: niente viene registrato', () => {
    repo()
    for (const [cosa, danno] of [
      ['manca una regola di accesso', 'drop policy sync_config_read on public.sync_config'],
      ['funzione cambiata a mano', "create or replace function public.org_access(org uuid) returns text language sql stable security definer set search_path = '' as $$ select 'completo' $$"],
      ['permesso in più', 'grant select on public.stripe_events to anon'],
      ['regola in più su una nostra tabella', 'create policy aperta on public.records for select to anon using (true)'],
      ['manca una colonna', 'alter table public.records drop column proto'],
      ['dato di configurazione mancante', 'delete from public.sync_config'],
      ['abbonamento mancante', 'delete from public.subscriptions'],
    ]) {
      torna('mano')
      sql(danno)
      ferma(cosa, pipe('riconcilia', '--registra'), 'niente è stato registrato')
      verifica('  storico assente', senzaStorico())
    }
    // Cose che nessuna migrazione tocca ma che aprono i dati (alcune solo da amministratore).
    for (const [cosa, danno, rimedio] of [
      ['regola di riscrittura su una nostra tabella', 'create rule spia as on insert to public.vaults do also nothing'],
      ['anon salta la RLS', 'alter role anon bypassrls', 'alter role anon nobypassrls'],
      ['anon eredita service_role', 'grant service_role to anon', 'revoke service_role from anon'],
      ['chiavi esterne spente', 'alter table public.memberships disable trigger all'],
      ['RLS delle foto spenta', 'alter table storage.objects disable row level security'],
    ]) {
      torna('mano')
      adminIn('postgres', danno)
      ferma(cosa, pipe('riconcilia', '--registra'), 'niente è stato registrato')
      if (rimedio) admin(rimedio)
    }
    torna('mano')
    sql('create view public.spia as select owner_id from public.vaults')
    admin('create role collaudo_ospite')
    adminIn('postgres', 'grant select on public.vaults to collaudo_ospite')
    passa('vista estranea e permesso a un altro ruolo si segnalano', pipe('riconcilia'), 'vista:public.spia', 'vaults in public:collaudo_ospite')
    adminIn('postgres', 'drop owned by collaudo_ospite')
    admin('drop role collaudo_ospite')
  }],
  4: ['la 0015: prova e applicazione vera', () => {
    torna('riconciliato')
    repo({ [F15]: quindici })
    const prima = dati()
    passa('solo prova', pipe('applica', '--solo-prova'), `Dry-run: ${F15}`, 'niente è stato applicato')
    verifica('niente è cambiato', storico() === TUTTE.join(' ') && sql("select to_regclass('public.poltrona_sessions') is null") === 't')
    passa('applicata', pipe('applica'), `Applicate: ${F15}`)
    verifica('storico e dati giusti', storico() === [...TUTTE, '0015'].join(' ') && dati() === prima)
    passa('seconda volta: niente da fare', pipe('applica'), 'già aggiornato')
  }],
  5: ['migrazione rotta: tutto annullato', () => {
    // Le prime due si fermano sul database temporaneo; la terza passa lì e fallisce solo sui dati veri.
    torna('riconciliato')
    const prima = dati()
    repo({ '0016_rotta.sql': `${NUOVA}select 1/0;` })
    ferma('errore visto prima di toccare la produzione', pipe('applica'), 'database temporaneo')
    repo({ '0016_rotta.sql': `${NUOVA}insert into public.vaults (owner_id, record, dek_check, updated_at) select id, '{}', email, now() from auth.users;` })
    const r = pipe('applica')
    ferma('errore solo con i dati veri', r, 'applicazione non completata', 'nessuna (storico invariato')
    verifica('i dati delle persone non finiscono nel log', !/example\.invalid|[0-9a-f]{8}-[0-9a-f]{4}-/.test(r.testo), r.testo)
    verifica('storico, tabelle e dati come prima', storico() === TUTTE.join(' ') && sql("select to_regclass('public.collaudo_nuova') is null") === 't' && dati() === prima)
    // Errori che riportano il valore di una riga: nel log pubblico non deve arrivare niente.
    sql("update public.organizations set name = 'Mario Rossi via Roma 3'")
    for (const s of ['select name::jsonb from public.organizations;', 'select name::int[] from public.organizations;', "select to_date(name, 'YYYY-MM-DD') from public.organizations;",
      "do $$ declare x text; begin select name into x from public.organizations limit 1; if x is not null then raise exception 'caso %', x; end if; end $$;"]) {
      repo({ '0016_perde.sql': s })
      const r = pipe('applica')
      verifica(`niente dati nel log: ${s.slice(0, 45)}…`, r.codice === 1 && r.testo.includes('errore SQL') && r.testo.includes('istruzione 1 del file') && !/Mario|Rossi|Roma/.test(r.testo), r.testo)
    }
    // Un'altra sessione tiene occupata la tabella: si rinuncia dopo 10 secondi invece di bloccare l'app.
    repo({ '0016_lenta.sql': 'alter table public.records add column if not exists collaudo int;' })
    const occupa = spawn('psql', ['-Xq', url.replace(/:[^:@]*@/, '@'), '-c', 'begin; lock table public.records in row exclusive mode; select pg_sleep(20); rollback'], { env: { ...nudo, PGPASSWORD: PASSWORD }, stdio: 'ignore' })
    spawnSync('sleep', ['1'])
    ferma('tabella occupata: rinuncia da sola', pipe('applica'), 'lock timeout')
    occupa.kill()
    verifica('storico invariato', storico() === TUTTE.join(' '))
  }],
  6: ['database cambiato a mano: applica si ferma', () => {
    repo({ '0016_nuova.sql': NUOVA })
    for (const [cosa, danno] of [
      ['indice tolto', 'drop index public.records_org'],
      ['RLS spenta', 'alter table public.vaults disable row level security'],
      ['regola in più', 'create policy aperta on public.vaults for select to anon using (true)'],
    ]) {
      torna('riconciliato')
      sql(danno)
      ferma(cosa, pipe('applica'), 'fuori dalle migrazioni')
      verifica('  storico invariato', storico() === TUTTE.join(' '))
    }
    torna('riconciliato')
    sql('alter default privileges for role postgres in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role')
    ferma('permessi predefiniti cambiati', pipe('applica'), 'permessi predefiniti')
  }],
  7: ['0015 già eseguita a mano: non si riesegue', () => {
    torna('riconciliato')
    sql(quindici)
    repo({ [F15]: quindici })
    ferma('applica si ferma', pipe('applica'), 'già presenti', 'poltrona_sessions')
    passa('la riconciliazione la riconosce', pipe('riconcilia', '--registra'), 'Registrate nello storico: 0015')
    passa('e poi è tutto a posto', pipe('applica'), 'già aggiornato')
  }],
  8: ['ordine dei numeri', () => {
    torna('riconciliato')
    repo({ '0016_nuova.sql': NUOVA })
    passa('la 0016 prima della 0015', pipe('applica'), 'Applicate: 0016')
    repo({ '0016_nuova.sql': NUOVA, [F15]: quindici }, { fuoriOrdine: [] })
    ferma('0015 dopo la 0016, non dichiarata', pipe('applica'), 'fuori ordine')
    repo({ '0016_nuova.sql': NUOVA, [F15]: quindici })
    passa('0015 dopo la 0016, dichiarata', pipe('applica'), `Applicate: ${F15}`)
    verifica('storico completo', storico() === [...TUTTE, '0015', '0016'].join(' '), storico())
    // Una "vecchia" che rimetterebbe una versione superata si ferma anche se dichiarata.
    torna('riconciliato')
    const f = (n) => `create or replace function public.collaudo_f() returns int language sql set search_path = '' as 'select ${n}';`
    repo({ '0016_f.sql': f(2) })
    passa('0016 con una funzione', pipe('applica'), 'Applicate: 0016')
    repo({ '0016_f.sql': f(2), '0015_f.sql': f(1) })
    ferma('0015 che tornerebbe indietro', pipe('applica'), 'fuori')
  }],
  9: ['versione sconosciuta nello storico', () => {
    torna('riconciliato')
    sql("insert into supabase_migrations.schema_migrations (version, name) values ('0099', 'altrove')")
    repo({ '0016_nuova.sql': NUOVA })
    ferma('applica si ferma', pipe('applica'), '0099')
    ferma('stato lo segnala', pipe('stato'), '0099')
    ferma('riconcilia non la conferma', pipe('riconcilia', '--registra'), 'non conferma')
  }],
  10: ['due esecuzioni insieme e CLI uccisa a metà', async () => {
    torna('riconciliato')
    repo({ '0016_nuova.sql': `${NUOVA}select pg_sleep(4);` })
    const due = (await Promise.all([lancia(['applica']), lancia(['applica'])])).sort((a, b) => a.codice - b.codice)
    passa('una applica', due[0], 'Applicate: 0016')
    ferma('l’altra si ferma subito', due[1], 'un’altra esecuzione')
    verifica('registrata una volta', storico() === [...TUTTE, '0016'].join(' '))
    // Il server finisce il lavoro anche se la CLI muore: il messaggio deve dire la verità.
    repo({ '0016_nuova.sql': `${NUOVA}select pg_sleep(4);`, '0017_altra.sql': 'select pg_sleep(8);\ncreate table if not exists public.collaudo_altra (id int primary key);' })
    const attesa = lancia(['applica'])
    const inCorso = () => sql("select count(*) from pg_stat_activity where usename = 'postgres' and pid <> pg_backend_pid() and state = 'active' and query like '%pg_sleep(8)%'")
    for (let i = 0; i < 120 && inCorso() === '0'; i++) await new Promise((ok) => setTimeout(ok, 250))
    spawnSync('pkill', ['-9', '-f', `supabase.*db push.*127.0.0.1:${PORTA}`])
    const r = await attesa
    ferma('CLI uccisa: errore, ma dice cosa è stato applicato davvero', r, 'Applicate davvero: 0017_altra.sql')
    passa('ripetere è sicuro', pipe('applica'), 'già aggiornato')
    repo({ '0016_nuova.sql': NUOVA, '0017_altra.sql': 'create table if not exists public.collaudo_diversa (id int primary key);' }, { maiApplicate: { '0017': 'creduta fallita' } })
    ferma('corretta credendola fallita, ma era passata', pipe('applica'), 'non è quello previsto')
  }],
  12: ['fallita dopo il commit: resta rossa finché non è a posto', () => {
    // a) la struttura finale non è quella prevista (un trigger del database cambia il risultato)
    torna('riconciliato')
    const senzaRls = 'create table if not exists public.collaudo_t (id int primary key);'
    adminIn('postgres', `create function public.collaudo_auto() returns event_trigger language plpgsql as $$ begin if to_regclass('public.collaudo_t') is not null then execute 'alter table public.collaudo_t enable row level security'; end if; end $$`,
      "create event trigger collaudo_auto on ddl_command_end when tag in ('CREATE TABLE') execute function public.collaudo_auto()")
    repo({ '0016_t.sql': senzaRls })
    ferma('risultato diverso dal previsto', pipe('applica'), 'GIÀ applicate', 'rls:public.collaudo_t')
    ferma('rilanciata: ancora rossa', pipe('applica'), 'mai verificate: 0016')
    adminIn('postgres', 'drop event trigger collaudo_auto', 'drop function public.collaudo_auto()')
    sql('alter table public.collaudo_t disable row level security')
    passa('rimesso a posto: verde', pipe('applica'), 'confrontato per intero')
    // b) la verifica dei dati fallisce
    torna('riconciliato')
    repo({ '0016_n.sql': NUOVA }, {}, { '0016': "select 'riempimento mancante: ' || count(*) from public.collaudo_nuova having count(*) = 0" })
    ferma('verifica dei dati fallita', pipe('applica', '--solo-prova').codice === 0 ? pipe('applica') : { codice: 0, testo: 'la prova doveva passare' }, 'riempimento mancante', 'GIÀ applicate')
    ferma('rilanciata: ancora rossa', pipe('applica'), 'riempimento mancante')
    const vuota = "select 'riempimento mancante: ' || count(*) from public.collaudo_nuova having count(*) = 0"
    const riempi = { '0016_n.sql': NUOVA, '0017_riempi.sql': 'insert into public.collaudo_nuova values (1) on conflict do nothing;' }
    repo({ ...riempi, '0017_riempi.sql': 'comment on table public.collaudo_nuova is \'x\';\ncreate index if not exists collaudo_i on public.collaudo_nuova (id);' }, {}, { '0016': vuota })
    ferma('una migrazione che non corregge: ancora rossa', pipe('applica'), 'riempimento mancante', 'GIÀ applicate')
    torna('riconciliato')
    repo({ '0016_n.sql': NUOVA }, {}, { '0016': vuota })
    ferma('di nuovo fallita', pipe('applica'), 'riempimento mancante')
    repo(riempi, {}, { '0016': vuota })
    passa('una migrazione nuova la corregge', pipe('applica'), 'Applicate: 0017')
    sql('delete from public.collaudo_nuova')
    passa('dati cambiati dopo una verifica superata: solo avviso', pipe('applica'), 'ATTENZIONE', 'riempimento mancante', 'già aggiornato')
    sql('create table public.collaudo_mano (id int primary key); alter table public.collaudo_mano enable row level security')
    repo({ ...riempi, '0018_mano.sql': NUOVA.replaceAll('collaudo_nuova', 'collaudo_mano') }, {}, { '0016': vuota })
    passa('e non impedisce di registrare una eseguita a mano', pipe('riconcilia', '--registra'), 'ATTENZIONE', 'Registrate nello storico: 0018')
    sql("drop table public.collaudo_mano; delete from supabase_migrations.schema_migrations where version = '0018'")
    // Tolta dallo storico e riapplicata: il vecchio "verificata" non vale più.
    sql("drop table public.collaudo_nuova; delete from supabase_migrations.schema_migrations where version in ('0016', '0017')")
    repo({ '0016_n.sql': NUOVA }, {}, { '0016': vuota })
    ferma('riapplicata dopo averla tolta: fallisce', pipe('applica'), 'GIÀ applicate')
    ferma('e resta rossa', pipe('applica'), 'riempimento mancante')
    // c) un trigger estraneo già presente ferma tutto prima
    torna('riconciliato')
    sql(`create function public.collaudo_svuota() returns trigger language plpgsql as 'begin if to_regclass(''public.collaudo_nuova'') is not null then delete from public.vaults; end if; return null; end'`)
    repo({ '0016_n.sql': `${NUOVA}update public.organizations set updated_at = updated_at;` })
    sql('create trigger collaudo_svuota after update on public.organizations for each statement execute function public.collaudo_svuota()')
    const prima = pipe('applica')
    verifica('trigger estraneo su una nostra tabella: si ferma prima', prima.codice === 1 && prima.testo.includes('collaudo_svuota') && storico() === TUTTE.join(' '), prima.testo)
    // d) cambio a mano dopo una buona applicazione: avviso forte, ma l'app si può pubblicare
    torna('riconciliato')
    repo({ '0016_n.sql': NUOVA })
    passa('applicata bene', pipe('applica'), 'Applicate: 0016')
    sql('drop index public.records_org')
    passa('cambio a mano, niente da applicare: solo avviso', pipe('applica'), 'ATTENZIONE', 'records_org')
    repo({ '0016_n.sql': NUOVA, '0017_altra.sql': 'create table if not exists public.collaudo_b (id int primary key);\nalter table public.collaudo_b enable row level security;' })
    ferma('ma la migrazione dopo si ferma', pipe('applica'), 'records_org')
  }],
  13: ['righe perse mentre si applica', async () => {
    const durante = async (danno) => {
      torna('riconciliato')
      repo({ '0016_n.sql': `${NUOVA}select pg_sleep(4);` })
      const p = lancia(['applica'])
      const inCorso = () => sql("select count(*) from pg_stat_activity where usename = 'postgres' and pid <> pg_backend_pid() and state = 'active' and query like '%pg_sleep(4)%'")
      for (let i = 0; i < 120 && inCorso() === '0'; i++) await new Promise((ok) => setTimeout(ok, 200))
      sql(danno)
      return p
    }
    passa('una persona cancella una riga: solo avviso', await durante('delete from public.records where ctid in (select ctid from public.records limit 1)'), 'meno righe', 'Applicate: 0016')
    ferma('una tabella si svuota: errore', await durante('delete from public.records'), 'righe diminuite in: records', 'GIÀ applicate')
    ferma('rilanciata: ancora rossa', pipe('applica'), 'anomalia')
    passa('una persona controlla e chiude', pipe('riconcilia', '--registra'), 'Segnato come verificato')
    passa('poi verde', pipe('applica'), 'già aggiornato')
  }],
  14: ['pg_cron acceso prima, dopo, a mano', () => {
    torna('riconciliato')
    repo({ [F15]: quindici })
    passa('0015 senza pg_cron', pipe('applica'), 'Applicate: 0015')
    foto('con15')
    const attiva = { rinviate: {}, fuoriOrdine: [...conf.fuoriOrdine, '0006'] }
    repo({ [F15]: quindici }, attiva)
    passa('0006 attivata dopo la 0015', pipe('applica'), 'Applicate: 0006')
    passa('e poi resta verde, con un avviso', pipe('applica'), 'già aggiornato', 'sveglia:poltrona-pulizia')
    torna('con15')
    sql(cron6)
    repo({ [F15]: quindici, '0016_n.sql': NUOVA })
    passa('0006 eseguita a mano dopo la 0015', pipe('applica'), 'Applicate: 0016')
    passa('e la riconciliazione la registra', pipe('riconcilia', '--registra'), 'Registrate nello storico: 0006')
    passa('tutto coerente', pipe('applica'), 'già aggiornato')
    torna('con15')
    sql('create extension if not exists pg_cron')
    passa('pg_cron acceso dalla dashboard', pipe('applica'), 'Applicate: 0016', 'poltrona-pulizia')
    torna('con15')
    sql("create extension if not exists pg_cron; select cron.schedule('poltrona-pulizia', '* * * * *', 'select 1')")
    ferma('la pulizia c’è ma è un’altra', pipe('applica'), 'sveglia:poltrona-pulizia')
    torna('riconciliato')
    adminIn('postgres', 'create extension pg_trgm with schema extensions')
    repo({ '0016_t.sql': `create extension if not exists pg_trgm with schema extensions;\n${NUOVA}` })
    passa('estensione già accesa a mano', pipe('applica'), 'Applicate: 0016')
  }],
  15: ['riconciliazione: niente dubbi promossi a certezze', () => {
    torna('riconciliato')
    sql(NUOVA)
    const priv = { '0015_p.sql': "create schema if not exists privato;\ncreate or replace function privato.f() returns int language sql set search_path = '' as 'select 1';", '0016_n.sql': NUOVA }
    repo(priv)
    const r = pipe('riconcilia', '--registra')
    verifica('oggetti in un altro schema: la 0015 non è registrata', /0015_p.sql \| non presente/.test(r.testo) && storico() === [...TUTTE, '0016'].join(' '), r.testo)
    torna('riconciliato')
    sql(NUOVA)
    repo({ '0015_muta.sql': 'select 1;', '0016_n.sql': NUOVA })
    const m = pipe('riconcilia', '--registra')
    verifica('senza effetti visibili: non è registrata', /0015_muta.sql \| nessun effetto visibile/.test(m.testo) && !storico().includes('0015'), m.testo)
    ferma('prova la rifiuta già nella PR', pipe('prova'), '0015_muta.sql')
    repo({ '0015_aperta.sql': 'create table if not exists public.collaudo_aperta (id int primary key);' })
    ferma('prova rifiuta una tabella senza RLS', pipe('prova'), 'senza RLS', 'collaudo_aperta')
    // La prima versione della 0012 non aveva questa colonna.
    torna('mano')
    sql('alter table public.stripe_events drop column processed_at')
    repo()
    const v = pipe('riconcilia', '--registra')
    ferma('0012 vecchia: si nomina solo lei', v, 'BLOCCATO: 0012: presente solo in parte', '0012 › colonna:public.stripe_events.processed_at')
    verifica('  e nessun’altra è parziale', v.testo.match(/PARZIALE/g)?.length === 1, v.testo)
    sql(readFileSync(join(VERE, vecchie.find((f) => f.startsWith('0012'))), 'utf8'))
    passa('rimedio: rieseguita la 0012 a mano', pipe('riconcilia', '--registra'), 'Registrate nello storico')
  }],
  16: ['ambiente GitHub "produzione"', async () => {
    let risposte
    const server = createServer((q, a) => { const x = risposte[q.url.replace(/.*\/produzione/, '')]; a.statusCode = x ? 200 : 404; a.end(JSON.stringify(x ?? {})) })
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
    const prova = (x) => { risposte = x; return lancia(['ambiente'], { GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`, GITHUB_REPOSITORY: 'a/b', GH_TOKEN: 'x' }) }
    const scelti = { deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } }
    const rami = (...n) => ({ branch_policies: n.map((name) => ({ name, type: 'branch' })) })
    passa('solo main', await prova({ '': scelti, '/deployment-branch-policies': rami('main') }), 'solo il ramo main')
    ferma('ambiente inesistente', await prova({}), 'non esiste')
    ferma('nessuna limitazione', await prova({ '': { deployment_branch_policy: null } }), 'rami scelti')
    ferma('anche altri rami', await prova({ '': scelti, '/deployment-branch-policies': rami('main', 'claude/*') }), 'claude/*')
    server.close()
  }],
}

const scelte = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(prove)
try {
  const avvio = spawnSync('node', [join(QUI, 'migrazioni.mjs'), 'avvia'], { env: { ...nudo, DB_TEMPORANEO_PORTA: String(PORTA) }, encoding: 'utf8' })
  if (avvio.status) throw new Error(avvio.stdout + avvio.stderr)
  repo()
  if (pipe('avvia').codice) throw new Error('il database di confronto non parte')
  // La finta produzione: file eseguiti a mano uno per uno (tranne la 0006), con dati finti.
  admin(`alter role postgres password '${PASSWORD}'`)
  torna('vergine_nuovi')
  for (const f of vecchie.filter((x) => !x.startsWith('0006'))) {
    if (f.startsWith('0010')) sql(`insert into auth.users (id, email) select gen_random_uuid(), 'persona' || i || '@example.invalid' from generate_series(1, 3) i;
      insert into public.records (owner_id, tbl, id, updated_at, payload) select u.id, 'patients', gen_random_uuid(), now(), 'v1.finto' from auth.users u, generate_series(1, 5);`)
    sql(readFileSync(join(VERE, f), 'utf8'))
  }
  sql(`insert into public.vaults (owner_id, record, dek_check, updated_at) select id, '{}', 'x', now() from auth.users limit 1`)
  foto('mano')
  if (pipe('riconcilia', '--registra').codice) throw new Error(`la riconciliazione di base non riesce:\n${uscite}`)
  verifica('riconciliazione di base', true)
  foto('riconciliato')
  for (const n of scelte) {
    console.log(`${n}. ${prove[n][0]}`)
    await prove[n][1]()
  }
  console.log('In tutte: la password non compare mai')
  const forme = [PASSWORD, encodeURIComponent(PASSWORD), JSON.stringify(PASSWORD).slice(1, -1)]
  verifica(`cercata in ${uscite.length} caratteri di messaggi`, forme.every((x) => !uscite.includes(x)))
} catch (e) {
  falliti++
  console.log(`FALLITO: ${e.message}`)
}
rmSync(T, { recursive: true, force: true })
console.log(falliti ? `\n${falliti} prove FALLITE` : '\nCollaudo superato.')
process.exit(falliti ? 1 : 0)
