import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { runSql } from '../../../../libs/kernels/src/sql'
import { isGeoJson, parseGeoJsonTables } from './geoJson'
import { maxRows, maxTableBytes, maxUploadBytes } from './tableBounds'

const wasm = createRequire(import.meta.url).resolve('sql.js/dist/sql-wasm.wasm')
const point = { type: 'Point', coordinates: [4.83, 45.76, 182] }
const a = [0, 0]
const b = [1, 0]
const c = [0, 1]
const outline = [a, b, c, a]
const feature = (geometry: unknown, properties: unknown = null) => ({
  type: 'Feature',
  geometry,
  properties,
})
const collection = (...features: unknown[]) => ({ type: 'FeatureCollection', features })
const parse = (data: unknown) => parseGeoJsonTables(JSON.stringify(data), 'lieux.geojson')[0].rows

describe('Import GeoJSON', () => {
  it('reconnaît les deux racines GeoJSON sans confondre une réponse JSON ordinaire', () => {
    expect(isGeoJson(feature(point))).toBe(true)
    expect(isGeoJson(collection())).toBe(true)
    expect(isGeoJson({ features: [feature(point)] })).toBe(false)
    expect(isGeoJson(null)).toBe(false)
  })

  it('conserve les identifiants longs, l’altitude et les propriétés imbriquées', () => {
    const text =
      '\uFEFF{"type":"Feature","id":1234567890123456789,"geometry":' +
      JSON.stringify(point) +
      ',"properties":{"nom":"Lyon","zone":{"code":"069"}}}'
    expect(parseGeoJsonTables(text, 'lieux.json')).toEqual([
      {
        name: 'lieux.json',
        rows: [
          {
            feature_id: '1234567890123456789',
            geometry_type: 'Point',
            geometry: JSON.stringify(point),
            longitude: 4.83,
            latitude: 45.76,
            nom: 'Lyon',
            zone: '{"code":"069"}',
          },
        ],
      },
    ])
  })

  it('permet de filtrer les points en SQL et de lire la géométrie complète', async () => {
    const lieux = parse(
      collection(
        feature(point, { ville: 'Lyon' }),
        feature({ type: 'Polygon', coordinates: [outline] }, { zone: 'A' }),
        feature(null),
      ),
    )
    expect(lieux[1]).toMatchObject({ longitude: null, latitude: null, ville: null, zone: 'A' })
    expect(lieux[2]).toMatchObject({ geometry: null, geometry_type: null, zone: null })
    const result = await runSql(
      "SELECT ville, json_extract(geometry, '$.coordinates[2]') AS altitude FROM lieux WHERE latitude > 45 AND longitude < 5",
      { lieux },
      wasm,
    )
    expect(result.value).toEqual([{ ville: 'Lyon', altitude: 182 }])
  })

  it('préserve les champs géographiques et les propriétés homonymes sur toutes les lignes', () => {
    const rows = parse(
      collection(
        { ...feature(point, { longitude: 10, Geometry: 'source' }), id: 0 },
        feature(null, { property_longitude: 42, feature_id: 'autre' }),
      ),
    )
    expect(rows[0]).toMatchObject({
      longitude: 4.83,
      property_property_longitude: 10,
      property_longitude: null,
      geometry: JSON.stringify(point),
      property_Geometry: 'source',
      feature_id: 0,
    })
    expect(rows[1]).toMatchObject({
      longitude: null,
      property_longitude: 42,
      property_property_longitude: null,
      feature_id: null,
      property_feature_id: 'autre',
    })
  })

  it('préserve les géométries multiples et les collections sans inventer de centroïde', () => {
    const geometries = [
      { type: 'MultiPoint', coordinates: [a, b] },
      { type: 'LineString', coordinates: [a, b] },
      { type: 'MultiLineString', coordinates: [[a, b]] },
      { type: 'MultiPolygon', coordinates: [[outline]] },
      { type: 'GeometryCollection', geometries: [point] },
    ]
    const rows = parse(collection(...geometries.map((shape) => feature(shape))))
    for (const [i, shape] of geometries.entries()) {
      expect(rows[i]).toMatchObject({
        longitude: null,
        latitude: null,
        geometry_type: shape.type,
        geometry: JSON.stringify(shape),
      })
    }
  })

  it.each([
    null,
    { type: 'Feature' },
    { ...feature(point), id: [] },
    feature(point, 'ville'),
    feature({ type: 'Point', coordinates: [2, '48'] }),
    feature({ type: 'Point', coordinates: [0, 100] }),
    feature({ type: 'LineString', coordinates: [a] }),
    feature({ type: 'Polygon', coordinates: [[a, b, c, b]] }),
    feature({ type: 'GeometryCollection', geometries: [{}] }),
  ])('indique la position de l’objet invalide numéro %#', (invalid) => {
    expect(() => parse(collection(feature(point), invalid))).toThrow(/n° 2/)
  })

  it('refuse les clés réservées et les titres ambigus', () => {
    expect(() => parse(feature(null, { nested: { constructor: true } }))).toThrow(/réservée/)
    expect(() => parse(feature(null, { nom: 'A', Nom: 'B' }))).toThrow(/même nom/)
    expect(() => parse(collection())).toThrow(/au moins/)
    expect(() => parse(point)).toThrow(/FeatureCollection/)
  })

  it('borne la source, le nombre de lignes, la projection et la table encodée', () => {
    expect(() => parseGeoJsonTables(' '.repeat(maxUploadBytes + 1), 'grand.geojson')).toThrow(/5 Mio/)
    expect(() => parse({ type: 'FeatureCollection', features: Array(maxRows + 1).fill(null) })).toThrow(
      /20 000/,
    )
    const properties = Object.fromEntries(Array.from({ length: 196 }, (_, i) => [i, i]))
    expect(() => parse(feature(null, properties))).toThrow(/200 colonnes/)
    expect(() => parse(feature(null, { nom: 'é'.repeat(maxTableBytes / 2) }))).toThrow(/2 Mio/)
  })
})
