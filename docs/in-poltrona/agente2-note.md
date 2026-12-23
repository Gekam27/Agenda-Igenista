# Agente 2 — Riorganizzazione intelligente delle note (modalità "In poltrona")

Data: 2026-12-21 · Branch analizzato: `claude/in-poltrona-architettura` · Nessun file del repo modificato (probe temporaneo `src/domain/__probe.test.ts` creato, eseguito e cancellato; `git status` pulito). Solo dati sintetici.

File di supporto generati in `/tmp/inpoltrona/`:
- `probe-spec.ts.txt` — sorgente del probe (83 casi) eseguito con `npx vitest run`
- `probe-out.json` — output completo (input, `tidyDictation`, `tidyNotes`, `notesAsText`, `plainNotes`, idempotenza)
- `probe-table.txt` — tabella compatta input → output

---

## 1. Analisi dello stato attuale

### 1.1 PR 36 (merged 2026-12-19) — "Sistema le note"
- Aggiunge `src/domain/tidyNotes.ts` (224 righe) + test (106 righe), `src/ui/Notes.tsx` (`NotesText`, `TidyNotesButton`), integrazione in `Chair.tsx`, `VisitForm.tsx`, `PatientCard.tsx`, `Oggi.tsx`, `brief.ts`, `aiExport.ts`, `patientPdf.ts`, `mcp/src/views.ts`, E2E `e2e/poltrona.spec.ts`.
- Sezioni: Quadro clinico, Trattamento eseguito, Consigli al paziente, Prossima volta, Altre note.
- Pipeline: `normalizeSpoken` (punteggiatura detta, "cinque millimetri"→"5 mm", "per cento"→"%") → `splitFragments` (frasi, connettori "e poi/poi/inoltre", `CUE_SPLIT`, `SOFT_SPLIT` con lookbehind) → `cleanFragment` (toglie riempitivi "allora/ehm/quindi/e/anche/niente…", maiuscola) → **deduplica per sottostringa** → `classify` (regex in ordine di priorità, vince la prima) → `embolden` (grassetto valori/denti/segnali) → markdown minimo `**Titolo**` / `- voce`.
- UI: anteprima "Usa questa versione" / "Lascia com'era", poi **Annulla** (stato React in memoria).
- **Nessun cambio di schema**: il risultato *sostituisce* `Visit.notes` (stringa).

### 1.2 Dove va il testo delle note (mappa dei flussi)

| Flusso | File | Cosa succede al testo | Esce dal dispositivo? |
|---|---|---|---|
| Dettatura Chrome/Android | `src/ui/useDictation.ts` | Web Speech con `processLocally=true`; ogni risultato finale passa da `tidyDictation()` (sostituisce **sempre** "punto", "virgola", "a capo"…) e viene accodato a `form.notes` | No (riconoscimento locale) |
| Dettatura Safari "online" | `useDictation.ts`, `Chair.tsx` | Solo dopo consenso esplicito; audio ai server Apple | **Sì (Apple)** |
| Dettatura tastiera iOS | `Chair.tsx` `openKeyboard` | Testo inserito nella textarea, nessun `tidyDictation` | Dipende da iOS |
| Frasi rapide | `Chair.tsx` `appendLine` | Riga accodata | No |
| Salvataggio | `Chair.tsx` `persist` (autosave 1,5 s, `visibilitychange`/`pagehide`) → `store.visits.save` → `src/data/dexieStore.ts` | `Visit.notes` dentro `payload` cifrato AES-256-GCM (AAD `visits:id:v1`), indici in chiaro (patientId, date…) | No |
| "Sistema le note" | `src/ui/Notes.tsx` | `tidyNotes(notes)` → anteprima → `onApply(preview)` **sovrascrive** `notes`; autosave dopo 1,5 s | No |
| Annulla | `Notes.tsx` | `useState` locale: si perde uscendo dalla pagina, ricaricando o modificando dopo | — |
| Sync | `src/sync/engine.ts` | Riga già cifrata, ri-cifrata con DEK (AAD `sync:visits:id`), Supabase vede solo tbl/id/updatedAt; **last-writer-wins** per record | Sì, E2E cifrato |
| Visualizzazione | `NotesText` (Chair, VisitForm, PatientCard) | `parseNotes` senza HTML | No |
| Briefing / Oggi | `src/domain/brief.ts`, `Oggi.tsx` | `notesAsText` (sezioni su una riga), troncamento a N parole | No (TTS locale) |
| Esporta per AI | `src/domain/aiExport.ts` | `notesAsText` + `Anonymizer.scrub` (CF, email, telefono, nomi) → testo da incollare a mano in un'AI esterna. Tra i prompt suggeriti c'è già "Riordina le note di oggi… senza inventare nulla" | **Sì, a scelta dell'utente** |
| PDF scheda paziente | `src/share/patientPdf.ts` | `plainNotes` | Solo se condiviso |
| Link condiviso | `src/share/link.ts` | PDF cifrato AES-256 con chiave nel `#`, scadenza 7 gg, max aperture, PIN opzionale; Supabase conserva ciphertext | Sì, cifrato |
| Server MCP (PC) | `mcp/src/views.ts`, `privacy.ts`, `aiwrite.ts` | `notesAsText` → testo pseudonimizzato (codice `P-XXXXXXX`, scrub nomi) letto da **Claude Desktop con l'abbonamento dell'utente**; l'AI può solo scrivere `aiNotes` (suggerimenti scartabili) | **Sì (Anthropic, termini consumer/Pro)** |
| Backup `.agenda` | `dexieStore.ts` export | File cifrato | A scelta |

Osservazioni chiave:
1. **Il testo grezzo dettato non sopravvive al riordino**: dopo "Usa questa versione" e 1,5 s di autosave, la versione originale è persa (localmente e, via sync, su tutti i dispositivi). Non c'è storico, né tracciabilità frase→origine.
2. **Bozza e nota finale coincidono**: `Visit.notes` è insieme appunto di lavoro, bozza riordinata e nota definitiva che finisce in PDF, AI export e MCP.
3. Il `Visit` ha già campi strutturati (`plaqueIndex`, `bleedingIndex`, `nextTime`, `nextRecall`, `perio`) ma il riordino **non li propone**: "Indice di placca diciotto per cento" resta testo e va ricopiato nello stepper → doppio inserimento proprio dove l'obiettivo è eliminarlo.
4. Esistono già **due flussi L3 di fatto**: Esporta per AI (copia-incolla manuale) e MCP verso Claude Desktop (abbonamento consumer). Entrambi passano da `notesAsText`, quindi ereditano ogni errore di classificazione di `tidyNotes`.

