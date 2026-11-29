export const QUANTITY_RULE_VERSION = 'SMALL-CLASS-ACTUAL-2026.10.20.1'

const number = (value) => value == null || String(value).trim() === '' ? undefined : Number(String(value).replaceAll(',', ''))

export function parcelAreaHa(row) {
  const value = (number(row?.area) ?? number(row?.areaHa)) ?? (number(row?.areaMu) / 15)
  return Number.isFinite(value) && value > 0 ? value : undefined
}

export function parcelAreaTotal(rows = []) {
  return rows.reduce((sum, row) => sum + (parcelAreaHa(row) || 0), 0)
}

export function parcelBudgetItems(items, smallClassId, areaShare) {
  return items.filter((item) => !item.smallClassId || String(item.smallClassId) === String(smallClassId))
    .map((item) => ({ ...item, _factor: item.smallClassId ? 1 : areaShare }))
}

function workMatches(work, operation) {
  if (/间伐|疏伐/u.test(work)) return /间伐|疏伐|森林抚育|中幼林抚育/u.test(operation) && (!/补植/u.test(work) || /补植/u.test(operation))
  if (/补植|补造|幼树/u.test(work)) return /补植|补造|幼树/u.test(operation)
  if (/整地|清理/u.test(work)) return /整地|清理/u.test(operation)
  if (/更替|低产/u.test(work)) return /更替|低产/u.test(operation)
  return Boolean(work && operation && (work.includes(operation) || operation.includes(work)))
}

// Quote components are totals for the quote's original quantity. Preserve their
// proportions, distributing cents so every parcel's six components equal its cost.
export function allocateCostComponents(total, costs) {
  const keys = Object.keys(costs)
  const original = keys.reduce((sum, key) => sum + Number(costs[key]), 0)
  if (!(original > 0)) return Object.fromEntries(keys.map((key) => [key, '0.00']))
  const cents = Math.round(total * 100)
  const parts = keys.map((key, index) => {
    const exact = cents * Number(costs[key]) / original
    return { key, index, cents: Math.floor(exact), remainder: exact - Math.floor(exact) }
  })
  let rest = cents - parts.reduce((sum, part) => sum + part.cents, 0)
  for (const part of [...parts].sort((a, b) => b.remainder - a.remainder || a.index - b.index)) {
    if (rest-- <= 0) break
    part.cents += 1
  }
  return Object.fromEntries(parts.map((part) => [part.key, (part.cents / 100).toFixed(2)]))
}

export function actualProjectQuoteRows(rows, plans, operationType, estimateThinning, options = {}) {
  const items = [], excludedItems = [], pendingItems = []
  for (const row of rows) {
    const matching = plans.filter((plan) => workMatches(row.workItem, plan.requestedOperationType || plan.constructionType || operationType || ''))
    const active = matching.filter((plan) => {
      if (!/间伐|疏伐/u.test(row.workItem)) return true
      const estimate = estimateThinning(plan, plan.requestedOperationType || operationType)
      if (estimate.status === 'MISSING_INPUT') pendingItems.push({ workItem: row.workItem, quotaCode: row.quotaBasis || '', unit: row.unit, reason: `小班 ${plan.smallClassId} 缺少${(estimate.missingFields || []).join('、')}，不能核定实际作业工程量。` })
      return estimate.status === 'ESTIMATED' || (options.pricingScope === 'ALL_DESIGNED_PARCELS' && estimate.status === 'NO_THINNING')
    })
    if (!active.length) {
      excludedItems.push({ workItem: row.workItem, originalQuantity: row.quantity, unit: row.unit, reason: matching.length ? '当前设计无需实施该作业' : '当前小班未设计该作业' })
      continue
    }
    const unit = String(row.unit).replace(/\s+/gu, '').toLowerCase()
    const areaUnit = unit.match(/^(\d+(?:\.\d+)?)?(ha|hm2|hm²|公顷|亩|m2|m²|平方米|㎡)$/u)
    if (!areaUnit) {
      pendingItems.push({ workItem: row.workItem, quotaCode: row.quotaBasis || '', unit: row.unit, reason: '该费用不是按面积计价，请提供与小班实际设计对应的工程量或使用标准价格库。' })
      continue
    }
    const multiplier = ['ha', 'hm2', 'hm²', '公顷'].includes(areaUnit[2]) ? 1 : areaUnit[2] === '亩' ? 15 : 10000
    const base = Number(areaUnit[1] || 1)
    if (!(base > 0)) {
      pendingItems.push({ workItem: row.workItem, quotaCode: row.quotaBasis || '', unit: row.unit, reason: '计价面积单位的基数必须大于零。' })
      continue
    }
    for (const plan of active) {
      const areaHa = parcelAreaHa(plan)
      if (areaHa == null) {
        pendingItems.push({ workItem: row.workItem, quotaCode: row.quotaBasis || '', unit: row.unit, reason: `小班 ${plan.smallClassId} 缺少有效面积。` })
        continue
      }
      const quantity = areaHa * multiplier / base
      items.push({ row, plan, areaHa, quantity })
    }
  }
  return { items, excludedItems, pendingItems }
}
