"""Accès aux seules entrées attribuées à la cellule."""
import contextlib
import re
import sqlite3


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


def query(language, source, inputs, files, formats):
    if language == "sql" and files:
        raise ValueError("Les fichiers liés nécessitent DuckDB.")
    connection = duckdb_connection(files, formats) if language == "duckdb" else sqlite3.connect(":memory:")
    with contextlib.closing(connection) as db:
        for name, rows in inputs.items():
            bind_table(db, name, rows)
        if language == "sql":
            db.execute("PRAGMA query_only=ON")
        cursor = db.execute(source)
        if not cursor.description:
            raise ValueError("La requête doit renvoyer un tableau.")
        fields = [c[0] for c in cursor.description]
        if len(set(fields)) != len(fields):
            raise ValueError("Donnez un nom distinct à chaque colonne.")
        rows = cursor.fetchmany(10001)
        if len(rows) > 10000:
            raise ValueError("Utilisez une agrégation ou LIMIT 10000.")
        return [dict(zip(fields, row)) for row in rows]
