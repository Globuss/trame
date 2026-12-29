# Trame User Guide

> The Trame UI labels are currently in French. Where helpful, French UI labels are shown in **bold** alongside their English meaning.

## Importing Data

Use **Importer un fichier** in the sidebar (or drag and drop onto the notebook) to load data or documents:

- **CSV / TSV:** Files up to 5 MiB are embedded directly into the notebook. Files larger than 5 MiB are automatically **linked** (queried in place by DuckDB without copying rows into `.trame.json`). You can also link smaller CSV/TSV files explicitly via **Lier un CSV ou TSV**. Text files must be UTF-8 with column headers on row 1.
- **Parquet:** Always linked and queried by DuckDB with a 50-row preview.
- **Excel (`.xlsx`):** Select sheets in the preview and adjust the header row if the workbook has a title banner. Trame reads cached cell values and does not recalculate Excel formulas.
- **JSON / JSONL / NDJSON:** Imports arrays of objects, single objects, or top-level named object arrays. Nested values become JSON strings queryable in SQL.
- **GeoJSON:** Properties become table columns; point features expose `longitude` and `latitude` (and an offline **Position** coordinate plot for up to 1,000 points).
- **SQLite (`.db`, `.sqlite`, `.sqlite3`):** Pick tables to copy as standalone snapshots (up to 5 MiB).
- **Markdown & Images:** Drop `.md` files as editable notes, or paste/drop PNG, JPEG, or WebP images into notes.

### Replacing a Source

From a data cell's menu, choose **Remplacer les données**. Trame checks for removed or retyped columns, preserves the cell's identity and downstream links, and lets you refresh all affected cells without re-running pinned historical queries (`@v1`).

---

## Querying with SQL & Views

### SQLite vs. DuckDB

- **SQLite** is the default engine for small embedded tables.
- **DuckDB** supports medians, linked CSV/TSV/Parquet files, DuckLake tables, automatic bounded views, and versioned table writes (`UPDATE`, `INSERT INTO`, `DELETE FROM`).
- Under any table, click **Interroger en SQL** to build a `COUNT`, `SUM`, `AVG`, `MEDIAN`, `MIN`, `MAX`, `GROUP BY`, or filtered query without writing SQL by hand.

### Automatic Previews & DuckDB Views

For a single DuckDB `SELECT` (optionally with `WITH`), Trame keeps full results up to 10,000 rows and 2 MiB JSON. Above that threshold, it automatically displays a 50-row preview (**Aperçu automatique**) while downstream DuckDB cells replay the full query on demand.

To force view behavior even for small results, enable **Utiliser comme vue** in the cell settings. Views are read-only and re-executed whenever a downstream DuckDB cell reads them.

### Querying Past Revisions in a Session

In-memory outputs in the current tab are numbered `v1`, `v2`, … in the session registry. Reference a specific revision in SQL with `@v` or `VERSION AS OF`:

```sql
SELECT current.mois, previous.ca_2026 AS before, current.ca_2026 AS after
FROM ventes AS current
JOIN ventes VERSION AS OF 1 AS previous ON previous.mois = current.mois
WHERE current.ca_2026 <> previous.ca_2026;
```

You can also pick versions from **Versions des sources** under a SQL cell, or type `FROM ventes@` in the editor for autocomplete.

### In-Session SQL Writes

With DuckDB, a single `UPDATE`, `INSERT INTO`, or `DELETE FROM` statement targeting an embedded table or SQL result creates a new session revision (`v4 → v5`) without mutating the original `.trame.json` source. Linked files and DuckLake tables stay read-only in SQL cells.

---

## Versioning Large Tables with DuckLake

Start Trame with Podman and DuckLake enabled:

```sh
npm run trame -- --lake
```

1. **Import & persist:** Import a CSV, TSV, or Parquet file (up to 512 MiB). Under the linked data cell, click **Activer l’historique des données** then **Créer et utiliser la copie**. Trame streams the file once into an isolated Podman volume.
2. **Save locally:** Save a checkpoint in **Versions locales** (or enable auto-draft) so reopening the notebook in the same browser profile reconnects to the volume without re-uploading the source file.
3. **Query normally:** Use the cell's normal name in any DuckDB SQL cell (`FROM table_csv`). Large `SELECT` queries automatically produce 50-row previews and replay cleanly as views in downstream DuckDB cells.
4. **Fix values atomically:** Open **Historique** → **Remplacer une valeur**. Pick a column, enter the exact value to replace (or check **Valeurs manquantes (NULL)** to target SQL `NULL` separately from empty strings), enter the new value, and click **Créer une version**. Massive updates are batched inside a single transaction so they create one atomic snapshot.
5. **Compare & time-travel:** Click **Comparer à la v1** to inspect changed row count and before/after values. Query any snapshot from SQL with `FROM table_csv@v1` (autocomplete lists snapshots with timestamps and modified row counts).
6. **Combine with parameters:** Link a `parameter` cell alongside the versioned table (or a view pinned to `@v1`) to filter a 200 MiB table interactively from Application view:

```sql
SELECT count(*) AS matching_rows
FROM ventes@v1
WHERE prix_eur >= (SELECT value FROM seuil);
```

### Read a full DuckLake view in Python

Select **Analyse** or **Jupyter** in **Reproductible** mode. In a DuckDB cell named `detail`, enable **Utiliser comme vue** and link the versioned table. For example, use `SELECT prix_eur FROM ventes@v1`. In a Python cell, select `@detail` to link the view and run the following expression.