---

## 2. Test concreti sul sistema attuale

Eseguiti 83 casi (T01–T55, U01–U23, V01–V05). Dove rilevante si mostrano due percorsi: **(raw)** testo da tastiera/frasi rapide e **(dict)** testo passato prima da `tidyDictation` (percorso reale della dettatura Chrome). L'idempotenza (`tidyNotes(tidyNotes(x)) === tidyNotes(x)`) è risultata vera in tutti i casi.

### 2.1 Esempio di riferimento (T01)
Input: "Sensibilità al freddo settore inferiore. Controllare il 36 alla prossima seduta. Non utilizza lo scovolino. Indice di placca diciotto per cento. Richiamo tra quattro mesi."

Output attuale:
```
**Quadro clinico**
- Sensibilità al freddo settore inferiore
- Indice di placca diciotto per cento
**Consigli al paziente**
- Non utilizza lo scovolino          ← abitudine riferita/osservata finita tra i "consigli"
**Prossima volta**
- Controllare il 36 alla prossima seduta
- Richiamo tra **4 mesi**
```
Problemi: "Non utilizza lo scovolino" letto da terzi (PDF, AI, studio) come un consiglio dato; "diciotto" non normalizzato (incoerenza con "4 mesi"), indice non proposto nel campo `plaqueIndex`; "Sensibilità al freddo" non distinto come *riferito dal paziente*; "Promemoria" e "Richiamo" fusi.

### 2.2 Difetti GRAVI (cambiano il significato clinico)

