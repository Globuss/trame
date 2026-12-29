import { DataType, Type, type Field } from 'apache-arrow'
import { makeTableSchema } from '@trame/execution-contract'

// Le rendu textuel d'un type composé peut contenir des noms de sous-champs
// ou des métadonnées. Le catalogue ne reçoit que la catégorie Arrow.
function arrowType(type: DataType) {
  if (DataType.isInt(type)) return (type.isSigned ? 'INT' : 'UINT') + type.bitWidth
  if (DataType.isFloat(type)) return ['FLOAT16', 'FLOAT32', 'FLOAT64'][type.precision] ?? 'FLOAT'
  if (DataType.isDecimal(type) && type.scale >= 0)
    return 'DECIMAL(' + type.precision + ',' + type.scale + ')'
  return Type[type.typeId]?.toUpperCase() ?? 'UNKNOWN'
}

function* columns(fields: readonly Field[]) {
  for (const { name, type, nullable } of fields) yield { name, type: arrowType(type), nullable }
}

export function arrowSchema(fields: readonly Field[]) {
  return fields.length ? makeTableSchema('arrow', columns(fields)) : undefined
}
