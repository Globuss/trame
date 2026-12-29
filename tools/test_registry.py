"""Vérification du script SQL sur des exports synthétiques, sans carnet utilisateur."""
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest


SCRIPT = Path(__file__).with_name("registry.sql").read_text(encoding="utf-8")
EXPORT = "trame-registre.json"
INSTANT = "2026-03-01T10:08:00Z"


def revision(cell_id, kind="data", **fields):
    return {
        "cellId": cell_id, "type": kind, "revision": 1, "at": INSTANT,
        "available": True, "inputs": [], **fields,
    }


@unittest.skipIf(
    os.environ.get("TRAME_REQUIRE_DUCKDB") != "1" and not importlib.util.find_spec("duckdb"),
    "DuckDB fourni par le conteneur Python",
)
class RegistryExport(unittest.TestCase):
    def setUp(self):
        import duckdb

        # Le script public lit un chemin relatif dans le répertoire de travail.
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.addCleanup(os.chdir, os.getcwd())
        os.chdir(folder.name)
        self.db = duckdb.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.execute("SET allowed_paths = ?", [[EXPORT]])
        self.db.execute("SET enable_external_access = false")

    def load(self, entries):
        Path(EXPORT).write_text(json.dumps(entries), encoding="utf-8")
        self.db.execute(SCRIPT)

    def test_legacy_and_empty_exports(self):
        self.load([revision("a"), revision("b", parquet=True)])
        self.assertEqual(self.db.execute(
            "SELECT parquet_preview, is_preview, preview_kind FROM trame_latest ORDER BY cell_id"
        ).fetchall(), [(False, False, None), (True, True, "parquet")])
        self.assertEqual(self.db.execute("SELECT * FROM trame_snapshots").fetchall(), [])
        self.load([])
        self.assertEqual(self.db.execute("SELECT * FROM trame_latest").fetchall(), [])

    def test_snapshot_origin_does_not_make_a_complete_result_a_preview(self):
        lake = {"tableId": "a" * 64, "version": 7}
        self.load([
            revision("a", delimited="csv", lake=lake),
            revision("b", "sql", engine="duckdb", lake=lake),
            revision("c", "sql", view=True, lake=lake),
            revision("d", "quality", lake={**lake, "previousVersion": 2}),
        ])
        self.assertEqual(self.db.execute(
            "SELECT is_preview, preview_kind, lake_version, lake_previous_version "
            "FROM trame_snapshots ORDER BY cell_id"
        ).fetchall(), [
            (True, "ducklake", 7, None), (False, None, 7, None),
            (True, "view", 7, None), (False, None, 7, 2),
        ])

    def test_provenance_describes_the_exact_input_even_after_eviction(self):
        self.load([
            revision("a", delimited="tsv", available=False),
            revision("a", revision=2),
            revision("b", delimited="csv"),
            revision("total", "sql", inputs=[
                {"cellId": name, "revision": 1} for name in ("a", "b", "c")
            ]),
        ])
        self.assertEqual(self.db.execute(
            "SELECT revision, is_preview FROM trame_at(?) WHERE cell_id = 'a'", [INSTANT]
        ).fetchone(), (2, False))
        self.assertEqual(self.db.execute(
            "SELECT input_available_at_export, input_is_preview, input_preview_kind "
            "FROM trame_provenance(?) ORDER BY input_cell_id", [INSTANT]
        ).fetchall(), [(False, True, "tsv"), (True, True, "csv"), (None, None, None)])


if __name__ == "__main__":
    unittest.main()
