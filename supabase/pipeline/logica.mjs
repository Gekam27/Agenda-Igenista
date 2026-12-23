// Logica pura della pipeline (nessun file, nessun database): si prova con
// `node --test supabase/pipeline/logica.prova.mjs`.

export const NOME = /^\d{4}_[a-z0-9_]+\.sql$/
export const numero = (file) => file.slice(0, 4)

// ---------- Lettura dell'SQL ----------
// Divide un file in istruzioni di primo livello. In ogni istruzione i commenti
// spariscono e stringhe e corpi $$…$$ diventano '' (i corpi restano in `corpi`):
// così "delete" dentro una funzione o un commento non è scambiato per un comando.
export function istruzioni(sql) {
  const out = []
  let testo = '', corpi = [], i = 0
  const chiudi = () => {
    const t = testo.replace(/\s+/g, ' ').trim()
    if (t) out.push({ testo: t.toLowerCase(), corpi })
    testo = ''
    corpi = []
  }
  const fino = (fine, cosa) => {
    if (fine < 0) throw new Error(`${cosa} non chiuso`)
    return fine
  }
  while (i < sql.length) {
    const resto2 = sql.slice(i, i + 2)
    const c = sql[i]
    if (resto2 === '--') {
      const f = sql.indexOf('\n', i)
      i = f < 0 ? sql.length : f
    } else if (resto2 === '/*') {
      let livello = 1
      i += 2
      while (livello) {
        if (i >= sql.length) throw new Error('commento /* non chiuso')
        const d = sql.slice(i, i + 2)
        if (d === '/*') livello++
        if (d === '*/') livello--
        i += d === '/*' || d === '*/' ? 2 : 1
      }
      testo += ' '
    } else if (c === "'") {
      // E'…' ammette \' ; nelle altre stringhe il backslash è un carattere qualsiasi.
      const escape = /(^|[^a-z0-9_$])e$/i.test(testo)
      let f = i + 1
      for (;;) {
        if (f >= sql.length) throw new Error('stringa non chiusa')
        if (escape && sql[f] === '\\') f += 2
        else if (sql[f] === "'" && sql[f + 1] === "'") f += 2
        else if (sql[f] === "'") break
        else f++
      }
      corpi.push(sql.slice(i + 1, f))
      testo += "''"
      i = f + 1
    } else if (c === '"') {
      const f = fino(sql.indexOf('"', i + 1), 'nome fra virgolette')
      testo += sql.slice(i, f + 1).replace(/;/g, ' ')
      i = f + 1
    } else if (c === '$' && !/[a-z0-9_$]$/i.test(testo)) {
      const tag = /^\$([a-z_\u0080-\uffff][a-z0-9_\u0080-\uffff]*)?\$/i.exec(sql.slice(i, i + 80))?.[0]
      if (tag) {
        const f = fino(sql.indexOf(tag, i + tag.length), `corpo ${tag}`)
        corpi.push(sql.slice(i + tag.length, f))
        testo += "''"
        i = f + tag.length
      } else {
        testo += c
        i++
      }
    } else if (c === ';') {
      chiudi()
      i++
    } else {
      testo += c
      i++
    }
  }
  chiudi()
  return out
}

// Corpo di un blocco DO, letto con le stesse regole; '' per ogni altra istruzione.
const corpoDo = (s) =>
  /^do\b/.test(s.testo) ? s.corpi.flatMap((c) => istruzioni(c)).map((x) => x.testo).join(' ; ') : ''

const VIETATE = [
  [/^(begin|commit|rollback|abort|end|savepoint|release|start transaction|prepare transaction)\b/, 'comandi di transazione (ogni file è già una transazione)'],
  [/^(?!refresh ).*\bconcurrently\b/, '"concurrently" non può stare in una transazione'],
  [/^(vacuum|cluster|alter system|(create|drop|alter) (database|tablespace)|(create|drop) subscription)\b/, 'comando che non può stare in una transazione'],
  [/^(set (?!local\b|constraints\b)|reset\b|discard\b)/, 'impostazioni che restano attive per le migrazioni successive (usa "set local")'],
  [/^copy\b/, 'copy non è supportato dalla CLI'],
  [/^\\|\s\\[a-z]/, 'comandi di psql (\\…)'],
  [/\bbegin atomic\b/, '"begin atomic" (scrivi il corpo fra $$ … $$)'],
  [/\bsupabase_migrations\b/, 'lo storico delle migrazioni lo scrive solo la pipeline'],
]
const DISTRUTTIVE = [
  /^drop (table|schema|type|domain|sequence|materialized view|extension|owned|role)\b/,
  /^drop\b.*\bcascade\b/,
  /^(truncate|delete from)\b/,
  /^alter table\b.*\bdrop (?!constraint\b|default\b|not null\b|identity\b|expression\b)/,
  /^alter table\b.*\balter (column )?\S+ (set data )?type\b/,
  /^alter (table|type|function|schema|sequence|view)\b.*\brename\b/,
  /^alter table\b.*\b(disable row level security|disable trigger)\b/,
]
const DISTRUTTIVE_DO = /\b(drop (table|schema|column|type|sequence)|truncate|delete from)\b/
const DATI = /^(insert|update|delete|merge|select|call|with|truncate)\b/

