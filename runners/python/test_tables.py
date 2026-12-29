import importlib.util
import json
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from tables import python_inputs, query, table_json


def encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


class TableOutput(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)

    def read(self, count, limit=2 * 1024 * 1024, preview=True):
        cursor = self.db.execute(
            "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < ?) "
            "SELECT i, 'é' AS texte FROM n", (count,)
        )
        result, truncated = table_json(cursor, encode, limit, preview)
        return json.loads(result), truncated

    def test_exact_row_limit(self):
        rows, truncated = self.read(10_000)
        self.assertFalse(truncated)
        self.assertEqual(len(rows), 10_000)
        sample, truncated = self.read(10_001)
        self.assertTrue(truncated)
        self.assertEqual(sample, rows[:50])
        with self.assertRaisesRegex(ValueError, "LIMIT 10000"):
            self.read(10_001, preview=False)

    def test_utf8_budget_includes_brackets_and_commas(self):
        rows = [{"i": 1, "texte": "é"}, {"i": 2, "texte": "é"}]
        limit = len(encode(rows).encode())
        self.assertEqual(self.read(2, limit), (rows, False))
        self.assertEqual(self.read(2, limit - 1), (rows[:1], True))
        with self.assertRaisesRegex(ValueError, "volumineux"):
            self.read(2, limit - 1, preview=False)
        with self.assertRaisesRegex(ValueError, "Première ligne"):
            self.read(2, 2)

    def test_no_read_past_first_overflow(self):
        calls = []

        def capture(row):
            calls.append(row)
            return encode(row)

        cursor = self.db.execute("SELECT 1 AS i UNION ALL SELECT 2 UNION ALL SELECT 3")
        self.assertEqual(table_json(cursor, capture, 9, True), ('[{"i":1}]', True))
        self.assertEqual(calls, [{"i": 1}, {"i": 2}])


