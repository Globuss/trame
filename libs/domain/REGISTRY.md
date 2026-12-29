# Révisions de résultats

Chaque instance de `RevisionRegistry` suit les calculs réussis d’un carnet. Elle reste en mémoire. Elle ne lit ni le code des cellules, ni la sortie standard, ni les diagnostics. Les valeurs calculées, les noms et la documentation des fonctions peuvent contenir des informations privées.

- `record` prend un instantané JSON du résultat et copie les références exactes de ses entrées. Le numéro commence à 1 par identifiant de cellule, même si plusieurs calculs ont la même date. Un changement de nom conserve cette séquence.
- `history(cellId)` présente les révisions d’une cellule de la plus récente à la plus ancienne. `history()` inclut toutes les cellules du registre, y compris les cellules supprimées. `latest` et `get` sélectionnent la dernière exécution et un numéro précis. `at` sélectionne la date la plus récente antérieure ou égale à l’instant ISO demandé. En cas d’égalité, la dernière exécution l’emporte.
- Une révision absente renvoie `undefined`. Si sa fiche existe encore, vérifier `available` avant d’utiliser `value`. Une valeur `null`, `false` ou `0` peut être disponible. Le registre ne substitue jamais une ancienne valeur à une révision indisponible.

## Catalogue de la session

`resource` distingue une table, une liste, un objet, un scalaire et un reçu d’écriture. Pour une table, `rows` indique un total connu et `previewRows` la taille d’un aperçu. La projection d’une table DuckLake n’hérite jamais du nombre de lignes de sa source.

Les [schémas de table](../execution-contract/src/tables.ts) du moteur sont prioritaires, y compris si la sortie est vide. En leur absence, le registre observe au maximum 50 lignes JSON sans décrire les champs imbriqués. Le descripteur conserve un préfixe de 128 colonnes et 32 Kio au maximum. Un schéma tronqué ou observé ne suffit pas à reconstruire une table vide.

`transfer` relie le Parquet livré à Python à l’identifiant et au numéro de la vue relue. Son schéma et son nombre de lignes décrivent le fichier livré, indépendamment de l’aperçu initial. Le reçu ne donne accès ni au fichier ni à une copie figée des données.

La fonction [`logicalColumns`](src/logicalColumns.ts) normalise le type pour les contrôles et l’explorateur sans modifier le schéma enregistré. Par exemple, `INT64` et `BIGINT` décrivent des entiers. `nullable` décrit le format de sortie, uniquement quand il déclare cette information. La valeur `unknown` ne permet de conclure ni sur les contraintes de la table d’origine ni sur la présence d’une valeur nulle.

Pour une projection DuckLake, le registre associe au résultat Python la révision de la vue et la version de table attachée, qui peuvent être différentes. Le reçu doit correspondre à l’empreinte publique et à la version de la vue. L’export les conserve dans `lake` même si la fiche de la vue a expiré. L’alias SQL et la clé de volume ne sont pas repris dans cette référence.

Les noms de colonnes peuvent contenir des littéraux. Le registre conserve ces métadonnées dans son budget de fiches, même après éviction des valeurs. Ces propriétés non énumérables sont décodées à la demande. L’[export de provenance](../../tools/REGISTRY.md) sélectionne explicitement les compteurs partageables.

## Lectures d’une table versionnée

Une cellule de données liée peut conserver une empreinte publique `lakeId` dans le carnet. Elle identifie la table, sans donner accès à son contenu. La clé locale reste hors du document et du registre.

Lors d’une lecture DuckLake, la fiche de la source ou de la requête SQL conserve dans `lake` l’empreinte `tableId` et le numéro `version` de l’instantané lu. Par exemple, la première exécution de la session peut lire la version 7 de la table. Le numéro de révision de la cellule est alors 1. Vider le registre efface cette fiche sans supprimer les instantanés DuckLake.

## Écritures SQL