// Limite noto: l’SQL costruito con "execute" in un blocco DO non viene letto.
export const toccaDati = (sql) =>
  istruzioni(sql).some((s) => DATI.test(s.testo) || /\b(insert into|update|delete from|perform|merge into)\b/.test(corpoDo(s)))
export const distruttiva = (sql) => /^[ \t]*--[ \t]*DISTRUTTIVA:[ \t]*\S.{9,}/m.test(sql)

export function controllaSql(sql) {
  const errori = []
  let lista
  try {
    lista = istruzioni(sql)
  } catch (e) {
    return [`SQL non leggibile: ${e.message}`]
  }
  if (!lista.length) errori.push('file senza istruzioni')
  const breve = (t) => (t.length > 80 ? t.slice(0, 80) + '…' : t)
  for (const s of lista) {
    const blocco = corpoDo(s)
    for (const [re, perche] of VIETATE) if (re.test(s.testo)) errori.push(`vietato: ${perche} → ${breve(s.testo)}`)
    if (/\b(commit|rollback)\b/.test(blocco)) errori.push('vietato: commit/rollback in un blocco DO')
    if ((DISTRUTTIVE.some((re) => re.test(s.testo)) || DISTRUTTIVE_DO.test(blocco)) && !distruttiva(sql))
      errori.push(`istruzione distruttiva senza la riga "-- DISTRUTTIVA: <motivo>" → ${breve(s.testo)}`)
  }
  return errori
}

// ---------- Controllo dei file ----------
// file: {nome: sql} di adesso. base: {nome: sql} nel punto di partenza del ramo (null = nessun
// confronto). numeriBase: numeri già su main adesso. verifiche: numeri con verifiche/NNNN.sql.
export function controllaFile({ file, base, numeriBase = [], verifiche, config }) {
  const errori = []
  const nomi = Object.keys(file).sort()
  for (const n of nomi) if (!NOME.test(n)) errori.push(`${n}: il nome deve essere come 0017_nome_breve.sql`)
  const buoni = nomi.filter((n) => NOME.test(n))
  const numeri = buoni.map(numero)
  for (const n of new Set(numeri.filter((x, i) => numeri.indexOf(x) !== i))) errori.push(`${n}: numero usato da due file`)
  const max = Math.max(0, ...numeri.map(Number))
  for (let i = 1; i < max; i++) {
    const n = String(i).padStart(4, '0')
    if (!numeri.includes(n) && !(n in config.numeriRiservati)) errori.push(`${n}: numero mancante (o va dichiarato in config.json › numeriRiservati)`)
  }
  if (base) {
    for (const [n, sql] of Object.entries(base)) {
      // Fallita in produzione e quindi mai applicata: si può correggere (se era passata, applica() se ne accorge).
      if (numero(n) in config.maiApplicate) continue
      if (!(n in file)) errori.push(`${n}: già su main, non si può cancellare o rinominare`)
      else if (file[n] !== sql) errori.push(`${n}: già su main, non si può modificare (scrivi una migrazione nuova)`)
    }
    const maxBase = [...numeriBase].sort().at(-1) ?? '0000'
    for (const n of buoni.filter((x) => !(x in base))) {
      if (numero(n) < maxBase && !config.fuoriOrdine.includes(numero(n)))
        errori.push(`${n}: numero più basso dell'ultima su main (${maxBase}); rinumerala o dichiarala in config.json › fuoriOrdine`)
    }
  }
  for (const n of buoni.filter((x) => numero(x) >= config.primaControllata)) {
    for (const e of controllaSql(file[n])) errori.push(`${n}: ${e}`)
    let dati = false
    try { dati = toccaDati(file[n]) } catch { /* già segnalato sopra */ }
    if (dati && !verifiche.includes(numero(n)))
      errori.push(`${n}: può modificare dati, serve supabase/pipeline/verifiche/${numero(n)}.sql`)
  }
  return errori
}

