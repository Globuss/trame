# Polices de l’interface

DM Sans (copyright 2014 The DM Sans Project Authors) et JetBrains Mono (copyright 2020 The JetBrains Mono Project Authors) sont distribuées sous licence SIL Open Font License 1.1. Les textes complets et les mentions de copyright sont fournis avec les paquets Fontsource dans `node_modules/@fontsource-variable/dm-sans/LICENSE` et `node_modules/@fontsource-variable/jetbrains-mono/LICENSE`.

# Moteur analytique

- [DuckDB-Wasm](https://github.com/duckdb/duckdb-wasm) et [DuckDB avec ses extensions Parquet et JSON](https://github.com/duckdb/duckdb) sont distribués sous licence MIT.
- [Apache Arrow](https://github.com/apache/arrow) est distribué sous licence Apache 2.0. Les fichiers `LICENSE.txt` et `NOTICE.txt` du paquet JavaScript sont disponibles dans `node_modules/apache-arrow/` après installation.

# Import de tableaux

Papa Parse, read-excel-file, fflate et saxen sont distribués sous licence MIT. Les textes et mentions de copyright sont fournis avec les paquets dans `node_modules/papaparse/LICENSE`, `node_modules/read-excel-file/LICENSE`, `node_modules/fflate/LICENSE` et `node_modules/saxen/LICENSE`.

# Mise en forme des cellules

Trame embarque CodeMirror, Prettier, jsonc-parser, sql-formatter, Ruff via `@wasm-fmt/ruff_fmt` et rustfmt via `@scalar/rust-fmt`. La compilation regroupe leurs notices dans `/kernels/formatters.txt`, servi avec l’application. Le binaire de rustfmt inclut [option-ext 0.2.0](https://crates.io/crates/option-ext/0.2.0), distribué sans modification sous licence MPL-2.0.

# Composants shadcn/ui

Les composants de `apps/web/src/components/ui` sont adaptés du [registre shadcn/ui](https://github.com/shadcn-ui/ui). Voici leur licence.

MIT License

Copyright (c) 2023 shadcn

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

# Palette de commandes

La palette utilise [cmdk](https://github.com/pacocoursey/cmdk).

MIT License

Copyright (c) 2022 Paco Coursey

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

# Cellules Rust

L’éditeur utilise `@codemirror/lang-rust` et `@lezer/rust`. Le runner utilise les dépendances compilées depuis [Cargo.lock](runners/rust/Cargo.lock), dont `serde_json` et `syn`. Les sources et licences des dépendances Rust se trouvent dans le registre Cargo de l’étape de construction de l’image.

MIT License

Copyright (C) 2018-2021 by Marijn Haverbeke <marijn@haverbeke.berlin> and others

Copyright (C) 2018 by Marijn Haverbeke <marijn@haverbeke.berlin> and others

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
