# Collega l’agenda alla tua AI

Con questo collegamento la tua AI (per esempio **Claude Desktop** sul PC) può **leggere** la tua Agenda Igienista e lavorarci sopra: preparare la giornata di domani, dirti chi richiamare, riassumere la settimana, ripassare la storia di un paziente.

- Usa **il tuo abbonamento** all’AI: nessun costo in più, nessuna AI dentro l’app.
- **Ogni sera, da sola**, la tua AI può preparare la giornata di domani e scriverla **dentro l’app**: la trovi nel giornale come “Suggerito da Claude”, e puoi scartarla (vedi *Automatico ogni sera*).
- L’AI **non può cambiare né cancellare niente**: può solo aggiungere queste note suggerite.
- I dati restano **cifrati** sul PC. Li apri tu, con la tua frase segreta, da una pagina del browser. **La frase segreta non passa mai dall’AI.**
- L’AI **non vede mai i nomi**: ogni paziente diventa un codice, per esempio `P-7K2DX4M`. La legenda codice → nome la vedi solo tu, sul PC.

---

## Cosa ti serve

1. Il **PC** (Mac o Windows) con **Claude Desktop** installato e il tuo account Claude: <https://claude.ai/download>
2. L’app **Agenda Igienista** sul telefono, con almeno un **backup** esportato (file che finisce con `.agenda`).

## Installazione (una volta sola, 5 minuti)

1. **Scarica il file del collegamento** sul PC:
   <https://github.com/Gekam27/Agenda-Igenista/releases/download/mcp/agenda-igienista.mcpb>
2. **Fai doppio clic** sul file `agenda-igienista.mcpb`. Si apre Claude Desktop e ti mostra “Agenda Igienista”. Premi **Installa**.
   (Se il doppio clic non funziona: in Claude Desktop vai su *Impostazioni → Estensioni → Impostazioni avanzate → Installa estensione…* e scegli il file.)
3. Claude ti chiede due cose:
   - **Cartella dei backup**: la cartella del PC dove metterai i file `.agenda`. Va bene *Download*, ma è più comodo una cartella di iCloud Drive o Google Drive (vedi sotto).
   - **Richiudi dopo (minuti)**: dopo quanto tempo senza domande l’agenda si richiude da sola. 30 va bene.
4. Fatto. Controlla che “Agenda Igienista” sia **attiva** in *Impostazioni → Estensioni*.

## Automatico ogni sera (consigliato)

Così non devi fare niente: la sera Claude guarda la giornata e prepara domani, e la mattina trovi tutto nell’app.

**Serve:** la sincronizzazione attiva sul telefono (*Impostazioni › Sincronizzazione*), un abbonamento Claude Pro o superiore, e il PC acceso con Claude Desktop aperto all’ora scelta.

1. **Collega il PC (una volta sola).** In Claude scrivi “apri la mia agenda”. Si apre una pagina nel browser: inserisci email, password e codice a 6 cifre del cloud (gli stessi del telefono) e la frase segreta. Premi *Collega*.
2. **Fai ricordare la frase al PC.** In Claude Desktop: *Impostazioni › Estensioni › Agenda Igienista › Configura* e scrivi la frase segreta nel campo **Frase segreta (per l’automatico)**. Claude la conserva nel portachiavi del PC (Portachiavi su Mac, Gestione credenziali su Windows).
   Così chi usa il tuo PC con il tuo account può aprire l’agenda: proteggi il PC con una password. Se preferisci scriverla ogni volta, lascia il campo vuoto.
3. **Crea l’attività pianificata.** In Claude Desktop apri **Attività pianificate** (Scheduled tasks), *Nuova attività*:
   - quando: **ogni giorno alle 20:30** (o quando preferisci, dopo l’ultimo paziente);
   - attiva **Richiedi questo computer** (Require this computer): l’agenda vive sul PC;
   - testo dell’attività:
     > È fine giornata. Guarda com’è andata oggi e cosa c’è domani nella mia Agenda Igienista; per i pazienti di domani apri la scheda quando serve. Poi con scrivi_note_ai salva per domani una nota per ogni paziente (cosa preparare, avvertenze, cosa ricontrollare rispetto all’ultima volta, 2-4 righe) e un riepilogo breve e gentile. Se l’agenda è chiusa, fermati.