// ---------- Confronto delle impronte ----------
export const chiaviDiverse = (a, b) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).sort()

// Differenze leggibili fra atteso e reale, solo sulle chiavi date.
export function differenze(atteso, reale, chiavi) {
  return [...chiavi].filter((k) => atteso[k] !== reale[k]).sort()
    .map((k) => ({ chiave: k, tipo: !(k in reale) ? 'manca' : !(k in atteso) ? 'in più' : 'diverso' }))
}

// Oggetti estranei che riguardano tabelle e funzioni nostre (es. una policy aggiunta a mano su
// records): nessuna migrazione li crea, ma cambiano la sicurezza. Gli altri non contano.
export function estranei(vergine, reale, toccate) {
  const nostri = new Set([...toccate].flatMap(relazioni))
  return Object.keys(reale).filter((k) => !(k in vergine) && !toccate.has(k) && relazioni(k).some((r) => nostri.has(r))).sort()
}
// Il resto di ciò che non viene dalle migrazioni si mostra soltanto: per esempio una vista su una
// nostra tabella (salta le regole RLS) o permessi cambiati sullo schema.
export const avvisi = (vergine, reale, toccate) =>
  chiaviDiverse(vergine, reale).filter((k) => !toccate.has(k) && k in reale && /\bpublic\b|^illeggibile:/.test(k) && !/^predefiniti:/.test(k))
    .map((chiave) => ({ chiave, tipo: 'non viene dalle migrazioni' }))
const relazioni = (k) => k.match(/\b(public|storage|auth)\.[a-z_][a-z0-9_]*/g) ?? []

// ---------- Riconciliazione ----------
// passi: [{file, prima, dopo}] nell'ordine di esecuzione. Per ogni migrazione dice se i suoi
// effetti ci sono nel database reale:
//   presente  = ogni effetto proprio c'è
//   superata  = effetti tutti sostituiti da migrazioni successive (rieseguirla sarebbe un danno)
//   vuota     = su questo database non cambia niente (es. correzioni già nei file precedenti)
//   assente   = nessun effetto c'è          parziale = solo una parte: serve una persona
// È solo una proposta: la prova vera è ricostruire esattamente l'insieme e confrontarlo.
export function classifica(passi, reale) {
  return passi.map(({ file, prima, dopo }, i) => {
    const delta = chiaviDiverse(prima, dopo)
    const mancanti = [], trovati = []
    for (const k of delta) {
      if (reale[k] === dopo[k]) trovati.push(k)
      else if (!passi.slice(i + 1).some((p) => p.prima[k] !== p.dopo[k] && p.dopo[k] === reale[k])) mancanti.push(k)
    }
    const stato = !delta.length ? 'vuota'
      : trovati.length ? (mancanti.length ? 'parziale' : 'presente')
        : mancanti.length ? 'assente' : 'superata'
    return { file, stato, mancanti }
  })
}

// Insieme candidato. Una "vuota" si può contare solo se non tocca dati o ha una verifica scritta,
// e solo se viene prima dell'ultima migrazione davvero presente.
export function candidate(classi, provabile) {
  const ultima = classi.map((c) => c.stato).lastIndexOf('presente')
  const V = classi.filter((c, i) => ['presente', 'superata'].includes(c.stato) || (c.stato === 'vuota' && i < ultima && provabile(c.file))).map((c) => c.file)
  return { V, nonProvate: classi.filter((c) => !V.includes(c.file)) }
}

// ---------- Piano di applicazione ----------
// storico: [{version, name}] del database. Restituisce il blocco oppure cosa applicare.
export function piano({ file, storico, tabelleEsistono, config }) {
  const daCli = file.filter((f) => !(numero(f) in config.rinviate) || storico.some((h) => h.version === numero(f)))
  const rinviate = file.filter((f) => !daCli.includes(f))
  if (!storico.length && tabelleEsistono)
    return { blocco: 'lo storico è vuoto ma le tabelle esistono già: prima serve la riconciliazione' }
  const H = []
  for (const h of storico) {
    const f = daCli.find((x) => numero(x) === h.version)
    if (!f) return { blocco: `lo storico contiene la versione ${h.version}, che non esiste nel repository` }
    if (h.name && `${h.version}_${h.name}.sql` !== f) return { blocco: `la versione ${h.version} nello storico si chiama "${h.name}", nel repository ${f}` }
    H.push(f)
  }
  H.sort()
  const P = daCli.filter((f) => !H.includes(f)).sort()
  const ultima = H.at(-1) ?? ''
  const prima = P.filter((f) => f < ultima)
  const vietate = prima.filter((f) => !config.fuoriOrdine.includes(numero(f)))
  if (vietate.length) return { blocco: `fuori ordine e non dichiarate in config.json › fuoriOrdine: ${vietate.join(', ')}` }
  // Un file corretto dopo un fallimento ma in realtà già applicato: serve il confronto completo.
  const daVerificare = H.some((f) => numero(f) in config.maiApplicate)
  return { H, P, rinviate, includeAll: prima.length > 0, daVerificare }
}

