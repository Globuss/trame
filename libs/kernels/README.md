# Moteurs de calcul du navigateur

En mode isolé, le mode par défaut, chaque exécution crée un Web Worker dédié. Il charge les moteurs nécessaires depuis les fichiers servis par l’application, calcule le résultat, puis s’arrête. Le navigateur peut réutiliser les fichiers mis en cache. Les variables, modules Python et tables SQL sont recréés à chaque exécution. Le premier démarrage de Python transfère environ 13 Mio de fichiers locaux avant compression.

## Utilisation

Après l’installation des dépendances du projet, `npm run assets` prépare les fichiers de Pyodide et SQLite. Cette commande est incluse dans la construction de l’application. Le serveur doit exposer `/kernels/python/` et `/kernels/sql/sql-wasm.wasm` sur la même origine et servir les fichiers `.mjs` et `.wasm` avec leurs types MIME respectifs. Vite regroupe QuickJS et TypeScript dans des modules chargés à la demande.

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

## Appeler une fonction Python depuis TypeScript ou JavaScript

Une cellule Python peut définir une fonction autonome avec `def`. Lorsqu’elle réussit, le champ facultatif `functions` du résultat décrit les fonctions éligibles avec leur nom, leur signature et leur documentation. La cellule conserve sa sortie JSON habituelle. Si elle contient uniquement une définition, `value` vaut `null`.

```ts
const session = new KernelSession()
const source = `def total(prix: int, quantite: int = 1) -> int:
    """Prix total."""
    return prix * quantite`
const producteur = await session.run('python', source, {})
const fonction = producteur.functions?.find((f) => f.name === 'total')
if (!fonction) throw new Error('Fonction indisponible')
const resultat = await session.run('typescript', 'const prix: number = 150; total(prix, 4)', {}, false, [
  { cellId: 'tarifs', source, name: fonction.name, alias: 'total' },
])
// resultat.value vaut 600. total(150) donnerait 150.
session.dispose()
```

Le cinquième argument de `run` sélectionne les fonctions issues des dépendances directes. L’appelant doit utiliser la source de l’exécution réussie et écarter les résultats périmés. Un alias ne peut pas porter le nom d’une entrée JSON ou d’une autre fonction liée.

Le worker JavaScript ou TypeScript charge Pyodide à la première liaison et analyse à nouveau l’arbre syntaxique Python. Il compile chaque définition admise dans un espace distinct. Les autres instructions de la cellule, par exemple un `print` ou un calcul, ne sont jamais rejouées. Dans QuickJS, chaque rappel est limité à une fonction et échange des chaînes JSON. Les fonctions sont révoquées après la cellule, même si le script en a conservé une copie en mode interactif.

### Sous-ensemble pris en charge

- Utiliser des définitions synchrones en tête de module, des arguments positionnels et des valeurs par défaut scalaires littérales. Les annotations simples comme `int`, `float`, `str`, `list[dict]` ou `int | None` sont facultatives. Elles décrivent la signature sans imposer de validation de types.
- Les noms commencent par une minuscule ASCII et contiennent ensuite des lettres ASCII, des chiffres ou des traits de soulignement. Longueur maximale de 64 caractères pour le nom et de 160 pour l’alias. Les mots réservés et certains noms globaux JavaScript sont exclus.
- Le filtre accepte notamment les calculs, conditions, boucles `for`, compréhensions, indexations et quelques opérations courantes comme `len`, `sum`, `round` et `dict.get`. La liste complète est dans `src/python-bridge.ts`. Un import, un décorateur, une fermeture, une variable globale, une autre fonction utilisateur ou une définition en double rendent la fonction inéligible. Passer les données nécessaires comme arguments.
- Les arguments et retours doivent être sérialisables en JSON. Les valeurs sont copiées. Pour les entiers hors de la plage exacte de JavaScript, utiliser des chaînes. Un appel invalide lève une exception JavaScript.
- Maximum de 64 liaisons par cellule et 8 Mio pour les sources Python cumulées, envoyées une seule fois par cellule productrice. Chaque appel accepte 2 Mio d’arguments et 2 Mio de retour. Le catalogue est limité à 64 fonctions et 64 Kio par producteur, avec 512 caractères par signature ou extrait de documentation.