@unittest.skipIf(
    os.environ.get("TRAME_REQUIRE_DUCKDB") != "1" and not importlib.util.find_spec("duckdb"),
    "DuckDB fourni par le conteneur Python",
)
class DuckDBOutput(unittest.TestCase):
    def read(self, source):
        request = dict(language="duckdb", source=source, inputs={}, files=[], allowPreview=True)
        result, truncated = query(request, encode, 2 * 1024 * 1024)
        return json.loads(result), truncated

    def test_serialize_select_without_opening_a_table(self):
        rows, truncated = self.read(
            "SELECT json_serialize_sql('SELECT montant AS total FROM ventes') AS syntaxe, "
            "current_setting('enable_external_access') AS externe"
        )
        self.assertFalse(truncated)
        self.assertFalse(rows[0]["externe"])
        tree = json.loads(rows[0]["syntaxe"])
        self.assertFalse(tree["error"])
        node = tree["statements"][0]["node"]
        self.assertEqual(node["type"], "SELECT_NODE")
        self.assertEqual(node["from_table"]["table_name"], "ventes")
        self.assertEqual(node["select_list"][0]["alias"], "total")

    def test_bound_only_applies_after_views_and_user_limit(self):
        prelude = (
            'CREATE TEMP VIEW "base" AS (SELECT * FROM range(1000000000));\n'
            'CREATE TEMP VIEW "vue" AS (SELECT * FROM base LIMIT 10001);\n'
        )
        self.assertEqual(self.read(prelude + "SELECT count(*) AS n FROM vue;"), ([{"n": 10001}], False))
        rows, truncated = self.read(prelude + "SELECT * FROM base; -- grand résultat")
        self.assertTrue(truncated)
        self.assertEqual(len(rows), 50)

    def test_never_truncate_writes_scripts_or_duplicate_columns(self):
        for source in ["DELETE FROM ventes", "SELECT 1; SELECT 2", "SELECT 1 AS x, 2 AS x"]:
            with self.subTest(source=source), self.assertRaises(ValueError):
                self.read(source)

    def transfer(self, path, source, **options):
        data = dict(language="duckdb", source=source, inputs={}, files=[], exportRelation=True)
        with patch("tables.EXPORT_PATH", str(path)):
            # Un export ne doit même pas tenter de sérialiser une ligne en JSON.
            return query({**data, **options}, lambda row: self.fail("Conversion JSON"), 1)

    def test_parquet_preserves_full_view_and_types_outside_preview_budget(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "ventes.parquet"
            path.touch(mode=0o600)
            inode = path.stat().st_ino
            source = (
                'CREATE TEMP VIEW "base" AS SELECT range AS n FROM range(100001); '
                'CREATE TEMP VIEW "vue" AS SELECT n + 9007199254740993 AS id, '
                "md5(n::VARCHAR) AS texte, 12.30::DECIMAL(14,2) AS prix, DATE '2026-01-02' AS jour "
                "FROM base; SELECT * FROM vue LIMIT 100000"
            )
            self.assertEqual(self.transfer(path, source), ("null", False))
            self.assertEqual(path.stat().st_ino, inode)
            self.assertGreater(path.stat().st_size, 2 * 1024 * 1024)
            self.assertEqual(list(Path(directory).iterdir()), [path])
            consumer = dict(inputs={"seuil": 5}, files=["ventes"])
            with patch("tables.file_paths", return_value={"ventes": str(path)}), python_inputs(consumer) as inputs:
                self.assertEqual(inputs["seuil"], 5)
                rows = inputs["ventes"]
                self.assertEqual([str(t) for t in rows.types], ["BIGINT", "VARCHAR", "DECIMAL(14,2)", "DATE"])
                self.assertEqual(rows.aggregate("count(*), min(id)").fetchone(), (100000, 9007199254740993))

    def test_export_rejects_scripts_duplicate_names_and_nonempty_destinations(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "result.parquet"
            path.touch(mode=0o600)
            for source in (
                "SELECT 1; SELECT 2", "DELETE FROM ventes", "CREATE TABLE t AS SELECT 1; SELECT * FROM t",
                "SELECT 1 AS prix, 2 AS Prix",
            ):
                with self.subTest(source=source), self.assertRaises(ValueError):
                    self.transfer(path, source)
            for options in ({"language": "sql"}, {"allowPreview": True}):
                with self.subTest(options=options), self.assertRaises(ValueError):
                    self.transfer(path, "SELECT 1", **options)
            self.assertEqual(path.stat().st_size, 0)
            path.write_bytes(b"occupe")
            with self.assertRaisesRegex(ValueError, "vide"):
                self.transfer(path, "SELECT 1")
            self.assertEqual(path.read_bytes(), b"occupe")

    def test_export_authorizes_only_the_output_path_for_this_query(self):
        import duckdb

        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "result.parquet"
            path.touch(mode=0o600)
            other = Path(directory) / "autre.csv"
            other.write_text("prix\n42\n")
            with self.assertRaises(duckdb.PermissionException):
                self.transfer(path, f"SELECT * FROM read_csv('{other}')")
            self.transfer(path, "SELECT 1 AS prix WHERE false")
            with patch("tables.EXPORT_PATH", str(path)), self.assertRaises(duckdb.PermissionException):
                self.read(f"SELECT * FROM read_parquet('{path}')")
            with patch("tables.file_paths", return_value={"ventes": str(path)}):
                with python_inputs(dict(inputs={}, files=["ventes"])) as inputs:
                    self.assertEqual(inputs["ventes"].columns, ["prix"])
                    self.assertIsNone(inputs["ventes"].fetchone())

    def test_python_rejects_invalid_paths_and_shadowed_inputs(self):
        for data in (
            dict(inputs={}, files=["../ventes"]), dict(inputs={"ventes": 1}, files=["ventes"]),
            dict(inputs={}, files=["ventes"], fileFormats={"ventes": "../../ventes"}),
        ):
            with self.subTest(data=data), self.assertRaises(ValueError), python_inputs(data):
                self.fail("Le fichier ne doit pas être ouvert.")


if __name__ == "__main__":
    unittest.main()