```python
detail.aggregate("count(*), sum(prix_eur)").fetchone()
```

Open **Variables et fonctions**, choose the Python result, and check **Résultats utilisés** for the view revision, attached DuckLake version, and Parquet row count and size. The view preview remains limited to 50 rows. A direct Python file input must be switched to an explicit SQL view before enabling history.

Each SQL cell uses one versioned table and one default snapshot. Changes go through the replacement form, with up to 100 versions per table. See [tools/lake/README.md](../tools/lake/README.md) for volume management and benchmarks.

---

## No-Code Data Quality Checks

Try the demo notebook at [`exemples/controle-commandes.trame.json`](../exemples/controle-commandes.trame.json), or insert a check cell via **+** → **Contrôle qualité** (or `/qualite`).

Choose a source table (embedded, linked file, DuckDB view, DuckLake table, or Python/JS/TS/Rust tabular result), a column, a rule, and a severity (**Alerte** or **Erreur**):

| Rule | Behavior |
| --- | --- |
| **Valeurs obligatoires** | Flags SQL `NULL` values (empty strings count as present). |
| **Valeurs uniques** | Counts duplicate occurrences beyond the first (ignores `NULL`). |
| **Minimum / Maximum autorisé** | Inclusive numeric bound; non-numeric or non-finite values count as anomalies (`NULL` ignored). |
| **Valeurs autorisées** | Exact case- and whitespace-sensitive list (up to 100 values); optional toggle to allow empty strings (`NULL` ignored). |
| **Variation du total** | On a DuckLake table, compares the column sum against the previous snapshot (`±%` threshold). |

- **One-click anomaly inspection:** When a row-level check finds issues, click **Interroger les anomalies en SQL** to insert and run an editable DuckDB query returning up to 20 failing rows.
- **Application & PDF summary:** Active checks are summarized automatically at the top of Application view and in exported PDF reports (distinguishing passing, warning, error, stale, empty, and failed checks).

---

## Polyglot Workflows & Shared Functions

### Passing Values Across Languages

Type `@` in any code or SQL cell to link an upstream cell's output:

- **Python** receives tables as lists of dicts (`pd.DataFrame(ventes)` works with NumPy and pandas loaded on demand).
- **JavaScript / TypeScript** receive JSON values directly.
- **Rust** (Podman) reads inputs from `inputs["name"]` and returns JSON via `json!(...)`.
- **R** (Podman Jupyter profile) receives inputs and supports stateful sessions in interactive mode.

### Calling Python or Rust Functions from JS/TS

Define a Python `def` or a Rust `pub fn`, run the cell, then click **Utiliser en TypeScript** (or type `@` / `cell_name.` in a JS/TS cell).

- **Reproducible mode:** Standalone Python functions and compiled Rust WASI modules execute cleanly on demand with explicit input/output limits (2 MiB each way).
- **Interactive mode:** Python calls run inside the active session (preserving imports and global variables).

Try the built-in **De Python à TypeScript** and **De Rust à TypeScript** examples, or [`exemples/numpy-typescript.trame.json`](../exemples/numpy-typescript.trame.json).

---

## Sharing, Apps & Exports

Open **Partager** (`Cmd/Ctrl + S`) to choose an output format:

- **Application Trame (`.app.trame.json`):** Opens directly in Application view with parameters and file upload slots at the top. Data cells are emptied by default unless you opt to include embedded tables.
- **Rapport PDF:** Opens a print-ready preview excluding code, raw data tables, `stdout`, disabled cells, and stale/error outputs, with checkboxes to hide individual sections.
- **Carnet Trame (`.trame.json`):** Full editable notebook (code, notes, parameters, embedded tables, quality rules; excludes execution outputs and logs).
- **Modèle Trame (`-modele.trame.json`):** Strips all data cells so a colleague can drop in fresh files and re-run the workflow.
- **Jupyter (`.ipynb`) & Markdown (`.md`):** Portable static/interoperable exports.

---

## Editing & Keyboard Shortcuts

- **Dynamic note values:** Inside Markdown notes, reference parameters or scalar results with `{{seuil}}`, `{{total.montant}}`, `{{ventes[0]["Prix TTC"]}}`, or `{{ventes.length}}` (or use the **Valeur** picker in the note toolbar).
- **Disabling cells:** Disable any cell from its menu to suspend its downstream branch without deleting code; disabled branches are hidden in Read, Application, and PDF views.
- **Code formatting:** Format SQL, Python, Rust, JS, TS, or JSON locally in a Web Worker.

| Action | macOS | Windows / Linux |
| --- | --- | --- |
| Command palette / search cells (`#4`) | `Cmd + K` | `Ctrl + K` |
| Run active cell / finish note | `Shift + Enter` | `Shift + Enter` |
| Insert cell below | `Option + Enter` | `Alt + Enter` |
| Run entire notebook | `Cmd + Enter` | `Ctrl + Enter` |
| Refresh missing / stale / failed cells | `Cmd + Shift + Enter` | `Ctrl + Shift + Enter` |
| Autocomplete (`@`, `/`, `@v`, functions) | `Option + I` | `Ctrl + Space` |
| Format cell | `Option + Shift + F` | `Alt + Shift + F` |
| Go to referenced source cell | `F12` or `Cmd + Click` | `F12` or `Ctrl + Click` |
| Find & replace in notebook | `Cmd + F` | `Ctrl + F` |
| Share / export | `Cmd + S` | `Ctrl + S` |
