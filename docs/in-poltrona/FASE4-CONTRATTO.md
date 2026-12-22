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