// Prima di applicare: il reale deve essere quello atteso da H su tutto ciò che H e P toccano.
export function controlloPrima({ vergine, attesoH, attesoHP, reale, toccateDaAltre = [] }) {
  const nuove = chiaviDiverse(attesoH, attesoHP).filter((k) => !(k in attesoH) && k in reale)
  if (nuove.length) return { blocco: 'oggetti della nuova migrazione già presenti nel database (applicata a mano?)', diff: nuove.map((chiave) => ({ chiave, tipo: 'già presente' })) }
  const toccate = new Set([...chiaviDiverse(vergine, attesoH), ...chiaviDiverse(attesoH, attesoHP), ...toccateDaAltre])
  const diff = [...differenze(attesoH, reale, toccate), ...estranei(vergine, reale, toccate).map((chiave) => ({ chiave, tipo: 'estraneo' }))]
  return diff.length ? { blocco: 'il database è stato cambiato fuori dalle migrazioni', diff } : {}
}

export const stessaLista = (a, b) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i])

export const conteggiCalati = (prima, dopo, esclusi) =>
  Object.keys(prima).filter((t) => !esclusi.includes(t) && (dopo[t] ?? -1) < prima[t]).sort()

// ---------- Connessione ----------
export function connessione(env, refApp) {
  const locale = env.TARGET_LOCALE_URL
  if (locale) {
    if (env.SUPABASE_DB_PASSWORD) throw new Error('TARGET_LOCALE_URL e SUPABASE_DB_PASSWORD insieme: scegline uno')
    const u = new URL(locale)
    if (!/^postgres(ql)?:$/.test(u.protocol) || !['127.0.0.1', 'localhost'].includes(u.hostname) || u.search)
      throw new Error('TARGET_LOCALE_URL vale solo per un database su questo computer')
    return { host: u.hostname, porta: u.port || '5432', utente: decodeURIComponent(u.username), db: u.pathname.slice(1) || 'postgres', password: decodeURIComponent(u.password), tls: false }
  }
  const { SUPABASE_DB_PASSWORD: password, SUPABASE_DB_HOST: host = '', SUPABASE_PROJECT_REF: ref = '' } = env
  if (!password) throw new Error('manca il segreto SUPABASE_DB_PASSWORD (ambiente GitHub "produzione")')
  if (password.length < 8 || /[\r\n\0]/.test(password)) throw new Error('SUPABASE_DB_PASSWORD non valida: troppo corta o con un a capo')
  if (!/^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(host)) throw new Error('SUPABASE_DB_HOST non valido: serve l’indirizzo "Session pooler" (aws-…pooler.supabase.com)')
  if (!/^[a-z]{20}$/.test(ref)) throw new Error('SUPABASE_PROJECT_REF non valido: 20 lettere minuscole')
  if (refApp && refApp !== ref) throw new Error('SUPABASE_PROJECT_REF non è il progetto usato dall’app (.env.production)')
  return { host, porta: '5432', utente: `postgres.${ref}`, db: 'postgres', password, tls: true }
}

// Toglie segreti e possibili dati personali da un testo prima di stamparlo (i log sono pubblici).
export function ripulisci(testo, segreti = []) {
  let t = String(testo)
  for (const s of segreti.filter(Boolean)) t = t.replaceAll(s, '***')
  return t
    .replace(/postgres(ql)?:\/\/[^\s"']+/gi, 'postgresql://***')
    .replace(/=\([\s\S]*?\)( already exists| is not present| is still referenced|\.|$)/g, '=(…)$1')
    .replace(/(Failing row contains) [\s\S]*?\)\.?(\n|$)/g, '$1 (…)$2')
    .replace(/(invalid input syntax[^:]*:|invalid input value[^:]*:|value) "[^"]*"/gi, '$1 "…"')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '…@…')
}
export const varianti = (password) => [...new Set([password, encodeURIComponent(password), JSON.stringify(password).slice(1, -1)])]
