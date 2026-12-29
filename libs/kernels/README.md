# Moteurs de calcul du navigateur

En mode isolé, le mode par défaut, chaque exécution crée un Web Worker dédié. Il charge les moteurs nécessaires depuis les fichiers servis par l’application, calcule le résultat, puis s’arrête. Le navigateur peut réutiliser les fichiers mis en cache. Les variables, modules Python et tables SQL sont recréés à chaque exécution. Le premier démarrage de Python transfère environ 13 Mio de fichiers locaux avant compression.

## Utilisation

Le [contrat des moteurs](../execution-contract/README.md) distingue les langages du carnet des moteurs disponibles dans le navigateur. Pour une cellule Rust, choisir dans **Environnement** un profil Podman qui propose Rust. Le navigateur refuse cette cellule avant de copier ses entrées ou de créer un worker.

Après l’installation des dépendances du projet, `npm run assets` prépare Pyodide, SQLite et DuckDB. Cette commande est incluse dans la construction de l’application. Le serveur doit exposer `/kernels/python/`, `/kernels/duckdb/` et `/kernels/sql/sql-wasm.wasm` sur la même origine et servir les fichiers `.mjs` et `.wasm` avec leurs types MIME respectifs. Vite regroupe QuickJS et TypeScript dans des modules chargés à la demande.

L’interface appelle `KernelSession.run(langage, source, entrées)`. Les clés de l’objet d’entrées sont les noms des cellules dont dépend la cellule courante. L’appel renvoie une promesse contenant `value`, la valeur JSON réutilisable, et `stdout`, le texte destiné à l’affichage.

```ts
import { KernelSession } from '@trame/kernels'

const session = new KernelSession()
const ventes = [{ prix: 6 }, { prix: 7 }]
const filtre = await session.run('sql', 'SELECT * FROM ventes WHERE prix > 6', { ventes })
const total = await session.run('python', 'sum(ligne["prix"] for ligne in lignes)', {
  lignes: filtre.value,
})
const sortie = await session.run('typescript', 'const n: number = montant * 2; n', {
  montant: total.value,
})
// sortie.value vaut 14
```

`session.dispose()` arrête les calculs en cours et efface les environnements en mémoire. La session peut ensuite lancer une nouvelle cellule. Une erreur de syntaxe, un échec du moteur, une annulation ou un dépassement de délai rejettent la promesse avec une erreur.

## Interroger un fichier avec DuckDB

Avec `'duckdb'`, le sixième argument associe des noms de tables aux objets `File` sélectionnés dans l’onglet. Le worker enregistre chaque fichier sous un alias et lit des plages à la demande. Les fichiers .csv et .tsv passent par `read_csv` en UTF-8 avec en-tête, détection des types et lecture séquentielle. Le séparateur est détecté pour les CSV et fixé à la tabulation pour les TSV. Les tableaux JSON sont convertis en colonnes Apache Arrow puis chargés dans la même base. Exemple avec un fichier Parquet contenant `id` et `volume` et un tarif fourni par une autre cellule.

```ts
const bilan = await session.run(
  'duckdb',
  'SELECT SUM(volume * prix) AS total FROM lignes JOIN tarifs USING (id)',
  { tarifs: [{ id: '0007', prix: 3 }] },
  false,
  undefined,
  { lignes: fichierChoisi },
)
```

