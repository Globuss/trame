"""Un catalogue DuckLake par volume. Une commande par processus."""
import datetime
import decimal
import json
import math
import re
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import UUID

import duckdb

if __package__:
    from runners.python import tables
else:
    # Avec python -I, le répertoire du script est absent de sys.path.
    # Seul le code de l'image est importable, jamais le volume DuckLake.
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import tables


ROOT = Path("/lake")
INPUTS = Path("/inputs")
EXTENSIONS = Path("/opt/trame/extensions")
LIMIT = 2 * 1024**2
MAX_VERSIONS = 100
UPDATE_BATCH_ROWS = 500_000


class Rejected(Exception):
    pass


def require(condition, reason="invalid"):
    if not condition:
        raise Rejected(reason)


def validate(job):
    require(isinstance(job, dict))
    action = job.get("action")
    if "exportRelation" in job:
        require(action == "read" and job["exportRelation"] is True)
        require(set(job) == {"action", "exportRelation", "alias", "version", "sql"})
    if "alias" in job:
        require(action == "read" and "sql" in job)
        require(isinstance(job["alias"], str) and re.fullmatch(r"[a-z][a-z0-9_]{0,63}", job["alias"]))
    if action == "import":
        require(job.get("format") in ("csv", "tsv", "parquet"))
    elif action == "read":
        if "version" in job:
            require(type(job["version"]) is int and 0 < job["version"] < 2**53)
        if "sql" in job:
            sql = job["sql"]
            require(isinstance(sql, str) and len(sql) <= 16384 and sql.strip() and "\x00" not in sql)
    elif action == "replace":
        require(type(job.get("expected")) is int and 0 < job["expected"] < 2**53)
        operation = job.get("operationId")
        require(isinstance(operation, str) and re.fullmatch(
            r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}", operation
        ))
        require("from" in job)
        for key in ("column", "from", "to"):
            if key == "from" and job[key] is None:
                continue
            require(isinstance(job.get(key), str) and "\x00" not in job[key])
        require(0 < len(job["column"]) <= 256)
        require(max(len(job["from"] or ""), len(job["to"])) <= 1024)
    else:
        raise Rejected("invalid")
    return action


def encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()


def scalar(value):
    if isinstance(value, (datetime.date, datetime.time)):
        return value.isoformat()
    if isinstance(value, (decimal.Decimal, UUID, datetime.timedelta)):
        return str(value)
    if isinstance(value, int) and abs(value) >= 2**53:
        return str(value)
    if isinstance(value, float) and not math.isfinite(value):
        return str(value)
    require(value is None or isinstance(value, (str, int, float)), "query")
    return value


def fields(cursor):
    names = [c[0] for c in cursor.description]
    require(len(names) <= 200 and all(0 < len(n) <= 256 for n in names), "limit")
    require(len(set(names)) == len(names), "query")
    return names


def read_rows(cursor, output, allow_preview=False):
    names = fields(cursor)
    rows = output["rows"]
    remaining = LIMIT - len(encode(output))
    # Le schéma est facultatif. Ne pas réduire l'aperçu pour le faire tenir.
    output["schema"] = tables.result_schema(cursor.description)
    preview_count = 0
    while (values := cursor.fetchone()) is not None:
        row = dict(zip(names, map(scalar, values)))
        remaining -= len(encode(row)) + bool(rows)
        if remaining < 0 or len(rows) == 1000:
            require(allow_preview and preview_count, "limit")
            output.update(rows=rows[:preview_count], truncated=True)
            return
        rows.append(row)
        # Réserver le marqueur seulement si une ligne supplémentaire déborde.
        if len(rows) <= 50 and remaining >= len(b',"truncated":true'):
            preview_count = len(rows)


def select_statement(db, sql):
    tokens = duckdb.tokenize(sql)
    require(tokens and re.match(rb"(?i)(select|from|with)\b", sql.encode()[tokens[0][0]:]), "query")
    statements = db.extract_statements(sql)
    require(len(statements) == 1 and statements[0].type == duckdb.StatementType.SELECT, "query")
    return statements[0]


def projection(db, sql=None, *, allow_preview=False, **metadata):
    columns = fields(db.execute("SELECT * FROM donnees LIMIT 0"))
    total = db.execute("SELECT count(*) FROM donnees").fetchone()[0]
    output = {"total": total, "columns": columns, "rows": [], **metadata}
    if sql is None:
        read_rows(db.execute("SELECT * FROM donnees LIMIT 50"), output)
    else:
        try:
            read_rows(db.execute(select_statement(db, sql)), output, allow_preview)
        except duckdb.OutOfMemoryException:
            raise
        except duckdb.Error:
            raise Rejected("query") from None
    return output


