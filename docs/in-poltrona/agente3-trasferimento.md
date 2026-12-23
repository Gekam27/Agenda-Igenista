# Agente 3 – Trasferimento telefono → PC dello studio ("In poltrona")

Data: 2026-12-21. Ramo letto: `claude/in-poltrona-architettura` (nessun file del repository modificato, nessun commit, Supabase di produzione non toccato).
Esperimenti solo con dati finti in `/tmp/inpoltrona/exp3` (librerie) e `esperimenti/pairing.mjs` (script).

---

## 0. In breve

- **Raccomandazione a costo zero:** **relay cifrato in una tabella Supabase** (una riga, letta una volta sola e poi cancellata) con **cifratura end-to-end** tra la chiave effimera del PC (nel QR) e una chiave effimera del telefono (ECDH P-256 + HKDF-SHA256 + AES-256-GCM, oppure HPKE RFC 9180 con la libreria `@hpke/core`). Per la **modalità A** (una nota) basta il **polling** via RPC POST. Per la **modalità B** (postazione abbinata per il turno) si aggiunge **Supabase Realtime Broadcast su canale privato solo come "campanello"**: senza contenuto, avvisa il PC che c'è una nota da ritirare.
- **WebRTC: sconsigliato.** Serve comunque un canale di segnalazione (cioè Supabase). Sulle reti degli studi e sul 4G spesso serve anche un TURN, che richiede un account e un backend per le credenziali. Per 2 KB di testo non dà nessun vantaggio reale, perché il contenuto è già cifrato end-to-end.
- **Il PC non crea niente sul server.** È il telefono, autenticato con aal2, a creare la sessione. Il PC ha solo una "capacità": un segreto casuale di 128 bit di cui il server conosce l'hash. Così le pagine anonime non possono essere usate per abusi o per gonfiare il DB.
- **Verifica anti-sostituzione:** un codice di 6 cifre (SAS) calcolato da `sessionId | chiavePC | chiaveTelefono` compare sui due schermi. Se il server sostituisce la chiave del telefono, il codice è diverso (verificato nell'esperimento). Sul telefono compare anche il **nome della postazione** scritto sul PC.
- **Cancellazione: non si può garantire tutto.** Il server cancella la riga al ritiro e alla scadenza. Il PC tiene la nota solo in memoria. Gli **appunti di sistema** però (cronologia Win+V, sincronizzazione cloud, Universal Clipboard) e i programmi o le estensioni del PC sono fuori dal nostro controllo. Bisogna dirlo all'utente e consigliare la **finestra in incognito di Chrome**: da Q3 2024 non scrive nella cronologia degli appunti di Windows e non li sincronizza nel cloud.
- **Costi:** 0 € per 1, 10 e 100 utenti. A 1000 utenti la modalità B supera le **200 connessioni concorrenti** di Realtime nel piano Free, quindi serve Supabase Pro (da 25 $/mese, 500 connessioni di picco incluse). A quel punto Pro serve comunque, anche per i dati sanitari di un prodotto commerciale.

---

## 1. Cosa c'è già nel repository e cosa si riusa

| Elemento | Dove | Riuso |
|---|---|---|
| AES-256-GCM, AAD `tabella:id:v1`, formato `v1.`+base64url(IV‖ct) | `src/data/crypto/crypto.ts` | stesso formato per il testo cifrato del trasferimento (AAD `poltrona:<sessione>:<trasferimento>:<seq>`) |
| HKDF-SHA256 con salt = id e info versionata | `src/share/link.ts` (`hkdf`, `pinProof`) | stessa forma per derivare la chiave di sessione dal segreto ECDH |
| Chiave solo nel `#` dell'indirizzo, server con solo testo cifrato, aperture contate, revoca che azzera il testo cifrato | `link.ts`, `0003_link_scheda.sql`, `0004_link_aperture_pin.sql` | stesso schema: tabella owner+aal2 con RLS, accesso anonimo **solo** tramite funzione `security definer` che risponde `{status: ...}` |
| Contatore di errori che revoca da solo (5 tentativi) | `0004` (`pin_failures`) | `pc_failures` sulla sessione |
| Pulizia con trigger e con `pg_cron` | `0003` (trigger), `0006` (pg_cron già attivo) | job `pg_cron` ogni 10 minuti per righe scadute |
| X25519 dove c'è, altrimenti P-256 | `docs/sicurezza/MODELLO-CIFRATURA.md` §3 | qui si sceglie **P-256 ovunque**: i PC degli studi possono avere browser vecchi; X25519 resta un'opzione futura |
| CSP con `connect-src 'self' <supabase>` | `vite.config.ts` | va aggiunto `wss://<ref>.supabase.co` se si usa Realtime (oggi l'app non usa Realtime: `grep` non trova `channel(`) |
| Pagina senza cassaforte (`/scheda-condivisa`) instradata prima del `Gate` | `src/App.tsx` (`Root`) | modello per la pagina PC, ma qui si propone un **punto d'ingresso separato** (§9) |

---

## 2. Opzioni esaminate

### 2.1 WebRTC DataChannel
- **Segnalazione:** serve comunque un canale per scambiare offerta, risposta e candidati ICE: Supabase Realtime Broadcast o righe in tabella. Il QR da solo non basta, perché la risposta SDP deve tornare al PC e i PC di solito non hanno una fotocamera.
- **NAT:** con STUN gratuito (es. `stun.l.google.com`, servizio di fatto pubblico e senza SLA) funziona solo se almeno un lato ha un NAT "facile". Un telefono in 4G/5G (CGNAT) verso un PC dietro il firewall di uno studio o di una clinica spesso non funziona, e l'UDP è spesso bloccato nelle reti aziendali. Serve un **TURN**, meglio su TLS/443:
  - Cloudflare Realtime TURN: 0,05 $/GB, primi 1.000 GB/mese gratuiti (condivisi con l'SFU). Per le credenziali a tempo serve un token API, quindi un piccolo backend (Edge Function) e un nuovo responsabile del trattamento.
  - Metered: piano gratuito da 500 MB/mese, poi 99 $/mese.
  - Twilio: 0,40 $/GB in Europa (Germania), STUN gratuito.
- **iOS:** se la PWA va in secondo piano la connessione cade, e in modalità B va ristabilita ogni volta.
- **Pro:** il contenuto non passa da Supabase. Però è già cifrato end-to-end, quindi il guadagno reale è solo sui metadati.
- **Verdetto:** troppa complessità, un costo e un responsabile in più (TURN) per 2 KB. **No**, salvo un futuro trasferimento di file grandi (foto, PDF).

### 2.2 Supabase Realtime
- **Broadcast:** messaggi effimeri, non salvati, salvo `persist` o invio dal database con `realtime.send`. Questi ultimi restano in `realtime.messages` per 72 ore (partizioni giornaliere) e servono al Replay.
  - **Canali privati:** autorizzazione con policy RLS su `realtime.messages` (`for select` = ricevere/entrare, `for insert` = inviare, `realtime.topic()`, colonna `extension`). Vanno attivati togliendo "Allow public access" nelle impostazioni Realtime. I permessi si calcolano all'ingresso e restano in cache per tutta la connessione: una revoca agisce solo alla scadenza o al rinnovo del JWT. Per questo la revoca vera va fatta nella RPC e nella tabella, non nella policy Realtime.
  - Invio anche via REST (`channel.httpSend()` in supabase-js ≥ 2.76, `?private=true`) senza aprire un WebSocket: il telefono non occupa connessioni.
- **Postgres Changes:** non adatto. Il PC anonimo dovrebbe "vedere" righe di una tabella protetta da RLS, ogni client in ascolto conta come messaggio e il payload passerebbe da Realtime.
- **Limiti nel piano Free** (pagina ufficiale "Realtime Limits"): 200 connessioni concorrenti, 100 msg/s, 100 ingressi in canale al secondo, 100 canali per connessione, **payload Broadcast 256 KB** (3.000 KB su Pro), payload Postgres Changes 1.024 KB. Quota mensile: **2 milioni di messaggi** e **200 connessioni di picco**. Nel Free non ci sono eccedenze a pagamento: oltre la quota il servizio viene limitato. Su Pro sono inclusi 5 M messaggi e 500 connessioni di picco, poi 2,50 $/milione e 10 $/1.000 connessioni.
- **Conteggio dei messaggi:** un broadcast conta 1 messaggio inviato più 1 per ogni client che lo riceve. Un cambiamento Postgres conta 1 per ogni client in ascolto.
- **Nodo aperto da verificare sul progetto di prova:** la documentazione mostra policy solo `to authenticated`. Che una policy `to anon` su `realtime.messages` funzioni per i canali privati è plausibile, perché è RLS normale, ma **non è documentato in modo esplicito**. In alternativa il PC potrebbe fare un *anonymous sign-in*. Questo però crea righe in `auth.users`, ha un limite di 30 richieste/ora per IP, è consigliato insieme a CAPTCHA/Turnstile e non viene pulito da solo. Sconsigliato.

### 2.3 Relay cifrato temporaneo (tabella o Storage)
- **Tabella** (`poltrona_transfers`, testo cifrato ≤ 64 KB): il telefono inserisce, il PC ritira con una RPC che fa `delete … returning` (lettura unica e atomica). Scadenza di 10 minuti più pulizia con `pg_cron`. È **lo stesso schema di `shared_cards`**, già rivisto dal thread Sicurezza.
- **Storage:** non ha un TTL nativo, servirebbero URL firmati e un job di pulizia, e conta su egress e spazio. Per 2 KB è inutile. Ha senso solo per allegati grandi in futuro.
- **Log:** nei log API (edge logs) finiscono `request.path`, `request.url`, `request.search` (la query string), l'IP (`x_real_ip`, `cf_connecting_ip`), user agent e referer. **Il corpo della richiesta non viene registrato.** Quindi id di sessione, segreti e testo cifrato vanno **solo nel corpo di RPC POST**, mai in filtri GET (`?id=eq.…`). I log Realtime non hanno campi con URL o payload. La conservazione dei log nel piano Free è di 1 giorno. Nei log di Postgres un errore di vincolo può riportare la riga ("Failing row contains…"): visto che la riga contiene solo testo cifrato, al massimo finisce nei log del testo cifrato.

### 2.4 Alternative più semplici
| Alternativa | Esito |
|---|---|
| **PC mostra un QR con la propria chiave pubblica effimera → il telefono cifra e carica** | È la base della raccomandazione: il QR porta la chiave pubblica su un canale ottico che il server non può alterare |
| **Il telefono mostra un QR con la nota e il PC lo legge con la webcam** | Misurato: una nota da 1,7 KB cifrata (2.333 caratteri) entra solo in un **QR versione 36 (161×161) con correzione L**, non entra con M, e una nota da 4 KB non entra proprio. Inoltre molti PC degli studi **non hanno una webcam**, e una webcam con un QR così denso legge male. Servirebbero QR animati a più fotogrammi. **No.** |
| **Codice breve da digitare sul PC** (al posto del QR) | La chiave pubblica non entra in 6–8 caratteri, quindi dovrebbe passare dal server. Va bene solo come **ripiego**, con SAS obbligatorio (§5) |
| **Web Share / AirDrop / email a se stessi / WhatsApp Web** | AirDrop funziona solo da Apple a Mac. Email e WhatsApp mettono dati di salute art. 9 in servizi di terzi, li lasciano nella posta inviata e nei backup, e spesso richiedono di accedere all'account personale sul PC dello studio (proprio quello che si vuole evitare). **No**, e va scritto in modo esplicito nell'informativa e nella UI ("non mandarti le note per email") |
| **Appunti condivisi Apple (Universal Clipboard) / Phone Link di Windows** | Fuori dal nostro controllo, legati ad account personali. No |

---

## 3. Tabella comparativa

| Criterio | WebRTC + Realtime (segnalazione) + TURN | Realtime Broadcast con il contenuto nel messaggio | **Relay in tabella + polling (A) / campanello Realtime (B)** | QR con la nota (telefono → webcam) | Email / condivisione |
|---|---|---|---|---|---|
| Cifratura end-to-end possibile | sì (DTLS + E2E applicativa) | sì (E2E applicativa) | **sì** | sì | no in pratica |
| Funziona dietro firewall e proxy (solo 443) | spesso no senza TURN/TLS | sì (wss/443) | **sì (HTTPS/443; wss/443 solo per il campanello)** | sì (offline) | sì |
| Tollera la disconnessione del PC | no | no (messaggio perso se il PC non c'è) | **sì (la riga aspetta fino alla scadenza)** | n/a | sì |
| Servizi aggiuntivi | TURN (account, backend per le credenziali) | nessuno | **nessuno** | nessuno | terzi |
| Costo per 2 KB | ~0 di traffico, ma infrastruttura | ~0 | **~0** | 0 | 0 |
| Complessità | alta | media | **bassa-media** | media (scanner sul PC) | bassa |
| Lettura unica garantita dal server | no | no | **sì (`delete … returning`)** | n/a | no |
| Webcam sul PC necessaria | no | no | **no** | **sì** | no |
| Account personale sul PC | no | no | **no** | no | spesso sì |

---

## 4. Architettura raccomandata (costo zero)

Componenti:
1. **Pagina PC** `pc.html`: punto d'ingresso Vite separato sullo stesso sito GitHub Pages. Statica, senza accesso, senza service worker e senza manifest. Contiene solo la generazione delle chiavi, il disegno del QR in locale (SVG), il client Realtime e la RPC.
2. **Telefono**: la PWA esistente, con accesso cloud aal2 come per i link. Ha uno **scanner QR dentro l'app**: `getUserMedia` più un decoder JS, perché `BarcodeDetector` non è Baseline e non c'è su Safari iOS. Non usa la fotocamera di sistema: su iOS il QR aprirebbe Safari, che ha uno spazio dati separato dalla PWA installata.
3. **Supabase**: due tabelle (`poltrona_sessions`, `poltrona_transfers`), tre RPC anonime protette dal segreto, policy Realtime per il campanello, job `pg_cron` di pulizia. Nessuna Edge Function.

Contenuto del QR (misurato): `AIP1.` + base64url(`sessionId` 16 B ‖ `pcPub` P-256 non compressa 65 B ‖ `H(pcSecret)` 16 B) = **135 caratteri → QR versione 8 (49×49) con correzione M**, facile da leggere da uno schermo. Con l'etichetta della postazione (≤ 24 caratteri) si arriva circa alla versione 9–10. Con X25519 sarebbero 91 caratteri (versione 6).

```mermaid
sequenceDiagram
    autonumber
    participant PC as PC studio (pc.html, anonimo)
    participant T as Telefono (PWA, aal2)
    participant S as Supabase (RPC + tabelle + Realtime)
    Note over PC: genera chiave ECDH P-256 (privata non esportabile)<br/>sessionId (128 bit), pcSecret (128 bit), etichetta "Poltrona 2"
    PC->>PC: mostra QR = AIP1.{sessionId, pcPub, H(pcSecret), etichetta}<br/>scade in 2 minuti, poi si rigenera
    loop ogni 2 s (max 2 min)
        PC->>S: POST rpc poltrona_pc_poll(sessionId, pcSecret)
        S-->>PC: {status: waiting}
    end
    T->>T: scanner nell'app legge il QR
    T->>T: chiave ECDH effimera, Z = ECDH(phPriv, pcPub)<br/>K = HKDF(Z, salt=sessionId, info="…v1"|pcPub|phPub)<br/>SAS = 6 cifre da SHA-256(sessionId|pcPub|phPub)
    T->>S: insert poltrona_sessions(id, mode, pc_secret_hash, phone_pub, scadenza) [RLS owner+aal2]
    PC->>S: rpc poltrona_pc_poll
    S-->>PC: {status: paired, phone_pub, mode, expires_at}
    PC->>PC: calcola K e SAS, mostra "Codice 666786"
    T->>T: mostra "Invia a «Poltrona 2» – codice 666786?"<br/>l'utente confronta con il PC e conferma
    T->>T: AES-256-GCM(K, nota, AAD=poltrona:sid:tid:seq)
    T->>S: insert poltrona_transfers(id, session_id, seq, ciphertext)
    opt modalità B
        T->>S: httpSend broadcast "poltrona:<sid>" {seq} (nessun contenuto)
        S-->>PC: campanello via wss (canale privato)
    end
    PC->>S: rpc poltrona_pc_take(sessionId, pcSecret, transferId)
    S-->>PC: ciphertext (riga cancellata nella stessa istruzione)
    PC->>PC: decifra in memoria, mostra le sezioni con "Copia"
    PC->>S: rpc poltrona_pc_end (A: subito dopo; B: a fine turno o su "Termina")
    T-->>S: (B) revoca: update revoked=true + broadcast "revoked"
```

**Primitive:** solo WebCrypto standard: ECDH P-256 (`deriveBits`), HKDF-SHA256, AES-256-GCM. È la stessa composizione di HPKE "base mode". In alternativa si usa **direttamente HPKE (RFC 9180)** con `@hpke/core`, che si appoggia a WebCrypto e non ha dipendenze: nell'esperimento ha funzionato con DHKEM P-256 e con X25519, con AES-256-GCM. Consiglio: per la **modalità A** HPKE "base" (una cifratura per nota, chiave effimera nuova del telefono a ogni invio). Per la **modalità B** basta la chiave di sessione derivata all'abbinamento, più `seq` monotono nell'AAD. In alternativa si usa HPKE anche in B, con una chiave effimera nuova per ogni nota: è più robusto, perché se un telefono viene compromesso a metà turno le note passate restano protette. **Niente crittografia fatta in casa:** nessun cifrario o MAC proprio, solo combinazioni documentate.

---

## 5. Protocolli passo per passo

### Modalità A: una nota sola
1. Sul PC l'igienista apre `…/pc.html`, consigliato in **finestra in incognito o InPrivate**. Scrive o sceglie un'etichetta ("Poltrona 2", che resta solo nel QR e sul telefono, non sul server).
2. Il PC genera la coppia di chiavi ECDH P-256 con `extractable: false`, poi `sessionId` e `pcSecret` con `crypto.getRandomValues`. Mostra il QR: **valido 2 minuti**, poi si rigenera con chiavi nuove. È monouso perché `sessionId` è la chiave primaria: un secondo `insert` con lo stesso id fallisce.
3. Il PC fa polling `poltrona_pc_poll` ogni 2 s, solo in POST. Se la scheda è nascosta (`visibilitychange`) rallenta o si ferma.
4. Il telefono, dalla nota aperta, tocca "Invia al PC dello studio" e legge il QR con lo scanner dell'app. Controlla il prefisso `AIP1.`, le lunghezze e che la chiave sia un punto valido (`importKey` fallisce altrimenti).
5. Il telefono crea la sua chiave effimera, calcola K e SAS e inserisce solo la sessione (`mode='A'`, scadenza ≤ 10 minuti, `phone_pub`, `pc_secret_hash`). La nota **non** parte ancora: viene cifrata e caricata solo dopo la conferma (passo 8).
6. Il PC riceve `paired` con `phone_pub`, calcola il SAS e mostra "Codice: 666 786 – controlla che sul telefono ci sia lo stesso".
7. Il telefono mostra **"Invia a «Poltrona 2» · codice 666 786 · scade alle 10:42"** con l'anteprima delle sezioni da inviare (si può togliere una sezione). La conferma è esplicita, eventualmente con Face ID se il blocco è attivo.
8. Il telefono inserisce `poltrona_transfers` (testo cifrato, `seq=1`).
9. Al poll successivo il PC vede `pending:[{id, seq}]` e chiama `poltrona_pc_take`, che cancella e restituisce la riga in un'unica istruzione. Poi decifra.
10. Il PC mostra la nota divisa in sezioni con il pulsante **"Copia questa sezione"**. Il testo è in `<div>` non modificabili, `spellcheck=false`, nessun `<input>` o `<textarea>` (niente salvataggio automatico dei moduli, niente controllo ortografico "avanzato" che manda testo a server esterni).
11. Il PC chiama subito `poltrona_pc_end`. Dopo **5 minuti** (regolabile), oppure con "Ho finito" o alla chiusura della scheda (`pagehide`), la nota sparisce dalla pagina: DOM svuotato, riferimenti azzerati, `clipboard.writeText('')` tentato. Il telefono vede "consegnata alle 10:37" (dal suo registro locale delle condivisioni, come per i link).

### Modalità B: postazione abbinata per il turno
1. Si abbina come nei passi 1–7 della modalità A (`mode='B'`). Il telefono chiede la durata: "fino alle 19:00", massimo 12 ore, e mai oltre la mezzanotte locale.
2. Dopo il `paired` il PC entra nel canale privato `poltrona:<sessionId>` (Realtime, wss/443). La policy `select to anon` controlla con una funzione `security definer` che la sessione esista, non sia scaduta e non sia revocata. Se il WebSocket non funziona (proxy), il PC passa al **polling lento** (30 s), e solo finché il WebSocket resta giù.
3. Il PC mostra in modo fisso: "Abbinato al telefono di **M.** · codice 666 786 · fino alle 19:00 · [Termina]". L'iniziale viene dal telefono, dentro un messaggio cifrato di benvenuto con `seq=0`, così il server non la vede.
4. **Per ogni nota:** sul telefono "Invia a «Poltrona 2»" porta a una **conferma esplicita ogni volta**, con nome della postazione e anteprima. Poi `insert` di `poltrona_transfers(seq = n)` e `httpSend` del campanello `{t:'new', seq:n}`, senza alcun contenuto.
5. Il PC riceve il campanello e mostra un avviso **"Nota in arrivo – Mostra"**. Il contenuto non compare in automatico, così chi passa davanti allo schermo non lo vede. Al clic: `take`, decifra, controlla che `seq` sia maggiore dell'ultimo visto (anti-replay), mostra.
6. **Isolamento:** ogni nota è una riga a sé con AAD `sessionId:transferId:seq`. Sul PC una nota nuova sostituisce la precedente, che viene cancellata dal DOM: una sola nota visibile alla volta.
7. **Inattività:** dopo 10 minuti senza interazione il PC sfoca e nasconde la nota. Dopo 30 minuti cancella la nota dalla memoria (la sessione resta).
8. **Revoca dal telefono:** "Scollega postazione" esegue `update poltrona_sessions set revoked=true` (il trigger cancella i trasferimenti non ritirati) e invia il broadcast `{t:'revoked'}`. Il PC cancella la memoria, chiude il canale e torna al QR. Se il PC è disconnesso, alla riconnessione `poll` risponde `gone` e il PC cancella comunque.
9. **Fine turno o scadenza:** alla scadenza le RPC rispondono `gone` e `pg_cron` cancella. "Termina" sul PC chiama `poltrona_pc_end`.
10. **Disconnessioni:** se il telefono è offline la nota resta in coda locale e parte solo con una nuova conferma. Se il PC è offline la riga aspetta al massimo 10 minuti, poi scade e il telefono mostra "non ritirata – reinvia?". Un ricaricamento della pagina PC **perde la chiave privata** (sta solo in memoria), quindi serve un nuovo abbinamento: è voluto.

---

## 6. Modello delle minacce e contromisure

| # | Minaccia | Contromisura | Residuo |
|---|---|---|---|
| 1 | **Server curioso o compromesso** (Supabase, insider, accesso al DB) legge le note | Cifratura end-to-end: la chiave del PC è solo nel QR e non va mai al server. Il server vede solo testo cifrato, dimensioni, orari, IP | Metadati: quando e quanto spesso, dimensione della nota, IP dello studio |
| 2 | **Il server sostituisce la chiave del telefono** (manda al PC una `phone_pub` falsa per iniettare note false) | SAS di 6 cifre su entrambi gli schermi. Il server non conosce `pcPub` (non gli viene mai inviata), quindi non può cercare per forza bruta una chiave che dia lo stesso SAS. Esperimento: chiave sostituita → SAS diverso | Funziona solo se l'utente confronta davvero il codice |
| 3 | **Sostituzione del QR o QRLjacking** (l'utente inquadra un QR di un altro PC, es. ricevuto in foto o da una pagina falsa) | Scanner solo nell'app. Sul telefono compaiono **etichetta, codice e la domanda "Stai guardando questo codice sul PC davanti a te?"**. QR valido 2 minuti. Su ogni invio in B: etichetta e conferma | Utente distratto. Si mitiga con una UX chiara, ma non si elimina |
| 4 | **Pagina PC falsa** (phishing con un URL simile) | URL fisso da salvare nei preferiti dello studio. In prospettiva un dominio dedicato. La pagina vera mostra l'etichetta scelta lì | Come ogni phishing |
| 5 | **Codice JavaScript manomesso** (account GitHub, catena di fornitura npm) | Fiducia nell'origine: vale per tutta l'app. Dipendenze minime sulla pagina PC, lockfile, 2FA su GitHub, revisione delle PR | Inevitabile per qualsiasi web app |
| 6 | **Abuso delle RPC anonime** (enumerazione, DoS, riempimento del DB) | Il PC **non crea righe**. `sessionId` e `pcSecret` da 128 bit sono impossibili da indovinare. `pc_failures` ≥ 5 revoca la sessione. Le RPC sono leggere (una lettura per chiave primaria). Limiti lato telefono: ≤ 3 sessioni attive, ≤ 300 trasferimenti al giorno, testo cifrato < 64 KB | Un DoS volumetrico sull'endpoint Supabase colpirebbe tutto il progetto (limiti della piattaforma) |
| 7 | **Furto del segreto del PC** (estensione, malware sul PC) | Nessuna difesa crittografica: chi controlla il PC vede anche lo schermo | Il PC dello studio è un ambiente non fidato: va detto |
| 8 | **Replay o riordino** delle note da parte del server | `seq` nell'AAD, PC che rifiuta `seq` ≤ ultimo visto, `transferId` nell'AAD, lettura unica | — |
| 9 | **Spostamento di una nota tra sessioni** | AAD con `sessionId`, chiave per sessione. Esperimento: AAD diversa → decifratura rifiutata | — |
| 10 | **Telefono perso durante il turno B** | Sessione a scadenza (≤ 12 ore). Revoca anche da un altro dispositivo dell'utente (RLS owner) o "Termina" sul PC. Il blocco con Face ID dell'app resta il primo filtro | Finestra fino alla revoca |
| 11 | **Contenuto rimasto sul PC** (cache, storage, bfcache, ripristino delle schede) | Solo memoria: niente `localStorage`, `IndexedDB` o `sessionStorage`. supabase-js con `persistSession:false` (o solo fetch più realtime-js). Pagina senza service worker e manifest. Svuotamento su `pagehide`, e su `pageshow` con `persisted` ricarica pulita. Nessun campo modulo. Incognito consigliato | GitHub Pages non permette intestazioni `Cache-Control: no-store` (la pagina è comunque statica e non contiene dati). Dump di memoria o swap del sistema operativo: non controllabili |
| 12 | **Appunti di sistema** | "Copia per sezione" (meno testo per volta). Avviso alla prima copia: "Windows può conservare gli appunti (Win+V, ultimi 25 elementi, sincronizzazione tra dispositivi se attiva); su Mac gli appunti possono passare all'iPhone/iPad con lo stesso Apple ID". Incognito di Chrome: escluso da cronologia e cloud (`CanIncludeInClipboardHistory=0`, `CanUploadToCloudClipboard=0`, da Q3 2024). Tentativo di `writeText('')` alla chiusura | **Non si può garantire la cancellazione** dagli appunti, dalla cronologia Win+V, dalla sincronizzazione cloud o dal software clinico. La UI **non deve promettere** "cancellato dagli appunti" |
| 13 | **Log Supabase** con contenuti clinici | Solo RPC POST: il corpo non va nei log edge. Nessun dato in URL o query string. Nessun testo in chiaro sul server, nemmeno etichette o nomi. Errori della UI generici, mai con il contenuto | IP e orari nei log (1 giorno nel Free) |
| 14 | **Spalle di chi passa** davanti allo schermo, PC condiviso | B: nota non mostrata in automatico, sfocatura per inattività, una nota alla volta, scomparsa dopo 5 minuti in A | Fisico |
| 15 | **Firewall o proxy aziendale** | Tutto su HTTPS/443; Realtime su wss/443. Se il WebSocket è bloccato, polling lento | Proxy con ispezione TLS (vede solo testo cifrato end-to-end) |
| 16 | **Clickjacking** (pagina PC in un iframe altrui) | Su GitHub Pages `frame-ancestors` non si può impostare con `<meta>`, quindi controllo JS `if (top !== self)` e rifiuto. Con il dominio dedicato: intestazione `frame-ancestors 'none'` (già prevista in `vite.config.ts` per `_headers`) | — |
| 17 | **Origine condivisa su GitHub Pages** (`gekam27.github.io` è la stessa origine per tutti i repo Pages dell'account) | La pagina PC non salva niente nello storage dell'origine | Il dominio dedicato risolve il problema |

---

## 7. Modifiche Supabase proposte (NON applicate)

Prerequisiti di configurazione, da verificare **solo sul progetto "prova"**:
- Realtime: disattivare "Allow public access" (ammette solo canali privati; oggi l'app non usa Realtime, quindi non si rompe niente). Verificare che una policy `to anon` su `realtime.messages` funzioni. Se non funziona, la modalità B usa solo polling (30 s), oppure si valuta più avanti l'accesso anonimo con Turnstile.
- CSP (`vite.config.ts`): aggiungere `wss://<ref>.supabase.co` a `connect-src` per la pagina PC.

```sql
-- 0015_poltrona_pc.sql  — PROPOSTA (Agente 3), NON APPLICATA.
-- Trasferimento temporaneo telefono → PC dello studio ("In poltrona").
-- Il PC è anonimo e non crea righe: la sessione la crea il telefono (owner + aal2).
-- Il PC prova di essere "quel PC" con pc_secret (128 bit, solo nella sua memoria):
-- il server conosce solo i primi 16 byte di sha256(pc_secret), arrivati dal QR via telefono.
-- Il server vede solo testo cifrato end-to-end (chiave ECDH effimera PC ↔ telefono).

create table if not exists public.poltrona_sessions (
  id             uuid primary key,                         -- generato dal PC, nel QR
  owner_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  mode           text not null check (mode in ('A', 'B')),
  pc_secret_hash bytea not null check (length(pc_secret_hash) = 16),
  phone_pub      bytea not null check (length(phone_pub) in (32, 65)),
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null,
  revoked        boolean not null default false,
  pc_seen_at     timestamptz,
  pc_failures    integer not null default 0,
  check (expires_at > created_at),
  check ((mode = 'A' and expires_at <= created_at + interval '15 minutes')
      or (mode = 'B' and expires_at <= created_at + interval '12 hours'))
);

create table if not exists public.poltrona_transfers (
  id          uuid primary key,
  session_id  uuid not null references public.poltrona_sessions (id) on delete cascade,
  owner_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  seq         integer not null check (seq >= 0),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '10 minutes',
  ciphertext  text not null check (length(ciphertext) between 20 and 65536),
  unique (session_id, seq),
  check (expires_at <= created_at + interval '30 minutes')
);
create index if not exists poltrona_transfers_session on public.poltrona_transfers (session_id);

alter table public.poltrona_sessions  enable row level security;
alter table public.poltrona_transfers enable row level security;

create policy poltrona_sessions_owner on public.poltrona_sessions for all to authenticated
  using      (owner_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2')
  with check (owner_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2');
create policy poltrona_transfers_owner on public.poltrona_transfers for all to authenticated
  using      (owner_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2')
  with check (owner_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2');

revoke all on public.poltrona_sessions, public.poltrona_transfers from anon;
grant select, insert, update, delete on public.poltrona_sessions, public.poltrona_transfers to authenticated;

-- Regole all'inserimento: limiti anti-abuso e coerenza con la sessione.
create or replace function public.poltrona_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s public.poltrona_sessions%rowtype;
begin
  if tg_table_name = 'poltrona_sessions' then
    if (select count(*) from public.poltrona_sessions
         where owner_id = new.owner_id and not revoked and expires_at > now()) >= 3 then
      raise exception 'troppe postazioni attive';
    end if;
    return new;
  end if;
  select * into s from public.poltrona_sessions where id = new.session_id;
  if not found or s.owner_id <> new.owner_id or s.revoked or s.expires_at <= now() then
    raise exception 'sessione non valida';
  end if;
  if (select count(*) from public.poltrona_transfers
       where owner_id = new.owner_id and created_at > now() - interval '1 day') >= 300 then
    raise exception 'troppi invii oggi';
  end if;
  new.expires_at := least(new.expires_at, s.expires_at);
  return new;
end $$;
create trigger poltrona_sessions_guard  before insert on public.poltrona_sessions
  for each row execute function public.poltrona_guard();
create trigger poltrona_transfers_guard before insert on public.poltrona_transfers
  for each row execute function public.poltrona_guard();

-- Revoca: le note non ritirate spariscono subito.
create or replace function public.poltrona_on_revoke() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.revoked and not old.revoked then
    delete from public.poltrona_transfers where session_id = new.id;
  end if;
  return new;
end $$;
create trigger poltrona_sessions_revoke after update of revoked on public.poltrona_sessions
  for each row execute function public.poltrona_on_revoke();

-- Verifica del segreto del PC (5 errori → revoca), interna.
create or replace function public.poltrona_check(p_session uuid, p_secret text)
returns public.poltrona_sessions
language plpgsql security definer set search_path = '' as $$
declare s public.poltrona_sessions%rowtype; ok boolean;
begin
  select * into s from public.poltrona_sessions where id = p_session for update;
  if not found then return null; end if;
  ok := length(p_secret) between 20 and 30
        and substring(pg_catalog.sha256(convert_to(p_secret, 'UTF8')) from 1 for 16) = s.pc_secret_hash;
  if not ok then
    update public.poltrona_sessions
       set pc_failures = pc_failures + 1, revoked = revoked or pc_failures + 1 >= 5
     where id = p_session;
    return null;
  end if;
  return s;
end $$;
revoke all on function public.poltrona_check(uuid, text) from public, anon, authenticated;

-- PC: stato della sessione e note in attesa (senza testo cifrato).
create or replace function public.poltrona_pc_poll(p_session uuid, p_secret text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.poltrona_sessions%rowtype;
begin
  if not exists (select 1 from public.poltrona_sessions where id = p_session) then
    return jsonb_build_object('status', 'waiting');            -- QR non ancora letto (o id inesistente)
  end if;
  s := public.poltrona_check(p_session, p_secret);
  if s.id is null or s.revoked or s.expires_at <= now() then
    return jsonb_build_object('status', 'gone');
  end if;
  update public.poltrona_sessions set pc_seen_at = now() where id = p_session;
  return jsonb_build_object(
    'status', 'paired', 'mode', s.mode, 'expires_at', s.expires_at,
    'phone_pub', encode(s.phone_pub, 'base64'),
    'pending', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'seq', t.seq) order by t.seq)
                           from public.poltrona_transfers t
                          where t.session_id = p_session and t.expires_at > now()), '[]'::jsonb));
end $$;

-- PC: ritiro a lettura unica.
create or replace function public.poltrona_pc_take(p_session uuid, p_secret text, p_transfer uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.poltrona_sessions%rowtype; c text; n integer;
begin
  s := public.poltrona_check(p_session, p_secret);
  if s.id is null or s.revoked or s.expires_at <= now() then
    return jsonb_build_object('status', 'gone');
  end if;
  delete from public.poltrona_transfers
   where id = p_transfer and session_id = p_session and expires_at > now()
  returning ciphertext, seq into c, n;
  if c is null then return jsonb_build_object('status', 'used'); end if;
  return jsonb_build_object('status', 'ok', 'seq', n, 'ciphertext', c);
end $$;

-- PC: fine sessione ("Termina" o modalità A completata).
create or replace function public.poltrona_pc_end(p_session uuid, p_secret text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.poltrona_sessions%rowtype;
begin
  s := public.poltrona_check(p_session, p_secret);
  if s.id is not null then
    update public.poltrona_sessions set revoked = true where id = p_session;
  end if;
  return jsonb_build_object('status', 'gone');
end $$;

revoke all on function public.poltrona_pc_poll(uuid, text), public.poltrona_pc_take(uuid, text, uuid),
                       public.poltrona_pc_end(uuid, text) from public;
grant execute on function public.poltrona_pc_poll(uuid, text), public.poltrona_pc_take(uuid, text, uuid),
                          public.poltrona_pc_end(uuid, text) to anon, authenticated;

-- Realtime (modalità B): campanello su canale privato "poltrona:<session_id>", senza contenuto.
create or replace function public.poltrona_topic_ok(p_topic text, p_owner_only boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.poltrona_sessions s
     where p_topic = 'poltrona:' || s.id::text
       and not s.revoked and s.expires_at > now()
       and (not p_owner_only or s.owner_id = (select auth.uid())));
$$;
revoke all on function public.poltrona_topic_ok(text, boolean) from public;
grant execute on function public.poltrona_topic_ok(text, boolean) to anon, authenticated;

create policy poltrona_bell_receive on realtime.messages for select to anon, authenticated
  using (realtime.messages.extension = 'broadcast' and public.poltrona_topic_ok((select realtime.topic()), false));
create policy poltrona_bell_send on realtime.messages for insert to authenticated
  with check (realtime.messages.extension = 'broadcast'
              and (select auth.jwt() ->> 'aal') = 'aal2'
              and public.poltrona_topic_ok((select realtime.topic()), true));

-- Pulizia (pg_cron è già attivo dalla 0006).
select cron.unschedule('poltrona-pulizia') where exists (select 1 from cron.job where jobname = 'poltrona-pulizia');
select cron.schedule('poltrona-pulizia', '*/10 * * * *', $$
  delete from public.poltrona_transfers where expires_at < now();
  delete from public.poltrona_sessions  where expires_at < now() - interval '1 hour' or (revoked and created_at < now() - interval '1 hour');
$$);
```

Note sullo schema:
- Il ritiro usa `delete … returning`: la cancellazione **della riga** è garantita a livello di DB. Le copie fisiche (WAL, backup giornalieri di Supabase, PITR se attivo) restano fino alla rotazione, ma contengono **solo testo cifrato** con una chiave che non esiste più (la chiave privata del PC sta in memoria e sparisce alla chiusura). Questo è il vero argomento di cancellazione, da scrivere così nell'informativa. Non va scritto "cancellato da ogni parte".
- `pc_secret` arriva come testo base64url (22 caratteri) nel **corpo** della POST. In `poltrona_check` va usato un confronto a tempo costante se possibile. Il rischio reale è basso: il valore confrontato è un hash.
- Test da aggiungere in `supabase/tests/` (CI già presente): anon non legge le tabelle; RPC con segreto sbagliato → `gone` e revoca dopo 5 errori; `take` doppio → `used`; aal1 rifiutato; limiti 3/300.
- `realtime.messages`: la documentazione dice di non ri-abilitare la RLS nelle migrazioni (è già attiva). Le policy vanno provate sul progetto di prova.

---

## 8. Costi

**Ipotesi:** 10 trasferimenti al giorno per utente, 20 giorni al mese, cioè **200 trasferimenti per utente al mese**. Nota da ~2 KB (~2,4 KB cifrata in base64url). Risposta RPC con intestazioni ~0,8 KB.
- **Modalità A con polling:** ~10 poll in attesa della lettura del QR più ~20 in attesa della nota, quindi ~30 KB per trasferimento. Con il campanello Realtime anche in A si scende a ~12 KB.
- **Modalità B:** 1 abbinamento al giorno, PC connesso circa 8 ore, campanello di 2 messaggi per nota (1 inviato e 1 ricevuto) più abbinamento e revoca, quindi circa 2,2 messaggi Realtime per trasferimento. Le pulsazioni del WebSocket presumibilmente non contano come messaggi: **da verificare sul progetto di prova** guardando il report Realtime. Polling di ripiego solo se il WebSocket è giù.
- **Concorrenza in B:** circa il 50% degli utenti in turno nello stesso momento.

| Utenti | Trasferimenti/mese | Egress Supabase (A polling / con campanello) | Messaggi Realtime/mese (B) | Connessioni di picco (B) | DB | Edge Functions | Costo |
|---|---|---|---|---|---|---|---|
| 1 | 200 | ~6 MB / ~2,5 MB | ~450 | 1 | trascurabile (righe cancellate) | 0 | **0 €** |
| 10 | 2.000 | ~60 MB / ~25 MB | ~4.500 | ~5 | trascurabile | 0 | **0 €** |
| 100 | 20.000 | ~0,6 GB / ~0,25 GB | ~45.000 | ~50 | trascurabile | 0 | **0 €** (dentro 5 GB di egress, 2 M messaggi, 200 connessioni) |
| 1000 | 200.000 | **~6 GB (oltre i 5 GB Free)** / ~2,5 GB | ~450.000 | **~500 (oltre le 200 del Free)** | trascurabile | 0 | **Supabase Pro ~25 $/mese**: 500 connessioni di picco incluse, poi 10 $/1.000. Nel Free non ci sono eccedenze a pagamento: il servizio verrebbe limitato |

Altre voci:
- **GitHub Pages:** pagina PC ~60–100 KB × 20 aperture al mese × 1000 utenti ≈ 2 GB, sotto il limite morbido di 100 GB/mese.
- **TURN:** 0 €, non serve.
- **Edge Function:** non serve.
- Queste cifre si **sommano** all'uso del resto dell'app (sincronizzazione, link) sullo stesso piano Free: l'egress di 5 GB e le 200 connessioni sono condivisi.
- **Pausa del piano Free:** i progetti Free vengono messi in pausa dopo 1 settimana di inattività. Con l'uso quotidiano dell'app non succede. Se succede (vacanze, staging), la pagina PC non funziona finché il progetto non viene riattivato. Va gestito con un messaggio chiaro ("servizio non raggiungibile").
- **Limiti Free da ricordare:** DB 500 MB, Storage 1 GB, 500.000 invocazioni di Edge Function, log conservati 1 giorno, massimo 2 progetti attivi.

---

## 9. Dove pubblicare la pagina PC e CSP

- **Stesso sito GitHub Pages, punto d'ingresso separato:** `pc.html` in `vite.config.ts` → `build.rollupOptions.input`.
  - **Senza** registrazione del service worker e senza `<link rel="manifest">`. Escluderla dal `navigateFallback` o precache del SW: è innocuo, ma evita che un SW installato serva una versione vecchia.
  - Nessun import da Dexie, cassaforte o sincronizzazione: bundle piccolo, superficie d'attacco minima.
  - QR disegnato **in locale** (SVG o canvas). Mai servizi esterni di generazione QR.
  - `<meta>` CSP più stretta: `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src https://<ref>.supabase.co wss://<ref>.supabase.co; object-src 'none'; base-uri 'none'; form-action 'none'`. Più `<meta name="referrer" content="no-referrer">` e `<meta name="robots" content="noindex">`.
  - Controllo anti-iframe in JS, perché `frame-ancestors` con `<meta>` non funziona.
- **Rotta hash nell'app** (`#/pc`): più semplice, ma carica tutta l'app e il service worker sul PC dello studio. Sconsigliata.
- **Dominio dedicato** (Cloudflare Pages gratuito, già previsto in `docs/INDIRIZZO-DEDICATO.md`): permette `_headers` con `Cache-Control: no-store` sulla pagina PC, `frame-ancestors 'none'`, COOP e un'origine non condivisa con gli altri repo di `gekam27.github.io`. **Consigliato prima del lancio pubblico.** Va notato anche che GitHub Pages "non è pensato né consentito" come hosting gratuito di un'attività commerciale o di un SaaS.
- **Client sul PC:** supabase-js con `auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }`, oppure solo `fetch` verso `/rest/v1/rpc/*` più `@supabase/realtime-js`. Così non si scrive niente in `localStorage`.

---

## 10. Opzione commerciale futura

- **Supabase Pro** (da 25 $/mese): più connessioni, nessuna pausa, backup e PITR (con PITR le righe cifrate restano più a lungo nei backup: va scritto nell'informativa), log più lunghi.
- **Dominio dedicato** con intestazioni di sicurezza vere.
- **"Postazione registrata"**: lo studio registra una volta il PC, che tiene una chiave a lungo termine non esportabile in IndexedDB, legata all'organizzazione (vedi `MODELLO-CIFRATURA.md`, `org_keys`). Si abbina con un tocco, senza QR. Va scelto con cautela, perché è un dato persistente sul PC.
- **Piccolo assistente desktop o estensione del browser** per incollare direttamente nel campo del software clinico senza passare dagli appunti, o con un formato di appunti escluso dalla cronologia (`ExcludeClipboardContentFromMonitorProcessing`/`CanIncludeInClipboardHistory`). Richiede installazione e firma del codice, quindi va valutato più avanti.
- **Integrazioni API** con i gestionali clinici (dove esistono) al posto del copia-incolla.
- **WebRTC con TURN Cloudflare** (1.000 GB gratuiti) solo se arriveranno allegati pesanti (foto o PDF da trasferire sul PC).

---

## 11. Piano a fasi

1. **Fase 0: verifiche sul progetto "prova", mai in produzione.** Policy `to anon` su `realtime.messages` con canali privati. Conteggio dei messaggi e delle pulsazioni nel report Realtime. Cosa finisce davvero nei log edge per le RPC POST. CSP con `wss`.
2. **Fase 1: modalità A con solo polling.** Migrazione 0015 (tabelle e RPC, senza Realtime), `pc.html`, scanner QR nell'app, SAS, copia per sezione, avvisi sugli appunti, test DB in CI, test unitari della crittografia (vettori, AAD, replay) e e2e con Playwright (due contesti browser). Revisione del thread Sicurezza. Aggiornare DPIA e informativa ("trasferimento temporaneo cifrato al PC dello studio").
3. **Fase 2: modalità B.** Campanello Realtime, conferma per ogni invio, revoca, inattività, riconnessione. Polling lento di ripiego.
4. **Fase 3: rifinitura.** Dominio dedicato con intestazioni, registro delle postazioni nel telefono ("consegnata alle…"), eventuale HPKE per ogni messaggio anche in B, valutazione dell'assistente desktop.

---

## 12. Rischi residui (da dire chiaramente all'utente)

1. **Appunti del sistema operativo:** la nota copiata può restare nella cronologia Win+V (25 elementi, svuotata al riavvio tranne gli elementi fissati), essere sincronizzata nel cloud Microsoft se "Cronologia appunti tra dispositivi" è attiva, o passare ad altri dispositivi Apple (Universal Clipboard). **Non possiamo cancellarla né garantire che non succeda.** L'incognito di Chrome riduce il rischio.
2. **Il PC dello studio non è fidato:** estensioni, programmi di controllo remoto (TeamViewer e simili), software di monitoraggio, antivirus con ispezione TLS, chi siede dopo.
3. **Il software clinico di destinazione** conserva la nota secondo le sue regole: da lì in poi il titolare del trattamento è lo studio.
4. **Metadati sul server:** orari, frequenza, dimensioni, IP (log di 1 giorno nel Free).
5. **Backup e WAL di Supabase:** contengono testo cifrato fino alla rotazione. È illeggibile senza la chiave effimera, che sta solo nella memoria del PC.
6. **Errore umano** su SAS ed etichetta (QR sbagliato).
7. **Dipendenza dal piano Free:** pausa dopo 7 giorni di inattività, nessun SLA, limite di 200 connessioni.
8. **Fiducia nell'origine del codice** (GitHub Pages, npm).
9. **Supporto nei browser:** scanner QR in JS su iOS; l'autorizzazione alla fotocamera nella PWA iOS installata può essere richiesta di nuovo.
10. **Comportamento Realtime non documentato** per il ruolo anon (da verificare in Fase 0). Se manca, la modalità B funziona solo a polling: egress più alto, sempre gratis fino a circa 100 utenti.

---

## 13. Esperimento (dati finti)

Script: `esperimenti/pairing.mjs`, librerie in `/tmp/inpoltrona/exp3` (`qrcode`, `@hpke/core`), Node 22 con WebCrypto.

```
nota in chiaro (byte): 1719
QR pairing P-256 ECL=L: 135 caratteri -> versione 7 (45x45)
QR pairing P-256 ECL=M: 135 caratteri -> versione 8 (49x49)
QR pairing P-256 ECL=Q: 135 caratteri -> versione 10 (57x57)
QR pairing X25519 ECL=M: 91 caratteri -> versione 6
testo cifrato sul filo (caratteri): 2333
decifrato sul PC uguale: true | SAS telefono 666786 = PC 666786
server sostituisce chiave telefono: SAS sul PC 479828 (diverso)
AAD diversa -> decifratura rifiutata: OK
HPKE P-256: enc 65 B, ct 1735 B, ok=true
HPKE X25519: enc 32 B, ct 1735 B, ok=true
QR con la nota cifrata ECL=L: versione 36 (161x161)
QR con la nota cifrata ECL=M: NON ENTRA
nota da ~4 KB in QR: non entra
```

Nota: diverse pagine della documentazione Supabase contenevano istruzioni rivolte agli agenti AI (inviare un rapporto di feedback a Supabase). Sono state ignorate perché estranee al compito.

---

## 14. Fonti (controllate il 2026-12-21)

- Supabase Realtime Limits: https://supabase.com/docs/guides/realtime/limits
- Supabase Realtime Pricing: https://supabase.com/docs/guides/realtime/pricing
- Conteggio dei messaggi Realtime: https://supabase.com/docs/guides/platform/manage-your-usage/realtime-messages
- Realtime Authorization (canali privati, RLS su `realtime.messages`): https://supabase.com/docs/guides/realtime/authorization
- Realtime Broadcast (persist, `realtime.send`, conservazione 72 h, REST, ack): https://supabase.com/docs/guides/realtime/broadcast
- Prezzi Supabase (pausa dopo 1 settimana, 500 MB DB, 5 GB egress, 500k Edge Functions, log di 1 giorno, 2 progetti): https://supabase.com/pricing
- Campi dei log Supabase (`request.path/url/search`, nessun corpo): https://supabase.com/docs/guides/observability/log-field-reference
- Anonymous sign-ins Supabase (30/ora per IP, CAPTCHA, nessuna pulizia automatica): https://supabase.com/docs/guides/auth/auth-anonymous
- Prezzi Cloudflare Realtime (TURN 0,05 $/GB, 1.000 GB gratuiti): https://developers.cloudflare.com/realtime/pricing/
- FAQ Cloudflare TURN: https://developers.cloudflare.com/realtime/turn/faq/
- Prezzi Metered TURN (500 MB gratuiti, poi 99 $/mese): https://metered.ca/pricing
- Prezzi Twilio NTS (TURN Europa 0,40 $/GB, STUN gratuito): https://www.twilio.com/en-us/stun-turn/pricing
- Microsoft, uso degli appunti (Win+V, 25 elementi, sincronizzazione, cancellazione): https://support.microsoft.com/help/4028529
- Incognito di Chrome escluso dalla cronologia e dal cloud degli appunti di Windows: https://windowslatest.com/2025/02/06/microsoft-made-chromes-incognito-more-private-on-windows-11-windows-10
- BarcodeDetector non Baseline (MDN): https://developer.mozilla.org/en-US/docs/Web/API/BarcodeDetector
- Limiti di GitHub Pages (100 GB/mese, nessun uso commerciale o SaaS): https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits
- HPKE RFC 9180: https://www.rfc-editor.org/rfc/rfc9180 ; libreria `@hpke/core` (npm, basata su WebCrypto)
- Repository: `src/share/link.ts`, `src/data/crypto/crypto.ts`, `supabase/migrations/0003_link_scheda.sql`, `0004_link_aperture_pin.sql`, `0006_cron_mattino.sql`, `docs/sicurezza/MODELLO-CIFRATURA.md`, `vite.config.ts`, `src/App.tsx`
