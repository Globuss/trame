# Architecture

Trame is structured as an Nx monorepo with a strict separation between the pure domain model, execution contracts, runtime adapters, web interface, and local API.

## Monorepo Layout

| Path | Role |
| --- | --- |
| [`libs/domain`](./libs/domain/src) | Pure TypeScript domain core. Defines the `Notebook` aggregate, cell types, commands, invariants, DAG topological sort and invalidation, `RevisionRegistry`, and the declarative `QualityRule` → bounded SQL compiler. Zero browser or Node.js runtime dependencies. |
| [`libs/execution-contract`](./libs/execution-contract/README.md) | Shared protocol types, identifier validators, supported language matrices, AI prompt contracts, and byte/row limits shared by `domain`, `web`, `api`, and container runners. |
| [`libs/kernels`](./libs/kernels/README.md) | In-browser WebAssembly engines: Python (Pyodide 314 / Python 3.14, NumPy, pandas), SQLite (`sql.js`), DuckDB-Wasm (Apache Arrow + Parquet extension), JavaScript (QuickJS), and TypeScript (stripped then run in QuickJS). |
| [`apps/web`](./apps/web/src) | React 19, Tailwind CSS v4, shadcn/ui, CodeMirror 6, TanStack Query, and SVG charts. Hosts the in-memory `Session` projection (execution scheduling, undo/redo, activity log, file handles, DuckLake bindings) and opt-in IndexedDB local versions. |
| [`apps/api`](./apps/api/README.md) | Stateless NestJS 11 server. Serves `dist/apps/web` in production, exposes `/api/health`, `/api/capabilities`, `/api/assist`, and (when explicitly enabled) bridges cell execution to rootless Podman (`/api/runners`) and DuckLake volumes (`/api/lake`). Never saves notebooks. |
| [`runners`](./runners/README.md) | Container definitions and worker entrypoints for optional local Podman execution: Python/DuckDB, Node (with Python & Rust WASI FFI), Rust WASI compiler/runner, Jupyter (IPython + R), and DuckLake (`runners/lake/runner.py`). |
| [`tools`](./tools) | Unified `npm run trame` launcher, Wasm asset fetcher, secret scanner, read-only MCP stdio bridge, and DuckLake end-to-end/performance suites. |

## Execution Model

### Dependency Graph & Reactivity

Every cell declares its inputs in `dependsOn` (automatically populated when selecting references with `@`). `libs/domain/src/graph.ts` rejects cycles and computes the exact downstream subgraph whenever a cell changes.

- **Reproducible mode (default):** Each cell runs in a fresh Web Worker (or fresh container under Podman) receiving only its declared inputs. The last expression produces a JSON-serializable output; `stdout` stays separate.
- **Interactive mode (opt-in):** Python, JavaScript, and TypeScript share a browser worker per language (or an IPython/R Jupyter session under Podman), keeping in-memory state across cells for exploratory work. Changing notebooks or refreshing the entire notebook resets the session.
- **Large results and DuckDB views.** A DuckDB `SELECT` returns up to 10,000 rows for a linked file and 1,000 for a DuckLake query, subject to the 2 MiB response budget. Larger queries eligible for preview return up to 50 rows. Downstream DuckDB cells replay the upstream `SELECT` as a temporary view or a CTE on DuckLake.
- **Python inputs.** An explicit view can feed one read-only Parquet projection into a reproducible Python cell. The SQL producer opens the requested DuckLake snapshot or reads the linked files. The Python consumer receives the projection without mounting the source volume. Staging removes the temporary file at the end of the run. The registry tracks the view revision, the attached snapshot, the output schema and the size of the projection. A snapshot identifies the default read context. SQL can explicitly query the table's history.

### No-Code Quality Checks

`quality` cells are first-class citizens in `libs/domain`:

1. Rules are stored as validated JSON in `cell.source` (`required`, `unique`, `minimum`, `maximum`, `allowed`, `variation`) with a single table/view/code dependency.
2. `libs/domain/src/qualitySql.ts` compiles each rule into a single-row aggregate DuckDB `SELECT` (status, total rows, anomaly count, observed measure), without streaming raw rows into React.
3. For `variation` checks on DuckLake tables, the session runs two sequential aggregate reads against explicit snapshot IDs (`v_current` and `v_previous`) and computes the delta without cross-snapshot joins.
4. One-click anomaly inspection generates an editable DuckDB query capped at 20 rows. High-cardinality text uniqueness inspection uses exact 8-way hash partitioning (`hash(col) % 8`) to stay within DuckLake's 192 MB DuckDB memory limit.

