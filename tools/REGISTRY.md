# Examiner le registre de Trame avec DuckDB

Cet exemple facultatif utilise DuckDB en dehors de Trame. **Téléchargez manuellement** le registre d’un carnet. Placez `trame-registre.json` dans le dossier depuis lequel vous lancerez DuckDB. Les exemples ci-dessous supposent que ce dossier est la racine du dépôt. Vous pouvez aussi garder le fichier dans un dossier privé et indiquer le chemin absolu de [registry.sql](registry.sql).

L’export ne contient ni code ni valeurs de sortie. **Les noms de cellules peuvent être sensibles**, de même que les identifiants, les heures et les liens entre calculs. Le fichier reste sur disque après la fermeture de DuckDB. Ne l’ajoutez pas au dépôt et ne le partagez qu’après vérification.

## Avec la CLI DuckDB

Lancez `duckdb :memory:`, puis saisissez ces commandes dans la même connexion. Adaptez l’instant à votre export. Le suffixe `Z` indique l’heure UTC. DuckDB peut afficher les heures dans le fuseau de la connexion.

```text
.read tools/registry.sql
```

```sql
SELECT cell_name, revision, sql_engine, parquet_preview, executed_at, ms
FROM trame_latest
ORDER BY cell_name;

SELECT cell_name, revision, input_name, input_revision, input_preview_rows,
       transferred_rows, transferred_bytes
FROM trame_provenance((SELECT max(executed_at) FROM trame_revisions))
WHERE transferred_rows IS NOT NULL;

SELECT cell_id, cell_name, revision, available_at_export
FROM trame_at('2026-03-01T10:08:00Z')
ORDER BY cell_id;

SELECT executed_at, cell_name, previous_revision, revision, operation,
       writer_name, writer_revision, total_rows
FROM trame_writes
ORDER BY executed_at, revision;

SELECT cell_name, revision, input_name, input_cell_id, input_revision, input_record_present
FROM trame_provenance('2026-03-01T10:08:00Z')
ORDER BY cell_name, input_cell_id;
```

Le script affiche déjà les dernières révisions et leur provenance au dernier instant du fichier. Les tables, la vue et les fonctions de table sont temporaires. Relancez `.read` pour charger un nouvel export.

## Avec Python

Dans un environnement disposant du module `duckdb`, exécutez le même script. Cette variante a été vérifiée sur des données fictives avec DuckDB 2.0.1.

```python
from pathlib import Path
import duckdb

instant = "2026-03-01T10:08:00Z"
with duckdb.connect(":memory:") as db:
    db.execute(Path("tools/registry.sql").read_text(encoding="utf-8")).fetchall()
    print(db.execute("SELECT cell_name, revision FROM trame_latest").fetchall())
    print(db.execute("SELECT * FROM trame_provenance(?)", [instant]).fetchall())
```

## Comparer l’aperçu au volume transmis

Une ligne de provenance peut indiquer 50 lignes d’aperçu et plusieurs millions de lignes transmises. `transferred_rows` compte les lignes du Parquet fourni à Python. `transferred_bytes` mesure la taille du fichier. Ces mesures concernent uniquement la vue relue et ne permettent pas de savoir combien de lignes le script a effectivement parcourues. Une ancienne image sans reçu laisse ces deux champs à `NULL`.

Dans `trame_revisions`, `resource_kind` distingue tables, listes, objets, scalaires et reçus d’écriture. `resource_storage` distingue un résultat complet en mémoire (`inline`), une vue, un fichier lié et une source DuckLake. `total_rows` reste à `NULL` si le total est inconnu. `preview_rows` compte les lignes de l’aperçu. `observed_rows` indique combien de lignes ont servi à estimer les types JSON. `schema_format`, `described_columns` et `schema_truncated` résument le schéma sans exporter les noms ni les types de colonnes.

## Lire le résultat

- `trame_snapshots` indique l’identité publique de la table et la version de lecture DuckLake de chaque exécution concernée. Une requête figée peut ainsi lire la version 4 même si le registre ne possède encore aucune révision de la source. `revision` numérote les résultats de la cellule dans la session, `lake_version` désigne l’instantané de la table. Pour un contrôle de variation, `lake_previous_version` identifie aussi la version de référence effectivement lue. Ce champ reste NULL pour les autres calculs. Les anciens exports donnent une vue vide. L’empreinte publique permet de corréler deux exports mais ne permet pas de lire le volume.
- `trame_writes` montre les versions de table produites par une écriture DuckDB. Chaque opération figure une seule fois, même si le registre contient aussi le reçu de la cellule SQL. `total_rows` est le nombre de lignes de la table après l’opération. Les exports antérieurs à cette fonctionnalité donnent une vue vide.
- `sql_engine` identifie SQLite ou DuckDB pour les requêtes. `parquet_preview` signale une révision de l’aperçu d’un fichier. Sa taille correspond à l’aperçu sérialisé. L’export ne contient ni le fichier ni son empreinte et ne permet pas de vérifier que le même fichier a été relié. Pour les anciens exports sans ces champs, les deux colonnes valent respectivement `NULL` et `false`.
- `trame_latest` sélectionne le numéro le plus élevé de chaque cellule. `trame_at(instant)` sélectionne la dernière date inférieure ou égale à l’instant demandé. À date égale, le plus grand numéro l’emporte.
- `trame_provenance(instant)` donne une ligne par entrée directe des révisions sélectionnées. Si `bilan` a lu `ventes` en révision 1 et que `ventes` est depuis passée en révision 3, la jointure retrouve la révision 1 grâce à l’identifiant et au numéro enregistrés. Les calculs sans entrée n’ont aucune ligne dans cette vue de provenance.
- Si la fiche d’une entrée a quitté le [registre en mémoire](../libs/domain/REGISTRY.md), `input_record_present` vaut `false`. L’identifiant et le numéro demandés restent visibles. `available_at_export` indique uniquement si Trame détenait encore la valeur au moment du téléchargement. L’export ne permet pas de reconstituer cette valeur.
- Une cellule supprimée du carnet peut encore figurer dans le registre. En mode interactif, les variables partagées implicitement entre cellules échappent à ces liens déclarés.
