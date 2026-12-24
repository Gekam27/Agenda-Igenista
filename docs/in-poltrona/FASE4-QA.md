# In poltrona — Fase 4: piano QA del trasferimento telefono → PC (modalità A)

Agente 3 (QA indipendente). Base vincolante: `docs/in-poltrona/FASE4-CONTRATTO.md`; modello delle minacce
`docs/in-poltrona/agente3-trasferimento.md` §5–6 (branch `claude/in-poltrona-architettura`); domande aperte di Codex
in `design/chair-contract.md` (branch `codex/oggi-concepts`, solo lettura). I test sono stati scritti **dal contratto,
prima di leggere il codice** degli Agenti 1 e 2; l'unico punto di contatto con il codice è
`src/transfer/__qa4__/adapter.ts`.

Solo dati sintetici (paziente "Zelinda Quaglierini", righe marcate "sintetico", marcatore personale
`MARCATORE-PERSONALE-ZX9`). Nessuna chiamata al Supabase di produzione.

## Livelli di prova

| Livello | Dove | Cosa simula | Cosa NON dimostra |
|---|---|---|---|
| Unità + integrazione logica | `src/transfer/__qa4__/*.qa.test.ts` (vitest, ambiente node) | Telefono e PC reali (`PhoneTransfer`, `PcReceiver`) contro il fake remoto con la semantica della SQL; orologio e timer finti; server malevolo, rete giù, risposta persa tramite un involucro del remoto | Rete vera, PostgREST, RLS reale, DOM |
| Database | `supabase/tests/18_poltrona.sql` (Agente 2, job `database`) | SQL 0015 su Postgres locale con lo shim `auth` | Supabase ospitato (pg_cron, limiti piattaforma) |
| Due browser | `e2e/poltrona-trasferimento.spec.ts` (Playwright, `E2E_POLTRONA_STACK=1`) | Due **processi** Chromium separati (PC = `pc.html`, telefono = app con vault e dati sintetici) contro Postgres + PostgREST locali, JWT aal2 firmato localmente | Safari/iPhone, fotocamera e scanner QR, rete dello studio, appunti di sistema reali |
| Dispositivi fisici | manuale (istruzioni nel rapporto finale) | iPhone + MacBook reali | — |

Niente di ciò che segue è verificato su dispositivi fisici, salvo dove indicato esplicitamente.

## Scenari

Sigle: C crittografia/QR, S codice di verifica, E cifratura, P payload, F flusso, R revoca/scadenze,
A server malevolo, N rete/interruzioni, I isolamento, W due browser (e2e).

### Invito QR (C)
- C1 identità PC: prefisso `AIP1.`, UUID v4, `pcPub` P-256 non compressa (65 B), `H(segreto)` = primi 16 B di
  SHA-256 ricalcolato in modo indipendente, segreto 20–30 caratteri (vincolo SQL), privata non esportabile.
- C2 layout binario sessionId ‖ pcPub ‖ H ‖ etichetta; il segreto non è nel QR.
- C3 identità indipendenti. C4 parse di un invito valido. C5 etichetta > 24 B troncata o rifiutata.
- C6 inviti alterati → `qr-non-valido` (16 casi: prefisso, troncamenti, base64url, punto fuori curva, chiave
  compressa/zero, etichetta lunga o UTF-8 non valida, testo enorme, non stringa).
- C7 invito oltre 2 minuti → `qr-scaduto` o `expiresAt` ≤ lettura + 2 min (vedi ambiguità 1). C6 punto fuori curva: rifiutato al più tardi in `pair` (F16).

### Codice (S) e cifratura (E)
- S1 6 cifre, uguale sulle due parti, formula del contratto ricalcolata; S2 chiave del telefono sostituita →
  codice diverso; S3 zeri iniziali; S4 chiavi nuove per abbinamento.
- E1 andata e ritorno, nessun testo in chiaro nel cifrato; E2 cifrature non deterministiche.
- E3 → `decifratura-fallita`: seq, transferId, sessionId diversi (AAD), chiave telefono sostituita, PC sbagliato,
  bit cambiati, troncato, vuoto, non base64url, cifrato per altro destinatario, mittente intruso.
- E4 payload decifrato non conforme → rifiutato. E5 oltre 64 KB → `troppo-grande`.