## Mode interactif

Avec `true` en quatrième argument, la session conserve un worker par langage. JavaScript et TypeScript utilisent deux contextes QuickJS indépendants. Exécuter les appels l’un après l’autre. Pour échanger des données entre langages, continuer à déclarer les dépendances.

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

Une erreur d’exécution ou un dépassement du délai détruit le worker du langage concerné. Relancer les cellules qui ont créé son état. Le premier appel en mode isolé et `session.dispose()` effacent tous les workers interactifs.

## Comportement des langages

| Langage | Entrées et résultats | Limites de cette version |
|---|---|---|
| Python | Pyodide exécute la cellule avec chaque entrée comme variable. La dernière expression donne le résultat. Les affichages standard et les avertissements sont réunis dans `stdout`. | Bibliothèque standard fournie par Pyodide, sans téléchargement automatique. Renvoyer des valeurs sérialisables en JSON. Convertir les dates, ensembles ou objets personnalisés au besoin. |
| SQL | SQLite fonctionne en mémoire via sql.js. Chaque liste d’objets devient une table. La dernière instruction qui produit des colonnes fournit un tableau d’objets, éventuellement vide. | Les autres entrées sont ignorées. Les colonnes manquantes donnent `NULL`, les booléens 0 ou 1 et les objets imbriqués du texte JSON. Une liste sans colonnes reçoit la colonne technique `_empty`. Employer des alias distincts avec `AS`. |
| JavaScript | QuickJS exécute un script synchrone. Les entrées deviennent des variables globales. La valeur de fin du script est renvoyée et `console.log` écrit dans `stdout`. | Aucun DOM, réseau, module npm ou accès aux API Node.js. Éviter les promesses. `undefined` en fin de script donne `null`. |
| TypeScript | Le compilateur TypeScript retire les types avant exécution dans le même environnement QuickJS. | Les erreurs de syntaxe sont signalées. Aucune vérification statique des types. Pas d’import ni d’export de modules. |

Conserver les identifiants longs ou comportant des zéros initiaux sous forme de chaînes. Le passage par JSON et les nombres JavaScript peut arrondir les entiers de plus de 53 bits.

## Limites et sécurité

- Le délai de 30 secondes inclut le chargement du moteur. Limites en UTF-8 de 2 Mio pour le code, 8 Mio pour les entrées JSON réunies, 2 Mio pour le résultat et 64 Kio pour l’affichage.
- QuickJS limite son tas à 64 Mio. Les autres moteurs et les opérations intermédiaires peuvent consommer davantage de mémoire avant le contrôle des sorties.
- Le worker reçoit le mode, le langage, le code, les entrées déclarées et la source des cellules Python liées par fonction. Les moteurs n’ont besoin d’aucune clé de modèle, d’aucun CDN ni d’aucune télémétrie.
- Exécuter uniquement du code de confiance, y compris pour les cellules issues d’un fichier importé ou proposées par une IA. Le worker sépare le calcul de l’interface et permet de l’arrêter. Les restrictions sur le pont JavaScript de Pyodide réduisent les accès accidentels. Elles ne constituent pas une isolation de sécurité pour du code hostile. Un service exécutant du code tiers nécessiterait une isolation supplémentaire et des quotas indépendants.

## Tests

Depuis la racine, `npx --no-install vitest run libs/kernels` teste les quatre langages avec les trois moteurs WebAssembly locaux. Les tests couvrent les variables persistantes, les entrées successives, la restauration des noms masqués et les tables temporaires. Ils simulent séparément le cycle de vie des workers, le changement de mode, l’arrêt et le dépassement du délai. Pour vérifier le chargement des fichiers dans le navigateur, lancer l’exemple avec chaque langage, surveiller les requêtes locales dans l’onglet Réseau puis interrompre une cellule longue.
