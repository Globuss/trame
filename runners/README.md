# Environnements de calcul locaux

Le mode Podman est facultatif. Il vise le poste d’une personne qui contrôle ses images et les carnets exécutés. Sans variable `TRAME_RUNNERS`, NestJS ne lance pas Podman. Le déploiement Compose reste en mode navigateur. Garder l’API Podman sur la boucle locale, sans publication par un proxy ni partage du socket avec une application web ou une cellule.

## Préparer le poste

Utiliser Node.js 24 et Podman rootless sous un compte sans privilèges. Le moteur Linux doit déclarer seccomp et les contrôleurs CPU, mémoire et processus de cgroup v2. Le service vérifie ces prérequis à la découverte puis avant chaque exécution. Une image absente ou un montage refusé peuvent encore faire échouer le calcul.

Sous Linux, Trame utilise Podman local et un répertoire privé dans `/tmp`. Vérifier les droits de montage sur les systèmes avec SELinux. Ne pas désactiver les protections de l’hôte pour contourner un refus.

Sous macOS, installer Podman puis créer une machine nommée `trame-runner` une seule fois. Partager uniquement le dossier privé. Si ce chemin existe, vérifier son propriétaire, son mode 0700 et l’absence de lien symbolique avant de l’utiliser.

```sh
dir="/private/tmp/trame-podman-$(id -u)"
mkdir -m 700 "$dir" &&
podman machine init --cpus=2 --memory=3072 --disk-size=16 --rootful=false \
  --volume="$dir:$dir:ro" --now trame-runner
```

Aux démarrages suivants, recréer ce répertoire avec les mêmes droits s’il a été purgé, puis lancer `podman machine start trame-runner`. L’API utilise le socket Unix de cette machine. Pour libérer les ressources après usage, arrêter le serveur puis lancer `podman machine stop trame-runner`.

La machine doit être dédiée et de confiance. Lors de l’essai sur macOS avec Podman 6.2.1, le partage virtiofs dans la VM apparaissait en lecture et écriture malgré la demande `:ro`. Le montage individuel vérifié **dans le conteneur** indiquait bien `ro,nosuid,nodev,noexec` et le processus n’avait pas d’accès en écriture. Ne jamais partager le dossier personnel ou la racine du dépôt.

## Construire et démarrer

Depuis la racine du dépôt après installation des dépendances de Trame, exécuter les commandes suivantes.

```sh
npm run build
npm run runners:build
npm run runners:smoke
npm run start:podman
```

La construction nécessite l’accès aux images de base, aux paquets Python, à la cible Rust et aux bibliothèques du fichier [Cargo.lock](rust/Cargo.lock). Pour conserver un profil plus léger, choisir `npm run runners:build -- --without-rust`. Les contextes de construction sont limités par les fichiers `.containerignore`. Les étiquettes des bases Python 3.13 et Node 24 peuvent évoluer. Les versions des paquets Python figurent dans [requirements.txt](python/requirements.txt). Pour verrouiller aussi la chaîne de construction, utiliser ses propres bases contrôlées par digest et vérifier les paquets avant publication.

Le script écrit les **identifiants locaux** des images construites dans `.runners.generated.local`, ignoré par Git. Une reconstruction remplace ce fichier. Le service utilise les identifiants en mémoire au démarrage et interdit le téléchargement d’images pendant les calculs. Relancer le serveur après un changement. Sans profil personnalisé, `npm start` garde le mode navigateur, même si ce fichier existe.

Le profil **Analyse** propose Python, SQLite, DuckDB, JavaScript, TypeScript et Rust. Les scripts Node sont synchrones et TypeScript est transformé sans contrôle de types. Laisser une expression à la fin de la cellule pour transmettre son résultat. En Python, la dernière expression peut notamment être un DataFrame pandas. Chaque moteur reçoit les entrées nommées par le graphe. Les paramètres SQL sont des tables à une colonne `value`.

Dans **Environnement**, sélectionner un profil et autoriser son utilisation pour le carnet ouvert. Le changement vide les résultats courants et la référence de comparaison. Les révisions déjà enregistrées gardent leur provenance. Le choix n’est ni exporté avec le document ni réactivé lors d’une restauration. Les profils peuvent aussi proposer des sessions interactives. Les plans incompatibles sont refusés avant le premier calcul, sans repli automatique.

## Fonctions Python

**Analyse** et **Jupyter** permettent les appels de fonctions Python autonomes depuis JavaScript et TypeScript. Dans le carnet **De Python à TypeScript**, lancer `commande` pour retrouver le montant `600`. Si le profil est trop ancien, reconstruire avec `npm run build` puis `npm run runners:build` (ajouter `-- --jupyter` pour garder Jupyter). Redémarrer le serveur avec `npm run start:podman` et recharger l’interface après sauvegarde. Le carnet garde ses liaisons.

