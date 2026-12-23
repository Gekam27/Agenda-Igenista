# Paziente cancellato con dati nuovi altrove (P2)

Stato: implementato sul ramo `claude/paziente-cancellato`, che si appoggia a P1
(`claude/conflitti-clinici`, PR 41). Nessuna migrazione SQL e nessuna nuova versione Dexie.

## Il problema

A cancella un paziente. B, offline o nello stesso momento, gli registra una seduta nuova (o
corregge una seduta che A conosceva). Prima: la seduta restava nel database ma il paziente no,
quindi l'app non la mostrava più. Un dato clinico spariva alla vista senza che nessuno l'avesse
deciso.

## Invariante

Un dato clinico creato o modificato senza aver visto la cancellazione del suo paziente non viene
mai cancellato né nascosto automaticamente. Una cancellazione confermata dall'utente dopo aver
visto quei dati vale ovunque e non torna indietro.

## Come funziona

1. **La lapide del paziente dice cosa si conosceva.** `patients.remove` cancella paziente, dati e
   conflitti, e mette nella lapide (cifrato) l'elenco dei dati cancellati: `tabella:id:versione|
   precedenti` (la versione attuale e le 16 precedenti più recenti).
2. **I pazienti si inviano per ultimi.** Chi riceve la cancellazione del paziente ha già ricevuto
   quelle dei suoi dati e dei loro conflitti.
3. **Chi riceve la cancellazione** cerca i dati del paziente che ha ancora:
   - un dato non nell'elenco, o in una versione che l'elenco non conosce, è **nuovo**;
   - una modifica di un dato conosciuto che ha perso contro la sua cancellazione (conflitto P1
     aperto) è **nuova** anche lei;
   - un dato in una versione più vecchia di quella cancellata (telefono rimasto indietro) **non** è
     nuovo.
4. **Se c'è qualcosa di nuovo**, il paziente non si cancella: torna, con una versione che discende
   dalla cancellazione, e un conflitto P1 "cancellato altrove" chiede all'utente di confermare.
   - La versione è deterministica (stessa su ogni telefono che fa la stessa cosa): niente conflitti
     doppi.
   - I dati che chi ha cancellato conosceva restano cancellati: torna solo ciò che è nuovo.
5. **L'utente sceglie:**
   - "Conferma la cancellazione" (`apply-lost`): nuova cancellazione con un elenco che ora
     comprende i dati nuovi. Sparisce tutto ovunque, compresi i conflitti del paziente e dei suoi dati
     (anche quelli di dati già cancellati, grazie a `patientId` sul conflitto). Nessun ciclo: torna
     solo se nel frattempo nasce un altro dato davvero nuovo.
   - "Tieni" (`keep-current`): il paziente resta con i dati nuovi.

## Compatibilità

- Lapidi senza elenco (app senza P2, ripristino "il backup vince"): si cancella come prima, senza
  resurrezione. Per escludere le app vecchie si alza `min_protocol` (P5) quando tutti i telefoni
  sono aggiornati.
- Il server non cambia: le lapidi avevano già un payload cifrato (P1).

## GDPR

- Una resurrezione riporta i dati anagrafici del paziente anche sul telefono che li aveva
  cancellati, finché l'utente non conferma. È voluto: i dati clinici nuovi non devono sparire senza
  una decisione. Se la cancellazione era una richiesta di cancellazione dell'interessato, l'utente
  la conferma dal conflitto e tutto sparisce.
- Dopo una cancellazione confermata restano solo: le lapidi nel cloud (id e, cifrato, l'elenco
  degli id cancellati) e, sui telefoni, la discendenza delle lapidi per 365 giorni (`graves`, solo
  id e versioni, nessun dato). Nessun dato clinico o anagrafico.
- **Decisione per Mario (non urgente):** serve un'opzione "cancellazione definitiva per richiesta
  dell'interessato" che non preveda resurrezione? Oggi la conferma esplicita copre il caso.

## Rischi residui

- La resurrezione la fa solo un telefono che ha sia il paziente sia il dato nuovo. Se quel
  telefono non si sincronizza più, il dato nuovo resta solo lì (dove il paziente è comunque vivo).
- Con app vecchie (senza P2) nel giro, l'esito dipende dall'ordine di arrivo: un'app vecchia
  cancella il paziente e rende invisibili i propri dati nuovi.
- Un telefono rimasto indietro di più di 16 versioni di un dato vede quel dato come nuovo: il
  paziente torna con un conflitto da confermare (falso positivo sicuro, nessuna perdita).
- Due utenti che scelgono insieme "tieni" e "conferma" su due telefoni: vince la cancellazione;
  può restare una riga di conflitto risolto senza dati.

## Test

`src/sync/patient-delete.test.ts` (7 scenari), `src/sync/patient-delete-edge.test.ts` (6 casi della
revisione indipendente), `consolidation.test.ts` (il vecchio `it.fails` ora è un test normale).

## Per l'interfaccia (Codex)

Stesso contratto di P1 (`docs/CONFLITTI-CLINICI.md`). Per un conflitto `tbl: 'patients'`,
`kind: 'deleted-elsewhere'`: testo "Questo paziente è stato cancellato su un altro dispositivo, ma
qui ci sono dati nuovi", con l'elenco dei dati del paziente (sono quelli nuovi) e due azioni:
"Conferma la cancellazione" (`apply-lost`, conferma esplicita: cancella tutto ovunque) e "Tieni il
paziente" (`keep-current`, spiegare che tornano solo i dati nuovi).

## Revisione pre-merge (3 revisori indipendenti)

- **Conflitti nell'elenco dei figli.** La lapide del paziente elenca anche i conflitti cancellati con
  lui (`conflicts:<id>:`). Chi riceve la lapide con uno di quei conflitti ancora aperto (perché la sua
  cancellazione arriva dopo, o è stata superata da una risoluzione su un telefono rimasto offline) non
  lo conta più come dato nuovo: prima il paziente risorgeva senza motivo (test S6 in `review-sync-a.test.ts`).
- **Niente conflitto finto dopo una resurrezione.** La versione di resurrezione porta `rez` = la
  versione di cui ricopia i dati. Se perde contro una modifica che discende da quella versione non
  c'è nulla di perso e nessun conflitto "modifica" (test S5).
- **Conflitti risolti di un paziente cancellato.** Un conflitto risolto che arriva dopo la
  cancellazione del suo paziente (e la supera nel cloud) viene cancellato di nuovo, più recente: non
  resta il `patientId` su ogni telefono (test S6b). Solo i risolti: un conflitto aperto può arrivare
  prima del paziente risorto, perché i pazienti si inviano per ultimi.

## Rischi residui

- **Ultima modifica di chi cancella (test S14, `it.fails`).** Se un telefono modifica un paziente e lo
  cancella prima di sincronizzare, e un altro telefono lo fa risorgere per dati nuovi, il paziente
  torna con i dati che quel telefono conosceva: la modifica mai inviata non c'è. La lapide non porta i
  dati del paziente di proposito (resterebbero nel cloud dopo la cancellazione, GDPR). Resta il
  conflitto "cancellato altrove", che chiede di confermare o tenere.
  **Riesame del 23 dicembre 2026:** la condizione esiste ancora. La lapide resta nel cloud senza
  scadenza, quindi metterci i dati del paziente vorrebbe dire conservarli dopo la cancellazione. Per
  questo il test resta `it.fails`. Ora però la perdita è dichiarata: la lapide porta il solo codice
  della versione (`unsent`) e il conflitto ha `unsentEdit: true` (test S14b, S14c). L'interfaccia deve mostrarlo.
- Le cancellazioni fatte da app senza P2 non portano l'elenco dei figli: nessuna resurrezione.

## Scheda tolta da un ripristino, dati rimasti (23 dicembre 2026)

Le lapidi di "vince il backup" non portano l'elenco dei figli, quindi il paziente non risorge. Se un altro
dispositivo gli aveva registrato qualcosa senza averle viste, quel dato resta vivo senza scheda: è voluto,
finché l'utente non sceglie, e la scheda tolta compare tra le versioni da rivedere (`patients`, `edit`).

- **"Ripristina"** riporta la scheda e quei dati tornano visibili.
- **"Lascia cancellato"** ora vale come eliminazione confermata (`patients.remove`): toglie anche i dati e i
  conflitti rimasti, le istantanee, e la nuova lapide porta l'elenco dei figli. Prima chiudeva solo quella
  voce: gli appuntamenti restavano per sempre senza paziente, qui e nel cloud.
- Se chi sceglie non conosceva un dato che sta su un altro dispositivo, a fine ricezione quel dispositivo
  ripropone la scelta invece di chiuderla.
- Vale solo se la scheda è davvero cancellata (non se deve ancora arrivare), se è l'ultima versione della scheda
  da rivedere e se la scheda non torna proprio in quel momento: il controllo è nella stessa transazione.
- Un dispositivo sceglie "Ripristina" e un altro, prima di sincronizzare, "Lascia cancellato": come per ogni
  scelta opposta vince la cancellazione. La scheda resta ripristinabile, i suoi dati no.
- Scartare la versione di un dato di un paziente cancellato non lascia una riga "risolta" con il suo id.

Test: `src/sync/patient-leftovers.test.ts`; la simulazione casuale controlla che non restino righe orfane.

**"Vince il cloud" prima di ricevere un'eliminazione.** Un dispositivo registra un dato di un paziente che un
altro ha eliminato e, prima di ricevere l'eliminazione, ripristina un backup scegliendo "vince il cloud". Tutto si
riscarica, quindi la scheda non c'è e la regola P2 non poteva scattare: il dato restava senza paziente. Ora, a
fine ricezione, se c'è un dato che chi ha eliminato non conosceva la scheda torna dall'istantanea fatta prima del
ripristino e si chiede di confermare. Se non c'è niente di nuovo, il paziente sparisce anche dalle istantanee.
Limite: senza più nessuna istantanea con la scheda (scaduta o sostituita da ripristini successivi) il dato resta
senza paziente.
Regole: se la domanda sulla scheda è già aperta non se ne apre una seconda; se una foto aspetta ancora il suo file si
decide quando arriva; se prima di decidere si scollega, si ripristina di nuovo o si annulla, l'eliminazione vale e il
paziente sparisce dalle istantanee.
