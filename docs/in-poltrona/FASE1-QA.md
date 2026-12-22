# In poltrona v2 — Fase 1: piano di Quality Assurance (Agente 3)

Stato: scritto il 22/12/2026 **prima** del codice degli Agenti 1 e 2, solo dal contratto
([FASE1-CONTRATTO.md](FASE1-CONTRATTO.md)). Dati esclusivamente sintetici ("Paziente Prova A", "Paziente Prova Omonimo"...).
Nessun servizio a pagamento, nessuna API AI, nessun accesso a Supabase o al database di produzione.

## 1. Dove sono le prove

| File | Contenuto |
|---|---|
| `src/domain/chair/__qa__/fakes.ts` | strumenti riutilizzabili: `FakeClock`, generatore con seme `Rng`/`mulberry32`, `FakeRecognizer` (forma Web Speech: intermedi, definitivi, errori, fine, copioni con ritardi, comportamenti allo stop), `makeRecognizerCtor` (available/install finti, Chrome Android, Safari, API che lancia), profili userAgent, pazienti e frasi sintetiche |
| `src/domain/chair/__qa__/adapter.ts` | **unico punto** che conosce le firme vere: facciate `QaManager`, `QaPure`, `QaController`, `detect()`. In testa le assunzioni A1–A10 e D1–D6 da verificare dopo l'unione |
| `src/domain/chair/__qa__/harness.ts` | apertura sedute, invarianti comuni (isolamento, seq 0..n-1, rawText, pile ≤ 200) |
| `src/domain/chair/__qa__/*.test.ts` | scenari del motore degli appunti, del controller di dettatura e della loro integrazione |
| `src/ui/dictation/__qa__/useDictation.qa.test.ts` | `useDictation` con la stessa API usata da `Chair.tsx`, in jsdom con finto `window.SpeechRecognition` |
| `src/ui/dictation/__qa__/no-audio.test.ts` | vincoli statici sul sorgente: niente audio, niente rete, niente DOM in `src/domain/chair`, niente C10 |

Comandi:

```sh
npx vitest run src/domain/chair/__qa__ src/ui/dictation/__qa__        # solo QA
NODE_OPTIONS=--expose-gc npx vitest run src/domain/chair/__qa__/performance.test.ts   # con la prova di memoria
QA_SEED=123 npx vitest run src/domain/chair/__qa__/performance.test.ts                # altro seme per la prova a modello
npx vitest run --exclude '**/__qa__/**'                                # tutto il resto
```

I moduli della Fase 1 sono caricati in modo pigro (`import.meta.glob`) dall'adattatore: finché `session.ts`,
`manager.ts` e `dictation.ts` non esistono, `tsc -b` resta verde e gli scenari falliscono con
"non esiste ancora". Dopo l'unione: correggere `adapter.ts` dove le firme differiscono, poi (facoltativo)
passare a import statici per il controllo dei tipi.

## 2. Scenari (148 casi eseguiti, 136 definizioni)

### Motore degli appunti
| Scenario richiesto | File | Cosa si verifica |
|---|---|---|
| 50 appunti nella stessa seduta | `volume` | ordine, provenienza (voce/tastiera/frase rapida), `joinedText` completo e senza provenienza; metà cancellati e ripristinati con annulla; inversione completa e ritorno |
| 20 sedute consecutive | `volume` | 20 sedute × 10 appunti, pazienti alternati e omonimi, nessun passaggio fra sedute; seduta chiusa in sola lettura; `start` riprende senza duplicare |
| Doppia pressione | `double-press` | add (stesso id, anche in parallelo), remove, restore, pausa, ripresa, chiudi, undo, redo, update con stesso testo, beginDictation: idempotenza e nessuna operazione nulla nella pila |
| Pazienti omonimi | `isolation`, `integration` | stesso nome e data di nascita, id diversi: comandi con l'id sbagliato → `paziente-diverso`; nessuna contaminazione anche con frammenti in volo |
| Cambio paziente durante la dettatura | `isolation`, `routing`, `integration` | i risultati seguono il `runId` della corsa: arrivi mescolati, ritardatari dopo l'apertura di un altro paziente, mai nella seduta aperta al momento |
| Risultati vocali in ritardo | `routing`, `controller`, `integration` | dopo stop, dopo cambio paziente, dopo pausa (`seduta-in-pausa` con il testo), dopo chiusura (`seduta-chiusa` con il testo), corsa sconosciuta |
| Correzioni e contraddizioni | `corrections` | 5 ridettature con provenienza di ogni versione, rawText intatto, catene undo/redo, limite 200, redo svuotato, contraddizioni e frasi ripetute mai deduplicate, negazioni/numeri/unità/denti/incertezze intatti |
| Connessione assente | `offline` | `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` sostituiti da trappole: nessuna chiamata in un'intera seduta |
| Prestazioni e memoria | `performance` | 50 × 20 appunti entro 10 s (singolo < 500 ms), 20 `joinedText` < 1 s, stato di una seduta con 250 modifiche < 2 MB, 10.000 iscrizioni senza listener residui, crescita della memoria < 40 MB su 5 giri (solo con `--expose-gc`) |
| Prova a modello | `performance` | 10.000 operazioni casuali con seme su 4 sedute (omonimi compresi) confrontate passo per passo con un modello di riferimento: attivi, ordine, testi, rawText, stato, lunghezza delle pile; più 3 semi brevi |
| Purezza | `purity` | i comandi di `session.ts` non mutano l'ingresso congelato, errori `ChairError` con codice stabile |

