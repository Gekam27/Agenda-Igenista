# Architettura

## Scelte

| Tema | Scelta | Perché |
| --- | --- | --- |
| App | PWA, Vite + React + TypeScript | un solo codice per iPhone e Android, niente store |
| Navigazione | `HashRouter` | funziona su qualsiasi hosting statico, anche in sottocartella |
| Dati | IndexedDB tramite Dexie, sul telefono | il dispositivo è la fonte; il server è facoltativo e riceve solo testo cifrato |
| Cifratura | Web Crypto AES-256-GCM, Argon2id (hash-wasm) | piano del thread sicurezza |
| Offline | service worker (vite-plugin-pwa, `injectManifest`) | l'app si apre senza rete |
| Font | self-hosted (@fontsource) | nessuna richiesta a terzi, CSP rigida possibile |

## Cartelle

```
src/
  data/            livello dati: l'unica cosa che le schermate usano
    store.ts       interfaccia DataStore (contratto)
    dexieStore.ts  implementazione IndexedDB cifrata
    crypto/        primitive (crypto.ts) e cassaforte delle chiavi (vault.ts)
    types.ts       modello dati
  domain/          logica pura e testata: giornale, recap, omonimi, date, dati di esempio
    chair/         motori di In poltrona (appunti, persistenza, revisione della nota)
  notifications/   quando e cosa notificare (schedule.ts), da dove leggere (sources.ts), client
  platform/        blocco automatico, archivio persistente
  sw/sw.ts         service worker: cache offline, notifiche periodiche, push
  theme/           tokens.css (del thread grafica) + base.css (componenti)
  ui/              componenti condivisi e hook
  pages/           schermate (`chair/` per In poltrona)
  share/           PDF, consensi, link cifrati, eliminazione del paziente
  sync/            sincronizzazione cifrata (motore, Supabase, uscita dall'account)
```

## Livello dati

Le schermate non toccano mai Dexie: chiamano `store.*` (vedi `DataStore`).
La sincronizzazione lavora sotto questo livello (`src/sync/`), senza cambiare le schermate. `store.subscribe` notifica ogni
modifica (anche tra schede via `BroadcastChannel`); l'hook `useQuery` rilegge.

Modello: `Studio`, `TreatmentType`, `Patient`, `Appointment`, `Visit`,
`Photo`, `Settings`. Date `YYYY-MM-DD`, orari `HH:mm`, id UUID. Gli indici
composti `[studioId+date]` e `[patientId+date]` tengono veloci giornata e
storico anche con anni di dati. Per cambiare lo schema si aggiunge
`this.version(n+1)` in `AgendaDB` con eventuale `.upgrade()`.

## Cifratura

- **DEK** AES-256-GCM casuale, solo in memoria, non esportabile; si dimentica al blocco.
- La DEK è salvata incartata due volte: con la frase segreta (Argon2id 64 MiB,
  t=3) e con la chiave di recupero (160 bit, Crockford base32, HKDF).
- Blocco all'apertura facoltativo (spento di default, scelta di Mario): la DEK
  sbloccata è salvata in IndexedDB (riga `vault/device`) come `CryptoKey` non
  esportabile, così l'app si apre da sola. Sul disco i dati restano cifrati e
  nessuno script può leggere i byte della chiave, ma chi usa il telefono
  sbloccato apre l'app. La riga non va mai nel cloud né nei backup. Con il
  blocco attivo la riga tiene solo `requireUnlock: true` e valgono blocco
  automatico e Face ID.
- Facoltativo: Face ID / impronta. Una passkey WebAuthn con estensione PRF
  restituisce 32 byte segreti dopo la verifica biometrica; HKDF li trasforma
  nella chiave che incarta di nuovo la DEK (AAD legata all'id della
  credenziale). Per attivarla serve la frase segreta. Le passkey non vanno nei
  backup e un ripristino le azzera. Codice: `src/platform/passkey.ts`.
- Ogni riga: colonne in chiaro solo per indici e notifiche (id, FK, date,
  orari, durata, stato) + `payload` = `"v1." + base64url(IV ‖ ciphertext)`,
  AAD `"tabella:id:v1"`.
- Foto: chiave per file (nel payload, quindi incartata dalla DEK); immagine e
  miniatura cifrate con AAD `photos:id:image|thumb:v1`. Ridimensionate su
  canvas: EXIF rimosso.
