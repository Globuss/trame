import importlib.util
import json
import os
import sqlite3
import unittest

from tables import query, table_json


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


if __name__ == "__main__":
    unittest.main()
