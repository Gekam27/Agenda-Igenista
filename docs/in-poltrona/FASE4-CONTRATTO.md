# In poltrona — Fase 4: trasferimento telefono → PC (modalità A, QR monouso)

Contratto tecnico per i tre agenti della Fase 4 e per Codex. Base: architettura `docs/IN-POLTRONA-ARCHITETTURA.md`
§5.6, §6, §9 (branch `claude/in-poltrona-architettura`), annesso `docs/in-poltrona/agente3-trasferimento.md` §4–7,
e il prototipo di Codex `design/chair-contract.md` / `design/chair-transfer.md` (branch `codex/oggi-concepts`,
letti in sola lettura). Solo **modalità A**: una nota, un abbinamento, un invio. Niente modalità B, niente Realtime.

## Regole di Mario (vincolanti)

- Nessun servizio a pagamento, nessun dato sanitario reale, nessuna modifica diretta a Supabase di produzione.
- La migrazione SQL si prepara e si prova solo in locale (Postgres + PostgREST locali), mai sulla produzione.
- Nessuna modifica al lavoro locale di Codex. Codex fa il design definitivo; qui solo funzionamento e UI minima di prova.
- Gli appunti "Solo personale" non lasciano **mai** il telefono. Il PC riceve **solo la nota approvata**.
- `min_protocol` invariato, `LEGACY_BLOB_WRITE` attivo, nessun audio, bozze solo locali.
- Non dichiarare verificato su dispositivi fisici ciò che è verificato solo in simulazione.

## Flusso

1. **PC** apre `pc.html` (pagina separata, senza account). Genera in memoria: coppia di chiavi P-256 (privata non
   esportabile dove la libreria lo consente), `sessionId` (UUID v4, 122 bit casuali), `pcSecret` (16 byte casuali).
   Mostra un QR con l'invito `AIP1.` + base64url(`sessionId` 16 B ‖ `pcPub` 65 B ‖ `H(pcSecret)` 16 B ‖ etichetta UTF-8
   ≤ 24 B). L'invito vale **2 minuti**, poi il PC lo rigenera con chiavi nuove. Il PC fa polling (POST) ogni 2 s.