### Payload (P)
- P1 forma esatta; P2 paziente solo iniziali + nascita; P3 niente personali/nextTime/notesHistory/probing/originali.
- P4/P5 nota approvata **corrotta** con sezione `personali` (hash coerente) o selezione `personali` esplicita:
  marcatore mai nel payload. P6 senza nota → `nota-non-approvata`; P7 hash incoerente → `nota-non-approvata`;
  P8 `Visit.notes` modificate → `nota-cambiata`; P9 solo sezioni intere; P10 selezione vuota → `nessuna-sezione`;
  P11 nessun alias con gli oggetti del chiamante.

### Flusso (F), revoca e scadenze (R)
- F1 andata e ritorno; F2 il server vede solo cifrato (log di tutte le chiamate); F3/F4 conferma obbligatoria e
  codice esatto; F5 secondo invio → `gia-inviata`; F6 anteprima = inviato; F7 nota cambiata; F8 nota corrotta;
  F9 Mostra solo con nota pronta; F10/F11 cancellazione 5 minuti dopo l'arrivo; F12 troppo grande;
  F13 "Ho finito"; F14 rigenerazione dell'invito ogni 2 minuti; F15 polling ~2 s.
- R1 revoca prima del ritiro → PC `revocata`, riga cancellata; R2 revoca prima dell'invio; R3 revoca dopo il
  ritiro (comportamento registrato: la sessione è già chiusa dal PC); R4 scadenza della sessione; R5 inviata mai
  ritirata → scaduta; R6 5 segreti sbagliati → revoca; R7 id inesistente → waiting; R8 doppio ritiro → used;
  R9 > 3 postazioni → `troppe-postazioni`; R10 dispose del telefono.

### Server malevolo (A), rete (N), isolamento (I)
- A1 `phone_pub` sostituita → codici diversi, conferma rifiutata; A2 utente distratto che conferma comunque → il PC
  non mostra nulla; A3 cifrato di un'altra sessione; A4 seq cambiato; A5 transferId cambiato; A6 un solo ritiro in
  modalità A; A7 QR di un altro PC → il PC davanti non mostra codici.
- N1/N2 rete giù o risposta persa all'abbinamento; N3/N4 all'invio (mai due trasferimenti); N5 polling;
  N6/N7 ritiro; N8/N9 pagina PC chiusa a metà; N10 app del telefono chiusa dopo l'abbinamento; N11 revoca con rete giù.
- I1 due PC e due telefoni; I2 segreto di un altro PC; I3/I4 altro utente (RLS owner); I5 stesso QR riletto.

### Due browser (W) — `e2e/poltrona-trasferimento.spec.ts`
- W1 PC (processo Chromium A) mostra il QR/invito; telefono (processo B) incolla l'invito, stesso codice di 6 cifre
  su entrambi, conferma, anteprima, invio. PC: "Nota ricevuta", testo **assente dal DOM** prima di "Mostra nota";
  dopo il clic testo = sezioni approvate; nessun `input`/`textarea` per la nota; `spellcheck=false`; telefono
  "ritirata", mai "letta". Marcatore personale assente da DOM e corpi di rete di **entrambi** i lati; il server
  riceve solo cifrato; la pagina PC non chiama `/auth/v1`, non usa storage, non registra service worker.
- W2 revoca dal telefono prima del ritiro → il PC torna senza nota.
- W3 scadenza (orologio controllato) se fattibile.

## Cosa resta da provare su dispositivi fisici
- Scanner QR dell'iPhone (fotocamera, distanza, luce), Safari iOS (WebCrypto P-256/HKDF, @hpke/core), standby
  dell'app durante l'abbinamento, rete dello studio/proxy, appunti di sistema reali (Universal Clipboard, Win+V),
  rendering e leggibilità del QR, confronto reale del codice da parte di una persona.

## Adattatore e ambiguità del contratto
Vedi le assunzioni A1–A6 in testa a `adapter.ts`. Ambiguità annotate durante la scrittura:
1. **Scadenza dell'invito**: il layout binario non ha un campo scadenza, ma `parseInvite(text, now)` deve dare
   `qr-scaduto` (C7).
