import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const backendRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
const projectRoot = resolve(backendRoot, '..')
const fixtureRoot = join(backendRoot, 'tests', 'fixtures')
const projectFixture = join(backendRoot, 'tests', 'fixtures', '01_有效项目档案.json')
const port = 18083
const dataDir = await mkdtemp(join(tmpdir(), 'forest-quality-gis-smoke-'))
const gisDir = await mkdtemp(join(tmpdir(), 'forest-quality-gis-fixture-'))
const qgisBin = '/Applications/QGIS.app/Contents/MacOS'
const qgisResources = '/Applications/QGIS.app/Contents/Resources/qgis'

function firstExecutable(candidates) {
  return candidates.find((candidate) => candidate && (candidate.includes('/') ? existsSync(candidate) : (process.env.PATH || '').split(':').some((directory) => existsSync(join(directory, candidate)))))
}

const bins = {
  ogr2ogr: firstExecutable([process.env.FOREST_QUALITY_OGR2OGR_BIN, `${qgisBin}/ogr2ogr`, '/opt/homebrew/opt/gdal/bin/ogr2ogr', 'ogr2ogr']),
  ogrinfo: firstExecutable([process.env.FOREST_QUALITY_OGRINFO_BIN, `${qgisBin}/ogrinfo`, '/opt/homebrew/opt/gdal/bin/ogrinfo', 'ogrinfo']),
  gdalinfo: firstExecutable([process.env.FOREST_QUALITY_GDALINFO_BIN, `${qgisBin}/gdalinfo`, '/opt/homebrew/opt/gdal/bin/gdalinfo', 'gdalinfo']),
  gdalwarp: firstExecutable([process.env.FOREST_QUALITY_GDALWARP_BIN, `${qgisBin}/gdalwarp`, '/opt/homebrew/opt/gdal/bin/gdalwarp', 'gdalwarp']),
  gdaldem: firstExecutable([process.env.FOREST_QUALITY_GDALDEM_BIN, `${qgisBin}/gdaldem`, '/opt/homebrew/opt/gdal/bin/gdaldem', 'gdaldem']),
  gdalTranslate: firstExecutable([process.env.FOREST_QUALITY_GDALTRANSLATE_BIN, `${qgisBin}/gdal_translate`, '/opt/homebrew/opt/gdal/bin/gdal_translate', 'gdal_translate']),
  zip: firstExecutable(['/usr/bin/zip', 'zip']),
  unzip: firstExecutable([process.env.FOREST_QUALITY_ARCHIVE_BIN, '/usr/bin/unzip', 'unzip']),
  python: firstExecutable([process.env.FOREST_QUALITY_PYTHON_BIN, '/usr/bin/python3', 'python3']),
}
for (const [name, value] of Object.entries(bins)) assert.ok(value, `生产 GIS 冒烟测试缺少 ${name}`)
if (Object.values(bins).some((value) => value?.startsWith(qgisBin))) {
  const projDir = join(qgisResources, 'proj')
  const gdalDir = join(qgisResources, 'gdal')
  if (!process.env.PROJ_LIB && existsSync(join(projDir, 'proj.db'))) process.env.PROJ_LIB = projDir
  if (!process.env.GDAL_DATA && existsSync(gdalDir)) process.env.GDAL_DATA = gdalDir
}

const server = spawn(process.execPath, ['src/server.mjs'], {
  cwd: backendRoot,
  env: {
    ...process.env,
    PORT: String(port),
    HOST: '127.0.0.1',
    FOREST_QUALITY_DATA_DIR: dataDir,
    FOREST_QUALITY_OGRINFO_BIN: bins.ogrinfo,
    FOREST_QUALITY_OGR2OGR_BIN: bins.ogr2ogr,
    FOREST_QUALITY_GDALINFO_BIN: bins.gdalinfo,
    FOREST_QUALITY_GDALWARP_BIN: bins.gdalwarp,
    FOREST_QUALITY_GDALDEM_BIN: bins.gdaldem,
    FOREST_QUALITY_ARCHIVE_BIN: bins.unzip,
    FOREST_QUALITY_PYTHON_BIN: bins.python,
    FOREST_QUALITY_GIS_ARCHIVE_BIN: '/__forest_quality_missing__/bsdtar',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})

function request(path, options = {}) {
  return fetch(`http://127.0.0.1:${port}${path}`, options).then(async (response) => ({ response, body: await response.json() }))
}

async function waitForHealth() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const result = await request('/api/health')
      if (result.response.ok) return
    } catch {}
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50))
  }
  throw new Error('GIS 冒烟测试服务未能启动')
}