2. **Telefono** (app, accesso cloud aal2 già attivo per la sincronizzazione) legge il QR con lo scanner nell'app
   (fallback: incolla il testo dell'invito, utile per i test e se la fotocamera non va). Controlla prefisso, lunghezze,
   punto P-256 valido, scadenza.
3. Il telefono genera la sua coppia P-256 per questo abbinamento e crea la sessione sul server (`pc_secret_hash`,
   `phone_pub`, scadenza ≤ 10 min). Calcola il **codice di 6 cifre** (SAS) da
   `SHA-256("AIP1-SAS" ‖ sessionId ‖ pcPub ‖ phonePub)` (primi 4 byte big-endian mod 10^6, zeri iniziali).
4. Il PC al poll vede `paired` + `phone_pub`, calcola lo stesso codice e lo mostra.
5. Il telefono mostra **etichetta della postazione, codice, scadenza** e chiede: "Sul PC davanti a te compare lo stesso
   codice?". **Conferma esplicita della postazione** (senza conferma non si può inviare: `codice-non-confermato`).
6. **Anteprima**: sezioni cliniche della nota approvata (si possono togliere sezioni intere, mai righe singole: una
   negazione non si separa dal suo contesto), iniziali + data di nascita del paziente, data della visita. Conferma
   esplicita d'invio.
7. Il telefono cifra con **HPKE RFC 9180** (`@hpke/core`: DHKEM(P-256, HKDF-SHA256), HKDF-SHA256, AES-256-GCM) in
   **modalità auth**: chiave del destinatario = `pcPub`, chiave del mittente = la coppia del telefono confermata dal
   codice. AAD = `AIP1|sessionId|transferId|seq`. Carica una riga `poltrona_transfers` (seq = 1).
8. Il PC al poll vede la nota in attesa, chiama `take` (cancella e restituisce la riga in un'istruzione), apre con la
   propria privata + `phonePub`. Mostra **"Nota ricevuta — verifica la cartella del paziente — [Mostra nota]"**: il
   testo **non è nel DOM** finché non si clicca. Dopo il ritiro il PC chiude la sessione (`end`).
9. Sul PC: testo in elementi non modificabili, `spellcheck=false`, nessun `<input>`/`<textarea>` per la nota; "Copia"
   per sezione e per tutta la nota (solo su clic). La nota sparisce dalla pagina **5 minuti dopo l'arrivo**, con
   "Ho finito", o alla chiusura/nascondimento della pagina (`pagehide`). Testo che non promette cancellazioni non
   garantibili (appunti di sistema, gestionale).
10. **Revoca dal telefono** in ogni momento prima della scadenza: la sessione diventa revocata, la nota non ritirata
    viene cancellata dal server, il PC al poll successivo riceve `gone` e cancella tutto dalla memoria e dal DOM.

## Interfacce (TypeScript)

Cartella `src/transfer/` (logica, nessun JSX) — import guard come per `src/domain/chair/`.

```ts
// types.ts
export const INVITE_PREFIX = 'AIP1.'
export const INVITE_TTL_MS = 120_000          // QR
export const SESSION_TTL_MS = 600_000         // sessione modalità A
export const PC_NOTE_TTL_MS = 300_000         // nota visibile/in memoria sul PC dall'arrivo
export const MAX_CIPHERTEXT = 65_536
export interface PcInvite { sessionId: string; pcPub: Uint8Array; secretHash: Uint8Array; label: string; expiresAt: number }
export type TransferErrorCode =
  | 'qr-non-valido' | 'qr-scaduto' | 'sessione-scaduta' | 'sessione-revocata' | 'rete-assente'
  | 'non-autenticato' | 'cloud-non-configurato' | 'nota-non-approvata' | 'nota-cambiata'
  | 'codice-non-confermato' | 'gia-inviata' | 'nessuna-sezione' | 'troppe-postazioni' | 'troppo-grande'
  | 'decifratura-fallita' | 'errore-server'
export class TransferError extends Error { constructor(readonly code: TransferErrorCode, message?: string) }

/** Testo in chiaro che viene cifrato. Costruito SOLO da Visit.approvedNote (mai da sedute, bozze, appunti). */
export interface TransferPayload {
  v: 1
  kind: 'nota-approvata'
  patient: { initials: string; birthDate?: string }   // per confrontare con la cartella aperta sul PC
  visitDate: string
  noteVersion: number
  noteHash: string                                     // ApprovedNote.hash
  sections: { section: ClinicalSection; title: string; lines: string[] }[]
  sentAt: string
}

// Stati visti dal telefono e dal PC
export type PhoneState = 'pronto' | 'abbinamento' | 'abbinato' | 'confermato' | 'invio' | 'inviata' | 'ritirata'
                       | 'scaduta' | 'revocata' | 'errore'
export type PcState = 'invito' | 'abbinato' | 'nota-pronta' | 'nota-mostrata' | 'chiusa' | 'scaduta' | 'revocata' | 'errore'
```

`ritirata` = il PC ha scaricato e decifrato (riga cancellata, `taken_at` sulla sessione). **Non** significa che una
persona l'abbia letta: il telefono deve dire "ritirata dal PC", mai "letta" o "aperta".

```ts
// remote.ts — confine con il server (implementazione Supabase + fake in memoria con la stessa semantica della SQL)
export interface TransferRemote {
  // telefono: utente autenticato aal2, RLS owner
  createSession(r: { id: string; pcSecretHash: Uint8Array; phonePub: Uint8Array; expiresAt: string }): Promise<void>
  putTransfer(r: { id: string; sessionId: string; seq: number; ciphertext: string }): Promise<void>
  revoke(sessionId: string): Promise<void>
  phoneStatus(sessionId: string): Promise<{ revoked: boolean; expiresAt: string; pcSeenAt?: string; takenAt?: string; pending: number } | null>
  // PC: anonimo, solo RPC POST protette dal segreto
  pcPoll(sessionId: string, secret: string): Promise<
    | { status: 'waiting' } | { status: 'gone' }
    | { status: 'paired'; phonePub: Uint8Array; expiresAt: string; pending: { id: string; seq: number }[] }>
  pcTake(sessionId: string, secret: string, transferId: string): Promise<
    | { status: 'ok'; seq: number; ciphertext: string } | { status: 'used' } | { status: 'gone' }>
  pcEnd(sessionId: string, secret: string): Promise<void>
}
```

```ts
// crypto.ts — solo WebCrypto + @hpke/core, niente crittografia fatta a mano
generatePcIdentity(label): Promise<{ invite: PcInvite; inviteText: string; secret: string; keyPair: CryptoKeyPair }>
parseInvite(text, now): PcInvite                      // TransferError qr-non-valido / qr-scaduto
generatePhoneKeys(): Promise<CryptoKeyPair>
sasCode(sessionId, pcPub, phonePub): Promise<string>  // "123456"
sealPayload(p: TransferPayload, { pcPub, phoneKeys, sessionId, transferId, seq }): Promise<string>   // base64url
openPayload(ct, { pcKeys, phonePub, sessionId, transferId, seq }): Promise<TransferPayload>          // decifratura-fallita
secretHash(secret): Promise<Uint8Array>               // primi 16 byte di SHA-256(secret UTF-8), come la SQL
```

```ts
// payload.ts
buildTransferPayload(input: { visit: Visit; patient: Patient; sections?: ClinicalSection[]; now: Date }): TransferPayload
// nota-non-approvata se manca approvedNote o l'hash non torna; nota-cambiata se Visit.notes diverge dalla nota
// approvata (approvalStatus ≠ approvata); nessuna-sezione se la selezione è vuota. Usa solo approvedNote.sections.
```

```ts
// phone.ts
class PhoneTransfer {
  constructor(deps: { remote: TransferRemote; now(): number; newId(): string; loadVisit(id): Promise<{visit, patient}> })
  parseQr(text: string): PcInvite
  pair(invite: PcInvite): Promise<{ code: string; label: string; expiresAt: number }>
  confirmStation(code: string): void                   // deve coincidere con quello calcolato
  preview(visitId: string, sections?: ClinicalSection[]): Promise<TransferPayload>
  send(visitId: string, sections?: ClinicalSection[]): Promise<{ sentAt: string }>   // una sola volta: gia-inviata
  revoke(): Promise<void>
  refresh(): Promise<PhoneState>                       // legge phoneStatus: ritirata / scaduta / revocata
  subscribe(fn: (s: PhoneState, e?: TransferError) => void): () => void
  dispose(): void                                       // azzera chiavi e stato
}
// pc.ts
class PcReceiver {
  constructor(deps: { remote: TransferRemote; now(): number; setTimer; clearTimer })
  start(label: string): Promise<{ inviteText: string }>          // rigenera ogni INVITE_TTL_MS finché non abbinato
  readonly code?: string
  reveal(): TransferPayload                                         // solo in 'nota-pronta'
  close(): Promise<void>                                            // pcEnd + azzera tutto
  wipe(reason: PcState): void                                       // pagehide, scadenza, revoca
  subscribe(fn: (s: PcState, e?: TransferError) => void): () => void
}
```

## Server (migrazione `supabase/migrations/0015_poltrona_pc.sql`, NON applicata)

Dall'annesso §7, ridotta alla modalità A: `poltrona_sessions` (mode solo 'A', scadenza ≤ 15 min dal created_at, più
`taken_at`), `poltrona_transfers` (una riga per sessione in modalità A, scadenza ≤ sessione), RLS owner + aal2, guard
(≤ 3 sessioni attive, ≤ 300 invii al giorno, testo cifrato ≤ 64 KB), revoca che cancella i trasferimenti, RPC anonime
`poltrona_pc_poll`, `poltrona_pc_take`, `poltrona_pc_end` (segreto nel corpo POST, 5 errori → revoca), pulizia con
`pg_cron` se presente. Test in `supabase/tests/18_poltrona.sql` (CI job `database`). Nessun dato in URL o query.

## Pagina PC

Secondo ingresso Vite `pc.html` + `src/pc/`. Niente service worker (escluso da precache e da `navigateFallback`),
niente manifest, niente Dexie/localStorage/sessionStorage/IndexedDB/cookie, niente supabase-js auth (solo `fetch` POST
alle RPC con la chiave pubblica anon). Rifiuta di stare in un iframe. Su `pageshow` con `persisted` ricarica pulita.
CSP come l'app (stesso `connect-src`).

## Ambiente di prova

Nessun secondo progetto Supabase: Postgres 16 locale (già nel container) + PostgREST (binario da GitHub Releases) +
shim `auth` di `supabase/tests/00_shim_supabase.sql`, JWT firmati localmente con `aal` = `aal2`. Prova tra **due
browser indipendenti** (due processi Chromium separati) con Playwright, solo dati sintetici.

## Ruoli dei tre agenti

1. **Trasferimento** (architettura e implementazione): `crypto.ts`, `phone.ts`, `pc.ts`, `remote` Supabase, pagina PC
   e UI minima di prova sul telefono, ingresso Vite.
2. **Privacy, isolamento, sessioni**: SQL 0015 + test DB, fake remoto con la semantica della SQL, `payload.ts` (solo
   nota approvata, esclusione personali), isolamento della pagina PC (service worker, CSP, storage, pagehide, iframe),
   import guard, stack locale Postgres + PostgREST.
3. **QA indipendente**: test scritti dal contratto prima di leggere il codice (avversari: QR alterato, chiave
   sostituita, codice diverso, replay, doppio ritiro, scadenze, revoca, rete assente, chiusura a metà, personali),
   prova tra due browser sullo stack locale, revisione finale.

## Privacy e sessioni (agente 2)

### Modello delle minacce (modalità A)

Ridotto dall'annesso §6 alla sola modalità A (niente Realtime, niente sessioni lunghe).

| # | Minaccia | Contromisura (dove) | Residuo |
|---|---|---|---|
| 1 | Server curioso o compromesso legge la nota | HPKE end-to-end: la chiave privata del PC non lascia la sua memoria, `pcPub` va solo nel QR (crypto.ts). Il DB ha solo testo cifrato e metadati (0015, colonne verificate dal test `18_poltrona`) | Orari, dimensione, IP |
| 2 | Il server sostituisce la chiave del telefono | Codice di 6 cifre su telefono e PC; il server non conosce `pcPub` | Serve che la persona confronti il codice |
| 3 | QR di un altro PC (foto, pagina falsa) | Scanner nell'app, etichetta + codice + conferma esplicita della postazione, QR valido 2 minuti | Distrazione |
| 4 | Abuso delle RPC anonime (enumerazione, DoS, riempimento) | Il PC non crea righe; `sessionId` e segreto casuali (122/128 bit); 5 segreti sbagliati → revoca; ≤ 3 sessioni attive, ≤ 300 abbinamenti e ≤ 300 invii al giorno per utente (contatori che sopravvivono al ritiro), testo cifrato ≤ 64 KB, una sola nota per sessione, `seq` = 1 | Chi conosce il `sessionId` (lo vede sul QR) può far revocare la sessione con 5 tentativi: si ricomincia |
| 5 | Replay, nota spostata tra sessioni, secondo invio | AAD con `sessionId`, `transferId`, `seq`; ritiro con `delete … returning` (lettura unica); `sent_at`/`taken_at` impediscono un secondo invio | — |
| 6 | Il telefono forza campi del server | Il trigger decide `created_at`, `revoked`, `pc_failures`, `sent_at`, `taken_at`, `mode`; scadenza ridotta a ≤ 15 minuti; il telefono può modificare solo `revoked` e una revoca non si annulla | — |
| 7 | Accesso con un solo fattore o da un altro utente | RLS owner + `aal = aal2` su tabelle e `poltrona_phone_status` (security invoker); anon senza permessi sulle tabelle | — |
| 8 | Contenuto rimasto sul PC | Pagina `pc.html` senza service worker (fuori dalla precache, `stopImmediatePropagation` per le sue richieste in `src/sw/sw.ts`), senza manifest, senza storage (guardia sugli import `src/transfer/testing/isolation.ts` + controllo del codice compilato `scripts/check-pc-bundle.mjs` in `npm run build`), cancellazione su `pagehide`, ricarica pulita su `pageshow` persistente, nota fuori dal DOM finché non si clicca, scomparsa dopo 5 minuti | Dump di memoria, swap del sistema operativo; GitHub Pages non permette `Cache-Control: no-store` (la pagina è statica e senza dati) |
| 9 | Personali sul PC | `buildTransferPayload` legge SOLO `Visit.approvedNote`; rifiuta (mai filtra in silenzio) note con sezioni non cliniche, testo incoerente o hash sbagliato; `nota-cambiata` se `Visit.notes` diverge; forma esatta ricontrollata prima di cifrare e dopo la decifratura (`validateTransferPayload`); guardia degli import: `src/transfer`/`src/pc` non leggono sedute, bozze, manager, persistenza | — |
| 10 | Clickjacking | Rifiuto in un iframe (`top !== self`); `frame-ancestors 'none'` nell'intestazione con il dominio dedicato | — |
| 11 | Il PC accede all'account | La pagina PC non importa supabase-js, Dexie, sincronizzazione o piattaforma; solo `fetch` POST anonimo alle tre RPC | — |
| 12 | Log con contenuti | Segreto e id solo nel corpo POST; nessun testo in chiaro sul server; lo stack locale registra i percorsi e la prova verifica che non contengano id o segreti | IP e orari nei log di Supabase |

### Cosa vede il server

- `poltrona_sessions`: id, proprietario, `mode` = 'A', impronta di 16 byte del segreto del PC, chiave pubblica del telefono
  (65 byte), orari (creazione, scadenza, ultimo poll del PC, invio, ritiro), revoca, errori del segreto. **Nessuna**
  etichetta della postazione, nessun nome, nessun testo.
- `poltrona_transfers`: id, sessione, proprietario, `seq`, orari, testo cifrato (≤ 64 KB).
- `poltrona_usage`: per utente e giorno, numero di abbinamenti e di invii (solo numeri).
- Log della piattaforma: IP, orari, percorso `/rest/v1/rpc/poltrona_pc_*` (mai il corpo).

### Conservazione

- Nota cifrata: cancellata **al ritiro** (`delete … returning`), alla **revoca** (telefono, 5 errori, "Chiudi" dal PC) o
  alla scadenza della sessione (≤ 15 minuti; la pulizia la toglie al più tardi un'ora dopo).
- Sessione: cancellata un'ora dopo la scadenza (pulizia a ogni nuova sessione e, su Supabase, `pg_cron` ogni 10 minuti).
- Contatori giornalieri: 2 giorni.
- WAL e backup giornalieri di Supabase (ed eventuale PITR) possono contenere **testo cifrato** fino alla rotazione: è
  illeggibile senza la chiave privata del PC, che è esistita solo nella memoria della pagina. Da scrivere così
  nell'informativa, mai "cancellato da ogni parte".

### Cosa non si può garantire (la UI non deve prometterlo)

- **Appunti di sistema**: dopo "Copia" il testo può restare nella cronologia (Win+V), passare ad altri dispositivi
  (cronologia tra dispositivi di Windows, Appunti universali Apple) o essere letto da altri programmi.
- **Software clinico**: da quando la nota è incollata, la conserva il gestionale dello studio con le sue regole.
- **Schermate, fotografie dello schermo, controllo remoto** (TeamViewer e simili), estensioni del browser, programmi di
  monitoraggio: il PC dello studio è un ambiente non fidato.
- **Ritirata ≠ letta**: il telefono può dire solo "ritirata dal PC".
- Lo stato "revocata" sul PC arriva al poll successivo (≤ 2 s se la pagina è aperta e la rete c'è).

### Formati per chi implementa (0015)

- Errori dei trigger: il messaggio è il `TransferErrorCode` (`troppe-postazioni`, `sessione-scaduta`, `sessione-revocata`,
  `gia-inviata`, `troppo-grande`, `qr-non-valido`); i vincoli di tabella (testo < 20 caratteri, `seq` ≠ 1, id doppio)
  danno errori Postgres generici → `errore-server`.
- `bytea` in ingresso via PostgREST come `"\x<esadecimale>"`; `phone_pub` in uscita da `poltrona_pc_poll` in base64
  standard **senza a capo**.
- Telefono: `insert` su `poltrona_sessions`/`poltrona_transfers` (con `Prefer: return=minimal`, il predefinito di
  supabase-js), revoca con `update … set revoked = true`, stato con la RPC `poltrona_phone_status(p_session)` (null se
  la sessione non è dell'utente o se l'accesso è aal1).
- Server finto `src/transfer/fakeRemote.ts`: stessa semantica (prove gemelle `fakeRemote.test.ts` ↔ `18_poltrona.sql`).

### Applicare la 0015 (Mario, più avanti — NON ancora)

Nessuno l'ha applicata. Con la pipeline delle migrazioni (PR 63, `docs/database/PIPELINE.md`) **non si usa più il SQL
Editor**: la 0015 arriva al database insieme al merge della PR 52.

- **Attenzione**: se l'interruttore `MIGRAZIONI_AUTOMATICHE` è su `attive`, **unire la PR 52 applica la 0015 in
  produzione da sola** (dopo le prove della pipeline). Quindi la PR 52 si unisce solo quando si decide di attivare il
  trasferimento. Con l'interruttore spento, dopo il merge: Actions › Database › `applica-prova`, poi `applica`.
- La 0015 è già prevista dalla pipeline: numero riservato e `fuoriOrdine` in `supabase/pipeline/config.json` (arriva
  dopo la 0016); la pulizia `poltrona-pulizia` è `facoltativa` (si crea solo se `pg_cron` è attivo). Il controllo dei
  file della pipeline la dà in regola.
- **Prima**: verificare che nessuna tabella `poltrona_*` esista già (altrimenti la pipeline si ferma: "database
  cambiato fuori dalle migrazioni").
- **Controlli dopo** (la pipeline confronta già struttura e permessi; questi sono per chi vuole guardare a mano):
   ```sql
   select relname, relrowsecurity from pg_class where relname like 'poltrona_%' and relkind = 'r';   -- 3 righe, tutte true
   select has_table_privilege('anon', 'public.poltrona_sessions', 'select');                           -- false
   select has_function_privilege('anon', 'public.poltrona_pc_poll(uuid,text)', 'execute');              -- true
   select has_function_privilege('anon', 'public.poltrona_check(uuid,text)', 'execute');                -- false
   select jobname, schedule from cron.job where jobname = 'poltrona-pulizia';                          -- */10 * * * *
   select public.poltrona_pc_poll(gen_random_uuid(), 'qualsiasi-segreto-xx');                          -- {"status": "waiting"}
   ```
- Nessuna modifica a Realtime, Auth, Storage, CSP o `min_protocol`: la CSP dell'app ha già l'origine Supabase in
  `connect-src` e la pagina PC usa la stessa.
- **Tornare indietro**: non esiste "annulla". Si scrive una migrazione nuova (con la riga `-- DISTRUTTIVA: <motivo>`)
  che toglie funzioni, tabelle e la pulizia della 0015; le altre tabelle dell'app non dipendono da queste.
- **Prova in locale** (facoltativa, sul Mac): `brew install postgresql@16 postgrest`, poi `supabase/tests/run.sh` con
  un Postgres locale e `node e2e/poltrona-stack/stack.mjs`.