def result(output, **metadata):
    response = {**output, **metadata}
    payload = encode(response)
    if len(payload) > LIMIT and "schema" in response:
        del response["schema"]
        payload = encode(response)
    require(len(payload) <= LIMIT, "limit")
    return payload


def export_projection(db, sql, version):
    # La relation reste paresseuse jusqu'à l'écriture. Son reçu est établi
    # à partir des métadonnées Parquet, sans relire la requête.
    try:
        rows = db.sql(select_statement(db, sql))
        receipt = tables.export_relation(db, rows)
    except duckdb.OutOfMemoryException:
        raise
    except (duckdb.Error, ValueError):
        raise Rejected("query") from None
    return encode({"value": None, "stdout": "", "version": version, **receipt})


def import_source(db, inputs, fmt):
    path = str(inputs / ("source." + fmt))
    if fmt == "parquet":
        relation = db.read_parquet(path)
    else:
        options = {"delimiter": "\t"} if fmt == "tsv" else {}
        relation = db.read_csv(
            path, header=True, auto_detect=True, encoding="utf-8",
            parallel=False, compression="none", **options,
        )
    relation.create("donnees")


def identifier(name):
    return '"' + name.replace('"', '""') + '"'


def replace(db, job):
    column = job["column"]
    columns = fields(db.execute("SELECT * FROM donnees LIMIT 0"))
    require(column in columns)
    name = identifier(column)
    # Seul le paramètre null désigne une valeur absente. La chaîne vide
    # et le texte "NULL" restent deux valeurs distinctes.
    predicate = (
        f"CAST({name} AS VARCHAR) IS NOT DISTINCT FROM ? "
        f"AND {name} IS DISTINCT FROM cast_to_type(?, {name})"
    )
    params = [job["from"], job["to"]]
    statement = f"UPDATE donnees SET {name} = ? WHERE {predicate}"
    values = [job["to"], *params]
    # Une colonne utilisateur peut masquer le rowid interne de DuckLake.
    if any(c.lower() == "rowid" for c in columns) or (
        db.execute("SELECT count(*) FROM donnees").fetchone()[0] <= UPDATE_BATCH_ROWS
    ):
        return db.execute(statement, values).fetchone()[0]

    # Un gros UPDATE conserve des lignes en mémoire hors du budget DuckDB.
    # Borner chaque instruction dans la transaction de write(), sans créer
    # de version intermédiaire ni modifier les identifiants du flux de changements.
    batches = db.execute(
        f"SELECT min(rowid), max(rowid), count(*) FROM donnees WHERE {predicate} "
        "GROUP BY rowid // ? ORDER BY min(rowid)", [*params, UPDATE_BATCH_ROWS],
    ).fetchall()
    if sum(count for _, _, count in batches) <= UPDATE_BATCH_ROWS:
        return db.execute(statement, values).fetchone()[0]
    changed = 0
    for start, end, expected in batches:
        count = db.execute(
            statement + " AND rowid BETWEEN ? AND ?", [*values, start, end],
        ).fetchone()[0]
        require(count == expected, "conflict")
        changed += count
    return changed


def history(db):
    rows = db.execute("""
        SELECT snapshot_id, snapshot_time,
               CASE WHEN author = 'Trame' AND commit_message = 'UPDATE' THEN commit_extra_info END
        FROM lac.snapshots()
        WHERE snapshot_id > 0 ORDER BY snapshot_id DESC LIMIT 101
    """).fetchall()
    require(len(rows) <= MAX_VERSIONS, "limit")
    snapshots = []
    receipts = {}
    for version, timestamp, metadata in rows:
        at = timestamp.astimezone(datetime.timezone.utc).isoformat(timespec="milliseconds")
        snapshot = {"version": version, "at": at.replace("+00:00", "Z")}
        if metadata:
            receipt = json.loads(metadata)
            receipts[receipt["id"]] = (version, receipt["previous"], receipt["count"])
            snapshot["changed"] = receipt["count"]
        snapshots.append(snapshot)
    return snapshots, receipts


