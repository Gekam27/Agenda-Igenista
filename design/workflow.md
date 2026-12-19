# Dalla richiesta alla revisione

La [direzione Nordic Clinical](../DESIGN.md) prevale su ogni riferimento esterno. Il [registro delle decisioni](decisions.md) distingue ciò che è approvato da ciò che si sta ancora confrontando.

## Prima della prova

1. Identifica l’azione principale, chi la compie, il dispositivo e il dato da trovare a colpo d’occhio. Verifica quali file stanno cambiando in parallelo.
2. Per modifiche a una vista esistente, raccogli una schermata iniziale con dati inventati. Per un nuovo campione definisci lo stato da riprodurre. Mantieni fissi identificativi, data, ora, tema, lingua e dimensioni del riquadro.
3. Controlla le soluzioni già presenti. Scegli dalla [raccolta](references/README.md) solo gli esempi pertinenti e indica quale proprietà studiare, per esempio come allineare orario e nome su due righe.

## Durante la prova

- Usa i [comandi del laboratorio](README.md) per i campioni. Evita import dell’app, dei dati di produzione, di autenticazione e sincronizzazione. Usa un contesto del browser pulito. Nessuna foto, schermata o esportazione di pazienti reali.
- Parti da gerarchia e allineamenti. Verifica il margine con una voce lunga e una breve. Se un elemento compete con un’avvertenza, riducine il peso o eliminalo.
- Cambia una variabile alla volta. Per confrontare i caratteri attendi il caricamento dei file locali e controlla nei font renderizzati del browser o con una verifica automatica equivalente quale famiglia disegna il testo. Un nome nel CSS da solo non basta.

## Prima della consegna

1. Riproduci la vista interessata nel browser. Acquisisci immagini in chiaro e scuro alle larghezze rilevanti. Controlla la prima schermata senza scorrere e la vista estesa dove serve. Attendi dati e caratteri, evita di acquisire stati transitori involontari.
2. **Apri e osserva le immagini risultanti.** Confrontale con il punto di partenza e applica la [checklist](review-checklist.md). Un test verde, una descrizione del DOM o un percorso PNG da soli non verificano il risultato visivo.
3. Correggi i difetti nel perimetro concordato, ripeti gli scatti interessati e riesaminali. Se manca un browser, una famiglia o l’accesso agli screenshot, lascia aperta la verifica, specificando cosa manca.
4. Consegna i percorsi degli scatti, le combinazioni effettivamente ispezionate, i difetti rilevati e le decisioni ancora necessarie. Riporta anche i test eseguiti e le limitazioni.

## Immagini di confronto

Le anteprime e i risultati dei test restano separati dalle baseline. Se una baseline manca o cambia, presenta alla persona responsabile il candidato e, quando disponibili, il riferimento e la differenza. Identifica scenario, versione, tema e browser. Non accettare o sovrascrivere baseline in automatico, neppure per risolvere un test fallito. L’approvazione è umana, esplicita e riferita alle immagini esaminate. La promozione delle immagini approvate è un passaggio manuale distinto.

## Metodi complementari

- [Anthropic · frontend-design](https://github.com/anthropics/skills/blob/main/skills/frontend-design/SKILL.md) aiuta a individuare scelte visive abitudinarie. Qui l’elemento distintivo è il margine dell’agenda.
- [OpenAI · Designing delightful frontends](https://developers.openai.com/blog/designing-delightful-frontends-with-gpt-5-4/) suggerisce di esplicitare la gerarchia, scegliere riferimenti mirati e iterare sulle schermate renderizzate. Qui l’obiettivo è trovare con precisione il prossimo impegno.
- [OpenAI · Product Design](https://github.com/openai/plugins/tree/main/plugins/product-design) separa l’analisi di un flusso dall’esplorazione di alternative. Una richiesta di revisione non autorizza la modifica di una schermata.

Sono letture di supporto. Per usare questo metodo bastano i file del progetto.