En mode reproductible, le producteur publie les signatures disponibles après un calcul réussi. Le conteneur de l’appelant reçoit le code complet de chaque cellule Python liée une seule fois ainsi que les noms et alias choisis. Le [module partagé](../libs/kernels/src/standalone.py) analyse cette source et recompile uniquement les définitions admises. La valeur de sortie, les journaux et la mémoire du producteur restent séparés. Une fonction qui lit une variable de session ou un module importé doit être adaptée. Passer les données en arguments ou transmettre le résultat de la cellule.

Dans l’image Node, [un processus CPython](node/bridge.py) lance Node avec ses permissions restreintes et reste disponible pour la durée de la cellule. Les appels synchrones utilisent un canal local privé entre les deux processus. Les valeurs sont copiées en JSON, dans la limite de 2 Mio par sens et par appel. Pour traiter de nombreuses lignes, préférer un seul appel sur une liste à un appel par ligne. Le temps et la mémoire des deux processus sont comptés dans les limites du même conteneur. Aucun conteneur supplémentaire n’est créé à chaque appel.

### Fonctions de la session interactive

Le profil **Jupyter** avec `pythonSessionFunctions: true` appelle les fonctions dans le kernel IPython qui les a publiées. Activer **Interactif** et suivre [l’exemple NumPy et TypeScript](../exemples/numpy-typescript.trame.json). Le kernel garde ses imports, ses données et les effets des appels. Une variable globale peut changer après la publication. La version enregistrée décrit uniquement la définition et les dépendances déclarées.

Une cellule appelante ouvre un seul conteneur Node temporaire. NestJS réserve le kernel Python pendant toute cette cellule. Le conteneur Node reçoit les alias autorisés et envoie une ligne JSON avec `invoke` et `args` par appel. L’API vérifie l’alias, résout la publication et transmet la demande au conteneur IPython sur son canal existant. Les arguments sont lus sur le canal privé stdin de Jupyter avec une commande fixe. La réponse contient `value` ou `error`. Les impressions Python restent séparées. Privilégier les traitements par lots.

Une fonction remplacée ou supprimée ne peut plus être appelée via son ancienne liaison. Une erreur de fonction peut laisser des variables modifiées. Une annulation ou une rupture du canal ferme la session. Après expiration, le serveur répond HTTP 410, sans rejouer le code. La limite de 2 Mio par sens s’applique aussi aux appels interactifs.

## Sessions Jupyter

Après la préparation de Podman et la compilation de Trame, lancer les commandes suivantes pour conserver **Analyse** et ajouter **Jupyter**.

```sh
npm run runners:build -- --jupyter
npm run runners:smoke
npm run start:podman
```

Le nouveau profil remplace son moteur Python par IPython et ajoute R via IRkernel. Il reprend les images SQLite, DuckDB, Node et Rust du profil Analyse. Seules les images de calcul installent les dépendances Jupyter. Les deux kernels utilisent [le même adaptateur](jupyter/bridge.py) avec le client Python officiel `jupyter_client`. Le serveur NestJS ne démarre aucun service Jupyter accessible sur le poste. Les canaux Jupyter restent dans le conteneur.

En mode **Reproductible**, chaque cellule repart de zéro. En mode **Interactif**, une première exécution Python ou R ouvre un conteneur pour ce langage dans ce carnet. Les exécutions suivantes utilisent ce même kernel. Les entrées liées sont réinjectées avant le calcul. Une erreur de code peut laisser des variables modifiées. Une interruption détruit la session. **Tout exécuter** redémarre avec une mémoire vide. Les autres moteurs conservent leur comportement par cellule. Le registre suit les résultats et les entrées déclarées, sans capturer les objets implicites du kernel.

Dans le carnet, utiliser `@` pour lier une entrée entre langages. Un DataFrame pandas est transmis sous forme de lignes et peut devenir un data.frame dans R. Le flux console est séparé de la valeur. Les fonctions, les graphiques riches du protocole Jupyter et les objets non sérialisables ne sont pas transmis comme résultats structurés.

L’éditeur demande les suggestions et la documentation du nom courant avec **Option I** sur Mac ou **Ctrl Espace** sur Windows et Linux, après le démarrage du kernel. L’ouverture du carnet et la frappe seule ne démarrent aucun moteur.

## Cellules Rust

