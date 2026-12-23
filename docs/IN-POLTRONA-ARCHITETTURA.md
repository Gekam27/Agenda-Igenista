# In poltrona v2: architettura tecnica

Stato: **approvata; è il progetto di partenza, non lo stato attuale.** Fasi 0-3 online (PR 45, 46, 50, 51, 61), Fase 4 nella PR 52. Il testo sotto è quello del 21/12/2026: per la situazione di oggi vedi [PROJECT-STATUS.md](PROJECT-STATUS.md).
Data: 21/12/2026. Branch: `claude/in-poltrona-architettura`.

Approfondimenti (rapporti completi dei tre agenti, con fonti e date di verifica):
- [in-poltrona/agente1-dettatura.md](in-poltrona/agente1-dettatura.md): dettatura e trascrizione
- [in-poltrona/agente2-note.md](in-poltrona/agente2-note.md): riorganizzazione delle note, con 83 casi di test sintetici (43 annotati con il comportamento atteso)
- [in-poltrona/agente3-trasferimento.md](in-poltrona/agente3-trasferimento.md): trasferimento telefono → PC, con la migrazione 0015 proposta per intero
- [in-poltrona/casi-test-note.json](in-poltrona/casi-test-note.json): i casi di test sintetici in formato macchina

---

## 0. Sintesi

**Raccomandazione:** costruire la nuova modalità In poltrona su tre pezzi gratuiti, tutti sul telefono tranne un piccolo relay cifrato:

1. **Cattura per appunti.** Brevi appunti separati (nuovo, pausa, riprendi, modifica, ridetta, elimina), con il **microfono della tastiera** come motore principale su telefono e la Web Speech locale sul computer. L'audio non viene mai salvato.
2. **Bozza che classifica e non riscrive.** Un motore a regole locali (L1) mette ogni frase originale nella sezione giusta, segnala negazioni, numeri, denti FDI, correzioni e contraddizioni, e propone i campi strutturati (indice di placca, richiamo). L'igienista rivede e approva. Solo la nota approvata diventa definitiva.
3. **Trasferimento con QR.** Il PC dello studio apre una pagina statica che mostra un QR; il telefono lo legge, mostra un codice di verifica uguale sui due schermi, e dopo la conferma manda la nota **cifrata end-to-end** attraverso una tabella Supabase da cui il PC la ritira una volta sola.

**Costo:** 0 € fino a circa 100 professionisti; a 1.000 serve Supabase Pro (circa 25 $/mese) per l'intera app, non solo per questa funzione. Le opzioni cloud (trascrizione e AI esterne) costano poco in denaro (circa 1–2 $ al mese per professionista) ma molto in obblighi legali: le rimando alla fase commerciale.

**Cosa ho trovato di urgente nel codice attuale:** "Sistema le note" (PR 36) **cambia il significato degli appunti in 15 casi su 83** di test sintetici: cancella contraddizioni (tiene solo "non sanguina" se prima era stato detto "sanguina"), perde numeri ("placca 1" e "placca 18" diventano solo 18), stacca le negazioni ("non presenta tartaro" diventa "Tartaro" nel quadro clinico), e trasforma la parola "punto" in un punto fermo ("punto di contatto" diventa ". Di contatto"). In più il testo riordinato sovrascrive l'originale e l'Annulla sparisce alla ricarica. Consiglio di correggerlo **prima** di costruire il resto (fase 0).

**Cosa non è possibile oggi:** su iPhone e Android, dentro una pagina web, non esiste una dettatura che l'app possa garantire che resti sul telefono. Non esiste un modello AI generativo locale affidabile in italiano su iPhone. I comandi vocali a mani libere non sono realistici nel browser. Lo scrivo chiaramente perché cambia le promesse che possiamo fare agli utenti.

Le decisioni che servono da te sono nella sezione 10.

---

## 1. Stato delle PR 40–44 (verificato oggi)

| PR | Branch → base | Stato | CI | Contenuto | Database |
|---|---|---|---|---|---|
| 40 | `claude/sync-protocollo` → main | aperta, mergeable | verde | P5 protocollo minimo di sync | migrazione **0014** |
| 41 | `claude/conflitti-clinici` → main | aperta, mergeable | verde | P1 conflitti clinici | Dexie **v6**, nessun SQL |
| 42 | `claude/paziente-cancellato` → 41 | aperta | verde | P2 paziente cancellato altrove | nessuno |
| 43 | `claude/file-immutabili` → 42 | aperta | verde | P3 file immutabili per versione | nessuno (solo Storage) |
| 44 | `claude/ripristino-sicuro` → 43 | aperta | verde | P4 istantanea prima del ripristino; contiene anche il merge di 40, `SYNC_PROTOCOL=3` e le correzioni della revisione finale | Dexie **v7**, include 0014 |

**Ordine di merge:** 40 → 41 → 42 → 43 → 44. Non ho unito niente.

