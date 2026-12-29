"""Protocole d'une cellule. L'isolation est assurée par le conteneur."""
import ast
import contextlib
import datetime
import decimal
import io
import json
import os
import sys

sys.path.insert(0, "/opt/trame")
from standalone import describe
from tables import python_inputs, query

os.environ.update(OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1", HOME="/tmp")
LIMIT = 2 * 1024 * 1024


class Output(io.StringIO):
    def write(self, text):
        if self.tell() + len(text) > 65536:
            raise ValueError("Affichage trop long (64 Kio maximum).")
        return super().write(text)


def convert(value):
    np = sys.modules.get("numpy")
    pd = sys.modules.get("pandas")
    if pd is not None:
        if value is pd.NA or value is pd.NaT:
            return None
        if isinstance(value, pd.DataFrame):
            if not value.columns.is_unique or not all(isinstance(k, str) for k in value.columns):
                raise ValueError("Utilisez des noms de colonnes textuels distincts.")
            return value.astype(object).where(value.notna(), None).to_dict(orient="records")
        if isinstance(value, pd.Series):
            return value.astype(object).where(value.notna(), None).to_list()
    if np is not None:
        if isinstance(value, np.ndarray):
            return value.tolist()
        if isinstance(value, np.generic):
            return value.item()
    if isinstance(value, (datetime.date, datetime.time)):
        return value.isoformat()
    if isinstance(value, decimal.Decimal):
        return str(value)
    raise ValueError("Le résultat doit être compatible avec JSON.")


def python(source, inputs, publish):
    tree = ast.parse(source, filename="cellule.py")
    expression = None
    if tree.body and isinstance(tree.body[-1], ast.Expr):
        expression = ast.Expression(tree.body.pop().value)
    scope = {"__name__": "__main__", **inputs}
    exec(compile(tree, "cellule.py", "exec"), scope)
    value = eval(compile(expression, "cellule.py", "eval"), scope) if expression is not None else None
    return value, describe(tree, scope, inputs) if publish else []


def encode(value):
    return json.dumps(value, ensure_ascii=False, default=convert, allow_nan=False, separators=(",", ":"))


def execute(data):
    log = Output()
    functions = []
    truncated = False
    with contextlib.redirect_stdout(log), contextlib.redirect_stderr(log):
        language = data["language"]
        if language == "python" and not data.get("exportRelation"):
            with python_inputs(data) as inputs:
                value, functions = python(data["source"], inputs, data.get("pythonFunctions") is True)
                result = encode(value)
        elif language in ("duckdb", "sql"):
            result, truncated = query(data, encode, LIMIT)
        else:
            raise ValueError("Langage non disponible.")
    stdout = log.getvalue()
    if len(stdout.encode()) > 65536:
        raise ValueError("Affichage trop long (64 Kio maximum).")
    if len(result.encode()) > LIMIT:
        raise ValueError("Résultat trop volumineux. Limitez les lignes ou agrégez les données.")
    metadata = {"stdout": stdout}
    if functions:
        metadata["functions"] = functions
    if truncated:
        metadata["truncated"] = True
    return '{"value":' + result + ',' + json.dumps(metadata, ensure_ascii=False, separators=(",", ":"))[1:]


if __name__ == "__main__":
    try:
        response = execute(json.load(sys.stdin))
    except Exception as error:
        response = json.dumps({"error": (type(error).__name__ + " : " + str(error))[:1000]})
    sys.stdout.write(response)