def write(db, job, inputs, snapshots, receipts):
    versions = [s["version"] for s in snapshots]
    importing = job["action"] == "import"
    if importing:
        require(not versions, "conflict")
    else:
        require(versions, "conflict")
        # Le reçu et les données ont été validés par le même COMMIT.
        if job["operationId"] in receipts:
            version, previous, count = receipts[job["operationId"]]
            require(version == versions[0] and previous == job["expected"], "conflict")
            return result(projection(db), version=version, versions=versions, snapshots=snapshots, changed=count)
        require(versions[0] == job["expected"], "conflict")
    require(len(versions) < MAX_VERSIONS, "limit")
    db.execute("BEGIN")
    changed = None
    if importing:
        import_source(db, inputs, job["format"])
    else:
        changed = replace(db, job)
        if not changed:
            db.execute("ROLLBACK")
            return result(projection(db), version=versions[0], versions=versions, snapshots=snapshots, changed=0)
        receipt = {"id": job["operationId"], "previous": job["expected"], "count": changed}
        db.execute("CALL lac.set_commit_message('Trame', 'UPDATE', extra_info => ?)", [json.dumps(receipt)])

    # L'heure et l'identifiant ne sont connus qu'après validation. Réserver
    # leur taille maximale avant COMMIT pour pouvoir encore annuler l'écriture.
    preview = projection(db)
    largest = 2**53 - 1
    pending = {"version": largest, "at": "0000-00-00T00:00:00.000Z"}
    if changed is not None:
        preview["changed"] = changed
        pending["changed"] = changed
    result(preview, version=largest, versions=[largest, *versions], snapshots=[pending, *snapshots])
    db.execute("COMMIT")
    committed = db.execute("FROM lac.last_committed_snapshot()").fetchone()[0]
    snapshots, _ = history(db)
    return result(preview, version=committed, versions=[committed, *versions], snapshots=snapshots)


def execute(job, root=ROOT, inputs=INPUTS, extensions=EXTENSIONS):
    action = validate(job)
    catalog = root / "catalog.duckdb"
    reading = action == "read"
    if action != "import":
        require(catalog.is_file(), "conflict")
    # DuckDB peut lire son dossier temporaire même après désactivation des accès
    # externes. Le réserver à cette commande sans exposer les autres fichiers.
    with TemporaryDirectory() as work, duckdb.connect(config={
        "extension_directory": str(extensions), "threads": 1, "memory_limit": "192MB",
        "allow_unsigned_extensions": False, "allow_community_extensions": False,
        "autoinstall_known_extensions": False, "autoload_known_extensions": False,
        "preserve_insertion_order": False, "python_enable_replacements": False,
        "temp_directory": work, "max_temp_directory_size": "48MB",
    }) as db:
        db.load_extension("ducklake")
        options = ""
        if reading:
            snapshot = f", SNAPSHOT_VERSION {job['version']}" if "version" in job else ""
            options = f" (READ_ONLY{snapshot})"
        path = str(catalog).replace("'", "''")
        try:
            db.execute(f"ATTACH 'ducklake:{path}' AS lac{options}")
        except duckdb.InvalidInputException:
            if reading and "version" in job:
                raise Rejected("conflict") from None
            raise
        db.execute("USE lac")
        snapshots, receipts = history(db)
        if not reading:
            return write(db, job, inputs, snapshots, receipts)

        versions = [s["version"] for s in snapshots]
        require(versions, "conflict")
        selected = job.get("version", versions[0])
        require(selected in versions, "conflict")
        db.execute("SET allowed_directories = ?", [[str(catalog) + ".files/"]])
        exporting = job.get("exportRelation") is True
        if exporting:
            db.execute("LOAD parquet")
            db.execute("SET allowed_paths = ?", [[tables.EXPORT_PATH]])
        db.execute("SET enable_external_access = false; SET lock_configuration = true")
        # Le nom du carnet désigne l'instantané attaché dans cette connexion.
        # Ne pas réécrire le SQL de la cellule ni persister sa vue dans le catalogue.
        alias = job.get("alias")
        if alias and alias != "donnees":
            db.execute(f"CREATE TEMP VIEW {identifier(alias)} AS SELECT * FROM lac.main.donnees")
        db.execute("BEGIN TRANSACTION READ ONLY")
        try:
            if exporting:
                return export_projection(db, job["sql"], selected)
            return result(projection(
                db, job.get("sql"), allow_preview=bool(alias), version=selected,
                versions=versions, snapshots=snapshots,
            ))
        finally:
            db.execute("ROLLBACK")


def respond(raw, **options):
    try:
        require(len(raw) <= 128 * 1024, "limit")
        return execute(json.loads(raw), **options)
    except Rejected as error:
        return encode({"error": str(error)})
    except (ValueError, duckdb.ConversionException, duckdb.InvalidInputException):
        return encode({"error": "invalid"})
    except duckdb.OutOfMemoryException:
        return encode({"error": "limit"})
    except Exception:
        return encode({"error": "failure"})


if __name__ == "__main__":
    sys.stdout.buffer.write(respond(sys.stdin.buffer.read(128 * 1024 + 1)))
