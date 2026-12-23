# Conflitti clinici (P1)

Stato: implementato sul ramo `claude/conflitti-clinici`. Nessuna migrazione SQL: la 0009 accetta
già tabelle nuove. Dexie passa alla versione 6 (tabelle `conflicts` e `graves`).

## Il problema

Due telefoni modificano la stessa seduta senza vedersi (offline, o nello stesso minuto). Il cloud
tiene la versione con l'ora più recente (regola invariata). Prima di P1 l'altra spariva in
silenzio, ovunque.

## Cosa fa adesso

- **Nessuna fusione.** Vince sempre la versione più recente, come prima. Il testo clinico non viene
  mai fuso o modificato automaticamente.
- **Niente si perde.** La versione che perde, se era stata scritta senza vedere la vincente, viene
  conservata in un *conflitto*: tabella `conflicts`, cifrata come il resto e sincronizzata. Il server
  vede solo id, tabella, id del record, stato (aperto/risolto) e se c'è un file.
- **Risoluzione esplicita.** L'utente sceglie: tenere la versione attuale, oppure applicare quella
  persa (diventa la nuova versione su tutti i dispositivi). Per una cancellazione persa, "applica"
  conferma la cancellazione.
- **Foto e documenti.** Se la versione persa aveva un file diverso (o il record è stato cancellato
  altrove), anche il file cifrato viene conservato col conflitto: in locale e nel cloud in
  `<uid>/conflicts/<id>/image|thumb`. "Applica" ripristina anche il file. Alla risoluzione il file
  del conflitto viene tolto dal cloud.
- **Paziente cancellato.** Cancellare un paziente cancella anche i conflitti suoi e dei suoi dati,
  su ogni dispositivo e nel cloud (GDPR). Un conflitto risolto non conserva più la versione scartata.

## Perché `baseAt` non basta (verificato prima di implementare)

Esempio (test "la sola versione di partenza non basterebbe"): A modifica la base alle 10:00,
offline. B modifica la base alle 10:02, sincronizza, poi modifica ancora alle 10:03. La versione
finale di B parte da 10:02, che è *dopo* la modifica di A: con la sola regola `baseAt` sembrerebbe
che B abbia visto A, e la modifica di A sparirebbe in silenzio. Serve sapere *quali* versioni sono
state viste, non quando.

## Come si riconosce una modifica parallela

- Ogni versione di un record ha un `ver` casuale e la lista `anc` delle versioni da cui discende
  (fino a 128). Le versioni mai uscite dal telefono (salvataggi automatici in coda, mai letti da un
  invio) non entrano in `anc`, così la lista non si riempie con la dettatura.
- La versione che perde è **parallela** se il suo `ver` non è tra gli antenati della vincente.
- Le lapidi (cancellazioni) portano la loro discendenza cifrata. Dopo l'invio, ogni telefono la
  ricorda per 365 giorni nella tabella locale `graves` (mai sincronizzata né nei backup), per
  riconoscere una modifica fatta altrove senza aver visto la cancellazione.
- **Id del conflitto** = hash di `tabella:id:versione persa`. Due o più telefoni che rilevano lo stesso
  conflitto producono lo stesso record: nessun doppione. L'ora del conflitto è quella della versione
  persa, uguale ovunque.
- **"Risolto" vince sempre su "aperto"**, qualunque sia l'ora (e "aperto col file" vince su
  "aperto senza file"). Un conflitto risolto non si riapre per una rilevazione tardiva su un terzo
  telefono né per un backup vecchio. Se serve, la versione risolta viene rimandata con un'ora nuova.
- Conflitti rilevati durante la ricezione vengono inviati nello stesso giro.

## Compatibilità

- **App vecchie (senza `ver`).** Se vince una versione scritta da un'app vecchia, la versione locale
  viene conservata per prudenza (al massimo un conflitto in più). Se perde una versione di un'app
  vecchia già inviata, non si può riconoscere: si comporta come prima. Un'app vecchia che riscrive
  foto o documenti ricopia il `ver` precedente: lo si riconosce (`verAt` diverso da `updatedAt`) e
  non lo si considera affidabile.
- **Modifiche in coda da prima dell'aggiornamento** ricevono una versione propria prima di partire:
  se perdono contro una modifica parallela, vengono conservate.
- Le app vecchie non conoscono la tabella `conflicts`: il cloud la manda, loro la saltano (già
  gestito, `skipped`). Per escludere del tutto le app vecchie si alza `min_protocol` (P5, PR 40)
  quando tutti i telefoni sono aggiornati.
- Backup: i conflitti sono nel backup (file compresi, in base64). Un backup fatto da questa versione
  non si apre con un'app vecchia se contiene conflitti (messaggio "aggiorna l'app", già esistente).

## Ripristino

