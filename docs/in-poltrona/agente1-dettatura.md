# Agente 1 — Dettatura e trascrizione per la modalità "In poltrona"

Studio di architettura, 21/12/2026. Repository: `Agenda-Igenista`, ramo `claude/in-poltrona-architettura` (letto e basta, nessun file modificato).
Esperimenti: solo dati sintetici, in `esperimenti/` e `/tmp/inpoltrona/pkg/`.

Legenda affidabilità: **[verificato]** = letto su fonte ufficiale o provato oggi; **[dichiarato]** = lo dice il fornitore ma non l'ho potuto provare; **[incerto]** = fonte non ufficiale o dedotto, va verificato su dispositivo.

---

## 0. In breve

- Il telefono in poltrona sarà quasi sempre **iPhone (Safari/PWA) o Android (Chrome)**. Su **nessuno dei due** oggi esiste un riconoscimento vocale **dentro la pagina web** che sia garantito sul dispositivo: `processLocally` c'è solo su Chrome/Edge **desktop** (139+) e Firefox **desktop** (161+). Su Chrome Android il team Chrome ha scritto a maggio 2026 che "Android & ChromeOS currently do not support on-device Web Speech" [verificato].
- Quindi, a costo zero e con audio che non esce dal telefono, la strada principale su telefono resta **il microfono della tastiera di sistema** (dettatura iOS, Gboard). È sul dispositivo **solo a certe condizioni** (vedi §2.3), che l'app non può controllare né rilevare.
- Il valore che possiamo davvero aggiungere non sta nel motore, ma in **come si organizza la dettatura**: brevi **appunti separati** (segmenti) che funzionano con **qualunque motore**, tastiera compresa. Ogni appunto si può modificare, ridettare o cancellare, e alla fine si riordina tutto con un post-processing locale (punteggiatura, numeri dei denti FDI, glossario).
- Whisper nel browser (Transformers.js / ONNX Runtime Web / whisper.cpp WASM) è **fattibile su desktop**. Su iPhone è **marginale**: i modelli piccoli sono scarsi in italiano (WER Common Voice: tiny 44,5%, base 30,5%), quelli accettabili sono pesanti (small ~466 MiB, WER 16,0%; large-v3-turbo q5 547 MiB). Va bene per un **esperimento**, non come base.
- Nel codice attuale ho trovato **bug concreti** da correggere prima di tutto: `tidyDictation` rovina termini dentali comuni ("punto di contatto", "due punti di sanguinamento"), il controllo `processLocally !== true` non protegge niente, e c'è un possibile messaggio sbagliato ("Safari/Apple") su Android.
- Comandi vocali a mani libere (parola di attivazione, ascolto continuo): **non realistici** in una PWA su iPhone. Sconsigliati in fase 1.

---

## 1. Analisi dell'implementazione attuale

### 1.1 File e flusso

| File | Ruolo |
|---|---|
| `src/ui/useDictation.ts` | Hook React sulla Web Speech API: `ensureLocalRecognition()` (chiama `available()`/`install()` con `processLocally: true`), `tidyDictation()` (punteggiatura detta), consenso "online" (`ONLINE_KEY = 'dettatura-online-consenso'` in localStorage), riavvio automatico su `onend`, `markActivity()` per non far scattare il blocco. |
| `src/ui/speech.ts` | **Sintesi** vocale (lettura del giornale): niente a che vedere col riconoscimento. Utile come base per un eventuale "rileggi l'appunto". |
| `src/ui/dictation.test.ts` | Test su `tidyDictation` e `ensureLocalRecognition` (stati available/downloadable/unavailable). |
| `src/ui/speech.test.ts` | Test della sintesi. |
| `src/pages/Chair.tsx` | Schermata poltrona: pulsante "Detta le note". Il testo finale viene **accodato a un'unica stringa** `form.notes`. C'è il Wake Lock dello schermo. Avviso prima della prima dettatura locale (`ACK_KEY`). Su iPhone: chiede il consenso "Dettare con Safari?" oppure apre la tastiera (`openKeyboard()` con `flushSync` + `focus()` dentro il tocco). |
| `src/ui/Notes.tsx` | "Sistema le note": riordino a regole fisse (`domain/tidyNotes.ts`) con anteprima e Annulla. Tutto locale. |
| `src/pages/VisitForm.tsx` | Modulo visita classico: textarea + "Sistema le note", senza dettatura nell'app (solo tastiera). |

**PR 35 (unita)**: "Detta le note" su iPhone apre la tastiera invece di mostrare l'errore. In più c'è la dettatura "online" di Safari dopo un consenso esplicito (scelta di Mario del 19/12/2026). Tocca `Chair.tsx` (+79/−1) e `useDictation.ts` (+35/−8).

### 1.2 Cosa è fatto bene

- **Privacy di base corretta**: si chiede sempre `processLocally: true`, si usa `available()`/`install()` dello standard, e se non c'è il riconoscimento locale non si parte.
- L'eccezione Safari è **esplicita, salvata per dispositivo e revocabile** ("Spegni").
- Gestione accurata delle stranezze di iOS: focus dentro il gesto dell'utente, avvio senza `await` per Safari online, riavvio su `onend`.
- `markActivity()` durante la dettatura e Wake Lock: lo schermo resta acceso. Il Wake Lock funziona nelle web app sulla Home da iOS 18.4 [verificato, WebKit 18.4].
- La CSP (`connect-src 'self' <supabase>`) impedisce già, di fatto, di mandare audio a servizi terzi dal JavaScript dell'app. È una protezione forte e va mantenuta.

### 1.3 Bug e limiti trovati nel codice (verificati con prove sintetiche)