2. **sessionId nel SAS**: 16 byte o testo UUID (S1 accetta entrambi).
3. **Dove scatta `troppo-grande`**: in `sealPayload` o in `send` (E5/F12).
4. **Revoca dopo il ritiro** (R3): il PC ha già chiuso la sessione; la revoca non può raggiungerlo.
5. **Risposta persa al ritiro** (N7): la riga è cancellata ma il PC non ha il testo; la nota è persa.
6. **Invito rigenerato**: il contratto non dice come la UI legge l'invito nuovo (A6).

Scelte dell'implementazione che chiudono le ambiguità (verificate): (1) l'invito non porta l'ora, `expiresAt` =
lettura + 2 min; la difesa contro un QR vecchio è la rotazione sul PC con 30 s di grazia (`INVITE_GRACE_MS`);
(2) sessionId nel SAS come 16 byte; (3) `troppo-grande` in `sealPayload`; il punto sulla curva si controlla in
`pair` (parseInvite è sincrona). (4) La chiusura della pagina PC (pagehide/scadenza/"Ho finito") chiama `pcEnd`, che
revoca la sessione sul server: un telefono che invia dopo riceve `sessione-revocata`.

## Esiti (integrazione finale dei rami a1 + a2 + a3)

| Insieme | Dove | Esito |
|---|---|---|
| QA logica (C, S, E, P, F, R, A, N, T, K, I) | `src/transfer/__qa4__/*.qa.test.ts` (node) | 108 passano (D1 e D2 corretti) |
| QA pagina PC nel DOM (D1–D7) | `src/transfer/__qa4__/pcpage.qa.test.tsx` (jsdom) | 7/7 |
| Due browser sullo stack locale (W1–W4) | `e2e/poltrona-trasferimento.spec.ts` | 4/4 (Chromium, due processi) |
| Suite completa vitest | `npx vitest run` | tutte verdi; atteso solo l'`it.fails` S14 di review-sync-c |

