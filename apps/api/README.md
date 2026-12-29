# API locale de Trame

Trame est conçu pour une personne sur un poste de confiance. NestJS sert l’interface compilée et relaie les demandes d’assistance autorisées. Les [moteurs de calcul](../../libs/kernels/README.md) fonctionnent par défaut dans le navigateur. Le [mode Podman local](../../runners/README.md) permet d’activer des environnements configurés côté serveur. **Exporter le carnet en `.trame.json` ou vérifier sa sauvegarde locale avant de fermer ou de recharger l’onglet.** L’API ne sauvegarde ni les carnets ni les résultats.

## Démarrer depuis la racine du dépôt

Avec Node.js 24 et npm, exécuter `npm run trame` pour préparer et lancer l’interface et l’API locales. Ajouter `-- --no-open` pour un poste sans ouverture automatique du navigateur. Pour les [tables DuckLake](../../tools/lake/README.md), utiliser `npm run trame -- --lake` avec Podman rootless local. Seules les copies explicitement demandées sont conservées dans des volumes dédiés.

Pour séparer l’installation, la compilation et le démarrage, les commandes classiques restent disponibles.

```sh
npm ci --ignore-scripts
npm run build
npm start
```

Ouvrir [Trame sur le port 3333](http://127.0.0.1:3333/). En production, un seul processus sert `/api` et les fichiers de `dist/apps/web`. La compilation prépare Pyodide, SQLite et DuckDB avec son extension Parquet, puis construit l’API et l’interface. Si le dossier web manque au démarrage, les routes de l’API restent disponibles. Relancer la compilation complète et redémarrer pour rétablir l’interface.

Pour développer, lancer `npm run dev` à la place de la compilation et du démarrage. Ouvrir [Vite sur le port 5173](http://127.0.0.1:5173/). Son proxy cible `127.0.0.1:3333` pour `/api`. Garder ce port et cette adresse IPv4 en développement.

En production hors Docker, `PORT` change le port commun à l’interface et à l’API. L’adresse par défaut reste `127.0.0.1`. Pour écouter uniquement en IPv6 sur le poste, lancer `HOST=::1 npm start` ou `HOST=::1 npm run start:podman` et ouvrir [Trame en IPv6](http://[::1]:3333/). Les profils de calcul exigent une écoute sur la boucle locale. Les adresses génériques `0.0.0.0` et `::` sont refusées avec ces profils.

### Avec Docker Compose

Avec Docker et Compose disponibles, libérer le port 3333 et lancer depuis la racine du dépôt les commandes suivantes. La construction initiale nécessite l’accès à l’image Node, aux paquets npm à `extensions.duckdb.org` pour le module Parquet et à `cdn.jsdelivr.net` pour NumPy, pandas et leurs dépendances.

```sh
docker compose config --quiet
docker compose up --build --wait
docker compose ps
```

Ouvrir la même adresse [http://127.0.0.1:3333/](http://127.0.0.1:3333/). Pour arrêter et retirer le conteneur, utiliser `docker compose down`.

- Le [Dockerfile](../../Dockerfile) définit `HOST=0.0.0.0` **dans le conteneur**. [Compose](../../compose.yaml) publie le port uniquement sur `127.0.0.1:3333`. Garder le même numéro de port des deux côtés pour le contrôle de l’en-tête HTTP `Host`.
- Le processus s’exécute sous l’utilisateur `node`, avec un système de fichiers en lecture seule et sans volume de données. Compose retire toutes les capacités Linux, empêche l’acquisition de nouveaux privilèges et désactive la journalisation Docker.
- Compose vérifie `/api/health` et limite ce service à un CPU, 512 Mio de mémoire et 128 tâches. L’état `healthy` indique que l’API répond. Les moteurs du navigateur utilisent les ressources du poste. Les profils Podman se lancent séparément avec `npm run start:podman` et ont leurs propres limites.
- Le Dockerfile prépare les ressources Python, SQLite et DuckDB avant de copier les sources. Une modification de l’interface réutilise cette étape du cache. Les dépendances npm du serveur restent dans `dependencies`. Celles qui servent à construire l’interface sont dans `devDependencies` et leurs fichiers nécessaires sont intégrés à `dist/apps/web`.
- Compose ne transmet aucune clé ni variable de fournisseur. La préparation de consignes fonctionne sans modèle. Pour utiliser Ollama installé sur le poste, privilégier le lancement par npm. L’adresse `127.0.0.1` vue depuis le conteneur désigne le conteneur lui-même.

### Vérifier le service

Une fois Trame démarré, vérifier séparément l’API et les ressources de l’interface. En production avec le port par défaut, ces commandes ne déclenchent aucune génération.

```sh
curl -fsS http://127.0.0.1:3333/api/health
curl -fsS http://127.0.0.1:3333/api/capabilities
curl -fsSI http://127.0.0.1:3333/
curl -fsSI http://127.0.0.1:3333/kernels/python/pyodide.mjs
curl -fsSI http://127.0.0.1:3333/kernels/python/pyodide.asm.wasm
curl -fsSI http://127.0.0.1:3333/kernels/sql/sql-wasm.wasm
curl -fsSI http://127.0.0.1:3333/kernels/duckdb/duckdb-eh.wasm
curl -fsSI http://127.0.0.1:3333/kernels/duckdb/v1.5.4/wasm_eh/parquet.duckdb_extension.wasm
curl -fsSI http://127.0.0.1:3333/kernels/duckdb/v1.5.4/wasm_eh/json.duckdb_extension.wasm
```

Les réponses attendues sont `{"status":"ok"}` et, sans fournisseur configuré, `{"providers":[],"models":{}}`. Les fichiers doivent répondre en HTTP 200 avec les types HTML, JavaScript et `application/wasm` appropriés. Pour vérifier aussi le chargement des modules à la demande, exécuter une cellule de chaque langage dans le navigateur.

## Choisir une destination pour l’assistant

Le serveur lit ses variables d’environnement au démarrage. Redémarrer après toute modification, puis cliquer sur **Actualiser les modèles** dans l’assistant. Ne placer aucune clé dans une variable `VITE_*`, un carnet ou l’image Docker.

Par défaut, on peut préparer une consigne, la copier et saisir une réponse manuellement. Avec un modèle configuré, l’interface demande de choisir la destination, de vérifier le texte et de confirmer chaque envoi. Elle joint le contenu de la cellule de code ou de texte seulement sur demande. Elle ne joint ni les résultats ni les autres cellules. Vérifier les secrets et les données personnelles présents dans la consigne et la source avant de les partager.

### Créer un nouveau carnet

1. Dans **Assistant → Nouveau carnet**, décrivez les données attendues, les calculs et la présentation. Le modèle ne reçoit aucun contenu du carnet ouvert. Pour travailler sur des données privées, demandez un exemple fictif avec les noms de colonnes nécessaires.
2. Avec un modèle, vérifiez la destination et la consigne avant de confirmer l’envoi. Sans modèle, choisissez **Préparer la consigne**, puis **Coller la réponse JSON**. Le bouton **Essayer avec un exemple** remplit le champ avec un exemple local prédéfini.
3. Vérifiez le titre, le type, les entrées et le contenu de chaque cellule. **Modifier le JSON** permet de corriger la réponse et de la vérifier à nouveau. Le bouton **Créer le carnet** ouvre la proposition séparément, sans exécuter son code. Exportez le nouveau carnet pour le conserver.

Le navigateur vérifie la structure et les dépendances avec `parseNotebook`. Une proposition mal formée reste modifiable. La validation ne vérifie ni la sûreté du code ni la justesse des calculs. Le [serveur MCP local](../../tools/MCP.md) est indépendant de l’assistant et facultatif.

### Ollama sur le poste

Télécharger d’abord un modèle. [Désactiver le cloud](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features) dans le démon Ollama, par exemple en le démarrant avec `OLLAMA_NO_CLOUD=1 ollama serve`. Dans un autre terminal, vérifier que `curl http://127.0.0.1:11434/api/status` renvoie `cloud.disabled` à `true`. L’API vérifie cette valeur avant chaque envoi. Si le statut est absent, inaccessible ou négatif, elle ne transmet pas la consigne.

Pour démarrer la version compilée avec un modèle déjà installé, adapter son nom dans cette commande.

```sh
OLLAMA_ENABLED=true OLLAMA_MODEL=qwen2.5-coder:7b npm start
```

### OpenRouter à distance

**Laisser cette option désactivée si le contenu doit rester sur le poste.** Un envoi transmet le texte à OpenRouter et à son fournisseur. L’appel peut être facturé.

1. Dans le compte OpenRouter, désactiver la journalisation et la réutilisation des entrées et sorties. Choisir **ZDR only** pour les groupes Google et autres modèles. Selon les [règles de routage ZDR](https://openrouter.ai/docs/guides/features/zdr#allowing-or-excluding-safety-retention), le réglage par défaut d’un compte individuel peut autoriser une conservation à des fins de sécurité même si la requête demande ZDR.
2. Définir `OPENROUTER_ENABLED=true`, `OPENROUTER_MODEL` et `OPENROUTER_API_KEY` dans l’environnement du processus serveur. Utiliser un identifiant explicite de la forme `fournisseur/modele`, sans suffixe ni routage automatique.
3. Redémarrer Trame. L’API demande `zdr: true`, `data_collection: "deny"` et `allow_fallbacks: false`. Elle ne vérifie pas les paramètres du compte. Elle ne réessaie pas sur un autre modèle en cas d’échec.

OpenRouter décrit des [métadonnées conservées et des exceptions](https://openrouter.ai/docs/guides/privacy/data-collection), et sa politique ZDR autorise certains caches en mémoire. La configuration de Trame seule ne garantit donc pas l’absence de conservation par un tiers.

## Contrat HTTP

| Route | Réponse |
|---|---|
| `GET /api/health` | `{"status":"ok"}` |
| `GET /api/capabilities` | Fournisseurs configurés et noms des modèles, sans clé ni test de disponibilité |
| `POST /api/assist` | `{"source":"…"}` à relire avant application |
| `GET /api/runners` | Profils publics et disponibilité du moteur local. Aucun lancement si le catalogue est vide. |
| `POST /api/runners/run` | Une cellule et ses entrées en flux binaire. Voir le [protocole](../../runners/README.md#protocole). |

Les routes API refusent les paramètres de requête. Le POST d’assistance exige une origine HTTP locale autorisée et `Content-Type: application/json`. Le corps non compressé accepte deux formats distincts.

Pour modifier une cellule, utiliser `language` et éventuellement `source`.

```json
{
  "provider": "ollama",
  "language": "sql",
  "instruction": "Calcule la moyenne de la colonne montant.",
  "source": "SELECT montant FROM commandes"
}
```

Pour un nouveau carnet, envoyer uniquement les trois champs ci-dessous. Le serveur refuse toute source ou pièce jointe, même vide.

```json
{
  "kind": "notebook",
  "provider": "ollama",
  "instruction": "Compare les ventes de trois magasins fictifs dans un graphique."
}
```

Le champ de réponse `source` contient alors du texte JSON. Un modèle doit prendre en charge les réponses JSON. La proposition utilise un format plus court que les fichiers `.trame.json` exportés. Le navigateur crée les identifiants du carnet et sa date. Les dépendances sont les noms des cellules, sans identifiants à inventer.

```json
{
  "title": "Exemple fictif",
  "cells": [
    { "type": "data", "name": "ventes", "source": [{ "montant": 25 }], "dependsOn": [] },
    { "type": "sql", "name": "total", "source": "SELECT SUM(montant) AS total FROM ventes", "dependsOn": ["ventes"] }
  ]
}
```

- Une proposition comporte de 1 à 10 cellules. Les types acceptés sont `markdown`, `python`, `javascript`, `typescript`, `rust`, `r`, `sql`, `data`, `parameter` et `chart`. Un paramètre possède un libellé, un type de contrôle et une valeur, sans dépendance. Les données sont une liste d’objets simples. Un graphique exige une entrée et un objet de configuration avec `x`, `y` et `kind` égal à `bar` ou `line`. Le champ facultatif `source.indicator` accepte `sum`, `average`, `last` ou `none`.
- `provider` vaut `ollama` ou `openrouter`. Pour une cellule, `language` vaut `markdown`, `sql` (SQLite), `duckdb`, `python`, `javascript`, `typescript`, `r` ou `rust`. Le dialecte SQL suit le moteur choisi. Les tables liées et les fichiers sont exclus de la demande. Dans une proposition de carnet, une requête garde `"type":"sql"`. Son champ `engine` peut valoir `sqlite` (par défaut) ou `duckdb`. Le moteur choisi apparaît dans l’aperçu.
- Les consignes pour une cellule ou un carnet tiennent compte de NumPy et pandas dans les environnements Python fournis. R et Rust nécessitent un profil Podman compatible. Ces indications sont communes aux demandes préparées manuellement et aux deux fournisseurs.
- La consigne est obligatoire. Limites de 4 000 caractères pour la consigne et 24 000 pour la source facultative, comptés en unités UTF-16. Le corps JSON entier doit tenir dans 64 Kio.
- Le serveur accepte deux générations simultanées par processus, avec un délai de 60 secondes. Il demande au modèle au plus 2 048 jetons de sortie. Il refuse les réponses de plus de 512 Kio après décompression, les propositions vides ou dépassant 24 000 unités UTF-16 et les demandes d’appel d’outils.

| Code | Vérification à effectuer |
|---|---|
| 400, 413, 415 | Champs JSON, taille et type du corps |
| 403 | Hôte, origine et activation du fournisseur |
| 429 | Attendre la fin d’une des deux générations |
| 502, 503, 504 | Disponibilité du modèle, mode local d’Ollama, format de réponse ou délai |

## Limites de sécurité

- **Accès local.** L’API accepte `localhost` et l’adresse locale correspondant au mode d’écoute (`127.0.0.1` ou `[::1]`) avec le port d’écoute, ainsi que le port 5173 en développement. Les demandes de calcul exigent un client local et une origine qui correspond exactement au nom d’hôte et au port de la requête. Ces contrôles ne permettent pas d’authentifier un utilisateur. Un autre processus local peut appeler l’API et consommer le crédit d’un modèle activé. Aucun quota de dépenses ni cloisonnement entre utilisateurs n’est prévu. Ne pas publier ce service sur le réseau.
- **Contenu.** L’API traite les demandes d’assistance en mémoire, ne journalise pas les corps et marque les réponses API `no-store`. Les fichiers exportés, le presse-papiers, les éventuels journaux du démon local et les services tiers restent sous leur propre contrôle. Fermer l’assistant ne garantit pas l’interruption d’une génération déjà transmise.
- **Exécution.** Par défaut, le serveur n’exécute aucune cellule. Avec `TRAME_RUNNERS`, il pilote Podman et écrit les fichiers liés dans un dossier temporaire privé. Les profils qui annoncent `csvFiles: true` acceptent les fichiers CSV et TSV en UTF-8 en plus du Parquet. Le serveur monte les copies en lecture seule sous les alias du carnet. Il les supprime à la fin du calcul ou, pour un groupe réutilisé, à sa fermeture ou après dix minutes d’inactivité. Un processus local peut utiliser ce service. Garder la version avec runners sur le poste individuel. Relire le code proposé ou importé avant de l’exécuter. Les workers du navigateur permettent d’interrompre un calcul, sans garantir l’isolation de code hostile.
- **Fichiers servis.** En production, le serveur limite les chemins aux fichiers de `dist/apps/web` après résolution des liens symboliques. Ne déposer aucun secret dans ce dossier. La politique de sécurité du contenu limite les scripts, les workers et les connexions de la page à sa propre origine et autorise WebAssembly. Elle ne s’applique pas aux appels du serveur vers un modèle.

Pour tester l’API depuis la racine, lancer `npm run nx -- test api`. Les [tests HTTP](test/http.test.ts) utilisent un port local temporaire et un dossier web de test. Les [tests d’assistance](test/assistance.test.ts) simulent les fournisseurs. Ils ne valident ni un compte distant ni une image Docker ni l’exécution des moteurs dans un navigateur.

## Stockage objet et calcul distant à l’étude

**Lire les données là où elles sont stockées.** Dans le [carnet des mutations foncières](../../exemples/mutations-foncieres.trame.json), on pourrait relier `table_csv` à une source autorisée et choisir un profil de calcul dans la même région. La vue `requete` et le bilan SQL resteraient identiques. L’administrateur définirait les emplacements et les profils disponibles. Aucun connecteur cloud ni lancement à distance n’est disponible aujourd’hui.

1. **Commencer par la lecture seule.** Tester le même connecteur sur [Amazon S3](https://docs.aws.amazon.com/AmazonS3/latest/userguide/RetrievingObjectVersions.html) et [OVHcloud Object Storage](https://www.ovhcloud.com/fr/public-cloud/object-storage/). Vérifier sur chaque service la lecture d’une version précise. Prévoir un adaptateur distinct pour [Azure Blob Storage](https://learn.microsoft.com/en-us/azure/storage/blobs/versioning-overview) selon la demande.
2. **Garantir une lecture cohérente.** Au début de « Tout exécuter », résoudre une seule fois la version demandée et la consigner dans la provenance, séparément des révisions de table Trame. Si le stockage ne gère pas les versions, partager une même copie temporaire entre les cellules et signaler que la relecture ultérieure n’est pas garantie. Si une version demandée a disparu, arrêter le calcul.
3. **Tester sur une VM Linux dédiée à une personne.** Installer Trame et Podman sans privilèges près du stockage. Garder l’API sur la boucle locale, accessible par tunnel SSH. Seul le connecteur serveur peut lire les objets autorisés. Transférer les données en flux vers un fichier temporaire monté en lecture seule dans les conteneurs sans réseau. Exclure clés et URL signées du carnet, des cellules et des journaux. Nettoyer les copies après exécution, annulation ou expiration.

**Critère de réussite.** Comparer le bilan du même CSV de 200 Mio en local et sur la VM. Remplacer l’objet entre la vue et le bilan pour vérifier la cohérence. Mesurer le délai du premier résultat et le volume transféré. Seuls l’aperçu et le bilan doivent revenir au navigateur.

**Quand séparer le calcul de l’API ?** Si plusieurs calculs doivent tourner en parallèle ou réclament des machines différentes, transmettre des références de sources aux machines de calcul. Aujourd’hui, [le runner](src/runners/application/ports.ts) reçoit des chemins locaux. Réserver les tâches à la demande aux calculs autonomes et garder chaque session Jupyter sur la même machine jusqu’à son expiration.
