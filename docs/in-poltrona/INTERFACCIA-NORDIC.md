# In poltrona: interfaccia Nordic Clinical sui motori delle Fasi 1, 2 e 3

La schermata è `src/pages/Chair.tsx` con i pezzi in `src/pages/chair/`. Il disegno viene dal laboratorio di Codex
(`design/playground/chair` su `codex/oggi-concepts`), la logica dai motori in `src/domain/chair/`.

## Che cosa cambia per chi la usa

- **Gli appunti non sono più la cartella.** Prima la nota si scriveva da sola in `Visit.notes`. Ora gli appunti vivono
  cifrati a parte e in cartella entra la nota quando si tocca "Approvo la nota". Backup e sincronizzazione ne
  portano una copia cifrata, separata dalla cartella (`BOZZE-PROTETTE.md`). L'uscita e la ripresa lo dicono.
- Il sondaggio parodontale completo continua a salvarsi da solo nella visita, come prima.
- Placca, sanguinamento, richiamo e "prossima volta" si scrivono in cartella solo se confermati in revisione.
- "Fine seduta, rivedo la nota dopo" segna l'appuntamento come fatto e tiene la seduta in pausa.
- Al posto di "Sistema le note" c'è la revisione. "Sistema le note" resta nella scheda della visita.

## Chi fa che cosa

| Parte | Motore usato |
| --- | --- |
| Diario, correzioni, annulla, pausa, chiusura | `ChairSessionManager` |
| Voce | `useDictation` con `beginDictationSync` e `deliverDictation` |
| Bozza, ambiguità, approvazione, rettifica | `ChairComposer` |
| Documenti | `composer.outputs` |

La schermata aggiunge solo ordine di lettura e messaggi. Due richieste sono sue: verificare anche le frasi interrotte e
le incertezze dette a voce prima di approvare, e chiedere di nuovo la conferma se un dato confermato cambia valore.

Visita e seduta nascono al primo appunto o alla prima misura: aprire e uscire non lascia nulla.

## Appunti "Solo personale"

Hanno un blocco separato nel diario e in revisione, e una scheda propria nei documenti, senza copia né condivisione. Non
entrano mai in `Visit`. La guardia sugli import (`CHAIR_UI_FILES` in `testing/importGuard.ts`) elenca gli unici file di
interfaccia che possono leggere la seduta.

## Differenze dal laboratorio

Non ci sono, perché mancano i motori o perché sono in un'altra PR: trasferimento al PC (PR 52), stampa, formato
discorsivo, allegati, cronometro. La categoria dell'appunto è "Nota clinica" o "Solo personale": la sezione la propone il
motore e si corregge in revisione. In più rispetto al laboratorio: sondaggio completo, testi non salvati con "Salva qui",
note già in cartella da aggiungere o sostituire, rettifica con motivo dopo la chiusura.

## Verificato in simulazione

Test con archivio cifrato vero su fake-indexeddb (`src/pages/Chair.test.tsx`, `src/pages/chair/review.test.ts`) e prove
Playwright in Chromium (`e2e/poltrona.spec.ts`, `e2e/blocco.spec.ts`), con dati inventati e riconoscitore vocale finto.

## Da provare su dispositivi veri

1. iPhone: "Scrivi" e "Detta" aprono la tastiera nello stesso tocco, e il microfono della tastiera scrive nell'appunto.
2. iPhone: dettatura di Safari con consenso, pausa voce, scarto, telefonata in arrivo durante la dettatura.
3. iPhone e Android: "Tieni premuto per dettare" con i guanti, e trascinando fuori dal pulsante.
4. Android Chrome: riconoscimento sul dispositivo e primo scaricamento dell'italiano.
5. App in background o schermo spento a metà frase, poi ripresa.
6. Lettura del sondaggio e dei pulsanti alla luce della lampada, su telefono e tablet.
