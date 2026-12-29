# Stockage local DuckLake

Lancer `npm run trame -- --lake` depuis la racine du dépôt. Le [parcours d’import](../../docs/guide.md#versioning-large-tables-with-ducklake) commence sous la cellule du fichier lié. Il faut confirmer **Activer l’historique des données** puis **Créer et utiliser la copie** pour conserver les données dans Podman et faire lire cette table aux cellules SQL. Les anciennes copies nécessitent une activation via **Utiliser dans le carnet**. Sans cette action, un CSV lié continue de suivre les règles du moteur sélectionné.

## Conserver et supprimer une table

Chaque copie possède son propre volume nommé Podman, qui contient le catalogue et les données de la table `donnees`. Une nouvelle connexion peut relire l’historique sans renvoyer le CSV. Le stockage est local, sans chiffrement applicatif ni purge périodique. Une correction laisse l’ancienne valeur dans les versions précédentes.

Pour retrouver l’accès, enregistrer une étape locale ou activer le brouillon automatique **avec la cellule liée présente**. Utiliser le même profil navigateur, le même hôte, le même port et la même installation Podman. Les reprises locales partagent la table et ouvrent sa dernière version. Les imports et duplications repartent sans cette liaison. La clé aléatoire reste dans le stockage local du navigateur, hors du carnet et des paramètres d’URL. Les cellules ajoutées avec **Copier dans une cellule indépendante** sont en revanche des données intégrées.

**Supprimer la table versionnée** retire le volume entier après confirmation. Supprimer un carnet, effacer les données du navigateur ou arrêter le serveur ne supprime pas le volume. Une copie peut alors devenir inaccessible. En cas de perte du lien, un opérateur peut inventorier les volumes portant l’étiquette Trame dans la bonne instance Podman.

```sh
# Linux
podman --remote=false volume ls --filter label=io.trame.storage=ducklake

# macOS
socket=$(podman machine inspect trame-runner --format '{{.ConnectionInfo.PodmanSocket.Path}}')
podman --url="unix://$socket" volume ls --filter label=io.trame.storage=ducklake
```

Le nom technique ne contient ni le fichier ni la clé d’accès. Vérifier l’identité du volume avec `volume inspect` et les sauvegardes disponibles avant d’employer `volume rm` sur ce seul volume. En cas de doute, le conserver. La suppression d’un volume ne garantit pas l’effacement physique de ses octets ni celui des sauvegardes.

## Contrat et limites

| Étape | Comportement |
| --- | --- |
| Déploiement | API NestJS sur l’adresse locale uniquement. L’image dédiée est construite par `node tools/lake/build.mjs`, puis épinglée dans `.lake-image.local`. Un opérateur peut fournir un identifiant local immuable dans `TRAME_LAKE_IMAGE`. Le serveur lit sa configuration au démarrage. |
| Import | Un fichier CSV ou TSV UTF-8 ou Parquet par table, de 512 Mio au maximum. Le client envoie le contenu en flux. Le serveur vérifie l’espace temporaire et monte la source en lecture seule. Prévoir aussi l’espace des tables sur le disque Podman. |
| Lecture | Une version par défaut, un aperçu de 50 lignes ou un seul SELECT. Les résultats sont limités à 1 000 lignes, 200 colonnes et 2 Mio. Avec un alias de cellule, dépasser la limite de lignes ou d’octets renvoie au plus 50 lignes et `truncated` si la première ligne tient dans la réponse. Les colonnes et le total décrivent la source. Le volume est monté en lecture seule. La version choisie est le contexte de lecture, sans cloisonnement entre les versions de la même table. |
| Correction | Le serveur vérifie la version de départ, puis le moteur remplace une valeur exacte dans une colonne. La comparaison porte sur la représentation texte DuckDB. La source `from: null` sélectionne les valeurs SQL NULL, séparément des chaînes vides et du texte « NULL ». Les instantanés exposent leur date UTC et, pour les remplacements, le nombre de lignes modifiées. Une correction sans effet ne crée aucune version. Limite de 100 versions par table. |
| Reprise | Un reçu de correction est conservé dans le même commit que les données. Le renvoi de la même opération sur la dernière version rend le même reçu. Une version de départ dépassée avec un nouvel identifiant est refusée. Relire la dernière version après une réponse perdue. |
| Isolation | Un traitement DuckLake à la fois par serveur. Le conteneur dispose de 768 Mio, d’un CPU, de 180 secondes de calcul et n’a pas de réseau. Le serveur doit rester sur un poste de confiance. Il ne propose pas de connexion multi-utilisateur. |

Le [port de stockage](../../apps/api/src/lake/application/tables.ts) sépare l’orchestration de [l’adaptateur Podman](../../apps/api/src/lake/infrastructure/ducklake.ts). Le [contrat partagé](../../libs/execution-contract/src/lake.ts) transmet les références hors des données du document. Le journal de version est propre à chaque copie. Lorsque la source a une empreinte publique `lakeId`, la syntaxe `@v1` vise un instantané DuckLake. Le client vérifie la correspondance avec la clé locale avant chaque lecture. Le numéro de révision de la cellule dans le registre reste indépendant.

Une requête DuckDB avec alias lit une seule table sur un seul instantané. Les définitions de vues et les paramètres scalaires liés et référencés sont intégrés sous forme de CTE, dans la limite de 16 384 caractères pour la requête complète. Les autres entrées directes et les écritures SQL ne sont pas prises en charge. Le formulaire de remplacement reste le seul chemin de modification. La comparaison de versions consécutives exige un reçu de remplacement. Elle agrège les flux `ducklake_table_deletions` et `ducklake_table_insertions` séparément pour éviter les jointures internes de `table_changes` sur des millions de lignes. Elle vérifie les comptes des images avant et après, la présence d’une seule colonne modifiée et l’homogénéité du remplacement. Les empreintes agrégées par colonne servent à détecter les incohérences, sans constituer une preuve d’audit. Les lots mixtes, les noms techniques en conflit et les versions sans reçu restent hors de ce résumé. Elle ne reconstitue pas les lignes contributrices d’un agrégat.

## Relire une vue en Python

Avec le profil Analyse ou Jupyter en mode reproductible, définir une vue SQL DuckDB puis la lier par son nom dans Python. Trame reprend la version utilisée pour calculer la vue, y compris si une correction a eu lieu entretemps. Une version absente ou un reçu incohérent arrête le calcul. Le niveau d’isolation est le volume d’une table. Une requête avancée peut lire son historique.

Le runner DuckLake reçoit une version, un alias et un SELECT, sous le même verrou que les autres opérations de stockage. Le montage du volume reste en lecture seule. La seule sortie partagée est un Parquet temporaire contrôlé par le serveur. Le second conteneur n’a accès qu’à cette projection et aux entrées JSON directes de Python. La limite du fichier est le minimum entre 512 Mio et le plafond du profil. Les anciennes règles de rétention de la table restent inchangées.

Pour tester le passage du CSV lié à une copie versionnée, lancer le premier scénario. Le second utilise un CSV synthétique de 200 Mio avec Jupyter. Les deux vérifient les colonnes livrées, la correction, la relecture de la v1 après redémarrage de l’API et la suppression du volume de test.

```sh
node_modules/.bin/tsx --tsconfig apps/web/tsconfig.json tools/lake/python.mjs
node_modules/.bin/tsx --tsconfig apps/web/tsconfig.json tools/lake/python.mjs --large
```

## Vérification de bout en bout

Après un démarrage avec `--lake`, exécuter au choix les essais suivants.

```sh
node tools/lake/smoke.mjs
node tools/lake/smoke.mjs --large
uv run --script tools/lake/test_engine.py
```

Les deux premières commandes démarrent une API sur un port local temporaire et utilisent le [worker réel](../../runners/lake/runner.py). Sur macOS ARM, les cas de 5 et 200 Mio ont validé l’import, une correction, le redémarrage de l’API, la répétition de la commande, le refus d’une écriture périmée, les lectures historiques et la suppression du volume de test. Le CSV de 200 Mio contient 5 242 879 lignes synthétiques. Le dernier test exerce le moteur Python séparément, sans Podman.

Pour vérifier les contrôles du carnet sur le moteur natif, exécuter `node_modules/.bin/tsx --tsconfig apps/web/tsconfig.json tools/lake/quality.mjs`. L’essai utilise trois lignes fictives, une vue paramétrée sur la première version et une correction de NULL. Il vérifie l’actualisation sélective, la reprise après redémarrage de l’API et une variation de 40 à 60, soit +50 %.

### Remplacement sur 200 Mio

Ajouter `--large` à la commande de vérification des contrôles pour reproduire ce scénario. Dans un essai sur les données répétitives de `smoke.mjs --large`, remplacer `S` par `LOL` a touché 5 242 878 des 5 242 879 lignes. L’écriture en une seule instruction épuisait la mémoire du conteneur. Trame répartit désormais ce travail par plages de 500 000 identifiants de ligne au sein d’une transaction unique. La correction a pris 17,9 s, la comparaison 1,07 s. L’essai a vérifié la création d’une seule version, sa relecture après redémarrage, la répétition de la même commande et le rejet d’une écriture concurrente sur la version de départ.

Cette mesure ne garantit pas la réussite de tout remplacement massif. Une colonne utilisateur nommée `rowid` masque l’identifiant interne et impose une seule instruction. Les noms `rowid`, `snapshot_id` et `change_type` empêchent la comparaison automatique. Les écritures restent soumises aux limites de ressources du conteneur.

### Unicité sur 200 Mio

Lancer `node tools/lake/uniqueness.mjs` après la préparation de Trame avec `--lake`. Le script génère 5 242 879 lignes avec 5 242 878 clés non nulles distinctes, en ordre permuté. Deux lignes ont la même clé, soit une occurrence en trop. L’essai passe par l’API et le conteneur réels, puis supprime son volume. Chaque durée ci-dessous correspond à une seule requête sur macOS ARM, démarrage du conteneur compris, avec DuckDB 1.5.4, 192 MB de mémoire et 48 MB temporaires. L’import a pris 2,68 s.

| Clé | GROUP BY | COUNT DISTINCT | Tri avec LAG | 8 partitions |
| --- | ---: | ---: | ---: | ---: |
| Entier | 719 ms | 755 ms | 795 ms | 1 111 ms |
| Texte de 10 caractères | Limite atteinte | 1 245 ms | Limite atteinte | 1 675 ms |

Les six requêtes terminées ont retrouvé exactement une occurrence en trop. Les deux autres ont épuisé l’espace temporaire (HTTP 413). Pour ignorer les valeurs manquantes, compter `count(colonne) - count(DISTINCT colonne)`. Le test compare aussi un calcul exact en huit partitions par hachage qui regroupe les clés complètes dans chaque partition. Ces mesures dépendent de la largeur et de la distribution des clés. Elles ne garantissent pas le passage de tous les fichiers de 200 Mio ou de 512 Mio.

# Comparatif indépendant de DuckLake et Delta Lake

Cet essai compare deux façons de conserver une table hors du navigateur. Il utilise un CSV synthétique, sans lire de carnet. Aucune dépendance ni extension supplémentaire n'est chargée dans Trame.

## Reproduire

Depuis la racine du dépôt avec `uv`, exécuter au choix le cas court de 5 Mio ou celui de 200 Mio.

```sh
uv run --script tools/lake/compare.py
uv run --script tools/lake/compare.py --mib 200
```

`uv` récupère les dépendances Python déclarées dans [compare.py](./compare.py). DuckDB télécharge ses extensions officielles pendant la préparation. Le script affiche leurs versions. Il supprime le CSV, les tables et les catalogues temporaires à la sortie normale. Pour réutiliser les extensions entre deux essais, fournir `--extensions` suivi du chemin d'un cache local.

## Résultats observés

Les deux tailles ont été vérifiées sur macOS ARM avec DuckDB 1.5.4, la version du [runner Python](../../runners/python/requirements.txt). Le fichier de 200 Mio contient 5 242 879 lignes dont une seule a pour nature `L`. On la remplace par `LOL` puis on compare le nombre de lignes de chaque catégorie dans les deux versions.

| Chemin testé | Résultat |
| --- | --- |
| DuckDB avec DuckLake `d318a545` | L’instruction SQL `UPDATE` réussit. Le journal des changements fournit la valeur avant et après correction. |
| DuckDB avec Delta `45c4087` | La lecture de la table attachée fonctionne. La même instruction échoue avec `Can only update base table`. L'essai vérifie ce refus attendu. |
| Delta Lake via `deltalake` 1.7.0 (delta-rs) | L'appel Python `DeltaTable.update` réussit. Les versions 0 et 1 restent lisibles via Arrow et DuckDB. L'identifiant de l'opération figure dans l'historique. |

La [documentation du connecteur Delta de DuckDB](https://duckdb.org/docs/2.0/core_extensions/delta#limitations) précise les opérations disponibles dans les versions plus récentes. Le format [Delta Lake prend en charge les modifications](https://docs.delta.io/delta-update/). Le choix du moteur d’écriture compte.

Sur DuckLake, le script vérifie aussi qu’après annulation d’un `DELETE`, ajout d’une colonne et réouverture du catalogue, une vue suit la correction et l’autre reste fidèle à l’original. La première interroge la table courante. La seconde fixe l’instantané de lecture dans sa définition.

```sql
SELECT nature, count(*) FROM lac.ventes GROUP BY nature;
SELECT nature, count(*) FROM lac.ventes AT (VERSION => 1) GROUP BY nature;
SELECT change_type, nature FROM lac.table_changes('ventes', 4, 4);
```

Les identifiants 1 et 4 correspondent à ce scénario. La création des deux vues entre les écritures a produit les instantanés 2 et 3. Répéter la correction après disparition de la valeur `L` touche zéro ligne et ne crée ici aucun instantané supplémentaire. Voir [les instantanés](https://ducklake.select/docs/stable/duckdb/usage/snapshots), [la lecture historique](https://ducklake.select/docs/stable/duckdb/usage/time_travel) et [les changements par ligne](https://ducklake.select/docs/stable/duckdb/advanced_features/data_change_feed).

Les vues persistantes et les changements de schéma restent propres au comparatif. Le stockage intégré limite chaque [catalogue DuckLake](https://ducklake.select/docs/stable/duckdb/usage/choosing_a_catalog_database) à une table et réserve les écritures au formulaire de correction. La reprise multi-utilisateur, le coût des corrections massives et la résistance aux pannes du disque restent à évaluer.
