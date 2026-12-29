"""Télécharger uniquement DuckLake à la construction et vérifier sa signature avec DuckDB."""
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory

import duckdb


root = Path("/opt/trame/extensions")
with TemporaryDirectory() as work:
    with duckdb.connect(config={"extension_directory": work, "allow_unsigned_extensions": False}) as db:
        db.install_extension("ducklake", repository_url="https://extensions.duckdb.org")
        db.load_extension("ducklake")
        platform = db.execute("PRAGMA platform").fetchone()[0]
        directory = Path("v" + duckdb.__version__) / platform
        target = directory / "ducklake.duckdb_extension"
        (root / directory).mkdir(parents=True, exist_ok=True)
        # httpfs n'est nécessaire que pour l'installation en HTTPS.
        copyfile(Path(work) / target, root / target)