Le navigateur charge le moteur WebAssembly EH et son worker à la première requête DuckDB. Au moment de la construction, `tools/assets.mjs` télécharge les extensions officielles Parquet et JSON si elles manquent ou si leur empreinte SHA-256 est incorrecte. Un écart après téléchargement fait échouer la construction. Lors d’une mise à jour, vérifier ensemble le paquet npm, la version du moteur (1.5.4), la variante `wasm_eh` et les deux empreintes. Le [chargement des extensions DuckDB-Wasm](https://duckdb.org/docs/stable/clients/wasm/extensions) utilise le dépôt local de l’application avec vérification de signature.

Le moteur charge Parquet pour un fichier Parquet lié et JSON quand le texte du SQL mentionne `json_serialize_sql` ou `json_deserialize_sql`. Les autres calculs ne chargent aucune de ces extensions. Pour obtenir l’arbre syntaxique d’un SELECT sans lire ses données, utiliser une cellule SQL en mode DuckDB.

```sql
SELECT json_serialize_sql('SELECT montant AS total FROM ventes') AS syntaxe;
```

La table `ventes` peut être absente. La [sérialisation SQL de DuckDB](https://duckdb.org/docs/current/data/json/sql_to_and_from_json) décrit la syntaxe du SELECT. Pour établir la provenance des colonnes, il faut encore résoudre les noms, les alias et les schémas des sources. Les références Trame comme `ventes@v1` doivent être résolues avant la sérialisation, car le contenu des chaînes SQL reste intact.

Le moteur reçoit des noms de fichiers virtuels. Avant le SQL de la cellule, Trame désactive les accès externes, limite les chemins autorisés aux fichiers liés et verrouille la configuration. Chaque calcul utilise un seul fil d’exécution, sans débordement sur disque, avec `memory_limit` réglé à 192 MB. Cette limite du moteur ne borne pas la mémoire totale de l’onglet.

Pour une lecture DuckDB réutilisable comme vue, le septième argument `allowPreview` autorise le worker à interrompre la collecte dès que le résultat dépasse 10 000 lignes ou 2 Mio de JSON en UTF-8. Il renvoie alors `truncated: true` et les 50 premières lignes au maximum dans `value`. Si la première ligne dépasse à elle seule le budget, le calcul échoue. Réserver cet extrait à l’affichage et redonner aux calculs SQL suivants la définition complète de la vue. L’option est désactivée par défaut, en particulier pour conserver l’intégralité des écritures.

## Analyser des données avec NumPy et pandas

Avec une entrée nommée `ventes` contenant les colonnes `secteur` et `prix`, cette cellule retourne une ligne par secteur. Une cellule SQL liée peut ensuite interroger ce résultat comme une table.

```python
import numpy as np
import pandas as pd

df = pd.DataFrame(ventes)
df["net"] = np.round(df["prix"] * 0.9, 2)
df.groupby("secteur", as_index=False)["net"].sum()
```

Le moteur inspecte les instructions `import` et `from … import` avant d’exécuter la cellule. Il reconnaît les alias et les sous-modules comme `numpy.linalg`, y compris dans une fonction ou une branche conditionnelle. Les commentaires, chaînes et appels dynamiques à `__import__` ne déclenchent aucun chargement. Seuls les imports explicites de NumPy ou pandas préparent les paquets. En mode interactif, les paquets chargés restent disponibles jusqu’à la réinitialisation du moteur Python.

La version actuelle de Pyodide 314.0.8 fournit Python 3.14.2. Le fichier `pyodide-lock.json` livré par npm fixe NumPy 2.4.6 et pandas 3.0.2. pandas installe aussi NumPy, python-dateutil 2.9.0.post0, pytz 2026.1.post1 et six 1.17.0.

À la première préparation, `npm run assets` récupère les cinq fichiers `.whl` de la distribution Pyodide sur jsDelivr, environ 7,5 Mio au total. Le script contrôle leurs versions et leurs empreintes SHA-256 avant de les enregistrer dans `apps/web/public/kernels/python/`. Lors des préparations suivantes, il réutilise les fichiers intègres. Le navigateur lit uniquement les fichiers nécessaires depuis `/kernels/python/` sur la même origine, sans redirection et avec contrôle d’intégrité. L’interface ne propose ni installation libre via pip ni accès à un dépôt distant pendant le calcul.

### Conversion des résultats Python

- Un `DataFrame` produit une liste de lignes. Utiliser des noms de colonnes textuels distincts. Pour conserver l’index, appeler `reset_index()` avant de renvoyer le tableau.
- Une `Series` ou un tableau NumPy produit une liste. Les scalaires NumPy booléens, entiers et flottants sont convertis en valeurs Python usuelles. Les horodatages pandas sont convertis en texte ISO.
- Les données manquantes d’un `DataFrame` ou d’une `Series` deviennent `null`. Les autres nombres non finis, dont les `NaN` d’un tableau NumPy, doivent être nettoyés avant le retour. Les limites de taille et de durée incluent la conversion et le chargement des paquets.
- Les fonctions Python utilisant NumPy ou pandas peuvent alimenter une autre cellule via leur résultat JSON. Pour les appeler directement depuis JavaScript ou TypeScript, activer le mode interactif.

## Appeler une fonction Python depuis TypeScript ou JavaScript

Une cellule Python peut définir une fonction avec `def`. Lorsqu’elle réussit, le champ facultatif `functions` du résultat décrit les fonctions éligibles avec leur nom, leur signature et leur documentation. La cellule conserve sa sortie JSON habituelle. Si elle contient uniquement une définition, `value` vaut `null`.

```ts
const session = new KernelSession()
const source = `def total(prix: int, quantite: int = 1) -> int:
    """Prix total."""
    return prix * quantite`
const producteur = await session.run('python', source, {})
const fonction = producteur.functions?.find((f) => f.name === 'total')
if (!fonction) throw new Error('Fonction indisponible')
const resultat = await session.run('typescript', 'const prix: number = 150; total(prix, 4)', {}, false, [
  { language: 'python', revision: 1, cellId: 'tarifs', source, name: fonction.name, alias: 'total' },
])
// resultat.value vaut 600. total(150) donnerait 150.
session.dispose()
```

Le cinquième argument de `run` sélectionne les fonctions issues des dépendances directes. L’appelant doit utiliser la source de l’exécution réussie et écarter les résultats périmés. Un alias ne peut pas porter le nom d’une entrée JSON ou d’une autre fonction liée.

En mode reproductible, le worker JavaScript ou TypeScript du navigateur charge Pyodide à la première liaison et analyse à nouveau l’arbre syntaxique Python. Il compile chaque définition admise dans un espace distinct. Les autres instructions de la cellule, par exemple un `print` ou un calcul, ne sont jamais rejouées. Dans QuickJS, chaque rappel est limité à une fonction et échange des chaînes JSON. Les fonctions sont révoquées après la cellule, même si le script en a conservé une copie en mode interactif.

Avec [Podman](../../runners/README.md#fonctions-python), Node communique avec CPython dans le conteneur de la cellule appelante. Les deux modes utilisent le même [analyseur des fonctions autonomes](./src/standalone.py).

### Fonctions autonomes en mode reproductible

- Utiliser des définitions synchrones en tête de module, des arguments positionnels et des valeurs par défaut scalaires littérales. Les annotations simples comme `int`, `float`, `str`, `list[dict]` ou `int | None` sont facultatives. Elles décrivent la signature sans imposer de validation de types.
- Les noms commencent par une minuscule ASCII et contiennent ensuite des lettres ASCII, des chiffres ou des traits de soulignement. Longueur maximale de 64 caractères pour le nom et de 160 pour l’alias. Les mots réservés et certains noms globaux JavaScript sont exclus.
- Le filtre accepte notamment les calculs, conditions, boucles `for`, compréhensions, indexations et quelques opérations courantes comme `len`, `sum`, `round` et `dict.get`. La liste complète est dans `src/standalone.py`. Un import, un décorateur, une fermeture, une variable globale, une autre fonction utilisateur ou une définition en double rendent la fonction inéligible. Passer les données nécessaires comme arguments.
- Les arguments et retours doivent être sérialisables en JSON. Les valeurs sont copiées. Pour les entiers hors de la plage exacte de JavaScript, utiliser des chaînes. Un appel invalide lève une exception JavaScript.
- Maximum de 64 liaisons par cellule et 8 Mio pour les sources Python cumulées, envoyées une seule fois par cellule productrice. Chaque appel accepte 2 Mio d’arguments et 2 Mio de retour. Le catalogue est limité à 64 fonctions et 64 Kio par producteur, avec 512 caractères par signature ou extrait de documentation.

## Mode interactif

Avec `true` en quatrième argument, Python, JavaScript et TypeScript partagent un worker. Les deux contextes QuickJS restent indépendants et appellent la même instance Pyodide. SQLite conserve un worker séparé. Exécuter les appels l’un après l’autre.

Les fonctions Python synchrones définies au premier niveau, sans décorateur ni paramètre obligatoire réservé aux arguments nommés, peuvent utiliser des imports et des variables de session. Les générateurs et les fonctions privées sont exclus. [LiveFunctions](./src/live.py) lit la signature sans évaluer les annotations ni afficher les valeurs par défaut. Une publication identifie la définition active par son nom et un identifiant éphémère. Le moteur vérifie l’identité de la fonction et de son code avant chaque appel.

```ts
const session = new KernelSession()
await session.run('python', 'import math\ncoefficient = 3', {}, true)
const definition = await session.run('python', 'def calcul(x): return coefficient * math.sqrt(x)', {}, true)
if (!definition.publication) throw new Error('Fonction indisponible')
const appel = await session.run('typescript', 'calcul(16)', {}, true, [{
  language: 'python', cellId: 'mesures', revision: 1, source: '',
  name: 'calcul', alias: 'calcul', publication: definition.publication,
}])
// appel.value vaut 12
session.dispose()
```

La liaison ne transmet aucune source Python. Les mêmes limites de 2 Mio par sens et de 64 liaisons s’appliquent. Les valeurs de retour NumPy et pandas suivent les conversions des cellules Python. Une fonction peut modifier les données du kernel. Le registre conserve la version de sa définition et les types échangés sans capturer son état implicite.

```ts
const session = new KernelSession()
await session.run('python', 'base = montant', { montant: 42 }, true)
const double = await session.run('python', 'base * 2', {}, true)
// double.value vaut 84. La variable montant a disparu dès la fin du premier appel.
session.dispose()
```

Les entrées déclarées restent disponibles pendant la cellule. À la fin du calcul, le moteur les retire et rétablit les variables ou tables qu’elles masquaient. Les valeurs copiées sous un autre nom persistent et peuvent devenir obsolètes. Leur contenu dépend de l’ordre d’exécution.

- Python conserve les noms définis par le code, y compris les fonctions et les modules importés.
- JavaScript et TypeScript conservent leurs variables globales. Utiliser `var` ou une affectation pour une cellule réexécutable. Redéclarer un `let` ou un `const` global provoque une erreur. Donner aux entrées des noms distincts de ces variables.
- SQLite crée une table temporaire par entrée compatible. Une table permanente portant le même nom reste accessible via `main`. Réserver les noms des entrées aux tables temporaires du moteur. Pour conserver des données, utiliser par exemple `CREATE TABLE archive AS SELECT * FROM ventes`. Terminer chaque transaction explicite par `COMMIT` ou `ROLLBACK` dans la même cellule.

Une erreur de script réinitialise le contexte du langage concerné. Un arrêt forcé du worker partagé réinitialise les trois langages. Relancer les cellules qui ont créé son état. Le premier appel en mode isolé et `session.dispose()` effacent tous les workers interactifs. DuckDB fait exception. Chaque requête crée une base neuve et laisse intacts les autres moteurs interactifs.

## Comportement des langages

| Langage | Entrées et résultats | Limites de cette version |
|---|---|---|
| Python | Pyodide exécute la cellule avec chaque entrée comme variable. La dernière expression donne le résultat. Les affichages standard et les avertissements sont réunis dans `stdout`. | Bibliothèque standard incluse, NumPy et pandas disponibles sur import explicite. Convertir les dates, ensembles ou objets personnalisés au besoin. |
| SQL | SQLite fonctionne en mémoire via sql.js. Chaque liste d’objets devient une table. La dernière instruction qui produit des colonnes fournit un tableau d’objets, éventuellement vide. | Les autres entrées sont ignorées. Les colonnes manquantes donnent `NULL`, les booléens 0 ou 1 et les objets imbriqués du texte JSON. Une liste sans colonnes reçoit la colonne technique `_empty`. Employer des alias distincts avec `AS`. |
| SQL avec DuckDB | Les listes d’objets passent par Arrow. Chaque fichier lié (CSV, TSV ou Parquet) fournit une vue SQL. Les résultats reviennent par lots convertis en JSON. | Par table JSON, 512 colonnes et 500 000 valeurs au maximum. Les colonnes de types mixtes deviennent du texte. Les grands entiers des résultats qui dépassent la précision entière de JavaScript sont transmis en texte. |
| JavaScript | QuickJS exécute un script synchrone. Les entrées deviennent des variables globales. La valeur de fin du script est renvoyée et `console.log` écrit dans `stdout`. | Aucun DOM, réseau, module npm ou accès aux API Node.js. Éviter les promesses. `undefined` en fin de script donne `null`. |
| TypeScript | Le compilateur TypeScript retire les types avant exécution dans le même environnement QuickJS. | Les erreurs de syntaxe sont signalées. Aucune vérification statique des types. Pas d’import ni d’export de modules. |

Conserver les identifiants longs ou comportant des zéros initiaux sous forme de chaînes. Le passage par JSON et les nombres JavaScript peut arrondir les entiers de plus de 53 bits.

## Limites et sécurité

- Le délai de 30 secondes inclut le chargement du moteur. Limites en UTF-8 de 2 Mio pour le code, 8 Mio pour les entrées JSON réunies, 2 Mio pour le résultat et 64 Kio pour l’affichage.
- QuickJS limite son tas à 64 Mio. Les autres moteurs et les opérations intermédiaires peuvent consommer davantage de mémoire avant le contrôle des sorties.
- Le worker reçoit le mode, le langage, le code, les entrées déclarées et, en mode reproductible, la source des cellules Python liées par fonction. Les moteurs n’ont besoin d’aucune clé de modèle, d’aucun CDN ni d’aucune télémétrie.
- Exécuter uniquement du code de confiance, y compris pour les cellules issues d’un fichier importé ou proposées par une IA. Le worker sépare le calcul de l’interface et permet de l’arrêter. Les restrictions sur le pont JavaScript de Pyodide réduisent les accès accidentels. Elles ne constituent pas une isolation de sécurité pour du code hostile. Un service exécutant du code tiers nécessiterait une isolation supplémentaire et des quotas indépendants.

## Tests

Depuis la racine, lancer `npm run assets` puis `npx --no-install vitest run libs/kernels`. Les tests couvrent les quatre moteurs WebAssembly, les variables persistantes, la restauration des noms masqués, les tables temporaires et des jointures de fichiers CSV, TSV et Parquet avec Arrow. Le test NumPy et pandas vérifie les cinq empreintes, interdit les appels réseau et lance un calcul avec les vrais paquets. Les tests utilisant les fichiers Parquet et Python préparés sont ignorés si ces fichiers manquent. Les autres tests simulent séparément le cycle de vie des workers, le changement de mode, l’arrêt et le dépassement du délai. Pour vérifier le chargement des fichiers dans le navigateur, lancer l’exemple avec chaque langage, surveiller les requêtes locales dans l’onglet Réseau puis interrompre une cellule longue.
