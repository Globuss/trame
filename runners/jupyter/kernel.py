"""Initialisation de la session IPython, une seule fois par conteneur."""
import datetime
import decimal
import json
import runpy
import sys

from IPython import get_ipython

describe = runpy.run_path("/opt/trame/standalone.py")["describe"]
live = runpy.run_path("/opt/trame/live.py")["LiveFunctions"]()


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


def result_bundle(value):
    text = json.dumps(value, ensure_ascii=False, default=convert, allow_nan=False, separators=(",", ":"))
    if len(text.encode()) > 2 * 1024 * 1024:
        raise ValueError("Résultat trop volumineux. Limitez les lignes ou agrégez les données.")
    return {"application/vnd.trame.value": text}, {}


def bind():
    inputs, files, formats = json.loads(input())
    if files:
        import duckdb
        tables = runpy.run_path("/opt/trame/tables.py")
        for name, path in tables["file_paths"](files, formats).items():
            inputs[name] = tables["relation"](duckdb, path)
    get_ipython().user_ns.update(inputs)


def describe_cell():
    # Publier sans changer la dernière valeur de la session IPython.
    source, publication = json.loads(input())
    if publication is None:
        functions = describe(source, shell.user_ns)
    else:
        functions = live.describe(source, shell.user_ns, publication)
    shell.display_pub.publish(data=result_bundle(functions)[0])


def invoke():
    publication, name, args = json.loads(input())
    result = live.invoke(publication, name, args)
    shell.display_pub.publish(data=result_bundle(result)[0])


# Restituer la valeur complète de la dernière expression, même lorsque le
# rendu habituel d'un tableau par IPython serait du HTML tronqué.
shell = get_ipython()
shell.displayhook.compute_format_data = result_bundle
shell.user_ns["_trame_bind"] = bind
shell.user_ns["_trame_describe"] = describe_cell
shell.user_ns["_trame_invoke"] = invoke
