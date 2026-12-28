# Corriger une ligne et retrouver les deux versions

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

## Ce que cela implique pour Trame

1. **Conserver une table sur demande.** Le [chemin actuel](../../apps/web/src/lib/sqlMutation.ts) copie la table et renvoie toutes les lignes au navigateur. Pour une grande table, le navigateur devrait recevoir une référence, le schéma, un aperçu borné et un reçu. Le fichier lié d’origine resterait intact. Il faut définir la durée de conservation des données et des anciennes versions avant d’activer ce stockage.
2. **Garder les versions par table.** Le [registre](../../libs/domain/src/registry.ts) associerait chaque révision à une table stable et à l’instantané du moteur. Deux reçus distincts pourraient pointer vers le même état. Une version purgée doit rester signalée comme indisponible. Une vue courante se relit à la demande, une vue figée conserve les références de ses entrées.
3. **Conserver la provenance entre cellules.** Un reçu relierait l’identifiant d’opération, la cellule, les entrées réellement lues et la sortie produite. Le journal de la table permet de retrouver une écriture. Seul le carnet connaît aussi les calculs Python, les fonctions Rust et les graphiques qui en dépendent. Éviter de recopier le code ou les valeurs dans les métadonnées de commit.
4. **Isoler les écritures.** Pour un premier essai intégré, un seul processus contrôlerait le [catalogue DuckLake local](https://ducklake.select/docs/stable/duckdb/usage/choosing_a_catalog_database). Les cellules libres conserveraient leurs restrictions d’accès. Une nouvelle exécution complète devrait recalculer la simulation sans modifier une table durable à l’insu de l’utilisateur.

Ce test local à un seul rédacteur retrouve l’identifiant d’opération après reconnexion. Il reste à vérifier la reprise après coupure sans doublon, les conflits entre rédacteurs, les droits d’accès et la purge. Les vues et le changement de schéma ont été testés uniquement sur DuckLake. L’essai ne mesure ni les performances de l’interface, ni la mémoire totale du processus, ni le coût du transport sous Podman.
