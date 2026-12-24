# Analisi delle migrazioni 0001–0016

Che cosa fa ogni file, da chi dipende, che cosa succede a rieseguirlo. Serve a due cose: capire
quali migrazioni sono già nel database vero (sono state eseguite a mano nel SQL Editor) e non
rieseguire per errore quelle che farebbero danno. Come funziona la pipeline: `PIPELINE.md`.

Tutto è stato provato il 23/12/2026 su un Supabase temporaneo (Postgres 17.12, CLI 3.8.0), **mai**
sul database vero. La 0015 (PR 52) e la 0016 non erano ancora su `main`: sono state lette dai loro rami.

## In breve

- La catena intera funziona, sia con i permessi predefiniti "storici" sia con quelli "nuovi" di Supabase.
- Il risultato è identico se i file sono eseguiti a mano o con `supabase db push`.
- I numeri a 4 cifre vanno bene per la CLI: nessun file va rinominato.
- **Rieseguire da sole la 0002, 0003, 0007 o 0010 fa danno.** La 0003 è la peggiore: ricrea la vecchia
  apertura del link, che ignora PIN e numero massimo di aperture.
- Tre migrazioni non lasciano una traccia propria: 0002, 0007 e 0008 (spiegate sotto).

## Una per una

"Prove" = proprietà del database che il file cambia. "Ancora sue" = quante di queste, dopo la 0014,
hanno ancora il valore dato da quel file: sono la prova che è stato eseguito.

| File | Che cosa fa | Prove | Ancora sue | Serve prima | Rieseguita da sola sul database aggiornato |
| --- | --- | --- | --- | --- | --- |
| 0001 | cassaforte, record cifrati, bucket `photos` | 43 | 42 | – | niente |
| 0002 | aggiunge `shares`, `consents` ai nomi ammessi | 1 | **0** | 0001 | **danno**: restringe i nomi ammessi, o fallisce se ci sono già record di tipi più nuovi |
| 0003 | link della scheda | 28 | 24 | – | **danno**: torna `open_shared_card(uuid)`, senza PIN né limite |
| 0004 | aperture massime e PIN | 13 | 13 | 0003 | niente |
| 0005 | iscrizioni alla notifica del mattino | 37 | 37 | – | niente |
| 0006 | sveglia (pg_cron, pg_net) | 3 | 3 | 0005, segreti nel Vault, funzione pubblicata | ricrea la sveglia uguale |
| 0007 | aggiunge `aiNotes` ai nomi ammessi | 1 | **0** | 0001 | **danno**: come la 0002 |
| 0008 | il trigger dei record gira con i permessi del proprietario | **0** | **0** | 0001 | niente |
| 0009 | accetta ogni nome di tabella di sole lettere | 1 | 1 | 0001 | niente |
| 0010 | organizzazioni, abbonamenti, `org_id` sui record | 159 | 156 | 0001 | **danno**: ridà `org_access` agli utenti collegati |
| 0011 | fatture alle clienti | 37 | 37 | 0010 | niente |
| 0012 | toglie `org_access` agli utenti, `processed_at` | 4 | 4 | 0010 | niente alla struttura; segna come elaborati anche gli eventi Stripe in sospeso |
| 0013 | cassaforte: vince la più recente | 3 | 3 | 0001 | niente |
| 0014 | protocollo minimo di sincronizzazione | 17 | 17 | 0001 | niente (un `min_protocol` alzato resta alzato) |
| 0015 | trasferimento telefono → PC | 84 | – | – | niente |
| 0016 | permessi scritti per esteso | 22 storici, 29 nuovi | – | 0001, 0003, 0005, 0010, 0011 | niente |

Le dipendenze sono state provate togliendo un file alla volta ed eseguendo tutti gli altri.
Nessun file cancella tabelle o colonne. Nessuno contiene comandi vietati in una transazione.

### Chi sostituisce chi

- `records_tbl_check`: 0001 → 0002 → 0007 → **0009**.
- `open_shared_card(uuid)`: creata dalla 0003, eliminata dalla **0004**.
- permesso su `org_access(uuid)`: dato dalla 0010, tolto dalla **0012**.

### 0002, 0007 e 0008: nessuna traccia propria

- **0002 e 0007**: cambiano solo una regola che la 0009 riscrive per intero e più larga. Se c'è la 0009,
  averle eseguite o no porta allo stesso database. Si registrano come *superate*; rieseguirle sarebbe un danno.
- **0008**: corregge la 0001, ma la 0001 nel repository è stata corretta lo stesso giorno (commit `c141747`).
  Chi ha eseguito la 0001 di oggi ha già l'effetto; chi ha eseguito quella vecchia lo ottiene solo con la 0008.
  La prova utile è quindi lo stato del trigger (`security definer`, `search_path` fissato), non quale file l'ha creato.

Per questi tre file la pipeline può dimostrare che **l'effetto c'è**, non che il file sia stato davvero lanciato.

### 0006: la sveglia, caso a parte

Va eseguita solo dopo aver salvato i due segreti nel Vault e pubblicato la funzione. Senza segreti si crea
lo stesso, ma la chiamata fallisce ogni 5 minuti. Per questo è fra le "rinviate" in `config.json`.
È riconoscibile dalla sveglia `giornale-mattino`: orario, stato e comando sono nell'impronta.

