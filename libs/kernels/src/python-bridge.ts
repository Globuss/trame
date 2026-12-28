import { isPythonFunctionName } from '@trame/execution-contract'
import type { PyodideAPI } from 'pyodide'
import {
  MAX_BINDINGS,
  MAX_LOG,
  MAX_RESULT,
  type FunctionGroup,
  type FunctionDescriptor,
} from './protocol'

// Les deux workers appliquent la même liste positive. Le worker consommateur
// reconstruit une définition par espace de noms, jamais le module d'origine.
const declarations = `
import ast, builtins, dis, inspect, json, sys, types
sys.modules["pyodide_js"] = None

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

def _definitions(source, requested=None, workspace=None, inputs=()):
    tree = ast.parse(source, filename="cellule.py")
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
            exec(compile(unit, "fonction.py", "exec", dont_inherit=True), scope)
            if _known_globals(scope[name].__code__, shadowed):
                yield name, scope[name]
        except Exception:
            continue
`

const encoder = new TextEncoder()

export function describeFunctions(py: PyodideAPI): FunctionDescriptor[] {
  const data = py.runPython(
    declarations +
      `
def _describe():
    found = []
    for name, fn in _definitions(_source, workspace=_scope, inputs=json.loads(_inputs)):
        try:
            signature = name + str(inspect.signature(fn))
            if len(signature) > 512:
                continue
            found.append({"name": name, "signature": signature, "documentation": (fn.__doc__ or "").strip()[:512]})
            if len(found) >= 64:
                break
        except Exception:
            continue
    return json.dumps(found)
_describe()
`,
  )
  const result: FunctionDescriptor[] = []
  let bytes = 2
  for (const desc of JSON.parse(data) as FunctionDescriptor[]) {
    if (!isPythonFunctionName(desc.name)) continue
    bytes += encoder.encode(JSON.stringify(desc)).length + 1
    if (bytes > MAX_LOG || result.length >= MAX_BINDINGS) break
    result.push(desc)
  }
  return result
}

export interface PythonBridge {
  aliases: string[]
  invoke(alias: string, args: string): string
  dispose(): void
}

export function createPythonBridge(py: PyodideAPI, groups: FunctionGroup[]): PythonBridge {
  py.globals.set('_trame_payload', JSON.stringify(groups))
  const dispatch = py.runPython(
    declarations +
      `
def _prepare(groups):
    functions = {}
    for group in groups:
        names = group["names"]
        available = dict(_definitions(group["source"], requested=set(names.values())))
        for alias, name in names.items():
            if name not in available:
                raise ValueError(f"{name} doit être une fonction Python autonome sans dépendance globale.")
            functions[alias] = available[name]

    def _invoke(alias, args):
        values = json.loads(args)
        if type(values) is not list:
            raise TypeError("Liste d’arguments JSON attendue.")
        value = functions[alias](*values)
        return json.dumps(value, ensure_ascii=False, allow_nan=False)
    return _invoke
_prepare(json.loads(globals().pop("_trame_payload")))
`,
  )
  let active = true
  return {
    aliases: groups.flatMap((group) => Object.keys(group.names)),
    invoke(alias, args) {
      if (!active) throw new Error('Cette liaison Python a expiré. Liez à nouveau la cellule.')
      if (args.length > MAX_RESULT || encoder.encode(args).length > MAX_RESULT)
        throw new Error('Arguments Python trop volumineux (2 Mio maximum).')
      try {
        const value: string = dispatch(alias, args)
        if (value.length > MAX_RESULT || encoder.encode(value).length > MAX_RESULT)
          throw new Error('Résultat Python trop volumineux (2 Mio maximum).')
        return value
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error)
        throw new Error(
          'Erreur dans la fonction Python « ' +
            alias +
            ' ». ' +
            text.trim().split('\n').at(-1)?.slice(-1024),
        )
      }
    },
    dispose() {
      if (!active) return
      active = false
      dispatch.destroy()
    },
  }
}