1. **`tidyDictation` rovina il lessico dentale** [verificato, `esperimenti/tidy.mjs`]:
   - `"punto di contatto aperto tra 36 e 37"` → `". Di contatto aperto tra 36 e 37"`
   - `"due punti di sanguinamento sul 16"` → `": di sanguinamento sul 16"`
   - `"messo a punto lo spazzolino"` → `"Messo a. Lo spazzolino"`
   "Punto di contatto" e "punti di sanguinamento" sono frasi frequentissime per un'igienista. Le parole di punteggiatura vanno riconosciute solo quando sono comandi isolati (per esempio a fine frase, o con una forma esplicita come "punto fermo"), oppure va tolta la conversione automatica e lasciata solo nel "Sistema le note" con anteprima.
2. **Il controllo `if (r.processLocally !== true)` non serve a nulla** [verificato con node]. Su un oggetto che non ha la proprietà, l'assegnazione `r.processLocally = true` crea una proprietà JS qualsiasi, che poi si rilegge come `true`. Oggi la protezione vera è `available()` che risponde `'available'`, quindi non c'è una falla. Però il commento ("Un browser che ignora la richiesta… non si parte") promette una garanzia che il codice non dà. Meglio controllare `'processLocally' in C.prototype`.
3. **Possibile messaggio sbagliato su Android** [incerto, da provare su dispositivo]. `onlineDictationPossible()` vale `true` per *qualunque* browser che ha `SpeechRecognition` ma non `available()`. Se Chrome Android espone il costruttore senza `available()`, l'utente vede il foglio "Dettare con Safari? … server di Apple", mentre l'audio andrebbe ai server **Google**. Se invece `available()` esiste e risponde `unavailable`, appare il messaggio `KEYBOARD_HINT` **senza aprire la tastiera**, a differenza di iPhone. Il caso Android va gestito a parte.
4. **Testo PR 35 / suggerimento in poltrona troppo sicuro**: "la dettatura di iPhone lavora sul telefono". Apple dice che la dettatura avviene sul dispositivo *se le impostazioni lo indicano*, altrimenti l'audio va ad Apple (§2.3). Il testo va reso condizionale e va indicato come controllare ("Impostazioni › Siri: compare 'L'input vocale viene elaborato su iPhone'"), oppure va proposta la prova in modalità aereo.
5. **Un solo blocco di testo**: ogni risultato finale viene accodato a `notes`. Non c'è un'unità "appunto", quindi non si possono annullare, ridettare o cancellare singoli pezzi, né sapere quali parti vengono dalla voce e da quale motore.
6. **Risultati che arrivano dopo lo stop**: `finish()` ed `exit()` chiamano `dict.stop()`, poi salvano e chiamano `navigate(-1)`. Dopo `stop()` il motore può ancora consegnare un risultato finale: se il componente è già smontato, quel testo si perde. Raro, ma in una seduta reale è proprio la frase finale.
7. **`continuous = true` con riavvio infinito**: su Safari online ogni riavvio è una nuova richiesta ai server. Per la privacy e per la batteria conviene il modello "tocca per parlare" a segmenti brevi (§5).
8. `interim` (testo provvisorio) è mostrato ma non salvato. Va bene così, ma nel modello a segmenti deve diventare "segmento in corso".

---

## 2. Problemi e limiti della piattaforma (stato al 21/12/2026)

### 2.1 Web Speech API

