# Cloud per la sincronizzazione (Supabase, UE)

Il cloud conserva solo dati **già cifrati sul telefono**. Il server vede: account,
nome della tabella, id, data di modifica, se un record è cancellato. Non vede nomi,
note, date degli appuntamenti né foto leggibili.

## Da fare una volta (Mario), circa 10 minuti

(Le migrazioni del progetto già in uso le applica GitHub: `docs/database/PIPELINE.md`. I passi con il
SQL Editor servono solo per un progetto nuovo.)

1. Su <https://supabase.com> crea un progetto, regione **Central EU (Frankfurt)**.
   Il piano gratuito va bene per provare (si mette in pausa dopo una settimana senza
   uso); per l'uso vero conviene Pro, che ha anche i backup giornalieri.
2. **SQL Editor** › New query › incolla ed esegui, uno alla volta e in quest'ordine:
   `migrations/0001_sync_cifrata.sql`, `0002_condivisione_gdpr.sql`,
   `0003_link_scheda.sql`, `0004_link_aperture_pin.sql`, `0007_note_ai.sql`,
   `0008_fix_sync_rev.sql`, `0009_lavoro.sql` (la 0007 serve per le note della tua AI; la 0008 corregge la
   prima sincronizzazione su progetti creati prima del 15/12/2026; la 0009 fa sincronizzare
   compensi, ECM, scadenze e documenti, e vale anche per le tabelle future).
   Poi `0010`…`0014` e `0016_permessi_espliciti.sql`, che va dopo la 0005 e la 0010: scrive per esteso
   i permessi, perché Supabase ha cambiato quelli predefiniti (dettagli in `docs/sicurezza/VERIFICA-ACCESSI.md`).
   (`0005` e `0006` riguardano la notifica del mattino ad app chiusa, vedi sotto; ma la `0005` va eseguita
   comunque, prima della `0016`, che senza la sua tabella fallisce e viene annullata.)
3. **Authentication › Users › Add user › Create new user**: email e password
   (almeno 12 caratteri, diversa dalla frase segreta), spunta **Auto Confirm User**.
   Così non serve nessuna email di conferma.
4. **Authentication › Sign In / Providers**: disattiva **Allow new users to sign up**.
   Da qui in poi nessun altro può creare account sul tuo progetto.
5. **Authentication › Multi-Factor**: controlla che **TOTP** sia attivo (lo è di default).
6. **Project Settings › API** (o *API Keys*): copia **Project URL** e la chiave
   **anon / publishable** e mandale nel thread. Mai la `service_role` né la password
   del database.
7. **Legale**: accetta il DPA di Supabase (Organization settings › Legal Documents).

Poi, su ogni dispositivo (telefono, iPad, computer):

- **Il primo** (quello che ha già i dati): Altro › Impostazioni › *Telefono, iPad e
  computer* › **Attiva la sincronizzazione** › accedi con email e password › inquadra
  il codice QR con un'app di autenticazione (Password di iPhone, Google Authenticator…)
  e scrivi il codice a 6 cifre.
- **Gli altri**: apri l'app (sul computer: Chrome/Edge › *Installa app*, oppure Safari ›
  *Aggiungi al Dock*; su iPad: Condividi › *Aggiungi alla schermata Home*), scegli
  **«Uso già l'app su un altro dispositivo»**, accedi con email, password e codice,
  poi scrivi la frase segreta del primo dispositivo. Scarica tutto da solo.

## Collegare l'app

Le due voci vanno in `.env.production` nella radice del repo (sono pubbliche: la
protezione sono le regole RLS e la cifratura lato client):

```
VITE_SUPABASE_URL=https://<progetto>.supabase.co
VITE_SUPABASE_ANON_KEY=<chiave anon>
VITE_VAPID_PUBLIC_KEY=<chiave pubblica VAPID, vedi «Notifica del mattino»>
```

La build aggiunge da sola l'indirizzo alla Content-Security-Policy (`connect-src`).
Senza queste voci l'app funziona come prima, solo sul dispositivo.

## Come funziona

- Primo telefono: Impostazioni › Più telefoni › Attiva. Crea l'account, attiva il
  codice a 6 cifre (app di autenticazione), poi carica cassaforte e dati.
- Secondo telefono: al primo avvio «Uso già l'app su un altro telefono», accesso con
  email + codice, poi la **frase segreta** dell'altro telefono. Scarica tutto.
