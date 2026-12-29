"""Un catalogue DuckLake par volume. Une commande par processus."""
import datetime
import decimal
import json
import math
import re
import sys
from pathlib import Path
from uuid import UUID

import duckdb


ROOT = Path("/lake")
INPUTS = Path("/inputs")
EXTENSIONS = Path("/opt/trame/extensions")
LIMIT = 2 * 1024**2
MAX_VERSIONS = 100


class Rejected(Exception):
    pass


def require(condition, reason="invalid"):
    if not condition:
        raise Rejected(reason)


def validate(job):
    require(isinstance(job, dict))
    action = job.get("action")
    if action == "import":
        require(job.get("format") in ("csv", "tsv", "parquet"))
    elif action == "read":
        if "version" in job:
            require(type(job["version"]) is int and 0 < job["version"] < 2**53)
        if "sql" in job:
            require(isinstance(job["sql"], str) and 0 < len(job["sql"]) <= 16384)
    elif action == "replace":
        require(type(job.get("expected")) is int and 0 < job["expected"] < 2**53)
        operation = job.get("operationId")
        require(isinstance(operation, str) and re.fullmatch(
            r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}", operation
        ))
        for key in ("column", "from", "to"):
            require(isinstance(job.get(key), str) and "\x00" not in job[key])
        require(0 < len(job["column"]) <= 256)
        require(max(len(job["from"]), len(job["to"])) <= 1024)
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


def read_rows(cursor):
    names = fields(cursor)
    rows = []
    size = 0
    while (values := cursor.fetchone()) is not None:
        row = dict(zip(names, map(scalar, values)))
        size += len(encode(row)) + 1
        require(size <= LIMIT and len(rows) < 1000, "limit")
        rows.append(row)
    return rows


def projection(db, sql=None):
    columns = fields(db.execute("SELECT * FROM donnees LIMIT 0"))
    total = db.execute("SELECT count(*) FROM donnees").fetchone()[0]
    if sql is None:
        rows = read_rows(db.execute("SELECT * FROM donnees LIMIT 50"))
    else:
        try:
            tokens = duckdb.tokenize(sql)
            require(tokens and re.match(rb"(?i)(select|from|with)\b", sql.encode()[tokens[0][0]:]), "query")
            statements = db.extract_statements(sql)
            require(len(statements) == 1 and statements[0].type == duckdb.StatementType.SELECT, "query")
            rows = read_rows(db.execute(statements[0]))
        except duckdb.Error:
            raise Rejected("query") from None
    return {"total": total, "columns": columns, "rows": rows}


def result(output, version, versions, changed=None):
    output.update(version=version, versions=versions)
    if changed is not None:
        output["changed"] = changed
    payload = encode(output)
    require(len(payload) <= LIMIT, "limit")
    return payload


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


def replace(db, job):
    column = job["column"]
    require(column in fields(db.execute("SELECT * FROM donnees LIMIT 0")))
    name = '"' + column.replace('"', '""') + '"'
    # L'égalité suit le texte affiché. Une conversion vers la même valeur
    # typée ne doit pas créer un instantané inutile.
    return db.execute(
        f"UPDATE donnees SET {name} = ? WHERE CAST({name} AS VARCHAR) = ? "
        f"AND {name} IS DISTINCT FROM cast_to_type(?, {name})",
        [job["to"], job["from"], job["to"]],
    ).fetchone()[0]


def write(db, job, inputs, history):
    versions = [n for n, _ in history]
    importing = job["action"] == "import"
    if importing:
        require(not versions, "conflict")
    else:
        require(versions, "conflict")
        # Le reçu et les données ont été validés par le même COMMIT.
        for n, metadata in history:
            receipt = json.loads(metadata) if metadata else {}
            if receipt.get("id") == job["operationId"]:
                require(n == versions[0] and receipt["previous"] == job["expected"], "conflict")
                return result(projection(db), n, versions, changed=receipt["count"])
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
            return result(projection(db), versions[0], versions, changed=0)
        receipt = {"id": job["operationId"], "previous": job["expected"], "count": changed}
        db.execute("CALL lac.set_commit_message('Trame', 'UPDATE', extra_info => ?)", [json.dumps(receipt)])

    # Un aperçu trop grand interrompt encore la transaction à ce stade.
    # Réserver la taille maximale des identifiants numériques à publier.
    preview = projection(db)
    require(len(encode(preview)) + len(encode(versions)) + 128 <= LIMIT, "limit")
    db.execute("COMMIT")
    committed = db.execute("FROM lac.last_committed_snapshot()").fetchone()[0]
    return result(preview, committed, [committed, *versions], changed=changed)


def execute(job, root=ROOT, inputs=INPUTS, extensions=EXTENSIONS):
    action = validate(job)
    catalog = root / "catalog.duckdb"
    reading = action == "read"
    if action != "import":
        require(catalog.is_file(), "conflict")
    with duckdb.connect(config={
        "extension_directory": str(extensions), "threads": 1, "memory_limit": "192MB",
        "allow_unsigned_extensions": False, "allow_community_extensions": False,
        "autoinstall_known_extensions": False, "autoload_known_extensions": False,
        "preserve_insertion_order": False, "python_enable_replacements": False,
        "temp_directory": "/tmp", "max_temp_directory_size": "48MB",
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
        history = db.execute("""
            SELECT snapshot_id, commit_extra_info FROM lac.snapshots()
            WHERE snapshot_id > 0 ORDER BY snapshot_id DESC LIMIT 101
        """).fetchall()
        if not reading:
            return write(db, job, inputs, history)

        versions = [n for n, _ in history]
        require(versions, "conflict")
        selected = job.get("version", versions[0])
        require(selected in versions, "conflict")
        db.execute("SET allowed_directories = ?", [[str(catalog) + ".files/"]])
        db.execute("SET enable_external_access = false; SET lock_configuration = true")
        db.execute("BEGIN TRANSACTION READ ONLY")
        try:
            return result(projection(db, job.get("sql")), selected, versions)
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
