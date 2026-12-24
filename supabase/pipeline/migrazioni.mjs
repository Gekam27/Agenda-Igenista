#!/usr/bin/env node
// Migrazioni del database: controllo, prova, riconciliazione, applicazione.
// Spiegazione completa: docs/database/PIPELINE.md
//
//   node supabase/pipeline/migrazioni.mjs controlla [--base <ref>]   solo i file
//   node supabase/pipeline/migrazioni.mjs prova [--base <ref>]       su un database temporaneo
//   node supabase/pipeline/migrazioni.mjs avvia                      solo il database temporaneo
//   node supabase/pipeline/migrazioni.mjs ambiente                   l'ambiente GitHub è protetto?
//   node supabase/pipeline/migrazioni.mjs stato                      legge il database vero
//   node supabase/pipeline/migrazioni.mjs riconcilia [--registra]    storico ← effetti verificati
//   node supabase/pipeline/migrazioni.mjs applica [--solo-prova]     applica le mancanti
//
// Gli stati attesi non sono mai scritti a mano: si ottengono eseguendo davvero i file su un
// Supabase temporaneo (Docker) nella stessa esecuzione. Qualsiasi dubbio = uscita con errore.
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ambienteProtetto, avvisi, candidate, chiaviDiverse, classifica, connessione, controllaFile, controlloPrima, controlloStato, distruttiva, errorePubblico, numero, piano, righeCalate, ripulisci, stessaLista, varianti } from './logica.mjs'

const QUI = dirname(fileURLToPath(import.meta.url))
const RADICE = join(QUI, '../..')
const MIGRAZIONI = process.env.CARTELLA_MIGRAZIONI ?? join(RADICE, 'supabase/migrations') // la cambia solo il collaudo
const VERIFICHE = process.env.CARTELLA_VERIFICHE ?? join(QUI, 'verifiche') // come sopra
const CONFIG = JSON.parse(readFileSync(process.env.CONFIG_PIPELINE ?? join(QUI, 'config.json'), 'utf8'))
const CA = join(QUI, 'supabase-ca-2021.crt')
const PORTA = Number(process.env.DB_TEMPORANEO_PORTA ?? 55322)
const TEMP = { host: '127.0.0.1', porta: String(PORTA), utente: 'postgres', db: 'postgres', password: 'postgres', tls: false, temporaneo: true }
const LAVORO = mkdtempSync(join(tmpdir(), 'migrazioni-'))
const segreti = []
CONFIG.facoltative ??= {}
let conn // connessione al database da aggiornare

class Blocco extends Error {}
const blocca = (msg, diff) => { throw Object.assign(new Blocco(msg), { diff }) }

// ---------- Messaggi: sul terminale e nel riepilogo di GitHub, sempre ripuliti ----------
const riepilogo = []
function di(riga = '') {
  const r = ripulisci(riga, segreti)
  console.log(r)
  riepilogo.push(r)
}
function mostraDiff(diff, max = 60) {
  for (const d of diff.slice(0, max)) di(`- \`${d.chiave}\`: ${d.tipo}`)
  if (diff.length > max) di(`- … e altre ${diff.length - max}`)
}

// Avviso ben visibile che non ferma: anche come annotazione dell'esecuzione su GitHub.
function attenzione(testo, diff = []) {
  di(`\n**ATTENZIONE: ${testo}**`)
  mostraDiff(diff)
  if (process.env.GITHUB_ACTIONS) console.log(`::warning::${ripulisci(testo, segreti).replace(/[%\r\n]/g, ' ')}`)
}

// ---------- Programmi esterni: mai una shell, mai la password negli argomenti ----------
function esegui(cmd, args, { env = {}, input, cwd, secondi = 60 } = {}) {
  return new Promise((ok) => {
    const p = spawn(cmd, args, { env: { ...ambientePulito, ...env }, cwd, stdio: ['pipe', 'pipe', 'pipe'] })
    let out = '', err = '', scaduto = false
    const timer = setTimeout(() => { scaduto = true; p.kill('SIGKILL') }, secondi * 1000)
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (err += d))
    p.stdin.on('error', () => {})
    p.on('error', (e) => { clearTimeout(timer); ok({ codice: 127, out, err: e.message }) })
    p.on('close', (codice) => { clearTimeout(timer); ok({ codice: scaduto ? 124 : codice, out, err: scaduto ? `${err}\ntempo scaduto dopo ${secondi} s` : err }) })
    p.stdin.end(input)
  })
}
// Ai programmi figli non arrivano né il segreto né i token di GitHub.
const ambientePulito = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
  !/^(SUPABASE_(DB|ACCESS|PROJECT|YES)|PG|GITHUB_TOKEN|GH_TOKEN|ACTIONS_|TARGET_LOCALE_URL)/.test(k)))
