"""Fonctions publiées par la session Python courante, commune à Pyodide et IPython."""
import ast
import inspect
import json
import re
import types
import weakref


_TYPES = re.compile(r"(?:(?:bool|dict|float|int|list|set|str|tuple|None)\b|\.\.\.|[\[\](), |])+")
_DEFERRED = inspect.CO_COROUTINE | inspect.CO_ASYNC_GENERATOR | inspect.CO_GENERATOR


def _live_annotation(node):
    if node is not None:
        text = ast.unparse(node)
        if _TYPES.fullmatch(text):
            return text
    return "unknown"


def _descriptor(node):
    # Lire la déclaration sans consulter les valeurs en mémoire. Un repr de
    # valeur par défaut ou une annotation différée peut exécuter du code.
    args = node.args
    params = args.posonlyargs + args.args
    required = len(params) - len(args.defaults)
    if args.vararg:
        params.append(args.vararg)
    types_ = [_live_annotation(arg.annotation) for arg in params]
    returns = _live_annotation(node.returns)
    labels = []
    for i, (arg, kind) in enumerate(zip(params, types_)):
        text = ("*" if arg is args.vararg else "") + arg.arg
        if kind != "unknown":
            text += ": " + kind
        if i >= required and arg is not args.vararg:
            text += " = ..."
        labels.append(text)
        if i + 1 == len(args.posonlyargs):
            labels.append("/")
    signature = node.name + "(" + ", ".join(labels) + ")"
    if returns != "unknown":
        signature += " -> " + returns
    if len(signature.encode("utf-16-le")) > 1024:
        return None
    doc = (ast.get_docstring(node, clean=False) or "").strip()[:512]
    entry = {
        "name": node.name,
        "signature": signature,
        "documentation": doc.encode("utf-16-le")[:1024].decode("utf-16-le", "ignore"),
    }
    if returns != "unknown" or any(kind != "unknown" for kind in types_):
        entry.update(params=types_, returns=returns)
    return entry


class LiveFunctions:
    def __init__(self):
        # Le registre n’empêche pas la collecte du contexte d’une ancienne fonction.
        self._active = {}

    def _remember(self, name, publication, fn):
        def forget(ref):
            entry = self._active.get(name)
            if entry and entry[1] is ref:
                del self._active[name]

        self._active[name] = publication, weakref.ref(fn, forget), weakref.ref(fn.__code__)

    def describe(self, source, workspace, publication):
        try:
            tree = ast.parse(source, filename="cellule.py")
        except (SyntaxError, ValueError, RecursionError):
            return []  # IPython accepte aussi des commandes hors grammaire Python.
        definitions = {}
        for node in tree.body:
            if isinstance(node, ast.FunctionDef):
                definitions[node.name] = node if node.name not in definitions else None
        found = []
        size = 2
        for name, node in definitions.items():
            if (not node or node.decorator_list or None in node.args.kw_defaults
                    or not re.fullmatch(r"[a-z][A-Za-z0-9_]{0,63}", name)):
                continue
            fn = workspace.get(name)
            if type(fn) is not types.FunctionType or fn.__globals__ is not workspace:
                continue
            code = fn.__code__
            if (code.co_name != name or code.co_firstlineno != node.lineno
                    or code.co_flags & _DEFERRED):
                continue
            try:
                entry = _descriptor(node)
            except (RecursionError, UnicodeError):
                continue
            if not entry:
                continue
            size += len(json.dumps(entry, ensure_ascii=False, separators=(",", ":")).encode()) + 1
            if size > 65536:
                break
            self._remember(name, publication, fn)
            found.append(entry)
            if len(found) == 64:
                break
        return found

    def invoke(self, publication, name, args):
        if type(args) is not list:
            raise TypeError("Liste d’arguments JSON attendue.")
        active = self._active.get(name)
        fn = active and active[1]()
        if (fn is None or publication != active[0] or fn.__globals__.get(name) is not fn
                or fn.__code__ is not active[2]()):
            raise ValueError("Fonction Python remplacée ou expirée. Relancez sa cellule source.")
        return fn(*args)