Dans **Simulation Rust**, choisir un profil qui inclut Python, Rust et TypeScript. Un premier calcul à 80 unités doit donner 50 % au septième jour. Le serveur lit le profil au démarrage. Après mise à niveau, relancer `npm run build`, `npm run runners:build` puis `npm run start:podman`. Vérifier que `/api/runners` répond sur la même origine que le carnet. Un statut 404 indique une API absente de cette instance. Une réponse avec `enabled: false` indique un serveur démarré sans profil.

- Écrire le corps du calcul Rust sans `fn main`. Taper `@` pour lier une entrée et insérer par exemple `inputs["ventes"]`. Les entrées sont des `serde_json::Value`. Terminer par une expression sans point-virgule convertible en `Value`, ou utiliser `json!` pour construire un objet ou un tableau. Convertir en texte les entiers hors de la plage exacte de JavaScript avant publication.
- Le [runner](rust/runner.mjs) invoque Rust 1.91.1, édition 2021, avec optimisations, dans le conteneur. Le [pont JSON](rust/bridge.rs) et ses dépendances sont compilés à la construction de l’image. Aucune installation Cargo en cours de calcul. Le module WebAssembly cible `wasm32-wasip1` et s’exécute dans le même conteneur via WASI, sans dossier préouvert. Le programme est mono-thread et ne dispose pas des extensions natives de l’hôte. La limite du profil couvre la compilation et le calcul.
- L’onglet peut réutiliser jusqu’à quatre modules par carnet et profil. Le serveur authentifie chaque module en le liant à la version du profil et à la source. Il conserve uniquement une clé éphémère. Le cache exclut les entrées du calcul, qui sont relues à chaque exécution. Le binaire peut contenir des constantes du code. Un arrêt en cours de calcul, un changement de profil ou l’effacement des résultats vide ce cache. Les modules restent absents des sauvegardes et du registre.
- Le protocole Rust permet au runner de renvoyer le module dans `wasm`. L’API remet à l’onglet un champ facultatif `ticket`, qui contient le module authentifié. Seule l’API peut le réinjecter dans le conteneur après vérification. Un redémarrage du serveur invalide le cache et provoque une nouvelle compilation. Les modules dépassant 384 Kio ne sont pas mis en cache. Les limites JSON restent inchangées.

## Fonctions Rust

Avec les profils **Analyse** et **Jupyter** à jour, la cellule Rust fournit à la fois son résultat habituel et les signatures de ses fonctions publiques compatibles. Dans une cellule JavaScript ou TypeScript, sélectionner une fonction avec `@` ou après le nom de cellule suivi d’un point. Chaque liaison donne accès à la fonction choisie. Elle enregistre l’identifiant de la source, le nom de fonction et l’alias dans le carnet. Le registre conserve la révision utilisée. Le code de la cellule Rust, y compris les constantes compilées, fait partie du module. Les cellules liées doivent donc appartenir au même périmètre de confiance.

Le [lecteur de signatures](rust/exports.rs) utilise `syn` pour identifier les `pub fn` définies directement dans la cellule. Le compilateur produit un seul module pour le calcul et ses exports. L’API vérifie le ticket en mémoire de l’onglet et les noms demandés dans `rustModules` avant chaque calcul Node. [L’adaptateur Node](node/rust.mjs) instancie le module dans le conteneur de la cellule appelante, sans relancer le programme principal ni recopier sa sortie. Tous les appels de cette cellule sont synchrones et utilisent cette instance. Une nouvelle exécution démarre un nouveau conteneur. Après éviction ou redémarrage du serveur, relancer la cellule Rust pour obtenir un nouveau ticket.

| Élément | Prise en charge |
| --- | --- |
| Fonctions | Jusqu’à 32 fonctions publiques synchrones par module, sans génériques, avec au plus 16 paramètres. Les fonctions privées ou de signature incompatible restent locales. Les commentaires `///` alimentent l’aide. |
| Arguments | `i32`, `u32`, `f32`, `f64`, `bool` et `&[f64]`. Un tableau JavaScript ou `Float64Array` est copié en mémoire WebAssembly puis libéré après l’appel. Limite cumulée de 8 Mio de tableaux par appel. |
| Retour | Un scalaire des types ci-dessus, une chaîne `&'static str` ou un `String`. Les valeurs numériques doivent être finies. |
| Mémoire | L’onglet garde au maximum quatre modules par carnet et profil. Une cellule peut lier au plus 64 fonctions. Les modules de plus de 384 Kio ou les cellules dont la réponse initiale atteint 1,5 Mio restent utilisables par valeur uniquement. |
| Effets de bord | Les appels liés refusent les opérations WASI, notamment l’affichage, les fichiers et l’horloge. Un `panic!` qui tente de consulter l’environnement peut apparaître comme un refus WASI. Écrire les messages dans la cellule appelante. |

## Profils personnalisés