4. **Provala subito** con *Esegui adesso*. Poi apri l’app sul telefono, vai al giornale di domani: trovi la sezione **Suggerito da Claude**.

Le note sono solo suggerimenti: non cambiano schede, sedute o appuntamenti. Se ne scarti una, la sera dopo Claude non la ripropone. I nomi non vanno mai all’AI: Claude scrive con i codici e il PC li trasforma nei nomi prima di mandarli (cifrati) al telefono.

Anche senza attività pianificata puoi chiedere in qualsiasi momento “prepara domani nell’app” (o scegliere *Fine giornata* dal menu **+**).

## Senza sincronizzazione: porta il backup sul PC

In questo modo l’AI può solo leggere: per le note dentro l’app serve la sincronizzazione. Nelle impostazioni dell’estensione scegli la **Cartella dei backup**.

1. Sul telefono, nell’app: **Impostazioni → Fai il backup adesso**.
2. Salva il file nella cartella che hai scelto prima:
   - **Il modo più comodo**: sul telefono scegli *Salva su File* e mettilo in una cartella di **iCloud Drive** (iPhone + Mac) o **Google Drive** (installato anche sul PC). Arriva sul PC da solo.
   - Altrimenti: AirDrop, o mandalo a te stessa e salvalo nella cartella.
3. Non serve cancellare i vecchi: il collegamento usa sempre **il più recente**.

> Il backup è una fotografia: l’AI vede l’agenda com’era quando l’hai esportata. Se hai cambiato qualcosa dopo, esporta di nuovo.

## Come si usa

1. Apri Claude Desktop e scrivi, per esempio: **“Apri la mia agenda”**.
2. Si apre una pagina nel browser del PC: **scrivi lì la frase segreta** e premi *Sblocca*.
   (Se la pagina non si apre da sola, clicca il link che ti dà Claude.)
3. Torna su Claude e chiedi quello che vuoi. Qualche idea:
   - “Preparami la giornata di domani: cosa devo portare e a cosa stare attenta?”
   - “Chi devo richiamare questa settimana? Scrivimi i messaggi WhatsApp.”
   - “Fammi il riepilogo della settimana.”
   - “Come sta andando P-7K2DX4M? Confronta il sondaggio con quello prima.”
   - “Quali pazienti di mercoledì hanno allergie o prendono anticoagulanti?”
4. Nel menu **+** di Claude trovi anche tre domande pronte: *Prepara la giornata di domani*, *Riepilogo della settimana*, *Chi devo richiamare?*
5. Quando hai finito puoi dire “chiudi l’agenda”, oppure lasciare che si richiuda da sola.

**Non scrivere mai la frase segreta nella chat.** Va solo nella pagina del browser.

### I codici dei pazienti

Nella pagina del browser, dopo lo sblocco, c’è la **legenda dei codici**: `P-7K2DX4M → Rossi Mario`. Resta sul tuo PC.
Se a Claude scrivi un nome (“come sta Mario Rossi?”), la ricerca avviene sul PC e Claude riceve solo il codice. Il nome che hai scritto tu nella chat però l’ha letto: se vuoi la massima riservatezza, usa i codici.

---

## Privacy (da leggere)

- Quando chiedi qualcosa, i dati che servono per rispondere **vengono inviati al servizio della tua AI** (per Claude: Anthropic). Sono dati sanitari.
- Per questo all’AI **non arrivano mai** (non c’è un’opzione per cambiarlo): nome e cognome, data di nascita (solo l’età), dentista e ortodontista, codice fiscale, telefono, email, indirizzo, foto. Dalle **note libere** vengono tolti i nomi dei pazienti, numeri di telefono, email e codici fiscali.
- **Arrivano** invece le informazioni cliniche utili: allergie, anamnesi, indici, sondaggio, note delle sedute. Un filtro automatico non è perfetto: **non scrivere nelle note dati che identificano qualcuno** (nomi di familiari, indirizzi…).
- Nelle impostazioni privacy del tuo account AI **disattiva l’uso delle chat per addestrare i modelli**.
- Se i pazienti sono “dello studio” (lo studio è titolare dei dati), chiedi allo studio se va bene usare un’AI esterna per lavorarci, anche con i codici.
- Il file `.agenda` sul PC è cifrato: senza frase segreta o chiave di recupero non si apre. La chiave per aprirlo resta solo in memoria e si cancella quando l’agenda si richiude o chiudi Claude.

