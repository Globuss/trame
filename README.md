# Trame

Trame est un carnet de travail local. Une même page réunit des notes Markdown, des tableaux modifiables, des calculs et des graphiques. Une personne peut préparer une méthode et transmettre à un collègue un modèle à remplir avec ses propres données.

**Par défaut, le carnet reste dans l’onglet.** Pour le conserver, choisir **Exporter le carnet → Carnet Trame** et vérifier le téléchargement, ou **… → Versions locales → Enregistrer une version**. Cette seconde option conserve une copie en clair dans ce profil de navigateur. Le serveur ne sauvegarde aucun carnet. Le projet est un prototype individuel pour poste de confiance.

## Démarrer

Avec Node.js 24 et npm, depuis la racine du projet, exécuter les commandes suivantes.

```sh
npm ci --ignore-scripts
npm run build
npm start
```

Ouvrir [Trame en local](http://127.0.0.1:3333/). L’installation récupère les dépendances. La première compilation télécharge aussi le module Parquet sur `extensions.duckdb.org` et vérifie son empreinte. Les polices et les moteurs sont ensuite servis par l’application locale. Aucun compte ou fournisseur IA n’est nécessaire.

Pour utiliser Docker à la place du serveur Node local, libérer le port 3333 puis lancer `docker compose up --build`. L’adresse reste la même. Voir [Déploiement et configuration de l’assistant](./apps/api/README.md).

Pour développer, arrêter le serveur de production puis lancer `npm run dev`. Ouvrir [Vite](http://127.0.0.1:5173/). Le proxy transmet les requêtes de l’API à NestJS sur le port 3333. `npm run check` lance les contrôles TypeScript, `npm test` les quatre suites Nx et `npm run test:tools` les tests de la passerelle MCP et du contrôle des secrets. Les tests emploient des moteurs réels pour les langages et des doubles de test pour les fournisseurs IA.

## Quatre essais de prise en main

| Carnet | Geste | Résultat attendu avec les données fictives |
| --- | --- | --- |
| Analyse des ventes | Cliquer sur **Tout exécuter**, puis basculer le graphique en barres. | 389 450 € de chiffre d’affaires, décembre en tête à 49 600 €. |
| Suivi des livraisons | Dans le menu avec l’œil, choisir **Application** puis **Actualiser**. Dans **… → Comparer les résultats**, prendre une référence. Passer le seuil de 48 à 72 heures et actualiser. | Les trois relances passent à une, la commande 1841. La commande 1843 reste signalée sans suivi. Les brouillons restent dans le carnet. |
| Atelier multilangage | Lancer le carnet puis ouvrir le menu du bloc `bulletin` et choisir **Voir les dépendances**. | Python crée les données, SQL les classe, JavaScript calcule la moyenne, TypeScript affiche 16.3 °C. |
| De Python à TypeScript | Exécuter la cellule `commande`. | TypeScript appelle la fonction Python `total(150, 4)` et vérifie que le retour vaut 600. |

Pour partir d’une page vide, créer un carnet puis coller directement les lignes de [ventes.csv](./exemples/ventes.csv) avec les titres. Accepter **Importer le tableau** puis choisir **Graphique** sous le tableau. La première série totalise 120 000. Cliquer sur le nom du graphique pour choisir les axes, l’unité et la série de comparaison. Le total est une somme. Vérifier qu’additionner les observations a du sens avant d’interpréter un indicateur.

## Du fichier à la requête

1. Importer [ventes.csv](./exemples/ventes.csv) dans un nouveau carnet. On peut aussi déposer un classeur `.xlsx` et choisir une feuille. La première ligne fournit les titres de colonnes. Trame donne au tableau un nom unique utilisable dans les autres cellules.
2. Sous le tableau, ouvrir **Interroger en SQL**, choisir **Somme**, puis **ca_2026**. Vérifier la requête et cliquer sur **Créer et exécuter**. Le résultat vaut 120 000. Le calcul porte sur toutes les lignes qui satisfont le filtre. L’aperçu et les regroupements affichent au plus 100 lignes par défaut.
3. La nouvelle cellule SQL peut être modifiée ou reliée à un graphique. Pour croiser deux fichiers, importer les deux puis sélectionner le second tableau après `JOIN` avec `@`. Pour deux feuilles d’un même classeur, l’importer deux fois. La sélection lie la source par son identifiant et l’éditeur suggère les colonnes disponibles. Pour une requête collée, vérifier les **Entrées liées** dans **Configurer**.
4. Remplacer le fichier source pour réutiliser l’analyse. Les changements de colonnes ou de types détectés sur les tables liées demandent confirmation. L’actualisation recalcule les résultats marqués **À relancer**.

La lecture et le calcul utilisent le navigateur. SQLite crée les tables temporaires nécessaires à partir des entrées liées, sans base à installer. Les valeurs d’un filtre saisi dans le formulaire deviennent du texte dans la requête et figurent donc dans les exports du carnet et du modèle.

### Choisir le moteur SQL

SQLite reste le choix par défaut. Pour essayer DuckDB, ouvrir **Analyse des ventes**, puis **Interroger en SQL** sous le tableau `ventes`. Sélectionner **DuckDB**, **Médiane** et `ca_2026`, puis **Créer et exécuter**. La médiane des douze mois vaut **33 050 €**. Le moteur peut ensuite être changé dans les réglages de la cellule. Vérifier que la requête est compatible avec le dialecte choisi.

### Relier un fichier Parquet

1. Déposer un fichier `.parquet`. Trame affiche jusqu’à 50 lignes sous un nom comme `table_parquet`. Les types proposés par le formulaire sont déduits de cet aperçu.
2. Sous l’aperçu, choisir **Interroger en SQL → Nombre de lignes → Créer et exécuter**. DuckDB compte les lignes du fichier complet. Pour croiser ce fichier avec un CSV ou une feuille Excel, ajouter une table avec `@` après `JOIN` et préciser la clé de jointure.
3. Utiliser le résultat de la requête comme entrée d’un graphique, d’un calcul ou d’une autre requête. Chaque calcul DuckDB repart d’une base vide, y compris en mode interactif.

Le fichier Parquet reste lié à l’onglet. Trame conserve le nom de la cellule et les liens dans le document. Le nom du fichier, son contenu et son aperçu ne sont pas inclus automatiquement dans les sauvegardes. **Copier l’aperçu** crée des données intégrées qui seront exportées, comme pour les tableaux CSV et Excel. Après réouverture du carnet ou effacement des résultats, relier le fichier. L’historique des aperçus ne permet pas de retrouver une ancienne version du fichier.

## Versions des résultats et fonctions partagées

**Données et fonctions** présente les résultats du carnet. Cliquer sur **v1**, **v2** ou une autre version pour consulter son heure, sa valeur et les versions exactes des entrées déclarées. Une erreur laisse la dernière réussite consultable. Consulter une ancienne version ne change pas le résultat actif. **Copier dans le carnet** transforme un ancien tableau en données intégrées et exportables.

Le [registre de session](./libs/domain/REGISTRY.md) est temporaire. **Journal d’activité → Effacer les résultats et le journal** le vide aussi pour les cellules supprimées. Les versions locales du document et les exports du carnet excluent le registre. **Exporter les métadonnées** produit à la demande un fichier séparé pour [examiner la provenance dans DuckDB](./tools/REGISTRY.md). Il contient les noms et les liens, sans valeurs, documentation des fonctions ni code.

Exécuter une cellule Python qui définit une fonction autonome, puis choisir **Utiliser en TypeScript** ou saisir `@` dans une cellule JavaScript ou TypeScript. La suggestion indique la signature, la source et sa version. L’appel reste lié à la cellule, une modification de celle-ci impose une nouvelle exécution. Le moteur Python de l’appelant reconstruit uniquement la définition admise et exécute la fonction avec les arguments fournis. Le résultat de la cellule productrice n’est pas transmis automatiquement quand on lui emprunte une fonction. Les [règles du pont Python](./libs/kernels/README.md) détaillent les limites de cette première version.

## Transmettre un travail

Le menu d’export propose quatre formats. Tous excluent le journal et les résultats calculés.

- **Carnet Trame** conserve le document, ses données intégrées et ses liens dans un fichier `.trame.json`. C’est le format de reprise.
- **Modèle Trame** vide les cellules de données. Le titre, les noms de cellules, les règles, les notes, le code, les paramètres et les réglages graphiques restent dans le document. Vérifier tout contenu sensible écrit à ces endroits. Ce format ne réalise aucune anonymisation.
- **Jupyter** conserve les sources au format `.ipynb` et les liens Trame en métadonnées. Dans Jupyter, prévoir un noyau principal. Les autres langages et les configurations restent sous forme de blocs bruts. Voir [les règles de conversion et les versions locales](./apps/web/VERSIONS.md).
- **Document Markdown** contient le texte, les données et le code pour la lecture. Il ne restitue pas le carnet interactif.

Une sortie tabulaire peut aussi être téléchargée séparément en CSV. Le tri d’affichage laisse l’ordre de calcul et l’ordre du CSV inchangés.

**Pour rejouer le travail avec d’autres données**, importer le [modèle de livraisons](./exemples/livraisons-modele.trame.json). Charger [commandes.csv](./exemples/commandes.csv) et [suivi.csv](./exemples/suivi.csv) aux emplacements du même nom. Le curseur du seuil est déjà inclus. Vérifier le code avant d’autoriser sa première exécution. Un import, une restauration et une proposition IA s’ouvrent sans exécuter le code.

## Écrire et exécuter

- **Ajouter une cellule** permet de saisir ou coller du texte. La flèche permet de choisir le type. La détection locale propose une conversion pour le code et les tableaux reconnaissables. Un texte ambigu reste en Markdown. Le menu de cellule permet également une conversion manuelle.
- Taper `/` en début de cellule pour choisir une commande, par exemple `/python`, `/sql`, `/param` ou `/import`. **Ctrl + Espace** affiche les suggestions et **Tab** les accepte. Double-cliquer sur une note pour l’éditer. **Maj + Entrée** termine la note ou exécute la cellule de code active. **Alt + Entrée** ajoute une cellule sans lancer le calcul.
- Taper `@` puis choisir une sortie. Dans une note, `{{seuil}}` affiche sa valeur et un tableau donne son nombre de lignes. Les références ne modifient pas les blocs de code. Dans un script, le choix crée un lien et insère le nom de la variable. SQLite reçoit un paramètre dans une table à une ligne et une colonne `value`.
- **Ctrl ou ⌘ + Entrée** lance le carnet depuis l’éditeur. Ajouter **Maj** pour actualiser les résultats manquants, périmés ou en erreur. **Ctrl ou ⌘ + F** ouvre la recherche et le remplacement groupé dans les notes et le code. **Ctrl ou ⌘ + S** ouvre l’export.
- **Lecture** masque les éditeurs. **Application** garde les entrées modifiables et masque les tableaux sources. Seul un lancement explicite actualise les calculs. Ces vues ne restreignent pas les droits de la personne qui détient le carnet.
- Selon la valeur, la sortie offre une table, une courbe, des barres, un arbre, du JSON, un indicateur, du Markdown ou une image matricielle intégrée. **Position** projette les latitudes et longitudes sur une grille hors ligne. Les vues de sortie temporaires restent dans la page. Ajouter une cellule Graphique pour conserver ses réglages dans le document.
- Cliquer sur le nom d’une cellule pour définir ses entrées. Le nom de sortie doit commencer par une lettre minuscule et utiliser les caractères `a-z`, `0-9` et `_`. Renommer une sortie ne réécrit pas le code des cellules liées.
- En mode **Reproductible**, chaque calcul démarre dans un environnement neuf. La dernière expression produit une valeur JSON réutilisable. Les affichages restent distincts. **… → Dépendances** présente les liens par étape. Seules les sorties concernées sont marquées « À relancer ». Une exécution complète suit les dépendances et s’arrête à la première erreur.
- **… → Mode de calcul → Interactif** partage des variables ou tables par langage pendant la session. Les dépendances implicites échappent au graphe. Actualiser le carnet entier redémarre tous les moteurs et rejoue tous les calculs. Changer de carnet termine la session interactive. Voir [les limites des moteurs](./libs/kernels/README.md).

### Limites actuelles

| Élément | Limite |
| --- | --- |
| Carnet | 8 Mio, 500 cellules, 2 Mio de source par cellule |
| CSV et XLSX | 5 Mio par fichier, 20 000 lignes, 200 colonnes et 100 000 valeurs par tableau, sous réserve de la taille de cellule |
| Excel | Une feuille tabulaire à la fois, première ligne de titres, formules lues via leur valeur enregistrée |
| Parquet | Fichier lié par référence, aperçu non vide de 50 lignes au plus, 200 colonnes et 2 Mio au maximum. La taille exploitable dépend de la requête et de la mémoire disponible. |
| Graphique | 1 000 observations, une série numérique et une comparaison facultative |
| Moteurs | 30 secondes par cellule, chargement compris, 2 Mio par résultat et 64 Kio d’affichage |
| Registre | 16 Mio de valeurs sérialisées et 2 Mio de métadonnées, jusqu’à 2 000 révisions par carnet. Les plus anciennes sont évincées en premier. |

## Architecture et confidentialité

| Périmètre | Responsabilité |
| --- | --- |
| [Domaine](./libs/domain/src) | Le carnet est l’agrégat. Les commandes vérifient les invariants et produisent des événements avec les identifiants concernés. Le graphe interdit les cycles et détermine les résultats à recalculer. |
| [Session](./apps/web/src/lib/session.ts) | Projections en mémoire, exécutions, invalidation, journal des 150 dernières activités et 35 étapes d’annulation. Le journal exclut le code, les valeurs et les détails d’erreurs. L’historique d’annulation conserve des versions du document dans l’onglet. |
| [Interface](./apps/web/src) | React, Tailwind, shadcn/ui, CodeMirror et graphiques SVG. TanStack Query gère les échanges avec l’API d’assistance. La session locale fournit le document à React. Voir le [système de design](./DESIGN.md). |
| [Moteurs](./libs/kernels/README.md) | Python via Pyodide, SQLite via sql.js, DuckDB-Wasm avec Apache Arrow et Parquet, JavaScript via QuickJS, TypeScript transpilé puis exécuté dans QuickJS. Un Web Worker par calcul par défaut, ou par langage en mode interactif sauf pour DuckDB. |
| [API NestJS](./apps/api/README.md) | Sert l’application et expose la santé, les modèles disponibles et les propositions de cellule ou de carnet. Aucune route de stockage ou d’exécution de carnet. |

La provenance se déduit des liens déclarés et de la session en cours. Les événements servent à signaler ce qui change. Ils ne constituent ni un historique durable de versions ni un contrôle des sorties réseau.

Par défaut, aucune génération distante n’est activée. L’assistant prépare une consigne à copier et accepte une réponse saisie manuellement. Avec un fournisseur configuré, la demande contient la consigne, le langage et éventuellement le contenu de la cellule choisie. Le serveur ajoute les instructions de génération. L’interface montre la destination et demande confirmation. Relire le code proposé avant son exécution. Un envoi externe implique les politiques de conservation du fournisseur et de ses sous-traitants.

L’option **Nouveau carnet** de l’assistant prépare de 1 à 10 cellules à relire avant création. Seule la consigne de l’utilisateur accompagne les instructions de format. La [passerelle MCP en lecture seule](./tools/MCP.md) expose les types et dépendances numérotées d’un fichier choisi au démarrage. Elle ne donne aucun accès à la session ouverte.

Seul un enregistrement explicite conserve le document dans IndexedDB, sans les sorties, le journal ni les clés de configuration. L’application ne garantit pas l’effacement physique de la mémoire, des téléchargements, du presse-papiers, des caches du système, des journaux d’un hébergeur ou des données transmises à un tiers. Un worker permet d’interrompre un calcul et ne suffit pas pour isoler du code hostile. **Utiliser uniquement du code de confiance et conserver le service sur le poste local.** Aucune authentification ni séparation entre organisations n’est fournie.

## Contrôle des secrets

Lancer `npm run check:secrets` pour examiner les fichiers préparés pour le prochain commit et `npm run check:secrets -- --history` pour examiner l’historique local. Après un clonage, lire [le hook](./.githooks/pre-commit) et [son script](./tools/check-secrets.mjs). Si aucun autre hook n’est configuré, `git config --local core.hooksPath .githooks` active la vérification avant chaque commit dans ce dépôt. Si des hooks existent, intégrer l’appel au script à la chaîne existante.

Les contrôles recherchent des noms de fichiers sensibles et des motifs connus. Relire les changements préparés, y compris les exemples. Pour une seconde vérification avec Gitleaks installé, utiliser `gitleaks git --log-opts="--all" --redact=100`. Même sans alerte, un secret ou une donnée métier peut passer inaperçu.

## Direction produit

Une seule base fonctionnelle, accessible en auto-hébergement sans abonnement ni quota commercial. Une future offre gérée financerait l’exploitation, les mises à jour et l’assistance. Le logiciel n’intègre aucun verrou par édition. La licence de distribution reste à choisir avant publication.

Le prochain test consiste à donner le modèle de livraisons à un collègue et à vérifier qu’il peut remplacer ses fichiers, identifier une exception et expliquer l’effet du seuil. Les priorités suivantes sont la mesure des limites de DuckDB sur de gros fichiers Parquet et les autorisations explicites des agents. La collaboration en direct, le cloud géré et les moteurs Rust, Go, C et C++ restent à développer.