Copier le profil généré pour conserver ses propres réglages. Le serveur lit un tableau JSON de 16 profils au plus. Par exemple, préparer une variante SQL avec les mêmes images locales.

```sh
node --input-type=module <<'JS'
import {readFileSync, writeFileSync} from 'node:fs'
const [base] = JSON.parse(readFileSync('.runners.generated.local','utf8'))
const sql = { id:'requetes', label:'Requêtes longues',
  images:{ duckdb:base.images.duckdb }, timeoutMs:240000 }
writeFileSync('.runners.custom.local', JSON.stringify([base,sql]), {flag:'wx',mode:0o600})
JS
TRAME_RUNNERS="$(cat .runners.custom.local)" npm start
```

| Clé | Règle |
| --- | --- |
| `id`, `label` | Identifiant unique en minuscules, chiffres et tirets commençant par une lettre. Libellé public de 60 caractères maximum. |
| `images` | Un identifiant local `sha256:` suivi de 64 chiffres hexadécimaux par moteur autorisé. Noms possibles `python`, `sql`, `duckdb`, `javascript`, `typescript`, `rust`, `r`. |
| `jupyter` | Liste facultative de moteurs parmi `python` et `r`, avec les images interactives correspondantes. Une image Python de ce profil doit aussi prendre en charge les montages Parquet. |
| `pythonSessionFunctions` | Option `true` pour les fonctions de session. Requiert `pythonFunctions`, un kernel Python Jupyter et les images Node et Jupyter compatibles. |
| `pythonFunctions` | Option `true` pour les fonctions Python autonomes. Requiert des images Python et Node compatibles. Les profils qui omettent cette option continuent de prendre en charge les échanges de valeurs. |
| `rustFunctions` | Option `true` pour les appels directs depuis JavaScript ou TypeScript. Requiert les images Rust et Node compatibles. Omettre pour un profil limité au partage des valeurs. |
| `csvFiles` | Option `true` pour autoriser les fichiers liés CSV et TSV. Nécessite DuckDB et des images compatibles avec `fileFormats`. |
| `materializeViews` | Option `true` pour transmettre une vue DuckDB à Python en mode reproductible. Les images doivent gérer la production et la lecture de Parquet. Requiert `maxFileMiB` positif. |
| `reuseParquet` | Option `true` pour garder temporairement le dernier lot de fichiers. Nécessite DuckDB. Omettre pour supprimer les fichiers après chaque lecture. |
| `cpus` | 1 à 8, par défaut 1 |
| `memoryMiB` | 128 à 8 192, par défaut 512. Analyse utilise 768 Mio. |
| `timeoutMs` | 1 000 à 300 000, par défaut 30 000. Ce délai inclut la création du conteneur après le transfert. |
| `maxFileMiB` | 0 à 131 072 pour toutes les pièces réunies, par défaut 1 024. Analyse autorise 32 Gio, sous réserve de la capacité du disque. |

Pour choisir une autre version de Node, construire une image compatible avec [le point d’entrée](node/runner.mjs) puis remplacer les deux identifiants JavaScript et TypeScript dans le profil personnalisé. Le programme utilise notamment les permissions Node et `stripTypeScriptTypes`. Tester chaque image avant de la déclarer. Le code du carnet ne peut choisir ni l’image, ni les options de lancement, ni un chemin hôte.

## Protocole

[Session](../apps/web/src/lib/session.ts) passe par un port de calcul commun au navigateur et à [l’adaptateur Podman](../apps/web/src/runners/application/execution.ts). Le hook React Query ne met en cache que le catalogue public. Les calculs ont leur propre cycle d’annulation. Côté NestJS, [Execution](../apps/api/src/runners/application/execute.ts) reçoit deux ports pour le moteur et le stockage temporaire. Le domaine valide les profils, les demandes et les réponses.