Comandi:
```sh
npx vitest run src/transfer/__qa4__
npm run e2e:poltrona-stack          # = E2E_POLTRONA_STACK=1 playwright test -c e2e/poltrona-qa.config.ts --trace off
```
La prova tra due browser avvia da sola lo stack (porte 54371–54373), costruisce `dist-poltrona-qa` puntata a
`http://localhost:54371` (si ferma se nella build compare l'indirizzo di produzione), serve la build su
`http://localhost:4176` e cancella tutto alla fine. Esclusa dai job e2e normali (`playwright.config.ts`, testIgnore).

### Difetti trovati durante l'integrazione e già corretti dagli altri agenti
- `PhoneTransfer` con le sole deps del contratto non poteva inviare (costruttore della nota non collegato) — F0.
- Dopo la scadenza il telefono mostrava "revocata" (la chiusura del PC revoca la sessione) — R4.
- `parseInvite` con un valore non stringa lanciava `TypeError` invece di `qr-non-valido` — C6.
- `fakeRemote.ts` con parameter properties rompeva `tsc -b` (`erasableSyntaxOnly`), quindi `npm run build`.

### Corretti dopo la revisione (integrazione finale)
- **D1** — `send()` contemporanei: il secondo tocco viene rifiutato senza toccare lo stato (T1 ora è un test normale).
- **D2** — PC con l'orologio sfasato: scadenza locale prudente, mai già passata per colpa dell'orologio; la scadenza vera
  la impone il server (K1 ora è un test normale).
- **D3** — risposta persa all'abbinamento: il nuovo tentativo riusa le stesse chiavi e, se la sessione esiste già ed è
  nostra e valida, prosegue con lo stesso codice del PC (N2 ora lo richiede).
- **D4 resta aperto di proposito sulla pagina di prova**: per calcolare `approvalStatus` serve leggere la seduta, e la
  guardia degli import vieta a ogni pagina che invia a terzi di importare sedute o composer. La UI definitiva (Codex)
  ha già il composer nella schermata In poltrona e deve passare `status` a `loadVisit` (contratto, F7b).

### Difetti aperti al momento della revisione (gravità) — D1–D3 poi corretti, vedi sopra
- **D1 basso** — `phone.ts` `send`: due `send()` contemporanei (doppio tocco) → un solo trasferimento (giusto), ma
  il secondo fallisce con `gia-inviata` e riporta lo stato a `confermato` anche se la nota è partita; si corregge al
  `refresh` successivo (≤ 3 s nella pagina di prova, che disabilita comunque il pulsante). Test T1, allora `it.fails`; oggi test normale (corretto).
- **D2 basso** — `pc.ts`: la scadenza del server si confronta con l'orologio del PC; un PC avanti di oltre 10 minuti
  passa a "scaduta" subito dopo l'abbinamento. Test K1, allora `it.fails`; oggi test normale (corretto).
- **D3 basso** — risposta persa alla creazione della sessione (N2): il riprovare fallisce (`errore-server` nel fake;
  sul server vero 23505 → messaggio "già inviata", fuorviante); il PC resta "abbinato" a una chiave che nessun
  telefono mostra fino alla scadenza (10 min) e occupa una delle 3 postazioni. Serve un QR nuovo. Nessun effetto
  sulla riservatezza.
- **D4 basso** — la pagina di prova `#/prova/invia-pc` passa solo `{ visit, patient }`: per le visite reali non
  fornisce `status` (approvalStatus), quindi una nota "da riapprovare" (appunti cambiati dopo l'approvazione, note
  non toccate) si potrebbe inviare. L'interfaccia c'è (`loadVisit` → `status`, provato in F7b): la UI definitiva
  deve passarlo.
- **D5 basso / residuo** — chi vede il QR (sessionId) può far revocare la sessione con 5 segreti sbagliati (DoS) e,
  se ha un account aal2 sullo stesso progetto, abbinarsi per primo (il telefono legittimo riceve un errore, il PC
  mostra un codice che non coincide). Coperto dal modello delle minacce (riga 3); iscrizioni chiuse.
- **D6 informativo** — la pagina di prova non revoca uscendo (solo `dispose`): il PC resta abbinato fino alla
  scadenza. La rotta è nel bundle di produzione: senza la 0015 applicata fallisce con `errore-server`.
- **D7 informativo** — scheda del PC nascosta: i timer sono rallentati dal browser, la nota può restare fino a circa
  un minuto oltre i 5 minuti (il controllo dell'orologio a ogni giro e `reveal()` la tolgono comunque).

### Revisione finale (sicurezza, privacy, errori, isolamento di pc.html)
- Crittografia: solo WebCrypto + `@hpke/core` (DHKEM P-256, HKDF-SHA256, AES-256-GCM, modalità auth), privata del PC
  non esportabile, AAD `AIP1|sessionId|transferId|seq`, chiavi per sessione: verificato da E1–E5, A1–A5.
- Server: vede solo testo cifrato, hash del segreto, chiave del telefono, orari (F2, W1 con i corpi di rete dei due
  browser e le righe del DB). RPC del PC solo POST, segreto solo nel corpo, nessun `/auth/v1` dal PC, nessun cookie.
- Personali: il payload rifiuta note con sezioni non cliniche o incoerenti (P4, P5, F8); il PC ricontrolla la forma
  esatta dopo la decifratura; marcatore personale assente da payload, cifrato, DOM, appunti, rete e DB (W1).
- pc.html: niente manifest, non in precache, il service worker la lascia alla rete anche quando controlla l'origine
  (W4); niente storage/cookie/IndexedDB (D1 DOM, W1); rifiuta l'iframe (W4); CSP come l'app nel `<meta>`;
  `_headers` con `no-store` e `frame-ancestors 'none'` per l'indirizzo dedicato; `pageshow` persistito → ricarica.
- Errori: rete giù o risposta persa a ogni passo senza invii doppi (N1–N11); revoca, scadenza, chiusura a metà.

### Simulato vs dispositivi fisici
Tutto quanto sopra è **simulato** (Node/jsdom e Chromium headless su Linux, stack locale). Non verificato: iPhone
Safari (WebCrypto/HPKE, fotocamera e scanner jsQR, standby dell'app), MacBook Safari/Chrome reali, rete dello studio,
Supabase ospitato (gateway, Auth con TOTP vero, pg_cron, log), appunti di sistema reali (Universal Clipboard).

### Prova su iPhone + MacBook (quando Mario decide)
Vincolo tecnico: WebCrypto funziona solo in un contesto sicuro (HTTPS o `localhost`), quindi l'iPhone non può usare
`http://<ip-del-mac>`. Due strade gratuite, senza toccare la produzione:
1. **Progetto Supabase "prova" gratuito** (consigliata): applicare lì la 0015 (procedura in FASE4-CONTRATTO.md),
   `npm run build:prova`, pubblicare la build di prova su un indirizzo HTTPS di prova. MacBook: aprire `pc.html` in
   una finestra privata, "Mostra il codice QR". iPhone: app di prova, cassaforte sintetica, accesso al cloud di prova
   con TOTP, `#/prova/invia-pc` → "Crea la nota sintetica" → "Inquadra il QR del PC". Controllare: stesso codice
   sui due schermi, anteprima senza «PERSONALE-SINTETICO-NON-INVIARE», "Nota ricevuta" sul Mac senza testo finché non
   si clicca "Mostra nota", copia, "Ritirata dal PC" sull'iPhone, revoca prima del ritiro, sparizione dopo 5 minuti.
2. **Stack locale sul MacBook**: possibile solo con HTTPS locale fidato dall'iPhone (certificato di una CA locale
   installata sull'iPhone) e con lo stack in ascolto sulla rete locale (oggi ascolta solo su 127.0.0.1). Più
   laborioso; il MacBook da solo (due browser, Safari + Chrome, su `localhost`) si può provare subito con
   `npm run e2e:poltrona-stack` o a mano seguendo `e2e/poltrona-stack/README.md`.

### Modalità di test (Mario, 2026-12-23)
La prova `#/prova/invia-pc` si apre solo in modalità di test: Impostazioni → Prove tecniche → "Modalità di test"
(spenta di default, flag `modalita-test` in localStorage, sempre accesa nella build "prova"). Accesa, compare il
collegamento "Prova invio della nota al PC". Spenta, la pagina rimanda alle Impostazioni. Risolve D6 (prova raggiungibile
da chiunque nella build di produzione). Sull'iPhone installato: Impostazioni → Modalità di test → Prova invio della nota al PC.

### "Trasferisci al PC" nella schermata In poltrona (2026-12-24)
Documenti › Studio › "Trasferisci al PC" (solo in modalità di test): `src/pages/chair/Transfer.tsx`, design del
laboratorio di Codex, logica `PhoneTransfer`, stato dell'approvazione dal composer (chiude D4 per la UI vera).
Test: `src/pages/chair/Transfer.test.tsx` (invio con sezione esclusa, personale mai inviato, "Non corrisponde",
nota da riapprovare, revoca dopo l'invio, uscita a metà, invito non valido) e `Documents.transfer.test.tsx`.

### Cosa gira nella CI e cosa no (revisione integrata, 2026-12-24)
- **In CI** (`ci.yml`): tutti i test vitest (compresa la QA `__qa4__`, la pagina PC e "Trasferisci al PC"), i test
  del database `supabase/tests/18_poltrona.sql` (job `database`), le prove Playwright del progetto `sync`
  (`e2e/poltrona-pc-sync.spec.ts`: due browser contro il fake Supabase, anche dalla seduta vera) e `e2e-iphone`.
- **Non in CI**: le prove che richiedono lo stack locale Postgres + PostgREST, cioè
  `src/transfer/stack.integration.test.ts` (`POLTRONA_STACK=1`) e `e2e/poltrona-trasferimento.spec.ts`
  (`npm run e2e:poltrona-stack`). Servono il binario di PostgREST: si lanciano a mano (in questo progetto a ogni
  aggiornamento della PR 52). Ultimo esito: 4/4 e 4/4.

### Correzioni della revisione integrata (2026-12-24)
- Riprovare l'abbinamento dopo una risposta persa riusa lo stesso oggetto (stesse chiavi, stessa sessione), sia in
  "Trasferisci al PC" sia nella pagina di prova; prima falliva sempre e la prima sessione restava aperta.
- PC: "Annulla" mentre la nota arriva lascia la pagina chiusa (controllo di `generation` dopo la chiusura della
  sessione), la nota non torna.
- La pagina di prova offre solo la nota sintetica (niente note vere) e uscendo chiude il collegamento.
- Senza la 0015 sul server il messaggio dice che il trasferimento non è ancora attivo (`servizio-non-attivo`).
- Testo delle Impostazioni: la modalità di test mostra anche "Trasferisci al PC", che invia la nota vera.
- Test in `src/pages/chair/Transfer.review.test.tsx` (falliscono senza le correzioni).