`recordMutation` vérifie la version courante de la table et prépare deux révisions avant de publier l’une ou l’autre. La cible reçoit le tableau complet, la cellule SQL reçoit un reçu léger. Elles partagent la date, les entrées et le champ `mutation` qui relie l’opération, la version précédente, la nouvelle version, la cellule d’écriture et son numéro de révision. `rows` indique le nombre total de lignes après écriture. Si la dernière ligne est supprimée, `emptySchema` conserve les noms et types de colonnes pour DuckDB.

La première référence à la cible dans les entrées désigne sa version courante avant écriture. Une même table peut aussi fournir une version historique en lecture. Un conflit de révision ou un dépassement du budget pour les deux publications annule l’opération. Les anciennes versions suivent les règles d’éviction habituelles.

## Limites par registre

Les résultats sont conservés sous forme de JSON UTF-8. Le constructeur accepte un plafond en octets, fixé à 16 Mio par défaut. Un résultat trop grand pour ce plafond garde uniquement sa fiche (`reason: "oversized"`). Sinon, les valeurs les plus anciennes du carnet sont retirées en premier pour libérer la place nécessaire (`reason: "evicted"`). Les consultations ne modifient pas cet ordre.

Les fiches ont leur propre limite de 2 Mio de JSON UTF-8 et de 2 000 révisions. Quand une limite est atteinte, les plus anciennes fiches et leurs valeurs sont supprimées. Les entrées référencées peuvent donc ne plus être consultables. Chaque fiche accepte 500 références et les 64 premières descriptions de fonctions. Le nom, la signature et la documentation sont bornés à 128, 512 et 1 024 unités UTF-16. Le champ `functionsTruncated` signale une coupe.

Les compteurs survivent aux évictions. Au-delà de 8 192 identifiants distincts, le registre refuse les nouvelles cellules. `clear()` efface les fiches, libère leurs valeurs et réinitialise les compteurs.

Les limites portent sur les données sérialisées. Elles excluent les structures JavaScript, les allocations temporaires et les copies du consommateur. Chaque lecture de `value` décode une copie indépendante. Une vue déjà obtenue perd l’accès à une valeur évincée ou effacée, mais les copies déjà lues restent sous la responsabilité de l’appelant.

## Fonctions et appels

Les [contrats communs](../execution-contract/src/functions.ts) séparent quatre étapes.

1. Le producteur publie `PublishedFunction` avec la signature et la documentation. Les types des paramètres et du retour sont disponibles pour Rust et pour Python annoté. Une annotation absente dans une fonction partiellement annotée donne `unknown`.
2. Le document conserve une `FunctionReference` par nom, alias et cellule source. Pour chaque lancement, `resolveFunctions` choisit une publication active sans erreur. `ResolvedFunction` ajoute le langage, la version et la source pour cette exécution. La version utilisée figure parmi les entrées de la cellule appelante.
3. L’adaptateur d’exécution prépare les fonctions pour JavaScript ou TypeScript. Le navigateur appelle Python via Pyodide. Sous Podman, le runner Node appelle CPython ou le module Rust compilé. Aucun appel n’ouvre une session supplémentaire.
4. Le moteur produit un `CallSummary` par alias utilisé avec succès. Le registre associe chaque alias à la révision du producteur. Il conserve le nombre d’appels et les types JSON du dernier échange réussi, dans la limite de 16 arguments suivis de `more` au-delà. Une liste vide signifie qu’aucun appel n’a réussi. L’absence de liste indique qu’il n’y a pas de mesure. Une cellule en échec ne publie aucune révision.

Ce relevé reste dans la mémoire de l’onglet. Il est exclu des exports du registre, du carnet et du journal. Les valeurs d’arguments, les clés d’objets et les retours intermédiaires ne sont pas enregistrés dans le relevé. Si la cellule renvoie elle-même une de ces données, elle entre dans l’instantané ordinaire du résultat.
