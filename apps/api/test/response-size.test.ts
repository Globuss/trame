import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { MAX_LOG, MAX_RESULT } from '@trame/execution-contract'
import { maxOutputBytes, result } from '../src/runners/domain/protocol'

const encode = (data: unknown) => Buffer.from(JSON.stringify(data))
const policy = { language: 'duckdb', allowPreview: true } as const
const failure = { problem: 'failure' }

test('2 Mio de données, 32 Kio de schéma et 64 Kio de journal échappé tiennent dans la même réponse', () => {
  const columns = Array.from({ length: 128 }, (_, i) => ({
    name: String(i).padStart(226, 'c'),
    type: 'VARCHAR',
  }))
  const schema = { format: 'duckdb', columns }
  const remaining = 32 * 1024 - encode(schema).length
  for (const column of columns.slice(0, remaining)) column.name += 'x'
  assert.equal(encode(schema).length, 32 * 1024)
  const row = Object.fromEntries(columns.map(({ name }) => [name, '']))
  const value = [row]
  row[columns[0].name] = 'x'.repeat(MAX_RESULT - encode(value).length)
  assert.equal(encode(value).length, MAX_RESULT)
  // Le caractère NUL occupe un octet en UTF-8 et six dans le JSON du journal.
  const stdout = '\0'.repeat(MAX_LOG)
  const data = { value, schema, stdout }
  const response = result(encode(data), policy)
  assert.ok('schema' in response)
  assert.equal(response.schema?.columns.length, columns.length)
  assert.equal(response.stdout.length, MAX_LOG)
  assert.equal(encode(response.value).length, MAX_RESULT)

  assert.throws(() => result(encode({ ...data, stdout: stdout + 'x' }), policy), failure)
  columns[0].name += 'x'
  assert.throws(() => result(encode({ ...data, value: [] }), policy), failure)
  row[columns[1].name] += 'x'
  assert.throws(() => result(encode({ value, stdout: '' }), policy), failure)
})

test('un résultat Python complet reste compatible avec un journal de 64 Kio de sauts de ligne', () => {
  const value = 'a'.repeat(MAX_RESULT - 2)
  const stdout = '\n'.repeat(MAX_LOG)
  const data = { value, stdout }
  assert.deepEqual(result(encode(data), { language: 'python' }), data)
})

test('la limite du transport reste appliquée avant le décodage du résultat', () => {
  const data = { value: null, stdout: '' }
  const bytes = Buffer.alloc(maxOutputBytes + 1, ' ')
  encode(data).copy(bytes)
  assert.deepEqual(result(bytes.subarray(0, maxOutputBytes)), data)
  assert.throws(() => result(bytes), failure)
})
