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
      corpi.push(sql.slice(i + 1, f).replaceAll("''", "'"))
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

// Comandi dentro i blocchi DO, senza la struttura attorno ("if … then drop …" → "drop …").
// Gli "execute '…'" con testo fisso si aprono; quelli composti con pezzi variabili no: solo revisione.
const comandiDo = (lista) => lista.filter((s) => /^do\b/.test(s.testo)).flatMap((s) => s.corpi.flatMap(dentro))
function dentro(corpo) {
  return istruzioni(corpo).flatMap((x) => {
    // Il comando può cominciare dopo una qualsiasi di queste parole (anche "case … then … else"
    // ne contiene): si guardano il testo intero e tutte le sue code.
    const code = [x.testo, ...[...x.testo.matchAll(/\b(begin|then|else|loop|in)\b(?=\s*\S)/g)].map((m) => x.testo.slice(m.index + m[0].length).trim())]
    const fissi = code.some((t) => /^execute\b/.test(t)) ? x.corpi.flatMap((c) => { try { return istruzioni(c).map((y) => ({ ...y, daExecute: true })) } catch { return [] } }) : []
    return [...code.map((testo) => ({ ...x, testo })), ...fissi]
  })
}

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
  /^drop (table|schema|type|domain|sequence|materialized view|extension|owned|role|user)\b/,
  /^drop\b.*\bcascade\b/,
  /^truncate\b/,
  /\bdelete from\b/, // anche in fondo a una "with …"
  /\bmerge into\b.*\bthen delete\b/,
  /^alter table\b.*\bdrop (?!constraint\b|default\b|not null\b|identity\b|expression\b)/,
  /^alter table\b.*\balter (column )?\S+ (set data )?type\b/,
  /^alter\b.*\brename\b/,
  /^alter table\b.*\b(disable trigger|set schema)\b/,
]
const SICUREZZA = [
  /^alter table\b.*\b(disable|no force) row level security\b/,
  /^(alter|create) (role|user)\b.*\b(bypassrls|superuser)\b/,
  // Permessi su tabelle (o ruoli interi) a chi non ha un account.
  /^grant\b(?!.*\bon (function|procedure|routine|schema|type|sequence|all (functions|procedures|routines|sequences) in schema)\b).*\bto\b.*\b(anon|public)\b/,
  /^grant\b(?!.*\bon\b).*\bto\b.*\bauthenticated\b/,
  /^alter default privileges\b.*\bgrant\b.*\bon tables\b.*\bto\b.*\b(anon|public)\b/,
]
const politica = (t, cosa) => new RegExp(`^${cosa} policy (?:if exists )?("[^"]+"|\\S+) on (?:only )?(\\S+)`).exec(t)?.slice(1).map((x) => x.replace(/^public\./, '')).join(' su ')
const DATI = /^(insert|update|delete|merge|select|call|with|truncate)\b/

// "with …" e "select" di primo livello possono chiamare funzioni che scrivono.
export function toccaDati(sql) {
  const lista = istruzioni(sql)
  return lista.some((s) => DATI.test(s.testo)) ||
    comandiDo(lista).some((s) => /\b(insert into|update|delete from|merge into)\b/.test(s.testo) || (!s.daExecute && /^perform\b/.test(s.testo)))
}
const segnata = (sql, parola) => new RegExp(`^[ \\t]*--[ \\t]*${parola}:[ \\t]*\\S.{9,}`, 'm').test(sql)
export const distruttiva = (sql) => segnata(sql, 'DISTRUTTIVA')

export function controllaSql(sql) {
  const errori = []
  let lista, blocchi
  try {
    lista = istruzioni(sql)
    blocchi = comandiDo(lista)
  } catch (e) {
    return [`SQL non leggibile: ${e.message}`]
  }
  if (!lista.length) errori.push('file senza istruzioni')
  const breve = (t) => (t.length > 80 ? t.slice(0, 80) + '…' : t)
  for (const s of lista) for (const [re, perche] of VIETATE) if (re.test(s.testo)) errori.push(`vietato: ${perche} → ${breve(s.testo)}`)
  for (const s of blocchi) if (/^(commit|rollback)\b/.test(s.testo)) errori.push('vietato: commit/rollback in un blocco DO')
  const tutte = [...lista, ...blocchi]
  const create = tutte.map((s) => politica(s.testo, 'create')).filter(Boolean)
  for (const { testo } of tutte) {
    if (DISTRUTTIVE.some((re) => re.test(testo)) && !distruttiva(sql)) errori.push(`istruzione distruttiva senza la riga "-- DISTRUTTIVA: <motivo>" → ${breve(testo)}`)
    const tolta = politica(testo, 'drop')
    if ((SICUREZZA.some((re) => re.test(testo)) || (tolta && !create.includes(tolta))) && !segnata(sql, 'SICUREZZA'))
      errori.push(`riduce la protezione dei dati: serve la riga "-- SICUREZZA: <motivo>" → ${breve(testo)}`)
  }
  return [...new Set(errori)]
}
// Le verifiche girano sul database vero: solo letture, e almeno una.
export function controllaVerifica(sql) {
  try {
    const lista = istruzioni(sql)
    if (!lista.length) return 'è vuota'
    return lista.every((s) => /^(select|with)\b/.test(s.testo) && !/\b(insert into|update|delete from|merge into)\b/.test(s.testo)) ? '' : 'può contenere solo "select"'
  } catch (e) { return e.message }
}

