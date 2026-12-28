import { expect, it } from 'vitest'
import { isCallReport } from './functions'

it('borne les comptes et les types et refuse les données supplémentaires ou non liées', () => {
  const aliases = new Set(['tarif', 'finance.total'])
  const call = {
    alias: 'tarif',
    count: 3,
    arguments: ['number', 'array', 'boolean', 'object', 'null'],
    result: 'string',
  }
  const many = Array(16).fill('number')
  expect(isCallReport([], aliases)).toBe(true)
  expect(
    isCallReport([call, { ...call, alias: 'finance.total', arguments: [...many, 'more'] }], aliases),
  ).toBe(true)
  expect(isCallReport([], new Set())).toBe(false)
  for (const raw of [
    [call, call],
    null,
    [null],
    {},
    [{ ...call, alias: 'autre' }],
    ...[
      { count: 0 },
      { count: 1.5 },
      { count: Number.MAX_SAFE_INTEGER + 1 },
      { value: 'privé' },
      { result: 42 },
      { result: 'adresse' },
      { arguments: [{ cle: 1 }] },
      { arguments: ['more'] },
      { arguments: [...many, 'number'] },
      { arguments: [...many, 'more', 'array'] },
    ].map((patch) => [{ ...call, ...patch }]),
  ])
    expect(isCallReport(raw, aliases)).toBe(false)
})