* `GET /api/runners` renvoie les disponibilités, les limites, les moteurs et une empreinte de chaque configuration. Un profil modifié impose une nouvelle sélection.
* `POST /api/runners/run` accepte un flux binaire à longueur connue, sans compression HTTP, avec l’origine locale exacte et `X-Trame-Run: 1`. Les quatre premiers octets donnent la taille de l’en-tête JSON UTF-8 en entier non signé big-endian. Les champs sont `profile`, `version`, `language`, `source`, `inputs` et `files`. Chaque pièce est décrite par son nom de table, sa taille en octets et, pour les fichiers texte, un champ `format` valant `csv` ou `tsv`. L’absence de ce champ désigne un fichier Parquet. Les octets des fichiers suivent dans cet ordre. Le client ne transmet pas leurs noms d’origine.
* Le serveur accepte un calcul reproductible à la fois et jusqu’à quatre sessions interactives par processus. Une session traite une requête à la fois. Huit requêtes au maximum peuvent être en réception ou en traitement. Un dépassement renvoie HTTP 429. Les entrées JSON sont limitées à 8 Mio, le code à 2 Mio et l’en-tête complet à 12 Mio. Le délai de réception maximal est de 30 minutes. Le calcul peut être annulé via **Arrêter**.
* DuckDB et Python en mode reproductible sur les profils Analyse et Jupyter à jour acceptent jusqu’à huit fichiers liés (Parquet, CSV et TSV). Par défaut chaque lecture, y compris l’aperçu de 50 lignes, envoie le fichier entier. Trame assemble le corps avec des références `File`. Le serveur écrit progressivement une copie par fichier, vérifie les marqueurs PAR1 ou l’encodage UTF-8 sans octet nul et contrôle l’espace libre au départ et tous les 256 Mio. Prévoir la taille cumulée et une marge d’au moins 4 Gio. Le moteur valide la structure des données lors de la lecture.
* Le conteneur lit un objet JSON sur stdin avec `language`, `source`, `inputs` et `files` (noms de tables). Le dictionnaire facultatif `fileFormats` associe chaque table texte à son format. Les fichiers sont montés en lecture seule sous `/inputs/<nom>.<format>` avec les extensions `.parquet`, `.csv` ou `.tsv`. Il renvoie sur stdout un seul objet avec `value` et `stdout`, ou un objet avec `error`. Les valeurs JSON restent limitées à 2 Mio et l’affichage à 64 Kio. Les résultats SQL sont bornés à 10 000 lignes.
* Pour un SELECT DuckDB réutilisable comme vue, le carnet transmet `allowPreview: true`. La limite de 10 001 lignes appliquée à la lecture finale sert à détecter une ligne en excès. Au-delà de 10 000 lignes ou de 2 Mio, le moteur renvoie `truncated: true` et au plus 50 lignes entières. La cellule suivante reconstruit la vue à partir du SELECT d’origine. Une réponse partielle sans autorisation, une écriture trop grande ou une première ligne dépassant le budget échouent. Pour mettre à jour des images existantes, relancer `npm run runners:build` avec les options habituelles, puis redémarrer Trame.

### Utiliser une vue complète dans Python

Ouvrir le [carnet d’exemple](../exemples/vue-python.trame.json) en mode reproductible avec le profil Analyse ou Jupyter. Il génère un million de ventes sans fichier externe. Pour un fichier local, le lier dans une cellule Données, écrire un SELECT dans une cellule SQL DuckDB nommée `ventes`, puis cocher **Utiliser comme vue** dans ses réglages.

