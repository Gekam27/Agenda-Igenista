# Agenda Igienista · Nordic Clinical

Questa è la direzione visiva condivisa da Codex e Claude Code. Vale per le nuove proposte. L’app in produzione usa ancora Alba. L’approvazione del laboratorio lascia invariati i flussi e le schermate dell’app.

## Fondamento approvato

I riferimenti visivi approvati sono il concept C di [Oggi](design/oggi.md) e [Agenda Refinement](design/agenda.md). Mantenere la selezione distinta dal colore degli studi, i controlli contestuali e la navigazione inferiore su telefono. Usare la palette in entrambi i temi, la composizione editoriale con margine orario e superfici sobrie. La densità segue il lavoro e lo spazio disponibile. Su desktop usare navigazione dedicata ed elenco con pannello contestuale. Quando manca spazio, mantenere il contesto con un foglio temporaneo. Adattare i moduli fino alla pagina intera sul telefono. Le esplorazioni restano nel laboratorio fino ad autorizzazione esplicita per la produzione.

## L’agenda come riferimento

Il margine di un’agenda cartacea organizza il lavoro. Una colonna stretta raccoglie ore, date o riferimenti. Sulla stessa linea inizia il contenuto principale. L’occhio può così percorrere la giornata anche in bianco e nero.

| Contesto | Margine | Contenuto | Informazione da distinguere |
| --- | --- | --- | --- |
| Appuntamenti | Ora e durata | Persona e seduta | Studio, avvertenza, prossima azione |
| Storico | Data e anno | Tipo di visita e nota | Variazione rispetto alla visita precedente |
| Compensi | Data | Studio e causale | Importo allineato a destra, stato scritto per esteso |

Dare spazio al dato che fa prendere una decisione. Usare una breve linea petrolio per l’ora corrente e un fondo salvia per la selezione. Le due cose possono riguardare righe diverse. Riservare il pulsante pieno all’azione principale del contesto.

## Colori approvati

I nomi indicano il ruolo. Ogni coppia nella stessa cella segue l’ordine testo / fondo.

| Ruolo | Chiaro | Scuro |
| --- | --- | --- |
| Fondo dell’app | `#F7F6F0` | `#141D1D` |
| Piano di lavoro | `#FFFFFF` | `#1C2827` |
| Superficie secondaria | `#EFEFE9` | `#23312F` |
| Separatore leggero | `#DDE2DB` | `#344441` |
| Testo principale | `#1C2928` | `#EDF1EA` |
| Testo secondario | `#566461` | `#AAB9B4` |
| Azione primaria | `#FFFFFF` / `#105653` | `#102625` / `#90D4C9` |
| Selezione | `#105653` / `#E1EAE0` | `#90D4C9` / `#293D35` |
| Attenzione | `#784709` / `#F9EED6` | `#F1C780` / `#3C301D` |
| Criticità | `#952E31` / `#FAE8E5` | `#FFB5AE` / `#452527` |

- Per la pressione dell’azione primaria in chiaro usare `#0B4341`. Validare anche gli stati interattivi in scuro prima di adottarli.
- Il separatore leggero serve alla composizione. Per riconoscere un campo, un controllo o il focus usare contorni con contrasto adeguato.
- Conservare i colori funzionali degli studi, inclusi quelli personalizzati. Accompagnarli sempre con numero o iniziale e rendere identificabile lo studio. Verificare il contrasto sulle superfici effettive.
- Scrivere lo stato anche quando c’è un segno grafico. Evitare di abbassare l’opacità di tutta una riga completata, perché si attenuerebbero anche le avvertenze.

## Tipografia

**Source Sans 3 è la famiglia primaria approvata.** Geist, IBM Plex Sans e Manrope restano campioni storici nel laboratorio. Verificare il font effettivamente reso dal browser. Controllare anche la leggibilità a dimensione ottica comparabile, con accenti, cognomi lunghi, orari e importi. Usare cifre tabulari dove occorre confrontare valori.

Punto di partenza del laboratorio in pixel, corpo/interlinea e peso. Adattare la scala alla densità e verificare il risultato sul dispositivo.

| Ruolo | Corpo/interlinea | Peso |
| --- | --- | --- |
| Titolo di pagina | 30/36 | 600 |
| Sezione | 20/26 | 600 |
| Nome della persona | 18/24 | 600 |
| Testo | 16/24 | 400 |
| Scrittura clinica | 17/27 | 400 |
| Comando | 15/20 | 500 |
| Informazione secondaria | 14/20 | 400 |
| Metadato | 13/18 | 500 |
| Poltrona | 20/28 | 500 |

Preferire titoli in forma di frase, verbi precisi e messaggi in italiano. Specificare che cosa viene salvato o concluso. In caso di errore indicare come riprendere il lavoro e che cosa è rimasto al sicuro.

## Composizione e materiali

- Ritmo di 4 px. Usare 4 e 8 per elementi strettamente collegati, 12 e 16 per controlli e contenuti, 20 e 24 per margini e gruppi, 32 e 48 per separazioni principali.
- Raggi orientativi di 6 px per piccoli controlli, 8 per pulsanti e campi, 10 per pannelli, 14 per dialoghi, 16 per fogli mobili.
- Tre livelli visivi. Fondo, piano di lavoro e sovrapposizioni temporanee. Riservare le ombre a ciò che si sovrappone davvero al contenuto.
- Evitare schede dentro schede, vetro, sfumature ornamentali, icone di riempimento, statistiche inventate e animazioni di ingresso. Prima di aggiungere un contenitore, provare ad allineare il contenuto.
- Separare valori di base, ruoli semantici e regole del componente. Riutilizzare varianti e componenti verificati.

## Adattamento al lavoro

Lo spazio utile del pannello determina il layout. Le soglie sono ipotesi da provare.

| Larghezza disponibile | Esperienza |
| --- | --- |
| Meno di 768 px | Sequenza della giornata, una colonna, azioni raggiungibili. Margine orario indicativo di 56 px e intervallo di 12 px. |
| 768–1199 px | Storico a fianco delle note quando restano almeno 440 px per scrivere. Altrimenti usare un pannello richiudibile. |
| Da 1200 px | Navigazione laterale, griglia settimanale o elenco ricercabile con dettagli contestuali. Chiudere prima il pannello dei dettagli se la griglia diventa illeggibile. |

Preservare contesto, filtri, selezione e scrittura durante i cambi di orientamento. Tenere visibili identità e avvertenze pertinenti. Nella vista da mostrare al paziente escludere navigazione interna, dati di terzi e informazioni amministrative.

## Accessibilità

Puntare a WCAG 2.2 AA. Verificare testi normali a 4,5:1 e testi grandi e indicatori visivi essenziali a 3:1. Consentire ingrandimento, navigazione da tastiera, focus visibile, ritorno del focus alla chiusura dei dialoghi e movimento ridotto. Prevedere bersagli tattili di almeno 44 px, 48 px per le azioni principali e 60 px in poltrona. Con il puntatore si possono valutare controlli compatti da 36 px.

[Decisioni e questioni aperte](design/decisions.md) · [Metodo di lavoro](design/workflow.md) · [Revisione visiva](design/review-checklist.md)
