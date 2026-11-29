import test from 'node:test'
import assert from 'node:assert/strict'
import { parcelAreaHa, parcelAreaTotal, allocateCostComponents, actualProjectQuoteRows, parcelBudgetItems } from '../src/project-area-budget.mjs'

const estimate = (plan) => plan.missing ? { status: 'MISSING_INPUT', missingFields: ['郁闭度'] } : { status: plan.closure > 0.7 ? 'ESTIMATED' : 'NO_THINNING' }
const plans = [
  { smallClassId: 'a', areaHa: '1.123456', closure: 0.8, requestedOperationType: '间伐' },
  { smallClassId: 'b', areaHa: '2.999999', closure: 0.5, requestedOperationType: '间伐' },
]

test('area uses parcel attributes at full precision and converts mu', () => {
  assert.equal(parcelAreaHa({ area: '0.045773', areaHa: '0.0458' }), 0.045773)
  assert.equal(parcelAreaHa({ areaMu: '15' }), 1)
  assert.equal(parcelAreaHa({ area: '', areaHa: '1' }), 1)
  assert.equal(parcelAreaHa({ area: '-1' }), undefined)
  assert.ok(Math.abs(parcelAreaTotal(plans) - 4.123455) < 1e-12)
})

test('quote quantities 920/240 never replace actual parcel areas; unrelated work and no thinning are excluded', () => {
  const rows = [{ workItem: '林地清理与整地', unit: 'ha', quantity: 920 }, { workItem: '抚育间伐', unit: 'ha', quantity: 920 }, { workItem: '补植与幼树抚育', unit: 'ha', quantity: 240 }]
  const result = actualProjectQuoteRows(rows, plans, '间伐', estimate)
  assert.equal(result.items.length, 1)
  assert.equal(result.items[0].plan.smallClassId, 'a')
  assert.equal(result.items[0].quantity, 1.123456)
  assert.deepEqual(result.excludedItems.map((row) => row.workItem), ['林地清理与整地', '补植与幼树抚育'])
  assert.deepEqual(result.pendingItems, [])
})

test('area pricing converts hectares, mu, square metres and quota unit bases', () => {
  for (const [unit, expected] of [['ha', 1.123456], ['亩', 1.123456 * 15], ['100平方米', 1.123456 * 100], ['公顷', 1.123456]]) {
    const result = actualProjectQuoteRows([{ workItem: '抚育间伐', unit, quantity: 920 }], plans, '间伐', estimate)
    assert.ok(Math.abs(result.items[0].quantity - expected) < 1e-9)
  }
})

test('explicit all-parcel scope prices matching area work without inventing thinning quantities', () => {
  const rows = [{ workItem: '抚育间伐', unit: 'ha', quantity: 920 }, { workItem: '补植与幼树抚育', unit: 'ha', quantity: 240 }]
  const before = structuredClone(plans)
  const result = actualProjectQuoteRows(rows, plans, '间伐', estimate, { pricingScope: 'ALL_DESIGNED_PARCELS' })
  assert.deepEqual(result.items.map(({ plan }) => plan.smallClassId), ['a', 'b'])
  assert.ok(Math.abs(result.items.reduce((sum, item) => sum + item.quantity, 0) - 4.123455) < 1e-12)
  assert.deepEqual(result.excludedItems.map(item => item.workItem), ['补植与幼树抚育'])
  assert.deepEqual(plans, before)
  assert.equal(estimate(plans[1]).status, 'NO_THINNING')
})

test('all-parcel scope still blocks missing inputs and non-area quotes', () => {
  const options = { pricingScope: 'ALL_DESIGNED_PARCELS' }
  const missing = actualProjectQuoteRows([{ workItem: '抚育间伐', unit: 'ha' }], [{ ...plans[1], missing: true }], '间伐', estimate, options)
  assert.equal(missing.items.length, 0)
  assert.equal(missing.pendingItems.length, 1)
  const trees = actualProjectQuoteRows([{ workItem: '抚育间伐', unit: '株' }], plans, '间伐', estimate, options)
  assert.equal(trees.items.length, 0)
  assert.equal(trees.pendingItems.length, 1)
})

test('missing thinning parameters block partial calculations instead of treating missing data as no work', () => {
  const result = actualProjectQuoteRows([{ workItem: '抚育间伐', unit: 'ha' }], [{ ...plans[0], missing: true }], '间伐', estimate)
  assert.equal(result.items.length, 0)
  assert.match(result.pendingItems[0].reason, /郁闭度/)
})

test('invalid quota base does not produce infinity quantities', () => {
  assert.equal(actualProjectQuoteRows([{ workItem: '抚育间伐', unit: '0ha' }], plans, '间伐', estimate).pendingItems.length, 1)
})

test('report annex never redistributes another parcel’s cost to parcels with no work', () => {
  const items = [{ smallClassId: 'a', subtotal: '100' }, { subtotal: '20' }]
  assert.equal(parcelBudgetItems(items, 'a', 0.25).reduce((sum, row) => sum + Number(row.subtotal) * row._factor, 0), 105)
  assert.equal(parcelBudgetItems(items, 'b', 0.75).reduce((sum, row) => sum + Number(row.subtotal) * row._factor, 0), 15)
  assert.deepEqual(parcelBudgetItems(items.slice(0, 1), 'b', 0.75), [])
})

test('six fee components reconcile exactly to cents even for small or uneven amounts', () => {
  const costs = { labor: 1500000, material: 1400000, machine: 300000, management: 200000, profit: 100000, tax: 176320 }
  for (const total of [0, 0.01, 1.03, 1234.56, 131358.78]) {
    const parts = allocateCostComponents(total, costs)
    assert.equal(Object.values(parts).reduce((sum, amount) => sum + Math.round(Number(amount) * 100), 0), Math.round(total * 100))
    assert.ok(Object.values(parts).every((value) => Number(value) >= 0))
  }
})
