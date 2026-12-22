# Laboratorio Nordic Clinical

[Direzione](../DESIGN.md) · [Decisioni](decisions.md) · [Metodo di lavoro](workflow.md) · [Checklist](review-checklist.md) · [Riferimenti](references/README.md)

Apri la radice del repository che contiene questo laboratorio in una nuova sessione Codex o Claude Code. Controlla che l’agente riconosca la skill di progetto `nordic-clinical`. Le istruzioni in [AGENTS.md](../AGENTS.md) e [CLAUDE.md](../CLAUDE.md) rimandano allo stesso metodo anche quando la skill non è disponibile.

[In poltrona · revisione, ergonomia e consegna](chair-refinement.md)

## Avvio

Dalla radice del progetto usa npm e Node.js 22 aggiornato (almeno 22.22.2) o 24.15+. Su una copia nuova ripristina le dipendenze del lockfile con `npm ci`. Se sono già presenti, basta eseguire il comando seguente.

```sh
npm run design:dev
```

Apri [il laboratorio](http://127.0.0.1:5184/). I pulsanti in alto limitano la larghezza dei campioni a 390, 820 o 1440 px, sempre entro lo spazio disponibile. La barra del laboratorio rimane a larghezza finestra. Per simulare l’intera finestra usa i profili Playwright. Copia l’indirizzo per condividere la configurazione con chi ha una copia locale attiva.

| Sezione | Esperimento |
| --- | --- |
| [Tipografia](http://127.0.0.1:5184/?section=type&theme=light&device=desktop) | Confronta accenti, orari, testo e importi. I pulsanti 14/16/18 px cambiano il paragrafo. Intestazioni e comandi del laboratorio usano il carattere di sistema. |
| [Colori](http://127.0.0.1:5184/?section=color&theme=dark&device=tablet) | Alterna i temi e osserva le coppie per azioni e avvisi. |
| [Spazi e superfici](http://127.0.0.1:5184/?section=space&theme=light&device=desktop) | Confronta in scala reale misure, raggi e piani. |
| [Componenti](http://127.0.0.1:5184/?section=components&theme=dark&device=mobile) | Seleziona uno studio, modifica un promemoria fittizio, spunta e ripristina il modulo. Al cambio di sezione si perdono le prove. |
| [In poltrona](http://127.0.0.1:5184/?poltrona=p0) | [Diario di seduta, revisione e trasferimento simulato](chair.md) |
| [Pazienti](http://127.0.0.1:5184/?pazienti) | [Cartella clinica, prove e confronto con Alba](patients.md) |
| [Agenda](http://127.0.0.1:5184/?agenda) | [Prova di calendario e gestione appuntamenti](agenda.md) |
| [Oggi A, B e C](http://127.0.0.1:5184/?oggi=compare) | [Confronta le tre proposte](oggi.md) con lo stesso [giorno di prova](playground/oggi/day.ts). |

I campioni utilizzano [esempi locali](playground/specimens.ts). Non inserire dati reali. I [quattro caratteri variabili](playground/fonts/README.md) sono inclusi con le licenze. La famiglia primaria approvata è Source Sans 3.

## Isolamento e build

- `npm run design:check` controlla TypeScript, comprese le prove visive.
- `npm run design:build` controlla i tipi e compila solo il laboratorio in `dist-playground/`. `npm run design:preview` serve questa build su 127.0.0.1, porta 5185. Arresta questa anteprima prima delle prove automatiche.
- [La configurazione separata](../vite.playground.config.ts) limita gli import al laboratorio e alle dipendenze. Non legge i file .env dell’app, non include public, non registra la PWA e non inizializza il database o servizi esterni. Usa solo dati inventati e componenti di presentazione. Il laboratorio non richiede chiavi.
- La build normale, `npm run build`, continua a produrre la PWA in `dist/`. Non importare file del laboratorio nel codice di produzione. Le immagini di riferimento e di revisione rimangono fuori da entrambe le build.

## Verifica riproducibile

Su macOS serve Google Chrome installato. Su Linux usa il Chromium della versione Playwright del lockfile (`npx playwright install --with-deps chromium` su un runner dedicato). I comandi seguenti usano una shell POSIX. Avviano e fermano un server autonomo su 5185.

```sh
npm run visual:preview
VISUAL_FULL=1 npm run visual:preview
npm run visual:report
```

Il primo comando esegue 30 prove. Il secondo è l’alternativa estesa da 70 prove. Per un solo caso usa per esempio `npm run visual:preview -- --project=desktop-dark --grep type`. Il report HTML e le anteprime locali sono temporanei. Copia gli scatti che vuoi conservare prima di una nuova esecuzione.

| Profilo | Viewport CSS | Esecuzione |
| --- | --- | --- |
| mobile | 390 × 844 | standard |
| tablet | 820 × 1180 | standard |
| desktop | 1440 × 960 | standard |
| mobile-small | 320 × 720 | estesa |
| mobile-large | 430 × 932 | estesa |
| tablet-landscape | 1180 × 820 | estesa |
| desktop-laptop | 1280 × 800 | estesa |

Ogni profilo usa i suffissi `-light` e `-dark`. Per ciascuno, quattro immagini a pagina intera e una prova di interazione. Apri i PNG in `design-artifacts/preview/<profilo>-<tema>/` e applica la [checklist](review-checklist.md). I test verificano anche le famiglie che disegnano i glifi tramite Chrome DevTools Protocol, l’assenza di overflow e le parole spezzate nella navigazione. Le richieste sono limitate a GET locali e i WebSocket sono bloccati. Data italiana fissa, fuso Europe/Rome, ritaglio in pixel CSS e movimento ridotto.

## Approvazione delle baseline

1. Il [workflow manuale](../.github/workflows/design-visual.yml) ha soltanto accesso in lettura al repository. Una volta disponibile sul ramo predefinito, scegli `preview` in Actions oppure usa un ambiente equivalente Ubuntu 24.04 con Chromium del lockfile. Recupera gli artefatti entro sette giorni. I PNG del Mac servono per la revisione locale.
2. Verifica gli scatti con dati inventati, indica commit, profilo, tema e stato, chiedi approvazione umana per le immagini specifiche. Se lo scatto contiene un errore, correggi il campione e ripeti la revisione.
3. Solo dopo l’approvazione, una persona copia manualmente i singoli PNG da `preview/<profilo>-<tema>/<sezione>.png` dell’artefatto Linux a `design/visual/baselines/chromium-linux/<profilo>-<tema>/<sezione>.png`. Mantieni i nomi `type`, `color`, `space`, `components` e registra l’approvazione con la modifica.
4. Su Linux esegui `npm run visual:test` oppure `VISUAL_FULL=1 npm run visual:test` se sono approvati tutti i profili. In CI scegli `compare`. Il controllo fallisce per riferimenti assenti o differenze oltre la soglia configurata. Apri il report e confronta le immagini. Nessuna baseline è inclusa all’avvio.

Non usare opzioni di aggiornamento automatico. Il confronto non si esegue su macOS ed è distinto dall’acquisizione delle anteprime. La configurazione non cambia i test funzionali dell’app.
