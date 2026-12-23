# Migrazioni del database: come funziona la pipeline

Le migrazioni in `supabase/migrations` arrivano al database vero da GitHub Actions, con la CLI ufficiale di
Supabase. Niente copia e incolla nel SQL Editor, nessun computer acceso, nessun servizio a pagamento.
Che cosa fa ogni singola migrazione: `ANALISI-MIGRAZIONI.md`.

**Principio: nel dubbio si ferma.** Gli stati attesi non sono scritti a mano: a ogni esecuzione si avvia un
Supabase temporaneo, si eseguono davvero i file e si confronta il risultato con il database vero (tabelle,
colonne, regole RLS, permessi, funzioni, trigger, bucket). La password sta solo nell'ambiente GitHub
`produzione`: le PR non la vedono.

## Il percorso di una migrazione

1. **PR**: il lavoro `migrazioni` di `ci.yml` controlla i file, li prova su un database temporaneo (da zero,
   una seconda volta, come aggiornamento di `main`) ed esegue il collaudo degli incidenti.
2. **Merge su main**: `pages.yml` chiama `database.yml`, che ripete le prove senza segreti e poi applica.
3. **Prima di applicare**: storico coerente con i file, database vero uguale a quello previsto, permessi
   predefiniti giusti, dry-run che elenca *esattamente* le migrazioni previste.
4. **Dopo**: storico, struttura e permessi uguali al previsto, verifiche sui dati (`supabase/pipeline/verifiche`),
   nessuna riga persa.
5. Solo se tutto è andato bene si pubblica l'app.

Il risultato si legge nel riepilogo dell'esecuzione (Actions › Database). Repository e log sono pubblici: si
vedono nomi di tabelle e regole, mai righe, email o password.

## L'interruttore

Settings › Secrets and variables › Actions › **Variables** › `MIGRAZIONI_AUTOMATICHE`.

- `attive`: a ogni push su main si applicano le migrazioni mancanti, poi si pubblica l'app.
- qualsiasi altro valore, o assente: il database non viene toccato e l'app si pubblica come sempre.

A mano si può lanciare in ogni momento, solo da `main`: Actions › **Database** › Run workflow.

| Operazione | Scrive? | Che cosa fa |
| --- | --- | --- |
| `stato` | no | storico, migrazioni mancanti, differenze dal previsto |
| `riconcilia-prova` | no | dice quali migrazioni risultano già eseguite, con la prova |
| `riconcilia-registra` | solo lo storico | le segna come applicate, senza rieseguirle |
| `applica-prova` | no | tutti i controlli e il dry-run |
| `applica` | sì | applica le mancanti |

## Prima volta: riconciliazione

Le prime migrazioni sono state eseguite a mano, quindi lo storico di Supabase può essere vuoto. Finché lo è,
`applica` si rifiuta di partire.

1. `stato`: deve collegarsi e dire che serve la riconciliazione.
2. `riconcilia-prova`: leggere la tabella. `verificata` = i suoi effetti ci sono tutti; `superata` = i suoi effetti
   sono stati sostituiti da migrazioni successive verificate; `nessun effetto proprio` = non cambia niente rispetto
   alle precedenti; `non presente` = da applicare; `PARZIALE` = serve una persona.
3. Se è bloccata, l'elenco dice che cosa non torna. Non si registra niente finché il database non coincide **per
   intero** con la ricostruzione. Di solito si rimedia con una migrazione nuova o completando quella rimasta a metà.
4. `riconcilia-registra`, poi `applica-prova`, e solo dopo l'interruttore su `attive`.

Se una migrazione viene ancora eseguita a mano, `applica` si ferma ("già presenti"): si rifà la riconciliazione.

La **0006** è in `config.json` › `rinviate`, perché richiede i segreti nel Vault: non viene applicata da sola, ma se
nel database c'è già viene riconosciuta e registrata. Per attivarla: togliere la voce e aggiungere `0006` a
`fuoriOrdine`.

## Scrivere una migrazione nuova

- Nome `NNNN_nome_breve.sql`, numero successivo. Un file già su main non si modifica, non si rinomina, non si cancella.
- Niente `begin`/`commit`: ogni file è già una transazione. Si deve poter rieseguire (`if not exists`, `or replace`).
- Istruzioni distruttive (`drop table`, `drop column`, `delete`, cambio di tipo…) solo con la riga
  `-- DISTRUTTIVA: <motivo>`, e dopo una copia manuale (sotto).
- Se tocca i dati serve `supabase/pipeline/verifiche/NNNN.sql`: solo letture, una riga per ogni controllo fallito.
- L'app in uso sui telefoni può essere più vecchia del database: prima si aggiunge, e si toglie solo quando nessuna
  versione usa più il vecchio.