Dans une cellule Python, taper `@ventes` pour lier la vue. L’éditeur insère `ventes`, une [relation DuckDB](https://duckdb.org/docs/stable/clients/python/relational_api). Pour compter toutes les lignes sans charger un DataFrame complet, utiliser par exemple le calcul suivant.

```python
ventes.count("*").fetchone()[0]
```

Le choix explicite stabilise le type Python même si le nombre de lignes varie. Une requête ordinaire reste une liste de lignes quand elle tient en JSON. Si elle dépasse le budget d’affichage, le carnet demande de la convertir en vue avant de la transmettre à Python. Une cellule Python accepte une seule vue, éventuellement composée de vues imbriquées, et ses entrées JSON directes. Pour joindre plusieurs fichiers, faire la jointure dans la vue. Les sessions interactives ne prennent pas en charge ce transfert.

Pour une source DuckLake, démarrer avec `npm run trame -- --lake`. Une vue SQL existante peut continuer à alimenter la même cellule Python après activation de l’historique. Une cellule Python qui lisait le fichier directement doit d’abord passer par une vue. Pour retrouver les données avant correction, écrire par exemple `SELECT montant FROM commandes@v1` dans la vue. La cellule Python reste inchangée. Une vue DuckLake accepte une seule table versionnée et des paramètres scalaires.

La requête HTTP ajoute un champ `relation` avec `name`, `source` et `inputs`. Les fichiers joints appartiennent alors exclusivement au calcul SQL. Le serveur exécute deux conteneurs successifs dans le même délai du profil.

1. DuckDB réexécute le SELECT sur les entrées de la vue. Un `LIMIT` de l’auteur est respecté. L’aperçu à 50 lignes est réservé au carnet. La révision désigne la définition relue, une expression volatile comme `random()` peut donc donner une autre valeur.
2. Le serveur réserve un seul fichier privé en écriture pour ce calcul et contrôle sa taille et les marqueurs Parquet après l’arrêt du producteur. Le plafond est le plus petit de 512 Mio et de `maxFileMiB`, mesuré sur le Parquet. Le serveur monte uniquement cette projection en lecture seule dans Python et supprime le fichier à la fin, y compris en cas d’erreur ou d’annulation. Le retour JSON de Python reste limité à 2 Mio.

Pour une vue DuckLake, le client ajoute `relation.lake` à la requête HTTP locale. Ce champ transporte la clé privée, l’empreinte publique, la version et l’alias de la table. Le serveur vérifie la correspondance et refuse les entrées SQL supplémentaires, le cache de fichiers et toute pièce jointe. Le premier conteneur ouvre le volume existant en lecture seule et produit le Parquet temporaire. Aucun conteneur ne reçoit la clé. Le registre conserve seulement l’empreinte publique et le numéro d’instantané dans la référence DuckLake. Le numéro désigne le contexte de lecture, sans garantie d’exclusivité pour une requête qui consulte explicitement l’historique.

Le profil **Analyse** retransmet les fichiers liés à chaque lecture. Pour un gros CSV, le profil **Jupyter** avec réutilisation permet un seul envoi du même lot. Les règles d’expiration de la source restent indépendantes de la suppression du Parquet intermédiaire. Un arrêt brutal du serveur peut laisser des fichiers temporaires. Cette séparation des entrées ne constitue pas un contrôle d’accès multi-utilisateur.

### Retrouver les colonnes et les volumes d’un calcul

Dans **Variables et fonctions**, ouvrir un résultat puis déplier ses colonnes. DuckDB fournit ses types natifs sur le serveur et les types Arrow dans le navigateur, même si le résultat est vide. Le panneau signale les colonnes ajoutées, retirées ou dont le type a changé depuis le résultat précédent lorsque les deux schémas sont complets et comparables. L’éditeur utilise le schéma du résultat choisi pour les références comme `ventes@v1`. Une version DuckLake non chargée ne déclenche aucune requête de découverte.

Le registre décrit au plus 128 colonnes et 32 Kio de schéma par table. Il ne conserve ni les valeurs d’énumération ni le détail des types imbriqués. En l’absence de schéma du moteur, les types JSON sont une observation des 50 premières lignes au maximum. Une table DuckDB vide dont le schéma est complet peut être réutilisée en SQL pour les entiers jusqu’à 64 bits, les flottants, les décimaux, le texte, les booléens et les dates. Les autres types restent consultables. Pour les réutiliser à vide, choisir un type simple avec `CAST` ou définir une vue.

Pour une vue relue par Python, **Résultats utilisés** indique la révision de la vue, les lignes transmises, la taille et les colonnes du Parquet. Le compteur mesure les lignes mises à disposition, même si le code Python n’en lit qu’une partie. DuckDB lit ces informations dans les métadonnées du fichier après écriture. Le serveur mesure la taille. La table affichée dans le carnet reste un aperçu, sans total inventé. Les anciennes images peuvent omettre ces informations. Relancer `npm run runners:build -- --jupyter` et redémarrer Trame pour en bénéficier.

Les noms et les types des colonnes restent dans le registre en mémoire de l’onglet, même si les lignes ont été évincées. **Exporter les métadonnées** conserve des compteurs et les liens entre révisions. Avec [les vues DuckDB du registre](../tools/registry.sql), interroger `trame_revisions` pour distinguer `preview_rows`, `total_rows`, `transferred_rows` et `transferred_bytes`. Une mesure inconnue reste à `NULL`.

### Signatures et appels

Un producteur Python annoté complète `name`, `signature` et `documentation` par `params` (types dans l’ordre des paramètres) et `returns`. Pour une annotation manquante, il indique `unknown`. Un ancien moteur peut omettre les deux champs.

Quand des fonctions sont liées à une cellule JavaScript ou TypeScript, le moteur peut joindre `calls` à sa réponse. Ce tableau comporte au plus une entrée par alias effectivement appelé avec succès. Par exemple, deux appels à `total` dont le dernier a reçu deux nombres et renvoyé un nombre donnent le relevé suivant.

```json
{"alias":"total","count":2,"arguments":["number","number"],"result":"number"}
```

Le [contrat des appels](../libs/execution-contract/src/functions.ts) restreint les types aux valeurs JSON et le nombre d’arguments décrits à 16, avec un marqueur `more` au-delà. Les alias doivent être ceux de la requête. Seul le carnet rattache les appels à leurs [versions de source](../libs/domain/REGISTRY.md).

### Extensions facultatives de la trame

- `publication` est un UUID v4 distinct de l’identifiant de session, réservé à une exécution Python interactive. `pythonSession` associe un identifiant de session `id` à une liste `bindings` de triplets `alias`, `name`, `publication` pour le calcul JavaScript ou TypeScript. Les modules Rust sont compatibles. Le serveur refuse le mélange avec `pythonBindings`.
- `pythonBindings` regroupe les liaisons par cellule Python pour un appelant JavaScript ou TypeScript. Chaque groupe contient `source` et un dictionnaire `names` associant chaque alias au nom d’origine. Les sources Python sont limitées à 2 Mio chacune et 8 Mio au total. Les liaisons Python et Rust partagent un plafond de 64 fonctions. Sur les profils compatibles, le serveur ajoute `pythonFunctions: true` à l’entrée du moteur Python pour demander ses signatures dans le champ `functions`. Le serveur contrôle les noms, formats et tailles sans interpréter de code Python.
- `session` contient un identifiant UUID v4 aléatoire et une action. Les actions `open` et `run` exécutent une cellule, `complete` et `inspect` prennent un curseur en points de code Unicode, `close` libère la session. Une requête par ligne sur le flux JSON du conteneur. Chaque moteur est lié à une version de profil. La session expire après 10 minutes d’inactivité ou 30 minutes au total. HTTP 410 indique qu’il faut repartir d’une session vide. Le client ne rejoue jamais le code d’un kernel expiré.
- `parquet` est le nom historique du lot réutilisable, commun aux trois formats. Il contient un autre UUID v4 et une action. `store` dépose les fichiers. `read` reprend les mêmes fichiers dans le même ordre sous des noms de table éventuellement différents, sans envoyer les octets. `close` demande la suppression. Le client conserve une référence au dernier lot du carnet, vérifie l’identité des objets File et redépose un lot expiré uniquement si la lecture a été refusée avant exécution. Le serveur limite le stockage à quatre lots et demande la suppression après 10 minutes d’inactivité ou à la fermeture normale. Dans Python en mode reproductible, `@ventes` insère une relation DuckDB. Utiliser par exemple `ventes.aggregate("sum(prix)").fetchone()[0]`. En interactif, lier à la place une sortie SQL agrégée.
- `rustModules` contient les tickets, alias de cellules et noms à lier pour JavaScript ou TypeScript uniquement. HTTP 412 indique un ticket expiré ou invalide.
- Une cellule JavaScript ou TypeScript peut combiner `pythonBindings` ou `pythonSession` avec `rustModules` avec des alias distincts et une limite commune de 64 liaisons. Les autres extensions restent mutuellement exclusives. Les identifiants restent en mémoire, hors des exports, du registre et des entrées du code utilisateur. Les traiter comme des secrets temporaires. Cette API locale ne fournit aucune authentification multiutilisateur.

## Limites de sécurité

Chaque cellule reproductible ou session interactive obtient un conteneur distinct avec l’utilisateur 10001, sans réseau externe ni capacités Linux, racine en lecture seule, élévation de privilèges interdite, 64 processus maximum et un répertoire temporaire en mémoire de 64 Mio. Les fichiers d’entrée sont privés, montés individuellement en lecture seule et supprimés en fin de calcul ou à la libération du lot réutilisable. Le serveur interrompt le calcul au délai configuré. Un second minuteur du conteneur, arrondi à la seconde supérieure et décalé d’une seconde, couvre la perte du serveur. Le conteneur est supprimé automatiquement et le serveur tente aussi sa suppression explicite.

Un arrêt brutal, une panne de la VM ou une erreur du système de fichiers peuvent laisser des fichiers ou conteneurs résiduels. Après incident, arrêter les traitements et vérifier le répertoire `trame-podman-<uid>` ainsi que les conteneurs `trame-run-*`. L’effacement physique, l’absence de swap et une rétention nulle ne sont pas garantis. Les sorties et messages d’erreur peuvent eux-mêmes contenir des données sensibles.

Les contrôles HTTP limitent les appels depuis d’autres pages. Un processus local peut néanmoins appeler cette API sans authentification. Les conteneurs partagent un noyau et les outils de calcul traitent des entrées potentiellement dangereuses. Exécuter uniquement des carnets et fichiers de confiance. Une offre multiutilisateur ouverte au code hostile exigerait un cloisonnement supplémentaire et une évaluation indépendante.

Références pour vérifier les options de [création de machine](https://docs.podman.io/en/latest/markdown/podman-machine-init.1.html), [les limites des conteneurs](https://docs.podman.io/en/latest/markdown/podman-run.1.html) et [les recommandations OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Docker_Security_Cheat_Sheet.html).

## Vérifications automatiques

À chaque push et pull request, le [workflow de vérification](../.github/workflows/ci.yml) installe dans un environnement Python temporaire la version de DuckDB épinglée pour le profil Analyse. `TRAME_REQUIRE_DUCKDB=1` rend sa présence obligatoire pour les tests d’aperçu et de sérialisation SQL. Sur un poste sans DuckDB, `npm run test:runners` peut toujours ignorer ces tests si la variable est absente.

Le [workflow d’intégration Podman](../.github/workflows/runners.yml) est prévu le lundi à 04 h 23 UTC et peut aussi être lancé depuis GitHub Actions. Il utilise une VM Ubuntu éphémère. Le service utilisateur de la VM est démarré avant de vérifier les prérequis de l’API. Toutes les constructions et les exécutions Podman restent sans privilèges.

Après compilation de l’API, refaire le parcours complet sur une machine de test avec Podman prêt. Les constructions remplacent les profils et identifiants générés localement.

```sh
npm run runners:build -- --jupyter
npm run runners:smoke -- --full
node_modules/.bin/tsx --tsconfig apps/web/tsconfig.json tools/runners/relations.mjs --large
node tools/lake/build.mjs
node_modules/.bin/tsx --tsconfig apps/web/tsconfig.json tools/lake/quality.mjs
```

Le mode `--full` exige les profils et fonctions nécessaires aux tests Rust, Python et R. Sans cette option, le test s’adapte aux profils installés. Le scénario DuckLake utilise un volume temporaire distinct et des données fictives.

## Reproduire les mesures

Ces scripts utilisent des données synthétiques et une API éphémère locale. Les clients de charge sont des processus Node. Les résultats de mémoire concernent le client et l’API dans un même processus, hors VM et navigateur.

| Commande | Ce que le test vérifie |
| --- | --- |
| `node tools/runners/dense-parquet.mjs --groups 600 --jupyter` | Écrit 4,8 Go non compressés, compare les sommes calculées par DuckDB et Python sur un même dépôt, puis libère les fichiers. |
| `npm run runners:smoke` | Avec le profil Jupyter, vérifie aussi Python, R, la complétion, les sessions et le partage de fichiers. Une jointure CSV et TSV vérifie les séparateurs et le décompte sur 300 000 lignes. Limites du processus, chaîne multilangage, refus de lecture externe, affichage, délai, annulation, reprise et Parquet via HTTP et Podman. |
| `npm run runners:smoke -- --large` | 20 Gio de texte répétitif avant compression, 20 971 520 lignes et environ 58 Mo de Parquet. |
| `node tools/runners/dense-parquet.mjs --groups 4` | Fichier non compressé de 32 Mo. Chaque groupe ajoute un million d’entiers de 64 bits. La [fixture Parquet](https://github.com/apache/parquet-format/blob/master/src/main/thrift/parquet.thrift) est générée en flux. |
| `node tools/runners/dense-parquet.mjs --groups 2500` | 20 Go écrits temporairement sur disque puis agrégés dans DuckDB. Délai de calcul porté à 240 secondes pour ce test. Vérifier l’espace libre avant de le lancer. |
| `TRAME_RUNNERS="$(cat .runners.generated.local)" node tools/runners/large-parquet.mjs --profile analyse` | 20 Gio sur HTTP avec vérification en mémoire par fragments, puis un fichier creux de 20 Gio avec une seule ligne monté dans DuckDB. Cette mesure sépare le transport de l’adressage au-delà de 4 Gio. |

### Mesures locales

Sur macOS, dans une VM Podman 6.2.1 configurée avec 2 CPU et 3 Gio, la cellule disposait de 1 CPU et 768 Mio. Le premier essai à 20 Go a renvoyé HTTP 507 lorsque la marge disque était insuffisante. La copie partielle a été supprimée. Après un essai à 18 Go et une nouvelle vérification de l’espace disponible, l’essai complet a réussi avec la même réserve.

| Scénario | Résultat observé |
| --- | --- |
| Parquet non compressé, 20 000 190 380 octets | 2 500 000 000 lignes, somme 1 249 998 750 000 000. Durée totale 87,434 s, pic RSS Node 208,5 Mio. Répertoire temporaire vide au retour. |
| Parquet compressé, 57 557 278 octets | 20 971 520 lignes, 21 474 836 480 octets de texte avant compression. Durée 2,887 s après génération. |
| Transport seul, 20 Gio | Vérification du flux complet sans stockage en 6,332 s. Pic RSS Node 229,1 Mio. |
| Adressage, 20 Gio logiques | Pied de fichier à l’octet 21 474 836 315. Seuls 20 480 octets alloués. DuckDB renvoie la somme attendue de 123. |

Le fichier dense utilise une seule colonne d’entiers, sans statistiques, et des groupes de valeurs répétées. Ces résultats ne prédisent ni les performances de jointures complexes ni celles d’un navigateur sur des données de production. L’interface a été testée séparément avec les carnets de démonstration.