## Altre AI

- **Claude Desktop**: è il modo consigliato (installazione con un doppio clic, Node.js è già dentro Claude).
- **ChatGPT (app per PC)**: l’app accetta “server MCP” locali. Serve installare prima [Node.js](https://nodejs.org) (versione LTS, avanti-avanti-fine). Poi:
  1. Scarica il file del server: <https://github.com/Gekam27/Agenda-Igenista/releases/download/mcp/agenda-igienista-server.js> e mettilo in una cartella fissa (per esempio *Documenti*).
  2. In ChatGPT: *Impostazioni → MCP servers → Add server → STDIO*.
  3. Comando: `node`. Argomento: il percorso del file scaricato (per esempio `C:\Users\Nome\Documents\agenda-igienista-server.js` o `/Users/nome/Documents/agenda-igienista-server.js`).
  4. Variabile d’ambiente `AGENDA_BACKUP` = la cartella dei backup. Facoltativa: `AGENDA_BLOCCO_MINUTI` = `30`.
  5. Salva e riavvia ChatGPT. Le voci del menu possono cambiare nome con gli aggiornamenti di ChatGPT.
- **Altri programmi compatibili con MCP** (Cursor, VS Code, LM Studio, Claude Code…): stessa cosa, con Node.js e questa configurazione:

  ```json
  {
    "mcpServers": {
      "agenda-igienista": {
        "command": "node",
        "args": ["/percorso/agenda-igienista-server.js"],
        "env": { "AGENDA_BACKUP": "/percorso/della/cartella/dei/backup" }
      }
    }
  }
  ```

## Se qualcosa non va

| Problema | Cosa fare |
|---|---|
| Claude dice che non c’è nessun backup | Controlla che il file finisca con `.agenda` e sia proprio nella cartella scelta (non in una sottocartella). |
| “Frase segreta non corretta” | Usa la frase segreta che avevi **quando hai esportato** quel backup. In alternativa apri “Ho solo la chiave di recupero”. |
| “Troppi tentativi” | Aspetta il tempo indicato e riprova. |
| La pagina dice “Link scaduto” | L’agenda si è richiusa: chiedi di nuovo a Claude “apri la mia agenda”. |
| Claude non vede gli strumenti dell’agenda | *Impostazioni → Estensioni*: verifica che “Agenda Igienista” sia attiva, poi riavvia Claude Desktop. |

---

## Per chi sviluppa

- Codice in `mcp/src` (TypeScript). Riusa la crittografia e la logica dell’app (`src/data/crypto`, `src/domain`) senza copiarle: se cambia il formato del backup, i test qui se ne accorgono.
- `cloud.ts` collegamento alla sync cifrata (il PC scrive solo `aiNotes`) · `aiwrite.ts` regole delle note dell’AI · `server.ts` strumenti MCP · `session.ts` stato, blocco automatico e ricarica del backup più nuovo · `backup.ts` lettura e decifratura · `privacy.ts` codici e pulizia delle note · `views.ts` testi per l’AI · `unlock.ts` pagina di sblocco locale.
- Comandi (serve `npm ci` anche nella radice del repo, per i test):
  ```bash
  cd mcp && npm ci
  npm test            # crea un backup vero con il codice dell'app e lo legge
  npm run typecheck
  npm run pack        # crea dist/agenda-igienista.mcpb
  ```
- Il workflow `.github/workflows/mcp.yml` prova tutto a ogni PR e, su `main`, pubblica il file nella release `mcp` (link fisso qui sopra).
- Sicurezza della pagina di sblocco: solo `127.0.0.1`, porta casuale, gettone casuale nel link che cambia a ogni blocco, controllo di `Host` e `Origin`, CSP `default-src 'none'`, rallentamento dopo 3 tentativi sbagliati.
