// Les cellules et les fonctions liées deviennent des identifiants en JavaScript.
const reserved = new Set(
  `
  and as assert async await break class continue def del elif else except false
  finally for from global if import in is lambda nonlocal not or pass raise
  return true try while with yield
  case catch const debugger default delete do enum export extends function
  implements instanceof interface let new null package private protected public
  static super switch this throw typeof var void
  arguments console constructor document eval exports module process
  prototype require self undefined window
`
    .trim()
    .split(/\s+/),
)

// Le format de carnet réserve ces deux noms minuscules pour les cellules et les
// alias. Une définition Python portant ce nom reste utilisable sous un autre alias.
const reservedAliases = new Set(['none', 'globalthis'])

// La passerelle Python autorise les majuscules après la première lettre.
// Comparer les noms tels quels, sans confondre « parseInt » et « parseint ».
const functionGlobals = new Set(
  `globalThis isFinite isNaN parseFloat parseInt decodeURI decodeURIComponent
   encodeURI encodeURIComponent escape unescape`.split(/\s+/),
)

export function isValidCellName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 64 &&
    /^[a-z][a-z0-9_]*$/.test(value) &&
    !reserved.has(value) &&
    !reservedAliases.has(value)
  )
}

export function isPythonFunctionName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[a-z][A-Za-z0-9_]{0,63}$/.test(value) &&
    !reserved.has(value) &&
    !functionGlobals.has(value)
  )
}

export function isPythonAlias(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[a-z][A-Za-z0-9_]{0,159}$/.test(value) &&
    !reserved.has(value) &&
    !reservedAliases.has(value) &&
    !functionGlobals.has(value)
  )
}