// ---------- Controllo dei file ----------
// file: {nome: sql} di adesso. base: {nome: sql} nel punto di partenza del ramo (null = nessun
// confronto). numeriBase: numeri già su main adesso. verifiche: {numero: sql} di verifiche/NNNN.sql.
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
    if (dati && !(numero(n) in verifiche))
      errori.push(`${n}: può modificare dati, serve supabase/pipeline/verifiche/${numero(n)}.sql`)
  }
  for (const [n, sql] of Object.entries(verifiche)) if (controllaVerifica(sql)) errori.push(`verifiche/${n}.sql: ${controllaVerifica(sql)}`)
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
// Chiavi che nessuna migrazione tocca ma da cui dipende tutto il resto: si confrontano sempre.
export const SEMPRE = ['ruolo:anon', 'ruolo:authenticated', 'rls:storage.objects']
// config.json › facoltative: oggetti che possono mancare (se ci sono devono essere giusti).
// Anche un'estensione accesa dalla dashboard non è un problema: si segnala soltanto.
export function separaFacoltative(diff, facoltative = {}) {
  const lieve = (d) => (d.tipo === 'manca' && d.chiave in facoltative) || (d.tipo === 'in più' && d.chiave.startsWith('estensione:'))
  return { diff: diff.filter((d) => !lieve(d)), facoltative: diff.filter(lieve) }
}
export const avvisi = (vergine, reale, toccate) =>
  chiaviDiverse(vergine, reale).filter((k) => !toccate.has(k) && k in reale && !/^(predefiniti|estensione|sveglia):/.test(k))
    .map((chiave) => ({ chiave, tipo: 'non viene dalle migrazioni' }))
const relazioni = (k) => k.match(/\b[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*/g) ?? []

// ---------- Riconciliazione ----------
// passi: [{file, prima, dopo}] nell'ordine di esecuzione. Per ogni migrazione dice se i suoi
// effetti ci sono nel database reale:
//   presente  = ogni effetto proprio c'è
//   superata  = effetti tutti sostituiti da migrazioni successive (rieseguirla sarebbe un danno)
//   vuota     = su questo database non cambia niente (es. correzioni già nei file precedenti)
//   assente   = nessun effetto c'è          parziale = solo una parte: serve una persona
// È solo una proposta: la prova vera è ricostruire esattamente l'insieme e confrontarlo.
export function classifica(passi, reale, facoltative = {}) {
  return passi.map(({ file, prima, dopo }, i) => {
    const delta = chiaviDiverse(prima, dopo)
    const mancanti = [], trovati = []
    for (const k of delta) {
      if (k in facoltative && !(k in reale)) continue
      if (reale[k] === dopo[k]) trovati.push(k)
      else if (!passi.slice(i + 1).some((p) => p.prima[k] !== p.dopo[k] && p.dopo[k] === reale[k])) mancanti.push(k)
    }
    const stato = !delta.length ? 'vuota'
      // Un'estensione può averla accesa la dashboard: da sola non prova niente.
      : trovati.some((k) => !k.startsWith('estensione:') || !mancanti.length) ? (mancanti.length ? 'parziale' : 'presente')
        : mancanti.length ? 'assente' : 'superata'
    return { file, stato, mancanti, delta }
  })
}

// Insieme candidato. Una "vuota" (nessun effetto visibile) non è provata: si accetta solo se è
// dichiarata in config.json › senzaEffettoProprio o ha una verifica scritta, e se viene prima dell'ultima migrazione davvero presente.
// Quella già nello storico ci resta: qui non si afferma niente di nuovo.
export function candidate(classi, provabile, registrata = () => false) {
  const ultima = classi.map((c) => c.stato).lastIndexOf('presente')
  const V = classi.filter((c, i) => ['presente', 'superata'].includes(c.stato) || (c.stato === 'vuota' && (registrata(c.file) || (i < ultima && provabile(c.file))))).map((c) => c.file)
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
  return { H, P, rinviate, includeAll: prima.length > 0 }
}

// Prima di applicare: il reale deve essere quello atteso da H su tutto ciò che H e P toccano.
export function controlloPrima({ vergine, attesoH, attesoHP, reale, facoltative }) {
  // Un'estensione già accesa dalla dashboard non è un segno che la migrazione sia passata.
  const nuove = chiaviDiverse(attesoH, attesoHP).filter((k) => !(k in attesoH) && k in reale && !k.startsWith('estensione:'))
  if (nuove.length) return { blocco: 'oggetti della nuova migrazione già presenti nel database (applicata a mano?)', diff: nuove.map((chiave) => ({ chiave, tipo: 'già presente' })), facoltative: [] }
  return controlloStato({ vergine, atteso: attesoH, reale, facoltative, altre: chiaviDiverse(attesoH, attesoHP) })
}
export function controlloStato({ vergine, atteso, reale, facoltative, altre = [] }) {
  const toccate = new Set([...chiaviDiverse(vergine, atteso), ...altre, ...SEMPRE])
  const e = separaFacoltative([...differenze(atteso, reale, toccate), ...estranei(vergine, reale, toccate).map((chiave) => ({ chiave, tipo: 'estraneo' }))], facoltative)
  return { ...e, toccate, blocco: e.diff.length ? 'il database è stato cambiato fuori dalle migrazioni' : '' }
}

export const stessaLista = (a, b) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i])