- "Il cloud vince": i conflitti tornano dal cloud, file compresi.
- "Il backup vince": i conflitti non si sostituiscono, si uniscono (quelli del cloud vengono
  riapplicati, quelli solo nel backup vengono inviati). Tutte le versioni del cloud superate dal
  backup diventano conflitti sugli altri telefoni: il ripristino non cancella più nulla in silenzio.
  Possono essere molti: la schermata deve permettere di risolverli in blocco (vedi sotto).

## Rischi residui

- Il file della versione *remota* che perde (foto/documento) può essere già stato sovrascritto
  nel cloud: i percorsi dei file sono per record, non per versione. Si chiude con P3 (percorsi
  immutabili). Il file della versione *locale* che perde è sempre conservato.
- Un record molto grande (oltre ~400 KB di payload) produce un conflitto troppo grande per il
  server: resterebbe in coda con errore visibile. Oggi nessun record clinico si avvicina.
- File di conflitti che restano nel cloud in casi rari (conflitto rilevato di nuovo dopo la
  risoluzione): solo spazio, cifrati. Pulizia completa con P3.
- Una lapide più vecchia di 365 giorni non viene più ricordata: una modifica su un telefono rimasto
  spento più a lungo fa tornare il record senza conflitto (nessun dato clinico perso).
- I conflitti risolti restano come righe piccole (senza la versione scartata).

## Test

`src/sync/conflicts.test.ts` (7 scenari: due telefoni, tre telefoni con modifiche ripetute e ora
identica, il caso `baseAt`, 40 modifiche in sequenza senza conflitti finti, risoluzione esplicita,
cancellazione contro modifica in entrambi i sensi), `conflicts-edge.test.ts` e
`conflicts-edge2.test.ts` (16 casi trovati da due revisioni indipendenti: app vecchie, doppioni,
conflitti risolti che ricomparivano, oltre 32 salvataggi, file di foto e documenti, backup).

## Contratto per l'interfaccia (Codex)

Nessuna schermata è stata toccata. L'interfaccia usa solo il `DataStore`:

```ts
store.conflicts.count(): Promise<number>          // conflitti aperti
store.conflicts.list({ includeResolved?: boolean }): Promise<ConflictView[]>
store.conflicts.resolve(id, 'keep-current' | 'apply-lost', seen?: string | null): Promise<void> // seen = updatedAt mostrato; errore se intanto è cambiato
```

`ConflictView` (in `src/data/types.ts`): `id`, `tbl` (`visits`, `patients`, `appointments`,
`photos`, `docs`…), `recordId`, `kind` (`edit` = c'è una versione persa; `deleted-here` = l'avevi
cancellato tu ma è stato modificato altrove; `deleted-elsewhere` = cancellato altrove mentre lo
modificavi), `status`, `lostAt`, `lost` (la versione persa decifrata, solo per `edit`), `hasFile`
(foto/documento: anche il file torna con "applica").

Requisiti:
1. Avviso visibile ma discreto quando `count() > 0` (si aggiorna con `store.subscribe`). Mai
   nascondere i conflitti.
2. Lista "Da rivedere": per ogni conflitto, record attuale e versione persa affiancati, testo
   integrale (note con `NotesText`), data della versione persa. Nessun confronto "fuso".
3. Due azioni esplicite: "Tieni la versione attuale" e "Usa questa versione" (per le
   cancellazioni: "Ripristina" / "Conferma la cancellazione"). Conferma prima di "Usa questa
   versione" se sovrascrive testo clinico. Azione "Risolvi tutti tenendo le versioni attuali" dopo
   un ripristino da backup, con conferma.
4. `resolve` può rifiutare con un messaggio in italiano (es. file non ancora arrivato): mostrarlo
   così com'è.
5. Nessun dato della versione persa nelle notifiche push o nei testi fuori dall'app.

## Ripristino "vince il backup" e conflitti cancellati nel cloud

Se il backup contiene un conflitto che nel frattempo il cloud ha cancellato (per esempio perché il
paziente è stato cancellato su un altro telefono), il conflitto viene rimandato con l'ora del
ripristino, come ogni altro dato del backup. Prima restava solo su questo telefono: il server teneva
la sua lapide più recente e lo scartava senza errore. Il telefono che aveva cancellato il paziente
riceve inoltre un conflitto "cancellato qui" (test R3 in `final-review.test.ts`).

## Telefono aggiornato dopo un ripristino fatto con l'app vecchia

Un ripristino "vince il backup" fatto con un'app senza P1 metteva in coda come lapidi anche i conflitti
del cloud (tabella che non conosceva) e portava il cursore alla fine. Aggiornata l'app, quelle lapidi
avrebbero cancellato ovunque versioni perse ancora aperte. Ora le voci `conflicts` in coda senza
versione e senza riga si tolgono e i conflitti si riscaricano una volta dall'inizio. Le cancellazioni
di conflitti fatte dall'app nuova (con il paziente) hanno sempre una versione (test R5).