Object.assign(ambientePulito, { SUPABASE_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1', SUPABASE_NO_UPDATE_NOTIFIER: '1' })
const CLI = process.env.SUPABASE_BIN ?? join(QUI, 'node_modules/.bin/supabase')

const ambientePg = (c) => ({
  PGHOST: c.host, PGPORT: c.porta, PGUSER: c.utente, PGDATABASE: c.db, PGPASSWORD: c.password, PGCONNECT_TIMEOUT: '15',
  PGAPPNAME: 'migrazioni', ...(c.tls ? { PGSSLMODE: 'verify-full', PGSSLROOTCERT: CA } : { PGSSLMODE: 'disable' }),
})
async function psql(c, sql, { args = [], secondi = 60 } = {}) {
  // Dal database vero solo il codice dell'errore: il testo può contenere dati (log pubblici).
  const r = await esegui('psql', ['-XqtA', '-v', 'ON_ERROR_STOP=1', ...(c.temporaneo ? [] : ['-v', 'VERBOSITY=sqlstate']), ...args], { env: ambientePg(c), input: sql, secondi })
  if (r.codice) blocca(`psql: ${ripulisci(r.err.trim().split('\n').filter((x) => !/^(DETAIL|CONTEXT):/.test(x)).join(' '), segreti).slice(0, 600) || `codice ${r.codice}`}`)
  return r.out.trim()
}
// Sola lettura imposta dal server alla sessione (i parametri di avvio il pooler può ignorarli).
const leggi = (c, sql) => psql(c, `set default_transaction_read_only = on; set statement_timeout = '45s'; set lock_timeout = '5s';\n${sql}`)

// Limiti scritti in testa alla COPIA del file data alla CLI: il pooler di Supabase ignora in
// silenzio quelli messi nella connessione. "set local" vale solo per quella migrazione.
const LIMITI = "set local lock_timeout = '10s';\nset local statement_timeout = '120s';\n"
const PREMESSE = 2 // istruzioni in LIMITI
const urlCli = (c) => {
  const q = new URLSearchParams({ application_name: 'migrazioni', connect_timeout: '15', ...(c.tls ? { sslmode: 'verify-full', sslrootcert: CA } : { sslmode: 'disable' }) })
  return `postgresql://${encodeURIComponent(c.utente)}@${c.host}:${c.porta}/${c.db}?${q}`
}
// La CLI prende la password da PGPASSWORD (non dagli argomenti) e risponde in JSON.
async function cli(c, cartella, args, secondi = 300) {
  const r = await esegui(CLI, [...args, `--remote=${urlCli(c)}`, '--yes', '--output-format', 'json', '--agent', 'no', '--workdir', cartella],
    { env: { PGPASSWORD: c.password }, cwd: cartella, secondi })
  let json
  try { json = JSON.parse(r.out.trim().split('\n').at(-1)) } catch { /* sotto */ }
  if (r.codice || !json || json.error) {
    const testo = json?.error?.message ?? (r.err.trim().split('\n').at(-1) || `codice ${r.codice}`)
    const daSql = json?.error?.code === 'DbPushApplyError' || (/SQLSTATE/.test(testo) && json?.error?.code !== 'DbConnectError')
    if (c.temporaneo || !daSql) return { errore: ripulisci(testo, segreti).slice(0, 1200) }
    const file = r.err.match(/Applying migration (\S+\.sql)/g)?.at(-1)?.split(' ').at(-1)
    return { errore: `${file ? `${file} · ` : ''}${errorePubblico(testo, PREMESSE)}. Il testo completo non si mostra perché può contenere dati e i log sono pubblici: docs/database/PIPELINE.md, "Una migrazione fallisce"` }
  }
  return json
}

// ---------- File delle migrazioni ----------
const elenco = () => readdirSync(MIGRAZIONI).filter((f) => f.endsWith('.sql')).sort()
const contenuto = (f) => readFileSync(join(MIGRAZIONI, f), 'utf8')
const verifiche = () => Object.fromEntries(existsSync(VERIFICHE)
  ? readdirSync(VERIFICHE).filter((f) => /^\d{4}\.sql$/.test(f)).map((f) => [numero(f), readFileSync(join(VERIFICHE, f), 'utf8')]) : [])
let cartelle = 0
// Cartella di lavoro per la CLI con SOLO i file dati (le rinviate non ci sono).
function cartellaCli(file, intestazione = '') {
  const d = join(LAVORO, `cli${++cartelle}`)
  mkdirSync(join(d, 'supabase/migrations'), { recursive: true })
  writeFileSync(join(d, 'supabase/config.toml'), `project_id = "migrazioni_prova_${PORTA}"\n[db]\nport = ${PORTA}\nshadow_port = ${PORTA + 1000}\nmajor_version = 17\n`)
  for (const f of file) writeFileSync(join(d, 'supabase/migrations', f), intestazione + contenuto(f))
  return d
}

// ---------- Database temporaneo ----------
// Un Supabase vuoto avviato dalla CLI; lo stato iniziale si conserva come modello, così ogni
// ricostruzione costa una frazione di secondo. Due modelli di permessi predefiniti:
// "storici" (tutto ad anon/authenticated/service_role) e "nuovi" (dal 30/10/2026, da concedere a mano).
const MODELLI = ['nuovi', 'storici']
const admin = (sql) => psql({ ...TEMP, utente: 'supabase_admin', db: 'template1' }, sql)
async function avviaTemporaneo() {
  const pronto = async () => {
    try { return (await admin("select count(*) from pg_database where datname in ('vergine_nuovi', 'vergine_storici')")) === '2' } catch { return false }
  }
  if (await pronto()) return
  const d = cartellaCli([])
  await esegui(CLI, ['stop', '--no-backup', '--workdir', d], { cwd: d, secondi: 60 })
  for (let i = 1; ; i++) {
    // L'archivio pubblico delle immagini a volte rifiuta: ultimo tentativo da Docker Hub.
    const env = i === 3 ? { SUPABASE_INTERNAL_IMAGE_REGISTRY: 'docker.io' } : {}
    const r = await esegui(CLI, ['db', 'start', '--workdir', d], { cwd: d, env, secondi: 400 })
    if (!r.codice) break
    if (i === 3) blocca(`il database temporaneo non parte: ${r.err.trim().split('\n').at(-1)}`)
    await esegui(CLI, ['stop', '--no-backup', '--workdir', d], { cwd: d, secondi: 60 })
  }
  // Il servizio pg_net muore (e trascina il server) se il suo database sparisce mentre si
  // ricollega: lo si sposta su un altro, perché qui "postgres" si ricrea di continuo.
  await admin("alter system set pg_net.database_name = '_supabase'")
  await admin('alter system set cron.launch_active_jobs = off')
  await admin('alter system set fsync = off') // è usa e getta: conta la velocità
  await admin("select pg_reload_conf(); select pg_terminate_backend(pid) from pg_stat_activity where backend_type like 'pg_net%';")
  await new Promise((ok) => setTimeout(ok, 1500))
  await admin(`alter database postgres with allow_connections false;
    select pg_terminate_backend(pid) from pg_stat_activity where datname = 'postgres';
    create database vergine_storici template postgres;
    alter database postgres with allow_connections true;`)
  // https://supabase.com/changelog/45329 : i comandi ufficiali del cambio di permessi predefiniti.
  await psql(TEMP, `alter default privileges for role postgres in schema public revoke select, insert, update, delete on tables from anon, authenticated, service_role;
    alter default privileges for role postgres in schema public revoke usage, select on sequences from anon, authenticated, service_role;`)
  await admin(`alter database postgres with allow_connections false;
    select pg_terminate_backend(pid) from pg_stat_activity where datname = 'postgres';
    create database vergine_nuovi template postgres;
    alter database postgres with allow_connections true;`)
}
// Ricomincia da vuoto; estensioni = quelle attive nel reale ma non create da una migrazione registrata.
async function azzera(modello, estensioni = []) {
  await admin(`drop database if exists postgres with (force); create database postgres template vergine_${modello} owner postgres;`)
  for (const [nome, schema] of estensioni) {
    const crea = (dove) => psql(TEMP, `create extension if not exists "${nome}"${dove} cascade;`)
    // Se qui non è disponibile la si ignora: conta solo quando una migrazione la usa.
    await crea(` with schema "${schema}"`).catch(() => crea('')).catch(() => {})
  }
}
async function spingi(c, file, { includeAll = false, prova = false } = {}) {
  const r = await cli(c, cartellaCli(file, LIMITI), ['db', 'push', '--skip-vault', ...(includeAll ? ['--include-all'] : []), ...(prova ? ['--dry-run'] : [])])
  if (!r.errore && (r.dryRun !== prova || !Array.isArray(r.migrations))) return { errore: 'risposta inattesa dalla CLI' }
  return r
}
// Esegue i gruppi di file uno dopo l'altro (l'ordine vero) e restituisce l'impronta finale.
async function costruisci(modello, gruppi, { estensioni, dopoOgni, conPsql } = {}) {
  await azzera(modello, estensioni)
  const fatti = []
  for (const g of gruppi.filter((x) => x.length)) {
    fatti.push(...g)
    if (conPsql) {
      for (const f of g) await psql(TEMP, contenuto(f), { args: ['-1'] })
      await dopoOgni?.(g)
      continue
    }
    const r = await spingi(TEMP, fatti, { includeAll: true })
    if (r.errore) blocca(`sul database temporaneo (${modello}) non passa: ${g.join(', ')}: ${r.errore}`)
    if (!stessaLista(r.migrations, g)) blocca(`sul database temporaneo sono state applicate migrazioni diverse da quelle attese: ${r.migrations.join(', ')}`)
    if (dopoOgni) await dopoOgni(g)
  }
  return impronta(TEMP)
}

// ---------- Letture ----------
const SQL_IMPRONTA = () => readFileSync(join(QUI, 'impronta.sql'), 'utf8')
async function impronta(c) {
  const t = await leggi(c, SQL_IMPRONTA())
  try { return JSON.parse(t) } catch { return blocca('impronta del database non leggibile') }
}
const vergini = {}
const vergine = async (m) => (vergini[m] ??= await costruisci(m, []))
async function storico(c) {
  if ((await leggi(c, "select to_regclass('supabase_migrations.schema_migrations') is not null")) !== 't') return []
  return JSON.parse(await leggi(c, "select coalesce(json_agg(json_build_object('version', version, 'name', coalesce(name, '')) order by version), '[]') from supabase_migrations.schema_migrations"))
}
const tabelleEsistono = async (c) => (await leggi(c, "select exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'p') and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e'))")) === 't'
// Permessi predefiniti di oggi: contano per le tabelle che le prossime migrazioni creeranno.
async function modelloPredefinito(c) {
  const n = await leggi(c, `select count(distinct a.grantee) from pg_default_acl d, aclexplode(d.defaclacl) a
    where d.defaclrole = 'postgres'::regrole and d.defaclnamespace = 'public'::regnamespace and d.defaclobjtype = 'r'
      and a.grantee in ('anon'::regrole, 'authenticated'::regrole, 'service_role'::regrole) and a.privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')`)
  return { 0: 'nuovi', 3: 'storici' }[n] ?? 'misto'
}
const conteggi = async (c) => JSON.parse(await leggi(c, `select coalesce(json_object_agg(relname, n), '{}') from (
  select c.relname, (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.%I', c.relname), false, true, '')))[1]::text::bigint n
  from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relkind in ('r', 'p')) x`))
async function verificheFallite(c, file) {
  const out = []
  const tutte = verifiche()
  for (const n of file.map(numero).filter((x) => x in tutte)) {
    const r = await leggi(c, tutte[n])
    out.push(...r.split('\n').filter(Boolean).map((x) => `${n}: ${x.slice(0, 200)}`))
  }
  return out
}
// Segno lasciato dalla pipeline (commento sulla tabella dello storico): fin dove le verifiche dopo
// l'applicazione sono riuscite, e l'eventuale anomalia che una persona deve ancora guardare.
// Senza, rilanciare un'esecuzione fallita dopo il commit sembrerebbe tutto a posto.
async function leggiSegno(c) {
  const t = await leggi(c, "select obj_description(to_regclass('supabase_migrations.schema_migrations'), 'pg_class')")
  try { return { verificate: [], ...JSON.parse(t) } } catch { return { verificate: [] } }
}
const scriviSegno = (c, file, anomalia) => psql(c, `set lock_timeout = '10s';
  comment on table supabase_migrations.schema_migrations is '${JSON.stringify({ verificate: file.map(numero).sort(), anomalia }).replaceAll("'", "''")}';`)

// Aspetta che nessun'altra sessione dello stesso utente abbia una transazione aperta.
async function attendiQuiete(c) {
  for (const fine = Date.now() + 150_000; ; await new Promise((ok) => setTimeout(ok, 2000))) {
    const n = await leggi(c, "select count(*) from pg_stat_activity where datname = current_database() and usename = current_user and backend_type = 'client backend' and xact_start is not null and pid <> pg_backend_pid()")
    if (n === '0') return
    if (Date.now() > fine) blocca('esito incerto: c’è ancora una transazione aperta nel database. Aspetta qualche minuto e lancia "stato"')
  }
}

// Una sola esecuzione alla volta sullo stesso database, anche fuori da GitHub: blocco consultivo
// tenuto da una sessione psql aperta finché questo programma lavora.
let sessioneLucchetto
async function lucchetto(c) {
  const p = spawn('psql', ['-XqtA', '-v', 'ON_ERROR_STOP=1'], { env: { ...ambientePulito, ...ambientePg(c) }, stdio: ['pipe', 'pipe', 'pipe'] })
  sessioneLucchetto = p
  p.stdin.on('error', () => {})
  const esito = await new Promise((ok) => {
    let err = ''
    const timer = setTimeout(() => ok('tempo scaduto'), 20000)
    const fine = (x) => { clearTimeout(timer); ok(x) }
    p.stderr.on('data', (d) => (err += d))
    p.stdout.on('data', (d) => fine(String(d).trim()))
    p.on('error', (e) => fine(e.message))
    p.on('close', () => fine(err.trim() || 'connessione chiusa'))
    p.stdin.write("select pg_try_advisory_lock(hashtext('agenda:migrazioni'));\n")
  })
  if (esito === 'f') blocca('un’altra esecuzione sta lavorando su questo database: riprova quando ha finito')
  if (esito !== 't') blocca(`connessione al database non riuscita: ${esito.split('\n')[0]}`)
}

function apriTarget() {
  const app = existsSync(join(RADICE, '.env.production')) ? readFileSync(join(RADICE, '.env.production'), 'utf8') : ''
  try {
    conn = connessione(process.env, /^VITE_SUPABASE_URL=https:\/\/([a-z]+)\.supabase\.co/m.exec(app)?.[1])
  } catch (e) { blocca(e.message) }
  if (conn.tls && (process.env.CARTELLA_MIGRAZIONI || process.env.CARTELLA_VERIFICHE || process.env.CONFIG_PIPELINE)) blocca('CARTELLA_MIGRAZIONI, CARTELLA_VERIFICHE e CONFIG_PIPELINE valgono solo nel collaudo')
  segreti.push(...(conn.tls || conn.password !== 'postgres' ? varianti(conn.password) : []))
  if (process.env.GITHUB_ACTIONS) for (const s of segreti) console.log(`::add-mask::${s.replaceAll('%', '%25')}`)
  delete process.env.SUPABASE_DB_PASSWORD
}

// ---------- Comandi ----------
async function git(...args) {
  const r = await esegui('git', args, { cwd: RADICE })
  return r.codice ? null : r.out
}
async function fileBase(ref) {
  if (!ref || /^0+$/.test(ref)) return {}
  const punta = (await git('rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`))?.trim()
  if (!punta) blocca(`ramo di confronto non trovato: ${ref}`)
  const comune = (await git('merge-base', punta, 'HEAD'))?.trim() || punta
  const nomi = async (c) => (await git('ls-tree', '-z', '--name-only', c, 'supabase/migrations/')).split('\0').filter((f) => f.endsWith('.sql'))
  const base = {}
  for (const f of await nomi(comune)) base[f.split('/').at(-1)] = await git('show', `${comune}:${f}`)
  return { base, numeriBase: (await nomi(punta)).map((f) => numero(f.split('/').at(-1))) }
}

async function controlla(opz) {
  const errori = controllaFile({
    file: Object.fromEntries(elenco().map((f) => [f, contenuto(f)])), ...(await fileBase(opz.base)), verifiche: verifiche(), config: CONFIG,
  })
  if (errori.length) blocca('controllo dei file non superato', errori.map((e) => ({ chiave: e, tipo: 'errore' })))
  di(`Controllo dei file: ${elenco().length} migrazioni in regola.`)
}

// Una migrazione arrivata dopo una con numero più alto deve dare lo stesso risultato dell'ordine
// giusto: se no potrebbe rimettere una versione vecchia di una funzione o di un permesso.
function stessoRisultato(fuoriOrdine, inOrdine) {
  const diverse = chiaviDiverse(fuoriOrdine, inOrdine).filter((k) => !(k in CONFIG.facoltative))
  if (diverse.length) blocca('applicata fuori ordine dà un risultato diverso dall’ordine dei numeri: rinumerala', diverse.map((chiave) => ({ chiave, tipo: 'diverso' })))
}

async function prova(opz) {
  const tutte = elenco()
  const attive = tutte.filter((f) => !(numero(f) in CONFIG.rinviate))
  await avviaTemporaneo()
  for (const m of MODELLI) {
    const prima = await costruisci(m, [attive])
    const ancora = await spingi(TEMP, attive)
    if (ancora.errore || ancora.migrations.length) blocca(`la seconda esecuzione (${m}) doveva non fare niente`, [])
    let guasti = await verificheFallite(TEMP, attive)
    if (guasti.length) blocca(`verifiche dei dati non superate (${m})`, guasti.map((g) => ({ chiave: g, tipo: 'fallita' })))
    // Rieseguire i file non deve cambiare niente (serve se una connessione cade a metà).
    for (const f of attive) await psql(TEMP, contenuto(f), { args: ['-1'] })
    const spente = Object.keys(prima).filter((k) => k.startsWith('rls:public.') && prima[k].startsWith('SPENTA'))
    if (spente.length) blocca(`tabelle pubbliche senza RLS (${m}): chiunque potrebbe leggerle`, spente.map((chiave) => ({ chiave, tipo: 'spenta' })))
    const diverse = chiaviDiverse(prima, await impronta(TEMP))
    if (diverse.length) blocca(`rieseguire le migrazioni (${m}) cambia il database`, diverse.map((chiave) => ({ chiave, tipo: 'cambia' })))
    di(`Permessi predefiniti "${m}": catena intera, seconda esecuzione vuota e riesecuzione senza effetti: ok.`)
  }
  // Una migrazione nuova senza effetti visibili non si potrebbe mai verificare in produzione.
  let ultimo = await vergine('nuovi')
  const mute = []
  await costruisci('nuovi', attive.map((f) => [f]), { conPsql: true, dopoOgni: async ([f]) => {
    const ora = await impronta(TEMP)
    if (numero(f) >= CONFIG.primaControllata && !chiaviDiverse(ultimo, ora).length && !(numero(f) in verifiche())) mute.push(f)
    ultimo = ora
  } })
  if (mute.length) blocca('migrazioni senza alcun effetto visibile: serve una verifica in supabase/pipeline/verifiche', mute.map((chiave) => ({ chiave, tipo: 'nessun effetto' })))
  if (attive.length < tutte.length) {
    await costruisci('nuovi', [tutte])
    di(`Catena con anche le rinviate (${tutte.filter((f) => !attive.includes(f)).map(numero).join(', ')}): ok.`)
  }
  const { base } = await fileBase(opz.base)
  const vecchie = base ? attive.filter((f) => f in base) : []
  const nuove = attive.filter((f) => !vecchie.includes(f))
  if (base && nuove.length) {
    for (const m of MODELLI) {
      let righe
      const finale = await costruisci(m, [vecchie, nuove], {
        dopoOgni: async () => {
          if (righe) return
          // Due account finti: i dati di prima devono sopravvivere all'aggiornamento.
          await psql(TEMP, "insert into auth.users (id, email) select gen_random_uuid(), 'prova' || i || '@example.invalid' from generate_series(1, 2) i;")
          righe = await conteggi(TEMP)
        },
      })
      const { gravi, lievi } = righeCalate(righe, await conteggi(TEMP), [])
      const calate = [...gravi, ...lievi]
      if (calate.length && !nuove.some((f) => distruttiva(contenuto(f)))) blocca(`l'aggiornamento (${m}) perde righe in: ${calate.join(', ')}`)
      const guasti = await verificheFallite(TEMP, attive)
      if (guasti.length) blocca(`verifiche dei dati non superate dopo l'aggiornamento (${m})`, guasti.map((g) => ({ chiave: g, tipo: 'fallita' })))
      stessoRisultato(finale, await costruisci(m, [attive]))
    }
    di(`Aggiornamento simulato da main con dati finti (${nuove.join(', ')}): ok.`)
  }
}

// Migrazioni registrate + reale → quale modello di permessi combacia per intero.
async function modelloCorrispondente(H, P, reale, estensioni) {
  const esiti = []
  for (const m of MODELLI) {
    const v = await vergine(m)
    let attesoH
    const attesoHP = await costruisci(m, [H, P], { estensioni, dopoOgni: async (g) => { if (H.length && g === H) attesoH = await impronta(TEMP) } })
    attesoH ??= estensioni.length ? await costruisci(m, [], { estensioni }) : v
    esiti.push({ modello: m, vergine: v, attesoH, attesoHP, ...controlloPrima({ vergine: v, attesoH, attesoHP, reale, facoltative: CONFIG.facoltative }) })
  }
  return esiti
}
const meno = (esiti) => esiti.toSorted((a, b) => (a.diff?.length ?? 0) - (b.diff?.length ?? 0))[0]
async function scegli(esiti) {
  const buoni = esiti.filter((e) => !e.blocco)
  if (buoni.length < 2) return buoni[0]
  const oggi = await modelloPredefinito(conn)
  return buoni.find((e) => e.modello === oggi) ?? buoni[0]
}
// Estensioni attive nel reale che nessuna di queste migrazioni crea (accese dalla dashboard, o da
// una rinviata non registrata): vanno accese anche nel database di confronto.
async function estensioniEsterne(reale, file) {
  const v = await vergine('nuovi')
  const sql = file.map(contenuto).join('\n')
  return Object.entries(reale).filter(([k]) => k.startsWith('estensione:') && !(k in v)).map(([k, schema]) => [k.slice('estensione:'.length), schema])
    .filter(([e]) => /^[\w-]+$/.test(e) && !new RegExp(`create extension (if not exists )?"?${e}\\b`, 'i').test(sql))
}
function mostraAvvisi(e, reale) {
  if (e.facoltative?.length) {
    attenzione('differenze che non bloccano (oggetti facoltativi mancanti, estensioni accese a mano)', e.facoltative)
    for (const d of e.facoltative) if (CONFIG.facoltative[d.chiave]) di(`  ${d.chiave}: ${CONFIG.facoltative[d.chiave]}`)
  }
  const lista = avvisi(e.vergine, reale, e.toccate)
  if (lista.length) attenzione('oggetti o permessi che nessuna migrazione ha creato (non bloccano, ma vanno guardati)', lista)
}

// Un lavoro che nomina un ambiente inesistente lo creerebbe senza protezioni: si controlla prima.
async function ambiente() {
  const api = async (percorso) => {
    const r = await fetch(`${process.env.GITHUB_API_URL ?? 'https://api.github.com'}/repos/${process.env.GITHUB_REPOSITORY}/environments/produzione${percorso}`,
      { headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20000) })
    if (r.status === 404) blocca('l’ambiente GitHub "produzione" non esiste: va creato e limitato al ramo main')
    if (!r.ok) blocca(`impossibile leggere l’ambiente GitHub "produzione" (HTTP ${r.status})`)
    return r.json()
  }
  const a = await api('')
  const guaio = ambienteProtetto(a, a.deployment_branch_policy?.custom_branch_policies ? await api('/deployment-branch-policies') : null)
  if (guaio) blocca(`ambiente GitHub "produzione": ${guaio}`)
  di('Ambiente GitHub "produzione": accetta solo il ramo main.')
}

// Un'anomalia lasciata dall'ultima esecuzione e i dati di ciò che è già applicato.
// Bloccano solo le verifiche mai superate, e solo se non c'è niente da applicare: una migrazione
// nuova può essere proprio la correzione, e decide il controllo dopo. Quelle già superate parlano
// di dati che l'app nel frattempo cambia: avviso.
async function verificheDiPrima(H, P) {
  const segno = await leggiSegno(conn)
  if (segno.anomalia) blocca(`l'ultima esecuzione ha lasciato un'anomalia da guardare: ${segno.anomalia}. Dopo averla controllata, "riconcilia-registra" la chiude`)
  const daVerificare = H.map(numero).filter((n) => !segno.verificate.includes(n) || n in CONFIG.maiApplicate)
  const fallite = await verificheFallite(conn, H)
  if (!P.length) bloccaVerifiche(fallite, daVerificare, 'verifiche dei dati non superate')
  else if (fallite.length) attenzione('verifiche dei dati non superate prima di applicare', fallite.map((chiave) => ({ chiave, tipo: 'fallita' })))
  return daVerificare
}
function bloccaVerifiche(fallite, daVerificare, messaggio) {
  const righe = (nuove) => fallite.filter((x) => daVerificare.includes(numero(x)) === nuove).map((chiave) => ({ chiave, tipo: 'fallita' }))
  if (righe(true).length) blocca(messaggio, righe(true))
  if (righe(false).length) attenzione('verifiche superate a suo tempo che oggi segnalano qualcosa (non bloccano, ma vanno guardate)', righe(false))
}

async function stato() {
  await lucchetto(conn)
  const H0 = await storico(conn)
  di(`PostgreSQL ${await leggi(conn, 'show server_version')} · permessi predefiniti: ${await modelloPredefinito(conn)}`)
  const p = piano({ file: elenco(), storico: H0, tabelleEsistono: await tabelleEsistono(conn), config: CONFIG })
  di(`Registrate nello storico: ${H0.map((h) => h.version).join(', ') || 'nessuna'}`)
  if (p.blocco && !H0.length) return di(`Da fare: ${p.blocco}.`)
  if (p.blocco) blocca(p.blocco)
  di(`Da applicare: ${p.P.join(', ') || 'nessuna'}`)
  if (p.rinviate.length) di(`Rinviate (config.json): ${p.rinviate.join(', ')}`)
  await avviaTemporaneo()
  const reale = await impronta(conn)
  const esiti = await modelloCorrispondente(p.H, p.P, reale, await estensioniEsterne(reale, p.H))
  const buono = await scegli(esiti)
  if (!buono) blocca(meno(esiti).blocco, meno(esiti).diff)
  await verificheDiPrima(p.H, p.P)
  mostraAvvisi(buono, reale)
  di(`Il database è esattamente quello previsto dallo storico (permessi "${buono.modello}").`)
}

async function riconcilia(opz) {
  await lucchetto(conn)
  const H0 = await storico(conn)
  const reale = await impronta(conn)
  await avviaTemporaneo()
  const rinviata = (f) => numero(f) in CONFIG.rinviate
  const provabile = (f) => CONFIG.senzaEffettoProprio.includes(numero(f)) || numero(f) in verifiche()
  const esiti = []
  for (const m of MODELLI) {
    const v = await vergine(m)
    // Solo per proporre l'insieme: qui basta psql, molto più veloce. La prova finale usa la CLI.
    const catena = async (file, estensioni = []) => {
      const passi = []
      let prima = estensioni.length ? await costruisci(m, [], { estensioni }) : v
      await costruisci(m, file.map((f) => [f]), { estensioni, conPsql: true, dopoOgni: async ([f]) => { const dopo = await impronta(TEMP); passi.push({ file: f, prima, dopo }); prima = dopo } })
      return classifica(passi, reale, CONFIG.facoltative)
    }
    // Prima le rinviate (pg_cron cambia anche l'effetto di altre migrazioni), poi tutte le altre.
    const presenti = elenco().some(rinviata) ? (await catena(elenco())).filter((c) => rinviata(c.file) && c.stato === 'presente').map((c) => c.file) : []
    const attive = elenco().filter((f) => !rinviata(f) || presenti.includes(f))
    const estensioni = await estensioniEsterne(reale, attive)
    const classi = await catena(attive, estensioni)
    const { V, nonProvate } = candidate(classi, provabile, (f) => H0.some((h) => h.version === numero(f)))
    const e = { modello: m, V, classi, nonProvate, vergine: v, presenti: classi.filter((c) => c.stato === 'presente').length }
    try {
      const atteso = await costruisci(m, [V], { estensioni })
      // Le chiavi delle migrazioni non provate devono essere come se non fossero mai passate.
      const altre = classi.length > V.length ? chiaviDiverse(atteso, await costruisci(m, [V, classi.map((c) => c.file).filter((f) => !V.includes(f))], { estensioni })) : []
      Object.assign(e, controlloStato({ vergine: v, atteso, reale, facoltative: CONFIG.facoltative, altre }))
    } catch (x) {
      if (!(x instanceof Blocco)) throw x
      Object.assign(e, { rotta: true, diff: [{ chiave: x.message, tipo: 'ricostruzione non riuscita' }] })
    }
    esiti.push(e)
  }
  const buoni = esiti.filter((e) => !e.diff.length && e.V.length)
  if (buoni.length === 2 && !stessaLista(buoni[0].V, buoni[1].V)) blocca('due ricostruzioni diverse combaciano: serve una verifica a mano')
  // Nessuna combacia: si mostra la più vicina, mai prima una ricostruzione nemmeno riuscita.
  const oggi = await modelloPredefinito(conn)
  const distanza = (x) => [x.rotta ? 1 : 0, -x.presenti, x.modello === oggi ? 0 : 1, x.diff.length]
  const piuVicina = (a, b) => distanza(a).map((n, i) => n - distanza(b)[i]).find((n) => n) ?? 0
  const e = (buoni.length ? buoni : esiti).toSorted(piuVicina)[0]
  const frase = { presente: 'verificata', superata: 'superata da migrazioni successive verificate', vuota: 'nessun effetto visibile', parziale: 'PARZIALE', assente: 'non presente' }
  di(`| Migrazione | Effetti nel database |\n| --- | --- |`)
  for (const c of e.classi) di(`| ${c.file} | ${frase[c.stato]}${c.mancanti.length && c.stato === 'parziale' ? ` (mancano ${c.mancanti.length})` : ''} |`)
  for (const f of elenco().filter((x) => rinviata(x) && !e.classi.some((c) => c.file === x))) di(`| ${f} | rinviata, non presente |`)
  di()
  // Con una migrazione a metà il confronto finale mostrerebbe anche tutto ciò che ne dipende.
  const parziali = e.classi.filter((c) => c.stato === 'parziale')
  if (!buoni.length && parziali.length) {
    const loro = new Set(parziali.flatMap((c) => c.delta))
    blocca(`${parziali.map((c) => numero(c.file)).join(', ')}: presente solo in parte, niente è stato registrato`, [
      ...parziali.flatMap((c) => c.mancanti.map((k) => ({ chiave: `${numero(c.file)} › ${k}`, tipo: k in reale ? 'diverso' : 'manca' }))),
      ...(e.rotta ? [] : e.diff.filter((d) => !loro.has(d.chiave)))])
  }
  if (!buoni.length) blocca(e.V.length ? 'il database non coincide con nessuna ricostruzione: niente è stato registrato' : 'nessuna migrazione risulta applicata: niente da registrare', e.diff)
  mostraAvvisi(e, reale)
  const segno = await leggiSegno(conn)
  bloccaVerifiche(await verificheFallite(conn, e.V), e.V.map(numero).filter((n) => !segno.verificate.includes(n)), 'verifiche dei dati non superate: niente è stato registrato')
  const registrati = H0.map((h) => h.version)
  if (!registrati.every((x) => e.V.map(numero).includes(x))) blocca('lo storico contiene versioni che il database non conferma: serve una verifica a mano')
  const daRegistrare = e.V.map(numero).filter((x) => !registrati.includes(x))
  di(`Verificate confrontando ${Object.keys(reale).length} proprietà del database (permessi "${e.modello}").`)
  di(`Da applicare in seguito: ${e.nonProvate.map((c) => c.file).join(', ') || 'nessuna'}`)
  if (segno.anomalia) di(`Anomalia segnalata dall'ultima esecuzione: ${segno.anomalia}`)
  if (!daRegistrare.length) {
    if (opz.registra) await scriviSegno(conn, e.V)
    return di(`Lo storico è già allineato.${opz.registra ? ' Segnato come verificato.' : ''}`)
  }
  if (!opz.registra) return di(`**Prova: niente è stato scritto.** Da registrare nello storico: ${daRegistrare.join(', ')}`)
  const r = await cli(conn, cartellaCli(e.V), ['migration', 'repair', ...daRegistrare, '--status', 'applied'])
  if (r.errore) di(`Errore dalla CLI: ${r.errore}`)
  const ora = (await storico(conn)).map((h) => h.version)
  if (r.errore || !stessaLista(ora, e.V.map(numero))) blocca(`registrazione non riuscita; nello storico ora: ${ora.join(', ') || 'niente'}`)
  const cambiate = chiaviDiverse(reale, await impronta(conn))
  if (cambiate.length) blocca('durante la registrazione il database è cambiato', cambiate.map((chiave) => ({ chiave, tipo: 'cambiata' })))
  await scriviSegno(conn, e.V)
  di(`**Registrate nello storico: ${daRegistrare.join(', ')}.** Tabelle e dati non toccati.`)
}

async function applica(opz) {
  await lucchetto(conn)
  const H0 = await storico(conn)
  const p = piano({ file: elenco(), storico: H0, tabelleEsistono: await tabelleEsistono(conn), config: CONFIG })
  if (p.blocco) blocca(p.blocco)
  if (p.rinviate.length) di(`Rinviate (config.json): ${p.rinviate.join(', ')}`)
  if (p.P.length) di(`Da applicare, in quest'ordine: ${p.P.join(', ')}${p.includeAll ? ' (fuori ordine, dichiarato)' : ''}`)
  // Il confronto completo si fa sempre, anche senza niente da applicare: un'esecuzione fallita
  // dopo il commit deve restare rossa quando la si rilancia.
  const daVerificare = await verificheDiPrima(p.H, p.P)
  const gia = p.H.filter((f) => !daVerificare.includes(numero(f)))
  await avviaTemporaneo()
  const reale = await impronta(conn)
  const estensioni = await estensioniEsterne(reale, p.H)
  const esiti = await modelloCorrispondente(p.H, p.P, reale, estensioni)
  const e = await scegli(esiti) ?? meno(esiti)
  if (e.blocco && !p.P.length && !daVerificare.length)
    return attenzione(`${e.blocco}. Le migrazioni erano state applicate bene e non ce ne sono altre, quindi l'app si può pubblicare; ma la prossima migrazione si fermerà`, e.diff)
  if (e.blocco) blocca(p.P.length ? e.blocco : `il database non è quello previsto dalle migrazioni già applicate (mai verificate: ${daVerificare.join(', ')})`, e.diff)
  mostraAvvisi(e, reale)
  if (!p.P.length) {
    if (daVerificare.length && !opz['solo-prova']) await scriviSegno(conn, p.H)
    return di('Il database è già aggiornato, confrontato per intero: niente da applicare.')
  }
  const oggi = await modelloPredefinito(conn)
  if (oggi !== e.modello) blocca(`i permessi predefiniti del database sono "${oggi}", le tabelle esistenti seguono "${e.modello}": serve una decisione (docs/database/PIPELINE.md)`)
  di(`Prova sul database temporaneo superata (permessi "${e.modello}"); il database vero è quello previsto.`)
  if (p.includeAll) stessoRisultato(e.attesoHP, await costruisci(e.modello, [[...p.H, ...p.P].sort()], { estensioni }))
  const cambi = chiaviDiverse(e.attesoH, e.attesoHP)
  di(`Cambieranno ${cambi.length} proprietà, tutte e solo quelle previste dai file.`)

  const tutte = [...p.H, ...p.P]
  const secca = await spingi(conn, tutte, { includeAll: p.includeAll, prova: true })
  if (secca.errore) blocca(`dry-run: ${secca.errore}`)
  if (!stessaLista(secca.migrations, p.P)) blocca(`il dry-run elenca ${secca.migrations.join(', ') || 'niente'} invece di ${p.P.join(', ')}`)
  di(`Dry-run: ${secca.migrations.join(', ')}.`)
  if (opz['solo-prova']) return di('**Prova: niente è stato applicato.**')

  const prima = await conteggi(conn)
  // Ciò che sta per essere applicato non è verificato finché non lo si controlla dopo.
  if ((await leggi(conn, "select to_regclass('supabase_migrations.schema_migrations') is not null")) === 't') await scriviSegno(conn, gia)
  const r = await spingi(conn, tutte, { includeAll: p.includeAll })
  // Si guarda sempre il database, non la risposta: se la CLI muore a metà il server può finire
  // da solo e registrare la migrazione qualche secondo dopo.
  if (r.errore) {
    di(`Errore: ${r.errore}`)
    await attendiQuiete(conn)
  }
  const ora = (await storico(conn)).map((h) => h.version)
  const fatte = p.P.filter((f) => ora.includes(numero(f)))
  if (r.errore) {
    blocca(`applicazione non completata. Applicate davvero: ${fatte.join(', ') || 'nessuna (storico invariato, la migrazione fallita è stata annullata per intero)'}`)
  }
  if (!stessaLista(ora, tutte.map(numero))) blocca(`lo storico non è quello atteso: ${ora.join(', ')}`)
  const dopo = await impronta(conn)
  const GIA = `Le migrazioni ${fatte.map(numero).join(', ')} sono GIÀ applicate e registrate`
  const fine = controlloStato({ vergine: e.vergine, atteso: e.attesoHP, reale: dopo, facoltative: CONFIG.facoltative, altre: cambi })
  if (fine.blocco) blocca(`dopo l’applicazione il database non è quello previsto. ${GIA}`, fine.diff)
  bloccaVerifiche(await verificheFallite(conn, tutte), tutte.filter((f) => !gia.includes(f)).map(numero), `verifiche dei dati non superate dopo l’applicazione. ${GIA}`)
  const calate = righeCalate(prima, await conteggi(conn), CONFIG.tabelleSenzaConteggio)
  if (calate.gravi.length && !p.P.some((f) => distruttiva(contenuto(f)))) {
    await scriviSegno(conn, gia, `righe diminuite in ${calate.gravi.join(', ')} durante la ${fatte.map(numero).join(', ')}`)
    blocca(`righe diminuite in: ${calate.gravi.join(', ')}. ${GIA}`)
  }
  if (calate.gravi.length + calate.lievi.length) attenzione(`meno righe di prima in: ${[...calate.gravi, ...calate.lievi].join(', ')} (l'app è in uso: può essere normale)`)
  await scriviSegno(conn, tutte)
  di(`**Applicate: ${fatte.join(', ')}.** Storico, struttura, permessi e dati verificati.`)
}

// ---------- Avvio ----------
const COMANDI = { avvia: [], ambiente: [], controlla: ['base'], prova: ['base'], stato: [], riconcilia: ['registra'], applica: ['solo-prova'] }
async function main() {
  const [comando, ...resto] = process.argv.slice(2)
  if (!(comando in COMANDI)) blocca(`comando sconosciuto: usa ${Object.keys(COMANDI).join(', ')}`)
  const opz = {}
  for (let i = 0; i < resto.length; i++) {
    const nome = resto[i].replace(/^--/, '')
    if (!resto[i].startsWith('--') || !COMANDI[comando].includes(nome)) blocca(`opzione sconosciuta: ${resto[i]}`)
    opz[nome] = nome === 'base' ? resto[++i] ?? '' : true
  }
  di(`## Database: ${[comando, ...Object.keys(opz).filter((k) => k !== 'base')].join(' ')}\n`)
  if (['stato', 'riconcilia', 'applica'].includes(comando)) apriTarget()
  await { avvia: avviaTemporaneo, ambiente, controlla, prova, stato, riconcilia, applica }[comando](opz)
}
let codice = 0
try {
  await main()
} catch (e) {
  codice = 1
  di(`\n**BLOCCATO: ${e instanceof Blocco || e.message ? e.message : e}**`)
  if (e.diff?.length) mostraDiff(e.diff)
  if (!(e instanceof Blocco)) console.error(ripulisci(e.stack ?? '', segreti))
}
sessioneLucchetto?.stdin.end()
sessioneLucchetto?.kill()
rmSync(LAVORO, { recursive: true, force: true })
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, riepilogo.join('\n') + '\n')
process.exit(codice)