### Motore di dettatura
| Scenario richiesto | File | Cosa si verifica |
|---|---|---|
| Intermedi e definitivi | `controller`, `useDictation.qa` | intermedi solo alla UI, definitivi come `DictationResult` con `runId`, motore, provenienza; vuoti scartati |
| C9 | `controller`, `useDictation.qa` | `stop()` attende `onend`; definitivo fra stop e onend consegnato una volta; intermedio orfano consegnato `incomplete: true`; tempo massimo ~1,5 s se onend non arriva |
| Interruzioni improvvise | `controller`, `integration`, `useDictation.qa` | `pagehide`, `visibilitychange → hidden`, smontaggio del componente a metà frase |
| Microfono indisponibile | `controller`, `useDictation.qa` | `not-allowed`, `audio-capture`, `service-not-allowed`, `language-not-supported`, `network`: stato errore, messaggio italiano, nessun riavvio; microfono perso a metà con frammento salvato; poi ripiego manuale |
| Doppia pressione | `controller`, `useDictation.qa` | doppio start (anche senza attendere: oggi crea **due** riconoscitori), doppio stop, doppia pausa/ripresa, stop durante la preparazione |
| Riavvio dopo il silenzio | `controller`, `useDictation.qa` | riparte solo se l'utente ascolta e la pagina è visibile; al massimo 5 volte in 10 s (oggi senza limite) |
| Capacità | `capabilities` | matrice Chrome/Edge/Firefox desktop, Chrome Android, Samsung Internet, Safari iPhone (scheda e PWA), Chrome iOS, iPad in modalità desktop, nessun riconoscimento; `available()` che lancia, `downloadable` senza install, C10 (proprietà che si rilegge sempre `true`) |
| Niente cloud senza consenso | `capabilities`, `useDictation.qa` | Safari senza consenso: nessun riconoscitore creato; con consenso: `start()` sincrono nel tocco, provenienza `server`; Android: mai proposta Safari (C11) |
| Mai "locale" senza dichiarazione del browser | `capabilities` | nessun motore diverso da `webspeech-local` si dichiara `dichiarato-dal-browser`; locale solo con `available() === 'available'` |
| Niente audio | `no-audio`, `controller`, `useDictation.qa` | sorgente senza `getUserMedia`/`MediaRecorder`/`AudioContext`; spie a runtime mai chiamate |

### Esito sul codice di oggi (prima della Fase 1)
Su `useDictation.ts` attuale 12 prove su 31 falliscono, tutte per difetti noti: C9 (frammenti persi a stop,
smontaggio, `pagehide`, background, microfono perso), C10 (controllo `processLocally !== true`), C11
(`onlinePossible` vero su Android), doppio avvio con due riconoscitori, riavvii senza limite, riavvio a pagina
nascosta. Le stesse prove devono passare dopo la Fase 1.

### Validazione della suite stessa
Per non consegnare prove sbagliate, la suite è stata eseguita contro un'implementazione di riferimento usa e getta
scritta solo dal contratto (**non** committata): 52/52 scenari del motore degli appunti, 56/56 di controller,
capacità e integrazione, prova a modello coerente su 10.000 operazioni. Due mutazioni deliberate (frammento
intermedio non salvato, riavvii senza limite) sono state rilevate da 10 prove. Un annulla a istantanee complete
(copia di tutti gli appunti a ogni comando) viene segnalato dalle prove di dimensione (10 MB invece di < 2 MB) e
di tempo (326 s invece di < 60 s): è il segnale voluto, non un difetto della prova.

### Punti lasciati aperti dal contratto (da decidere, non provati come errore)
- Due consegne di dettatura identiche (stesso `runId`, testo e istante) sono un evento duplicato? Il contratto non
  dà un id ai risultati: oggi entrambe diventano appunti.
- Posizione di un appunto ripristinato dal cestino con "ripristina" (non con annulla): la prova a modello la legge
  dall'implementazione.
- `add` con un id esistente ma testo diverso: errore o rifiuto silenzioso? La prova esige solo che l'originale resti.

## 3. Simulato e verificato qui vs. dispositivi fisici