async function upload(projectId, type, filePath, fileName) {
  const form = new FormData()
  form.append('file', new File([await readFile(filePath)], fileName))
  return request(`/api/projects/${projectId}/data-package/datasets/${type}`, { method: 'POST', body: form })
}

try {
  const sourceGeoJson = join(fixtureRoot, 'real-small-class-ascii.geojson')
  const sourceAsc = join(fixtureRoot, 'real-dem.asc')
  const sourcePartialAsc = join(fixtureRoot, 'real-dem-partial.asc')
  const shapeDir = join(gisDir, '小班矢量')
  const shapeZip = join(gisDir, '小班矢量.zip')
  const demTif = join(gisDir, 'real-dem.tif')
  const demZip = join(gisDir, 'dem.zip')
  const partialDemTif = join(gisDir, 'real-dem-partial.tif')
  const partialDemZip = join(gisDir, 'dem-partial.zip')

  await execFileAsync(bins.ogr2ogr, ['-f', 'ESRI Shapefile', '-lco', 'ENCODING=UTF-8', shapeDir, sourceGeoJson])
  await execFileAsync(bins.gdalTranslate, ['-of', 'GTiff', '-a_srs', 'EPSG:4326', sourceAsc, demTif])
  await execFileAsync(bins.gdalTranslate, ['-of', 'GTiff', '-a_srs', 'EPSG:4326', sourcePartialAsc, partialDemTif])
  await execFileAsync(bins.zip, ['-q', '-r', shapeZip, '.'], { cwd: shapeDir })
  await execFileAsync(bins.zip, ['-q', '-j', demZip, demTif])
  await execFileAsync(bins.zip, ['-q', '-j', partialDemZip, partialDemTif])

  await waitForHealth()
  const capabilities = await request('/api/capabilities')
  assert.equal(capabilities.response.status, 200, JSON.stringify(capabilities.body))
  assert.equal(capabilities.body.gis.status, 'READY')
  assert.deepEqual(capabilities.body.gis.pendingFormats, [])
  assert.equal(capabilities.body.gis.tools.archive, 'READY')

  const form = JSON.parse(await readFile(projectFixture, 'utf8'))
  delete form.sourceMode
  const created = await request('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ form, status: 'READY_FOR_DATA' }) })
  assert.equal(created.response.status, 201, JSON.stringify(created.body))
  const projectId = created.body.id

  const vector = await upload(projectId, 'SMALL_CLASS_VECTOR', shapeZip, '青岭演示林场-小班矢量.zip')
  assert.equal(vector.response.status, 200, JSON.stringify(vector.body))
  const vectorDataset = vector.body.datasets.find((dataset) => dataset.type === 'SMALL_CLASS_VECTOR')
  assert.equal(vectorDataset.status, 'QUALITY_REVIEW')
  assert.equal(vectorDataset.qualityReport.featureCount, '2 个要素')
  assert.match(vectorDataset.qualityReport.areaSummary, /ha$/)
  assert.equal(vectorDataset.qualityReport.warningCount, 0)

  const aliasVariants = [
    { aspect: 'PO_XAING', origin: 'QI_YAUN', ageGroup: 'LIN_ZU', values: ['东南', '天然', '中龄林'] },
    { aspect: 'PO_XIANG', origin: 'QI_YUAN', ageGroup: 'LING_ZU', values: ['西南', '人工', '幼龄林'] },
  ]
  for (const [index, aliases] of aliasVariants.entries()) {
    const aliasProject = await request('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ form, status: 'READY_FOR_DATA' }) })
    assert.equal(aliasProject.response.status, 201, JSON.stringify(aliasProject.body))
    const aliasSource = join(gisDir, `field-alias-${index + 1}.geojson`)
    const aliasShapeDir = join(gisDir, `field-alias-shape-${index + 1}`)
    const aliasShapeZip = join(gisDir, `field-alias-${index + 1}.zip`)
    const properties = {
      plot_id: `ALIAS-${index + 1}`, area_ha: 2.5, land_type: '030', forest_type: '11', species_composition: '木荷6枫香4',
      closure: 0.65, slope_deg: 16, pest_zone: '否', [aliases.aspect]: aliases.values[0], [aliases.origin]: aliases.values[1], [aliases.ageGroup]: aliases.values[2],
    }
    const aliasGeoJson = { type: 'FeatureCollection', crs: { type: 'name', properties: { name: 'EPSG:4326' } }, features: [{ type: 'Feature', properties, geometry: { type: 'Polygon', coordinates: [[[114, 28], [114.01, 28], [114.01, 28.01], [114, 28.01], [114, 28]]] } }] }
    await writeFile(aliasSource, JSON.stringify(aliasGeoJson))
    await execFileAsync(bins.ogr2ogr, ['-f', 'ESRI Shapefile', '-lco', 'ENCODING=UTF-8', aliasShapeDir, aliasSource])
    await execFileAsync(bins.zip, ['-q', '-r', aliasShapeZip, '.'], { cwd: aliasShapeDir })
    const aliasUpload = await upload(aliasProject.body.id, 'SMALL_CLASS_VECTOR', aliasShapeZip, `field-alias-${index + 1}.zip`)
    assert.equal(aliasUpload.response.status, 200, JSON.stringify(aliasUpload.body))
    const aliasDataset = aliasUpload.body.datasets.find((dataset) => dataset.type === 'SMALL_CLASS_VECTOR')
    assert.equal(aliasDataset.status, 'QUALITY_REVIEW', JSON.stringify(aliasDataset))
    assert.deepEqual(aliasDataset.fieldMapping.missingRequiredFields, [])
    assert.equal(aliasDataset.fieldMapping.mapping[aliases.aspect], 'aspect')
    assert.equal(aliasDataset.fieldMapping.mapping[aliases.origin], 'origin')
    assert.equal(aliasDataset.fieldMapping.mapping[aliases.ageGroup], 'ageGroup')
    const aliasParcels = await request(`/api/projects/${aliasProject.body.id}/parcels`)
    assert.equal(aliasParcels.response.status, 200, JSON.stringify(aliasParcels.body))
    assert.deepEqual([aliasParcels.body.items[0].aspect, aliasParcels.body.items[0].origin, aliasParcels.body.items[0].ageGroup], aliases.values)
  }

  const identifierProject = await request('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ form, status: 'READY_FOR_DATA' }) })
  assert.equal(identifierProject.response.status, 201, JSON.stringify(identifierProject.body))
  const identifierSource = join(gisDir, 'identifier-priority.geojson')
  const identifierShapeDir = join(gisDir, 'identifier-priority-shape')
  const identifierShapeZip = join(gisDir, 'identifier-priority.zip')
  const identifierGeoJson = {
    type: 'FeatureCollection',
    crs: { type: 'name', properties: { name: 'EPSG:4326' } },
    features: [{
      type: 'Feature',
      properties: {
        OBJECTID: 147520, XIAO_BAN: '00001', XBMJ: 6666.7, BG_DLBM: '030', LIN_ZHONG: '11',
        GB_YSSZ: '310000', YU_BI_DU: 0.65, LING_ZU: '2', PO_DU: 12,
      },
      geometry: { type: 'Polygon', coordinates: [[[114, 28], [114.01, 28], [114.01, 28.01], [114, 28.01], [114, 28]]] },
    }],
  }
  await writeFile(identifierSource, JSON.stringify(identifierGeoJson))
  await execFileAsync(bins.ogr2ogr, ['-f', 'ESRI Shapefile', '-lco', 'ENCODING=UTF-8', identifierShapeDir, identifierSource])
  await execFileAsync(bins.zip, ['-q', '-r', identifierShapeZip, '.'], { cwd: identifierShapeDir })
  const identifierUpload = await upload(identifierProject.body.id, 'SMALL_CLASS_VECTOR', identifierShapeZip, 'identifier-priority.zip')
  assert.equal(identifierUpload.response.status, 200, JSON.stringify(identifierUpload.body))
  const identifierDataset = identifierUpload.body.datasets.find((dataset) => dataset.type === 'SMALL_CLASS_VECTOR')
  assert.equal(identifierDataset.fieldMapping.mapping.XIAO_BAN, 'smallClassId')
  const identifierParcels = await request(`/api/projects/${identifierProject.body.id}/parcels`)
  assert.equal(identifierParcels.response.status, 200, JSON.stringify(identifierParcels.body))
  assert.equal(identifierParcels.body.items[0].id, '00001')

  let providedVectorSummary
  if (process.env.FOREST_QUALITY_TEST_GIS_ZIP) {
    const providedForm = process.env.FOREST_QUALITY_TEST_GIS_LOCATION ? { ...form, constructionLocation: process.env.FOREST_QUALITY_TEST_GIS_LOCATION } : form
    const providedProject = await request('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ form: providedForm, status: 'READY_FOR_DATA' }) })
    assert.equal(providedProject.response.status, 201, JSON.stringify(providedProject.body))
    const expectedFeatureCount = Number(process.env.FOREST_QUALITY_TEST_GIS_EXPECTED_FEATURES || 11)
    const providedVector = await upload(providedProject.body.id, 'SMALL_CLASS_VECTOR', process.env.FOREST_QUALITY_TEST_GIS_ZIP, basename(process.env.FOREST_QUALITY_TEST_GIS_ZIP))
    assert.equal(providedVector.response.status, 200, JSON.stringify(providedVector.body))
    const providedDataset = providedVector.body.datasets.find((dataset) => dataset.type === 'SMALL_CLASS_VECTOR')
    assert.equal(providedDataset.qualityReport.featureCount, `${expectedFeatureCount} 个要素`, JSON.stringify(providedDataset))
    assert.ok(providedDataset.notes.some((note) => new RegExp(`已使用 GDAL/OGR 读取 ${expectedFeatureCount} 个要素`).test(note)), JSON.stringify(providedDataset.notes))
    assert.ok(!providedDataset.notes.some((note) => /Command failed|\/vsizip\//.test(note)), JSON.stringify(providedDataset.notes))
    assert.ok(!providedDataset.fieldMapping.missingRequiredFields.includes('speciesComposition'))
    assert.ok(!providedDataset.fieldMapping.missingRequiredFields.includes('pestZone'))
    const providedParcels = await request(`/api/projects/${providedProject.body.id}/parcels`)
    assert.equal(providedParcels.response.status, 200, JSON.stringify(providedParcels.body))
    assert.equal(providedParcels.body.items.length, expectedFeatureCount)
    assert.equal(new Set(providedParcels.body.items.map((item) => item.id)).size, expectedFeatureCount, '小班编号应唯一')
    if (process.env.FOREST_QUALITY_TEST_GIS_EXPECT_FIRST_ID) {
      assert.equal(providedParcels.body.items[0].id, process.env.FOREST_QUALITY_TEST_GIS_EXPECT_FIRST_ID, '首个小班应使用业务编号字段，而非内部 OBJECTID')
    }
    if (process.env.FOREST_QUALITY_TEST_GIS_EXPECT_CRS) {
      assert.ok(providedDataset.qualityReport.coordinateSystem.includes(process.env.FOREST_QUALITY_TEST_GIS_EXPECT_CRS), `空间结果坐标系与预期不符：${providedDataset.qualityReport.coordinateSystem}`)
    }
    if (process.env.FOREST_QUALITY_TEST_GIS_EXPECT_WGS84 === 'true') {
      const coordinates = providedParcels.body.items[0].geometry?.coordinates?.[0]?.[0]
      assert.ok(coordinates && Math.abs(Number(coordinates[0])) <= 180 && Math.abs(Number(coordinates[1])) <= 90, '空间成果应转换为可用于 Web 地图的经纬度')
    }
    if ((process.env.FOREST_QUALITY_TEST_GIS_LOCATION || '').includes('安义县')) {
      for (const parcel of providedParcels.body.items) {
        const pestCheck = parcel.gate.checks.find((check) => check.key === 'pestZone')
        assert.equal(pestCheck.pass, true, `小班 ${parcel.id} 不应触发疫区松类阻断：${pestCheck.result}`)
        assert.match(pestCheck.result, /安义县.*2025年第4号/)
        assert.equal(pestCheck.sourceUrl, 'https://www.forestry.gov.cn/c/www/gkzfwj/612545.jhtml')
      }
    }
    for (const parcel of providedParcels.body.items) {
      for (const field of ['areaMu', 'landType', 'forestType', 'closure', 'ageGroup', 'slope']) assert.ok(parcel[field], `小班 ${parcel.id} 缺少核心字段 ${field}`)
    }
    const expectedAreaMu = Number(process.env.FOREST_QUALITY_TEST_GIS_EXPECTED_AREA_MU)
    if (Number.isFinite(expectedAreaMu)) {
      const actualAreaMu = providedParcels.body.items.reduce((sum, row) => sum + Number(row.areaMu || 0), 0)
      assert.ok(Math.abs(actualAreaMu - expectedAreaMu) < 0.0001, `属性面积亩合计 ${actualAreaMu} 与预期 ${expectedAreaMu} 不符`)
    }
    const expectedMappedFields = (process.env.FOREST_QUALITY_TEST_GIS_EXPECT_FIELDS || '').split(',').map((field) => field.trim()).filter(Boolean)
    if (expectedMappedFields.length) {
      const firstParcel = providedParcels.body.items[0]
      for (const field of expectedMappedFields) assert.ok(field === 'smallClassId' ? firstParcel.id : firstParcel[field], `实测小班字段未映射：${field}`)
    }
    const acknowledged = await request(`/api/projects/${providedProject.body.id}/data-package/acknowledge`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '安义真实数据测试' }) })
    assert.equal(acknowledged.response.status, 200, JSON.stringify(acknowledged.body))
    const confirmation = await request(`/api/projects/${providedProject.body.id}/data-package/confirm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '安义真实数据测试' }) })
    assert.equal(confirmation.response.status, 409, JSON.stringify(confirmation.body))
    assert.equal(confirmation.body.error.code, 'REQUIRED_DATASET_MISSING')
    assert.match(confirmation.body.error.message, /任务书|委托文件/)
    const designAttempt = await request(`/api/projects/${providedProject.body.id}/workflow/design/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '安义真实数据测试' }) })
    assert.equal(designAttempt.response.status, 409, JSON.stringify(designAttempt.body))
    assert.equal(designAttempt.body.error.code, 'DATA_PACKAGE_NOT_READY')
    providedVectorSummary = { fileName: basename(process.env.FOREST_QUALITY_TEST_GIS_ZIP), featureCount: providedParcels.body.items.length, attributeAreaSummary: providedDataset.qualityReport.attributeAreaSummary, taskBookRequired: confirmation.body.error.message }
  }

  const dem = await upload(projectId, 'DEM', demZip, 'dem.zip')
  assert.equal(dem.response.status, 200, JSON.stringify(dem.body))
  const demDataset = dem.body.datasets.find((dataset) => dataset.type === 'DEM')
  assert.equal(demDataset.status, 'QUALITY_REVIEW')
  assert.equal(demDataset.qualityReport.featureCount, '2 × 2 像元')
  assert.equal(dem.body.demJob.spatialTask.method, 'gdalwarp-cutline+gdaldem')
  assert.equal(dem.body.demJob.spatialTask.clippedDem.status, 'READY')
  assert.ok(['READY', 'PARTIAL'].includes(dem.body.demJob.spatialTask.status))
  assert.equal(dem.body.demJob.spatialTask.vectorCrs, 'epsg:4326')
  assert.equal(dem.body.demJob.spatialTask.rasterCrs, 'epsg:4326')
  assert.equal(dem.body.demJob.spatialTask.coveragePercent, 100)
  assert.equal(dem.body.demJob.coverageStatus, 'COMPLETE')
  assert.equal(demDataset.qualityReport.checks.find((check) => check.key === 'raster-coverage').status, 'PASS')
  assert.equal(dem.body.demJob.spatialTask.clippedDem.downloadPath, `/api/projects/${projectId}/data-package/spatial/artifacts/clippedDem/download`)
  const clippedInfo = JSON.parse((await execFileAsync(bins.gdalinfo, ['-json', '-stats', join(dataDir, 'exports', 'spatial', projectId, 'dem-clipped.tif')])).stdout)
  assert.equal(clippedInfo.bands[0].noDataValue, -9999, '小班范围外像元必须标记为 NoData，避免拉高坡度统计')

  const clippedDemArtifact = await fetch(`http://127.0.0.1:${port}${dem.body.demJob.spatialTask.clippedDem.downloadPath}`)
  const clippedDemBody = Buffer.from(await clippedDemArtifact.arrayBuffer())
  assert.equal(clippedDemArtifact.status, 200)
  assert.equal(clippedDemArtifact.headers.get('content-type'), 'image/tiff')
  assert.ok(['II', 'MM'].includes(clippedDemBody.subarray(0, 2).toString('ascii')))

  const refreshed = await request(`/api/projects/${projectId}/data-package/spatial/refresh`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: 'GIS 冒烟测试' }) })
  assert.equal(refreshed.response.status, 200, JSON.stringify(refreshed.body))
  const refreshedVector = refreshed.body.datasets.find((dataset) => dataset.type === 'SMALL_CLASS_VECTOR')
  assert.equal(refreshedVector.status, 'QUALITY_REVIEW')
  assert.ok(refreshedVector.notes.includes('已生成服务端 GeoJSON 转换文件，可用于成果空间数据导出。'), JSON.stringify(refreshedVector.notes))
  assert.equal(refreshed.body.datasets.find((dataset) => dataset.type === 'DEM').status, 'QUALITY_REVIEW')

  const partialCreated = await request('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ form, status: 'READY_FOR_DATA' }) })
  assert.equal(partialCreated.response.status, 201, JSON.stringify(partialCreated.body))
  const partialProjectId = partialCreated.body.id
  const partialVector = await upload(partialProjectId, 'SMALL_CLASS_VECTOR', shapeZip, '青岭演示林场-小班矢量.zip')
  assert.equal(partialVector.response.status, 200, JSON.stringify(partialVector.body))
  const partialDem = await upload(partialProjectId, 'DEM', partialDemZip, 'dem-partial.zip')
  assert.equal(partialDem.response.status, 200, JSON.stringify(partialDem.body))
  assert.equal(partialDem.body.demJob.coverageStatus, 'PARTIAL')
  assert.equal(partialDem.body.demJob.coveragePercent, 50)
  assert.equal(partialDem.body.demJob.spatialTask.coverageMethod, 'geojson-polygon-intersection')
  assert.equal(partialDem.body.demJob.spatialTask.coverageExact, true)
  assert.equal(partialDem.body.datasets.find((dataset) => dataset.type === 'DEM').qualityReport.checks.find((check) => check.key === 'raster-coverage').status, 'WARNING')

  console.log(JSON.stringify({ ok: true, projectId, vectorStatus: vectorDataset.status, vectorFeatureCount: vectorDataset.qualityReport.featureCount, vectorArea: vectorDataset.qualityReport.areaSummary, providedVectorSummary, demStatus: demDataset.status, demCoverage: dem.body.demJob.spatialTask.coveragePercent, demCoverageMethod: dem.body.demJob.spatialTask.coverageMethod, partialCoverage: partialDem.body.demJob.coveragePercent, crs: dem.body.demJob.spatialTask.vectorCrs }))
} finally {
  if (server.exitCode === null && server.signalCode === null) {
    const closed = new Promise((resolvePromise) => server.once('close', resolvePromise))
    server.kill('SIGTERM')
    await closed
  }
  await rm(dataDir, { recursive: true, force: true })
  await rm(gisDir, { recursive: true, force: true })
}