- Conflitti: vince la modifica più recente (anche lato server, con un trigger).
  Le cancellazioni viaggiano come «lapidi».
- Cambio della frase segreta su un telefono: arriva anche sugli altri.
- Le regole RLS chiedono proprietario = utente **e** secondo fattore (`aal2`).

## Link cifrato della scheda

Da *Condividi la scheda* (con la sincronizzazione attiva) si può mandare un link al
posto del PDF. Il PDF è cifrato sul telefono con una chiave nuova per ogni link, che
sta solo dopo il `#` dell'indirizzo: il server non la riceve mai. Il link scade dopo
7 giorni (massimo 30, imposto dal database), si può revocare e il registro mostra
quante volte è stato aperto. Chi lo riceve non ha bisogno di account.

Ogni link si apre al massimo 5 volte (si può scegliere 1, 3, 5 o 10). Si può anche
aggiungere un **PIN di 6 cifre** da dire a voce o per telefono, mai nello stesso
messaggio del link: senza PIN la scheda non si decifra, e dopo 5 PIN sbagliati il
link si revoca da solo (migrazione `0004_link_aperture_pin.sql`).

## Notifica del mattino anche ad app chiusa (iPhone)

Su iPhone una web app chiusa non può svegliarsi da sola: la notifica del mattino
deve arrivare da un server. Il telefono registra sul cloud solo il proprio
indirizzo push, l'ora del mattino, il fuso orario e i giorni della settimana in
cui lavori (presi dagli studi). Il testo è sempre lo stesso, «Buongiorno · Il
giornale di oggi è pronto»: nessun nome, nessun orario di appuntamento.

### Da fare una volta (Mario), dopo i passi sopra

1. **Chiavi VAPID** (servono a firmare le notifiche). Su un computer con Node:
   `npx web-push generate-vapid-keys`. Escono una *Public Key* e una *Private Key*.
   La privata non va mai nel repo né in chat.
2. La `0005_notifica_mattino.sql` la applica GitHub (progetto nuovo: **SQL Editor**).
3. **Edge Functions › Deploy a new function › Via editor**: nome
   `giornale-mattino`, incolla il contenuto di `functions/giornale-mattino/index.ts`,
   pubblica. Poi nei dettagli della funzione spegni **Verify JWT** (l'accesso è
   protetto dal segreto del passo 4).
4. **Edge Functions › Secrets**: aggiungi
   - `VAPID_PUBLIC_KEY` = chiave pubblica del passo 1
   - `VAPID_PRIVATE_KEY` = chiave privata del passo 1
   - `VAPID_SUBJECT` = `mailto:` seguito da un tuo indirizzo email
   - `CRON_SECRET` = una stringa lunga a caso (es. 40 caratteri da un gestore di password)
5. **Integrations › Vault** (o SQL Editor) salva due segreti per la sveglia:
   ```sql
   select vault.create_secret('https://<progetto>.supabase.co', 'agenda_url');
   select vault.create_secret('<lo stesso CRON_SECRET del passo 4>', 'agenda_cron_secret');
   ```
6. Attiva la `0006_cron_mattino.sql` (come: `docs/database/PIPELINE.md`; progetto nuovo: **SQL Editor**): ogni 5 minuti
   il database sveglia la funzione, che manda la notifica a chi tocca.
7. Nel repo, in `.env.production`, aggiungi `VITE_VAPID_PUBLIC_KEY=<chiave pubblica>`
   (è pubblica per natura) e fai ripartire la pubblicazione dell'app.

### Sul telefono

- iPhone: iOS 16.4 o successivo, app **aggiunta alla schermata Home** e aperta da lì.
- Sincronizzazione attiva (Impostazioni › Più telefoni) e accesso al cloud fatto.
- Impostazioni › Notifiche › **Buongiorno anche ad app chiusa**. Ogni telefono va
  attivato a parte. Cambiando l'ora del mattino o gli studi, il cloud si aggiorna
  da solo alla prossima apertura dell'app.

### Come controllare

- **Integrations › Cron › Jobs**: `giornale-mattino` deve girare ogni 5 minuti.
- **Edge Functions › giornale-mattino › Logs**: ogni chiamata risponde con
  `{ due, sent, gone, failed }`. `gone` = telefoni che hanno tolto il permesso
  (vengono cancellati da soli).
- La notifica parte entro 5 minuti dall'ora scelta; se il telefono è spento
  arriva quando si riaccende (fino a 3 ore dopo, poi si salta il giorno).
