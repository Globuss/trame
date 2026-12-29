# Trame

A local-first, self-hosted reactive notebook for repeatable data workflows.

Combine Markdown notes, typed parameters, SQL, Python, JavaScript, TypeScript, Rust, or R in one document. Validate tables with no-code data quality checks, track versioned datasets, and share the same notebook as an interactive app or a clean PDF report.

> **Note:** The user interface is currently in French.

## What Trame Does

- **Reactive polyglot cells.** Run SQL (SQLite and DuckDB), Python (Pyodide with NumPy and pandas), JavaScript, and TypeScript directly in the browser via WebAssembly. Optionally add local rootless Podman runners for Rust, R, and stateful Jupyter sessions. Dependencies are declared explicitly (`@name`), so only affected downstream cells are invalidated when data or parameters change.
- **Large files and versioned tables.** Query CSV, TSV, and Parquet files with DuckDB without loading the entire file into the browser UI. Large results automatically turn into 50-row previews while downstream SQL cells still compute over every row. Enable optional DuckLake storage to persist multi-hundred-MiB tables across restarts, query past snapshots (`FROM sales@v1`), apply atomic fixes (including `NULL` values), and compare consecutive versions.
- **No-code data quality checks.** Add declarative check cells for required values, uniqueness, min/max bounds, allowed values, and version-to-version total variations. Inspect anomalies in one click (capped at 20 rows) and surface a pass/warning/error summary in Application view and PDF reports.
- **One document, three views.** Build in **Edit** view, present in **Read** view, or hand off **Application** view (parameters and file uploads up front, code hidden by default). Export `.trame.json` notebooks, data-free templates, `.app.trame.json` apps, PDF reports, Markdown, or Jupyter `.ipynb`.
- **Local-first by default.** No account, cloud sync, or external AI provider is required. Notebooks stay in memory unless you explicitly export them or enable local browser saves (IndexedDB). An optional AI assistant supports local Ollama (with cloud disabled) or OpenRouter, always with manual review before execution.

## Quick Start (Self-Hosting)

### Option 1: Local Node.js (recommended)

Requires **Node.js 24** (or 22.16+) and `npm`. The first run needs internet access to fetch WebAssembly assets (Pyodide packages and the DuckDB Parquet extension) with integrity verification.

```sh
git clone https://github.com/Globuss/trame.git
cd trame
npm run trame
```