**Operazioni manuali su Supabase (le fai tu, nel SQL editor):**
1. Dopo il merge: eseguire `0013_cassaforte_ultima_vince.sql` se non l'hai già fatto (è su main dalla PR 37), poi `0014_protocollo_sincronizzazione.sql`. Non posso verificare da qui se 0013 è già stata eseguita: controlla nella tabella `migrazioni_applicate` o chiedimelo e ti preparo la query di verifica.
2. Quando tutti i telefoni hanno la versione nuova: impostare `min_protocol = 3` in `sync_config`.
3. Solo dopo: pubblicare la versione con `LEGACY_BLOB_WRITE = false`.

Il runbook completo è nel rapporto della revisione pre-merge già consegnato nella chat del progetto.

**Impatto sul nuovo lavoro:** le nuove tabelle locali di In poltrona useranno **Dexie v8** (dopo la v7 della PR 44) e l'eventuale migrazione del relay sarà la **0015**. Conviene quindi unire 40–44 prima di iniziare la fase 2. Le fasi 0 e 1 non dipendono da quelle PR.

---

## 2. Analisi dell'implementazione esistente

### 2.1 Flusso attuale (src/pages/Chair.tsx)
- Un'unica stringa `Visit.notes`. La dettatura (`src/ui/useDictation.ts`) e le frasi rapide accodano testo alla stringa.
- **Autosalvataggio** 1,5 s dopo l'ultima modifica e subito su `visibilitychange`/`pagehide`. Ogni salvataggio scrive la visita cifrata in Dexie e la mette in coda di sincronizzazione: il testo grezzo della seduta va subito su tutti i dispositivi (cifrato).
- **"Sistema le note"** (`src/domain/tidyNotes.ts`, PR 36): regole fisse, prima regola che riconosce la frase vince, cinque sezioni (Quadro clinico, Trattamento eseguito, Consigli, Prossima volta, Altre note). Il risultato **sostituisce** il testo; l'Annulla vive solo in memoria React.
- **Dettatura** (PR 15 e 35): Web Speech solo con riconoscimento sul dispositivo; su iPhone dettatura "online" di Safari solo con consenso esplicito salvato sul dispositivo (scelta tua del 19/12); altrimenti si apre la tastiera.

### 2.2 Dove finisce il testo delle note
`Visit.notes` è letto da: brief del mattino e giornale vocale, "Esporta per la tua AI", PDF della scheda, link condiviso cifrato, server MCP per Claude Desktop. Tutti leggono il testo **già riordinato**, quindi ereditano gli errori di classificazione. I campi strutturati `plaqueIndex`, `bleedingIndex`, `nextRecall`, `nextTime` **non** vengono mai compilati dalla dettatura: oggi la doppia compilazione esiste anche dentro l'app.

### 2.3 Cosa funziona bene
Tutto è sul telefono e cifrato a riposo; la funzione di riordino è idempotente e non inventa parole; l'autosalvataggio in background è solido; il consenso per la dettatura online è esplicito.

---

## 3. Problemi e limiti individuati

### 3.1 Nel codice (verificati con prove sintetiche)
| # | Problema | Gravità |
|---|---|---|
| C1 | Deduplica per sottostringa: cancella contraddizioni e numeri ("Sanguinamento… / Non sanguinamento…" → resta solo il secondo; "placca 1 / placca 18" → resta 18) | **alta**: cambia il significato |
| C2 | Divisione delle frasi su "e/poi": la negazione resta in un pezzo e il reperto in un altro ("non presenta tartaro" → "Tartaro" in Quadro clinico, "Non presenta" in Altre note) | **alta** |
| C3 | `tidyDictation` converte sempre la parola "punto": "punto di contatto" → ". Di contatto", "due punti di sanguinamento" → ": di sanguinamento" | **alta** |
| C4 | Prestazioni negate finiscono in "Trattamento eseguito" ("non ho fatto air polishing perché…", "rimandato il fluoro") | alta |
| C5 | Correzioni ("anzi 4", "no aspetta, il 46") separate dal valore sbagliato, che resta nel quadro clinico | alta |
| C6 | Il riordino sovrascrive l'originale; Annulla perso alla ricarica; nessun confronto prima/dopo | alta |
| C7 | Numeri ambigui: "1 8 per cento" → "1 **8%**", "quattro virgola cinque" → "quattro, **5 mm**"; numeri in lettere convertiti solo in parte | media |
| C8 | Classificazione: "Non utilizza lo scovolino" in Consigli; "tasca" al singolare non riconosciuta | media |
| C9 | Frasi riconosciute dopo `stop()` possono andare perse uscendo dalla schermata | media |
| C10 | Il controllo `processLocally !== true` non protegge (la proprietà assegnata si rilegge sempre `true`); la vera protezione è `available() === 'available'`, quindi non c'è falla, ma il commento promette troppo | bassa |
| C11 | Su Android si vede un errore invece della tastiera; possibile messaggio sul consenso Safari mostrato anche su Android: **da provare su un telefono vero** | media |

Valutazione complessiva del rischio di alterazione involontaria: **medio-alto**, perché i difetti si sommano a una sovrascrittura senza ritorno.