// Righe diminuite fra prima e dopo. L'app è in uso: qualche riga in meno è normale (lievi);
// una tabella svuotata, sparita o calata di oltre il 5% e 10 righe no (gravi).
export function righeCalate(prima, dopo, esclusi) {
  const calate = Object.keys(prima).filter((t) => !esclusi.includes(t) && (dopo[t] ?? -1) < prima[t]).sort()
  const gravi = calate.filter((t) => !dopo[t] || (prima[t] - dopo[t] > 10 && prima[t] - dopo[t] > prima[t] * 0.05))
  return { gravi, lievi: calate.filter((t) => !gravi.includes(t)) }
}

// Ambiente GitHub "produzione": deve esistere e accettare solo il ramo main.
export function ambienteProtetto(ambiente, regole) {
  const p = ambiente?.deployment_branch_policy
  if (!p?.custom_branch_policies || p.protected_branches) return 'deve accettare solo rami scelti (Selected branches and tags)'
  const rami = (regole?.branch_policies ?? []).map((r) => `${r.type ?? 'branch'}:${r.name}`)
  return rami.length === 1 && rami[0] === 'branch:main' ? '' : `deve accettare solo il ramo main, ora: ${rami.join(', ') || 'nessuno'}`
}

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
// Errore SQL dal database vero: i log sono pubblici e il testo può contenere valori delle righe.
// Si stampano solo le frasi fisse di Postgres che nominano oggetti, il codice e la posizione.
const FRASI = [
  /^(relation|column|type|schema|function|role|constraint|policy|trigger|index|extension|table|view|sequence) [^:]*(does not exist|already exists)/,
  /^permission denied (for|to) [a-z ]+( "?[\w.]+"?)?$/, /^must be (owner|member|superuser)[^:]*$/, /^canceling statement due to (lock timeout|statement timeout|user request)$/,
  /^cannot (drop|alter) [^:]* because other objects depend on it$/, /^(deadlock detected|division by zero)$/, /^terminating connection due to administrator command$/,
]
// premesse = istruzioni aggiunte in testa alla copia data alla CLI (che conta da 0).
export function errorePubblico(testo, premesse = 0) {
  const codice = /SQLSTATE:? ?([0-9A-Z]{5})/.exec(testo)?.[1]
  const posizione = /At statement: (\d+)/.exec(testo)?.[1]
  const frase = testo.split('\n')[0].replace(/^.*?(ERROR|FATAL):\s*/, '').replace(/\s*\(SQLSTATE.*$/, '').trim()
  return [`errore SQL ${codice ?? 'senza codice'}`, FRASI.some((re) => re.test(frase)) && frase.length < 200 && frase, posizione && `istruzione ${Number(posizione) + 1 - premesse} del file`].filter(Boolean).join(' · ')
}
export const varianti = (password) => [...new Set([password, encodeURIComponent(password), JSON.stringify(password).slice(1, -1)])]