- Backup `.agenda`: record della cassaforte + tutte le tabelle cifrate con la
  DEK. Mai in chiaro. Si apre con la frase o la chiave di recupero.
- Ricerca, omonimi e statistiche girano sul client dopo la decifratura.

## Notifiche

`dueNotifications()` decide cosa mostrare; `checkAndNotify()` mostra e segna
la data per non ripetere. Due fonti: `unlockedSource` (app aperta, con nomi
degli studi) e `lockedSource` (service worker ad app chiusa: solo colonne in
chiaro). Su Android/Chrome installato la Periodic Background Sync sveglia il
service worker; su iPhone ad app chiusa servirà Web Push da server (il service
worker gestisce già l'evento `push`).

## Tema

`theme/tokens.css` contiene i token del design Nordic Clinical (responsabile: Codex) più
un blocco di alias usati da `base.css`. Il colore è riservato agli studi (slot `s1`, `s2`, `s3`, sempre con
il numero: `StudioBadge`). Tema scuro automatico da `prefers-color-scheme` o
`data-theme`.

## Condivisione e GDPR

- `src/share/pdf.ts`: generatore PDF minimo senza librerie (Helvetica standard,
  JPEG incorporati così come sono). `patientPdf.ts` costruisce la scheda con i
  soli campi scelti; `consentPdf.ts` la copia del consenso; `deliver.ts` apre il
  foglio di condivisione del telefono o scarica il file.
- Tabelle cifrate `shares` (registro delle condivisioni) e `consents` (consensi
  firmati, firma JPEG nel payload) dalla versione 3 dello schema; finiscono nel backup.
- `store.patients.remove` cancella paziente, appuntamenti, visite, foto, consensi e registro. Delle sedute
  pagabili resta una riga anonima in `worked` (`docs/LAVORO-COMPENSI.md`). Dall'interfaccia si passa
  sempre da `deletePatient`, che prima revoca i link.
- `domain/retention.ts`: schede senza attività da oltre 10 anni; `domain/informativa.ts`: testo
  dell'informativa (modello, da far rivedere) con versione.
- Link cifrato con scadenza: vedi sotto, "Link cifrato della scheda".

## Sincronizzazione cifrata (opzionale)

`src/sync/`: `engine.ts` (logica, testata con un cloud finto), `cloud.ts`
(Supabase: accesso con TOTP obbligatorio, adattatore), `index.ts` (giri
automatici e stato). Ogni scrittura locale mette `[tabella+id]` nella coda
`outbox` (IndexedDB v2). In sincronizzazione ogni riga viene cifrata una
seconda volta per intero con la DEK (AAD `sync:tabella:id:v1`), così il server
non vede neanche date, orari o collegamenti. Foto: file già cifrati nel bucket
privato `photos/<utente>/<id>/image|thumb`. Download per `rev` crescente;
conflitti: vince l'`updatedAt` più recente, a parità l'ultimo arrivato al server
(stessa regola nel trigger SQL, anche per la cassaforte dalla 0013). Per i dati clinici
la versione che perde resta in `conflicts` e si sceglie in "Da rivedere" (`docs/CONFLITTI-CLINICI.md`). Ogni nuova
versione locale ha un'ora sempre successiva a quella che modifica (`nextStamp`).
Invarianti, difetti corretti e rischi aperti: `docs/AFFIDABILITA-DATI.md`.
Schema e istruzioni: `supabase/`.

Nuove tabelle cifrate: aggiungerle a `PLAIN` in `dexieStore.ts` e chiamare `track()` nelle
scritture. Dalla migrazione 0009 il server accetta tabelle nuove: non serve SQL.
Numeri di versione Dexie e SQL già prenotati: `docs/PROJECT-STATUS.md`.

## Link cifrato della scheda

`src/share/link.ts`: PDF cifrato con chiave casuale per link (AAD `share:id:v1`),
salvato in `shared_cards` (scadenza ≤ 30 giorni, revoca, conteggio aperture).
L'indirizzo è `#/scheda-condivisa/<id>/<chiave>`: tutto nel frammento, quindi la
chiave non arriva al server. `open_shared_card` (security definer) consegna il testo
cifrato solo se valido. La pagina `SharedCard.tsx` si apre senza cassaforte.