### 3.2 Della piattaforma (21/12/2026, fonti nel rapporto dell'agente 1)
- **Web Speech sul dispositivo** (`processLocally`): solo Chrome/Edge desktop (dalla 139) e Firefox desktop (dalla 161). Non su Chrome Android, non su Safari (nemmeno 27).
- **Microfono della tastiera:** su iPhone resta sul telefono solo se in Impostazioni › Siri compare "L'input vocale viene elaborato su iPhone"; con Gboard è garantito sul dispositivo solo sui Pixel 6 e successivi. **L'app non può sapere** se un testo è stato digitato o dettato, né se la tastiera ha usato i server.
- **PWA su iPhone:** il permesso del microfono viene richiesto di nuovo nelle web app sulla Home; l'audio si ferma col blocco schermo o in background.
- **AI locale:** Chrome built-in AI non supporta l'italiano né il mobile; Apple Foundation Models non è accessibile dal web; su iPhone una scheda Safari ha un limite di memoria che consente solo modelli da 0,6–1,7 miliardi di parametri, deboli in italiano.
- **Whisper nel browser:** su computer fattibile (small: 466 MiB, errore sulle parole in italiano 16%); su iPhone poco realistico. I thread WASM richiedono intestazioni COOP/COEP che GitHub Pages non permette.
- **GitHub Pages** non è consentito come hosting di un servizio commerciale: per il lancio pubblico serve comunque il dominio dedicato (Cloudflare Pages gratuito, già previsto in `docs/INDIRIZZO-DEDICATO.md`).

---

## 4. Confronto delle alternative (riassunto)

### 4.1 Dettatura
| Soluzione | Audio resta sul dispositivo? | iPhone | Android | Desktop | Offline | Costo | Verdetto |
|---|---|---|---|---|---|---|---|
| Microfono tastiera iOS | sì solo se "elaborato su iPhone" | ✔ | — | — | se sul dispositivo | 0 | **principale su iPhone** |
| Gboard | garantito solo Pixel 6+ | — | ✔ | — | se sul dispositivo | 0 | **principale su Android** |
| Web Speech locale | sì | ✘ | ✘ | ✔ Chrome/Edge/Firefox | ✔ | 0 | **principale su computer** |
| Web Speech online Safari | **no, server Apple** | ✔ | — | — | ✘ | 0 | solo eccezione con consenso (già così) |
| Web Speech Chrome Android | **no, server Google** | — | ✔ | — | ✘ | 0 | **mai** |
| Whisper / whisper.cpp / Transformers.js | sì | ✘ di fatto | incerto | ✔ (modello 0,5 GB) | ✔ | 0 | esperimento futuro su computer |
| Cloud UE (Voxtral, Deepgram EU…) | no, fornitore con DPA | ✔ | ✔ | ✔ | ✘ | ~0,003–0,005 $/min | solo fase commerciale |
| App nativa con SpeechAnalyzer Apple | sì | ✔ | — | — | ✔ | 99 $/anno sviluppatore | futuro, fuori dal vincolo zero costi |

