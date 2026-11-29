import test from 'node:test'
import assert from 'node:assert/strict'
import { buildManualMuBudget, manualPricingContext } from '../src/manual-mu-budget.mjs'

const design = { id: 'design', version: 3, status: 'CONFIRMED', operationType: '抚育', smallClassPlans: [
  { smallClassId: '1', areaHa: '1.123456', constructionType: '间伐', requestedOperationType: '抚育', closure: 0.27 },
  { smallClassId: '2', areaMu: '30', constructionType: '造林' },
  { smallClassId: '3', areaHa: '0.5', constructionType: '间伐补植' },
] }
const options = { designVersion: 3, manualRates: [{ operationType: '间伐', unitPrice: '100.25' }, { operationType: '造林', unitPrice: '200' }, { operationType: '间伐补植', unitPrice: '300' }] }

test('detects source work types, converts hectares to mu, retains combined operations once', () => {
  const context = manualPricingContext(design)
  assert.deepEqual(context.groups.map((g) => g.operationType), ['间伐', '造林', '间伐补植'])
  assert.equal(context.parcels.length, 3)
  assert.equal(context.parcels[0].areaMu, 1.123456 * 15)
  assert.equal(context.parcels[1].areaMu, 30)
})

test('includes low-closure parcels and never adds fees, rounds per parcel then totals', () => {
  const budget = buildManualMuBudget(design, options, '测试人')
  assert.equal(budget.lineItems.length, 3)
  assert.equal(budget.lineItems[0].subtotal, '1689.40')
  assert.equal(budget.total, '9939.40')
  assert.equal(budget.lineItems[0].unitPrice, '100.25')
  assert.equal(budget.lineItems[0].slopeFactor, '1.00')
  assert.equal(budget.costBreakdown.tax, '已包含，未单列')
  assert.equal(budget.investmentBreakdown, undefined)
})

test('rejects missing, duplicate or foreign types, invalid prices and stale design', () => {
  for (const value of ['', '0', '-1', 'NaN', 'Infinity', '1.234', '1e3', '100000001']) {
    assert.throws(() => buildManualMuBudget(design, { ...options, manualRates: options.manualRates.map((r, i) => i ? r : { ...r, unitPrice: value }) }, '测试'))
  }
  assert.throws(() => buildManualMuBudget(design, { ...options, designVersion: 2 }, '测试'))
  assert.throws(() => buildManualMuBudget(design, { ...options, manualRates: options.manualRates.slice(1) }, '测试'))
  assert.throws(() => buildManualMuBudget(design, { ...options, manualRates: [options.manualRates[0], options.manualRates[0], options.manualRates[2]] }, '测试'))
  assert.throws(() => buildManualMuBudget(design, { ...options, manualRates: options.manualRates.map((r) => ({ ...r, operationType: '未知' })) }, '测试'))
})

test('rejects invalid area, duplicate ids, empty scope and unconfirmed design', () => {
  for (const plans of [[], [{ smallClassId: '1', areaHa: 0 }], [design.smallClassPlans[0], design.smallClassPlans[0]]]) {
    assert.throws(() => manualPricingContext({ ...design, smallClassPlans: plans }))
  }
  assert.throws(() => manualPricingContext({ ...design, status: 'DRAFT' }))
})