| Browser | Riconoscimento locale garantito (`processLocally`) | Senza `processLocally` |
|---|---|---|
| Chrome/Edge desktop (Win/Mac/Linux) | **Sì**, dalla 139; pacchetti lingua "SODA" da circa 60 MB scaricati con `install()` [verificato: blink-dev, caniuse]. ChromeOS disattivato (ago 2025). | Server Google |
| Firefox desktop | **Sì**, dalla 161 (intento 16/09/2026, "strictly on-device") [verificato: dev-platform; caniuse 160+]. | — |
| Chrome Android | **No** ("Android & ChromeOS currently do not support on-device Web Speech", maggio 2026) [verificato] | Server Google |
| Firefox Android | No (bug 1244242) [verificato] | — |
| Safari macOS/iOS/iPadOS | **No** (caniuse: non supportato fino a Safari 27.x) [verificato] | Usa il framework Speech di Apple. La documentazione Apple dice che le richieste possono mandare audio in rete se non è impostato `requiresOnDeviceRecognition`, e Safari non espone nessun modo per pretenderlo. Una segnalazione pubblica dice che senza rete la dettatura di Safari a volte non funziona del tutto [incerto: issue WebKit/Documentation #120, nessuna risposta ufficiale]. |

Altro:
- **Contextual biasing** (`recognition.phrases` con `SpeechRecognitionPhrase(frase, boost)`), utile per i termini dentali: approvato per Chrome desktop 140, solo con il riconoscimento locale [verificato: blink-dev, MDN]. Non c'è su telefono. Non sappiamo se il modello italiano lo supporti [incerto].
- **Lingue disponibili in locale**: la documentazione Chrome conferma solo en-US negli esempi. Che it-IT si possa scaricare va provato con `available({langs:['it-IT'], processLocally:true})` [incerto]. Il codice gestisce già il caso 'unavailable'.
- Apple **SpeechAnalyzer** (iOS 26): sul dispositivo, supporta l'italiano, ma **non è esposto al web**. Serve un'app nativa [verificato: articolo tecnico addpipe, ago 2026, coerente con la documentazione Apple].

### 2.2 Dettatura "online" di Safari (eccezione attuale)

- È una scelta legittima di Mario, ma va descritta in modo preciso: **dati sanitari (art. 9 GDPR) trattati da Apple come terza parte**, senza un contratto (DPA) tra lo studio e Apple per questo uso. La pagina privacy Apple dice che le app che usano il riconoscimento vocale "possono inviare l'audio ad Apple" e che l'audio non viene conservato salvo adesione a "Migliora Siri e Dettatura" [verificato, pagina datata 14/12/2026]. È una garanzia del fornitore, non un contratto con il titolare.
- Raccomandazione: mantenerla **opt-in**, ma (a) mostrarla per appunto, con un'icona "online" visibile su ogni segmento dettato così; (b) niente `continuous` con riavvio infinito; (c) testo del consenso che parli di "server Apple" solo quando il browser è davvero Safari.

### 2.3 Microfono della tastiera (la strada principale su telefono)

- **iOS**: la dettatura è sul dispositivo se il modello di iPhone la supporta e i modelli vocali sono scaricati. Si controlla in Impostazioni › Siri: deve comparire "Voice input is processed on iPhone". Altrimenti l'audio va ad Apple [verificato: guida iPhone "Models that support dictation on device" (A12+, iPhone XS/XR/SE2 e successivi) e pagina privacy Siri & Dettatura]. **Italiano sul dispositivo**: la pagina Apple consultata non elenca le lingue. Su iPhone recenti è molto probabile, ma va **verificato sul telefono dell'igienista** con la modalità aereo [incerto].
- **Android/Gboard**: sul dispositivo **garantito** solo con la "dettatura avanzata" sui **Pixel 6 e successivi**, che supporta l'italiano ("The text you speak stays on your device…") [verificato, supporto Google]. Per gli altri telefoni Android la documentazione Gboard **non dice** dove avviene il riconoscimento [verificato: non documentato]. Va considerato potenzialmente su server Google, salvo pacchetti offline e modalità aereo.
- **Limite strutturale**: l'app **non può sapere** se un testo è stato digitato o dettato con la tastiera (entrambi arrivano come `insertText`), né se la tastiera ha usato i server. Nel modello dati la sorgente sarà quindi "tastiera" e basta.
- Safari 26: "Fixed keyboard typing to cancel voice dictation" [verificato, note Safari 26]. Il comportamento della dettatura da tastiera nei campi web è stato toccato di recente: va ritestato a ogni versione di iOS.

### 2.4 Limiti delle PWA (soprattutto iPhone)

- **Permesso microfono in modalità standalone**: nelle web app sulla Home il permesso di `getUserMedia` torna a essere chiesto, per esempio a ogni avvio o dopo inattività. Il bug WebKit 215884 è chiuso, ma il 12/10/2026 un commento lo dà ancora presente e rimanda al nuovo bug 327237 [verificato]. Su Apple Developer Forums si segnala anche **MediaRecorder** che nella PWA funziona solo al primo avvio [incerto: forum, senza risposta Apple]. Questo riguarda la registrazione audio nostra (Whisper), **non** la dettatura da tastiera, che è il vantaggio di quest'ultima.
- **Background / schermo bloccato**: su iOS la cattura dal microfono di una pagina web si sospende quando l'app va in background o lo schermo si blocca. È un comportamento noto, ma non ho trovato una pagina ufficiale che lo dica in modo esplicito [incerto]. Wake Lock (già presente) e segmenti brevi limitano il problema.
- **Formati MediaRecorder**: Safari registra in MP4/AAC (da Safari 26 anche PCM e ALAC) [verificato, note Safari 26], Chrome in WebM/Opus. Per un motore locale conviene **catturare PCM con AudioWorklet** a 16 kHz e non passare da MediaRecorder: niente decodifica e niente differenze tra browser.
- **Spazio di archiviazione**: su WebKit la quota per origine arriva al 60% del disco e la web app sulla Home ha le stesse quote. I dati "best-effort" possono essere cancellati per pressione o inattività (ITP). `persist()` viene concesso con euristiche, favorito per le web app sulla Home [verificato, WebKit "Updates to Storage Policy", 2023]. L'app chiama già `navigator.storage.persist()` (`src/platform/storage.ts`). Un modello Whisper da 200–550 MB nella Cache Storage è **possibile ma fragile**: va considerato sempre riscaricabile.
- **Cross-origin isolation (thread WASM)**: GitHub Pages **non permette intestazioni personalizzate** (COOP/COEP). La richiesta della community è aperta dal 2022: risposta GitHub del 2023 "no ETA", nessun aggiornamento ufficiale a ottobre 2026 [verificato]. Le alternative:
  - `coi-serviceworker`: aggiunge le intestazioni da un service worker, con un ricaricamento al primo accesso; deve stare sulla stessa origine [verificato]. L'app ha **già un suo service worker** (`src/sw/sw.ts`, Workbox injectManifest), quindi conviene aggiungere le intestazioni COOP/COEP nelle risposte servite dal nostro SW invece di aggiungerne un secondo.
  - **Cloudflare Pages** (già previsto in `docs/INDIRIZZO-DEDICATO.md`): legge `_headers`, quindi COEP si può impostare.
  - Senza isolamento ONNX Runtime gira a **un solo thread** (più lento). **WebGPU non richiede l'isolamento.**
- **WebGPU su iPhone**: è uscito con Safari 26 (iOS 26), "Added support for WebGPU" [verificato, note Safari 26]. Transformers.js avverte però che con WebGPU un modello può fallire anche quando in WASM funziona [verificato, docs Transformers.js].
- **CSP**: `connect-src 'self' <supabase>`. Per scaricare un modello da Hugging Face bisognerebbe aprire `connect-src` a un CDN di terzi. Meglio **ospitare il modello sulla stessa origine**: GitHub Pages ha un limite di 1 GB per sito e 100 GB/mese di banda (limite morbido) [verificato]. Git rifiuta i file oltre 100 MB, quindi il modello andrebbe spezzato in parti.

### 2.5 Rumore e contesto clinico

- Ablatore a ultrasuoni, aspirazione, compressore e radio dello studio. Nessun motore è stato valutato per questi rumori su fonti ufficiali. **Non esistono numeri affidabili**: vanno **misurati** (§8, protocollo).
- I motori di sistema (Apple, Google) hanno di solito una buona riduzione del rumore. Whisper è robusto al rumore ma **può inventare testo** ("allucinazioni") e la model card lo sconsiglia "in high-risk domains" senza una valutazione specifica [verificato, model card OpenAI].
- **Guanti e controllo delle infezioni**: toccare il telefono con i guanti contaminati è un problema reale. La soluzione onesta oggi: dettare **prima di indossare i guanti o dopo averli tolti** (fine fase o fine seduta), oppure usare una **barriera monouso** sul telefono, oppure un **pedale Bluetooth** che si presenta come tastiera (genera `keydown`, utilizzabile come "tocca per parlare" sul motore Web Speech). Il pedale è una spesa una tantum, non un servizio. Va verificato se su iPhone, con una tastiera esterna collegata, il microfono della tastiera software resta raggiungibile [incerto].

---

## 3. Tabella comparativa

WER = errore sulle parole (più basso è, meglio è). I numeri di Whisper vengono dal paper OpenAI (Common Voice 9, italiano). Quelli di Vosk dalla pagina modelli alphacephei. Nessuno riguarda il lessico dentale o il rumore dello studio.

| Soluzione | Dove gira davvero l'audio | iPhone PWA | Android | Desktop | Offline | Italiano | Termini dentali / FDI | Download / RAM | Costo | Note |
|---|---|---|---|---|---|---|---|---|---|---|
| **Web Speech + `processLocally`** | Dispositivo [verificato] | ✗ | ✗ | ✓ Chrome/Edge 139+, Firefox 161+ | ✓ dopo `install()` | it-IT da verificare [incerto] | `phrases` (biasing) solo desktop Chrome | ~60 MB per lingua (gestito dal browser) | 0 | Già implementato. Utile per il PC di studio, poco per la poltrona. |
| **Web Speech Safari (online)** | Server Apple (nessun modo di imporre il dispositivo) [verificato doc. Speech; comportamento Safari incerto] | ✓ | — | ✓ Safari Mac | ✗ | Buono [dichiarato] | No biasing | 0 | 0 | Eccezione con consenso. Terza parte senza DPA. |
| **Web Speech Chrome Android (default)** | Server Google [verificato: nessun on-device] | — | ✓ | — | ✗ | Buono | No | 0 | 0 | **Da non attivare** con la policy attuale. |
| **Dettatura tastiera iOS** | Dispositivo **se** "Voice input is processed on iPhone", altrimenti Apple [verificato] | ✓ | — | — | ✓ se sul dispositivo | Buono; sul dispositivo per l'italiano da verificare [incerto] | Impara contatti e parole; nessun controllo dall'app | 0 | 0 | **Strada principale su iPhone.** L'app non vede la sorgente. |
| **Gboard** | Dispositivo su Pixel 6+ (italiano) [verificato]; altri non documentato | — | ✓ | — | parziale | Buono | Dizionario personale | 0 | 0 | Strada principale su Android, con avviso. |
| **Whisper tiny/base (Transformers.js o whisper.cpp WASM)** | Dispositivo | ⚠ WebGPU iOS 26 | ✓ | ✓ | ✓ | **Scarso**: WER 44,5% / 30,5% | Prompt iniziale; numeri spesso in cifre | 75 / 142 MiB; RAM ~273 / ~388 MB (whisper.cpp) | 0 | Inutilizzabile per note cliniche. |
| **Whisper small** | Dispositivo | ⚠ pesante | ⚠ telefoni di fascia alta | ✓ | ✓ | Discreto: WER 16,0% | Come sopra | 466 MiB (fp16); RAM ~852 MB | 0 | Su iPhone lento e rischioso per la memoria [incerto]. |
| **Whisper medium / large-v3-turbo q5** | Dispositivo | ✗ realisticamente | ✗ | ✓ PC con GPU | ✓ | Buono: WER 9,4% (medium), 7,1% (large-v2) | Come sopra | 1,5 GiB / 547 MiB; RAM 2+ GB | 0 | Solo PC di studio, se mai. |
| **Vosk small-it (vosk-browser)** | Dispositivo | ⚠ non testato | ✓ | ✓ | ✓ | Debole: WER 16,9% CV (un paper Ital-IA 2025 misura 40%) | **Grammatica ristretta** possibile: adatto ai comandi | 48 MB | 0 | Pacchetto npm `vosk-browser` fermo al 2022 (0.0.8). |
| **Moonshine** | Dispositivo | — | — | — | — | **Italiano non supportato** (le "Flavors" coprono ar, zh, ja, ko, uk, vi) | — | piccoli | 0 | Escluso. |
| **Apple SpeechAnalyzer (app nativa)** | Dispositivo [verificato] | solo app nativa | — | macOS nativo | ✓ | ✓ | Vocabolario personalizzato nativo | gestito da iOS | 99 $/anno (Apple Developer) | Opzione futura "commerciale" senza costi al minuto. |
| **Android `SpeechRecognizer` sul dispositivo (app nativa)** | Dispositivo (API 31+) [incerto: non verificato oggi] | — | solo app | — | ✓ | dipende dal telefono | — | — | 25 $ una tantum (Play) | Idem. |
| **Google STT V2** | Cloud Google | rete | rete | rete | ✗ | ✓ | biasing frasi | — | 0,016 $/min; batch dinamico 0,003 $/min; nessun piano gratuito in V2 [verificato] | Servono DPA e regione UE. |
| **Azure Speech** | Cloud Microsoft | rete | rete | rete | ✗ | ✓ | frasi personalizzate | — | Gratis 5 h/mese (F0); prezzi a pagamento non leggibili sulla pagina oggi | Regioni UE disponibili [dichiarato]. |
| **AWS Transcribe** | Cloud AWS | | | | ✗ | ✓ | vocabolari | — | Gratis 60 min/mese per 12 mesi; esempio batch 0,006 $/min; Medical circa 0,075 $/min [verificato dagli esempi della pagina] | Medical non indicato per l'italiano. |
| **OpenAI** | Cloud USA (regione su richiesta +10%) | | | | ✗ | ✓ | prompt | — | gpt-live-transcribe 0,017 $/min [verificato] | |
| **Deepgram Nova-3** | Cloud, **endpoint UE** api.eu.deepgram.com [verificato] | | | | ✗ | ✓ multilingue | keyterm | — | 0,0048–0,0058 $/min; 200 $ di credito iniziale; BAA solo Enterprise | |
| **AssemblyAI** | Cloud (UE indicata per TTS e LLM) | | | | ✗ | ✓ | | — | 0,15–0,21 $/h registrato, 0,30 $/h in tempo reale | |
| **Speechmatics** | Cloud / on-prem (Enterprise) | | | | ✗ | ✓ (55+ lingue) | modello medico "Oak 1" | — | 0,16–0,54 $/h; 100 $ di credito | |
| **Mistral Voxtral** | Cloud (azienda UE); **Realtime a pesi aperti Apache 2.0, 4B** | | | | ✗ (salvo self-host) | ✓ | | — | Batch 0,003 $/min, Realtime 0,006 $/min (feb 2026) [verificato]; Transcribe 3 a 0,003 $/min (dic 2026) [incerto: fonte secondaria] | Opzione cloud più coerente con l'UE. Da verificare dove avviene il trattamento. |

**Ordine di grandezza dei costi cloud**: 8 sedute al giorno × 2 minuti di parlato × 22 giorni = circa 350 min/mese, cioè **1–2 €/mese** a 0,003–0,006 $/min, oppure circa 6 $ a 0,017 $/min. Il costo vero **non è il prezzo**: sono il DPA, la DPIA, il trasferimento extra-UE, l'informativa ai pazienti e la rinuncia alla cifratura end-to-end, perché il server deve sentire l'audio.

---

## 4. Soluzione consigliata a costo zero

**Principio: separare "come si cattura il testo" da "come si organizza la seduta".** Il motore cambia secondo il dispositivo, mentre il flusso a segmenti resta lo stesso dappertutto.

### 4.1 Motori, in ordine di preferenza per dispositivo

1. **Chrome/Edge/Firefox desktop** (PC di studio, laptop in sala): Web Speech con `processLocally` (già fatto). Aggiungere `phrases` con il glossario dentale dove disponibile.
2. **iPhone**: **microfono della tastiera** come predefinito, con istruzioni chiare e una **verifica guidata una tantum** ("metti in modalità aereo, detta una frase di prova: se funziona, la dettatura è sul telefono"). Dettatura online di Safari solo come eccezione con consenso, segnata sui segmenti.
3. **Android**: **microfono della tastiera** (Gboard), aprendo la tastiera come su iPhone (oggi su Android si vede solo un errore). Avviso: "sul telefono garantito su Pixel 6 e successivi, sugli altri può usare i server Google". **Non** attivare la Web Speech di Chrome Android, che passa dai server Google.
4. **Sempre**: scrittura a mano e **frasi rapide** (`chairTemplates`, già presenti) come alternativa equivalente, non di serie B.

### 4.2 Flusso "appunti" (segmenti)

- Tasto grande **"Nuovo appunto"**: apre un segmento vuoto. Con un motore Web Speech parte l'ascolto (tocca per iniziare, tocca per finire, con limite morbido di circa 60 s). Con la tastiera si apre una casella dedicata col focus dentro il tocco, così il microfono della tastiera è a portata.
- **Pausa / Riprendi** a livello di seduta: la seduta in pausa non ascolta, gli appunti restano.
- Su ogni appunto: **Modifica** (testo), **Ridetta** (sostituisce il testo con una nuova dettatura e conserva la versione precedente per l'annullamento), **Elimina** (con annulla), trascinamento per riordinare.
- **Fine seduta → "Componi la nota"**: unisce gli appunti in ordine, applica il post-processing locale (§4.4) e il `tidyNotes` esistente, mostra un'**anteprima** e salva la nota approvata nella visita. Il trasferimento al PC di studio è compito di un altro agente: qui basta che l'output sia la nota approvata.

### 4.3 Modello dati del segmento (bozza)

```ts
type SegmentSource = 'voce-locale' | 'voce-online' | 'tastiera'
// 'tastiera' comprende digitazione E microfono della tastiera: l'app non li può distinguere.

interface DraftSegment {
  id: string              // uuid
  sessionId: string       // seduta in poltrona (visita/appuntamento)
  order: number           // per il riordino
  createdAt: number       // timestamp ms
  updatedAt: number
  source: SegmentSource
  engine?: 'webspeech-local' | 'safari-online' | 'whisper-local'  // solo per la voce
  rawText: string         // testo come arrivato dal motore (dopo trim), mai riscritto
  text: string            // testo corrente, modificato dall'utente/post-processing
  previous?: string       // ultima versione, per "Annulla" dopo Ridetta/Modifica
  deleted?: boolean       // cestino morbido fino a fine seduta
}
```

- Tabella Dexie dedicata, per esempio `chairDrafts`. I **segmenti restano locali** e si **cancellano** quando la nota viene approvata (o dopo N giorni). La nota approvata segue il percorso già cifrato. Scelta da coordinare con l'agente sincronizzazione/sicurezza: se si vuole recuperare una seduta su un altro dispositivo, i segmenti andrebbero cifrati come il resto.
- `rawText` separato da `text`: serve a capire gli errori del motore e a rifare il post-processing senza perdere niente. Va comunque cancellato insieme alla bozza.

### 4.4 Post-processing locale (senza AI, come `tidyNotes`)

1. **Punteggiatura detta**, corretta: "punto", "virgola" e "a capo" valgono **solo come comandi isolati**, per esempio alla fine di un risultato finale o con forme esplicite ("punto fermo", "nuova riga"). Mai "punto di contatto", "punti di sanguinamento", "a punto".
2. **Numeri dei denti FDI**: prototipo in `esperimenti/fdi.mjs`, 11 casi su 12 corretti sui dati sintetici (l'unico fallimento è voluto: mostra che il testo va confrontato in forma senza accenti ma restituito con gli accenti originali). Regole:
   - parole composte `trentasei → 36`, `ventitré → 23`, `sessantacinque → 65` **solo se il numero FDI è valido** (11–18, 21–28, 31–38, 41–48; decidui 51–55…85). `diciannove` e `trentanove` restano parole;
   - "uno sei → 16" **solo dopo una parola chiave** ("dente", "elemento", "sul", "il"…), altrimenti "sei mesi" diventerebbe un numero;
   - "primo/secondo… quadrante", "quadrante due → Q2";
   - non toccare le profondità di sondaggio ("6 5 6") né i valori numerici già in cifre;
   - ambiguità reali ("il due tre": 23 o "2, 3"?) → **segnalate in anteprima** e non corrette in silenzio.
3. **Glossario dentale** (sostituzioni prudenti di errori di riconoscimento frequenti, da raccogliere dall'uso reale con consenso): "air flow"/"airflow", "BOP", "scovolino", "clorexidina", "levigatura radicolare", "forcazione"…
4. Tutto con **anteprima e Annulla**, come "Sistema le note".

### 4.5 Perché non salvare l'audio (predefinito)

- **Minimizzazione** (GDPR art. 5.1.c): lo scopo è la nota scritta. L'audio contiene molto più del necessario: voce dell'igienista, del paziente, nomi pronunciati per sbaglio, altre persone in sala.
- La voce è un dato personale e, combinata col contesto clinico, aumenta la gravità di un'eventuale violazione. Un file audio non si "pulisce" come un testo, dove si possono togliere i nomi.
- **Spazio e affidabilità**: su iOS lo spazio può essere eliminato (best-effort) e i file audio pesano molto più del testo, anche per la sincronizzazione cifrata.
- **Eccezione ammessa**: un **buffer in memoria** (non su disco) dell'ultimo segmento, solo per un motore locale (Whisper) e solo per "riprova a trascrivere", cancellato a conferma, a cambio segmento o a fine seduta. Mai sincronizzato.

---

## 5. Comandi vocali a mani libere: valutazione onesta

| Idea | Fattibilità nel browser | Valutazione |
|---|---|---|
| Parola di attivazione ("Ehi Agenda") | Richiede ascolto continuo con un rilevatore locale. Picovoice Porcupine (WASM) ha chiuso il piano gratuito il 30/06/2026, con chiavi disattivate e "no non-commercial tier planned" [incerto: email Picovoice riportata sul forum Home Assistant]. Alternative open (openWakeWord) non hanno un porting web maturo [incerto]. | **No** in fase 1. |
| Ascolto continuo con comandi ("nuovo appunto", "stop") | Desktop Chrome: possibile con Web Speech locale + `phrases`. iPhone PWA: microfono sospeso in background o a schermo bloccato, permesso richiesto di nuovo in standalone, nessun riconoscimento locale nel browser. Vosk con grammatica ristretta (48 MB) è tecnicamente l'opzione più adatta, ma il pacchetto è fermo dal 2022. | Solo **esperimento desktop**. |
| Ablatore e aspirazione accesi | Falsi positivi e negativi probabili. Il rischio peggiore è un comando eseguito per sbaglio ("elimina"). | Comandi solo **non distruttivi** e solo a strumenti fermi. |
| Batteria | Ascolto continuo con un modello in WASM o WebGPU consuma molto. Web Speech di sistema consuma meno. | Contro l'ascolto continuo. |

**Alternative concrete per guanti e igiene**: dettare a strumenti fermi e con i guanti tolti (fine fase), barriera monouso sul telefono, pedale Bluetooth come "tocca per parlare" (solo con motori Web Speech, da provare), pulsanti molto grandi utilizzabili anche con le nocche (già impostati nella schermata poltrona).

---

## 6. Opzione commerciale futura (se cadesse il vincolo "zero servizi")

1. **App nativa sottile** (es. Capacitor) attorno alla PWA: su iOS **SpeechAnalyzer** (sul dispositivo, italiano, iOS 26+), su Android `SpeechRecognizer` sul dispositivo. **Nessun costo al minuto e audio che non esce dal telefono**: è la soluzione migliore per la privacy. Costa un account Apple Developer (99 $/anno), la revisione App Store e la manutenzione di due codici nativi minimi.
2. **Cloud UE** solo per "ritrascrivi meglio" su richiesta: Mistral Voxtral (azienda UE, 0,003 $/min batch) o Deepgram con endpoint UE (0,0048 $/min; BAA solo Enterprise). Richiede DPA art. 28, valutazione art. 9 e DPIA, informativa aggiornata e **eccezione esplicita alla CSP** (`connect-src`). Si rompe il modello "il server non vede i dati".
3. **Self-hosting** di Voxtral Realtime (pesi aperti Apache 2.0, 4B) o Whisper large-v3-turbo su un PC dello studio: zero costo a consumo, audio dentro lo studio, ma serve un PC con GPU acceso. Verrebbe raggiunto in rete locale, con i problemi di contenuto misto HTTPS→HTTP.

---

## 7. Piano per fasi

| Fase | Contenuto | Stima indicativa | Uscita |
|---|---|---|---|
| **F0 – correzioni** | `tidyDictation` contestuale + test con "punto di contatto" e "punti di sanguinamento"; controllo `'processLocally' in prototype`; caso Android separato da Safari (testi e apertura della tastiera); testo iOS condizionale con verifica in modalità aereo; flush dei risultati finali dopo `stop()` prima di `navigate`. | 1–2 giorni | PR piccola con test |
| **F1 – appunti** | Tabella `chairDrafts`; interfaccia Nuovo appunto / Pausa / Riprendi / Modifica / Ridetta / Elimina / Riordina; adattatori di motore (`WebSpeechLocal`, `SafariOnline`, `Keyboard`) con la stessa interfaccia (`start`, `stop`, `onFinal`, `onInterim`); "Componi la nota" con anteprima. | 4–6 giorni | Flusso completo su iPhone, Android e desktop |
| **F2 – post-processing** | Normalizzatore FDI (dal prototipo), glossario, ambiguità segnalate, `phrases` su Chrome desktop. | 2–3 giorni | Test unitari su frasi sintetiche |
| **F3 – misure** | Protocollo §8 su 2–3 telefoni reali; decisione con i dati. | 1–2 giorni + tempo in studio | Tabella WER reale |
| **F4 – esperimento Whisper (opzionale)** | Transformers.js 4.x + whisper-small quantizzato, ospitato sulla stessa origine, WebGPU con WASM come riserva, solo "ritrascrivi segmento"; cattura PCM con AudioWorklet; COOP/COEP tramite il nostro SW o Cloudflare Pages. Interruttore sperimentale, prima solo desktop. | 3–5 giorni | Sì/No basato su latenza, RAM e WER |
| **F5 – (fuori dal vincolo zero)** | App nativa o cloud UE, solo con decisione esplicita del titolare. | — | — |

---

## 8. Protocollo di misura (solo dati sintetici)

- Lista di 50–100 **frasi cliniche inventate** ("tasca di sei millimetri sul trentasei distale", "punto di contatto aperto tra trentasei e trentasette", "due punti di sanguinamento nel secondo quadrante", "consigliato scovolino rosso"…), **senza alcun dato di pazienti**.
- Registrazione **dal vivo** dell'igienista, a riunito spento e poi con ablatore e aspirazione accesi **senza paziente**.
- Per ogni motore: WER, errori sui numeri dei denti (precisione FDI), latenza, funzionamento in modalità aereo (prova pratica che il riconoscimento è sul dispositivo).
- Nessun audio conservato oltre la sessione di prova. I risultati si salvano solo come testo e numeri.

---

## 9. Rischi

| Rischio | Probabilità | Impatto | Mitigazione |
|---|---|---|---|
| L'igienista crede che la dettatura da tastiera sia sempre sul telefono, mentre passa da Apple o Google | Media | Alto (art. 9) | Testi condizionali, verifica guidata in modalità aereo, documentazione nell'informativa |
| Errore su un numero di dente (16 ↔ 26, 36 ↔ 46) non notato | Media | Alto (clinico) | Numeri FDI evidenziati nell'anteprima, ambiguità segnalate, approvazione obbligatoria |
| `tidyDictation` o glossario rovinano il testo | Alta oggi | Medio | F0 + anteprima + `rawText` conservato fino all'approvazione |
| iOS cambia il comportamento della dettatura o dei permessi a ogni versione | Alta | Medio | Test su ogni versione di iOS; la tastiera come strada principale riduce la dipendenza |
| Modello Whisper eliminato dallo spazio iOS o crash per memoria | Alta su iPhone | Medio | Solo sperimentale, riscaricabile, desktop prima |
| Comando vocale eseguito per errore col rumore | Media | Medio | Niente comandi distruttivi a voce |
| Nome del paziente detto ad alta voce e finito nel testo (o ad Apple con Safari online) | Media | Alto | Avviso già presente, post-processing che segnala nomi della rubrica nel testo (idea da valutare) |
| Disattivazione di un'API o di un piano gratuito (Picovoice docet) | Media | Basso-medio | Solo componenti open o API di piattaforma |

---

## 10. Fonti (consultate il 21/12/2026; tra parentesi la data della copia letta, se diversa)

- Chromium blink-dev, Intent to Ship On-device Web Speech API — https://groups.google.com/a/chromium.org/g/blink-dev/c/VNOok2dbmHM (copia 24/10/2026)
- Chromium blink-dev, Intent to Ship On-Device Recognition Quality (Android/ChromeOS non supportati) — https://groups.google.com/a/chromium.org/g/blink-dev/c/P8P-x7AnC6I (copia 26/10/2026)
- Chromium blink-dev, Intent to Ship contextual biasing — https://groups.google.com/a/chromium.org/g/blink-dev/c/FAoeEf5hcTg
- Chrome AI dev preview, on-device Web Speech (SODA, ChromeOS disattivato) — https://groups.google.com/a/chromium.org/g/chrome-ai-dev-preview-discuss/c/Rlyc2uAsFCY
- Mozilla dev-platform, Intent to ship SpeechRecognition on device (Firefox 161) — https://groups.google.com/a/mozilla.org/g/dev-platform/c/6f4l8P9hO6o (copia 26/10/2026)
- caniuse, SpeechRecognition processLocally — https://caniuse.com/mdn-api_speechrecognition_processlocally
- MDN, processLocally — https://developer.mozilla.org/docs/Web/API/SpeechRecognition/processLocally
- MDN, phrases — https://developer.mozilla.org/docs/Web/API/SpeechRecognition/phrases
- MDN, available()/install() — https://developer.mozilla.org/docs/Web/API/SpeechRecognition/available_static , https://developer.mozilla.org/docs/Web/API/SpeechRecognition/install_static
- Apple, Siri, Dictation & Privacy (datata 14/12/2026) — https://apple.com/legal/privacy/data/en/ask-siri-dictation
- Apple, Models that support dictation on device — https://support.apple.com/gu-in/guide/iphone/aside/iphd22c7edd5/15.0/ios/15.0
- Apple Developer, requiresOnDeviceRecognition — https://developer.apple.com/documentation/speech/sfspeechrecognitionrequest/requiresonDevicerecognition
- Apple, Safari 26 Release Notes (WebGPU, MediaRecorder PCM/ALAC, dettatura) — https://developer.apple.com/documentation/safari-release-notes/safari-26-release-notes
- WebKit, News from WWDC26 (Safari 27) — https://webkit.org/blog/17967/news-from-wwdc26-webkit-in-saf
- WebKit, Safari 18.4 (Wake Lock nelle web app sulla Home) — https://webkit.org/?p=16574
- WebKit, Updates to Storage Policy — https://webkit.org/?p=14403
- WebKit Bugzilla 215884 (permessi getUserMedia in standalone) — https://bugs.webkit.org/show_bug.cgi?id=215884
- Apple Developer Forums, MediaRecorder in PWA iOS — https://developer.apple.com/forums/thread/797987 [non ufficiale]
- WebKit/Documentation issue 120 (interimResults/on-device in Safari) — https://github.com/WebKit/Documentation/issues/120 [non ufficiale]
- addpipe, A Quick Look at Apple's SpeechAnalyzer API (ago 2026) — https://blog.addpipe.com/apple-speechanalyzer-api/ [secondaria]
- Google, Gboard advanced voice typing (Pixel 6+, italiano, sul dispositivo) — https://support.google.com/gboard/answer/11197787?hl=en
- Google, Learn how Gboard gets better — https://support.google.com/gboard/answer/12373137?hl=en (copia 30/11/2026)
- whisper.cpp, modelli e memoria — https://github.com/ggml-org/whisper.cpp , https://github.com/ggml-org/whisper.cpp/blob/master/models/README.md
- OpenAI Whisper model card — https://github.com/openai/whisper/blob/main/model-card.md
- Radford et al., Robust Speech Recognition via Large-Scale Weak Supervision (tabelle WER CV9/MLS italiano) — https://arxiv.org/pdf/2212.04356
- Ital-IA 2025, Whisper Tiny/Base vs Vosk in italiano — https://ceur-ws.org/Vol-4121/Ital-IA_2025_paper_33.pdf
- Hugging Face, Transformers.js v4 — https://huggingface.co/blog/transformersjs-v4 ; guida WebGPU — https://huggingface.co/docs/transformers.js/en/guides/webgpu
- npm (verificato da terminale): `@huggingface/transformers` 4.3.2 (25/11/2026, `transformers.web.min.js` 456 KB, 128 KB gzip); `onnxruntime-web` 1.31.1 (12/11/2026; wasm 14,8 MB / 3,8 MB gzip, variante JSEP/WebGPU 29,5 MB / 6,9 MB gzip); `vosk-browser` 0.0.8 (fermo al 2022); `sherpa-onnx` 2.0.4 (09/12/2026)
- Alphacephei, modelli Vosk — https://alphacephei.com/vosk/models
- Moonshine — https://github.com/usefulsensors/moonshine ; Flavors of Moonshine — https://arxiv.org/html/2509.02523v1
- GitHub Pages limits — https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits ; richiesta COOP/COEP — https://github.com/orgs/community/discussions/13309
- coi-serviceworker — https://www.github.com/gzuidhof/coi-serviceworker
- Prezzi: Google STT https://cloud.google.com/speech-to-text/pricing ; Azure https://azure.microsoft.com/en-us/pricing/details/speech/ ; AWS https://aws.amazon.com/transcribe/pricing/ ; OpenAI https://developers.openai.com/api/docs/pricing ; Deepgram https://deepgram.com/pricing ; AssemblyAI https://www.assemblyai.com/pricing ; Speechmatics https://www.speechmatics.com/pricing ; Mistral https://mistral.ai/news/voxtral-transcribe-2 , https://docs.mistral.ai/en/studio-api/audio/overview ; Voxtral Transcribe 3 (secondaria) https://letsdatascience.com/news/mistral-details-voxtral-transcribe-3-speech-models-and-bench-9d2dca7e
- Picovoice, fine del piano gratuito (forum Home Assistant, 04/06/2026) — https://community.home-assistant.io/t/fyi-picovoice-confirmed-free-tier-accesskeys-will-stop-working-after-june-30-2026/1012744 [non ufficiale]

**Non verificabile oggi da qui**: huggingface.co e l'API GitHub per repository diversi da quello del progetto sono bloccati dal proxy del container. Le dimensioni dei modelli ONNX di Whisper su HF non sono state misurate direttamente. Nessuna prova su dispositivi fisici (iPhone/Android) è stata possibile: tutto ciò che è segnato [incerto] va provato sul telefono dell'igienista.

**Esperimenti eseguiti** (`esperimenti/`): `tidy.mjs` (bug di `tidyDictation` su frasi dentali), `fdi.mjs` (prototipo normalizzazione FDI, 11/12 corretti), prova in node sulla proprietà `processLocally` aggiunta come semplice proprietà JS.
