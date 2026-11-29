import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

const backendRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
const projectRoot = resolve(backendRoot, '..')
const fixtureRoot = join(backendRoot, 'tests', 'fixtures')
const port = 18082
const dataDir = await mkdtemp(join(tmpdir(), 'forest-quality-smoke-'))
const officeCandidates = [
  process.env.FOREST_QUALITY_OFFICE_BIN,
  '/Users/afeicn/.cache/codex-runtimes/codex-primary-runtime/dependencies/bin/override/soffice',
  '/usr/bin/soffice',
  '/usr/local/bin/soffice',
]
const officeBin = officeCandidates.find((candidate) => candidate === 'soffice' || (candidate && existsSync(candidate)))
assert.ok(officeBin, '生产冒烟测试需要可执行的 LibreOffice soffice。')
const server = spawn(process.execPath, ['src/server.mjs'], {
  cwd: backendRoot,
  env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', FOREST_QUALITY_DATA_DIR: dataDir, FOREST_QUALITY_OFFICE_BIN: officeBin, FOREST_QUALITY_MODEL_BASE_URL: '', FOREST_QUALITY_MODEL_API_KEY: '', FOREST_QUALITY_MODEL_NAME: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
})

function request(path, options = {}) {
  return fetch(`http://127.0.0.1:${port}${path}`, options).then(async (response) => {
    const body = await response.json()
    return { response, body }
  })
}

async function waitForHealth() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const result = await request('/api/health')
      if (result.response.ok) return
    } catch {}
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50))
  }
  throw new Error('服务未能启动')
}

async function upload(projectId, type, filename) {
  const form = new FormData()
  const file = new File([await import('node:fs/promises').then(({ readFile }) => readFile(join(fixtureRoot, filename)))], filename)
  form.append('file', file)
  const result = await request(`/api/projects/${projectId}/data-package/datasets/${type}`, { method: 'POST', body: form })
  assert.equal(result.response.status, 200, JSON.stringify(result.body))
  return result.body
}

async function uploadContent(projectId, type, filename, content) {
  const form = new FormData()
  form.append('file', new File([content], filename, { type: 'application/geo+json' }))
  const result = await request(`/api/projects/${projectId}/data-package/datasets/${type}`, { method: 'POST', body: form })
  assert.equal(result.response.status, 200, JSON.stringify(result.body))
  return result.body
}

async function uploadSupervisionEvidence(projectId, filename, content = '现场证据') {
  const form = new FormData()
  form.append('file', new File([content], filename, { type: 'image/jpeg' }))
  const result = await request(`/api/projects/${projectId}/agents/supervision/evidence/upload`, { method: 'POST', body: form })
  assert.equal(result.response.status, 200, JSON.stringify(result.body))
  return result.body
}

