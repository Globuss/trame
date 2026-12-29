"""Accès aux seules entrées attribuées à la cellule."""
import contextlib
import os
import re
import sqlite3
import stat

MAX_TABLE_ROWS = 10_000
PREVIEW_ROWS = 50
EXPORT_PATH = "/tmp/trame-result.parquet"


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


def duckdb_connection(paths, export=False):
    import duckdb
    db = duckdb.connect(":memory:", config={
        "threads": 1, "memory_limit": "192MB", "allow_unsigned_extensions": False,
        "allow_community_extensions": False, "autoinstall_known_extensions": False,
        "autoload_known_extensions": False, "enable_object_cache": False,
    })
    db.execute("LOAD parquet")
    allowed = list(paths.values())
    if export:
        allowed.append(EXPORT_PATH)
    if allowed:
        db.execute("SET allowed_paths = ?", [allowed])
    db.execute("SET enable_external_access = false; SET lock_configuration = true")
    return db


@contextlib.contextmanager
def python_inputs(data):
    inputs = data["inputs"]
    paths = file_paths(data["files"], data.get("fileFormats", {}))
    if not paths:
        yield inputs
        return
    if inputs.keys() & paths.keys():
        raise ValueError("Donnez un nom distinct à chaque entrée Python.")
    # La connexion doit rester ouverte jusqu'à la fin des lectures paresseuses.
    with contextlib.closing(duckdb_connection(paths)) as db:
        yield {**inputs, **{name: relation(db, path) for name, path in paths.items()}}


def select_relation(db, source):
    from duckdb import StatementType

    statements = db.extract_statements(source)
    if not statements or statements[-1].type != StatementType.SELECT:
        raise ValueError("Une requête SELECT est nécessaire.")
    # Trame peut recréer les vues liées et les schémas de tables vides.
    for prelude in statements[:-1]:
        if prelude.type != StatementType.CREATE or not re.match(
            r'\s*CREATE TEMP (VIEW|TABLE) "', prelude.query, re.IGNORECASE
        ):
            raise ValueError("Une seule requête SELECT est autorisée après les vues temporaires.")
        db.execute(prelude)
    return db.sql(statements[-1])


def export_relation(rows):
    # Parquet peut renommer silencieusement les doublons à la relecture.
    if len({name.casefold() for name in rows.columns}) != len(rows.columns):
        raise ValueError("Donnez un nom distinct à chaque colonne.")
    info = os.lstat(EXPORT_PATH)
    if not stat.S_ISREG(info.st_mode) or info.st_size:
        raise ValueError("Le fichier de transfert doit être vide.")
    # Le serveur monte un seul fichier. Aucun fichier voisin ni renommage.
    rows.write_parquet(EXPORT_PATH, use_tmp_file=False, row_group_size=12288)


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
    export = data.get("exportRelation") is True
    if export and (language != "duckdb" or allow_preview):
        raise ValueError("Le transfert nécessite une requête DuckDB complète.")
    if allow_preview and language != "duckdb":
        raise ValueError("Un aperçu nécessite DuckDB.")
    if language == "sql" and files:
        raise ValueError("Les fichiers liés nécessitent DuckDB.")
    paths = file_paths(files, data.get("fileFormats", {}))
    connection = duckdb_connection(paths, export) if language == "duckdb" else sqlite3.connect(":memory:")
    with contextlib.closing(connection) as db:
        for name, path in paths.items():
            relation(db, path).create_view(name)
        for name, rows in data["inputs"].items():
            bind_table(db, name, rows)
        if language == "sql":
            db.execute("PRAGMA query_only=ON")
        if export:
            export_relation(select_relation(db, source))
            return "null", False
        # La ligne témoin borne uniquement l'aperçu, jamais le transfert.
        cursor = select_relation(db, source).limit(MAX_TABLE_ROWS + 1) if allow_preview else db.execute(source)
        return table_json(cursor, encode, max_bytes, allow_preview)
