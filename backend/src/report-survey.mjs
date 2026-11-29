import { parcelAreaHa } from './project-area-budget.mjs'

export function surveyOperationKey(value = '') {
  const operation = String(value)
  if (/油茶|木本油料/u.test(operation)) return 'oil'
  if (/更替/u.test(operation)) return 'replacement'
  if (/补植/u.test(operation) && /间伐|抚育|疏伐/u.test(operation)) return 'combined'
  if (/补植/u.test(operation)) return 'planting'
  if (/间伐|抚育|疏伐/u.test(operation)) return 'thinning'
  return 'other'
}

// Survey scope includes all design parcels, including parcels requiring no thinning.
export function buildSurveySummary(plans, vectorRows = [], fallbackOperation = '') {
  const sources = new Map(vectorRows.map(row => [String(row.smallClassId), row]))
  const groups = new Map()
  const totals = {}
  for (const plan of plans) {
    const source = sources.get(String(plan.smallClassId)) || {}
    const name = String(source.township || plan.township || '未提供乡镇（场）')
    const key = surveyOperationKey(source.constructionType || source.operationType || plan.constructionType || plan.requestedOperationType || fallbackOperation)
    const areaMu = (parcelAreaHa(source) ?? parcelAreaHa(plan) ?? 0) * 15
    const group = groups.get(name) || { name, count: 0, areaMu: 0, categories: {} }
    for (const target of [group.categories, totals]) {
      target[key] ||= { count: 0, areaMu: 0 }
      target[key].count += 1
      target[key].areaMu += areaMu
    }
    group.count += 1
    group.areaMu += areaMu
    groups.set(name, group)
  }
  const columns = [['replacement', '更替改造'], ['combined', '间伐补植'], ['planting', '补植改造']]
  if (totals.thinning) columns.push(['thinning', '间伐抚育'])
  if (totals.other) columns.push(['other', '其他作业'])
  columns.push(['oil', '油茶抚育改造'])
  return { groups: [...groups.values()], columns, totals,
    count: plans.length, areaMu: [...groups.values()].reduce((sum, group) => sum + group.areaMu, 0) }
}