try {
  await waitForHealth()
  const ruleCatalog = await request('/api/rules')
  assert.equal(ruleCatalog.response.status, 200, JSON.stringify(ruleCatalog.body))
  assert.equal(ruleCatalog.body.sourceMode, 'backend')
  assert.equal(ruleCatalog.body.status, 'ACTIVE')
  assert.equal(ruleCatalog.body.version, 'FQ-DESIGN-RULES-2026.09.28')
  assert.ok(ruleCatalog.body.rules.length >= 8)
  assert.ok(ruleCatalog.body.sources.some((source) => /2025年第4号、2026年第8号和第9号/.test(source)))
  const versionedRuleCatalog = await request(`/api/rules/${encodeURIComponent(ruleCatalog.body.version)}`)
  assert.equal(versionedRuleCatalog.response.status, 200, JSON.stringify(versionedRuleCatalog.body))
  assert.equal(versionedRuleCatalog.body.id, ruleCatalog.body.id)
  const projectForm = JSON.parse(await import('node:fs/promises').then(({ readFile }) => readFile(join(fixtureRoot, '01_有效项目档案.json'), 'utf8')))
  delete projectForm.sourceMode
  const created = await request('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ form: projectForm, status: 'READY_FOR_DATA' }) })
  assert.equal(created.response.status, 201, JSON.stringify(created.body))
  const projectId = created.body.id

  const baselineVector = await upload(projectId, 'SMALL_CLASS_VECTOR', '04_小班矢量-正常样本.csv')
  const baselineVectorDataset = baselineVector.datasets.find((dataset) => dataset.type === 'SMALL_CLASS_VECTOR')
  assert.ok(!baselineVectorDataset.fieldMapping.missingRequiredFields.includes('aspect'))
  assert.ok(!baselineVectorDataset.fieldMapping.missingRequiredFields.includes('origin'))
  const vectorAliasVariants = [
    { aspect: 'PO_XAING', origin: 'QI_YAUN', ageGroup: 'LIN_ZU' },
    { aspect: 'PO_XIANG', origin: 'QI_YUAN', ageGroup: 'LING_ZU' },
  ]
  for (const [index, aliases] of vectorAliasVariants.entries()) {
    const headers = ['小班编号', '面积_ha', '地类代码', '林种代码', '树种组成', '郁闭度', '坡度_deg', '有害生物区', aliases.aspect, aliases.origin, aliases.ageGroup]
    const values = [`ALIAS-${index + 1}`, '2.5', '030', '11', '木荷6枫香4', '0.65', '16', '否', '东南', '天然', '中龄林']
    const aliasResult = await uploadContent(projectId, 'SMALL_CLASS_VECTOR', `field-alias-${index + 1}.csv`, `${headers.join(',')}\n${values.join(',')}`)
    const aliasDataset = aliasResult.datasets.find((dataset) => dataset.type === 'SMALL_CLASS_VECTOR')
    assert.equal(aliasDataset.status, 'QUALITY_REVIEW', JSON.stringify(aliasDataset))
    assert.deepEqual(aliasDataset.fieldMapping.missingRequiredFields, [])
    assert.equal(aliasDataset.fieldMapping.mapping[aliases.aspect], 'aspect')
    assert.equal(aliasDataset.fieldMapping.mapping[aliases.origin], 'origin')
    assert.equal(aliasDataset.fieldMapping.mapping[aliases.ageGroup], 'ageGroup')
  }
  const areaProject = await request('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ form: projectForm, status: 'READY_FOR_DATA' }) })
  assert.equal(areaProject.response.status, 201, JSON.stringify(areaProject.body))
  const areaDatasetPackage = await uploadContent(areaProject.body.id, 'SMALL_CLASS_VECTOR', 'square-meter-area.csv', [
    'XIAO_BAN,XBMJ,DLMC,LIN_ZHONG,YU_BI_DU,LING_ZU,PO_DU,YOU_SHI_SZ',
    'AREA-001,10000,乔木林地,公益林,0.67,2,13,310000',
    'AREA-002,20000,乔木林地,公益林,0.72,3,17,470000',
  ].join('\n'))
  const areaDataset = areaDatasetPackage.datasets.find((dataset) => dataset.type === 'SMALL_CLASS_VECTOR')
  assert.equal(areaDataset.status, 'QUALITY_REVIEW', JSON.stringify(areaDataset))
  assert.match(areaDataset.qualityReport.attributeAreaSummary, /45\.0000 亩（3\.0000 公顷）/)
  const areaParcels = await request(`/api/projects/${areaProject.body.id}/parcels`)
  assert.equal(areaParcels.response.status, 200, JSON.stringify(areaParcels.body))
  assert.equal(areaParcels.body.items[0].areaMu, '15')
  assert.equal(areaParcels.body.items[0].dominantSpecies, '杉木（310000）')

  const ambiguousAreaProject = await request('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ form: projectForm, status: 'READY_FOR_DATA' }) })
  assert.equal(ambiguousAreaProject.response.status, 201, JSON.stringify(ambiguousAreaProject.body))
  const ambiguousAreaPackage = await uploadContent(ambiguousAreaProject.body.id, 'SMALL_CLASS_VECTOR', 'ambiguous-area.csv', [
    '小班编号,area,地类代码,林种代码,郁闭度,龄组,坡度',
    'AREA-UNKNOWN-001,10,030,11,0.67,中龄林,13',
  ].join('\n'))
  const ambiguousAreaDataset = ambiguousAreaPackage.datasets.find((dataset) => dataset.type === 'SMALL_CLASS_VECTOR')
  assert.equal(ambiguousAreaDataset.status, 'NEEDS_MAPPING')
  assert.ok(ambiguousAreaDataset.fieldMapping.missingRequiredFields.includes('area'))
  assert.ok(ambiguousAreaDataset.notes.some((note) => /列名没有标明单位/.test(note)))
  const plotRows = [
    ['JL-001', '120.5', '030', '11', '马尾松6枫香4', '0.72', '中龄林', '18', '否'],
    ['JL-002', '86.4', '030', '11', '杉木5木荷5', '0.64', '幼龄林', '22', '否'],
    ['JL-003', '75.2', '030', '12', '松树8阔叶2', '0.58', '中龄林', '16', '否'],
  ]
  const smallClassGeoJson = JSON.stringify({ type: 'FeatureCollection', crs: { type: 'name', properties: { name: 'EPSG:4326' } }, features: plotRows.map((row, index) => ({ type: 'Feature', properties: { 小班编号: row[0], 面积_ha: row[1], 地类代码: row[2], 林种代码: row[3], 树种组成: row[4], 郁闭度: row[5], 龄组: row[6], 坡度_deg: row[7], 有害生物区: row[8] }, geometry: { type: 'Polygon', coordinates: [[[114 + index * 0.02, 28], [114.01 + index * 0.02, 28], [114.01 + index * 0.02, 28.01], [114 + index * 0.02, 28.01], [114 + index * 0.02, 28]]] } })) })
  await uploadContent(projectId, 'SMALL_CLASS_VECTOR', 'small-class.geojson', smallClassGeoJson)
  await upload(projectId, 'TASK_BOOK', '07_任务书-完整字段.md')
  const demPackage = await upload(projectId, 'DEM', '11_DEM-部分覆盖.md')
  await upload(projectId, 'SEEDLING_QUOTE', '13_概算价格来源.csv')
  const priceWithBreakdown = [
    '费用项,单位,工程量,单价_元,坡度系数,定额依据,价格来源,价格日期,人工费,材料费,机械费,管理费,利润,税金',
    '林地清理与整地,ha,920,1280,1.00,营造林定额表01,项目询价2026-Q3,2026-09-01,500000,400000,100000,80000,50000,47600',
    '抚育间伐,ha,920,3700,1.08,抚育间伐定额表03,项目询价2026-Q3,2026-09-01,1500000,1400000,300000,200000,100000,176320',
    '补植与幼树抚育,ha,240,2860,1.08,补植抚育定额表05,苗木询价2026-Q3,2026-09-01,300000,300000,50000,40000,20000,31312',
  ].join('\n')
  await uploadContent(projectId, 'SEEDLING_QUOTE', '概算价格依据-含六项拆分.csv', priceWithBreakdown)
  assert.equal(demPackage.demJob.status, 'READY')

  const acknowledged = await request(`/api/projects/${projectId}/data-package/acknowledge`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '验收人员' }) })
  assert.equal(acknowledged.response.status, 200, JSON.stringify(acknowledged.body))
  const confirmed = await request(`/api/projects/${projectId}/data-package/confirm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '验收人员' }) })
  assert.equal(confirmed.response.status, 200, JSON.stringify(confirmed.body))
  assert.equal(confirmed.body.status, 'READY_FOR_DESIGN')
  const supplementalPriceBasis = await uploadContent(projectId, 'SEEDLING_QUOTE', '概算价格依据-确认后补传.csv', priceWithBreakdown)
  assert.equal(supplementalPriceBasis.status, 'READY_FOR_DESIGN', JSON.stringify(supplementalPriceBasis))
  assert.equal(supplementalPriceBasis.datasets.find((dataset) => dataset.type === 'SEEDLING_QUOTE').fileName, '概算价格依据-确认后补传.csv')
  const lockedUploadForm = new FormData()
  lockedUploadForm.append('file', new File(['重新上传测试'], '任务书-覆盖测试.md'))
  const lockedUpload = await request(`/api/projects/${projectId}/data-package/datasets/TASK_BOOK`, { method: 'POST', body: lockedUploadForm })
  assert.equal(lockedUpload.response.status, 409, JSON.stringify(lockedUpload.body))
  assert.equal(lockedUpload.body.error.code, 'DATA_PACKAGE_VERSION_LOCKED')

  const blockedQualityProject = await request('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ form: projectForm, status: 'READY_FOR_DATA' }) })
  assert.equal(blockedQualityProject.response.status, 201, JSON.stringify(blockedQualityProject.body))
  await upload(blockedQualityProject.body.id, 'SMALL_CLASS_VECTOR', '04_小班矢量-正常样本.csv')
  await upload(blockedQualityProject.body.id, 'TASK_BOOK', '08_任务书-缺字段.md')
  await upload(blockedQualityProject.body.id, 'DEM', '11_DEM-部分覆盖.md')
  const blockedQualityAcknowledged = await request(`/api/projects/${blockedQualityProject.body.id}/data-package/acknowledge`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '验收人员' }) })
  assert.equal(blockedQualityAcknowledged.response.status, 200, JSON.stringify(blockedQualityAcknowledged.body))
  const blockedQualityConfirm = await request(`/api/projects/${blockedQualityProject.body.id}/data-package/confirm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '验收人员' }) })
  assert.equal(blockedQualityConfirm.response.status, 409, JSON.stringify(blockedQualityConfirm.body))
  assert.equal(blockedQualityConfirm.body.error.code, 'DATASET_QUALITY_BLOCKED')

  const optionalDemProject = await request('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ form: projectForm, status: 'READY_FOR_DATA' }) })
  assert.equal(optionalDemProject.response.status, 201, JSON.stringify(optionalDemProject.body))
  await upload(optionalDemProject.body.id, 'SMALL_CLASS_VECTOR', '04_小班矢量-正常样本.csv')
  await upload(optionalDemProject.body.id, 'TASK_BOOK', '07_任务书-完整字段.md')
  const optionalDemPackage = await request(`/api/projects/${optionalDemProject.body.id}/data-package`)
  const optionalDemDataset = optionalDemPackage.body.datasets.find((dataset) => dataset.type === 'DEM')
  assert.equal(optionalDemDataset.required, false)
  assert.equal(optionalDemDataset.status, 'OPTIONAL_NOT_PROVIDED')
  const optionalDemAcknowledged = await request(`/api/projects/${optionalDemProject.body.id}/data-package/acknowledge`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '验收人员' }) })
  assert.equal(optionalDemAcknowledged.response.status, 200, JSON.stringify(optionalDemAcknowledged.body))
  const optionalDemConfirmed = await request(`/api/projects/${optionalDemProject.body.id}/data-package/confirm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '验收人员' }) })
  assert.equal(optionalDemConfirmed.response.status, 200, JSON.stringify(optionalDemConfirmed.body))
  assert.equal(optionalDemConfirmed.body.status, 'READY_FOR_DESIGN')
  const optionalDemDiagnosis = await request(`/api/projects/${optionalDemProject.body.id}/agents/diagnosis/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '诊断服务' }) })
  assert.equal(optionalDemDiagnosis.response.status, 201, JSON.stringify(optionalDemDiagnosis.body))
  assert.ok(optionalDemDiagnosis.body.record.plots.every((plot) => plot.demCoverage === 'NONE' && !plot.issues.some((issue) => /DEM/.test(issue))))
  const optionalDemDesign = await request(`/api/projects/${optionalDemProject.body.id}/workflow/design/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '设计服务' }) })
  assert.equal(optionalDemDesign.response.status, 201, JSON.stringify(optionalDemDesign.body))
  assert.equal(optionalDemDesign.body.designDecision.gateChecks.find((check) => check.key === 'dem-status').status, 'PASS')
  assert.ok(!optionalDemDesign.body.designDecision.pendingConfirmations.includes('上传并解析 DEM 原文件'))

  const optionalSpeciesForm = { ...projectForm, constructionLocation: '江西省南昌市安义县青岭演示林场' }
  const optionalSpeciesProject = await request('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ form: optionalSpeciesForm, status: 'READY_FOR_DATA' }) })
  assert.equal(optionalSpeciesProject.response.status, 201, JSON.stringify(optionalSpeciesProject.body))
  const optionalSpeciesVector = await uploadContent(optionalSpeciesProject.body.id, 'SMALL_CLASS_VECTOR', 'optional-species-fields.csv', [
    '小班编号,面积_ha,地类代码,林种代码,优势树种代码,郁闭度,龄组,坡度_deg',
    'OPT-001,12.5,030,11,310000,0.68,中龄林,12',
  ].join('\n'))
  const optionalSpeciesDataset = optionalSpeciesVector.datasets.find((dataset) => dataset.type === 'SMALL_CLASS_VECTOR')
  assert.equal(optionalSpeciesDataset.status, 'QUALITY_REVIEW', JSON.stringify(optionalSpeciesDataset))
  assert.deepEqual(optionalSpeciesDataset.fieldMapping.missingRequiredFields, [])
  await upload(optionalSpeciesProject.body.id, 'TASK_BOOK', '07_任务书-完整字段.md')
  const optionalSpeciesAcknowledged = await request(`/api/projects/${optionalSpeciesProject.body.id}/data-package/acknowledge`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '验收人员' }) })
  assert.equal(optionalSpeciesAcknowledged.response.status, 200, JSON.stringify(optionalSpeciesAcknowledged.body))
  const optionalSpeciesConfirmed = await request(`/api/projects/${optionalSpeciesProject.body.id}/data-package/confirm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '验收人员' }) })
  assert.equal(optionalSpeciesConfirmed.response.status, 200, JSON.stringify(optionalSpeciesConfirmed.body))
  const optionalSpeciesDiagnosis = await request(`/api/projects/${optionalSpeciesProject.body.id}/agents/diagnosis/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '诊断服务' }) })
  assert.equal(optionalSpeciesDiagnosis.response.status, 201, JSON.stringify(optionalSpeciesDiagnosis.body))
  assert.deepEqual(optionalSpeciesDiagnosis.body.record.plots[0].missingFields, [])
  assert.ok(!optionalSpeciesDiagnosis.body.record.plots[0].issues.some((issue) => /树种组成|有害生物区/.test(issue)))
  const optionalSpeciesDesign = await request(`/api/projects/${optionalSpeciesProject.body.id}/workflow/design/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '设计服务' }) })
  assert.equal(optionalSpeciesDesign.response.status, 201, JSON.stringify(optionalSpeciesDesign.body))
  assert.equal(optionalSpeciesDesign.body.designDecision.gateChecks.find((check) => check.key === 'field-completeness').status, 'PASS')
  assert.equal(optionalSpeciesDesign.body.designDecision.gateChecks.find((check) => check.key === 'pest-rule').status, 'PASS')
  const optionalSpeciesComposition = optionalSpeciesDesign.body.designDecision.speciesCandidates[0].composition
  assert.match(optionalSpeciesComposition, /树种组合参考优势树种：杉木（310000）/)
  assert.match(optionalSpeciesComposition, /不推算树种比例/)
  assert.equal((optionalSpeciesComposition.match(/杉木/g) || []).length, 1)
  assert.equal(optionalSpeciesDesign.body.designDecision.smallClassPlans[0].speciesComposition, '杉木（310000）')
  assert.equal(optionalSpeciesDesign.body.designDecision.smallClassPlans[0].speciesCompositionSource, 'dominantSpecies')
  const optionalSpeciesParcels = await request(`/api/projects/${optionalSpeciesProject.body.id}/parcels`)
  assert.equal(optionalSpeciesParcels.body.items[0].speciesComposition, '杉木（310000）')
  assert.equal(optionalSpeciesParcels.body.items[0].speciesCompositionSource, 'dominantSpecies')
  assert.equal(optionalSpeciesParcels.body.items[0].dominantSpecies, '杉木（310000）')
  assert.equal(optionalSpeciesParcels.body.items[0].gate.pass, true)
  const optionalSpeciesPestCheck = optionalSpeciesParcels.body.items[0].gate.checks.find((check) => check.key === 'pestZone')
  assert.equal(optionalSpeciesPestCheck.pass, true)
  assert.match(optionalSpeciesPestCheck.result, /安义县.*2025年第4号/)
  assert.equal(optionalSpeciesPestCheck.sourceUrl, 'https://www.forestry.gov.cn/c/www/gkzfwj/612545.jhtml')

  const pineRiskProject = await request('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ form: optionalSpeciesForm, status: 'READY_FOR_DATA' }) })
  assert.equal(pineRiskProject.response.status, 201, JSON.stringify(pineRiskProject.body))
  await uploadContent(pineRiskProject.body.id, 'SMALL_CLASS_VECTOR', 'dominant-species-pine.csv', [
    '小班编号,面积_ha,地类代码,林种代码,优势树种代码,郁闭度,龄组,坡度_deg',
    'PINE-001,12.5,030,11,210000,0.68,中龄林,12',
  ].join('\n'))
  const pineRiskParcels = await request(`/api/projects/${pineRiskProject.body.id}/parcels`)
  const pineRiskCheck = pineRiskParcels.body.items[0].gate.checks.find((check) => check.key === 'pestZone')
  assert.equal(pineRiskCheck.pass, false)
  assert.match(pineRiskCheck.result, /树种识别依据：马尾松（210000）/)
  assert.equal(pineRiskCheck.sourceUrl, 'https://www.forestry.gov.cn/c/www/gkzfwj/612545.jhtml')

  const revokedPestProjectForm = { ...projectForm, constructionLocation: '江西省九江市共青城市' }
  const revokedPestProject = await request('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ form: revokedPestProjectForm, status: 'READY_FOR_DATA' }) })
  assert.equal(revokedPestProject.response.status, 201, JSON.stringify(revokedPestProject.body))
  await uploadContent(revokedPestProject.body.id, 'SMALL_CLASS_VECTOR', 'revoked-zone-pine.csv', [
    '小班编号,面积_ha,地类代码,林种代码,优势树种代码,郁闭度,龄组,坡度_deg',
    'REVOKED-PINE-001,12.5,030,11,210000,0.68,中龄林,12',
  ].join('\n'))
  const revokedPestParcels = await request(`/api/projects/${revokedPestProject.body.id}/parcels`)
  const revokedPestCheck = revokedPestParcels.body.items[0].gate.checks.find((check) => check.key === 'pestZone')
  assert.equal(revokedPestCheck.pass, true)
  assert.match(revokedPestCheck.result, /依据国家林草局公告2026年第8号撤销疫区/)
  assert.equal(revokedPestCheck.sourceUrl, 'https://www.forestry.gov.cn/lyj/1/gsgg/20260817/684773.html')

  const pestReviewProject = await request('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ form: projectForm, status: 'READY_FOR_DATA' }) })
  assert.equal(pestReviewProject.response.status, 201, JSON.stringify(pestReviewProject.body))
  await uploadContent(pestReviewProject.body.id, 'SMALL_CLASS_VECTOR', 'pest-review.csv', [
    '小班编号,面积_ha,地类代码,林种代码,树种组成,郁闭度,龄组,坡度_deg',
    'REVIEW-001,12.5,030,11,马尾松6阔叶4,0.68,中龄林,12',
  ].join('\n'))
  await upload(pestReviewProject.body.id, 'TASK_BOOK', '07_任务书-完整字段.md')
  const pestReviewAcknowledged = await request(`/api/projects/${pestReviewProject.body.id}/data-package/acknowledge`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '验收人员' }) })
  assert.equal(pestReviewAcknowledged.response.status, 200, JSON.stringify(pestReviewAcknowledged.body))
  const pestReviewConfirmed = await request(`/api/projects/${pestReviewProject.body.id}/data-package/confirm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '验收人员' }) })
  assert.equal(pestReviewConfirmed.response.status, 200, JSON.stringify(pestReviewConfirmed.body))
  const pestReviewDiagnosis = await request(`/api/projects/${pestReviewProject.body.id}/agents/diagnosis/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '诊断服务' }) })
  assert.equal(pestReviewDiagnosis.response.status, 201, JSON.stringify(pestReviewDiagnosis.body))
  assert.ok(pestReviewDiagnosis.body.record.plots[0].tags.includes('有害生物信息待核实'))
  const pestReviewDesign = await request(`/api/projects/${pestReviewProject.body.id}/workflow/design/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '设计服务' }) })
  assert.equal(pestReviewDesign.response.status, 201, JSON.stringify(pestReviewDesign.body))
  assert.equal(pestReviewDesign.body.designDecision.gateChecks.find((check) => check.key === 'pest-rule').status, 'WARNING')
  assert.equal(pestReviewDesign.body.designDecision.status, 'DRAFT')

  const pestConstraintProject = await request('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ form: projectForm, status: 'READY_FOR_DATA' }) })
  assert.equal(pestConstraintProject.response.status, 201, JSON.stringify(pestConstraintProject.body))
  await uploadContent(pestConstraintProject.body.id, 'SMALL_CLASS_VECTOR', 'pest-constraint.csv', [
    '小班编号,面积_ha,地类代码,林种代码,优势树种代码,郁闭度,龄组,坡度_deg,有害生物区',
    'PEST-001,12.5,030,11,210000,0.68,中龄林,12,是',
  ].join('\n'))
  await upload(pestConstraintProject.body.id, 'TASK_BOOK', '07_任务书-完整字段.md')
  const pestConstraintAcknowledged = await request(`/api/projects/${pestConstraintProject.body.id}/data-package/acknowledge`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '验收人员' }) })
  assert.equal(pestConstraintAcknowledged.response.status, 200, JSON.stringify(pestConstraintAcknowledged.body))
  const pestConstraintConfirmed = await request(`/api/projects/${pestConstraintProject.body.id}/data-package/confirm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '验收人员' }) })
  assert.equal(pestConstraintConfirmed.response.status, 200, JSON.stringify(pestConstraintConfirmed.body))
  const pestConstraintDesign = await request(`/api/projects/${pestConstraintProject.body.id}/workflow/design/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '设计服务' }) })
  assert.equal(pestConstraintDesign.response.status, 201, JSON.stringify(pestConstraintDesign.body))
  assert.equal(pestConstraintDesign.body.designDecision.gateChecks.find((check) => check.key === 'pest-rule').status, 'BLOCKED')
  assert.equal(pestConstraintDesign.body.designDecision.status, 'BLOCKED')

  const diagnosisGenerated = await request(`/api/projects/${projectId}/agents/diagnosis/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '诊断服务' }) })
  assert.equal(diagnosisGenerated.response.status, 201, JSON.stringify(diagnosisGenerated.body))
  assert.equal(diagnosisGenerated.body.record.plots.length, 3)
  assert.equal(diagnosisGenerated.body.record.sourceMode, 'backend')
  assert.equal(diagnosisGenerated.body.record.ruleCatalogId, ruleCatalog.body.id)
  assert.ok(diagnosisGenerated.body.record.ruleRefs.includes('data-package-confirmed'))
  const diagnosisConfirmed = await request(`/api/projects/${projectId}/agents/diagnosis/confirm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '诊断负责人', selectedSmallClassIds: diagnosisGenerated.body.record.plots.map((plot) => plot.smallClassId) }) })
  assert.equal(diagnosisConfirmed.response.status, 200, JSON.stringify(diagnosisConfirmed.body))
  const diagnosisTransferred = await request(`/api/projects/${projectId}/agents/diagnosis/transfer`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '系统用户' }) })
  assert.equal(diagnosisTransferred.response.status, 200, JSON.stringify(diagnosisTransferred.body))
  assert.equal(diagnosisTransferred.body.record.status, 'TRANSFERRED')
  assert.equal(diagnosisTransferred.body.record.selectedSmallClassIds.length, 3)
  const diagnosisSnapshot = await request(`/api/projects/${projectId}/agents/diagnosis`)
  assert.equal(diagnosisSnapshot.body.record.status, 'TRANSFERRED')
  assert.ok(diagnosisSnapshot.body.auditEvents.length >= 3)
  const capabilities = await request('/api/capabilities')
  assert.equal(capabilities.response.status, 200, JSON.stringify(capabilities.body))
  const sameOriginHealth = await fetch(`http://127.0.0.1:${port}/api/health`, { headers: { Origin: `http://127.0.0.1:${port}` } })
  assert.equal(sameOriginHealth.headers.get('access-control-allow-origin'), `http://127.0.0.1:${port}`)
  const foreignOriginHealth = await fetch(`http://127.0.0.1:${port}/api/health`, { headers: { Origin: 'https://untrusted.example' } })
  assert.equal(foreignOriginHealth.headers.get('access-control-allow-origin'), null)
  assert.equal(capabilities.body.rules.status, 'READY')
  assert.equal(capabilities.body.rules.catalogId, ruleCatalog.body.id)
  assert.equal(capabilities.body.rules.ruleCount, ruleCatalog.body.rules.length)
  assert.ok(['PARTIAL', 'READY'].includes(capabilities.body.gis.status))
  assert.ok(capabilities.body.gis.nativeFormats.includes('GeoJSON'))
  assert.equal(capabilities.body.model.status, 'NOT_CONFIGURED')
  assert.equal(capabilities.body.office.status, 'READY')
  const blockedModelReview = await request(`/api/projects/${projectId}/agents/diagnosis/model-review`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '模型复核服务' }) })
  assert.equal(blockedModelReview.response.status, 503, JSON.stringify(blockedModelReview.body))
  assert.equal(blockedModelReview.body.error.code, 'MODEL_SERVICE_NOT_CONFIGURED')
  const blockedModelSnapshot = await request(`/api/projects/${projectId}/agents/diagnosis`)
  assert.equal(blockedModelSnapshot.body.modelReview, undefined)

  const generated = await request(`/api/projects/${projectId}/workflow/design/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '规则服务' }) })
  assert.equal(generated.response.status, 201, JSON.stringify(generated.body))
  assert.equal(generated.body.designDecision.sourceMode, 'backend')
  assert.equal(generated.body.designDecision.ruleVersion, 'FQ-DESIGN-RULES-2026.09.28')
  assert.equal(generated.body.designDecision.ruleCatalogId, ruleCatalog.body.id)
  assert.ok(generated.body.designDecision.ruleRefs.includes('data-package-confirmed'))
  assert.equal(generated.body.designDecision.calculationRules.publicForestThinningRate, 0.15)
  assert.equal(generated.body.designDecision.calculationRules.commercialForestThinningRate, 0.2)
  assert.equal(generated.body.designDecision.calculationRules.targetClosure, 0.7)
  assert.equal(generated.body.designDecision.calculationRules.residualMassPerHarvestVolume, 0.1)
  assert.equal(generated.body.designDecision.calculationRules.confirmed, false)
  assert.ok(generated.body.designDecision.pendingConfirmations.includes('确认计算规则：公益林15%、商品林20%、目标郁闭度0.70、采伐剩余物按0.10吨/立方米折算'))
  assert.equal(generated.body.designDecision.speciesCandidates.length, 1)
  assert.equal(generated.body.designDecision.smallClassPlans.length, diagnosisTransferred.body.record.selectedSmallClassIds.length)
  assert.match(generated.body.designDecision.parameters.find((parameter) => parameter.key === 'operation-area').value, /亩（.*公顷）/)
  assert.equal(generated.body.designDecision.parameters.find((parameter) => parameter.key === 'operation-intensity').value, '待补充每公顷平均株数')
  assert.ok(generated.body.designDecision.pendingConfirmations.includes('核定各小班具体措施、作业强度及目标指标'))
  assert.equal(generated.body.designDecision.gateChecks.find((check) => check.key === 'project-area').status, 'WARNING')
  assert.ok(generated.body.designDecision.pendingConfirmations.some((item) => item.includes('小班矢量面积差异')))
  assert.equal(generated.body.designDecision.gateChecks.find((check) => check.key === 'dem-status').status, 'WARNING')
  assert.equal(generated.body.designDecision.diagnosisId, diagnosisTransferred.body.record.id)
  assert.equal(generated.body.designDecision.diagnosisVersion, diagnosisTransferred.body.record.version)
  assert.deepEqual(generated.body.designDecision.selectedSmallClassIds, diagnosisTransferred.body.record.selectedSmallClassIds)

  const candidateId = generated.body.designDecision.speciesCandidates[0].id
  const selected = await request(`/api/projects/${projectId}/workflow/design/select`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ candidateId, actor: '设计人员' }) })
  assert.equal(selected.response.status, 200, JSON.stringify(selected.body))
  const submitted = await request(`/api/projects/${projectId}/workflow/design/submit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '设计人员' }) })
  assert.equal(submitted.response.status, 200, JSON.stringify(submitted.body))
  const confirmedRules = await request(`/api/projects/${projectId}/workflow/design/confirm-rules`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '技术负责人' }) })
  assert.equal(confirmedRules.response.status, 200, JSON.stringify(confirmedRules.body))
  assert.equal(confirmedRules.body.designDecision.calculationRules.confirmed, true)
  assert.equal(confirmedRules.body.designDecision.calculationRules.confirmedBy, '技术负责人')
  assert.ok(!confirmedRules.body.designDecision.pendingConfirmations.includes('确认计算规则：公益林15%、商品林20%、目标郁闭度0.70、采伐剩余物按0.10吨/立方米折算'))
  const confirmedDesign = await request(`/api/projects/${projectId}/workflow/design/confirm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '技术负责人' }) })
  assert.equal(confirmedDesign.response.status, 200, JSON.stringify(confirmedDesign.body))

  const workflow = await request(`/api/projects/${projectId}/workflow`)
  assert.equal(workflow.response.status, 200, JSON.stringify(workflow.body))
  assert.equal(workflow.body.designDecision.status, 'CONFIRMED')
  assert.equal(workflow.body.budget.status, 'DRAFT')
  await uploadContent(projectId, 'SEEDLING_QUOTE', '概算价格依据-拆分不平.csv', priceWithBreakdown.replace('47600', '47601'))
  const mismatchedBudget = await request(`/api/projects/${projectId}/workflow/budget/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '概算服务' }) })
  assert.equal(mismatchedBudget.response.status, 422, JSON.stringify(mismatchedBudget.body))
  assert.equal(mismatchedBudget.body.error.code, 'BUDGET_COST_BREAKDOWN_MISMATCH')
  const priceCsvPath = join(dataDir, 'price-with-breakdown.csv')
  const priceXlsxPath = join(dataDir, 'price-with-breakdown.xlsx')
  await writeFile(priceCsvPath, priceWithBreakdown)
  await execFileAsync(officeBin, ['--headless', '--convert-to', 'xlsx', '--outdir', dataDir, priceCsvPath])
  assert.ok(existsSync(priceXlsxPath))
  const workbookForm = new FormData()
  workbookForm.append('file', new File([await readFile(priceXlsxPath)], '概算价格依据-真实Excel.xlsx'))
  const uploadedWorkbook = await request(`/api/projects/${projectId}/data-package/datasets/SEEDLING_QUOTE`, { method: 'POST', body: workbookForm })
  assert.equal(uploadedWorkbook.response.status, 200, JSON.stringify(uploadedWorkbook.body))
  const workbookDataset = uploadedWorkbook.body.datasets.find((dataset) => dataset.type === 'SEEDLING_QUOTE')
  assert.equal(workbookDataset.qualityReport.featureCount, '3 条价格依据')
  assert.equal(workbookDataset.notes[0], '已使用 LibreOffice 读取工作簿活动表。')
  const generatedBudget = await request(`/api/projects/${projectId}/workflow/budget/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '概算服务' }) })
  assert.equal(generatedBudget.response.status, 201, JSON.stringify(generatedBudget.body))
  assert.equal(generatedBudget.body.budget.lineItems.length, 3)
  assert.equal(generatedBudget.body.budget.sourceMode, 'backend')
  assert.notEqual(generatedBudget.body.budget.costBreakdown.labor, '未拆分')
  const submittedBudget = await request(`/api/projects/${projectId}/workflow/budget/submit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '概算人员' }) })
  assert.equal(submittedBudget.response.status, 200, JSON.stringify(submittedBudget.body))
  const confirmedBudget = await request(`/api/projects/${projectId}/workflow/budget/confirm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '概算负责人' }) })
  assert.equal(confirmedBudget.response.status, 200, JSON.stringify(confirmedBudget.body))
  assert.equal(confirmedBudget.body.budget.status, 'CONFIRMED')

  const generatedDeliverables = await request(`/api/projects/${projectId}/workflow/deliverables/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '成果服务' }) })
  assert.equal(generatedDeliverables.response.status, 201, JSON.stringify(generatedDeliverables.body))
  assert.equal(generatedDeliverables.body.deliverables.sourceMode, 'backend')
  assert.equal(generatedDeliverables.body.deliverables.artifacts.find((artifact) => artifact.key === 'SPATIAL_GEOJSON').status, 'READY')
  const designDocxArtifact = generatedDeliverables.body.deliverables.artifacts.find((artifact) => artifact.key === 'DESIGN_DOCX')
  const designPdfArtifact = generatedDeliverables.body.deliverables.artifacts.find((artifact) => artifact.key === 'DESIGN_PDF')
  const budgetXlsxArtifact = generatedDeliverables.body.deliverables.artifacts.find((artifact) => artifact.key === 'BUDGET_XLSX')
  assert.equal(designDocxArtifact.status, 'READY', JSON.stringify(designDocxArtifact))
  assert.equal(designPdfArtifact.status, 'READY', JSON.stringify(designPdfArtifact))
  assert.equal(budgetXlsxArtifact.status, 'READY', JSON.stringify(budgetXlsxArtifact))
  for (const officeArtifact of [designDocxArtifact, designPdfArtifact, budgetXlsxArtifact]) {
    const officeDownload = await fetch(`http://127.0.0.1:${port}${officeArtifact.downloadPath}`)
    assert.equal(officeDownload.status, 200)
    const expectedContentType = officeArtifact.key === 'DESIGN_DOCX'
      ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      : officeArtifact.key === 'DESIGN_PDF' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    assert.equal(officeDownload.headers.get('content-type'), expectedContentType)
    const officeBytes = new Uint8Array(await officeDownload.arrayBuffer())
    assert.deepEqual(Array.from(officeBytes.slice(0, 2)), officeArtifact.key === 'DESIGN_PDF' ? [0x25, 0x50] : [0x50, 0x4b])
  }
  const designArtifact = generatedDeliverables.body.deliverables.artifacts.find((artifact) => artifact.key === 'DESIGN_MARKDOWN')
  const downloadedDesign = await fetch(`http://127.0.0.1:${port}${designArtifact.downloadPath}`)
  assert.equal(downloadedDesign.status, 200)
  const originalDesignContent = await downloadedDesign.text()
  assert.match(originalDesignContent, /经营方案与作业设计/)
  assert.match(originalDesignContent, /附录 A 小班作业设计明细表/)
  assert.match(originalDesignContent, /六项费用拆分/)
  assert.ok(originalDesignContent.length > 8000, `生产版报告正文长度不足：${originalDesignContent.length}`)
  const editedDesignContent = `${originalDesignContent}\n\n## 人工校核说明\n\n已在全屏文书预览中完成编辑并自动保存。\n`
  const savedPreview = await request(`/api/projects/${projectId}/workflow/deliverables/preview`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: editedDesignContent, actor: '文书编辑人员' }) })
  assert.equal(savedPreview.response.status, 200, JSON.stringify(savedPreview.body))
  assert.equal(savedPreview.body.deliverables.status, 'NEEDS_CHECK')
  assert.equal(savedPreview.body.deliverables.documentPreview.content, editedDesignContent)
  assert.equal(savedPreview.body.deliverables.artifacts.find((artifact) => artifact.key === 'DESIGN_PDF')?.status, 'READY')
  const previewWorkflow = await request(`/api/projects/${projectId}/workflow`)
  assert.equal(previewWorkflow.body.deliverables.documentPreview.content, editedDesignContent)
  const redownloadedDesign = await fetch(`http://127.0.0.1:${port}${designArtifact.downloadPath}`)
  assert.equal(redownloadedDesign.status, 200)
  assert.match(await redownloadedDesign.text(), /已在全屏文书预览中完成编辑并自动保存/)
  const checkedDeliverables = await request(`/api/projects/${projectId}/workflow/deliverables/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '成果检查服务' }) })
  assert.equal(checkedDeliverables.response.status, 200, JSON.stringify(checkedDeliverables.body))
  assert.equal(checkedDeliverables.body.deliverables.status, 'READY_FOR_REVIEW')
  const submittedDeliverables = await request(`/api/projects/${projectId}/workflow/deliverables/submit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '成果负责人' }) })
  assert.equal(submittedDeliverables.response.status, 200, JSON.stringify(submittedDeliverables.body))
  assert.equal(submittedDeliverables.body.deliverables.status, 'SUBMITTED')
  const reviewDraftSnapshot = await request(`/api/projects/${projectId}/workflow`)
  assert.equal(reviewDraftSnapshot.response.status, 200, JSON.stringify(reviewDraftSnapshot.body))
  assert.equal(reviewDraftSnapshot.body.review.status, 'DRAFT')
  assert.equal(reviewDraftSnapshot.body.review.deliverableVersion, submittedDeliverables.body.deliverables.version)
  assert.ok(reviewDraftSnapshot.body.review.checklist.every((check) => check.sourceMode === 'backend'))
  const openedReview = await request(`/api/projects/${projectId}/workflow/review/open`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reviewer: '技术评审人', actor: '技术评审人' }) })
  assert.equal(openedReview.response.status, 200, JSON.stringify(openedReview.body))
  assert.equal(openedReview.body.review.status, 'IN_REVIEW')
  const returnedReview = await request(`/api/projects/${projectId}/workflow/review/return`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ comment: '请补充现场实施与成果图件的对应说明。', reviewer: '技术评审人' }) })
  assert.equal(returnedReview.response.status, 200, JSON.stringify(returnedReview.body))
  assert.equal(returnedReview.body.review.status, 'RETURNED')
  const reviewIssue = returnedReview.body.review.issues.find((issue) => issue.status === 'OPEN')
  assert.ok(reviewIssue)
  const modifyingReview = await request(`/api/projects/${projectId}/workflow/review/modify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '设计负责人' }) })
  assert.equal(modifyingReview.response.status, 200, JSON.stringify(modifyingReview.body))
  assert.equal(modifyingReview.body.review.status, 'MODIFYING')
  const resolvedReview = await request(`/api/projects/${projectId}/workflow/review/issue/resolve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ issueId: reviewIssue.id, response: '已补充现场实施与成果图件的对应说明，并在成果说明书中留痕。', actor: '设计负责人' }) })
  assert.equal(resolvedReview.response.status, 200, JSON.stringify(resolvedReview.body))
  assert.equal(resolvedReview.body.review.issues.find((issue) => issue.id === reviewIssue.id).status, 'RESOLVED')
  const resubmittedReview = await request(`/api/projects/${projectId}/workflow/review/resubmit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '设计负责人' }) })
  assert.equal(resubmittedReview.response.status, 200, JSON.stringify(resubmittedReview.body))
  assert.equal(resubmittedReview.body.review.status, 'IN_REVIEW')
  const approvedReview = await request(`/api/projects/${projectId}/workflow/review/approve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ signer: '持证负责人', actor: '持证负责人' }) })
  assert.equal(approvedReview.response.status, 200, JSON.stringify(approvedReview.body))
  assert.equal(approvedReview.body.review.status, 'APPROVED')

  const cycleBaseline = await request(`/api/projects/${projectId}/agents/cycle/baseline`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '项目经理' }) })
  assert.equal(cycleBaseline.response.status, 201, JSON.stringify(cycleBaseline.body))
  assert.equal(cycleBaseline.body.record.status, 'BASELINE_PENDING')
  assert.equal(cycleBaseline.body.record.milestones.length, 4)
  const blockedBeforeBaselineConfirmation = await request(`/api/projects/${projectId}/agents/cycle/milestone/complete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '项目经理' }) })
  assert.equal(blockedBeforeBaselineConfirmation.response.status, 409, JSON.stringify(blockedBeforeBaselineConfirmation.body))
  assert.equal(blockedBeforeBaselineConfirmation.body.error.code, 'CYCLE_BASELINE_NOT_CONFIRMED')
  const confirmedCycleBaseline = await request(`/api/projects/${projectId}/agents/cycle/baseline/confirm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '项目经理' }) })
  assert.equal(confirmedCycleBaseline.response.status, 200, JSON.stringify(confirmedCycleBaseline.body))
  assert.equal(confirmedCycleBaseline.body.record.status, 'BASELINED')
  assert.equal(confirmedCycleBaseline.body.record.confirmedBy, '项目经理')
  const pendingCycleChange = await request(`/api/projects/${projectId}/agents/cycle/change`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ summary: '调整实施时间', impact: '需要同步现场组织和验收安排。', actor: '项目经理' }) })
  assert.equal(pendingCycleChange.response.status, 200, JSON.stringify(pendingCycleChange.body))
  const pendingChangeId = pendingCycleChange.body.record.changes.at(-1).id
  assert.equal(pendingCycleChange.body.record.changes.at(-1).status, 'PENDING')
  const confirmedCycleChange = await request(`/api/projects/${projectId}/agents/cycle/change/confirm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ changeId: pendingChangeId, actor: '项目经理' }) })
  assert.equal(confirmedCycleChange.response.status, 200, JSON.stringify(confirmedCycleChange.body))
  assert.equal(confirmedCycleChange.body.record.changes.at(-1).status, 'CONFIRMED')
  assert.equal(confirmedCycleChange.body.record.changes.at(-1).confirmedBy, '项目经理')
  for (let index = 0; index < 4; index += 1) {
    const completedMilestone = await request(`/api/projects/${projectId}/agents/cycle/milestone/complete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '项目经理' }) })
    assert.equal(completedMilestone.response.status, 200, JSON.stringify(completedMilestone.body))
  }
  const cycleAcceptance = await request(`/api/projects/${projectId}/agents/cycle/acceptance`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '验收负责人' }) })
  assert.equal(cycleAcceptance.response.status, 200, JSON.stringify(cycleAcceptance.body))
  assert.equal(cycleAcceptance.body.record.acceptanceComplete, true)
  const completedCycle = await request(`/api/projects/${projectId}/agents/cycle/complete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '项目经理' }) })
  assert.equal(completedCycle.response.status, 200, JSON.stringify(completedCycle.body))
  assert.equal(completedCycle.body.record.status, 'COMPLETED')
  const cycleSnapshot = await request(`/api/projects/${projectId}/agents/cycle`)
  assert.equal(cycleSnapshot.body.record.status, 'COMPLETED')
  assert.ok(cycleSnapshot.body.auditEvents.length >= 6)

  const supervisionPlan = await request(`/api/projects/${projectId}/agents/supervision/plan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '监管负责人' }) })
  assert.equal(supervisionPlan.response.status, 201, JSON.stringify(supervisionPlan.body))
  assert.equal(supervisionPlan.body.record.status, 'PLAN_READY')
  assert.deepEqual(supervisionPlan.body.record.plannedSmallClassIds, ['JL-001', 'JL-002', 'JL-003'])
  const incompleteInspection = await request(`/api/projects/${projectId}/agents/supervision/inspection`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ smallClassId: 'JL-001', actor: '现场检查人员', designMatch: 'MATCHED' }) })
  assert.equal(incompleteInspection.response.status, 200, JSON.stringify(incompleteInspection.body))
  assert.equal(incompleteInspection.body.record.status, 'EVIDENCE_PENDING')
  assert.ok(incompleteInspection.body.record.missingEvidence.includes('现场照片'))
  const evidence = await uploadSupervisionEvidence(projectId, 'JL-001-before-after.jpg')
  assert.equal(evidence.files.length, 1)
  const completeInspection = await request(`/api/projects/${projectId}/agents/supervision/inspection`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ smallClassId: 'JL-001', inspectionDate: '2026-09-10', location: '示范市青岭演示林场 JL-001', beforeClosure: 0.72, afterClosure: 0.65, beforeTreeCount: 1680, afterTreeCount: 1180, designMatch: 'MATCHED', photoFileIds: [evidence.files[0].id], actor: '现场检查人员' }) })
  assert.equal(completeInspection.response.status, 200, JSON.stringify(completeInspection.body))
  assert.equal(completeInspection.body.record.status, 'READY_FOR_ACCEPTANCE')
  const acceptedSupervision = await request(`/api/projects/${projectId}/agents/supervision/evaluation`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '验收负责人' }) })
  assert.equal(acceptedSupervision.response.status, 200, JSON.stringify(acceptedSupervision.body))
  assert.equal(acceptedSupervision.body.record.status, 'ACCEPTED')
  const supervisionSnapshot = await request(`/api/projects/${projectId}/agents/supervision`)
  assert.equal(supervisionSnapshot.body.record.status, 'ACCEPTED')
  assert.ok(supervisionSnapshot.body.auditEvents.length >= 4)

  const geoProject = await request('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ form: projectForm, status: 'READY_FOR_DATA' }) })
  assert.equal(geoProject.response.status, 201, JSON.stringify(geoProject.body))
  const geoJson = JSON.stringify({ type: 'FeatureCollection', crs: { type: 'name', properties: { name: 'EPSG:4326' } }, features: [{ type: 'Feature', properties: { 小班编号: 'GEO-001', 面积_ha: '12.5', 地类代码: '030', 林种代码: '11', 树种组成: '木荷6枫香4', 郁闭度: '0.68', 龄组: '中龄林', 坡度_deg: '12', 有害生物区: '否' }, geometry: { type: 'Polygon', coordinates: [[[114, 28], [114.01, 28], [114.01, 28.01], [114, 28.01], [114, 28]]] } }] })
  const geoPackage = await uploadContent(geoProject.body.id, 'SMALL_CLASS_VECTOR', 'small-class.geojson', geoJson)
  const geoDataset = geoPackage.datasets.find((dataset) => dataset.type === 'SMALL_CLASS_VECTOR')
  assert.match(geoDataset.qualityReport.areaSummary, /ha/)
  const unavailableGisPackage = await uploadContent(geoProject.body.id, 'SMALL_CLASS_VECTOR', 'small-class.shp', 'not a valid shapefile')
  const unavailableGisDataset = unavailableGisPackage.datasets.find((dataset) => dataset.type === 'SMALL_CLASS_VECTOR')
  assert.equal(unavailableGisDataset.status, 'NEEDS_MAPPING')
  assert.match(unavailableGisDataset.notes.join(' '), /GDAL|OGR|GIS|配套文件/)
  await upload(geoProject.body.id, 'TASK_BOOK', '07_任务书-完整字段.md')
  await upload(geoProject.body.id, 'DEM', '11_DEM-部分覆盖.md')
  const refreshedSpatial = await request(`/api/projects/${geoProject.body.id}/data-package/spatial/refresh`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: 'GIS 服务' }) })
  assert.equal(refreshedSpatial.response.status, 200, JSON.stringify(refreshedSpatial.body))
  assert.equal(refreshedSpatial.body.datasets.find((dataset) => dataset.type === 'SMALL_CLASS_VECTOR').status, 'NEEDS_MAPPING')
  await request(`/api/projects/${geoProject.body.id}/data-package/acknowledge`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '验收人员' }) })
  const blockedGisConfirmation = await request(`/api/projects/${geoProject.body.id}/data-package/confirm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '验收人员' }) })
  assert.equal(blockedGisConfirmation.response.status, 409, JSON.stringify(blockedGisConfirmation.body))
  assert.equal(blockedGisConfirmation.body.error.code, 'DATASET_PARSER_BLOCKED')
  assert.ok(workflow.body.auditEvents.length >= 5)

  const invalidProject = await request('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ form: projectForm, status: 'READY_FOR_DATA' }) })
  assert.equal(invalidProject.response.status, 201, JSON.stringify(invalidProject.body))
  const invalidProjectId = invalidProject.body.id
  await upload(invalidProjectId, 'SMALL_CLASS_VECTOR', '06_小班矢量-异常值.csv')
  await upload(invalidProjectId, 'TASK_BOOK', '07_任务书-完整字段.md')
  await upload(invalidProjectId, 'DEM', '11_DEM-部分覆盖.md')
  await request(`/api/projects/${invalidProjectId}/data-package/acknowledge`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '验收人员' }) })
  const invalidConfirmed = await request(`/api/projects/${invalidProjectId}/data-package/confirm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '验收人员' }) })
  assert.equal(invalidConfirmed.response.status, 200, JSON.stringify(invalidConfirmed.body))
  const blockedDesign = await request(`/api/projects/${invalidProjectId}/workflow/design/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '规则服务' }) })
  assert.equal(blockedDesign.response.status, 201, JSON.stringify(blockedDesign.body))
  assert.equal(blockedDesign.body.designDecision.status, 'BLOCKED')

  console.log(JSON.stringify({ ok: true, projectId, officeBin, officeArtifacts: [designDocxArtifact.fileName, budgetXlsxArtifact.fileName], modelStatus: capabilities.body.model.status, modelReviewBlocked: blockedModelReview.body.error.code === 'MODEL_SERVICE_NOT_CONFIGURED', designStatus: workflow.body.designDecision.status, budgetStatus: confirmedBudget.body.budget.status, budgetLines: generatedBudget.body.budget.lineItems.length, deliverablesStatus: submittedDeliverables.body.deliverables.status, reviewStatus: approvedReview.body.review.status, cycleStatus: cycleSnapshot.body.record.status, supervisionStatus: supervisionSnapshot.body.record.status, diagnosisStatus: diagnosisSnapshot.body.record.status, diagnosisPlots: diagnosisSnapshot.body.record.plots.length, geoJsonArea: geoDataset.qualityReport.areaSummary, auditEvents: workflow.body.auditEvents.length, blockedInvalidInput: blockedDesign.body.designDecision.status === 'BLOCKED' }))
} finally {
  if (server.exitCode === null && server.signalCode === null) {
    const closed = new Promise((resolvePromise) => server.once('close', resolvePromise))
    server.kill('SIGTERM')
    await closed
  }
  await rm(dataDir, { recursive: true, force: true })
}
