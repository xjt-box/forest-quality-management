import { parcelAreaHa } from './project-area-budget.mjs'

const areaText = (value) => String(Number(value.toFixed(9)))

export function manualPricingContext(design) {
  if (design?.status !== 'CONFIRMED') throw new Error('请先确认方案设计。')
  const seen = new Set(), groups = new Map()
  const parcels = (design.smallClassPlans || []).map((plan) => {
    const id = String(plan.smallClassId || '').trim()
    const operationType = String(plan.constructionType || plan.requestedOperationType || design.operationType || '').trim()
    const areaHa = parcelAreaHa(plan)
    if (!id || seen.has(id)) throw new Error('小班编号缺失或重复，请核对设计资料。')
    seen.add(id)
    if (!operationType || /未知|未识别|待确认|未填写/u.test(operationType)) throw new Error(`小班 ${id} 未明确作业类型，请先补全设计资料。`)
    if (!areaHa || !Number.isFinite(areaHa * 15)) throw new Error(`小班 ${id} 缺少有效面积，请先补全设计资料。`)
    const group = groups.get(operationType) || { operationType, smallClassCount: 0, areaHa: 0, areaMu: 0 }
    group.smallClassCount++
    group.areaHa += areaHa
    group.areaMu += areaHa * 15
    groups.set(operationType, group)
    return { smallClassId: id, operationType, areaHa, areaMu: areaHa * 15 }
  })
  if (!parcels.length) throw new Error('当前设计没有可计价的小班。')
  return { designVersion: design.version, groups: [...groups.values()], parcels }
}

export function buildManualMuBudget(design, options, actor, date = new Date().toISOString().slice(0, 10)) {
  const context = manualPricingContext(design)
  if (options.designVersion !== context.designVersion) throw new Error('设计版本已变化，请刷新后重新填写价格。')
  if (!Array.isArray(options.manualRates) || options.manualRates.length !== context.groups.length) throw new Error('请为每一种作业类型填写亩均综合单价。')
  const rates = new Map()
  for (const row of options.manualRates) {
    const value = String(row.unitPrice ?? '').trim()
    if (!context.groups.some((group) => group.operationType === row.operationType) || rates.has(row.operationType)) throw new Error('作业类型不匹配或重复，请刷新后重试。')
    if (!/^\d+(?:\.\d{1,2})?$/u.test(value) || !(Number(value) > 0) || Number(value) > 100000000) throw new Error(`${row.operationType}的亩均综合单价须大于零、最多两位小数且不超过一亿元。`)
    rates.set(row.operationType, Number(value))
  }
  const lineItems = context.parcels.map((parcel, index) => {
    const unitPrice = rates.get(parcel.operationType)
    const cents = Math.round((parcel.areaMu * unitPrice + Number.EPSILON) * 100)
    if (!Number.isSafeInteger(cents)) throw new Error(`小班 ${parcel.smallClassId} 金额超出可精确计算范围，请核对面积和单价。`)
    const subtotal = (cents / 100).toFixed(2)
    return { id: `manual-mu-${index + 1}`, smallClassId: parcel.smallClassId, workItem: parcel.operationType, budgetSection: '亩均综合费用', unit: '亩', quantity: areaText(parcel.areaMu), quantityBasis: `小班实际面积 ${areaText(parcel.areaHa)} 公顷 × 15`, unitPrice: unitPrice.toFixed(2), slopeFactor: '1.00', subtotal, quotaBasis: '人工填报亩均综合单价（非定额）', priceSource: `人工填报：${actor || '当前用户'}`, calculationBasis: '实际面积（亩）× 亩均综合单价；包含全部费用，不另加费', sourceMode: 'backend' }
  })
  const totalCents = lineItems.reduce((sum, item) => sum + Math.round(Number(item.subtotal) * 100), 0)
  if (!Number.isSafeInteger(totalCents)) throw new Error('概算总额超出可精确计算范围，请核对面积和单价。')
  const total = (totalCents / 100).toFixed(2)
  const areaHa = context.parcels.reduce((sum, parcel) => sum + parcel.areaHa, 0)
  return {
    status: 'DRAFT', pricingMode: 'MANUAL_MU', decisionId: design.id, decisionVersion: design.version,
    manualRates: [...rates].map(([operationType, value]) => ({ operationType, unitPrice: value.toFixed(2) })),
    pricingGroups: context.groups.map((group) => ({ ...group, subtotal: (lineItems.filter((item) => item.workItem === group.operationType).reduce((sum, item) => sum + Math.round(Number(item.subtotal) * 100), 0) / 100).toFixed(2) })),
    quotaVersion: '人工填报亩均综合单价', quoteDate: date, quoteSource: `人工填报：${actor || '当前用户'}`, quoteStale: false,
    lineItems, pendingItems: [], costBreakdown: Object.fromEntries(['labor', 'material', 'machine', 'management', 'profit', 'tax'].map((key) => [key, '已包含，未单列'])), total,
    quantitySummary: { smallClassCount: String(context.parcels.length), estimatedSmallClassCount: String(context.parcels.length), areaHa: areaText(areaHa), areaMu: areaText(areaHa * 15), pricedAreaHa: areaText(areaHa), pricedAreaMu: areaText(areaHa * 15), ...Object.fromEntries(['beforeTreeCount', 'thinningTreeCount', 'afterTreeCount', 'beforeVolume', 'thinningVolume', 'outputVolume', 'residualMass', 'afterVolume'].map((key) => [key, '未按此口径测算'])) },
    notes: [`按已确认设计全部 ${context.parcels.length} 个小班、${areaText(areaHa * 15)} 亩计价；1 公顷 = 15 亩。`, '按资料中的作业类型分别填写亩均综合单价，复合作业类型按一项综合作业计价，面积不重复计算。', '综合单价包含该亩全部费用，不另加人工、材料、机械、管理费、利润、税金或坡度调整。六项费用未单列，不代表为零。', '按小班分别计算并四舍五入至分后汇总；单价为人工填报，须由概算负责人核实。'],
    basedOn: { sourceMode: 'backend', pricingMode: 'MANUAL_MU', designVersion: design.version, enteredBy: actor, enteredAt: new Date().toISOString() },
  }
}