Comandi vocali a mani libere: **sconsigliati** nel browser (nessun riconoscimento locale su telefono, permesso microfono instabile su iPhone, rumore dell'ablatore). Alternative pratiche: dettare a strumenti fermi, tocco col gomito su un tasto grande, barriera monouso sul telefono; un pedale Bluetooth che simula un tasto è da provare.

### 4.2 Riorganizzazione
| Livello | Qualità | Rischio invenzioni | Privacy | Costo | Verdetto |
|---|---|---|---|---|---|
| L1 regole locali "classifica, non riscrivere" | buona su frasi tipiche, limitata su frasi libere | **nullo per costruzione** | totale | 0 | **adesso** |
| L2 classificatore locale (Transformers.js/ONNX, 20–120 MB, solo etichette) | migliore su "Da classificare" | nullo se dietro il validatore | totale | 0 | facoltativo, dopo |
| L2 LLM locale (WebLLM, wllama) | debole in italiano su iPhone | alto | totale | 0 | no |
| L3 API esterna UE (es. Mistral EU) | alta | contenuto dal validatore | DPA, DPIA, ZDR | ~0,1–0,2 $/mese per professionista | fase commerciale |

### 4.3 Trasferimento
| Soluzione | Server serve? | Reti studio | Costo | Verdetto |
|---|---|---|---|---|
| Relay cifrato in tabella Supabase + RPC | sì (già c'è) | HTTPS 443, passa ovunque | 0 fino a ~100 utenti | **raccomandato** |
| Supabase Realtime Broadcast | sì | wss 443 | 0 nel Free (200 connessioni) | solo come "campanello" senza contenuto, modalità B |
| WebRTC DataChannel | segnalazione + TURN | UDP spesso bloccato | TURN a pagamento | no |
| QR con la nota mostrato dal telefono | no | — | 0 | no: nota cifrata da 1,7 KB richiede QR versione 36, e i PC spesso non hanno webcam |
| Email, AirDrop, Web Share | terzi | — | 0 | no: dati sanitari presso terzi, account personale sul PC |

---

## 5. Architettura raccomandata

### 5.1 Principi
1. **Tre strati separati e non sovrascrivibili:** ciò che è stato detto (appunti), ciò che la macchina propone (bozza), ciò che l'igienista ha approvato (nota definitiva).
2. **La macchina seleziona e classifica, non scrive.** Il testo di ogni voce della bozza è composto dai pezzi originali; le sole normalizzazioni ammesse (unità, numeri in lettere, denti) mostrano sempre l'originale.
3. **Niente si perde in silenzio:** ogni frase degli appunti finisce in almeno una voce, al limite in "Da classificare".
4. **Approvazione umana obbligatoria**, sempre con il paziente ben visibile.
5. **Minimizzazione:** niente audio, bozze solo sul telefono e cancellate dopo l'approvazione, sul server solo testo cifrato e per pochi minuti.

### 5.2 Flusso
```
[Appunti]  --componi-->  [Bozza vN]  --approva-->  [Nota definitiva v1]  --invia al PC-->  [Relay cifrato] --> [Pagina PC]
 locali,                  locale,                   sincronizzata come                       ritiro unico,
 immutabili               versionata (annulla)      oggi in Visit.notes                     scadenza ≤10 min
```

### 5.3 Modello dati (domain, nessuna UI)
```ts
type SegmentSource = 'voce-locale' | 'voce-online' | 'tastiera' | 'frase-rapida'
// 'tastiera' comprende anche il microfono della tastiera: l'app non può distinguerli.

interface ChairSegment {             // tabella Dexie locale `chairSegments` (v8)
  id: string; visitId: string; patientId: string
  seq: number                        // ordine (riordinabile)
  source: SegmentSource; engine?: string
  rawText: string                    // come arrivato, mai modificato
  text: string                       // testo corrente (modifica/ridetta)
  previous?: string                  // per annullare l'ultima modifica
  createdAt: number; updatedAt: number
  deleted?: boolean                  // cestino fino alla fine della seduta
}

type Section = 'prestazioni' | 'osservazioni' | 'riferito' | 'indici'
             | 'domiciliari' | 'promemoria' | 'richiamo' | 'da_classificare'

type Flag =
  | { kind: 'negazione' | 'incertezza' | 'correzione'; token: string; span: [number, number] }
  | { kind: 'numero'; original: string; normalized: string; unit?: string; sospetto?: boolean; span: [number, number] }
  | { kind: 'dente'; original: string; fdi: string; proposto: boolean; span: [number, number] }
  | { kind: 'contraddizione'; withItemId: string; reason: string }
  | { kind: 'non_eseguito' } | { kind: 'non_classificato' }

interface DraftItem {
  id: string; section: Section
  text: string                       // = concatenazione degli span originali
  display?: string                   // forma normalizzata, mai senza l'originale
  sources: { segmentId: string; span: [number, number] }[]   // obbligatorio, ≥1
  flags: Flag[]
  origin: 'regola' | 'modello' | 'utente'
  proposedField?: { field: 'plaqueIndex' | 'bleedingIndex' | 'nextRecall' | 'nextTime'; value: string | number }
}

interface ChairDraft {               // tabella Dexie locale `chairDrafts` (v8), una riga per versione
  id: string; visitId: string; patientId: string
  version: number; parentId?: string // annulla/ripristina = spostarsi tra versioni
  engine: { level: 'L1' | 'L2' | 'L3'; name: string; version: string }
  segmentIds: string[]; items: DraftItem[]; warnings: string[]
  status: 'in_corso' | 'pronta' | 'approvata' | 'scartata'
  createdAt: number
}

interface ApprovedNote {             // dentro la Visit (payload cifrato, sincronizzato)
  version: number                    // 1, poi solo per rettifica
  text: string                       // testo approvato, markdown minimo come oggi
  sections: { section: Section; lines: string[] }[]
  approvedAt: string
  amends?: number; amendReason?: string
  appliedFields?: string[]           // campi strutturati confermati dall'igienista
  hash: string                       // SHA-256 di text+sections
}
```
Compatibilità: `Visit.notes` resta e contiene `ApprovedNote.text`. PDF, brief, esportazione AI e MCP continuano a funzionare senza modifiche. Aggiungere `approvedNote` al payload della Visit non richiede SQL (payload cifrato) né una nuova versione Dexie; le nuove tabelle locali sì (v8).

### 5.4 Motore di riordino L1
Interfaccia unica per tutti i livelli:
```ts
interface NoteOrganizer { organize(segments: ChairSegment[]): Promise<DraftItem[]> }
function validateDraft(segments: ChairSegment[], items: DraftItem[]): { ok: boolean; errors: string[] }
```
Regole L1 (dettaglio nel rapporto dell'agente 2, §5): divisione solo su confini forti; correzioni unite alla frase precedente e **proposte, mai applicate**; flag su testo originale; classificazione a punteggio con "Da classificare" quando non è chiara; la negazione cambia la sezione ("non eseguito" non è una prestazione); duplicati tolti solo se identici; contraddizioni segnalate su entrambe le voci.

Il **validatore** è obbligatorio per qualsiasi motore e, se fallisce, si ricade su L1: ogni voce ha fonti valide e testo uguale agli span; ogni numero e dente in uscita esiste in ingresso; ogni negazione/incertezza è conservata; ogni frase è coperta; nessun termine diagnostico assente dall'ingresso. Per L2/L3 il modello restituisce solo etichette e span in JSON, il testo lo ricostruisce il codice.

### 5.5 Dettatura
Un adattatore per motore (`webspeech-local`, `safari-online`, `keyboard`) dietro un'interfaccia unica; il flusso ad appunti è lo stesso con qualsiasi motore. Ogni appunto registra la sorgente, così la nota sa se è passata da un server (dettatura online di Safari). Una **verifica guidata una tantum** (modalità aereo + frase di prova) dice all'igienista se la sua tastiera detta sul telefono. Audio mai salvato.

### 5.6 Trasferimento al PC (dettaglio e SQL nel rapporto dell'agente 3)
- **Pagina PC** `pc.html`: secondo punto d'ingresso Vite, statica, senza service worker, manifest, Dexie, storage o login. Genera in memoria una chiave ECDH P-256 non esportabile, `sessionId` e `pcSecret` da 128 bit; mostra un QR (135 caratteri, versione 8) valido 2 minuti.
- **Telefono** (accesso cloud aal2 come per i link): scanner QR dentro l'app, crea la sessione, calcola un **codice di 6 cifre** da `sessionId|chiavePC|chiaveTelefono` che compare su entrambi gli schermi (impedisce la sostituzione del QR o un server malevolo che metta la sua chiave), mostra "Invia a «Poltrona 2» · codice 666 786", cifra con **HPKE RFC 9180** (`@hpke/core`, su WebCrypto) o ECDH+HKDF+AES-256-GCM, carica.
- **Ritiro:** RPC anonime protette dal segreto, solo POST (i log Supabase registrano URL e query, non il corpo); `take` cancella e restituisce la riga nella stessa istruzione; scadenza A ≤ 15 min, B ≤ 12 h; `pg_cron` pulisce.
- **Modalità A** (una nota): solo polling. **Modalità B** (postazione per il turno): campanello Realtime Broadcast su canale privato, senza contenuto; conferma a ogni invio; la nota appare sul PC solo dopo un clic; revoca dal telefono; dopo 10 minuti di inattività la nota si nasconde.
- **Sul PC:** testo in elementi non modificabili, "Copia questa sezione", consiglio di usare la finestra in incognito; la nota sparisce dalla pagina dopo 5 minuti o alla chiusura. **Non promettiamo** che sparisca dagli appunti di sistema (cronologia Win+V, sincronizzazione cloud) né dal software clinico: lo diciamo all'utente.

---

## 6. Revisione trasversale

Ho riletto le tre proposte insieme e contro il codice attuale e le PR 40–44. Correzioni e aggiunte rispetto ai rapporti:

1. **Bozze solo locali (non sincronizzate).** L'agente 2 proponeva di sincronizzare appunti e bozze; l'agente 1 di tenerli locali. Raccomando **locali**: minimizzazione, nessun conflitto tra dispositivi su dati transitori, nessuna crescita del database. Il prezzo è che una seduta non approvata non si recupera da un altro dispositivo se il telefono si rompe a metà. Decisione D3.
2. **Autosalvataggio.** Oggi ogni pausa di 1,5 s sincronizza il testo grezzo. Con la v2 l'autosalvataggio scrive l'appunto in Dexie (cifrato) a ogni modifica e su `visibilitychange`/`pagehide`, ma **non** in coda di sync. La Visit si sincronizza solo all'approvazione. Gli appunti dettati arrivano a `onresult` finale: va chiuso il buco C9 (risultati dopo `stop()`), aspettando `onend` prima di lasciare la schermata.
3. **Recupero dopo chiusura accidentale.** All'apertura dell'app (Oggi e scheda paziente) una bozza con stato `in_corso` o `pronta` mostra "Seduta non conclusa: riprendi / scarta". Mai approvazione automatica. Bozze non approvate dopo 7 giorni: promemoria; dopo 30 giorni: proposta di eliminazione (mai cancellazione silenziosa di dati clinici non trascritti).
4. **Sedute interrotte.** Pausa esplicita della seduta (lo stato resta); se si apre un'altra seduta mentre una è in corso, l'app chiede se metterla in pausa. Una sola seduta "in ascolto" alla volta.
5. **Paziente sbagliato** (rischio clinico più serio del progetto):
   - appunti e bozza legati a `visitId` **e** `patientId` dal primo appunto; spostarli a un altro paziente è un'azione esplicita;
   - intestazione fissa con nome, foto e data di nascita durante dettatura, revisione e approvazione; avviso omonimi (logica già esistente in `src/domain/patients.ts`);
   - nella schermata di invio al PC e **sulla pagina PC** compare un identificativo minimo del paziente (proposta: iniziali + data di nascita, cifrati dentro la nota, mai visibili al server) da confrontare con la cartella aperta nel software dello studio. Decisione D5.
6. **Offline.** Dettatura da tastiera sul dispositivo, appunti, L1 e approvazione funzionano offline. L'invio al PC richiede rete su entrambi: se manca, la nota resta in coda locale e parte solo con una nuova conferma.
7. **Sincronizzazione tra dispositivi.** Solo la nota approvata, dentro la Visit, con le regole già esistenti (ultima arrivata vince, conflitti clinici conservati con la PR 41). Una nota approvata è immutabile: una modifica successiva diventa una rettifica (`amends`), quindi un conflitto tra due dispositivi produce due versioni visibili, non una perdita.
8. **Compatibilità con le PR 40–44.** Dexie v8 dopo la v7 (PR 44); migrazione 0015 dopo la 0014; le tabelle `chairSegments`/`chairDrafts` non vanno nella outbox (locali) e vanno **escluse** dal backup `.agenda` e dalle istantanee di ripristino (PR 44), così un ripristino non resuscita bozze vecchie; la cancellazione di un paziente (`patients.remove`, PR 42) deve cancellare anche le sue bozze locali. Il protocollo di sync (PR 40) non cambia perché la Visit cambia solo nel payload cifrato; se un telefono vecchio sovrascrive una Visit con `approvedNote`, il campo sconosciuto va conservato: da verificare che il codice attuale non scarti campi sconosciuti del payload (test da aggiungere in fase 2).
9. **Esportazione AI e MCP.** Oggi leggono `Visit.notes` qualunque sia il suo stato. In v2 dovrebbero leggere solo note approvate. Inoltre il percorso MCP manda note pseudonimizzate a un'AI con termini consumer (scelta dell'utente, già documentata in `mcp/LEGGIMI.md`): da far valutare all'avvocato.
10. **Dettatura online di Safari.** Resta un'eccezione con consenso, ma la sorgente va registrata su ogni appunto e il testo della PR 35 ("la dettatura di iPhone lavora sul telefono") va reso meno assoluto. Correzione di testo dell'interfaccia: da concordare con Codex.
11. **Pagina PC e CSP.** Serve aggiungere `wss://<ref>.supabase.co` alla CSP solo per la modalità B. La pagina PC deve stare fuori dal service worker e dalla precache.

### 6.1 Protezione dei dati e GDPR (da sottoporre a verifica professionale)
- **Titolare del trattamento:** igienista o studio? Se è lo studio, serve un accordo art. 28 perché l'igienista tenga le note nella sua app (domanda già aperta in `legal-privacy`).
- **DPIA:** la nuova modalità tratta dati art. 9 con nuove tecnologie (dettatura, trasferimento): va aggiornata la DPIA.
- **Informativa al paziente:** citare la dettatura (e la possibile elaborazione Apple se si usa quella online) e il trasferimento al PC.
- **Conservazione:** appunti e bozze cancellati all'approvazione (o al massimo 30 giorni); relay ≤ 15 minuti/12 ore; nota definitiva secondo la regola già proposta (10 anni dall'ultima visita).
- **Metadati sul server:** orari, dimensioni, IP delle sessioni di trasferimento; i log Supabase durano 1 giorno nel piano Free.
- **Cancellazione non garantibile:** backup del database e WAL possono contenere il testo cifrato per qualche giorno, ma con una chiave effimera che non esiste più; appunti di sistema e software dello studio sono fuori dal nostro controllo. Le schermate non devono dire "cancellato per sempre".
- **Fase commerciale con servizi cloud:** DPA art. 28, garanzie per trasferimenti extra UE, zero data retention, Decalogo del Garante sull'AI in sanità (10/10/2023), rinuncia parziale alla cifratura end-to-end per il testo inviato.

---

## 7. Costi mensili

### 7.1 Ipotesi
- 10 sedute al giorno × 20 giorni = **200 sedute al mese** per professionista.
- Dettatura: circa **1,5–2 minuti** di parlato per seduta, quindi **300–400 minuti al mese** (uso 350).
- Testo: circa 200–300 parole per seduta, **~2 KB** di nota, ~2,4 KB cifrata.
- AI esterna (solo scenario commerciale): ~1.500 token in ingresso e ~500 in uscita per seduta.
- Prezzi verificati il 21/12/2026 sulle pagine ufficiali (link nei rapporti degli agenti); cambio non applicato, cifre in dollari dove il listino è in dollari.

### 7.2 Scenario raccomandato (costo zero)
| Voce | 1 | 10 | 100 | 1.000 |
|---|---|---|---|---|
| Trascrizione (tastiera / Web Speech locale) | 0 | 0 | 0 | 0 |
| Riordino L1 (sul telefono) | 0 | 0 | 0 | 0 |
| Database: appunti e bozze locali; la nota approvata sostituisce il testo che si sincronizza già oggi | ~0 | ~0 | ~0 | ~0 |
| Storage | 0 | 0 | 0 | 0 |
| Relay e trasferimento (egress A / messaggi B) | ~6 MB | ~60 MB | ~0,6 GB | ~6 GB, ~500 connessioni di picco |
| Hosting pagina PC | 0 | 0 | 0 | 0 (Cloudflare Pages) |
| **Totale della funzione** | **0 €** | **0 €** | **0 €** | **Supabase Pro ~25 $/mese** |

A 1.000 professionisti il piano Free non basta per l'app intera (egress 5 GB, 200 connessioni Realtime, database 500 MB), quindi il costo di Supabase Pro non è attribuibile solo a questa funzione. Il dominio dedicato costa circa 10–15 € l'anno.

### 7.3 Scenario commerciale (trascrizione cloud UE + AI esterna UE)
| Voce | Per professionista | 1 | 10 | 100 | 1.000 |
|---|---|---|---|---|---|
| Trascrizione Voxtral (0,003 $/min) | ~1,05 $ | 1 $ | 11 $ | 105 $ | 1.050 $ |
| oppure Deepgram EU (0,0048 $/min) | ~1,70 $ | 2 $ | 17 $ | 170 $ | 1.700 $ |
| AI Mistral Small su endpoint UE (0,15/0,60 $ per M token, +10%) | ~0,12 $ | 0,1 $ | 1 $ | 12 $ | 120 $ |
| Supabase (Pro dalla fase pubblica; Edge Function proxy inclusa) | — | 0 / 25 $ | 25 $ | 25 $ | 25–110 $ |
| **Totale indicativo** | | **~1–27 $** | **~37–43 $** | **~142–207 $** | **~1.200–1.930 $** |

I costi in denaro sono bassi; quelli veri sono legali e organizzativi (DPA, DPIA, consulenza, possibile contratto per la zero data retention). Per questo non li raccomando adesso.

---

## 8. Piano di implementazione (fasi indipendenti e verificabili)

Ogni fase: PR piccola, test che falliscono prima, CI completa, revisione indipendente, nessun merge senza tua approvazione, commit e push frequenti.

| Fase | Contenuto | Dipende da | Verifica | Tocca la UI? |
|---|---|---|---|---|
| **0** | Fixture con gli 83 casi sintetici; correzioni urgenti a `tidyNotes`/`tidyDictation` (C1, C2, C3, C4, C5, C7, C8); conservare l'originale prima del riordino in modo persistente (C6) | niente | casi di test: nessuna alterazione di significato | no (solo dominio); il confronto prima/dopo a Codex |
| **1** | Dominio appunti: modello, adattatori dei motori di dettatura, chiusura C9/C10, test | 0 | test unitari, prova su iPhone e Android veri con frasi inventate | contratto per Codex |
| **2** | Persistenza: Dexie v8 `chairSegments`/`chairDrafts`, `approvedNote` nella Visit, esclusione da backup/ripristino, cascata su `patients.remove`, recupero seduta non conclusa | PR 40–44 unite, 1 | test di migrazione, ripristino, cancellazione paziente, campi sconosciuti | no |
| **3** | Motore L1 v2 + validatore + proposta campi strutturati | 0, 2 | fixture: 0 alterazioni, copertura 100% | contratto per Codex |
| **4** | Trasferimento modalità A: migrazione 0015 (solo progetto "prova"), pagina PC minima, HPKE, codice di verifica | 2 (nota approvata) | test DB, e2e con due browser, revisione Sicurezza | pagina PC: struttura mia, aspetto a Codex |
| **5** | Modalità B con Realtime | 4 | verifica policy anon su `realtime.messages` in "prova" | come 4 |
| **6** | Misure reali (rumore ablatore, frasi inventate, nessun paziente) e taratura glossario | 1, 3 | protocollo di misura nel rapporto agente 1 | no |
| **7** (facoltativa) | Whisper su computer; classificatore locale L2 solo per "Da classificare" | 3 | stessa fixture, stesso validatore | no |
| **8** (commerciale) | Dominio dedicato con intestazioni; eventuale L3/ASR cloud UE con DPA e DPIA | decisioni legali | — | — |

---

## 9. Contratto tecnico per Codex

Codex disegna l'interfaccia; questi sono i dati, le funzioni e gli invarianti che la UI deve rispettare. Tutto passa da `DataStore` (`src/data/store.ts`), come oggi.

### 9.1 API del dominio (da implementare nelle fasi 1–4)
```ts
store.chair.start(visitId): Promise<ChairSession>                 // crea o riprende la seduta
store.chair.unfinished(): Promise<ChairDraftSummary[]>            // sedute da riprendere
store.chair.segments.add(visitId, { text, source, engine? }): Promise<ChairSegment>
store.chair.segments.update(id, text): Promise<ChairSegment>      // salva previous
store.chair.segments.redictate(id, text, source): Promise<ChairSegment>
store.chair.segments.remove(id) / restore(id) / reorder(visitId, ids)
store.chair.pause(visitId) / resume(visitId)
store.chair.compose(visitId): Promise<ChairDraft>                 // L1, nuova versione
store.chair.draft.moveItem(draftId, itemId, section): Promise<ChairDraft>
store.chair.draft.editItem(draftId, itemId, text): Promise<ChairDraft>   // origin 'utente'
store.chair.draft.undo(visitId) / redo(visitId): Promise<ChairDraft>
store.chair.approve(draftId, { applyFields: string[] }): Promise<ApprovedNote>
store.chair.amend(visitId, text, reason): Promise<ApprovedNote>
store.chair.discard(visitId): Promise<void>

dictation.engines(): EngineInfo[]   // { id, label, onDevice: true|false|'unknown', available }
dictation.start(engineId, onFinal, onInterim) / stop(): Promise<void>  // stop attende i risultati finali

transfer.parseQr(text): PcInvite | Error            // { sessionId, label, expiresAt }
transfer.pair(invite, mode: 'A'|'B'): Promise<{ code: string; label: string; expiresAt: string }>
transfer.send(sessionId, visitId, sections: Section[]): Promise<{ deliveredAt?: string }>
transfer.revoke(sessionId): Promise<void>
transfer.status$(sessionId): stati 'attesa' | 'abbinato' | 'inviata' | 'ritirata' | 'scaduta' | 'revocata' | 'errore'
```
Errori con codici stabili: `qr-non-valido`, `qr-scaduto`, `sessione-scaduta`, `rete-assente`, `non-autenticato` (serve accesso cloud aal2), `cloud-non-configurato`, `validazione-bozza-fallita`.

### 9.2 Invarianti che la UI deve rispettare
1. Nome, foto e data di nascita del paziente sempre visibili durante dettatura, revisione, approvazione e invio.
2. La negazione è evidenziata **insieme** al reperto, mai solo il reperto.
3. Ogni voce della bozza, al tocco, mostra l'appunto originale da cui viene.
4. "Da classificare", contraddizioni e correzioni proposte sono sempre visibili e devono essere risolte o confermate prima dell'approvazione.
5. Le forme normalizzate (18%, 36, 4 mm) mostrano anche l'originale.
6. I campi strutturati proposti (indice di placca, richiamo) si applicano solo con una conferma esplicita per ciascuno.
7. "Approva" è un'azione esplicita e separata; nessuna approvazione automatica.
8. La sorgente "online" (server Apple) è indicata sugli appunti che l'hanno usata.
9. Invio al PC: si mostrano nome della postazione, codice di 6 cifre, scadenza e anteprima delle sezioni; conferma per ogni invio.
10. Pagina PC: niente campi `<input>`/`<textarea>` per la nota, `spellcheck=false`, la nota non appare finché non si clicca "Mostra", testo che non promette cancellazioni non garantibili.

### 9.3 Cosa non deve fare il frontend
Non salvare audio; non scrivere appunti o note in `localStorage`/`sessionStorage`; non chiamare direttamente Supabase per il trasferimento (solo tramite `transfer.*`); non usare servizi esterni per generare QR; non mostrare testo clinico in notifiche.

---

## 10. Decisioni che richiedono la tua approvazione

| # | Decisione | Mia raccomandazione |
|---|---|---|
| D1 | Approvare l'architettura a costo zero (tastiera/Web Speech locale + L1 "classifica, non riscrivere" + relay cifrato con QR) | **sì** |
| D2 | Fare subito la fase 0 (correzioni a "Sistema le note", che oggi altera il significato in alcuni casi) come PR separata | **sì, per prima** |
| D3 | Appunti e bozze **solo sul telefono**, non sincronizzati (seduta non approvata non recuperabile da un altro dispositivo) | **sì** |
| D4 | Audio mai salvato | **sì** |
| D5 | Identificativo minimo del paziente sul PC (iniziali + data di nascita, cifrati) per evitare la nota sul paziente sbagliato | **sì** |
| D6 | Dettatura online di Safari: mantenerla come eccezione con consenso, segnata sugli appunti; su Android mai online | **sì** |
| D7 | Modalità A prima, modalità B dopo | **sì** |
| D8 | Trascrizione cloud e AI esterna rimandate alla fase commerciale, con avvocato, DPA e DPIA | **sì** |
| D9 | Dominio dedicato (Cloudflare Pages, gratuito) prima del lancio pubblico: necessario per le condizioni di GitHub Pages e utile per le intestazioni di sicurezza | **sì, prima del lancio** |
| D10 | Unire le PR 40–44 (approvazione separata, nell'ordine 40→44) prima della fase 2 | a tua scelta, quando vuoi |

Verifiche che restano da fare su dispositivi veri (non possibili da qui): dettatura italiana in modalità aereo su iPhone; comportamento su Android della schermata In poltrona attuale; policy Realtime per utenti anonimi sul progetto "prova".
