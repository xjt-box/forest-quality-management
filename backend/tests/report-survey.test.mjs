import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSurveySummary, surveyOperationKey } from '../src/report-survey.mjs'

test('survey categories preserve actual interventions, including pure thinning', () => {
  for (const [value, expected] of [['更替改造','replacement'], ['间伐补植','combined'], ['补植改造','planting'], ['间伐','thinning'], ['油茶抚育改造','oil'], ['低产改造','other'], ['', 'other']]) assert.equal(surveyOperationKey(value), expected)
})

test('different uploads change township, category, counts and unrounded area sums', () => {
  const plans = [{smallClassId:'01',areaMu:999},{smallClassId:'02',areaMu:999},{smallClassId:'03',areaMu:999}]
  const rows = [
    {smallClassId:'01',township:'甲镇',constructionType:'间伐',area:0.123456},
    {smallClassId:'02',township:'甲镇',constructionType:'间伐补植',area:1},
    {smallClassId:'03',township:'乙镇',constructionType:'油茶抚育改造',area:2},
  ]
  const a = buildSurveySummary(plans, rows)
  assert.equal(a.count,3)
  assert.equal(a.groups.length,2)
  assert.equal(a.groups[0].count,2)
  assert.equal(a.totals.thinning.count,1)
  assert.ok(Math.abs(a.areaMu-46.85184)<1e-9)
  assert.equal(a.groups.reduce((n,g)=>n+g.count,0),a.count)
  assert.equal(Object.values(a.totals).reduce((n,g)=>n+g.count,0),a.count)
  const b = buildSurveySummary(plans.slice(0,1), [{...rows[0],township:'丙场',constructionType:'更替改造',area:4}])
  assert.equal(b.groups[0].name,'丙场')
  assert.equal(b.areaMu,60)
  assert.equal(b.totals.replacement.count,1)
  assert.ok(!b.columns.some(([key])=>key==='thinning'))
})

test('survey includes non-chargeable parcels and handles missing township without inventing names', () => {
  const result=buildSurveySummary([{smallClassId:'01',areaMu:15},{smallClassId:'02',areaMu:30}],[], '间伐')
  assert.equal(result.count,2)
  assert.equal(result.areaMu,45)
  assert.equal(result.groups[0].name,'未提供乡镇（场）')
  assert.equal(result.totals.thinning.count,2)
})
