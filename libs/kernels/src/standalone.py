"""Même sous-ensemble Python dans Pyodide et dans les conteneurs de calcul.

Seules les définitions autonomes demandées sont reconstruites côté appelant.
Ne jamais rejouer les instructions du module d'origine.
"""
import __future__
import ast
import builtins
import dis
import inspect
import json
import re
import types


_safe_names = set("abs all any bool dict divmod enumerate float int len list map max min pow range reversed round set sorted str sum tuple zip".split())
_safe_methods = set("append count endswith extend get index items join keys lower replace split startswith strip upper values".split())
_safe_types = set("bool dict float int list set str tuple".split())


def _annotation(node):
    if node is None:
        return True
    if isinstance(node, ast.Name):
        return node.id in _safe_types
    if isinstance(node, ast.Constant):
        return node.value is None or node.value is Ellipsis
    if isinstance(node, ast.Subscript):
        return _annotation(node.value) and _annotation(node.slice)
    if isinstance(node, ast.Tuple):
        return all(_annotation(item) for item in node.elts)
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.BitOr):
        return _annotation(node.left) and _annotation(node.right)
    return False


def _literal(node):
    if isinstance(node, ast.Constant):
        return node.value is None or type(node.value) in (str, int, float, bool)
    return (isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.USub, ast.UAdd))
            and isinstance(node.operand, ast.Constant) and type(node.operand.value) in (int, float))


def _standalone(fn, shadowed):
    args = fn.args
    params = args.posonlyargs + args.args
    if (fn.decorator_list or getattr(fn, "type_params", None) or args.vararg or args.kwarg
            or args.kwonlyargs or not all(_literal(d) for d in args.defaults)
            or not _annotation(fn.returns) or not all(_annotation(a.annotation) for a in params)):
        return False
    body = ast.Module(body=fn.body, type_ignores=[])
    local = {a.arg for a in params}
    local.update(n.id for n in ast.walk(body) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store))
    for node in ast.walk(body):
        if not isinstance(node, (
            ast.Module, ast.Expr, ast.Return, ast.Assign, ast.AugAssign, ast.AnnAssign, ast.For, ast.If, ast.IfExp,
            ast.Pass, ast.Break, ast.Continue, ast.Name, ast.Load, ast.Store, ast.Constant, ast.List,
            ast.Tuple, ast.Dict, ast.Set, ast.Subscript, ast.Slice, ast.BinOp, ast.UnaryOp, ast.BoolOp,
            ast.Compare, ast.operator, ast.unaryop, ast.boolop, ast.cmpop, ast.Call, ast.keyword,
            ast.Attribute, ast.ListComp, ast.DictComp, ast.SetComp, ast.GeneratorExp, ast.comprehension,
            ast.JoinedStr, ast.FormattedValue,
        )):
            return False
        if isinstance(node, ast.AnnAssign) and not _annotation(node.annotation):
            return False
        if isinstance(node, ast.Name) and node.id not in local:
            if node.id not in _safe_names or node.id in shadowed:
                return False
        if isinstance(node, ast.Attribute):
            if node.attr not in _safe_methods or not isinstance(node.ctx, ast.Load):
                return False
        if isinstance(node, ast.Call):
            target = node.func
            if isinstance(target, ast.Name) and target.id in _safe_names and target.id not in local:
                continue
            if not isinstance(target, ast.Attribute):
                return False
    return True


def _known_globals(code, shadowed):
    # Une variable locale à une compréhension ne lie pas le même nom en dehors.
    for op in dis.get_instructions(code):
        if op.opname == "LOAD_GLOBAL" and (op.argval not in _safe_names or op.argval in shadowed):
            return False
    return all(_known_globals(c, shadowed) for c in code.co_consts if isinstance(c, types.CodeType))


def _definitions(tree, requested=None, workspace=None, inputs=()):
    names = {}
    for fn in tree.body:
        if isinstance(fn, ast.FunctionDef):
            names[fn.name] = None if fn.name in names else fn
    shadowed = set(inputs) | set(workspace or {}) | names.keys()
    for name, fn in names.items():
        if fn is None or (requested is not None and name not in requested):
            continue
        if workspace is not None:
            current = workspace.get(name)
            if (type(current) is not types.FunctionType or current.__code__.co_firstlineno != fn.lineno
                    or current.__code__.co_name != name):
                continue
        try:
            if not _standalone(fn, shadowed):
                continue
            scope = {"__builtins__": {key: getattr(builtins, key) for key in _safe_names}}
            unit = ast.Module(body=[fn], type_ignores=[])
            # Les annotations restent du texte, y compris dans le conteneur de l'appelant.
            code = compile(unit, "fonction.py", "exec", flags=__future__.annotations.compiler_flag,
                           dont_inherit=True)
            exec(code, scope)
            if _known_globals(scope[name].__code__, shadowed):
                yield name, scope[name]
        except Exception:
            continue


class _TypeText(str):
    """Afficher les annotations sans guillemets, y compris avec inspect de Python 3.13."""
    def __repr__(self):
        return str(self)


def describe(source, workspace, inputs=()):
    """N'annoncer que les définitions encore actives à la fin de la cellule."""
    try:
        # Le runner CPython a déjà analysé la source avant son exécution.
        tree = source if isinstance(source, ast.Module) else ast.parse(source, filename="cellule.py")
    except (SyntaxError, ValueError, RecursionError):
        # IPython accepte aussi des commandes hors de la grammaire Python.
        return []
    found = []
    size = 2
    for name, fn in _definitions(tree, workspace=workspace, inputs=inputs):
        if not re.fullmatch(r"[a-z][A-Za-z0-9_]{0,63}", name):
            continue
        try:
            # Cette copie autonome ne modifie pas la fonction du carnet.
            annotations = fn.__annotations__
            fn.__annotations__ = {key: _TypeText(value) for key, value in annotations.items()}
            info = inspect.signature(fn)
            signature = name + str(info)
            # L'éditeur et l'API mesurent les longueurs en unités UTF-16.
            if len(signature.encode("utf-16-le")) > 1024:
                continue
            doc = (fn.__doc__ or "").strip()[:512].encode("utf-16-le")[:1024].decode("utf-16-le", "ignore")
            entry = {"name": name, "signature": signature, "documentation": doc}
            if annotations:
                entry["params"] = [annotations.get(key, "unknown") for key in info.parameters]
                entry["returns"] = annotations.get("return", "unknown")
            size += len(json.dumps(entry, ensure_ascii=False, separators=(",", ":")).encode()) + 1
        except Exception:
            continue
        if size > 65536:
            break
        found.append(entry)
        if len(found) == 64:
            break
    return found


def prepare(groups):
    """Résoudre les alias des fonctions explicitement liées à l'appelant."""
    functions = {}
    for group in groups:
        names = group["names"]
        tree = ast.parse(group["source"], filename="cellule.py")
        available = dict(_definitions(tree, requested=set(names.values())))
        for alias, name in names.items():
            if name not in available:
                raise ValueError(f"{name} doit être une fonction Python autonome sans dépendance globale.")
            if alias in functions:
                raise ValueError(f"Plusieurs fonctions utilisent le nom « {alias} ».")
            functions[alias] = available[name]
    return functions