- `config.json`: `numeriRiservati` = numeri promessi a un'altra PR; `fuoriOrdine` = migrazioni che possono arrivare
  dopo una con numero più alto. Anche così passano solo se il risultato è identico all'ordine giusto.

In locale servono Docker e `psql`: `cd supabase/pipeline && npm ci --ignore-scripts`, poi
`node migrazioni.mjs prova --base origin/main` e `node collaudo.mjs`. Non toccano mai il database vero.

## Se qualcosa va storto

**Una migrazione fallisce.** È annullata per intero; quelle prima di lei nella stessa esecuzione restano. L'app
nuova non viene pubblicata. Il riepilogo dice quali sono state applicate davvero. Il file si
corregge con una PR che aggiunge il suo numero a `config.json` › `maiApplicate` (senza, il controllo non accetta
modifiche a un file già su main). Se in realtà era passata, `applica` se ne accorge e si blocca. Quando è
applicata, togliere la voce.

**Una migrazione riuscita ma sbagliata.** Non esiste "annulla": si scrive una migrazione nuova che corregge.
Non usare `migration repair --status reverted`: cambia lo storico, non il database.

**Tornare a una versione vecchia dell'app.** Si fa il *revert* della PR dell'app lasciando i file delle migrazioni.
Rilanciare una vecchia pubblicazione con l'interruttore acceso si blocca, perché il database è più avanti di quel
codice: in emergenza spegnere l'interruttore e poi rilanciare. Se si è alzato `min_protocol`, prima riabbassarlo
(vedi 0014).

**Connessione caduta, esecuzione annullata o tempo scaduto a metà.** Il server può finire da solo e registrare la
migrazione anche se GitHub si è fermato. Non toccare niente: aspettare qualche minuto e lanciare `stato`. Rilanciare
`applica` è sicuro, riparte dallo storico.

**"Il database è stato cambiato fuori dalle migrazioni".** Qualcuno ha modificato qualcosa dalla dashboard.
L'elenco dice che cosa: si rimette com'era, oppure si porta la modifica in una migrazione.

**Permessi predefiniti diversi.** Supabase ha cambiato i permessi che dà da sola alle tabelle nuove. Se quelli di
oggi non sono quelli con cui sono nate le tabelle, la pipeline si ferma: vanno riallineati a mano, dopo una verifica.

**Progetto in pausa.** Il piano gratuito mette in pausa i progetti inattivi: la connessione fallisce e niente viene
applicato. Riattivarlo dalla dashboard, aspettare che sia pronto, rilanciare.

**Password cambiata o finita in giro.** Supabase › Database › Reset database password, poi aggiornare il segreto
`SUPABASE_DB_PASSWORD` nell'ambiente `produzione`. L'app non la usa e continua a funzionare. Mai in chat o in un file.

**Certificato rifiutato.** `supabase-ca-2021.crt` è il certificato radice pubblico di Supabase (scade il
26/04/2031). Se lo cambiano, la connessione viene rifiutata: si aggiorna il file, non si toglie il controllo.

## Copie di sicurezza

Il piano gratuito **non ha backup automatici** (<https://supabase.com/docs/guides/platform/backups>), e la pipeline
non ne fa: una copia in un repository pubblico sarebbe un rischio. Prima di una migrazione distruttiva va fatta una
copia a mano sul proprio computer con `supabase db dump`: senza opzioni la struttura, con `--data-only` i dati.
Non comprende i file dello Storage (le foto cifrate).

## Un solo sistema di pubblicazione

L'integrazione GitHub di Supabase (Project Settings › Integrations) ha l'opzione **Deploy to production**, che applica
da sola le migrazioni a ogni push. Deve restare **spenta**: scriverebbe sullo stesso database nello stesso momento e
senza questi controlli. Da GitHub non si può verificare: va guardato nella dashboard prima di accendere l'interruttore.
Il vecchio `supabase/migra.sh` e la tabella `migrazioni_applicate` non si usano più.

## Limiti noti

- Una sola esecuzione alla volta: lo garantiscono la coda di GitHub (`database-produzione`) e un blocco sul database.
  La coda tiene una sola esecuzione in attesa: se ne arrivano altre, vale l'ultima.
- Limiti di tempo per ogni migrazione: 10 secondi per ottenere una tabella occupata, 2 minuti per istruzione. Sono
  scritti in testa alla copia data alla CLI, perché il pooler di Supabase ignora quelli della connessione; si
  ritrovano nella colonna `statements` dello storico.
- L'SQL costruito dentro un `execute` non viene letto dal controllo dei file: lo vede solo la revisione.
- Oggetti estranei in `public` (per esempio una vista) sono segnalati; bloccano solo se riguardano le nostre tabelle.