### 0005: facoltativa, forse mai eseguita

Serviva solo per la notifica ad app chiusa. Se nel database vero manca, risulta da applicare con un numero
più basso delle altre: eseguita per ultima dà lo stesso risultato. Va applicata **prima della 0016**, che altrimenti fallisce.

### 0015 e 0016: l'ordine non conta

0015 poi 0016, oppure 0016 poi 0015, danno la stessa impronta con entrambi i modelli di permessi. In tutti e
quattro i casi (0015 da sola o dopo la 0016, permessi storici o nuovi) passano le 89 prove di `18_poltrona.sql`.

La 0015 crea la pulizia automatica `poltrona-pulizia` **solo se pg_cron c'è già**. Se la 0006 arriva dopo,
quella pulizia non nasce: resta solo quella fatta a ogni nuovo abbinamento. È dichiarata in
`config.json` › `facoltative`: se manca è solo un avviso. Per averla comunque basta una piccola migrazione nuova.

### File cambiati dopo la prima versione

La 0001, 0010, 0012 e 0014 sono state ritoccate nel repository dopo la prima stesura. Conta per la riconciliazione:

- 0001: la differenza è quella corretta dalla 0008.
- 0010: aggiunto un permesso a `service_role` che Supabase dà già da solo: stesso risultato.
- 0012: la prima versione **non** aveva `processed_at`. Se è stata eseguita quella, la 0012 risulta *parziale* e la pipeline si ferma.
- 0014: solo commenti.

## Se si rieseguisse tutto (storico vuoto)

È il rischio che la riconciliazione evita. Con `supabase db push` e lo storico vuoto la CLI riesegue 0001–0014:

- con record di tipi recenti (per esempio `payments`) si ferma alla 0002: la 0001 resta registrata, il resto no;
- senza quei record arriva in fondo con lo stesso stato finale, ma fra la 0003 e la 0004 il vecchio
  link senza PIN torna attivo per qualche istante, e resta attivo se l'esecuzione si interrompe lì.

## Impronta e verifiche

- `supabase/pipeline/impronta.sql`: sola lettura, una fotografia della struttura. Provata cambiando a mano corpo e
  proprietario di una funzione, regole di accesso, permessi (anche su una colonna), valori predefiniti, trigger,
  indici, vincoli, sequenze, bucket, sveglie: ogni cambiamento si vede. Aggiungere dati non la cambia. Non dipende
  da utente e impostazioni della connessione. Stesse chiavi e valori anche su Postgres 16; la 15 non è stata provata.
- `supabase/pipeline/verifiche/`: controlli sui dati per 0010 (organizzazioni, abbonamenti, `org_id`),
  0012 (eventi Stripe) e 0014 (riga di configurazione). Nessuna riga = tutto a posto. La 0012 è un controllo
  debole: un evento non elaborato può essere normale, quindi segnala solo il caso certo.

L'impronta **non** guarda: commenti sulle tabelle, segreti del Vault, funzioni edge, impostazioni del pannello,
trigger di evento, e il permesso `MAINTAIN` (esiste solo da Postgres 17).

## Supabase CLI: fatti verificati

- Lo storico è `supabase_migrations.schema_migrations` (`version`, `statements`, `name`): nessuna data.
- Ogni file è una transazione che comprende la riga dello storico. Se fallisce non resta niente di quel file;
  i file precedenti dello stesso comando restano. Un `commit` scritto nel file rompe questa garanzia.
- **Se si interrompe la CLI, il server può finire lo stesso** e registrare la migrazione qualche secondo dopo. Dopo
  un errore di collegamento si aspetta che il server abbia finito, poi si guarda lo storico.
- La CLI non impedisce due esecuzioni insieme: serve il blocco della pipeline.
- Fuori ordine (0015 dopo 0016): si ferma, a meno di `--include-all`.
- `migration repair` registra nome e testo dal file locale e non esegue niente.
- Il collegamento "Session pooler" (provato con Supavisor 2.10.6 in locale) **ignora in silenzio** i limiti di attesa
  chiesti nella connessione: funziona solo `set local lock_timeout = '10s';` dentro il file.
- Con `sslmode=verify-full` e il certificato, un server con certificato o nome sbagliato è rifiutato.
  Senza `sslmode` il collegamento può essere in chiaro, senza avvisi.
- La password non compare nei messaggi della CLI, ma si vede nell'elenco dei processi se è nell'indirizzo:
  va passata con `PGPASSWORD`. I messaggi d'errore SQL possono contenere valori delle righe.

## Che cosa resta da verificare sul database vero

- Quali migrazioni ci sono davvero, e se lo storico della CLI è vuoto.
- Quale modello di permessi predefiniti è attivo, e con quale versione di Postgres.
- Che i testi incollati a mano fossero uguali ai file: una differenza nel corpo di una funzione blocca la riconciliazione.
- Se l'integrazione GitHub di Supabase è già attiva (si vede solo dal pannello).
- Che il pooler vero si comporti come quello provato in locale.