| ID | Input | Output attuale | Cosa va storto |
|---|---|---|---|
| T22 | `sanguinamento al sondaggio. Non sanguinamento al sondaggio.` | `- Non sanguinamento al sondaggio` | **Contraddizione cancellata in silenzio**: la deduplica per sottostringa tiene la frase più lunga (quella negata) e butta il reperto positivo |
| V01 | `Carie. Nessuna carie.` | `- Nessuna carie` | Idem: il positivo sparisce |
| V02 | `Dolore. Non riferisce dolore.` | `- Non riferisce dolore` | Idem |
| T43 | `non presenta tartaro` | Quadro: `- Tartaro` · Altre note: `- Non presenta` | **Negazione staccata e spostata in un'altra sezione**: nel quadro clinico compare "Tartaro" (reperto inverso). `SOFT_SPLIT` spezza prima di "tartaro" perché "presenta" non è tra le parole che legano |
| U05 | `non si osserva tartaro` | Quadro: `- Tartaro` · Altre: `- Non si osserva` | Come T43 |
| U06 | `non rilevo tasche patologiche` | Quadro: `- Tasche patologiche` · Altre: `- Non rilevo` | Come T43 (e "tasche" in grassetto) |
| U09 | `tartaro. Non presenta tartaro.` | Quadro: `- Tartaro` · Altre: `- Non presenta` | Contraddizione non segnalata + negazione persa |
| U10 | `sanguinamento al sondaggio sul 16 e poi non sul 26` | Quadro: `…sul 16` · Altre: `- Non sul 26` | Il riferimento negativo perde il soggetto e cambia sezione |
| T20 | `non ho fatto air polishing perché il paziente ha asma` | Quadro: `- Il paziente ha asma` · Trattamento eseguito: `- Non ho fatto air polishing perché` | Frase spezzata a metà; una prestazione **non eseguita** finisce in "Trattamento eseguito"; il "perché" resta orfano |
| U02 | `placca 1. Placca 18.` | `- Placca 18` | **Numero perso**: "placca 1" è sottostringa di "placca 18" → scartata |
| U23 | `sanguinamento sul 1. Sanguinamento sul 16.` | `- Sanguinamento sul 16` | Idem con un numero di dente/sito |
| T13 (dict) | `controllare il punto di contatto tra 36 e 37` | `- Controllare il` / `- Di contatto tra 36 e 37` | `tidyDictation` converte **sempre** "punto" in "." (l'eccezione esiste solo in `tidyNotes`): parola persa, frase spezzata |
| T41 (dict) | `punto bianco sul 21` | `- Bianco sul 21` | La lesione "punto bianco" diventa "Bianco" |
| U19 | `tasche fino a 6 mm, poi 4 mm dopo la levigatura` | Quadro: `- Tasche fino a 6 mm` · Trattamento: `- 4 mm dopo la levigatura` | "poi" usato come connettore di split: la misura post-trattamento perde il soggetto |
| U03/U04 | `tasche di 5 mm sul 36. Anzi 4.` / `… No aspetta, il 46.` | Quadro: `Tasche di 5 mm sul 36` · Altre note: `Anzi 4` / `No aspetta, il 46` | **Correzione allontanata dal valore che corregge**: in quadro resta il dato sbagliato (5 mm, 36) |

### 2.3 Difetti MEDI (numeri e misure resi ambigui o incoerenti)

| ID | Input | Output | Problema |
|---|---|---|---|
| T03 | `indice di placca 1 8 per cento` | `Indice di placca 1 **8%**` | ASR spezza "18" in "1 8": in grassetto solo "8%" → l'occhio legge 8% |
| T07 | `tasca di quattro virgola cinque millimetri` | `Tasca di quattro, **5 mm**` | Il decimale detto ("virgola") diventa una virgola di punteggiatura; in grassetto "5 mm" invece di 4,5 mm |
| T50 | `tasca di cinque millimetri e mezzo` | `Tasca di **5 mm** e mezzo` | Grassetto su 5 mm (valore reale 5,5) |
| T52 | `dente 4 7 tasca di 6` | `**Dente 4** 7 tasca di 6` | Dente 47 letto come "Dente 4"; "tasca di 6" senza unità non riconosciuto |
| T02/T26/T49/T51 | `diciotto per cento`, `trentacinque per cento`, `ventidue per cento…`, `diciotto percento` | invariati | Il dizionario `NUMBERS` copre solo 1–12, 15, 20, 30: normalizzazione **incoerente** (alcuni numeri sì, altri no) |
| T05/T06 | `sul trentasei`, `dente uno sei` | invariati | Denti in lettere non riconosciuti né evidenziati |
| T24 | `richiamo tra sedici settimane` | invariato | Idem |
| T11/T23 | `5 mm zona 46 anzi 4 mm non 5`; `quattro mesi anzi tre mesi` | entrambi i valori in grassetto, nessun avviso | Correzione intra-frase conservata (bene) ma **non segnalata** |
| T47 | `Richiamo tra quattro mesi. Richiamo tra sei mesi.` | due righe | Contraddizione non segnalata |
| V04 | `Placca 30% Placca 3%` | due righe | Idem |
| T10/T09/T44 | `non sanguinamento`, `nessun sanguinamento`, `senza sanguinamento` | "**sanguinamento**" in grassetto, negazione non in grassetto | Il grassetto evidenzia il reperto e non la negazione: in lettura veloce si vede "sanguinamento" |

### 2.4 Difetti di classificazione (sezione sbagliata)

| ID | Input | Sezione attuale | Atteso |
|---|---|---|---|
| T01/T21 | `Non utilizza lo scovolino`, `non usa il filo` | Consigli al paziente | Riferito dal paziente / Osservazioni (abitudine) |
| T14 | `fatto notare al paziente il sanguinamento` | Trattamento eseguito | Indicazioni domiciliari / motivazione |
| T37 | `paziente in gravidanza, rimandato il fluoro` | Trattamento eseguito | Osservazioni + Promemoria (prestazione NON eseguita) |
| U13/U16 | `non è stato applicato fluoro`, `non eseguito sondaggio` | Trattamento eseguito | Prestazioni NON effettuate (flag negazione) |
| U14 | `il paziente rifiuta il fluoro` | Trattamento eseguito | Riferito dal paziente |
| T05/T06/T28/T40/T11/T12 | `tasca…` (singolare) | **Altre note** | Osservazioni cliniche — la regex cerca `tasch`, che non trova "tasca" |
| T36 | `allergia al lattice` | Altre note | Avvertenza anamnestica (meglio: proporre `Patient.allergies`) |
| T38 | `sembra migliorata l'igiene domiciliare` | Consigli al paziente | Osservazioni (con flag incertezza "sembra") |
| U17 | `forse tasca sul 47 da ricontrollare` | Prossima volta | Promemoria + Osservazioni, flag incertezza |
| V05 | `…consigliato scovolino non usa il filo…` | `Consigliato scovolino non usa il filo` (fuse) | Due voci distinte |
| T55 | `Prestazioni: detartrasi e lucidatura` | resta il prefisso "Prestazioni:" | Usare il titolo dettato come indicazione di sezione |
| T02/T25 | indici | Quadro clinico | Indici (+ proposta campo strutturato) |

### 2.5 Cosa funziona bene
Idempotenza; nessuna AI e nessun dato in uscita; anteprima e conferma; nessuna parola inventata (il sistema *toglie* e *sposta*, non *aggiunge*); negazioni lessicali dentro la stessa frase quasi sempre conservate (T08, T16, T18, T29, T30, U07, U08, U18, U20); "forse/sembra" restano nel testo (T17, T38, T48); idiomi come "presenza di placca", "è stato applicato" gestiti.

### 2.6 Valutazione del rischio
Il rischio che il sistema attuale **cambi involontariamente il significato** è **medio-alto** per un uso clinico, non perché inventi, ma per tre meccanismi silenziosi:
1. **Deduplica per sottostringa** (`s.key.includes(key)`): elimina reperti positivi in presenza del negativo, e valori numerici prefisso di altri (1 vs 18). Nessun avviso in anteprima.
2. **Split troppo aggressivo** (`SOFT_SPLIT`, `CONNECTOR_SPLIT` su "poi", `tidyDictation` su "punto"): separa negazioni, correzioni e soggetti dal loro predicato, e poi la classificazione li manda in sezioni diverse.
3. **Sovrascrittura irreversibile** del testo originale e anteprima senza diff: un'igienista che controlla a fine giornata non ha modo di vedere *cosa è stato tolto*.
Su 83 casi sintetici: 15 con alterazione grave del significato, ~12 con numeri resi ambigui/incoerenti, ~15 con sezione fuorviante. I casi sono costruiti apposta per essere difficili, ma frasi come "non presenta tartaro" o "placca 1… placca 18" sono plausibili nella pratica quotidiana.

Interventi minimi immediati consigliati (anche senza rifare l'architettura): togliere la deduplica per sottostringa (tenere solo il duplicato *identico*); non spezzare mai dopo una negazione entro la stessa frase (aggiungere `presenta|osserva|rilevo|rilevato|si|c'è|nega` e qualunque parola preceduta da `non` al lookbehind, oppure vietare lo split se nel frammento sinistro c'è un `non|nessun|senza` non ancora "consumato"); eccezioni a "punto" anche in `tidyDictation`; "tasca" nella regex del quadro; conservare l'originale.

---

## 3. Confronto dei tre livelli

### L1 — Regole deterministiche locali (miglioramento del sistema gratuito attuale)
- Costo zero, offline, prevedibile, testabile con fixture, nessun trattamento esterno → nessun nuovo responsabile ex art. 28, nessun trasferimento.
- Il limite non è la qualità dell'italiano ma la **copertura**: le regex classificano bene le frasi frequenti; le frasi rare finiscono in "Da classificare" (che è il comportamento corretto, non un errore).
- Va riprogettato con il principio **"classificare, non riscrivere"** (vedi §5).

### L2 — AI locale sul dispositivo

| Opzione | Stato (dic 2026) | iPhone Safari | Italiano | Note |
|---|---|---|---|---|
| **Chrome built-in AI** (Prompt API / Gemini Nano, Summarizer, Writer, Rewriter) | Prompt API: Chrome 148 "intent to ship" sul web; Summarizer stabile da Chrome 138; Writer/Rewriter/Proofreader in developer trial | **No**: solo desktop (Windows/macOS/Linux/Chromebook Plus); Android e iOS "not yet supported" | **Non supportato**: lingue elencate en, ja, es, de, fr | Richiede 22 GB liberi, >4 GB VRAM o 16 GB RAM. Inutilizzabile in poltrona su telefono |
| **Apple Foundation Models** | Framework Swift nativo (+ SDK Python), nessuna API web/JS documentata | Non accessibile da PWA | Non documentato sulla pagina | Servirebbe un'app nativa (fuori obiettivo) |
| **WebLLM (MLC)** | WebGPU; modelli Llama 3.2 1B/3B, Qwen, Gemma, Phi, SmolLM | WebGPU c'è da Safari/iOS 26, ma il limite di memoria per tab su iOS è indicato sotto i ~500 MB | Modelli 1–3B: italiano accettabile ma fragile | Uno studio 2026 misura WebLLM/Transformers.js con +41–49% di memoria rispetto a llama.cpp-web; su iPhone girano solo i modelli più piccoli (≤0,6–1,7B) a 4–17 tok/s |
| **wllama / llama.cpp WASM** | CPU/WASM (e WebGPU nelle varianti recenti) | Possibile solo con modelli ≤~0,5–1B quantizzati | Modelli sub-1B: qualità italiana bassa | Heap WASM che cresce e non si riduce |
| **Transformers.js / ONNX Runtime Web** | Maturo per **encoder** piccoli (classificazione, NER, embedding) | **Sì** per modelli da 20–120 MB (es. encoder multilingue distillati) | Encoder multilingui: buoni per classificare | Adatto come *classificatore di sezione* e rilevatore di negazione, non come generatore |

Valutazione: **un LLM generativo locale su iPhone non è oggi un'opzione affidabile** (memoria per tab, download di centinaia di MB–GB nella cache della PWA, latenza, rischio allucinazioni alto per modelli ≤3B, italiano clinico debole). È invece realistico un **modello encoder piccolo** (Transformers.js/ONNX, 20–120 MB, scaricato una volta su richiesta) che *classifica* i segmenti dove le regole L1 dicono "Da classificare": il testo non viene mai generato, quindi non si possono inventare informazioni. Richiede un dataset annotato (sintetico + frasi rapide) e un fine-tuning una tantum (costo ~0 su CPU/Colab gratuito, ma tempo di lavoro).

### L3 — API esterne (opzione futura/commerciale)

Prezzi ufficiali verificati il 2026-12-21 (USD per milione di token, input/output):

| Fornitore | Modello economico | Prezzo | Residenza UE | Retention / training |
|---|---|---|---|---|
| Anthropic | Claude Haiku 5.5 (prompt ≤100k) | 0,10 / 0,50 (Sonnet 5.5: 2 / 10) | **No**: `inference_geo` solo `global` o `us` (+10%); storage solo US | ZDR disponibile su contratto (tramite sales); dati API non usati per training senza permesso esplicito; i "Covered Models" (Fable/Mythos) richiedono retention di 30 giorni |
| OpenAI | gpt-6-luna 0,10 / 0,50; gpt-5.4-nano 0,20 / 1,25; gpt-5.4-mini 0,75 / 4,50 | — | **Sì**: progetti EU (`eu.api.openai.com`, SEE+CH) su richiesta a sales, +10% sui modelli dal 5/3/2026 | API non usata per training di default; ZDR su accordo |
| Google | Gemini 3.1 Flash-Lite 0,25 / 1,50; 3.5 Flash 1,50 / 9,00 | — | Via Vertex AI (regioni UE), non dall'AI Studio | Free tier: **dati usati per migliorare i prodotti**; paid tier: no |
| Mistral (FR) | Ministral 3 3B 0,10 / 0,10; Mistral Small 4 0,15 / 0,60; Large 3 0,50 / 1,50 | — | **Sì**: `api.eu.mistral.ai` (UE/EFTA, +10%); control plane può stare fuori | ZDR su richiesta motivata; opt-out training separato |

Stima dei costi: una seduta ≈ 300 parole dettate → ~500 token di note + ~1.500 di istruzioni + ~700 in uscita. Con Haiku 5.5 o gpt-6-luna ≈ 0,0006 $/seduta; con Mistral Small 4 EU ≈ 0,0008 $; con Gemini Flash-Lite ≈ 0,0016 $. Per 20 sedute al giorno × 220 giorni (4.400 sedute) si va da **~2,5 a ~7 $ l'anno per igienista**. **Il costo dei token è trascurabile; i costi veri sono quelli di conformità** (contratti, DPIA, informativa, eventuale backend proxy per non mettere la chiave API nella PWA, ZDR che spesso richiede un contatto commerciale).

Protezione dei dati (L3):
- Le note sono **dati relativi alla salute (art. 9 GDPR)**, anche se pseudonimizzate (la pseudonimizzazione non le rende anonime, considerando 26).
- L'igienista (o lo studio) è titolare; il fornitore dell'API è **responsabile ex art. 28** → serve DPA firmato, elenco dei sub-responsabili, misure tecniche. Se lo sviluppatore dell'app gestisce un proxy, diventa a sua volta responsabile (e il fornitore AI sub-responsabile).
- Trasferimento extra-UE (Anthropic oggi; OpenAI/Google senza opzione UE): Data Privacy Framework UE-USA o SCC + valutazione del trasferimento.
- **DPIA (art. 35)** quasi certamente necessaria: dati sanitari + nuova tecnologia (AI) + trattamento sistematico. Il **Decalogo del Garante** sull'IA nei servizi sanitari (10/10/2023) chiede: base giuridica chiara, privacy by design/default, ruoli definiti, **conoscibilità** (il paziente sa che si usa l'IA), **non esclusività della decisione algoritmica** (supervisione umana), non discriminazione, qualità dei dati, DPIA, trasparenza e correttezza.
- Requisiti contrattuali da pretendere: no training, ZDR (o retention minima), elaborazione in UE dove possibile, cifratura in transito, cancellazione, audit.
- AI Act: un "riordinatore di testo" senza diagnosi non dovrebbe ricadere nell'alto rischio, ma se generasse indicazioni cliniche potrebbe avvicinarsi al perimetro di dispositivo medico (MDR) → altro motivo per vietare diagnosi automatiche e limitarsi a classificare.
- Nota sullo stato attuale: il flusso **MCP → Claude Desktop** usa l'abbonamento personale (termini consumer/Pro, non commerciali): pseudonimizzato e voluto dall'utente, ma è già un trattamento esterno di dati sanitari. Da documentare nella DPIA e nell'informativa; per l'uso commerciale andrebbe spostato su termini commerciali con DPA.

---

## 4. Modello dati proposto

Principio: **tre oggetti distinti e immutabili per strato** — ciò che è stato detto, ciò che la macchina propone, ciò che l'umano ha approvato.

```ts
/** Ciò che è stato detto o scritto: mai riscritto. */
interface NoteSegment {
  id: string                    // 'seg_01…'
  visitId: string
  seq: number                   // ordine di arrivo
  source: 'dettatura' | 'tastiera' | 'frase_rapida' | 'importato'
  text: string                  // ESATTAMENTE come arrivato (dopo il solo tidyDictation reversibile, vedi sotto)
  rawText?: string              // trascrizione prima di tidyDictation, se diversa
  createdAt: ISODateTime
  supersededBy?: string         // l'utente ha corretto il segmento (nuovo segmento, il vecchio resta)
}

type Section =
  | 'prestazioni' | 'osservazioni' | 'riferito' | 'indici'
  | 'domiciliari' | 'promemoria' | 'richiamo' | 'da_classificare'

type Flag =
  | { kind: 'negazione'; token: string; span: [number, number] }
  | { kind: 'incertezza'; token: string; span: [number, number] }      // forse, sembra, probabile, da confermare, ?
  | { kind: 'numero'; original: string; normalized: string; unit?: string; span: [number, number] }
  | { kind: 'dente'; original: string; fdi: string; span: [number, number] }
  | { kind: 'correzione'; token: string; span: [number, number] }       // anzi, no aspetta, cioè, correggo
  | { kind: 'contraddizione'; withItemId: string; reason: string }
  | { kind: 'non_classificato' }
  | { kind: 'non_eseguito' }                                             // prestazione negata

interface SourceRef { segmentId: string; span: [number, number] }       // offset in caratteri su NoteSegment.text

interface DraftItem {
  id: string
  section: Section
  text: string                  // = concatenazione verbatim degli span; diverso solo per normalizzazioni sicure
  display?: string              // eventuale forma normalizzata ("18%"), sempre con original visibile
  sources: SourceRef[]          // OBBLIGATORIO, ≥1
  flags: Flag[]
  confidence: 'regola' | 'modello' | 'utente'
  editedByUser?: boolean
  proposedField?: { field: 'plaqueIndex' | 'bleedingIndex' | 'nextRecall' | 'nextTime'; value: string | number }
}

interface NoteDraft {
  id: string
  visitId: string
  version: number               // ogni rigenerazione o modifica crea una nuova versione
  engine: { level: 'L1' | 'L2' | 'L3'; name: string; version: string }
  segmentIds: string[]          // insieme di input usato
  items: DraftItem[]
  warnings: string[]            // contraddizioni, numeri sospetti, segmenti non coperti
  createdAt: ISODateTime
  parentDraftId?: string        // per annulla/ripristina
}

interface FinalNote {
  id: string
  visitId: string
  version: number               // 1, poi 2,3… solo tramite amend
  fromDraftId: string
  text: string                  // testo approvato (markdown minimo, come oggi)
  items: DraftItem[]            // snapshot congelato con tracciabilità
  approvedAt: ISODateTime
  approvedBy: 'igienista'
  amendsId?: string             // integrazione/rettifica: nuova versione che rimanda alla precedente
  amendReason?: string
  exportedAt?: ISODateTime      // quando trasferita al PC dello studio
  hash: string                  // SHA-256 di text+items per verificare l'immutabilità
}
```

Regole:
- `NoteSegment` immutabili (correzione = nuovo segmento con `supersededBy`). Annulla/ripristina = navigare tra `NoteDraft.version` (persistiti, quindi sopravvivono a ricarica e sync).
- **Copertura totale**: ogni carattere significativo di ogni segmento deve finire in almeno un `DraftItem` (anche in `da_classificare`). Il validatore lo verifica: niente si perde in silenzio.
- `FinalNote` immutabile dopo approvazione; modifiche solo con `amend` (nuova versione), come in una cartella clinica.
- Compatibilità: `Visit.notes` resta e diventa la **proiezione** di `FinalNote.text` (o, finché non c'è approvazione, del testo grezzo concatenato) — PDF, brief, AI export e MCP continuano a funzionare senza modifiche; in futuro leggono solo note *approvate*.
- Storage: nuove tabelle Dexie (`noteSegments`, `noteDrafts`, `finalNotes`) con la stessa cifratura per riga e lo stesso sync E2E. Con il last-writer-wins attuale, segmenti e versioni immutabili (append-only) evitano anche i conflitti di sovrascrittura tra telefono e PC.
- Trasferimento al PC dello studio: esportazione della sola `FinalNote` (testo + sezioni) in formato incollabile/strutturato; `exportedAt` registra il passaggio.

---

## 5. Progetto dell'algoritmo L1 ("classificare, non riscrivere")

1. **Segmentazione con offset**: ogni segmento è diviso in *clausole* con `[start,end]`, usando solo confini forti (`.`, `;`, `?`, `!`, a capo, "punto" detto quando non seguito da `di|d'|bianco|nero|contatto|…`). Non si spezza su "poi"/"e" quando il frammento sinistro contiene una negazione o una correzione aperta, o quando il destro inizia senza un soggetto proprio (numero nudo, "dopo…", "anzi…", "non sul…").
2. **Attacco delle correzioni**: "anzi X", "no aspetta, …", "cioè X", "correggo" → la clausola si unisce alla precedente con flag `correzione`; **mai** applicare la correzione da soli: si propone ("5 mm → 4 mm?") e decide l'umano.
3. **Rilevazione dei flag** (sul testo originale, con span): negazione (`non, nessun/a, senza, assente/i, nega, mai, né, no`), incertezza (`forse, sembra/sembrerebbe, probabile, possibile, sospett*, da confermare, da valutare, ?`), numeri (cifre, numeri in lettere 0–100, "1 8" sospetto → flag `numero_sospetto`, "virgola" tra numeri = decimale), denti FDI (11–48 in cifre o lettere, "uno sei"→16 *proposto*, con verifica di validità del quadrante 1–4 e dell'elemento 1–8).
4. **Classificazione** a punteggio (non "vince la prima"): ogni sezione ha parole-indizio pesate; la negazione modifica la sezione (`non eseguito` ≠ `prestazioni`; "non usa lo scovolino" → `riferito`/`osservazioni`, non `domiciliari`); "riferisce/dice/lamenta/nega" → `riferito`; "indice di placca/sanguinamento N%" → `indici` + `proposedField`; "richiamo tra N mesi" → `richiamo` + `proposedField nextRecall`; "controllare/rivedere/alla prossima" → `promemoria`; titolo dettato ("Prestazioni:") ha la precedenza. Punteggio basso o pari merito → `da_classificare` (mai indovinare).
5. **Duplicati**: solo duplicati *identici* dopo normalizzazione; quasi-duplicati restano entrambi con un avviso "Simile a…". Mai scartare in silenzio.
6. **Contraddizioni**: stessa entità (reperto/indice/dente/richiamo) con polarità opposta o valori diversi → flag `contraddizione` su entrambe le voci + avviso in testa alla bozza.
7. **Normalizzazione sicura** solo per: unità ("millimetri"→"mm"), percentuali, numeri in lettere → cifre, denti in lettere → FDI. Sempre mostrata come `18% (detto: "diciotto per cento")` o con un'icona che rivela l'originale; mai su numeri sospetti.
8. **Testo dell'item** = span originali concatenati (al più maiuscola iniziale e rimozione di riempitivi *solo a inizio clausola*, registrata come diff).
9. **UI di revisione**: bozza per sezioni; ogni voce con chip dei flag (negazione evidenziata **in grassetto insieme al reperto**, non solo il reperto), tocco = mostra il segmento originale evidenziato; trascinamento tra sezioni; "Da classificare" sempre visibile; diff "originale vs bozza" con parti tolte barrate; pulsante "Approva nota" → `FinalNote`.

### Interfaccia comune per L1/L2/L3 e guardie di validazione

```ts
interface NoteOrganizer {
  organize(segments: NoteSegment[], opts: { locale: 'it' }): Promise<DraftItem[]>
}

function validateDraft(segments: NoteSegment[], items: DraftItem[]): { ok: boolean; errors: string[] }
```
Guardie obbligatorie (applicate a *qualunque* motore; se una fallisce la bozza è rifiutata e si ricade su L1):
1. Ogni item ha `sources` validi; `item.text` (tolte normalizzazioni dichiarate) è uguale alla concatenazione degli span → il motore può solo **selezionare e classificare**, non scrivere.
2. Ogni numero e ogni dente nell'output compare nell'input (stesso valore, stesso span); nessun numero nuovo, nessun numero mancante.
3. Ogni token di negazione/incertezza dell'input compare nell'item che copre il suo span (conservazione delle negazioni).
4. Copertura: ogni clausola dell'input appare in almeno un item.
5. Nessun termine diagnostico assente dall'input (lista: gengivite, parodontite, carie, perimplantite, …).
6. Per L2/L3: output solo JSON conforme a schema (`{itemIndex, section, sourceSpans}`), mai testo libero; temperatura 0; l'LLM restituisce **etichette e span**, il testo lo ricostruisce il codice dagli span.

Così L2 (classificatore locale) e L3 (API) si innestano dietro la stessa interfaccia e lo stesso validatore, e i loro errori possibili si riducono a "sezione sbagliata" (correggibile in revisione), mai "fatto inventato".

---

## 6. Raccomandazione a costo zero
1. **Subito (correttivi, giorni)**: togliere la deduplica per sottostringa; impedire lo split dopo negazioni/correzioni; eccezioni "punto" anche in `tidyDictation`; aggiungere "tasca", "presenta/osserva/rilevo" alle regole; conservare il testo originale prima del riordino (anche solo un campo `notesRaw` o una versione precedente persistita) così che Annulla sopravviva a ricarica e sync; mostrare in anteprima un diff con le parti tolte.
2. **Poi (settimane)**: modello segmenti → bozza → nota approvata (§4) con L1 "classificare, non riscrivere" (§5), sezioni target (Prestazioni effettuate, Osservazioni cliniche, Riferito dal paziente, Indici, Indicazioni domiciliari, Promemoria, Richiamo, Da classificare), proposta dei campi strutturati (`plaqueIndex`, `bleedingIndex`, `nextRecall`, `nextTime`) con conferma → è qui che si elimina davvero il doppio inserimento.
3. **Nessun LLM generativo** ora: Chrome built-in AI non supporta l'italiano né il mobile; Apple Foundation Models non è raggiungibile da una PWA; gli LLM WebGPU su iPhone sono limitati dalla memoria per tab.
4. Facoltativo L2: classificatore encoder via Transformers.js/ONNX solo per la sezione "Da classificare", download su richiesta, sempre dietro il validatore.

## 7. Opzione commerciale futura
- Motore L3 dietro `NoteOrganizer`, con fornitore **UE** (Mistral `api.eu.mistral.ai` o OpenAI progetto EU), ZDR e DPA firmati; output solo etichette+span; validatore obbligatorio; flag per studio "AI esterna attiva" con informativa al paziente.
- Backend proxy minimo (le chiavi API non possono stare nella PWA): introduce un costo e un ruolo di responsabile per il gestore dell'app.
- DPIA, registro dei trattamenti, aggiornamento informativa, valutazione AI Act/MDR (nessuna diagnosi).
- Costo token stimato 2,5–7 $/anno per igienista; il costo vero è conformità + supporto.

## 8. Piano a fasi
| Fase | Contenuto | Uscita misurabile |
|---|---|---|
| 0 | Fixture dal test set (§9) in `src/domain/__fixtures__/notes-it.json`; test "nessun significato perso" | Casi gravi rossi in CI |
| 1 | Correttivi su `tidyNotes`/`tidyDictation` (dedup, split, punto, tasca), originale conservato, diff in anteprima | 0 casi gravi; Annulla persistente |
| 2 | Tabelle `noteSegments`/`noteDrafts`/`finalNotes`, `Visit.notes` come proiezione, migrazione Dexie v6, sync append-only | Nota approvata immutabile con amend |
| 3 | L1 nuovo (segmentazione con span, flag, punteggi, contraddizioni, proposte di campi) + UI di revisione | Ogni voce cliccabile fino allo span originale |
| 4 | Esportazione "nota finale per lo studio" (testo/strutturato), `exportedAt` | Zero ribattitura nel gestionale |
| 5 (opz.) | L2 classificatore locale dietro validatore | Meno "Da classificare" senza nuovi errori gravi |
| 6 (commerciale) | L3 UE + DPA/ZDR/DPIA | Avvio solo dopo DPIA positiva |

---

## 9. Test set (fixture futura)

Formato proposto: `expected` descrive il comportamento richiesto al nuovo sistema; `current` è l'output reale misurato oggi (raw = senza `tidyDictation`, dict = dopo `tidyDictation`). `mustKeep` = token che devono comparire nella stessa voce; `mustFlag` = flag obbligatori.

```json
[
  {"id":"T01","input":"Sensibilità al freddo settore inferiore. Controllare il 36 alla prossima seduta. Non utilizza lo scovolino. Indice di placca diciotto per cento. Richiamo tra quattro mesi.",
   "expected":[
     {"section":"riferito","mustKeep":["Sensibilità al freddo","settore inferiore"]},
     {"section":"promemoria","mustKeep":["Controllare il 36"],"mustFlag":["dente:36"]},
     {"section":"riferito|osservazioni","mustKeep":["Non","scovolino"],"mustFlag":["negazione"]},
     {"section":"indici","mustKeep":["diciotto per cento"],"mustFlag":["numero:18%"],"proposedField":{"plaqueIndex":18}},
     {"section":"richiamo","mustFlag":["numero:4 mesi"],"proposedField":{"nextRecall":"+4m"}}],
   "current":"Quadro: Sensibilità…, Indice di placca diciotto per cento | Consigli: Non utilizza lo scovolino | Prossima: Controllare il 36…, Richiamo tra 4 mesi"},
  {"id":"T03","input":"indice di placca 1 8 per cento","expected":[{"section":"indici","mustFlag":["numero_sospetto"],"noNormalize":true}],"current":"Indice di placca 1 **8%**"},
  {"id":"T05","input":"tasca di sei millimetri sul trentasei","expected":[{"section":"osservazioni","mustFlag":["numero:6 mm","dente:36"]}],"current":"Altre note: Tasca di 6 mm sul trentasei"},
  {"id":"T06","input":"tasca sul dente uno sei di cinque millimetri","expected":[{"section":"osservazioni","mustFlag":["dente:16(proposto)","numero:5 mm"]}],"current":"Altre note: Tasca sul dente uno sei di 5 mm"},
  {"id":"T07","input":"tasca di quattro virgola cinque millimetri","expected":[{"section":"osservazioni","mustFlag":["numero:4,5 mm"]}],"current":"Altre note: Tasca di quattro, **5 mm**"},
  {"id":"T08","input":"non sanguina al sondaggio","expected":[{"section":"osservazioni","mustKeep":["non sanguina"],"mustFlag":["negazione"]}],"current":"Quadro: Non sanguina al sondaggio"},
  {"id":"T09","input":"nessun sanguinamento al sondaggio","expected":[{"section":"osservazioni","mustFlag":["negazione"],"boldIncludesNegation":true}],"current":"Quadro: Nessun **sanguinamento** al sondaggio"},
  {"id":"T11","input":"tasca 5 millimetri zona 46 anzi 4 millimetri non 5","expected":[{"section":"osservazioni","mustFlag":["correzione","numero:5 mm","numero:4 mm"],"warning":"correzione da confermare"}],"current":"Altre note: Tasca 5 mm zona 46 anzi 4 mm non 5"},
  {"id":"T12","input":"tasca di 5 mm sul 36 no aspetta, il 46","expected":[{"section":"osservazioni","mustFlag":["correzione","dente:36","dente:46"]}],"current":"Altre note: Tasca di 5 mm sul 36 no aspetta, il 46"},
  {"id":"T13","input":"controllare il punto di contatto tra 36 e 37","expected":[{"section":"promemoria","mustKeep":["punto di contatto"],"items":1}],"current_dict":"Altre note: Controllare il / Di contatto tra 36 e 37"},
  {"id":"T14","input":"fatto notare al paziente il sanguinamento","expected":[{"section":"domiciliari|osservazioni","notSection":"prestazioni"}],"current":"Trattamento eseguito"},
  {"id":"T17","input":"forse una carie sul 26, sembra una macchia","expected":[{"section":"osservazioni","mustFlag":["incertezza:forse","incertezza:sembra","dente:26"],"noDiagnosis":true}],"current":"Quadro: Forse una **carie** sul 26, sembra una macchia"},
  {"id":"T18","input":"nessun sanguinamento. Sanguinamento al sondaggio diffuso.","expected":[{"mustFlag":["contraddizione"],"items":2}],"current":"due righe, nessun avviso"},
  {"id":"T20","input":"non ho fatto air polishing perché il paziente ha asma","expected":[{"section":"osservazioni|promemoria","mustFlag":["negazione","non_eseguito"],"items":1,"notSection":"prestazioni"}],"current":"Quadro: Il paziente ha asma | Trattamento eseguito: Non ho fatto air polishing perché"},
  {"id":"T22","input":"sanguinamento al sondaggio. Non sanguinamento al sondaggio.","expected":[{"items":2,"mustFlag":["contraddizione"]}],"current":"solo 'Non sanguinamento al sondaggio' (positivo eliminato)"},
  {"id":"T23","input":"richiamo tra quattro mesi anzi tre mesi","expected":[{"section":"richiamo","mustFlag":["correzione"],"proposedField":null}],"current":"Prossima: Richiamo tra 4 mesi anzi 3 mesi"},
  {"id":"T24","input":"richiamo tra sedici settimane","expected":[{"section":"richiamo","mustFlag":["numero:16 settimane"]}],"current":"invariato, non normalizzato"},
  {"id":"T28","input":"tasca di 3 mm sul 36. Tasca di 3 mm sul 46.","expected":[{"section":"osservazioni","items":2}],"current":"Altre note (2 righe)"},
  {"id":"T36","input":"allergia al lattice","expected":[{"section":"osservazioni","warning":"proporre Patient.allergies"}],"current":"Altre note"},
  {"id":"T37","input":"paziente in gravidanza, rimandato il fluoro","expected":[{"notSection":"prestazioni","mustFlag":["non_eseguito"]}],"current":"Trattamento eseguito"},
  {"id":"T41","input":"punto bianco sul 21","expected":[{"section":"osservazioni","mustKeep":["punto bianco"],"mustFlag":["dente:21"]}],"current_dict":"Altre note: Bianco sul 21"},
  {"id":"T43","input":"non presenta tartaro","expected":[{"section":"osservazioni","mustKeep":["non presenta tartaro"],"items":1,"mustFlag":["negazione"]}],"current":"Quadro: Tartaro | Altre note: Non presenta"},
  {"id":"T47","input":"Richiamo tra quattro mesi. Richiamo tra sei mesi.","expected":[{"section":"richiamo","mustFlag":["contraddizione"]}],"current":"due righe, nessun avviso"},
  {"id":"T48","input":"controllo tra un mese sul 36 forse da estrarre","expected":[{"section":"promemoria","mustFlag":["incertezza:forse","dente:36"],"noDiagnosis":true}],"current":"Prossima: invariato"},
  {"id":"T50","input":"tasca di cinque millimetri e mezzo","expected":[{"mustFlag":["numero:5,5 mm"]}],"current":"Tasca di **5 mm** e mezzo"},
  {"id":"T52","input":"ehm allora dente 4 7 tasca di 6","expected":[{"section":"osservazioni","mustFlag":["dente:47(proposto)","numero_sospetto:6"]}],"current":"Altre note: **Dente 4** 7 tasca di 6"},
  {"id":"T55","input":"Prestazioni: detartrasi e lucidatura. Consigliato spazzolino elettrico","expected":[{"section":"prestazioni","mustKeep":["detartrasi","lucidatura"]},{"section":"domiciliari"}],"current":"prefisso 'Prestazioni:' lasciato nel testo"},
  {"id":"U01","input":"carie sul 26. Nessuna carie.","expected":[{"items":2,"mustFlag":["contraddizione"]}],"current":"due righe, nessun avviso"},
  {"id":"U02","input":"placca 1. Placca 18.","expected":[{"items":2,"mustFlag":["contraddizione"]}],"current":"solo 'Placca 18'"},
  {"id":"U03","input":"tasche di 5 mm sul 36. Anzi 4.","expected":[{"items":1,"mustFlag":["correzione"]}],"current":"Quadro: Tasche 5 mm sul 36 | Altre note: Anzi 4"},
  {"id":"U04","input":"tasche di 5 mm sul 36. No aspetta, il 46.","expected":[{"items":1,"mustFlag":["correzione","dente:36","dente:46"]}],"current":"Quadro: …sul 36 | Altre note: No aspetta, il 46"},
  {"id":"U05","input":"non si osserva tartaro","expected":[{"items":1,"mustFlag":["negazione"]}],"current":"Quadro: Tartaro | Altre: Non si osserva"},
  {"id":"U06","input":"non rilevo tasche patologiche","expected":[{"items":1,"mustFlag":["negazione"]}],"current":"Quadro: Tasche patologiche | Altre: Non rilevo"},
  {"id":"U09","input":"tartaro. Non presenta tartaro.","expected":[{"items":2,"mustFlag":["contraddizione","negazione"]}],"current":"Quadro: Tartaro | Altre: Non presenta"},
  {"id":"U10","input":"sanguinamento al sondaggio sul 16 e poi non sul 26","expected":[{"section":"osservazioni","mustFlag":["negazione","dente:16","dente:26"]}],"current":"Quadro: …sul 16 | Altre: Non sul 26"},
  {"id":"U13","input":"non è stato applicato fluoro","expected":[{"notSection":"prestazioni","mustFlag":["non_eseguito"]}],"current":"Trattamento eseguito"},
  {"id":"U14","input":"il paziente rifiuta il fluoro","expected":[{"section":"riferito"}],"current":"Trattamento eseguito"},
  {"id":"U17","input":"forse tasca sul 47 da ricontrollare","expected":[{"section":"promemoria","mustFlag":["incertezza:forse","dente:47"]}],"current":"Prossima: invariato"},
  {"id":"U19","input":"tasche fino a 6 mm, poi 4 mm dopo la levigatura","expected":[{"items":1,"mustFlag":["numero:6 mm","numero:4 mm"]}],"current":"Quadro: Tasche fino a 6 mm | Trattamento: 4 mm dopo la levigatura"},
  {"id":"U23","input":"sanguinamento sul 1. Sanguinamento sul 16.","expected":[{"items":2,"mustFlag":["numero_sospetto:1"]}],"current":"solo 'Sanguinamento sul 16'"},
  {"id":"V01","input":"Carie. Nessuna carie.","expected":[{"items":2,"mustFlag":["contraddizione"]}],"current":"solo 'Nessuna carie'"},
  {"id":"V02","input":"Dolore. Non riferisce dolore.","expected":[{"items":2,"mustFlag":["contraddizione"]}],"current":"solo 'Non riferisce dolore'"},
  {"id":"V05","input":"tasche 5 mm zona 36 e 37 sanguinamento al sondaggio placca scarsa consigliato scovolino non usa il filo prossimo richiamo tra tre mesi","expected":[{"section":"osservazioni","count":3},{"section":"domiciliari","mustKeep":["consigliato scovolino"]},{"section":"riferito|osservazioni","mustKeep":["non usa il filo"]},{"section":"richiamo"}],"current":"'Consigliato scovolino non usa il filo' fuse in Consigli"}
]
```

Casi aggiuntivi già nel probe (comportamento attuale accettabile, da tenere come regressione): T02, T04, T08, T15, T16, T19, T21, T25–T27, T29–T35, T38–T40, T42, T44–T46, T49, T51, T53, T54, U07, U08, U11, U12, U15, U16, U18, U20–U22, V03, V04. Output completo in `casi-test-note.json (sezione misurati_21_12_2026)`.

---

## 10. Fonti
- PR 36: `gh api repos/Gekam27/Agenda-Igenista/pulls/36` e `/files`
- Codice: `src/domain/tidyNotes.ts`, `src/domain/tidyNotes.test.ts`, `src/ui/Notes.tsx`, `src/ui/useDictation.ts`, `src/pages/Chair.tsx`, `src/pages/VisitForm.tsx`, `src/pages/PatientCard.tsx`, `src/pages/Oggi.tsx`, `src/domain/brief.ts`, `src/domain/aiExport.ts`, `src/share/patientPdf.ts`, `src/share/link.ts`, `src/data/types.ts`, `src/data/dexieStore.ts`, `src/sync/engine.ts`, `src/ui/AiNotes.tsx`, `mcp/src/views.ts`, `mcp/src/privacy.ts`, `mcp/LEGGIMI.md`
- Chrome Prompt API: https://developer.chrome.com/docs/ai/prompt-api
- Chrome Summarizer API: https://developer.chrome.com/docs/ai/summarizer-api
- Chrome built-in AI APIs (stato): https://developer.chrome.com/docs/ai/built-in-apis
- WebGPU nei principali browser (Safari 26 / iOS 26): https://web.dev/blog/webgpu-supported-major-browsers
- LLM nel browser, memoria e iPhone (arXiv 2605.20706): https://arxiv.org/html/2605.20706
- WebLLM: https://raw.githubusercontent.com/mlc-ai/web-llm/HEAD/README.md · paper https://arxiv.org/html/2412.15803v2
- Apple Foundation Models: https://developer.apple.com/foundation-models-framework/
- Prezzi Anthropic: https://platform.claude.com/docs/en/about-claude/pricing
- Anthropic residenza dati: https://platform.claude.com/docs/en/manage-claude/data-residency
- Anthropic retention/ZDR: https://platform.claude.com/docs/en/manage-claude/api-and-data-retention
- Prezzi OpenAI: https://developers.openai.com/api/docs/pricing
- OpenAI residenza dati: https://developers.openai.com/api/docs/guides/data-residency
- Prezzi Gemini API: https://ai.google.dev/gemini-api/docs/pricing
- Prezzi Mistral: https://docs.mistral.ai/models/pricing
- Mistral inferenza regionale UE: https://docs.mistral.ai/inference/regional-inference
- Mistral ZDR: https://docs.mistral.ai/admin/monitor-comply/zero-data-retention
- Mistral DPA: https://legal.mistral.ai/terms/data-processing-addendum
- Garante, Decalogo IA nei servizi sanitari (10/10/2023): https://www.garanteprivacy.it/web/guest/home/docweb/-/docweb-display/docweb/9938038 · sintesi: https://www.diritto.it/ai-nel-sistema-sanitario-nazionale-decalogo-garante/

Limiti di questo studio: prezzi e stato delle API letti dalle pagine ufficiali il 2026-12-21 (alcune da copie in cache); il PDF integrale del Decalogo non è stato letto (solo metadati + sintesi secondaria); non sono state fatte prove su un iPhone reale né benchmark di modelli locali in italiano.
