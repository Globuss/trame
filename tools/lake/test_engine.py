# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["duckdb==1.5.4", "pytz==2025.2"]
# ///
"""Tests locaux du moteur DuckLake. Exécuter avec uv run --script tools/lake/test_engine.py."""
import datetime
import json
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

import duckdb

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from runners.lake import runner


class TableTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        work = TemporaryDirectory()
        cls.addClassCleanup(work.cleanup)
        cls.extensions = Path(work.name)
        with duckdb.connect(config={"extension_directory": str(cls.extensions)}) as db:
            db.install_extension("ducklake", repository_url="https://extensions.duckdb.org")

    def setUp(self):
        work = TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.inputs = Path(work.name)
        self.root = self.inputs / "lake"
        self.root.mkdir()
        self.csv = self.inputs / "source.csv"
        self.csv.write_text("id,nature\n1,L\n2,S\n3,L\n", encoding="utf-8")
        self.change = {
            "expected": 1, "operationId": str(uuid4()), "column": "nature", "from": "L", "to": "LOL",
        }

    def send(self, action="read", **request):
        raw = json.dumps({"action": action, **request}).encode()
        return json.loads(runner.respond(raw, root=self.root, inputs=self.inputs, extensions=self.extensions))

    def test_change_reopen_retry_and_conflict(self):
        initial = self.send("import", format="csv")
        self.assertEqual(initial["versions"], [1])
        self.assertEqual(set(initial["snapshots"][0]), {"version", "at"})
        self.csv.unlink()
        first = self.send("replace", **self.change)
        self.assertEqual((first["version"], first["changed"], first["total"]), (2, 2, 3))
        latest, original = first["snapshots"]
        self.assertEqual([original], initial["snapshots"])
        self.assertEqual(latest, {"version": 2, "at": latest["at"], "changed": 2})
        for item in first["snapshots"]:
            self.assertEqual(datetime.datetime.fromisoformat(item["at"]).tzinfo, datetime.timezone.utc)
            self.assertEqual(len(item["at"]), 24)
        self.assertNotIn(self.change["operationId"], json.dumps(first))
        retry = self.send("replace", **self.change)
        self.assertEqual((retry["versions"], retry["changed"]), ([2, 1], 2))
        self.assertEqual(retry["snapshots"], first["snapshots"])
        stale = {**self.change, "operationId": str(uuid4())}
        self.assertEqual(self.send("replace", **stale), {"error": "conflict"})
        self.assertEqual(self.send(version=3), {"error": "conflict"})
        query = "/* état */ SELECT count(*) AS nb FROM donnees WHERE nature='L'"
        self.assertEqual(self.send(sql=query, version=1)["rows"], [{"nb": 2}])
        self.assertEqual(self.send(sql=query, version=1)["snapshots"], first["snapshots"])
        self.assertEqual(self.send(sql=query)["rows"], [{"nb": 0}])
        self.assertEqual(self.send("replace", **{**stale, "expected": 2})["changed"], 0)
        self.assertEqual(self.send()["versions"], [2, 1])

    def test_explicit_null_replacement_preserves_empty_text_literal_and_zero(self):
        with duckdb.connect() as db:
            db.sql("""
                SELECT * FROM (VALUES
                    (1,NULL,NULL), (2,'',0), (3,'NULL',1), (4,'0',NULL)
                ) AS t(id, nature, montant)
            """).write_parquet(str(self.inputs / "source.parquet"))
        self.send("import", format="parquet")
        change = {**self.change, "from": None}
        for invalid in [False, 0, "x" * 1025]:
            self.assertEqual(self.send("replace", **{**change, "from": invalid}), {"error": "invalid"})
        self.assertEqual(self.send("replace", **{k: v for k, v in change.items() if k != "from"}),
                         {"error": "invalid"})
        self.assertEqual(self.send("replace", **change)["changed"], 1)
        rows = self.send(sql="SELECT nature FROM donnees ORDER BY id")["rows"]
        self.assertEqual([r["nature"] for r in rows], ["LOL", "", "NULL", "0"])
        again = {**change, "expected": 2, "operationId": str(uuid4())}
        no_match = self.send("replace", **again)
        self.assertEqual(no_match["changed"], 0)
        self.assertEqual(no_match["snapshots"][0]["changed"], 1)
        self.assertEqual(self.send("replace", **{**again, "column": "montant", "to": "8"})["changed"], 2)
        rows = self.send(sql="SELECT montant FROM donnees ORDER BY id")["rows"]
        self.assertEqual([r["montant"] for r in rows], [8, 0, 1, 8])
        self.assertEqual(self.send(version=1, sql="SELECT count(*) AS nb FROM donnees WHERE nature IS NULL")["rows"],
                         [{"nb": 1}])

    @patch.object(runner, "UPDATE_BATCH_ROWS", 2)
    def test_batch_update_preserves_row_ids_receipt_and_atomicity(self):
        self.csv.write_text("id,nature\n1,L\n2,S\n3,L\n4,L\n5,S\n6,L\n")
        self.send("import", format="csv")
        with patch.object(runner, "LIMIT", 220):
            self.assertEqual(self.send("replace", **self.change), {"error": "limit"})
        self.assertEqual(self.send()["versions"], [1])
        first = self.send("replace", **self.change)
        self.assertEqual((first["versions"], first["changed"]), ([2, 1], 4))
        self.assertEqual(self.send("replace", **self.change)["snapshots"], first["snapshots"])
        second = self.send("replace", **{
            **self.change, "expected": 2, "operationId": str(uuid4()), "from": "LOL", "to": "A",
        })
        self.assertEqual((second["versions"], second["changed"]), ([3, 2, 1], 4))
        for version, before, after in [(2, "L", "LOL"), (3, "LOL", "A")]:
            changes = self.send(sql=f"""
                SELECT rowid, id, nature, change_type
                FROM lac.table_changes('donnees', {version}, {version})
                ORDER BY id, change_type DESC
            """)["rows"]
            self.assertEqual(changes, [
                {"rowid": i - 1, "id": i, "nature": value, "change_type": op}
                for i in (1, 3, 4, 6)
                for op, value in (("update_preimage", before), ("update_postimage", after))
            ])

    @patch.object(runner, "UPDATE_BATCH_ROWS", 1)
    def test_imported_rowid_is_not_a_batch_key(self):
        self.csv.write_text("RowID,nature\na,L\na,S\n,L\n")
        self.send("import", format="csv")
        self.assertEqual(self.send("replace", **self.change)["changed"], 2)

    def test_read_only_and_private_errors(self):
        self.send("import", format="csv")
        self.send("replace", **self.change)
        for sql in [
            "SELECT * FROM donnees; DELETE FROM donnees",
            "UPDATE donnees SET nature = 'S'",
            "COPY donnees TO 'sortie.csv'",
            "SELECT * FROM query('DELETE FROM donnees')",
            "SELECT * FROM ducklake_expire_snapshots('lac', versions => [1])",
            f"SELECT * FROM read_text('{self.csv}')",
            "SELECT error('confidentiel')",
            "SELECT 1 AS id, 2 AS id",
            "SHOW TABLES",
        ]:
            with self.subTest(sql=sql):
                self.assertEqual(self.send(sql=sql), {"error": "query"})
        self.assertEqual(self.send()["versions"], [2, 1])
        self.assertEqual(self.send(version=1)["total"], 3)

    def test_cell_alias_uses_only_the_requested_snapshot(self):
        self.send("import", format="csv")
        self.send("replace", **self.change)
        query = """
            /* état de la table */
            WITH lignes AS (SELECT ventes.nature FROM "ventes")
            SELECT count(*) AS nb FROM (SELECT * FROM lignes WHERE nature='L')
        """
        self.assertEqual(self.send(sql=query, alias="ventes", version=1)["rows"], [{"nb": 2}])
        self.assertEqual(self.send(sql=query, alias="ventes")["rows"], [{"nb": 0}])
        self.assertEqual(self.send(sql=query), {"error": "query"})
        for alias in ("donnees", "select", "lac", "table_1", "t"*64):
            sql = f'SELECT count(*) AS nb FROM "{alias}"'
            self.assertEqual(self.send(alias=alias, sql=sql)["rows"], [{"nb": 3}])
        self.assertEqual(self.send(alias="ventes"), {"error": "invalid"})
        for alias in ("", "T", "t"*65, 't"', None):
            self.assertEqual(self.send(alias=alias, sql=query), {"error": "invalid"})
        for sql in ("DELETE FROM ventes", "FROM ventes; DROP TABLE donnees",
                    f"SELECT * FROM read_text('{self.csv}')"):
            self.assertEqual(self.send(alias="ventes", sql=sql), {"error": "query"})
        self.assertEqual(self.send()["versions"], [2, 1])

    def test_schema_describes_rows_instead_of_the_underlying_table(self):
        source = self.send("import", format="csv")
        self.assertEqual(source["schema"], {"format": "duckdb", "columns": [
            {"name": "id", "type": "BIGINT"}, {"name": "nature", "type": "VARCHAR"},
        ]})
        sql = "SELECT id::DECIMAL(14,2) AS prix FROM ventes WHERE false"
        result = self.send(alias="ventes", sql=sql)
        self.assertEqual(result["rows"], [])
        self.assertEqual(result["columns"], ["id", "nature"])
        self.assertEqual(result["schema"], {
            "format": "duckdb", "columns": [{"name": "prix", "type": "DECIMAL(14,2)"}],
        })
        # La réponse historique reste disponible quand seul le schéma ne tient pas.
        del result["schema"]
        with patch.object(runner, "LIMIT", len(runner.encode(result))):
            self.assertEqual(self.send(alias="ventes", sql=sql), result)

    def test_export_projects_only_requested_snapshot_and_reopens_delivered_types(self):
        self.send("import", format="csv")
        self.send("replace", **self.change)
        self.csv.unlink()
        sql = """
            WITH lignes AS (SELECT id FROM ventes WHERE nature = 'L')
            SELECT hash(i * 10 + id) AS cle, 1.25::DECIMAL(14,2) AS prix,
                   DATE '2026-01-17' AS jour, NULL::VARCHAR AS vide,
                   'valeur'::ENUM('valeur') AS etiquette
            FROM lignes CROSS JOIN range(200000) AS t(i)
        """
        schema = {"format": "duckdb", "columns": [
            {"name": "cle", "type": "UBIGINT"}, {"name": "prix", "type": "DECIMAL(14,2)"},
            {"name": "jour", "type": "DATE"}, {"name": "vide", "type": "VARCHAR"},
            {"name": "etiquette", "type": "VARCHAR"},
        ]}
        for version, count in [(1, 400000), (2, 0)]:
            path = self.inputs / f"destination-{version}.parquet"
            path.touch()
            with patch.object(runner.tables, "EXPORT_PATH", str(path)), \
                    patch.object(runner, "read_rows", side_effect=AssertionError("Sérialisation JSON")):
                receipt = self.send(alias="ventes", version=version, sql=sql, exportRelation=True)
            self.assertEqual(receipt, {
                "value": None, "stdout": "", "version": version, "schema": schema, "rows": count,
            })
            if count:
                self.assertGreater(path.stat().st_size, runner.LIMIT)
            with duckdb.connect() as db:
                rows = db.read_parquet(str(path))
                self.assertEqual(rows.columns, [field["name"] for field in schema["columns"]])
                self.assertEqual(rows.aggregate("count(*), count(vide)").fetchone(), (count, 0))
        self.assertEqual(self.send()["versions"], [2, 1])

    def test_export_rejects_an_implicit_snapshot_paths_scripts_and_invalid_output(self):
        self.send("import", format="csv")
        destination = self.inputs / "projection.parquet"
        destination.touch()
        request = dict(alias="ventes", sql="SELECT id FROM ventes", version=1, exportRelation=True)
        with patch.object(runner.tables, "EXPORT_PATH", str(destination)):
            for key in ("version", "sql", "alias"):
                with self.subTest(key=key):
                    self.assertEqual(self.send(**{k: v for k, v in request.items() if k != key}),
                                     {"error": "invalid"})
            for change in ({"exportRelation": False}, {"id": "secret"}, {"path": "ailleurs"},
                           {"version": True}, {"alias": ""}, {"sql": "SELECT 1\x00"}):
                with self.subTest(change=change):
                    self.assertEqual(self.send(**{**request, **change}), {"error": "invalid"})
            self.assertEqual(self.send(**{**request, "version": 42}), {"error": "conflict"})
            for sql in ("SELECT * FROM ventes; DELETE FROM ventes", "COPY ventes TO 'copie.csv'",
                        "SELECT error('confidentiel')", f"SELECT * FROM read_text('{self.csv}')",
                        "SELECT id AS a, id AS A FROM ventes"):
                with self.subTest(sql=sql):
                    destination.touch()
                    self.assertEqual(self.send(**{**request, "sql": sql}), {"error": "query"})
                    # DuckDB peut effacer sa sortie locale après un échec.
                    self.assertFalse(destination.exists() and destination.stat().st_size)
            destination.write_bytes(b"occupe")
            self.assertEqual(self.send(**request), {"error": "query"})
            self.assertEqual(destination.read_bytes(), b"occupe")
        self.assertEqual(self.send()["versions"], [1])

    def test_cell_preview_preserves_small_results_and_refuses_an_oversized_first_row(self):
        self.send("import", format="csv")
        full = self.send(alias="ventes", sql="FROM range(1000)")
        self.assertEqual(len(full["rows"]), 1000)
        self.assertNotIn("truncated", full)
        preview = self.send(alias="ventes", sql="FROM range(1001) ORDER BY 1")
        self.assertTrue(preview["truncated"])
        self.assertEqual(preview["rows"], [{"range": i} for i in range(50)])
        with patch.object(runner, "LIMIT", 550):
            narrow = self.send(alias="ventes", sql="SELECT repeat('é', 80) AS x FROM ventes")
            self.assertTrue(narrow["truncated"])
            self.assertEqual(narrow["rows"], [{"x": "é"*80}] * 2)
            self.assertEqual(self.send(alias="ventes", sql="SELECT repeat('é', 250) AS x"),
                             {"error": "limit"})

    def test_declared_columns_and_literal_values(self):
        self.csv.write_text('id,"le ""nom"""\n1,L\n2,S\n', encoding="utf-8")
        self.send("import", format="csv")
        self.assertEqual(self.send("replace", **self.change), {"error": "invalid"})
        literal = "l'été en ville"
        request = {**self.change, "column": 'le "nom"', "to": literal}
        self.assertEqual(self.send("replace", **request)["changed"], 1)
        self.assertEqual(self.send(sql='SELECT * FROM donnees WHERE id = 1')["rows"][0]['le "nom"'], literal)
        self.assertEqual(self.csv.read_text().splitlines()[1], "1,L")

    def test_limits_and_rollback(self):
        self.send("import", format="csv")
        with patch.object(runner, "read_rows", side_effect=duckdb.OutOfMemoryException("private")):
            self.assertEqual(self.send(sql="SELECT * FROM donnees"), {"error": "limit"})
        self.assertEqual(self.send(sql="FROM range(1001)"), {"error": "limit"})
        self.assertEqual(self.send(sql="SELECT repeat('x', 2097152) AS x"), {"error": "limit"})
        with patch.object(runner, "LIMIT", 500):
            self.assertEqual(self.send("replace", **{**self.change, "to": "x"*512}), {"error": "limit"})
        # L'aperçu seul tient dans 220 octets mais la fiche supplémentaire dépasserait le plafond.
        with patch.object(runner, "LIMIT", 220):
            self.assertEqual(self.send("replace", **self.change), {"error": "limit"})
        with patch.object(runner, "MAX_VERSIONS", 1):
            self.assertEqual(self.send("replace", **self.change), {"error": "limit"})
        self.assertEqual(self.send()["versions"], [1])

    def test_tsv_and_types(self):
        (self.inputs / "source.tsv").write_text("n\td\n1\t2026-03-15\n2\t2026-04-04\n")
        table = self.send("import", format="tsv")
        self.assertEqual(table["columns"], ["n", "d"])
        change = {**self.change, "column": "n", "from": "1", "to": "01"}
        self.assertEqual(self.send("replace", **change)["changed"], 0)
        self.assertEqual(self.send("replace", **{**change, "to": "bad"}), {"error": "invalid"})
        self.assertEqual(self.send(sql="SELECT d FROM donnees WHERE n=2")["rows"], [{"d": "2026-04-04"}])

    def test_parquet(self):
        with duckdb.connect() as db:
            db.sql("SELECT * FROM range(100000)").write_parquet(str(self.inputs / "source.parquet"))
        preview = self.send("import", format="parquet")
        self.assertEqual((preview["total"], len(preview["rows"])), (100000, 50))
        self.assertEqual(self.send(sql="SELECT sum(range) AS s FROM donnees")["rows"], [{"s": 4999950000}])


if __name__ == "__main__":
    unittest.main()
