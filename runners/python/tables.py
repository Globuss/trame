"""Accès aux seules entrées attribuées à la cellule."""
import contextlib
import re
import sqlite3

MAX_TABLE_ROWS = 10_000
PREVIEW_ROWS = 50


def identifier(name):
    return '"' + name.replace('"', '""') + '"'


def column_type(rows, name):
    kinds = {type(row[name]) for row in rows if row.get(name) is not None}
    if not kinds:
        return "VARCHAR"
    if kinds == {bool}:
        return "BOOLEAN"
    if kinds == {int}:
        return "BIGINT"
    if kinds <= {int, float}:
        return "DOUBLE"
    if kinds == {str}:
        return "VARCHAR"
    raise ValueError("Types incompatibles dans la colonne " + name)


def bind_table(db, name, rows):
    if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
        return
    keys = list(dict.fromkeys(key for row in rows for key in row))
    if not keys or len(keys) > 512 or len(keys) * len(rows) > 500000:
        raise ValueError("Vérifiez les colonnes ou utilisez un fichier Parquet.")
    fields = [identifier(k) + " " + column_type(rows, k) for k in keys]
    db.execute("CREATE TABLE " + identifier(name) + "(" + ",".join(fields) + ")")
    sql = "INSERT INTO " + identifier(name) + " VALUES (" + ",".join("?" for _ in keys) + ")"
    db.executemany(sql, [tuple(row.get(k) for k in keys) for row in rows])


def file_paths(files, formats):
    if not isinstance(formats, dict) or not formats.keys() <= set(files):
        raise ValueError("Formats de fichiers invalides.")
    paths = {}
    for name in files:
        if not re.fullmatch("[a-z][a-z0-9_]{0,63}", name) or name in paths:
            raise ValueError("Référence de fichier invalide.")
        if name in formats and formats[name] not in ("csv", "tsv"):
            raise ValueError("Format de fichier invalide.")
        paths[name] = "/inputs/" + name + "." + formats.get(name, "parquet")
    return paths


def relation(db, path):
    if path.endswith(".parquet"):
        return db.read_parquet(path)
    options = {"delimiter": "\t"} if path.endswith(".tsv") else {}
    return db.read_csv(
        path, header=True, auto_detect=True, encoding="utf-8",
        parallel=False, compression="none", **options,
    )


def duckdb_connection(files, formats):
    import duckdb
    paths = file_paths(files, formats)
    db = duckdb.connect(":memory:", config={
        "threads": 1, "memory_limit": "192MB", "allow_unsigned_extensions": False,
        "allow_community_extensions": False, "autoinstall_known_extensions": False,
        "autoload_known_extensions": False, "enable_object_cache": False,
    })
    db.execute("LOAD parquet")
    if paths:
        db.execute("SET allowed_paths = ?", [list(paths.values())])
    db.execute("SET enable_external_access = false; SET lock_configuration = true")
    for name, path in paths.items():
        relation(db, path).create_view(name)
    return db


def preview_cursor(db, source):
    from duckdb import StatementType

    statements = db.extract_statements(source)
    if not statements or statements[-1].type != StatementType.SELECT:
        raise ValueError("Un aperçu nécessite une requête SELECT.")
    # Trame peut recréer les vues liées et les schémas de tables vides.
    for prelude in statements[:-1]:
        if prelude.type != StatementType.CREATE or not re.match(
            r'\s*CREATE TEMP (VIEW|TABLE) "', prelude.query, re.IGNORECASE
        ):
            raise ValueError("Un aperçu nécessite une seule requête SELECT.")
        db.execute(prelude)
    # La ligne témoin distingue une table de 10 000 lignes d'un extrait.
    # La limite porte uniquement sur la lecture finale, jamais sur une vue liée.
    return db.sql(statements[-1]).limit(MAX_TABLE_ROWS + 1)


def table_json(cursor, encode, max_bytes, allow_preview):
    if not cursor.description:
        raise ValueError("La requête doit renvoyer un tableau.")
    fields = [c[0] for c in cursor.description]
    if len(set(fields)) != len(fields):
        raise ValueError("Donnez un nom distinct à chaque colonne.")
    rows = []
    size = 2
    while (row := cursor.fetchone()) is not None:
        if len(rows) == MAX_TABLE_ROWS:
            if not allow_preview:
                raise ValueError("Utilisez une agrégation ou LIMIT 10000.")
            break
        text = encode(dict(zip(fields, row)))
        size += len(text.encode()) + bool(rows)
        if size > max_bytes:
            if not allow_preview:
                raise ValueError("Résultat trop volumineux. Limitez les lignes ou agrégez les données.")
            if not rows:
                raise ValueError("Première ligne trop volumineuse (2 Mio maximum).")
            break
        rows.append(text)
    else:
        return "[" + ",".join(rows) + "]", False
    return "[" + ",".join(rows[:PREVIEW_ROWS]) + "]", True


def query(data, encode, max_bytes):
    language, source, files = data["language"], data["source"], data["files"]
    allow_preview = data.get("allowPreview") is True
    if allow_preview and language != "duckdb":
        raise ValueError("Un aperçu nécessite DuckDB.")
    if language == "sql" and files:
        raise ValueError("Les fichiers liés nécessitent DuckDB.")
    formats = data.get("fileFormats", {})
    connection = duckdb_connection(files, formats) if language == "duckdb" else sqlite3.connect(":memory:")
    with contextlib.closing(connection) as db:
        for name, rows in data["inputs"].items():
            bind_table(db, name, rows)
        if language == "sql":
            db.execute("PRAGMA query_only=ON")
        cursor = preview_cursor(db, source) if allow_preview else db.execute(source)
        return table_json(cursor, encode, max_bytes, allow_preview)
