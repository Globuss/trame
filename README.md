# Trame

Trame est un carnet de travail local. Une même page réunit des notes Markdown, des tableaux modifiables, des calculs et des graphiques. Une personne peut préparer une méthode et transmettre à un collègue un modèle à remplir avec ses propres données.

**Par défaut, le carnet reste dans l’onglet.** Pour le conserver, choisir **Partager → Carnet Trame** et vérifier le téléchargement, ou cliquer sur l’état du carnet dans la barre du haut pour ouvrir **Versions locales**. Ce panneau permet d’enregistrer une étape ou d’activer un brouillon automatique en clair dans ce profil de navigateur. Le serveur ne sauvegarde aucun carnet. Le projet est un prototype individuel pour poste de confiance.

## Démarrer

Avec Node.js 24 et npm, une commande suffit depuis la racine du dépôt.

```sh
npm run trame
```

Le lanceur prépare les dépendances, compile les sources et ouvre [Trame en local](http://127.0.0.1:3333/). Les lancements suivants réutilisent la compilation tant que les sources sont inchangées. Si Podman local est prêt, le lanceur charge les profils configurés ou construit le profil Analyse. Sinon, il démarre avec les moteurs du navigateur. Les cellules restent dans l’onglet jusqu’à l’autorisation d’un profil. **Ctrl+C** arrête le serveur.

| Besoin | Commande |
| --- | --- |
| Démarrer avec Podman et les grandes tables versionnées | `npm run trame -- --lake` |
| Exiger Podman sans préparer DuckLake | `npm run trame -- --podman` |
| Utiliser uniquement les moteurs du navigateur | `npm run trame -- --browser` |
| Choisir un port sans ouvrir d’onglet | `npm run trame -- --port 3340 --no-open` |
| Voir les options | `npm run trame -- --help` |

Sous macOS, [créer une fois la machine dédiée](./runners/README.md) pour utiliser Podman. Les options `--lake` et `--podman` la démarrent si elle est arrêtée. Elle reste active après fermeture du serveur. Sous Linux, utiliser Podman rootless local. L’option `--browser` fonctionne sans Podman.

Le premier démarrage nécessite Internet. La compilation récupère le module Parquet sur `extensions.duckdb.org` et les paquets Python sur `cdn.jsdelivr.net` avec vérification de leurs empreintes. La première construction des images Podman nécessite également le téléchargement des moteurs. Aucun compte ou fournisseur IA n’est nécessaire.

Pour utiliser Docker à la place du serveur Node local, libérer le port 3333 puis lancer `docker compose up --build`. L’adresse reste la même. Ce déploiement utilise les moteurs du navigateur, sans accès au socket Podman ni aux volumes DuckLake. Voir [Déploiement et configuration de l’assistant](./apps/api/README.md).

Pour développer, arrêter le serveur de production puis lancer `npm run dev`. Ouvrir [Vite](http://127.0.0.1:5173/). Le proxy transmet les requêtes de l’API à NestJS sur le port 3333.

## Vérifier une modification

La [CI GitHub Actions](./.github/workflows/ci.yml) s’exécute à chaque envoi de commits et à chaque demande de fusion. Pour la reproduire localement, utiliser un clone avec l’historique complet, Node.js 24 et Python 3. Aucun profil Podman ni fournisseur IA n’est nécessaire.

```sh
npm run check:secrets -- --history
npm ci --ignore-scripts --no-audit --no-fund
npm run lint
npm run build
npm test -- --output-style=static --skip-nx-cache
npm run test:tools
npm run test:runners
```

Biome analyse les fichiers TypeScript et JavaScript. Prettier reste chargé du formatage. La compilation inclut `npm run check` pour les types et prépare les fichiers nécessaires aux tests Parquet, NumPy et pandas. Les cinq suites Nx sont complétées par les tests des outils, du runner Node et des fonctions Python interactives. Les [tests avec les conteneurs Podman](./runners/README.md) restent séparés.

## Exécuter avec Podman

Le navigateur reste le choix par défaut. Pour exécuter des cellules dans des conteneurs locaux, suivre le [guide des environnements](./runners/README.md). Podman rootless doit être disponible. Sur macOS, préparer d’abord la VM dédiée décrite dans le guide.

```sh
npm run runners:build
npm run runners:smoke
npm run start:podman
```

Ouvrir **Atelier multilangage**, puis **Environnement** au bas de la navigation. Sélectionner **Podman (Analyse)** et **Autoriser ce profil**. **Tout exécuter** fait passer le résultat de Python à SQLite, puis à JavaScript et à TypeScript. Le bulletin affiche 16.3 °C. Cliquer sur la version du résultat pour retrouver le profil et son empreinte.

Le serveur reçoit le code des cellules exécutées et leurs entrées déclarées, dont une copie complète de chaque fichier lié utilisé (CSV, TSV ou Parquet). Les notes, paramètres et graphiques sont rendus dans le navigateur. Le choix du profil reste attaché à ce carnet ouvert. Les nouveaux carnets, les reprises et les imports utilisent le navigateur. Les deux modes exigent du code de confiance.

### Utiliser R et les sessions Python

Avec Podman disponible, `npm run runners:build -- --jupyter` ajoute le profil **Jupyter** à **Analyse**. Démarrer ensuite avec `npm run start:podman`. Dans une cellule vide, taper `/r` puis Entrée. Essayer `mean(c(10, 14, 18))`. Trame demande l’autorisation d’utiliser le serveur local et affiche 14.

Pour garder des variables entre deux cellules du même langage, choisir **Podman (Jupyter)** puis **Outils du carnet**, **Mode de calcul**, **Interactif**. Exécuter `prix <- 21` dans une cellule R puis `prix * 2` dans une autre. Le résultat attendu est 42. En Python, utiliser `prix = 21` puis `prix * 2`. R et Python ont chacun leur mémoire. Pour utiliser un résultat dans un autre langage, le lier avec `@`. La session expire après 10 minutes d’inactivité ou 30 minutes au total. Voir [le fonctionnement des sessions](./runners/README.md#sessions-jupyter).

### Passer de Rust à TypeScript

Dans **Simulation Rust**, cliquer sur **Tout exécuter**. Au premier lancement, vérifier le profil proposé et cliquer sur **Autoriser et exécuter**. Le serveur local reçoit le code des cellules exécutées et leurs entrées liées pour ce carnet dans cet onglet. Un refus laisse le calcul dans le navigateur sans exécuter Rust. Une cellule SQL indépendante peut toujours s’exécuter seule dans le navigateur. Le paramètre de stock et le tableau Python alimentent Rust. Ses sept compteurs alimentent TypeScript, qui calcule le risque de rupture pour chaque jour. Le graphique placé en tête de carnet se met à jour dès que les résultats sont disponibles.

Pour afficher un message dans une cellule Rust, écrire simplement `println!("Hello World!");`. Le moteur affiche le texte et renvoie `null`. Il accepte également une fonction locale `fn main()` suivie d’un appel `main()`. Pour tester SQL sans charger de fichier, utiliser `SELECT 1 AS resultat;`.

En cas d’échec, **Voir l’erreur** rejoint la cellule fautive, même quand elle est une dépendance du calcul demandé. La vue Édition montre le détail du moteur, qui peut contenir des données du carnet. Les notifications, la lecture et la vue Application utilisent une explication sans trace brute. Corriger la cellule ou la relancer efface le diagnostic précédent.

Pour essayer dans un autre carnet, ajouter une cellule **Rust**, la nommer `calcul` dans ses réglages et y écrire le corps du calcul.

```rust
let total: u64 = (1..=1_000).sum();
json!({"total": total})
```

Créer ensuite une cellule **TypeScript**. Taper `@` et choisir `calcul` pour créer le lien. Compléter le code pour obtenir les deux lignes suivantes.

```typescript
const somme: number = calcul.total
somme * 2
```

Exécuter la cellule TypeScript. Le résultat attendu est **1 001 000**. Les lignes produites par `println!` restent dans l’affichage. La dernière expression de la cellule Rust fournit la valeur transmise.

### Appeler une fonction Rust depuis TypeScript ou JavaScript

Ouvrir **De Rust à TypeScript** et choisir **Tout exécuter**. Le contrôle TypeScript appelle deux fois la même fonction Rust. Il vérifie qu’un panier moyen de 30 € est obtenu pour trois commandes et que le calcul accepte une journée sans vente.

Exécuter une cellule Rust et appeler ses fonctions depuis TypeScript sont deux capacités distinctes. Si le profil actif ne permet pas ces appels, Trame propose un profil compatible. **Autoriser et exécuter** réinitialise les résultats affichés et relance le calcul. Si aucun profil ne convient, vérifier le serveur et le port ouverts. Après une mise à jour des profils, redémarrer le serveur concerné avec `npm run start:podman` puis choisir **Réessayer**. Un profil personnalisé doit activer `rustFunctions`.

Pour un essai à partir de zéro, nommer une cellule Rust `rust` et exécuter le code suivant avec Podman.

```rust
/// Message de bienvenue.
pub fn main() -> &'static str {
    "Hello World!"
}
```

Cliquer sur **Utiliser en TypeScript** sous la fonction, ou taper `rust.` dans une cellule JavaScript ou TypeScript et sélectionner **main**. La sélection crée le lien vers la cellule et affiche sa version. Coller le code seul ne crée aucun lien.

```typescript
const message: string = rust.main()
console.log(message)
message
```

Le calcul renvoie **Hello World!**. L’appel est synchrone. Les fonctions publiques compatibles apparaissent après exécution de la cellule Rust. Une fonction privée reste locale. Pour récupérer uniquement la valeur de la cellule, terminer la cellule Rust par `main()` et choisir sa valeur via `@` dans une autre cellule. Pour une même source et un même destinataire, choisir entre la valeur et les fonctions. Voir les [types et limites](./runners/README.md#fonctions-rust).

## Cinq essais de prise en main

| Carnet | Geste | Résultat attendu avec les données fictives |
| --- | --- | --- |
| Analyse des ventes | Cliquer sur **Tout exécuter**, puis basculer le graphique en barres. | 389 450 € de chiffre d’affaires, décembre en tête à 49 600 €. |
| Suivi des livraisons | Choisir **Application** puis **Actualiser**. Passer le seuil de 48 à 72 heures et actualiser à nouveau. | Les trois relances passent à une, la commande 1841. La commande 1843 reste signalée sans suivi. Les brouillons restent dans le carnet. |
| Atelier multilangage | Lancer le carnet puis ouvrir le menu du bloc `bulletin` et choisir **Voir les dépendances**. | Python crée les données, SQL les classe, JavaScript calcule la moyenne, TypeScript affiche 16.3 °C. |
| De Python à TypeScript | Exécuter la cellule `commande`. | TypeScript appelle la fonction Python `total(150, 4)` et vérifie que le retour vaut 600. |
| De Rust à TypeScript | Exécuter le carnet avec Podman. | TypeScript appelle deux fois la moyenne écrite en Rust et vérifie aussi le cas du tableau vide. |
| Simulation Rust | Autoriser Podman, ouvrir **Application**, cliquer sur **Actualiser**, puis passer le stock de 80 à 85 unités et actualiser à nouveau. | Sur dix millions de scénarios fictifs, le risque à sept jours passe de 50 % à 25,92 %. |

Dans **Analyse des ventes**, le graphique présente le chiffre d’affaires et sa variation annuelle. Le tableau source puis la requête SQL se trouvent plus bas. En édition, cliquer sur le titre du tableau ou du graphique pour le configurer. Ouvrir son menu puis **Versions** pour retrouver son historique. Les en-têtes affichent des libellés lisibles comme « CA 2026 ». L’édition des données et le SQL conservent le nom d’origine `ca_2026`.

En haut du carnet, choisir **Édition**, **Lecture** ou **Application**. Sur un petit écran, ouvrir le sélecteur de vue à côté de la navigation. Le sommaire **Dans ce carnet** reprend les cellules dans leur ordre d’affichage. La commande **Rechercher** permet aussi de les retrouver par numéro. Pour lire les valeurs du graphique au clavier, placer le focus sur le tracé et utiliser les flèches gauche et droite.

Pour partir d’une page vide, créer un carnet puis coller directement les lignes de [ventes.csv](./exemples/ventes.csv) avec les titres. Accepter **Importer le tableau** puis choisir **Graphique** sous le tableau. La première série totalise 120 000. Cliquer sur le nom du graphique pour choisir les axes, l’unité et la série de comparaison. Dans les réglages du graphique, choisir la somme, la moyenne, la dernière valeur dans l’ordre des lignes ou aucun indicateur. Les deux séries utilisent le même calcul.

### Formater une cellule

En édition, cliquer sur **Formater** ou utiliser **Option + Maj + F** sur Mac et **Alt + Maj + F** sur Windows ou Linux. Le formatage concerne la cellule entière en SQL, Python, Rust, JavaScript, TypeScript ou JSON. Pour un tableau intégré, ouvrir **Modifier les données JSON**. Le même bouton est disponible dans la requête SQL d’une copie DuckLake.

Le formatage s’effectue dans le navigateur, sans exécuter le code. Une modification marque les résultats concernés **À relancer**. **Annuler** restaure le texte précédent en une étape. Si vous continuez à écrire pendant le formatage, Trame conserve votre saisie.

## Du fichier à la requête

1. Importer [ventes.csv](./exemples/ventes.csv) dans un nouveau carnet. On peut aussi déposer un classeur `.xlsx` et choisir une feuille. La première ligne fournit les titres de colonnes. Trame donne au tableau un nom unique utilisable dans les autres cellules.
2. Sous le tableau, ouvrir **Interroger en SQL**, choisir **Somme**, puis **ca_2026**. Vérifier la requête et cliquer sur **Créer et exécuter**. Le résultat vaut 120 000. Le calcul porte sur toutes les lignes qui satisfont le filtre. Avec SQLite, le formulaire ajoute `LIMIT 100` aux aperçus et aux regroupements. Avec DuckDB, il conserve toutes les lignes et tous les groupes.
3. La nouvelle cellule SQL peut être modifiée ou reliée à un graphique. Pour croiser deux fichiers, importer les deux puis sélectionner le second tableau après `JOIN` avec `@`. Pour deux feuilles d’un même classeur, l’importer deux fois. La sélection lie la source par son identifiant et l’éditeur suggère les colonnes disponibles. Pour une requête collée, vérifier les **Entrées liées** dans **Configurer**.
4. Remplacer le fichier source pour réutiliser l’analyse. Les changements de colonnes ou de types détectés sur les tables liées demandent confirmation. L’actualisation recalcule les résultats marqués **À relancer**.

Par défaut, la lecture et le calcul utilisent le navigateur. SQLite crée les tables temporaires nécessaires à partir des entrées liées, sans base à installer. Les valeurs d’un filtre saisi dans le formulaire deviennent du texte dans la requête et figurent donc dans les exports du carnet et du modèle.

### Choisir le moteur SQL

SQLite reste le choix par défaut. Pour essayer DuckDB, ouvrir **Analyse des ventes**, puis **Interroger en SQL** sous le tableau `ventes`. Sélectionner **DuckDB**, **Médiane** et `ca_2026`, puis **Créer et exécuter**. La médiane des douze mois vaut **33 050 €**. Le moteur peut ensuite être changé dans les réglages de la cellule. Vérifier que la requête est compatible avec le dialecte choisi.

### Conserver les versions d’un grand fichier avec DuckLake

1. Démarrer avec `npm run trame -- --lake`. Importer un CSV, TSV ou Parquet lié. Un CSV de 200 Mio est automatiquement lié. Pour un petit fichier, choisir **Lier un CSV ou TSV**.
2. Sous la cellule du fichier, choisir **Versionner la table** puis **Créer et utiliser la table versionnée**. Le serveur lit le fichier complet une fois et conserve la table dans un volume Podman. Pour une copie créée avec une version antérieure de Trame, choisir **Ouvrir la copie** puis **Utiliser dans le carnet**. Sans cette activation, la source reste le fichier.
3. Enregistrer une étape dans **Versions locales** après activation. À la réouverture depuis le même navigateur et la même adresse, exécuter la table ou le carnet. Le fichier original n’est plus nécessaire. Le simple fait d’ouvrir une sauvegarde ne déclenche aucune requête privée.
4. Utiliser **Interroger en SQL** sur le tableau. La cellule DuckDB lit le nom habituel de la source. Par exemple, pour une table nommée `table_csv`, exécuter la requête suivante.

```sql
SELECT "Nature culture" AS nature, count(*) AS nb
FROM table_csv
GROUP BY "Nature culture"
ORDER BY nb DESC;
```

5. Dans **Historique**, choisir **Remplacer une valeur**. Sélectionner la colonne, saisir `L` puis `LOL` et choisir **Créer une version**. La correction s’applique aux correspondances exactes dans la table versionnée. Pour remplacer un NULL SQL, cocher **Valeurs manquantes (NULL)**. Saisir le mot `NULL` cible le texte et laisser le champ vide cible une chaîne vide. Le fichier d’origine reste intact. **Comparer à la v1** indique le nombre de lignes modifiées et les valeurs avant et après pour ce remplacement.
6. Relancer la requête pour lire la table corrigée. Pour relire l’original, écrire `FROM table_csv@v1` ou choisir la version dans **Versions des sources**. Après lecture de la table, la saisie de `table_csv@` propose les instantanés connus avec leur date et le nombre de lignes corrigées. La version consultée dans **Historique** ne modifie pas les requêtes. Enregistrer à nouveau le carnet pour retrouver les modifications du SQL.

Pour piloter la requête depuis la vue Application, ajouter un paramètre numérique `seuil`. Dans une cellule DuckDB, lier la table `ventes` et le paramètre dans **Entrées**. La requête suivante relit la première version à chaque changement du seuil.

```sql
SELECT count(*) AS ventes_retenues
FROM ventes@v1
WHERE prix_eur >= (SELECT value FROM seuil);
```

**Limites actuelles.** Une requête sur une table versionnée accepte un seul SELECT DuckDB, éventuellement avec WITH, et une seule table versionnée à un seul instantané. Le moteur traite les données sur le serveur local même si le carnet utilise le navigateur. Les grands SELECT deviennent des aperçus de 50 lignes maximum au-delà de 1 000 lignes ou 2 Mio. La cellule DuckDB suivante relit toutes les lignes grâce à la définition de la vue. Pour combiner plusieurs sources ou utiliser Python, produire des résultats réduits dans des cellules SQL séparées. **Tout exécuter** n’écrit pas dans DuckLake.

**Conservation locale.** La table et ses versions restent sur disque jusqu’à leur suppression. Les sauvegardes locales de ce carnet partagent la table. Le fichier `.trame.json` conserve une référence publique sans la table ni sa clé d’accès. Une table recréée, même de nom identique, n’est jamais substituée à une table manquante. Pour retrouver le fonctionnement sur fichier, retirer les références fixes à la table puis choisir **Revenir au fichier lié**. Cette action conserve le volume. Pour l’effacer, choisir **Supprimer la table versionnée** puis **Supprimer toutes les versions** avant de supprimer le carnet ou les données du navigateur. Voir [le stockage local](./tools/lake/README.md).

### Interroger un gros CSV, un TSV ou un fichier Parquet

1. Utiliser **Charger un fichier** dans une cellule Données ou **Importer un fichier** dans la barre latérale. Au-delà de 5 Mio, Trame lie automatiquement les CSV et TSV. Pour un fichier plus petit, choisir **Lier un CSV ou TSV** pour éviter de l’intégrer au carnet. Les fichiers Parquet sont toujours liés.
2. Vérifier les titres et les premières valeurs dans l’aperçu de 50 lignes au maximum. Pour les fichiers texte, utiliser de l’UTF-8 sans compression, avec les noms de colonnes en première ligne. DuckDB détecte le séparateur des CSV et utilise la tabulation pour les TSV. Les types sont déduits d’un échantillon.
   Une cellule Données remplacée garde son nom et sa position. Si une cellule a besoin du tableau intégré, par exemple pour le modifier ou lire une version précise, Trame propose en mode Édition de lier le fichier juste en dessous en conservant le tableau et ses calculs.
3. Sous l’aperçu, choisir **Interroger en SQL**, puis **Nombre de lignes** et **Créer et exécuter**. DuckDB interroge le fichier entier. Pour une source nommée `table_csv`, la requête est `SELECT COUNT(*) AS lignes FROM table_csv`.
4. Pour croiser ce fichier avec un autre tableau, saisir `@` après `JOIN` et préciser la clé de jointure. Pour alimenter un graphique ou un autre langage, calculer une somme ou un regroupement qui tient dans le carnet.

Dans le navigateur, DuckDB accède au fichier dans l’onglet. Avec Podman, le serveur reçoit le fichier entier dès l’aperçu. Le profil Analyse transfère le fichier entier à chaque lecture. Le profil Jupyter réutilise le dernier lot de fichiers envoyé au serveur local pour DuckDB et Python en mode reproductible. Il le libère à la fermeture du carnet ou après 10 minutes d’inactivité. Trame conserve le nom de la cellule et les liens dans le document. Le nom du fichier, son contenu et son aperçu ne sont pas inclus automatiquement dans les sauvegardes. **Copier l’aperçu** crée des données intégrées qui seront exportées, comme pour les tableaux CSV et Excel. Après réouverture du carnet ou effacement des résultats, cliquer sur **Relier un fichier** dans la cellule source et sélectionner le fichier du même format. L’historique des aperçus ne permet pas de retrouver une ancienne version du fichier.

### Renommer des colonnes et réutiliser toutes les lignes

**Essai sans fichier de données.** Importer [Ventes simulées](./exemples/ventes-simulees.trame.json) et choisir **Tout exécuter**. Les 50 prix visibles sont inférieurs à 150 000 €. Sur les 100 000 ventes fictives, 50 000 atteignent pourtant 300 000 €. En mode **Application**, déplacer le seuil à 400 000 € puis choisir **Actualiser**. Le résultat passe à 25 000 ventes.

Le [carnet Mutations foncières](./exemples/mutations-foncieres.trame.json) contient une source CSV à relier, une vue et un regroupement. Pour le faire dans un carnet existant, créer une cellule DuckDB appelée `requete`, lier `table_csv` et y écrire le SELECT qui définit les colonnes.

```sql
SELECT "Date mutation" AS date_mutation,
       "Nature mutation" AS nature_mutation,
       "Valeur fonciere" AS valeur_fonciere
FROM table_csv;
```

Exécuter la cellule directement. Pour un seul `SELECT`, éventuellement précédé de `WITH`, Trame garde le résultat complet jusqu’à 10 000 lignes et 2 Mio de JSON. Dès que l’un des deux plafonds est dépassé, **Aperçu automatique** affiche les 50 premières lignes au maximum. Le SQL du carnet reste inchangé. Un `LIMIT` écrit dans le SQL restreint aussi les calculs suivants.

Le tri, la pagination et l’export du tableau portent sur les lignes affichées. Pour trier l’ensemble, utiliser `ORDER BY` dans le SQL. Pour connaître le total, choisir **Interroger en SQL** puis **Nombre de lignes**. Aucun comptage supplémentaire n’est lancé lors de l’aperçu. Si une seule ligne dépasse 2 Mio, réduire les valeurs ou sélectionner moins de colonnes.

Sous la vue, choisir **Interroger en SQL**. Pour écrire soi-même la requête dans une autre cellule DuckDB, taper `@` après `FROM` puis sélectionner `requete`. La sélection crée le lien. Le texte final contient le nom seul.

```sql
SELECT nature_mutation, COUNT(*) AS nb_lignes
FROM requete
GROUP BY nature_mutation
ORDER BY nb_lignes DESC;
```

DuckDB recrée les vues liées dans la connexion de chaque calcul. Même si plusieurs vues se suivent, la requête finale utilise toutes leurs lignes. Une expression comme `random()` peut donc donner des valeurs différentes à chaque lecture. Pour conserver ce fonctionnement même avec un petit résultat, cocher **Configurer** puis **Utiliser comme vue**. Sans cette option, une prochaine exécution qui tient dans les deux plafonds fournira à nouveau une table complète.

La vue est en lecture seule. La sauvegarde du carnet conserve le SELECT et ses liens. Après réouverture, relier le CSV. Le registre conserve la provenance et les aperçus. Les références comme `requete@v1` nécessitent une révision complète. Une ancienne révision complète reste accessible si une exécution ultérieure produit un aperçu automatique. Les fichiers sources sont accessibles au moteur qui exécute la requête, y compris via Podman si ce profil est choisi. Renommer ou masquer une colonne dans une vue ne limite pas les droits de lecture du fichier.

## Analyser un tableau sans code

Ouvrir **Variables** dans la barre du haut, sélectionner le tableau puis la colonne à analyser. Trame compte les valeurs manquantes et distinctes et indique combien de lignes contiennent un nombre. Si les nombres représentent plus de la moitié des valeurs renseignées, Trame calcule les extrêmes, la médiane et la moyenne sur ces seuls nombres. Par exemple, pour `10`, `N/A`, `20` et une ligne vide, Trame retient 2 lignes sur 4 et affiche une moyenne de 15. Les textes et les booléens ne sont pas convertis en nombres.

Pour un fichier lié, cette analyse porte sur l’aperçu. Utiliser une requête DuckDB pour calculer sur le fichier entier.

Dans **… → Comparer les résultats**, prendre une référence, remplacer les données ou changer un paramètre puis actualiser. La clé de comparaison identifie une ligne même si sa position a changé. Vérifier le choix proposé, par exemple `id` pour une commande. Les clés absentes ou dupliquées sont signalées. Les compteurs portent sur les résultats disponibles et l’aperçu détaille trois lignes par catégorie et trois colonnes par ligne.

### Contrôler la qualité des données

Ouvrir le [carnet de démonstration](./exemples/controle-commandes.trame.json) et lancer **Tout exécuter**. Le résultat attendu est un contrôle conforme, une alerte pour un montant absent et une erreur pour la référence C102 en double. Corriger la seconde référence C102 en C103 et saisir un montant pour C104, puis relancer les contrôles.

Insérer **Contrôle qualité** avec le bouton **+** ou la commande `/qualite`. Choisir un tableau, la colonne, la règle et le niveau **Alerte** ou **Erreur**, puis exécuter la cellule. La règle est enregistrée dans le carnet. Le verdict se périme quand sa source change. **Erreur** signale un écart jugé critique par l’auteur du carnet. Les autres calculs continuent. Une erreur d’exécution du moteur, elle, arrête le calcul.

| Règle | Interprétation |
| --- | --- |
| Valeurs obligatoires | Seuls les NULL SQL sont manquants. Le texte vide compte comme une valeur. |
| Valeurs uniques | Compter les occurrences en trop, hors NULL. Trois lignes avec la même valeur donnent deux répétitions. |
| Minimum ou maximum autorisé | La borne est incluse. Une valeur non numérique ou non finie est une anomalie. Les NULL sont ignorés. |
| Valeurs autorisées | Une valeur par ligne, avec respect des espaces et des majuscules. Le texte vide a sa propre option. Les NULL sont ignorés. |
| Variation du total | Sur une table DuckLake sélectionnée directement, comparer la somme de la colonne à celle de la version précédente. Le seuil en pourcentage s’applique aux hausses et aux baisses. |

DuckDB lit la source complète, y compris derrière une vue ou un fichier lié. Pour un tableau issu de Python, TypeScript ou Rust, le contrôle porte sur les lignes effectivement renvoyées par la cellule. Le verdict contient une seule ligne agrégée. En cas d’écart, **Interroger les anomalies en SQL** crée et exécute une requête éditable limitée à 20 lignes. Pour les doublons, elle montre les membres des groupes concernés, y compris la première occurrence. Le contrôle continue de suivre sa source après une correction. La requête d’inspection reste celle de la règle au moment de sa création.

La variation lit deux agrégats sur des versions précises et conserve les deux numéros dans le registre. Elle nécessite des valeurs numériques dans les deux versions. Les sommes utilisent la double précision et ignorent les NULL. Deux totaux nuls donnent 0 %. Si seul le total de départ est nul, Trame signale l’écart sans inventer de pourcentage. Une variation porte sur des totaux et n’a donc pas de liste de lignes fautives.

La vue Application et le rapport PDF récapitulent les contrôles actifs, en distinguant les résultats à actualiser, les tables vides et les calculs en échec. Les règles et les valeurs autorisées figurent dans le fichier de travail partagé. Vérifier leur contenu avant de diffuser le carnet.

## Versions des résultats et fonctions partagées

Le bouton **Variables** ouvre le panneau **Variables et fonctions**. Il affiche les résultats nommés du carnet et les fonctions Python et Rust publiées. La recherche porte sur les noms, langages et signatures. Les variables internes aux moteurs restent en dehors de cet explorateur. Cliquer sur **v1**, **v2** ou une autre version pour consulter son heure, sa valeur et les versions exactes des entrées déclarées. Une erreur laisse la dernière réussite consultable. Consulter une ancienne version ne change pas le résultat actif. **Copier dans le carnet** transforme un ancien tableau en données intégrées et exportables.

Dans le détail d’une version de la cellule appelante, **Appels de fonctions** indique la cellule et la version utilisées, le nombre d’appels réussis et les types du dernier échange. Le relevé ne copie ni les arguments ni le retour. Le résultat final de la cellule suit la politique ordinaire du registre. Cette vue est disponible pour les fonctions Python et Rust publiées, appelées depuis JavaScript ou TypeScript avec un moteur à jour.

Le [registre de session](./libs/domain/REGISTRY.md) est temporaire. **Journal d’activité → Effacer les résultats et le journal** le vide aussi pour les cellules supprimées. Les versions locales du document et les exports du carnet excluent le registre. **Exporter les métadonnées** produit à la demande un fichier séparé pour [examiner la provenance dans DuckDB](./tools/REGISTRY.md). Il contient les noms et les liens, sans valeurs, documentation des fonctions ni code.

### Choisir une version en SQL

Dans **Analyse des ventes**, modifier une valeur du tableau pour publier une deuxième version. Sous la requête **meilleurs_mois**, ouvrir **Versions des sources**, choisir la version 1 de `ventes`, appliquer et exécuter la cellule. Choisir **Suivre la dernière version** pour revenir aux ventes courantes. Dans **Variables**, le bouton **Interroger la v1 en SQL** prépare directement une nouvelle requête sur la sélection. Le formulaire **Interroger en SQL** propose aussi le choix de version.

Dans le code, saisir `FROM @` ou `JOIN @` pour choisir une table. Saisir `FROM ventes@` pour voir les versions disponibles dans cet onglet, de la plus récente à la plus ancienne. Filtrer avec `@v1` par exemple, puis valider avec Entrée ou Tab. Le choix lie aussi la table à la cellule. Sans suffixe, `FROM ventes` suit la dernière version.

Trame reconnaît `FROM ventes VERSION AS OF 1` et `FROM ventes@v1`. Les tables versionnées sur le serveur utilisent les numéros persistants de DuckLake et une seule version par requête. La jointure suivante concerne deux résultats du registre de session. Les noms simples et les noms entre guillemets sont acceptés. Donner un alias à chaque table pour comparer les versions ou utiliser une expression `WITH`.

```sql
SELECT courant.mois, ancien.ca_2026 AS avant, courant.ca_2026 AS maintenant
FROM ventes AS courant
JOIN ventes VERSION AS OF 1 AS ancien ON ancien.mois = courant.mois
WHERE courant.ca_2026 <> ancien.ca_2026;
```

Le registre conserve les versions réellement utilisées. Exécuter uniquement une requête qui lit une version fixe ne relance pas le producteur. Modifier les données actuelles invalide les calculs qui les suivent. **Tout exécuter** continue à exécuter toutes les cellules du carnet.

Pour les résultats de session, les numéros commencent à 1 pour chaque cellule et chaque session. Le texte de la requête est sauvegardé, les instantanés restent en mémoire avec un budget partagé de 16 Mio. Une version absente ou évincée provoque une erreur. Après réouverture ou effacement, choisir explicitement **Versions des sources** puis **Relier à cette session** pour accepter les nouvelles données. Pour conserver un ancien tableau, utiliser **Copier dans le carnet** puis lier cette copie. L’historique d’un fichier lié contient seulement son aperçu. Pour versionner un agrégat, utiliser la sortie de sa requête DuckDB.

### Modifier une table et suivre ses versions

Pour essayer, importer [Simuler une remise sans la cumuler](./exemples/remise-versionnee.trame.json). Cliquer sur **Tout exécuter** puis ouvrir **Versions de la table**. Le fauteuil passe de 100 € à 90 €. En mode **Application**, passer de 10 à 20 % et cliquer deux fois sur **Actualiser**. Le prix reste à 80 €.

Dans une nouvelle cellule **SQL DuckDB**, saisir `UPDATE @` et choisir un résultat SQL ou un tableau de données intégré. La sélection lie la table à la cellule. Si `requete_table_csv` contient déjà les effectifs par nature de culture, exécuter cette instruction seule.

```sql
UPDATE requete_table_csv SET Nature = 'LOL' WHERE Nature = 'L';
```

Si la version courante est v4, la table passe à v5. La cellule d’écriture affiche un reçu avec le nombre **total** de lignes après modification. **Versions de la table** permet de consulter l’état avant et après, l’heure, les entrées et la cellule responsable. Pour comparer les deux versions sans rejouer le calcul, lier la table dans une autre cellule SQL.

```sql
SELECT 'avant' AS etat, Nature, nb FROM requete_table_csv@v4 WHERE Nature = 'L'
UNION ALL
SELECT 'après' AS etat, Nature, nb FROM requete_table_csv@v5 WHERE Nature = 'LOL';
```

- Chaque `UPDATE`, `INSERT INTO` ou `DELETE FROM` direct réussi crée une version, même si aucune ligne ne change. Utiliser une seule instruction par cellule et un nom de table simple. Les versions historiques sont en lecture seule. Les scripts qui commencent par `WITH`, `CREATE` ou `BEGIN` ne publient aucune modification des entrées.
- Le moteur travaille sur une copie temporaire. Si le calcul échoue ou est interrompu, aucune écriture n’est publiée. Les lecteurs de la version courante sont à actualiser. Ceux qui ciblent une version précise gardent leur résultat.
- Relancer uniquement la cellule d’écriture applique à nouveau l’opération à la dernière version. Relancer la cellule source recrée la table à partir de ses données ou de sa requête. **Tout exécuter** rejoue le carnet. Placer les lectures du résultat modifié après les écritures.
- En mode reproductible, **Actualiser** recalcule les lectures périmées sans répéter les écritures déjà appliquées. Si une écriture ou son paramètre a changé, l’actualisation du carnet reconstruit la table concernée et rejoue ses écritures actives dans l’ordre du plan. Si la relance d’une seule branche risque d’appliquer deux fois une écriture, Trame la bloque.
- Les fichiers CSV, TSV et Parquet liés restent intacts. Pour les gros fichiers, commencer par un agrégat ou un extrait. La table complète après modification doit tenir dans les 2 Mio de résultat JSON du moteur et, sous Podman, dans 10 000 lignes. Les colonnes doivent contenir des valeurs simples et de type homogène. Pour relire les colonnes d’une table vidée par `DELETE`, utiliser DuckDB.

**Avant de partager**, vérifier les données intégrées d’origine. Un `DELETE` ne retire aucune ligne du fichier `.trame.json` exporté. Les instantanés et les reçus restent en mémoire. Après réouverture, une référence à une version de l’ancienne session bloque le plan avant son premier calcul. En mode Édition, exécuter la source séparément, vérifier la version à utiliser dans **Versions des sources**, puis choisir **Relier à cette session**.

### Fonctions partagées

Exécuter la cellule Python, puis choisir **Utiliser en TypeScript** ou saisir `@` dans une cellule JavaScript ou TypeScript et sélectionner la fonction. La suggestion indique la signature, la source et sa version.

- En **Reproductible** (par défaut), le navigateur et les profils Podman **Analyse** et **Jupyter** reconstruisent la définition autonome avec les arguments fournis. Le reste de la cellule ne s’exécute pas à nouveau.
- En **Interactif**, le navigateur et le profil **Jupyter** à jour appellent la définition dans sa session Python. Elle retrouve ses imports, ses autres fonctions et les variables à leur valeur actuelle. Elle peut aussi les modifier. La version identifie la définition, sans figer la mémoire du kernel.

Pour essayer, ouvrir [Simuler une hausse de prix](./exemples/numpy-typescript.trame.json) avec **Importer un fichier**. Dans **Outils du carnet**, ouvrir **Mode de calcul** et activer **Interactif**. Choisir **Tout exécuter** après avoir vérifié le code. NumPy et le coefficient sont définis dans une première cellule, la fonction dans une deuxième. La cellule TypeScript appelle `analyser([10, 20, 30])` et affiche le prix ajusté de **24 €**. Remplacer le coefficient `1.2` par `1.5` et tout relancer pour obtenir **30 €**.

Une autre définition du même nom remplace la précédente dans la session. Une ancienne liaison est refusée. Relancer la cellule voulue ou choisir la nouvelle définition avec `@`. Après expiration, **Tout exécuter** redémarre la session. Déclarer explicitement les dépendances pour que le carnet sache quoi recalculer.

Chaque appel accepte 2 Mio d’arguments et 2 Mio de retour JSON. Pour un grand tableau, le conserver dans une variable Python et appeler une fonction qui renvoie un agrégat. Les fichiers liés restent accessibles via DuckDB. Les [règles du pont Python](./libs/kernels/README.md) détaillent les limites.

Pour vérifier un changement d’environnement, ouvrir **De Python à TypeScript** et exécuter `commande` dans le navigateur. Passer à **Podman (Analyse)** ou **Podman (Jupyter)** et relancer `commande`. Trame recalcule `tarifs`, puis TypeScript appelle `total(150, 4)` et renvoie `600`. La liaison existante suffit. Pour mettre à jour un ancien profil, voir [les fonctions Python sous Podman](./runners/README.md#fonctions-python).

## Transmettre un travail

### Donner un outil à un collègue

Pour essayer le parcours du destinataire, importer [l’application de suivi des livraisons](./exemples/livraisons.app.trame.json) dans Trame. Les deux tableaux fictifs sont inclus. Passer le seuil de 48 à 72 heures puis actualiser pour voir les trois relances se réduire à une.

1. Dans un carnet, ajouter un **Paramètre** depuis la flèche à côté de **Ajouter** ou avec `/param`. Choisir un nombre, un curseur, une date, un texte, une liste ou une case à cocher. Insérer sa valeur avec `@` dans le calcul et dans les notes.
2. Choisir **Partager → Application Trame**. Le fichier `.app.trame.json` contient le code, les réglages, les notes et les valeurs des paramètres. Les cellules de données sont vidées par défaut. Activer la case d’inclusion uniquement pour transmettre les tableaux intégrés. Les fichiers liés (CSV, TSV et Parquet) devront être sélectionnés à nouveau.
3. Le destinataire utilise **Importer un fichier** dans Trame. Les champs et les fichiers apparaissent en premier. Vérifier le code en vue **Édition** avant de faire confiance au carnet, puis lancer **Actualiser**. Cette présentation laisse le code accessible. Elle ne crée ni lien hébergé ni contrôle d’accès.

### Remettre un compte rendu

Exécuter les calculs, ouvrir **Partager → Rapport PDF**, décocher les sections à masquer puis utiliser **Imprimer ou enregistrer en PDF** et choisir la destination PDF du navigateur. Les cellules de données, le code des calculs, les sorties standard et les résultats périmés ou en erreur sont exclus. Les notes peuvent citer une valeur et les résultats peuvent contenir des données sensibles. Les tableaux de résultats présentent un extrait signalé au-delà de 50 lignes ou 8 colonnes. Les textes de plus de 3 000 caractères sont abrégés.

### Exporter les fichiers de travail

Le menu **Partager** propose également quatre formats de travail. Tous excluent le journal et les résultats calculés.

- **Carnet Trame** conserve le document, ses données intégrées et ses liens dans un fichier `.trame.json`. C’est le format de reprise.
- **Modèle Trame** vide les cellules de données. Le titre, les noms de cellules, les règles, les notes, le code, les paramètres et les réglages graphiques restent dans le document. Vérifier tout contenu sensible écrit à ces endroits. Ce format ne réalise aucune anonymisation.
- **Jupyter** conserve les sources au format `.ipynb` et les liens Trame en métadonnées. Dans Jupyter, prévoir un noyau principal. Les autres langages et les configurations restent sous forme de blocs bruts. Voir [les règles de conversion et les versions locales](./apps/web/VERSIONS.md).
- **Document Markdown** contient le texte, les données et le code pour la lecture. Il ne restitue pas le carnet interactif.

Une sortie tabulaire peut aussi être téléchargée séparément en CSV. Le tri d’affichage laisse l’ordre de calcul et l’ordre du CSV inchangés.

**Pour rejouer le travail avec d’autres données**, importer le [modèle de livraisons](./exemples/livraisons-modele.trame.json). Charger [commandes.csv](./exemples/commandes.csv) et [suivi.csv](./exemples/suivi.csv) aux emplacements du même nom. Le curseur du seuil est déjà inclus. Vérifier le code avant d’autoriser sa première exécution. Un import, une restauration et une proposition IA s’ouvrent sans exécuter le code.

## Importer des données ou de la documentation

**Importer un fichier** accepte le dépôt d’un fichier ou le collage de lignes. La lecture des tableaux s’effectue dans un worker local. Chaque tableau retenu devient une cellule de données. Le bouton **Interroger en SQL** sous la table propose une requête sur ces données. La sauvegarde du carnet inclut les valeurs des tableaux intégrés. Les [fichiers liés](#interroger-un-gros-csv-un-tsv-ou-un-fichier-parquet) restent hors du carnet.

- **Excel**. Choisir les feuilles dans l’aperçu, vérifier les premières lignes et ajuster **Ligne des titres** si le classeur contient un en-tête de présentation. Les lignes et colonnes entièrement vides sont ignorées. L’aperçu signale les titres renommés et les cellules en erreur ou sans valeur de formule enregistrée. Trame ne recalcule aucune formule. Recalculer puis enregistrer le classeur dans Excel si nécessaire. Pour un ancien fichier `.xls`, enregistrer d’abord une copie en `.xlsx`.
- **JSON**. Charger une liste d’objets, un objet ou un export contenant des listes nommées comme `{"ventes":[{"id":1}],"clients":[{"nom":"Lina"}]}`. Dans ce dernier cas, seules les listes d’objets à la racine fournissent des tableaux. Les clés absentes donnent `NULL` en SQL. Dans les lignes, les objets et listes deviennent du texte JSON, accessible avec `json_extract` dans SQLite. Pour un objet par ligne, choisir un fichier `.jsonl` ou `.ndjson` en UTF-8.
- **Markdown**. Déposer un fichier UTF-8 `.md` ou `.markdown` pour obtenir une note modifiable dans le carnet actif. Les exemples de code restent du texte. Les images externes restent masquées.
- **GeoJSON**. Charger une `FeatureCollection` ou une `Feature` en `.geojson` ou en `.json`. Les propriétés deviennent des colonnes. Les champs `feature_id`, `geometry_type` et `geometry` (texte JSON) conservent l’identifiant et la géométrie. Pour les points, filtrer directement les coordonnées en degrés avec `SELECT * FROM sites WHERE longitude BETWEEN 2 AND 3 AND latitude BETWEEN 48 AND 49` après import de `sites.geojson`. Pour un tableau de 1 000 points au plus, la vue **Position** affiche les coordonnées hors ligne. Les autres géométries ont des coordonnées scalaires nulles. En cas de conflit, le nom de propriété reçoit le préfixe `property_`.
- **SQLite**. Déposer une sauvegarde complète `.db`, `.sqlite` ou `.sqlite3`. Prévisualiser les tables puis cocher celles à copier. Les tables importées sont des instantanés indépendants du fichier, sans index ni contraintes. Les vues, tables virtuelles, tables vides et colonnes générées ne sont pas prises en charge. La lecture refuse les valeurs binaires BLOB et préserve en texte les grands entiers hors de la plage exacte de JavaScript. Le journal WAL d’une base ouverte n’est pas lu.
- **Plusieurs tableaux**. Cliquer sur un nom affiche l’aperçu. Cocher les tableaux à ajouter puis importer. Une seule annulation retire le lot. Pour remplacer une source existante, choisir un seul tableau. Les calculs liés gardent le même nom de source.
- **Images**. Utiliser **Insérer une image** ou coller une capture dans une note. Le dépôt sur le carnet crée une nouvelle note. Remplacer le texte « Image » par une description. Les images font partie du carnet et des exports, y compris les modèles et les applications sans tableaux. Retirer au préalable les métadonnées sensibles comme la localisation. Les images distantes ne sont pas téléchargées.

### Remplacer une source et actualiser les résultats

Dans le menu de la cellule, choisir **Remplacer les données**. Vérifier les changements de colonnes signalés. L’identité de la source est conservée. Le bouton **Relancer** de la notification et **Relancer les calculs liés** dans le menu mettent à jour les branches actives qui dépendent de la nouvelle source, y compris les prérequis manquants d’une jointure. Une lecture figée comme `ventes@v1` conserve sa version. La relance s’arrête à la première erreur. Le remplacement seul ne lance aucun code utilisateur. Un fichier lié peut être remplacé par un autre fichier du même format.

## Écrire et exécuter

- Dans un nouveau carnet, écrire directement dans la première note ou choisir **Importer un fichier**, **Écrire une requête SQL** ou **Ajouter un paramètre**.
- **Ajouter** permet de saisir ou coller du texte. La flèche permet de choisir le type. Sur un petit écran, utiliser le bouton **+**. La détection locale propose une conversion pour le code et les tableaux reconnaissables. Un texte ambigu reste en Markdown. Le menu de cellule permet également une conversion manuelle.
- Ouvrir **Rechercher** depuis la barre latérale, avec **⌘ K** sur Mac ou **Ctrl + K** sur Windows et Linux. Chercher une action, un carnet ou une cellule par nom, langage ou numéro, par exemple `#4`. Les flèches changent la sélection, **Entrée** valide et **Échap** ferme. La palette du mode Application masque la liste des cellules et des carnets.
- Taper `/` en début de cellule pour choisir une commande, par exemple `/python`, `/rust`, `/sql`, `/param` ou `/import`. **Option + I** sur Mac ou **Ctrl + Espace** sur Windows et Linux affiche les suggestions et **Tab** les accepte. Double-cliquer sur une note pour l’éditer. Sélectionner du texte puis utiliser la barre de mise en forme pour les titres, le gras, l’italique, les listes, citations et liens. Pour insérer un lien, utiliser **⌘ Maj K** sur Mac ou **Ctrl + Maj + K** sur Windows et Linux. **Valeur** insère une référence dynamique. **Aperçu** montre le rendu pendant la saisie. **Maj + Entrée** termine la note ou exécute la cellule de code active. **Option + Entrée** sur Mac ou **Alt + Entrée** sur Windows et Linux ajoute une cellule sans lancer le calcul.
- Taper `@` puis choisir une sortie. Dans une note, `{{seuil}}` affiche la valeur du paramètre. Si une requête `total` renvoie une seule ligne et une seule colonne, `{{total}}` affiche la valeur calculée, y compris si elle vaut zéro. Les autres tableaux affichent leur nombre de lignes.
- Dans l’éditeur, les valeurs liées sont surlignées en bleu et les fonctions en vert. Survoler le nom pour retrouver sa cellule, son langage, sa version et la signature disponible. Pour aller à la source, placer le curseur sur le nom et appuyer sur **F12**, ou utiliser **⌘ clic** sur Mac et **Ctrl + clic** sur Windows et Linux. Ces repères suivent les liens du carnet et les références reconnues dans le code. Les alias créés à l’exécution peuvent leur échapper.
- Dans les options de la cellule, choisir **Désactiver la cellule**. Le carnet conserve son contenu et suspend les calculs qui en dépendent. Les autres branches restent exécutables, y compris les requêtes SQL sur une version précise encore disponible. En mode interactif, désactiver une cellule de calcul, de données ou de paramètre réinitialise la session partagée. Choisir **Réactiver** puis relancer le calcul.
- Les vues Lecture et Application et le rapport PDF masquent les cellules désactivées et les calculs suspendus. Les fichiers de travail et les applications partagées conservent le contenu des cellules désactivées.
- Pour citer un montant, ouvrir **Valeur**, choisir le tableau, la colonne et la ligne puis vérifier l’aperçu. La ligne 1 de l’interface correspond à l’index 0 dans `{{ventes[0].ca_2026}}`. Avec une seule ligne, `{{total.montant}}` suffit. Les espaces dans un nom de colonne sont autorisés avec `{{ventes[0]["Prix TTC"]}}`. **Nombre de lignes** insère `{{ventes.length}}`, qui donne le nombre seul. Le numéro suit l’ordre du résultat avant le tri visuel. Pour un ordre stable, préciser `ORDER BY` dans la requête SQL. Les références ne modifient pas les blocs de code. Dans un script, le choix crée un lien et insère le nom de la variable. SQLite reçoit un paramètre dans une table à une ligne et une colonne `value`.
- **Ctrl ou ⌘ + Entrée** lance le carnet depuis l’éditeur. Ajouter **Maj** pour actualiser les résultats manquants, périmés ou en erreur. **Ctrl ou ⌘ + F** ouvre la recherche et le remplacement groupé dans les notes et le code. **Ctrl ou ⌘ + S** ouvre l’export.
- **Lecture** masque les éditeurs. **Application** garde les entrées modifiables et masque les tableaux sources. Seul un lancement explicite actualise les calculs. Ces vues ne restreignent pas les droits de la personne qui détient le carnet.
- Selon la valeur, la sortie offre une table, une courbe, des barres, un arbre, du JSON, un indicateur, du Markdown ou une image matricielle intégrée. **Position** projette les latitudes et longitudes sur une grille hors ligne. Les vues de sortie temporaires restent dans la page. Ajouter une cellule Graphique pour conserver ses réglages dans le document.
- Cliquer sur le nom d’une cellule pour définir ses entrées. Le nom de sortie doit commencer par une lettre minuscule et utiliser les caractères `a-z`, `0-9` et `_`. Avant de renommer une cellule ou un paramètre, vérifier la liste des calculs liés et des notes qui utilisent son nom. Leur contenu reste inchangé. Les variables de session utilisées sans liaison explicite peuvent ne pas apparaître dans cette liste.
- En mode **Reproductible**, chaque calcul démarre dans un environnement neuf. La dernière expression produit une valeur JSON réutilisable. Les affichages restent distincts. **… → Dépendances** présente les liens par étape. Seules les sorties concernées sont marquées « À relancer ». Une exécution complète suit les dépendances et s’arrête à la première erreur.
- Dans le navigateur, **… → Mode de calcul → Interactif** partage des variables ou tables par langage pendant la session. Les dépendances implicites échappent au graphe. Actualiser le carnet entier redémarre tous les moteurs et rejoue tous les calculs. Changer de carnet termine la session interactive. Voir [les limites des moteurs](./libs/kernels/README.md).

### Limites actuelles

| Élément | Limite |
| --- | --- |
| Carnet | 8 Mio, 500 cellules, 2 Mio de source par cellule |
| Markdown | 2 Mio, UTF-8. |
| Tableaux intégrés (CSV, TSV, XLSX, JSON, JSONL, NDJSON, GeoJSON et SQLite) | 5 Mio par fichier, 20 000 lignes, 200 colonnes et 100 000 valeurs par tableau, sous réserve de la taille de cellule |
| Excel | 24 Mio décompressés et 500 entrées dans le fichier XLSX. Jusqu’à 500 000 cases au total, y compris les espaces vides entre les cellules. |
| Images dans les notes | PNG, JPEG ou WebP, 2 Mio et 16 mégapixels par image, 32 images par note. L’encodage des images compte dans les 8 Mio du carnet. |
| Fichiers liés (CSV, TSV et Parquet) | Aperçu non vide de 50 lignes au plus, 200 colonnes et 2 Mio au maximum. La taille exploitable dépend de la requête, de la mémoire disponible et, avec Podman, du plafond de transfert du profil. |
| Graphique | 1 000 observations, une série numérique et une comparaison facultative |
| Moteurs | Dans le navigateur, 30 secondes par cellule, chargement compris. Avec Podman, délai défini par profil après réception des fichiers. Dans les deux cas, 2 Mio par résultat et 64 Kio d’affichage |
| Registre | 16 Mio de valeurs sérialisées et 2 Mio de métadonnées, jusqu’à 2 000 révisions par carnet. Les plus anciennes sont évincées en premier. |

## Analyser des données avec Python

NumPy et pandas sont disponibles sur import dans une cellule Python. Par exemple, dans **Analyse des ventes**, relier `ventes` comme entrée avec `@` ou les réglages, puis exécuter ce calcul.

```python
import pandas as pd
import numpy as np

df = pd.DataFrame(ventes)
df["ecart"] = np.subtract(df["ca_2026"], df["ca_2025"])
df[["mois", "ecart"]].sort_values("ecart", ascending=False)
```

La dernière expression devient un tableau réutilisable en SQL. Pour conserver un index, appeler `reset_index()`. Les [règles du moteur Python](./libs/kernels/README.md) précisent les conversions et le chargement à la demande.

## Architecture et confidentialité

| Périmètre | Responsabilité |
| --- | --- |
| [Contrat d’exécution](./libs/execution-contract/README.md) | Bibliothèque Nx commune au domaine, aux adaptateurs et à l’API. Elle définit les moteurs, leurs cibles et les plafonds des échanges. |
| [Domaine](./libs/domain/src) | Le carnet est l’agrégat. Les commandes vérifient les invariants et produisent des événements avec les identifiants concernés. Le graphe interdit les cycles et détermine les résultats à recalculer. |
| [Session](./apps/web/src/lib/session.ts) | Projections en mémoire, exécutions, invalidation, journal des 150 dernières activités et 35 étapes d’annulation. Le journal exclut le code, les valeurs et les détails d’erreurs. L’historique d’annulation conserve des versions du document dans l’onglet. |
| [Interface](./apps/web/src) | React, Tailwind, shadcn/ui, CodeMirror et graphiques SVG. TanStack Query charge le catalogue des environnements et gère les échanges avec l’API d’assistance. La session locale fournit le document à React. Voir le [système de design](./DESIGN.md). |
| [Moteurs](./libs/kernels/README.md) | Python via Pyodide, SQLite via sql.js, DuckDB-Wasm avec Apache Arrow et Parquet, JavaScript via QuickJS, TypeScript transpilé puis exécuté dans QuickJS. Un Web Worker par calcul par défaut. En mode interactif, Python, JavaScript et TypeScript partagent un worker. |
| [API NestJS](./apps/api/README.md) | Sert l’application et expose la santé, les modèles disponibles et les propositions de cellule ou de carnet. Sur activation explicite, exécute une cellule dans un conteneur Podman. Le serveur ne sauvegarde aucun carnet. |

La provenance se déduit des liens déclarés et de la session en cours. Les événements servent à signaler ce qui change. Ils ne constituent ni un historique durable de versions ni un contrôle des sorties réseau.

Le [stockage DuckLake facultatif](./tools/lake/README.md) conserve les données et les versions dans Podman. Le registre de session enregistre l’empreinte publique et le numéro de l’instantané lu. Le serveur reçoit le fichier lors de la création, puis le nom de la table, la requête, les éventuelles définitions de vues et les valeurs des paramètres référencés lors du calcul. Les textes des paramètres sont encodés en Base64, sans chiffrement. Le reste du carnet reste dans le navigateur.

Par défaut, aucune génération distante n’est activée. L’assistant prépare une consigne à copier et accepte une réponse saisie manuellement. Avec un fournisseur configuré, la demande contient la consigne, le langage et éventuellement le contenu de la cellule choisie. Le serveur ajoute les instructions de génération. L’interface montre la destination et demande confirmation. Relire le code proposé avant son exécution. Un envoi externe implique les politiques de conservation du fournisseur et de ses sous-traitants.

L’option **Nouveau carnet** de l’assistant prépare de 1 à 10 cellules à relire avant création. Seule la consigne de l’utilisateur accompagne les instructions de format. La [passerelle MCP en lecture seule](./tools/MCP.md) expose les types et dépendances numérotées d’un fichier choisi au démarrage. Elle ne donne aucun accès à la session ouverte.

Seule une action explicite autorise la conservation du document dans IndexedDB. Le brouillon automatique est activé pour un seul carnet dans l’onglet. Trame l’enregistre après une pause de 800 ms, sans sorties, journal ni clés de configuration. Les dernières frappes peuvent être perdues avant confirmation de l’écriture. Désactiver conserve la dernière copie. La corbeille du panneau permet de la supprimer. L’application ne garantit pas l’effacement physique de la mémoire, des téléchargements, du presse-papiers, des caches du système, des journaux d’un hébergeur ou des données transmises à un tiers. Un worker permet d’interrompre un calcul et ne suffit pas pour isoler du code hostile. **Utiliser uniquement du code de confiance et conserver le service sur le poste local.** Aucune authentification ni séparation entre organisations n’est fournie.

## Contrôle des secrets

Lancer `npm run check:secrets` pour examiner les fichiers préparés pour le prochain commit et `npm run check:secrets -- --history` pour examiner l’historique local. Après un clonage, lire [le hook](./.githooks/pre-commit) et [son script](./tools/check-secrets.mjs). Si aucun autre hook n’est configuré, `git config --local core.hooksPath .githooks` active la vérification avant chaque commit dans ce dépôt. Si des hooks existent, intégrer l’appel au script à la chaîne existante.

Les contrôles recherchent des noms de fichiers sensibles et des motifs connus. Relire les changements préparés, y compris les exemples. Pour une seconde vérification avec Gitleaks installé, utiliser `gitleaks git --log-opts="--all" --redact=100`. Même sans alerte, un secret ou une donnée métier peut passer inaperçu.

## Direction produit

Une seule base fonctionnelle, accessible en auto-hébergement sans abonnement ni quota commercial. Une future offre gérée financerait l’exploitation, les mises à jour et l’assistance. Le logiciel n’intègre aucun verrou par édition.

Le [test de reprise du suivi des livraisons](./exemples/essai-livraisons.md) propose cinq séances avec des personnes qui utilisent déjà des exports de commandes. Elles reçoivent une application et deux fichiers du lendemain. Le critère principal est leur capacité à refaire le suivi sans l’auteur, à repérer une commande sans suivi et à expliquer l’effet du seuil. Le protocole inclut une mission, des données fictives et un corrigé séparé. Les résultats des séances restent à recueillir.

Le [test de clôture mensuelle](./exemples/facturation/README.md) propose une séance de 30 à 45 minutes autour des contrôles qualité, de la confiance à l’ouverture et du passage au mois suivant. Le guide sépare la mission, les fichiers de chaque étape et le corrigé. Seule la dernière mise en situation, facultative, nécessite DuckLake.

## Licence

Le code original de Trame est distribué sous [licence Apache 2.0](./LICENSE). Les composants tiers conservent leurs licences respectives. Voir [les mentions des composants tiers](./THIRD_PARTY_NOTICES.md).