`npm run trame` installs/builds as needed, detects local Podman if available (otherwise falls back to browser engines), and opens [http://127.0.0.1:3333/](http://127.0.0.1:3333/). Press `Ctrl+C` to stop.

| Flag | Behavior |
| --- | --- |
| `npm run trame -- --browser` | Browser WebAssembly engines only (no Podman) |
| `npm run trame -- --podman` | Require local rootless Podman runners |
| `npm run trame -- --lake` | Require Podman and enable DuckLake versioned table storage |
| `npm run trame -- --port 3340 --no-open` | Bind a custom local port without opening a browser tab |
| `npm run trame -- --help` | Print all launcher options |

### Option 2: Docker Compose

Runs the compiled web app and NestJS API in a hardened, read-only container on `127.0.0.1:3333`:

```sh
docker compose up --build
```

Open [http://127.0.0.1:3333/](http://127.0.0.1:3333/). Stop with `docker compose down`.

> Docker Compose mode runs all browser WebAssembly engines (SQLite, DuckDB, Python, JS/TS). It does not mount a Podman socket or DuckLake volumes. Use `npm run trame -- --lake` on the host if you need Podman runners or persistent DuckLake tables.

### Option 3: Development Mode

```sh
npm ci --ignore-scripts
npm run build
npm run dev
```

Open Vite at [http://127.0.0.1:5173/](http://127.0.0.1:5173/) (API requests proxy to NestJS on `127.0.0.1:3333`).

### Hosting Scope

Trame is currently built for **single-user / trusted-host self-hosting** on loopback (`127.0.0.1` or `::1`). The server does not store notebooks or provide multi-user authentication yet, so do not expose it directly to an untrusted network.

## Try It in 60 Seconds

Start Trame and try either a built-in example from the sidebar or import one of the demo files in `exemples/`:

| Example | Where to find it | What it shows |
| --- | --- | --- |
| **Analyse des ventes** | Built-in (sidebar) | Embedded table, interactive chart, SQL aggregation, and Python summary |
| **Suivi des livraisons** | Built-in / [`exemples/livraisons.app.trame.json`](./exemples/livraisons.app.trame.json) | Application view with a live slider parameter, dynamic Markdown, and SQL join |
| **Contrôle des commandes** | [`exemples/controle-commandes.trame.json`](./exemples/controle-commandes.trame.json) | No-code data quality checks (uniqueness, required values, min threshold) + SQL anomaly inspection |
| **Mutations foncières** | [`exemples/mutations-foncieres.trame.json`](./exemples/mutations-foncieres.trame.json) | Linked large CSV queried with DuckDB views and bounded 50-row previews |
| **Atelier multilangage** | Built-in (sidebar) | Chaining Python → SQL → JavaScript → TypeScript in one dependency graph |

For usability sessions in French, try [creating a report from a blank notebook in ten minutes](./exemples/carnet-vierge/README.md), [taking over delivery tracking](./exemples/essai-livraisons.md), or [checking a monthly invoice batch](./exemples/facturation/README.md). Each guide separates participant materials from the observer’s answer key.

## Optional Capabilities

- **Podman runners (Rust, R, CPython, DuckDB, Node).** Execute cells inside network-disabled, read-only local containers with strict CPU, memory, and timeout caps. On macOS, create the dedicated `trame-runner` Podman VM once. See [runners/README.md](./runners/README.md).
- **DuckLake persistent tables.** Store CSV, TSV, or Parquet files up to 512 MiB in isolated Podman volumes with snapshot time-travel (`@v1`), batched atomic updates, and change-feed diffs. Benchmarked on 200 MiB / 5.24M rows under a 192 MB DuckDB memory cap. See [tools/lake/README.md](./tools/lake/README.md).
- **AI assistant (optional).** Disabled by default (you can still copy structured prompts and paste responses manually). Supports local Ollama (only when Ollama cloud features are disabled) or OpenRouter with ZDR settings. See [apps/api/README.md](./apps/api/README.md).

## Architecture

Trame is a TypeScript monorepo (Nx) built around a hexagonal domain core:

```text
apps/
  web/                    React 19 + Tailwind v4 + CodeMirror 6 workspace and in-memory Session
  api/                    Stateless NestJS 11 server (static app, AI proxy, Podman & DuckLake bridges)
libs/
  domain/                 Pure notebook aggregate, commands, DAG planner, RevisionRegistry, quality SQL compiler
  execution-contract/     Shared language list, protocol validators, and size limits
  kernels/                Browser WebAssembly engines (Pyodide, sql.js, DuckDB-Wasm, QuickJS)
runners/                  Optional rootless Podman container images (Python/DuckDB, Node, Rust WASI, Jupyter/R, Lake)
tools/                    CLI launcher, asset preparation, secret scanner, read-only MCP bridge, lake benchmarks
```

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the execution model, versioning layers, security boundaries, and technical limits.

## Documentation

| Document | Contents |
| --- | --- |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | Monorepo structure, execution engines, storage/versioning layers, privacy model, and limits |
| [docs/guide.md](./docs/guide.md) | User guide: file imports, SQL & views, DuckLake versioning, quality checks, sharing, shortcuts |
| [apps/api/README.md](./apps/api/README.md) | Local NestJS API, Docker Compose details, Ollama/OpenRouter setup, HTTP contract |
| [runners/README.md](./runners/README.md) | Setting up rootless Podman runners, macOS VM, Jupyter sessions, Rust/Python cross-calls |
| [tools/lake/README.md](./tools/lake/README.md) | DuckLake storage contract, volume management, and 200 MiB benchmarks |
| [libs/domain/REGISTRY.md](./libs/domain/REGISTRY.md) | In-memory revision registry and provenance model ([DuckDB queries](./tools/REGISTRY.md)) |
| [tools/MCP.md](./tools/MCP.md) | Optional read-only MCP stdio bridge for inspecting `.trame.json` structure |
| [DESIGN.md](./DESIGN.md) | UI design system and typography conventions |

## Development & Testing

CI runs the following checks on Node.js 24 and Python 3 (no Podman or AI provider required):

```sh
npm run check:secrets -- --history
npm ci --ignore-scripts --no-audit --no-fund
npm run lint
npm run build
npm test -- --output-style=static --skip-nx-cache
npm run test:tools
npm run test:runners
```

To enable the local pre-commit secret-scanning hook after cloning (inspect [.githooks/pre-commit](./.githooks/pre-commit) and [tools/check-secrets.mjs](./tools/check-secrets.mjs) first):

```sh
git config --local core.hooksPath .githooks
```

## License

Original source code is licensed under the [Apache License 2.0](./LICENSE). Third-party components keep their respective licenses; see [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
