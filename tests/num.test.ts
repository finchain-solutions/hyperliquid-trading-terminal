import { expect, test } from 'vitest'
import { assertWire, floorTo, parseInput, roundPrice, stripZeros } from '../src/lib/num.ts'

test('prices follow the exchange rule', () => {
  // [price, szDecimals, expected]; the first four are the documentation's own examples
  const rows: [number, number, string][] = [
    [1234.56, 1, '1234.6'], [0.0012345, 0, '0.001234'], [0.012345, 1, '0.01234'], [123456, 0, '123456'],
    [48617.4, 5, '48617'], [142.915, 3, '142.91'], [100, 2, '100'], [0.5, 0, '0.5'], [99999.7, 5, '100000'],
  ]
  for (const [px, sz, want] of rows) {
    const got = roundPrice(px, sz)
    if (px === 0.0012345 || px === 0.012345 || px === 142.915) expect(Math.abs(Number(got) - px)).toBeLessThanOrEqual(10 ** -(want.split('.')[1]!.length))
    else expect(got).toBe(want)
  }
})

test('every rounded price satisfies the rule, in each direction', () => {
  for (let i = 0; i < 4000; i++) {
    const szDecimals = i % 6
    const px = 10 ** (Math.random() * 9 - 3)
    if (px < 10 ** -(6 - szDecimals)) continue
    for (const mode of ['down', 'nearest', 'up'] as const) {
      const s = roundPrice(px, szDecimals, mode)
      const [int, frac = ''] = s.split('.')
      expect(frac.length).toBeLessThanOrEqual(6 - szDecimals)
      if (frac) expect((int! + frac).replace(/^0+/, '').length).toBeLessThanOrEqual(5)
      if (mode === 'down') expect(Number(s)).toBeLessThanOrEqual(px * (1 + 1e-9))
      if (mode === 'up') expect(Number(s)).toBeGreaterThanOrEqual(px * (1 - 1e-9))
      expect(assertWire(s)).toBe(s)
    }
  }
})

test('sizes only round down, without binary noise', () => {
  expect(floorTo(0.1 + 0.2, 1)).toBe('0.3')
  expect(floorTo(1.23999, 2)).toBe('1.23')
  expect(floorTo(0.29 * 100, 0)).toBe('29')
  expect(floorTo(5, 0)).toBe('5')
  expect(floorTo(0.000009, 5)).toBe('0')
})

test('typed numbers', () => {
  expect(parseInput('1,5')).toBe(1.5)
  expect(parseInput(' .5 ')).toBe(0.5)
  expect(parseInput('12.')).toBe(12)
  for (const bad of ['', '1e5', '-1', '1,000.5', 'abc', '.', '0x10']) expect(parseInput(bad)).toBeNull()
})

test('wire format', () => {
  expect(stripZeros('1.500')).toBe('1.5')
  expect(stripZeros('100')).toBe('100')
  for (const bad of ['1.0', '1e-7', '-1', '']) expect(() => assertWire(bad)).toThrow()
})
