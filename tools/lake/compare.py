# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["duckdb==1.5.4", "deltalake==1.7.0", "pyarrow==22.0.0"]
# ///
"""Essai local sur un CSV synthétique. Aucun accès aux carnets ni aux runners."""
from argparse import ArgumentParser
from pathlib import Path
from tempfile import TemporaryDirectory

import duckdb
import pyarrow.csv as csv
from deltalake import CommitProperties, DeltaTable, write_deltalake


OPERATION = "essai-correction-1"
PREDICATE = "nature = 'L'"
SUMMARY = "count(*), countif(nature = 'L'), countif(nature = 'LOL')"


def connect(extensions, *, install=False):
    return duckdb.connect(config={
        "extension_directory": str(extensions),
        "autoinstall_known_extensions": install,
        "autoload_known_extensions": install,
        "threads": 2,
        "memory_limit": "192MB",
    })


def prepare(source, extensions, size):
    # L'en-tête et chaque ligne font 40 octets, saut de ligne compris.
    rows = size * 1024**2 // 40 - 1
    # DuckDB utilise httpfs pour récupérer les extensions officielles en HTTPS.
    with connect(extensions, install=True) as db:
        for name in ("ducklake", "delta"):
            db.install_extension(name, repository_url="https://extensions.duckdb.org")
            db.load_extension(name)
        print("DuckDB", duckdb.__version__, db.execute("""
            SELECT extension_name, extension_version FROM duckdb_extensions()
            WHERE extension_name IN ('ducklake', 'delta') ORDER BY 1
        """).fetchall())
        db.sql("""
            SELECT 10000000 + i AS id, IF(i = 0, 'L', 'S') AS nature,
                   10000 + i % 90000 AS montant, 'FR' AS secteur,
                   10000000 + i // 100 AS lot, 'F' || lpad(i::VARCHAR, 9, '0') AS reference
            FROM range(?) t(i)
        """, params=[rows]).write_csv(str(source), header=True)
    assert source.stat().st_size == size * 1024**2
    print(f"CSV de {size} Mio, {rows} lignes")
    return rows


def open_catalog(db, catalog):
    db.load_extension("ducklake")
    path = str(catalog).replace("'", "''")
    db.execute(f"ATTACH 'ducklake:{path}' AS lac")


def snapshot(db):
    # L'essai possède seul le catalogue. En concurrence il faut identifier le commit.
    return db.execute("SELECT max(snapshot_id) FROM lac.snapshots()").fetchone()[0]


def test_ducklake(source, extensions, rows):
    catalog = source.parent / "catalog.duckdb"
    with connect(extensions) as db:
        open_catalog(db, catalog)
        db.execute("CREATE TABLE lac.ventes AS FROM read_csv(?)", [str(source)])
        before = snapshot(db)
        db.execute(f"CREATE VIEW lac.suivi AS SELECT {SUMMARY} FROM lac.ventes")
        db.execute(f"""
            CREATE VIEW lac.origine AS SELECT {SUMMARY}
            FROM lac.ventes AT (VERSION => {before})
        """)
        views = snapshot(db)
        db.execute("BEGIN")
        update = f"UPDATE lac.ventes SET nature = 'LOL' WHERE {PREDICATE}"
        affected = db.execute(update).fetchone()
        assert affected == (1,)
        db.execute("CALL lac.set_commit_message('trame', 'UPDATE', extra_info => ?)", [OPERATION])
        db.execute("COMMIT")
        after = snapshot(db)
        assert before < views < after
        # Une écriture sans ligne touchée a un reçu Trame, même sans nouveau snapshot.
        affected = db.execute(update).fetchone()
        assert affected == (0,)
        assert snapshot(db) == after
        db.execute("BEGIN")
        db.execute("DELETE FROM lac.ventes WHERE nature = 'LOL'")
        db.execute("ROLLBACK")
        assert snapshot(db) == after
        db.execute("ALTER TABLE lac.ventes ADD COLUMN commentaire VARCHAR")

    # Simuler une réponse perdue après le COMMIT, puis une nouvelle connexion.
    with connect(extensions) as db:
        open_catalog(db, catalog)
        receipts = db.execute(
            "SELECT snapshot_id FROM lac.snapshots() WHERE commit_extra_info = ?", [OPERATION]
        ).fetchall()
        assert receipts == [(after,)]
        assert db.execute("FROM lac.origine").fetchone() == (rows, 1, 0)
        assert db.execute("FROM lac.suivi").fetchone() == (rows, 0, 1)
        assert len(db.execute("FROM lac.ventes LIMIT 0").description) == 7
        old = db.execute(f"FROM lac.ventes AT (VERSION => {before}) LIMIT 0")
        assert len(old.description) == 6
        changes = db.execute("""
            SELECT change_type, nature FROM lac.table_changes('ventes', ?, ?)
            ORDER BY change_type
        """, [after, after]).fetchall()
        assert changes == [("update_postimage", "LOL"), ("update_preimage", "L")]
        print(f"DuckLake, instantanés {before} et {after}, vues et reçu vérifiés", changes)


def test_delta(source, extensions, rows):
    path = source.parent / "delta"
    write_deltalake(path, csv.open_csv(source))
    before = DeltaTable(path).version()
    with connect(extensions) as db:
        db.load_extension("delta")
        location = str(path).replace("'", "''")
        db.execute(f"ATTACH '{location}' AS ventes (TYPE DELTA)")
        assert db.execute(f"SELECT {SUMMARY} FROM ventes").fetchone() == (rows, 1, 0)
        try:
            db.execute(f"UPDATE ventes SET nature = 'LOL' WHERE {PREDICATE}")
        except duckdb.BinderException as error:
            if "Can only update base table" not in str(error):
                raise
            print("Delta via DuckDB", error)
        else:
            raise AssertionError("UPDATE désormais accepté, revoir la comparaison.")

    table = DeltaTable(path)
    assert table.version() == before
    metrics = table.update(
        new_values={"nature": "LOL"}, predicate=PREDICATE,
        commit_properties=CommitProperties(custom_metadata={"operation_id": OPERATION}),
    )
    assert metrics["num_updated_rows"] == 1
    after = table.version()
    assert after == before + 1
    assert next(DeltaTable(path).history(1))["operation_id"] == OPERATION
    with connect(extensions) as db:
        for version, counts in [(before, (rows, 1, 0)), (after, (rows, 0, 1))]:
            dataset = DeltaTable(path, version=version).to_pyarrow_dataset()
            db.register("ventes", dataset)
            assert db.execute(f"SELECT {SUMMARY} FROM ventes").fetchone() == counts
    print(f"Delta via delta-rs, versions {before} et {after}, correction et reçu vérifiés")


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Exécutez cet essai sans désactiver les assertions Python.")
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--mib", type=int, choices=[5, 200], default=5)
    parser.add_argument("--extensions", type=Path, help="Cache des extensions DuckDB")
    args = parser.parse_args()
    with TemporaryDirectory(prefix="trame-lake-") as work:
        source = Path(work) / "ventes.csv"
        extensions = args.extensions or Path(work) / "extensions"
        rows = prepare(source, extensions, args.mib)
        test_ducklake(source, extensions, rows)
        test_delta(source, extensions, rows)