## Storage & Versioning Layers

Trame intentionally separates three distinct persistence and versioning scopes:

| Layer | Where it lives | Lifecycle | What it stores |
| --- | --- | --- | --- |
| **Document (`.trame.json`)** | In memory; exported manually or saved in IndexedDB via opt-in **Local versions** / auto-draft | User-controlled | Cell sources, embedded tables (≤ 5 MiB), parameters, quality rules, chart configs, dependencies, and public `lakeId` fingerprints (SHA-256). No results, logs, or keys. |
| **Session Registry (`RevisionRegistry`)** | In-memory per open notebook tab | Cleared on tab close or reset | Timestamped outputs (`v1`, `v2`, …), input revision links, runner digests, function call summaries, and in-session SQL mutations (`UPDATE`/`INSERT`/`DELETE`). Capped at 16 MiB values / 2 MiB metadata / 2,000 revisions. |
| **DuckLake Tables (optional)** | Dedicated named Podman volumes (`io.trame.storage=ducklake`) | Persistent across restarts until explicitly deleted | Full imported CSV/TSV/Parquet tables (up to 512 MiB) and immutable snapshots (up to 100 versions). The random volume access key stays in browser `localStorage`; only its SHA-256 `lakeId` is written to the notebook. |

## Security & Privacy Boundaries

- **Loopback-only API:** NestJS binds to `127.0.0.1` (or `::1` when configured) and enforces `Host`, `Origin`, and `X-Trame-Run` checks on compute and AI routes. Podman runners and DuckLake reject non-loopback bind addresses (`0.0.0.0` / `::`).
- **Trusted-code assumption:** Browser Web Workers allow interrupting long computations, and Podman containers run rootless with `--network=none`, read-only mounts, and strict memory/CPU/PID/timeout caps, but Trame is designed as a single-user tool for **trusted notebooks**. Never execute untrusted code without reviewing it first. Imported files and AI proposals always open without executing code.
- **No implicit data egress:** No telemetry, cloud sync, or external AI calls happen by default. When Ollama is enabled, the API verifies `cloud.disabled === true` on `127.0.0.1:11434/api/status` before sending prompts. When OpenRouter is enabled, the UI shows the destination and asks confirmation before each request, sending `zdr: true`, `data_collection: "deny"`, and `allow_fallbacks: false` (note that provider account settings and retention policies still apply).
- **Zero-injection SQL parameter binding on DuckLake:** Scalar string parameters referenced by DuckLake SQL queries are UTF-8 Base64-encoded (`decode(from_base64('...'))`) rather than interpolated as SQL string literals.
- **Secret scanning:** `npm run check:secrets` (and optional `.githooks/pre-commit`) scans staged files or full Git history for sensitive filenames and credential patterns.

## Technical Limits

| Component | Limit |
| --- | --- |
| Notebook file (`.trame.json`) | 8 MiB total, 500 cells max, 2 MiB source per cell |
| Embedded tables (CSV, TSV, XLSX, JSON, JSONL, GeoJSON, SQLite) | 5 MiB per file, 20,000 rows, 200 columns, 100,000 values per table |
| Excel (`.xlsx`) | 24 MiB uncompressed, 500 archive entries, 500,000 cells max |
| Note images (PNG, JPEG, WebP) | 2 MiB and 16 MP per image, 32 images per note (counts toward 8 MiB notebook limit) |
| Linked files (CSV, TSV, Parquet) | 50-row preview, 200 columns, 2 MiB preview payload; full-file queries bounded by DuckDB memory / runner transfer cap |
| DuckLake tables (optional) | 512 MiB per file, 100 versions per table, 16,384-char SQL query cap, 1,000 rows / 2 MiB output (50-row preview if exceeded), 192 MB DuckDB memory + 48 MB temp inside 768 MiB container |
| Charts | 1,000 points, 1 numeric series + 1 optional comparison series |
| Cell execution | Browser: 30 s per cell; 2 MiB JSON output, 64 KiB `stdout` (Podman timeouts set per profile) |
| Session `RevisionRegistry` | 16 MiB serialized values, 2 MiB metadata, 2,000 revisions per notebook (FIFO eviction) |
