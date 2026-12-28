import { jsonTable, parseJsonValue } from './jsonTables'
import { checkDimensions, maxUploadBytes, type Row, type Table } from './tableBounds'

const columns = ['feature_id', 'geometry_type', 'geometry', 'longitude', 'latitude']

function object(value: unknown): value is Row {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function isGeoJson(root: unknown): boolean {
  return object(root) && (root.type === 'FeatureCollection' || root.type === 'Feature')
}

function position(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    value.every(Number.isFinite) &&
    Math.abs(value[0]) <= 180 &&
    Math.abs(value[1]) <= 90
  )
}

function line(value: unknown): value is number[][] {
  return Array.isArray(value) && value.length >= 2 && value.every(position)
}

function ring(value: unknown) {
  if (!line(value) || value.length < 4) return false
  const first = value[0]
  const last = value[value.length - 1]
  return first.length === last.length && first.every((v, i) => v === last[i])
}

function polygon(value: unknown) {
  return Array.isArray(value) && value.length > 0 && value.every(ring)
}

function geometry(value: unknown, depth = 0): value is Row {
  if (!object(value) || depth > 32) return false
  const { coordinates, geometries } = value
  switch (value.type) {
    case 'Point':
      return position(coordinates)
    case 'LineString':
      return line(coordinates)
    case 'Polygon':
      return polygon(coordinates)
    case 'MultiPoint':
    case 'MultiLineString':
    case 'MultiPolygon': {
      const check =
        value.type === 'MultiPoint' ? position : value.type === 'MultiLineString' ? line : polygon
      return Array.isArray(coordinates) && coordinates.length > 0 && coordinates.every(check)
    }
    case 'GeometryCollection':
      return Array.isArray(geometries) && geometries.every((item) => geometry(item, depth + 1))
    default:
      return false
  }
}

function feature(item: unknown, index: number) {
  const label = 'Objet GeoJSON n° ' + (index + 1) + '. '
  if (!object(item) || item.type !== 'Feature') throw new Error(label + 'Une Feature est attendue.')
  const { id, properties, geometry: shape } = item
  if (id != null && typeof id !== 'string' && typeof id !== 'number')
    throw new Error(label + 'L’identifiant doit être un nombre ou du texte.')
  if (properties != null && !object(properties))
    throw new Error(label + 'Les propriétés doivent former un objet.')
  if (shape !== null && !geometry(shape))
    throw new Error(label + 'Géométrie invalide. Vérifiez le type et les coordonnées en degrés.')
  const point = shape?.type === 'Point' ? (shape.coordinates as number[]) : null
  return {
    fields: {
      feature_id: id ?? null,
      geometry_type: shape?.type ?? null,
      geometry: shape,
      longitude: point?.[0] ?? null,
      latitude: point?.[1] ?? null,
    },
    properties: properties ?? {},
  }
}

export function parseGeoJsonTables(text: string, fileName: string): Table[] {
  if (text.length > maxUploadBytes || new TextEncoder().encode(text).length > maxUploadBytes)
    throw new Error('Le fichier GeoJSON dépasse 5 Mio.')
  const root = parseJsonValue(text.replace(/^\uFEFF/, ''))
  if (!object(root) || !isGeoJson(root))
    throw new Error('Le GeoJSON doit contenir une Feature ou une FeatureCollection.')
  const items = root.type === 'Feature' ? [root] : root.features
  if (!Array.isArray(items) || !items.length)
    throw new Error('La collection GeoJSON doit contenir au moins une Feature.')
  checkDimensions(items.length + 1, columns.length)
  const features = items.map(feature)

  // Réserver les noms à l’échelle de toute la collection, y compris si une
  // propriété « property_longitude » n’apparaît que dans la dernière ligne.
  const names = new Set<string>()
  for (const { properties } of features) {
    for (const name of Object.keys(properties)) {
      names.add(name.normalize('NFC').toLowerCase())
      checkDimensions(items.length + 1, columns.length + names.size)
    }
  }
  const rows = features.map(({ fields, properties }) => {
    const row: Row = fields
    for (const [key, value] of Object.entries(properties)) {
      let name = key
      if (columns.includes(name.toLowerCase())) {
        do name = 'property_' + name
        while (names.has(name.toLowerCase()))
      }
      row[name] = value
    }
    return row
  })
  return [jsonTable(fileName, rows)]
}
