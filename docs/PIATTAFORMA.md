# Piattaforma multi-utente: account, prova, abbonamenti, ambienti

Stato: **preparato nel codice, non ancora attivo**. Niente qui cambia l'app di oggi
finché Mario non esegue i passi in fondo, e sempre prima sull'ambiente di prova.

## Il percorso di una nuova cliente

1. **Si registra da sola** (email + password, verifica email). Il database crea da
   solo la sua *organizzazione* personale e una **prova gratuita di 30 giorni**, senza
   carta (trigger `on_auth_user_created`, migrazione 0010).
2. **Attiva il secondo fattore** (TOTP oggi; passkey/Face ID con il thread sicurezza)
   e crea la frase segreta: da qui in poi tutto come oggi, dati cifrati sul telefono.
3. Durante la prova l'app mostra i giorni rimasti (`my_account()`).
4. **Si abbona** quando vuole: l'app chiama `abbonamento-checkout`, Stripe mostra la
   pagina di pagamento. I giorni di prova rimasti non si perdono: il primo addebito
   arriva a fine prova.
5. Compila i **dati di fatturazione** (partita IVA o codice fiscale, indirizzo, codice
   destinatario o PEC): servono per la fattura elettronica che le emettiamo.
6. Ogni pagamento riuscito crea una **fattura da emettere** (`customer_invoices`); la
   emette l'invio automatico tramite il fornitore SdI scelto dal thread fiscale.
7. **Gestisce l'abbonamento** dal portale Stripe (`abbonamento-portale`): carta,
   cambio piano, ricevute, disdetta in un clic.

## Cosa succede se…

| Caso | Accesso (`org_access`) |
| --- | --- |
| In prova, prima della scadenza | completo |
| Prova finita senza abbonarsi | sola lettura |
| Abbonata, pagamento regolare | completo |
| Addebito non riuscito, Stripe riprova (past_due) | completo |
| Tentativi finiti (unpaid) | sola lettura, `read_only_since` per i promemoria |
| Disdetta | completo fino a fine periodo pagato, poi sola lettura |
| Account nati prima della piattaforma (già in uso prima degli abbonamenti) | piano **omaggio**, sempre completo |

