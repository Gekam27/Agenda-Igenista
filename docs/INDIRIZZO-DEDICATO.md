# Spostare l'app su un indirizzo tutto suo

Oggi l'app è su `gekam27.github.io/Agenda-Igenista/`. Il problema: il browser
tiene i dati (IndexedDB), le passkey di Face ID e il service worker **per
indirizzo** (`gekam27.github.io`), e quell'indirizzo è condiviso con ogni altro
sito GitHub Pages di Mario. Un altro sito lì sopra potrebbe leggere o cancellare
i dati cifrati dell'app. Con un indirizzo dedicato l'app è isolata.

La scelta consigliata è **Cloudflare Pages**: gratis, server in Europa e nel
mondo, pubblica da sola a ogni merge su `main`, legge il file `_headers` che la
build già produce (CSP, HSTS, niente incorniciamento). L'indirizzo gratuito
`agenda-igienista.pages.dev` è già un indirizzo dedicato: un dominio tuo
(es. `agendaigienista.it`, circa 10 €/anno) è facoltativo.

## Passi per Mario (circa 15 minuti)

### 1. Collegare il repository a Cloudflare

1. Crea un account gratuito su <https://dash.cloudflare.com/sign-up> (attiva
   la verifica in due passaggi: Profilo › Autenticazione).
2. Nel menu a sinistra: **Workers e Pages** › **Crea** › scheda **Pages** ›
   **Importa un repository Git** (*Connect to Git*).
3. Scegli GitHub, autorizza Cloudflare **solo** sul repository
   `Agenda-Igenista`, e selezionalo.
4. Impostazioni di build:
   - Nome progetto: `agenda-igienista` (diventa `agenda-igienista.pages.dev`)
   - Branch di produzione: `main`
   - Preset framework: **Nessuno** (o *Vite*)
   - Comando di build: `npm run build`
   - Cartella di output: `dist`
   - Variabili d'ambiente: `NODE_VERSION` = `22`
5. **Salva e pubblica**. Dopo 1-2 minuti l'app è su
   `https://agenda-igienista.pages.dev`.
6. Consigliato: Impostazioni del progetto › **Anteprime** (*Preview
   deployments*) › disattiva, così i branch di lavoro non finiscono online.

### 2. (Facoltativo) Dominio tuo

1. Compra il dominio (anche da Cloudflare: **Domini** › **Registra**).
2. Progetto Pages › **Domini personalizzati** › **Configura un dominio** ›
   scrivi `app.tuodominio.it` e segui le istruzioni (se il dominio è su
   Cloudflare, il DNS si imposta da solo).
3. Scegli UN indirizzo definitivo e usa sempre quello: ogni indirizzo ha i suoi
   dati separati.

### 3. Spostare i dati dal vecchio indirizzo (sul telefono)

I dati **non** passano da soli al nuovo indirizzo: sono sul telefono, legati
all'indirizzo vecchio.

1. Apri la vecchia app (`gekam27.github.io/...`) › Altro › Impostazioni ›
   **Fai il backup adesso** › salva il file `.agenda` (File / iCloud Drive).
2. Apri il nuovo indirizzo in Safari › Condividi › **Aggiungi alla schermata
   Home**. Apri l'app dalla Home.
3. Primo avvio › **Ho già un backup da un altro telefono** › scegli il file e
   la frase segreta di sempre.
4. Impostazioni › Sicurezza › **Attiva Face ID o impronta** (le passkey sono
   legate all'indirizzo: vanno riattivate).
5. Controlla che ci sia tutto, poi elimina dalla Home l'icona vecchia.

### 4. Spegnere la copia su GitHub Pages

Quando il punto 3 è fatto su tutti i telefoni:

1. GitHub › repository › **Settings** › **Pages** › *Unpublish site* (o
   Source: *None*).
2. Diciamo a Claude di togliere `.github/workflows/pages.yml`.

Fino ad allora le due copie convivono senza problemi: stessa app, dati separati.

## Note tecniche

- `vite.config.ts` usa `base: './'`, quindi la stessa build va bene alla radice
  di un dominio e in una sottocartella.
- `dist/_headers` è generato dalla build a partire dalla stessa CSP del
  `<meta>`: chi cambia la CSP la cambia in un solo posto (`vite.config.ts`).
- `frame-ancestors 'none'` funziona solo come intestazione HTTP: su GitHub Pages
  non è possibile, su Cloudflare sì.
- Le passkey usano come *rp id* il nome dell'host: su un indirizzo dedicato
  nessun altro sito può chiederle.