| Aspetto | Simulazione (questa suite) | Serve un dispositivo |
|---|---|---|
| Logica appunti, isolamento, annulla, instradamento | **verificato** per intero | no |
| Macchina a stati del controller, C9, errori, riavvii | **verificato** con riconoscitore finto | conferma dei tempi veri di `onend` dopo `stop()` |
| Che il browser riconosca davvero l'italiano | no | sì, ogni piattaforma |
| Che il riconoscimento "locale" non usi la rete | no (non verificabile dal codice: è una dichiarazione del browser) | prova in modalità aereo |
| Permesso del microfono, nuove richieste nelle PWA iOS | no | iPhone, scheda e Home |
| Blocco schermo, chiamata in arrivo, cambio app | simulato come `visibilitychange`/`pagehide` | sì |
| Rumore dell'ablatore e dell'aspiratore | no | sì |
| Microfono della tastiera (iOS, Gboard) | fuori dall'app (sorgente `tastiera`, provenienza `sconosciuto`) | sì: verifica guidata in modalità aereo |

## 4. Protocollo manuale sui dispositivi

Usare solo un paziente di prova ("Paziente Prova A", creato apposta, da cancellare alla fine) e la build di prova
(`npm run build:prova`), mai il database vero.

### Dispositivi
1. **iPhone, Safari in scheda** (iOS attuale).
2. **iPhone, app sulla Home (PWA)**.
3. **Android, Chrome + Gboard** (se possibile un Pixel 6 o successivo e un altro modello).
4. **Computer, Chrome o Edge** recente (riconoscimento sul dispositivo dalla versione 139).

### Frasi sintetiche (leggere tutte, in ordine)
1. "Non presenta tartaro sopragengivale punto"
2. "Sanguinamento al sondaggio diciotto per cento"
3. "Tasca quattro virgola cinque millimetri distale del quarantasei"
4. "Placca uno punto placca diciotto"
5. "Forse ipersensibilità sul ventuno virgola da ricontrollare"
6. "Punto di contatto aperto tra trentasei e trentasette"
7. "Due punti di sanguinamento sul sedici"
8. "Tasca sei millimetri sul diciassette virgola anzi cinque"
9. "Non ho fatto air polishing perché il paziente aveva fretta"
10. "Riferisce dolore al freddo virgola non al caldo"

Per ogni frase annotare: testo ottenuto, negazioni presenti, numeri e unità esatti, tempo fino al definitivo.

### Prove per ogni dispositivo
| # | Prova | Atteso |
|---|---|---|
| 1 | Avvio dettatura (o tastiera dove l'app non detta) | Chrome/Edge desktop: dettatura dell'app; Android: si apre la tastiera, **nessun messaggio sul consenso Safari**; iPhone senza consenso: tastiera o richiesta di consenso, mai dettatura online in silenzio |
| 2 | Le 10 frasi | nessuna negazione persa, numeri e unità corretti o segnalati |
| 3 | Fermare a metà frase 8 | la frase compare (eventualmente "da controllare") |
| 4 | Uscire dalla schermata a metà frase | la frase compare nella seduta al rientro |
| 5 | Bloccare lo schermo / passare a un'altra app a metà frase | microfono spento, frammento salvato, nessun riavvio in background |
| 6 | Chiamata in arrivo (o sveglia) durante la dettatura | come 5 |
| 7 | Doppio tocco veloce su "Detta" e su "Fine" | un solo ascolto, nessun appunto doppio |
| 8 | Cambiare paziente durante la dettatura (Prova A → Prova B) | le frasi dette prima del cambio restano su A |
| 9 | Negare il permesso del microfono | messaggio italiano, invito alla tastiera, nessun blocco |
| 10 | Silenzio di 30 s con dettatura accesa | si riavvia da sola poche volte, poi si ferma; nessun ciclo |
| 11 | **Modalità aereo** (Wi-Fi e dati spenti) poi frase 1 | desktop locale: funziona; Safari online: errore "senza internet… tastiera"; tastiera iPhone: funziona solo se in Impostazioni › Siri compare "L'input vocale viene elaborato su iPhone"; Gboard: funziona solo se il pacchetto offline italiano è installato |
| 12 | **Rumore dell'ablatore** (o registrazione del rumore a volume realistico, a 50 cm) durante le frasi 2, 3, 8 | annotare errori su numeri e negazioni; nessun testo inventato accettato senza revisione |
| 13 | iPhone PWA: chiudere e riaprire l'app, poi dettare | il permesso può essere richiesto di nuovo: deve essere gestito senza errori muti |
| 14 | 50 frasi brevi di seguito (contatore "appunto 1… 50") | nessun rallentamento visibile, tutti presenti in ordine |

### Registrazione dei risultati
Tabella per dispositivo: versione di sistema e browser, esito di ogni prova (OK / KO / note), frasi alterate
(testo atteso → ottenuto). Nessun audio registrato, nessun dato reale. Cancellare il paziente di prova alla fine.