Regola dei termini: per un mancato pagamento i dati **non si cancellano mai**: si può
sempre leggere ed esportare tutto. La sola lettura sarà applicata dalle regole del
database (passo successivo, insieme alla schermata dell'app), non ancora in 0010.

## Piani e prezzi (IVA inclusa)

Base 14,90 €/mese o 149 €/anno · Completo 24,90 €/mese o 249 €/anno · Fondatrici
149 €/anno (solo con `FONDATRICI_APERTE=1`). Ogni prezzo è un *Price* di Stripe il cui
id va nei segreti `STRIPE_PRICE_*`. Un prezzo sconosciuto ferma il webhook (meglio
che dare il piano sbagliato).

## Database (migrazioni 0010 e 0011)

- `organizations`, `memberships` (titolare, collaboratore, segreteria, commercialista)
- `subscriptions` (una per organizzazione, la scrive solo il server)
- `billing_profiles` (dati per la fattura, li scrive la titolare con secondo fattore)
- `customer_invoices` (fatture della piattaforma alle clienti)
- `platform_admins`, `stripe_events` (idempotenza del webhook)
- `records.org_id`: ogni record cifrato appartiene anche a un'organizzazione. Le regole
  di accesso ai record restano per proprietario: dividere i dati dentro uno studio
  richiede di condividere le chiavi di cifratura (lavoro del thread sicurezza).
- Pannello admin: `admin_overview()` (clienti, piani, stati, quanti record, ultima
  sincronizzazione), solo amministratori con secondo fattore, mai contenuti.

`org_access()` la usano solo server e database (0012); l'app legge il proprio
accesso da `my_account()`.

Prove: `npm run db:test` (serve un PostgreSQL locale; in CI parte da solo). Le prove
controllano anche che un utente non possa cambiarsi piano, entrare in altre
organizzazioni o vedere dati altrui.

## Ambienti

| Ambiente | Dove | Database | Build |
| --- | --- | --- | --- |
| Sviluppo | computer | nessuno o quello di prova | `npm run dev` |
| Prova (staging) | indirizzo separato (Cloudflare Pages, con il dominio) | secondo progetto Supabase, **solo dati finti** | `npm run build:prova` (legge `.env.prova`) |
| Produzione | https://gekam27.github.io/Agenda-Igenista/ (poi dominio proprio) | progetto di oggi (Francoforte) | `npm run build` |

- La build di prova si chiama "PROVA · Agenda Igienista" e **si ferma** se `.env.prova`
  punta al database di produzione.
- Il database cambia solo con le migrazioni numerate, applicate dal workflow GitHub
  **Database**, che prima fa le prove e poi applica (`docs/database/PIPELINE.md`). Mai a
  mano dalla dashboard.

## Cosa deve fare Mario (quando decide di partire)

Prima l'ambiente di prova, poi la produzione.

1. **Secondo progetto Supabase** "agenda-prova", regione Frankfurt. Mandare nel thread
   URL e chiave publishable (vanno in `.env.prova`).
2. **GitHub › Settings › Environments**: creare `produzione`, usabile solo dal ramo
   `main`, con il segreto `SUPABASE_DB_PASSWORD` e le variabili `SUPABASE_DB_HOST`
   (Supabase › Connect › *Session pooler*) e `SUPABASE_PROJECT_REF`.
3. Produzione, una volta: la riconciliazione, che registra le migrazioni già eseguite a
   mano dopo averne verificato gli effetti; poi il workflow applica le nuove.
   (La pipeline segue solo la produzione: il progetto di prova si aggiorna a mano.)
4. **Stripe** (account intestato alla società, quando c'è): creare i prodotti/prezzi,
   attivare il portale clienti (disdetta immediata a fine periodo, cambio piano), in
   *Billing › Revenue recovery* impostare "dopo i tentativi: segna come non pagato".
   Webhook verso `https://<progetto>.supabase.co/functions/v1/stripe-webhook` con gli
   eventi elencati in `supabase/functions/stripe-webhook/index.ts`.
5. **Segreti delle funzioni** (Supabase › Edge Functions › Secrets): `STRIPE_SECRET_KEY`,
   `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_BASE_MESE`, `…_BASE_ANNO`, `…_COMPLETO_MESE`,
   `…_COMPLETO_ANNO`, `…_FONDATRICI_ANNO`, `APP_ORIGINS` (indirizzi dell'app separati da
   virgola), `FONDATRICI_APERTE`. Pubblicare le funzioni `abbonamento-checkout`,
   `abbonamento-portale` (Verify JWT acceso) e `stripe-webhook` (Verify JWT spento).
6. Sul progetto di prova: aprire le iscrizioni (Allow new users to sign up) **solo
   insieme a** conferma email obbligatoria, CAPTCHA (Authentication › Attack Protection ›
   Cloudflare Turnstile) e limiti di richieste (Rate Limits). Senza, chiunque può creare
   account e prove in massa. In produzione solo dopo documenti legali e test di sicurezza.
7. Amministratori (`platform_admins`): solo account con passkey o chiave fisica e
   secondo fattore. Ogni uso del pannello andrà nel registro accessi (`access_log`, in
   arrivo con il modello di cifratura misto).

Sul progetto di prova si usano le chiavi **test** di Stripe (carta 4242 4242 4242 4242).

## Ancora da fare (prossime PR)

- Schermate: registrazione, benvenuto, giorni di prova, piani, abbonamento, dati di
  fatturazione, avviso sola lettura (con il thread grafica).
- Regole di sola lettura sui record (migrazione dedicata, dopo le schermate).
- Pannello di amministrazione nell'app (pagina visibile solo agli amministratori).
- Email transazionali (benvenuto, prova in scadenza, pagamento non riuscito) con un
  fornitore UE.
- Invio delle fatture alle clienti tramite il fornitore SdI (con il thread fiscale).
- Ruolo `commercialista`: con il modello misto (docs/sicurezza/MODELLO-CIFRATURA.md)
  non riceve mai la chiave clinica né accesso a `records`; ricordarlo quando le regole
  dei record passeranno da proprietario a organizzazione.
- Da decidere con il thread sicurezza: lettura di organizzazione/abbonamento già con
  aal1 (scelta attuale, per mostrare l'avviso prima del codice), recupero account,
  chiavi condivise per gli studi.
