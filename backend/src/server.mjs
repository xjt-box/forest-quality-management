import { createServer } from 'node:http'
import { AsyncLocalStorage } from 'node:async_hooks'
import { copyFile, lstat, mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { execFile, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename, delimiter, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import { QUANTITY_RULE_VERSION, parcelAreaHa, parcelAreaTotal, allocateCostComponents, actualProjectQuoteRows, parcelBudgetItems } from './project-area-budget.mjs'
import { buildManualMuBudget, manualPricingContext } from './manual-mu-budget.mjs'

import { buildSurveySummary } from './report-survey.mjs'

const BACKEND_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const FRONTEND_DIST_ROOT = resolve(process.env.FOREST_QUALITY_FRONTEND_DIST || join(BACKEND_ROOT, '..', 'frontend', 'dist'))
const FRONTEND_BASE_PATH = '/forest-quality'
const DATA_ROOT = resolve(process.env.FOREST_QUALITY_DATA_DIR || join(BACKEND_ROOT, 'data'))
const UPLOAD_ROOT = join(DATA_ROOT, 'uploads')
const EXPORT_ROOT = join(DATA_ROOT, 'exports')
const DB_PATH = resolve(process.env.FOREST_QUALITY_DB || join(DATA_ROOT, 'forest-quality.sqlite'))
const PINE_WILT_ZONE_RULES = JSON.parse(await readFile(join(BACKEND_ROOT, 'config', 'pine-wilt-zone-rules.json'), 'utf8'))
const REPORT_TEMPLATE_REQUIREMENTS = JSON.parse(await readFile(join(BACKEND_ROOT, 'config', 'report-template-requirements.json'), 'utf8'))
const REPORT_REGION_PROFILES = JSON.parse(await readFile(join(BACKEND_ROOT, 'config', 'report-region-profiles.json'), 'utf8')).profiles || []
const REPORT_CHAPTER_TITLES = REPORT_TEMPLATE_REQUIREMENTS.content?.requiredNarratives || []
if (REPORT_CHAPTER_TITLES.length !== 9) throw new Error('报告模板必须配置九个正文章节标题。')
const PORT = Number(process.env.PORT || 8080)
const HOST = process.env.HOST || '127.0.0.1'
const MAX_BODY_BYTES = Number(process.env.FOREST_QUALITY_MAX_BODY_BYTES || 20 * 1024 * 1024)
const CORS_ORIGINS = new Set((process.env.FOREST_QUALITY_CORS_ORIGINS || '').split(',').map((origin) => origin.trim()).filter(Boolean))
const AUTH_MODE = process.env.FOREST_QUALITY_AUTH_MODE || 'none'
const AUTH_USER_HEADER = (process.env.FOREST_QUALITY_AUTH_USER_HEADER || 'x-authenticated-user').toLowerCase()
const AUTH_ROLE_HEADER = (process.env.FOREST_QUALITY_AUTH_ROLE_HEADER || 'x-authenticated-role').toLowerCase()
const OFFICE_BIN = process.env.FOREST_QUALITY_OFFICE_BIN || 'soffice'
const PANDOC_BIN = process.env.FOREST_QUALITY_PANDOC_BIN || 'pandoc'
const PDF_ENGINE_BIN = process.env.FOREST_QUALITY_PDF_ENGINE_BIN || 'xelatex'
const PDF_CJK_FONT = process.env.FOREST_QUALITY_PDF_CJK_FONT || 'Hiragino Sans GB'
const PYTHON_BIN = process.env.FOREST_QUALITY_PYTHON_BIN || 'python3'
const REPORT_ASSET_SCRIPT = join(BACKEND_ROOT, 'scripts', 'build_report_assets.py')
const REPORT_DOCX_SCRIPT = join(BACKEND_ROOT, 'scripts', 'build_report_docx.py')
const PDF_TEXT_SCRIPT = join(BACKEND_ROOT, 'scripts', 'extract_pdf_text.py')
const DELIVERY_ZIP_SCRIPT = join(BACKEND_ROOT, 'scripts', 'create_delivery_zip.py')
const REPORT_TABLE_FILTER = join(BACKEND_ROOT, 'scripts', 'report_table_layout.lua')
const MODEL_BASE_URL = (process.env.FOREST_QUALITY_MODEL_BASE_URL || '').replace(/\/+$/, '')
const MODEL_API_KEY = process.env.FOREST_QUALITY_MODEL_API_KEY || ''
const MODEL_NAME = process.env.FOREST_QUALITY_MODEL_NAME || ''
const MODEL_TIMEOUT_MS = Number(process.env.FOREST_QUALITY_MODEL_TIMEOUT_MS || 120000)
const MODEL_MAX_TOKENS = Number(process.env.FOREST_QUALITY_MODEL_MAX_TOKENS || 1600)
const MODEL_THINKING_MODE = process.env.FOREST_QUALITY_MODEL_THINKING || (MODEL_BASE_URL.includes('api.deepseek.com') ? 'disabled' : '')
const MODEL_REASONING_EFFORT = process.env.FOREST_QUALITY_MODEL_REASONING_EFFORT || (MODEL_THINKING_MODE === 'disabled' ? 'none' : '')
let modelRuntimeStatus = MODEL_BASE_URL && MODEL_API_KEY && MODEL_NAME ? 'CONFIGURED' : 'NOT_CONFIGURED'
let modelLastError = ''
let modelLastCheckedAt
const OGRINFO_BIN = process.env.FOREST_QUALITY_OGRINFO_BIN || 'ogrinfo'
const OGR2OGR_BIN = process.env.FOREST_QUALITY_OGR2OGR_BIN || 'ogr2ogr'
const GDALINFO_BIN = process.env.FOREST_QUALITY_GDALINFO_BIN || 'gdalinfo'
const GDALWARP_BIN = process.env.FOREST_QUALITY_GDALWARP_BIN || 'gdalwarp'
const GDALDEM_BIN = process.env.FOREST_QUALITY_GDALDEM_BIN || 'gdaldem'
const GDALTRANSLATE_BIN = process.env.FOREST_QUALITY_GDALTRANSLATE_BIN || 'gdal_translate'
const ARCHIVE_BIN = process.env.FOREST_QUALITY_ARCHIVE_BIN || 'unzip'
const GIS_ARCHIVE_SCRIPT = join(BACKEND_ROOT, 'scripts', 'gis_archive.py')
const GIS_ARCHIVE_MAX_BYTES = Number(process.env.FOREST_QUALITY_GIS_ARCHIVE_MAX_BYTES || 2147483648)
const GIS_TIMEOUT_MS = Number(process.env.FOREST_QUALITY_GIS_TIMEOUT_MS || 180000)
const PDFTOTEXT_BIN = process.env.FOREST_QUALITY_PDFTOTEXT_BIN || 'pdftotext'
const DOCUMENT_TIMEOUT_MS = Number(process.env.FOREST_QUALITY_DOCUMENT_TIMEOUT_MS || 120000)
const execFileAsync = promisify(execFile)
const requestContext = new AsyncLocalStorage()
const SUPPORTED_ROLES = new Set(['DESIGNER', 'DATA_MANAGER', 'DIAGNOSIS_SPECIALIST', 'REVIEWER', 'CERTIFIED_TECHNICAL_LEAD', 'PROJECT_MANAGER', 'FIELD_INSPECTOR', 'SUPER_ADMIN'])

if (!['none', 'proxy'].includes(AUTH_MODE)) throw new Error(`FOREST_QUALITY_AUTH_MODE 不受支持：${AUTH_MODE}`)

await mkdir(UPLOAD_ROOT, { recursive: true })
const db = new DatabaseSync(DB_PATH)
db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('DRAFT', 'NEEDS_CONFIRMATION', 'READY_FOR_DATA')),
    form_json TEXT NOT NULL,
    field_sources_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS data_packages (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
    project_version INTEGER NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('EMPTY', 'NEEDS_REVIEW', 'NEEDS_CONFIRMATION', 'READY_FOR_DESIGN')),
    issues_acknowledged INTEGER NOT NULL DEFAULT 0,
    confirmed_by TEXT,
    confirmed_at TEXT,
    dem_job_json TEXT NOT NULL,
    last_updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS datasets (
    id TEXT PRIMARY KEY,
    package_id TEXT NOT NULL REFERENCES data_packages(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    status TEXT NOT NULL,
    label TEXT NOT NULL,
    description TEXT NOT NULL,
    required INTEGER NOT NULL,
    source TEXT NOT NULL,
    format TEXT NOT NULL,
    file_name TEXT,
    file_path TEXT,
    mime_type TEXT,
    file_size INTEGER,
    updated_at TEXT,
    metadata_json TEXT,
    field_mapping_json TEXT,
    quality_report_json TEXT,
    notes_json TEXT,
    UNIQUE(package_id, type)
  );

  CREATE TABLE IF NOT EXISTS audit_events (
    id TEXT PRIMARY KEY,
    package_id TEXT NOT NULL REFERENCES data_packages(id) ON DELETE CASCADE,
    action TEXT NOT NULL,
    actor TEXT NOT NULL,
    actor_role TEXT NOT NULL DEFAULT 'SYSTEM',
    timestamp TEXT NOT NULL,
    project_version INTEGER NOT NULL,
    details TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS workflow_records (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    project_version INTEGER NOT NULL,
    version INTEGER NOT NULL,
    status TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(project_id, kind)
  );

  CREATE TABLE IF NOT EXISTS workflow_audit_events (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    entity_version INTEGER NOT NULL,
    action TEXT NOT NULL,
    actor TEXT NOT NULL,
    actor_role TEXT NOT NULL DEFAULT 'SYSTEM',
    timestamp TEXT NOT NULL,
    project_version INTEGER NOT NULL,
    details TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS rule_catalog (
    id TEXT PRIMARY KEY,
    version TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL CHECK(status IN ('ACTIVE', 'RETIRED')),
    name TEXT NOT NULL,
    sources_json TEXT NOT NULL,
    rules_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_projects_updated_at ON projects(updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_datasets_package_id ON datasets(package_id);
  CREATE INDEX IF NOT EXISTS idx_audit_package_id ON audit_events(package_id, timestamp DESC);
  CREATE INDEX IF NOT EXISTS idx_workflow_project ON workflow_records(project_id, kind);
  CREATE INDEX IF NOT EXISTS idx_workflow_audit_project ON workflow_audit_events(project_id, timestamp DESC);
  CREATE INDEX IF NOT EXISTS idx_rule_catalog_version ON rule_catalog(version);
`)

function ensureColumn(tableName, columnName, definition) {
  const columns = db.prepare(`PRAGMA table_info(${tableName})`).all()
  if (!columns.some((column) => column.name === columnName)) db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`)
}

ensureColumn('audit_events', 'actor_role', "TEXT NOT NULL DEFAULT 'SYSTEM'")
ensureColumn('workflow_audit_events', 'actor_role', "TEXT NOT NULL DEFAULT 'SYSTEM'")

const DATASET_DEFINITIONS = [
  { type: 'SMALL_CLASS_VECTOR', label: '小班矢量', description: '支撑小班对象、面积和林分字段接入。', required: true, source: '项目资料', format: 'SHP / GDB（请将配套文件打包 ZIP）/ GeoJSON / CSV' },
  { type: 'TASK_BOOK', label: '任务书 / 委托文件', description: '历史兼容资料；项目基本信息以项目档案为准。', required: false, source: '项目资料', format: 'PDF / Word' },
  { type: 'SURVEY', label: '资源调查成果', description: '补充二类、三类调查等资源现状信息。', required: false, source: '调查成果', format: 'GDB / Excel / PDF / CSV' },
  { type: 'DEM', label: 'DEM 地形数据', description: '选填。上传后计算项目范围覆盖率和栅格地形因子；未上传时跳过相关计算。', required: false, source: '平台数据', format: 'GeoTIFF / ASC（可上传 ZIP）' },
  { type: 'SEEDLING_QUOTE', label: '概算价格依据 / 标准价格库', description: '推荐使用一个 CSV 文件保存通用定额和标准价格；项目工程量在概算阶段读取。', required: false, source: '市场资料', format: '推荐 CSV；支持 Excel / Word / PDF' },
]

// 项目建档已经覆盖任务书关键字段，旧数据包同步取消任务书必填约束。
db.prepare("UPDATE datasets SET required = 0, status = CASE WHEN file_name IS NULL AND status = 'WAITING' THEN 'OPTIONAL_NOT_PROVIDED' ELSE status END WHERE type = 'TASK_BOOK'").run()

const PROJECT_REQUIRED_FIELDS = ['projectName', 'projectType', 'constructionUnit', 'constructionLocation', 'plannedArea', 'startDate', 'endDate', 'overallGoal', 'deliveryScope']
const TASK_BOOK_FIELD_KEYS = ['projectName', 'projectType', 'constructionUnit', 'constructionLocation', 'plannedArea', 'startDate', 'endDate', 'investment', 'overallGoal', 'deliveryScope']
const TASK_BOOK_FIELD_LABELS = {
  projectName: '项目名称', projectType: '项目类型', constructionUnit: '建设单位', constructionLocation: '建设地点',
  plannedArea: '计划面积（公顷）', startDate: '建设开始日期', endDate: '建设结束日期', investment: '计划投资（万元）',
  overallGoal: '总体目标', deliveryScope: '交付范围',
}
const FIELD_SOURCES = Object.fromEntries([
  ['projectName', '人工填写'], ['projectType', '人工填写'], ['constructionUnit', '人工填写'],
  ['constructionLocation', '人工填写'], ['plannedArea', '人工填写'], ['startDate', '人工填写'],
  ['endDate', '人工填写'], ['investment', '人工填写'], ['overallGoal', '人工填写'], ['deliveryScope', '人工填写'],
])

const CSV_FIELD_ALIASES = {
  SMALL_CLASS_VECTOR: {
    smallClassId: ['小班编号', '小班号', '小班ID', 'XIAO_BAN', 'Q_XIAO_BAN', 'plot_id', 'plotId', 'smallClass', 'smallclass', 'OBJECTID'],
    area: ['MIAN_JI', '面积_亩', '面积（亩）', '面积(亩)', '小班面积_亩', '小班面积（亩）', '亩面积', 'area_mu', 'XBMJ', 'XBMJ_GQ', '面积_平方米', '面积（平方米）', '面积(平方米)', 'area_m2', '面积_ha', '面积_公顷', '面积（公顷）', '面积(公顷)', 'area_ha', 'ha', '面积', 'area'],
    landType: ['地类名称', '地类', '地类代码', 'DLMC', 'DI_LEI', 'DLBM', 'BG_DLBM', 'land_type'],
    forestType: ['林种', '林种代码', 'LIN_ZHONG', 'forest_type', 'forest_typ', 'foresttyp'],
    speciesComposition: ['树种组成', 'species_composition', 'speciesComposition', 'species_co', 'species_c'],
    dominantSpecies: ['优势树种', '优势树种代码', 'YOU_SHI_SZ', 'GB_YSSZ', 'Y_YSSZ', 'ZZSXDM', 'dominant_species'],
    closure: ['郁闭度', '郁闭度值', 'closure', 'canopy_closure', 'YU_BI_DU'],
    ageGroup: ['龄组', '龄组名称', 'age_group', 'ageGroup', 'LING_ZU', 'LIN_ZU'],
    slope: ['坡度', '坡度_deg', '坡度（度）', 'PO_DU', 'slope', 'slope_deg'],
    aspect: ['坡向', '坡向名称', 'aspect', 'PO_XAING', 'PO_XIANG'],
    origin: ['起源', '起源代码', 'origin', 'QI_YAUN', 'QI_YUAN'],
    averageDBH: ['平均胸径', '平均胸径_cm', 'average_dbh', 'avg_dbh', 'PINGJUN_XJ', 'PJXJ'],
    averageHeight: ['平均树高', '平均高', 'average_height', 'avg_height', 'PINGJUN_SG', 'PJSG'],
    averageTreeCountPerHa: ['每公顷平均株数', '每公顷株数', '平均株数（株/公顷）', '平均株数_株每公顷', '每公顷平均树木株数', 'MEI_GQ_ZS', 'MEI_GQZS', 'average_tree_count_per_ha', 'average_stems_per_ha', 'stems_per_ha', 'tree_count_per_ha', 'averageTreeCountPerHa'],
    averageVolumePerHa: ['每公顷蓄积量', '每公顷蓄积', '公顷蓄积量', '公顷蓄积', '平均蓄积量（立方米/公顷）', '平均蓄积_立方米每公顷', 'MEI_GQ_XJ', 'MEI_GQXJ', 'average_volume_per_ha', 'volume_per_ha', 'averageVolumePerHa'],
    pestZone: ['有害生物区', '疫区', '病虫害区', 'pest_zone', 'pestZone'],
    constructionUnit: ['建设单位', '建设主体', 'construction_unit'],
    township: ['乡（镇、场）', '乡镇场', '乡镇', '林场', 'XIANG', 'XIANG_NAME', 'township'],
    village: ['村（工区）', '村工区', '村', '工区', 'CUN', 'CUN_NAME', 'village'],
    constructionType: ['建设类型', '作业类型', 'construction_type', 'operation_type'],
    elevation: ['海拔', '平均海拔', '海拔_m', 'HAI_BA', 'elevation'],
    slopePosition: ['坡位', '坡位名称', 'PO_WEI', 'slope_position'],
    soilName: ['土壤名称', '土壤类型', 'TU_RANG', 'soil_name', 'soil_type'],
    soilTexture: ['土壤质地', '质地', 'TU_RANG_ZD', 'soil_texture'],
    soilDepth: ['土层厚度', '土层厚度_cm', 'TU_CENG_HD', 'soil_depth'],
    treeSpecies: ['林种树种', '树种', 'SHU_ZHONG', 'tree_species'],
    standDensity: ['亩均株数', '亩均株树', '每亩株数', 'stand_density'],
    volumePerMu: ['亩均蓄积', '每亩蓄积', 'stand_volume_per_mu'],
    suitableTree: ['适生树种', '适宜树种', 'suitable_tree'],
    baseConstruction: ['是否伴板基地', '是否拌板基地', '特殊基地', 'base_construction'],
  },
  SEEDLING_QUOTE: {
    species: ['树种', '苗木名称', '品种', 'species'],
    unitPrice: ['单价', '含税单价', '含税单价_元', 'unit_price', 'price'],
    quoteDate: ['报价日期', '询价日期', 'quote_date', 'date'],
  },
}
const SMALL_CLASS_REQUIRED_FIELDS = new Set(['smallClassId', 'area', 'landType', 'forestType', 'closure', 'ageGroup', 'slope'])
const AREA_MU_FIELDS = new Set(['mian_ji', '面积_亩', '面积（亩）', '面积(亩)', '小班面积_亩', '小班面积（亩）', '亩面积', 'area_mu', 'mu_area'])
const AREA_SQM_FIELDS = new Set(['xbmj', 'xbmj_gq', '面积_平方米', '面积（平方米）', '面积(平方米)', 'area_m2', 'area_sqm', 'area_sq_m'])
const AREA_HA_FIELDS = new Set(['面积_ha', '面积_公顷', '面积（公顷）', '面积(公顷)', 'area_ha', 'ha'])
const AREA_SQM_TO_MU = 15 / 10000
const SPECIES_CODE_LABELS = {
  '210000': '马尾松', '260000': '国外松', '261000': '湿地松', '262000': '火炬松', '290000': '其他松类',
  '310000': '杉木', '320000': '柳杉', '330000': '水杉', '470000': '木荷', '480000': '枫香',
  '610000': '针叶混', '620000': '阔叶混', '630000': '针阔混',
}

const WORKFLOW_KINDS = ['designDecision', 'budget', 'deliverables', 'review', 'diagnosisModelReview']
const CLIENT_PACKAGE_EXCLUDED_KEYS = new Set(['DESIGN_MARKDOWN', 'PROJECT_MANIFEST'])
const DESIGN_RULE_VERSION = 'FQ-DESIGN-RULES-2026.09.28'
const DESIGN_RULE_SOURCES = [
  'GB/T 15781-2015 森林抚育规程',
  'LY/T 3315-2022 森林立地质量评价技术规程',
  '江西省主要乡土树种名录',
  '国家林草局公告2025年第4号、2026年第8号和第9号（江西省松材线虫病疫区名录及变更）',
]
const DESIGN_RULE_CATALOG_ID = 'FQ-RULE-CATALOG-2026.09.28'
const DESIGN_RULE_CATALOG_NAME = '森林质量提升服务端规则目录'
const DESIGN_RULES = [
  { id: 'data-package-confirmed', name: '数据包确认门禁', scope: ['diagnosis', 'design'], type: 'GATE', behavior: '数据包完成质量确认后，才允许生成诊断和设计结果。' },
  { id: 'small-class-required-fields', name: '小班核心字段完整性', scope: ['diagnosis', 'design'], type: 'VALIDATION', behavior: '检查小班编号、面积、地类、林种、郁闭度、龄组和坡度字段。树种组成与有害生物区信息按需参与设计规则。' },
  { id: 'small-class-area-positive', name: '小班面积有效性', scope: ['diagnosis', 'design', 'budget'], type: 'VALIDATION', behavior: '小班面积必须是大于 0 的数值，异常记录不能直接进入工程量计算。' },
  { id: 'small-class-closure-range', name: '郁闭度取值范围', scope: ['diagnosis', 'design'], type: 'VALIDATION', behavior: '郁闭度必须处于 0—1 范围内。' },
  { id: 'small-class-slope-range', name: '坡度取值范围', scope: ['diagnosis', 'design'], type: 'VALIDATION', behavior: '坡度必须处于 0—90 度范围内。' },
  { id: 'pest-host-constraint', name: '松材线虫病疫区松类约束', scope: ['diagnosis', 'design'], type: 'BLOCK', behavior: '结合县级官方疫区公告和小班疫区字段判定；树种组成缺失时参考优势树种。疫区县识别到松类时先核定处置路径。' },
  { id: 'dem-spatial-input', name: 'DEM 空间分析', scope: ['diagnosis', 'design'], type: 'BOUNDARY', behavior: 'DEM 为选填资料；未上传时跳过覆盖率和栅格地形派生，不影响数据包确认、诊断和设计。' },
  { id: 'survey-missing-no-fabrication', name: '调查资料缺失边界', scope: ['diagnosis'], type: 'BOUNDARY', behavior: '缺少每木调查时只输出问题筛选和现场复核项，不生成株数、蓄积或健康度数值。' },
  { id: 'budget-source-traceability', name: '概算来源可追溯', scope: ['budget'], type: 'VALIDATION', behavior: '标准价格库检查定额、单位、基价、适用条件和来源；项目工程量在概算生成时结合当前设计结果检查。' },
]
const COST_COMPONENT_ALIASES = {
  labor: ['人工费', '人工', 'labor', 'labor_cost'],
  material: ['材料费', '材料', 'material', 'material_cost'],
  machine: ['机械费', '机械', 'machine', 'machine_cost'],
  management: ['管理费', '管理', 'management', 'management_cost'],
  profit: ['利润', 'profit', 'profit_cost'],
  tax: ['税金', '税费', 'tax', 'tax_cost'],
}
const COST_COMPONENT_LABELS = { labor: '人工费', material: '材料费', machine: '机械费', management: '管理费', profit: '利润', tax: '税金' }
const PRICE_LIBRARY_ALIASES = {
  quotaCode: ['定额编号', '定额编码', '子目编号', 'quota_code', 'quotaCode'],
  division: ['分部工程', '分部', 'division'],
  workItem: ['费用项', '工作项', 'work_item', 'workItem'],
  workContent: ['工作内容', 'work_content', 'workContent'],
  unit: ['计量单位', '单位', 'unit'],
  applicability: ['适用条件', '适用范围', 'applicability', 'conditions'],
  basePrice: ['基价_元', '定额基价_元', '标准单价_元', '基价', '单价_元', '单价', 'unit_price'],
  labor: ['人工费_元', '人工费', '人工', 'labor', 'labor_cost'],
  material: ['材料费_元', '材料费', '材料', 'material', 'material_cost'],
  otherMaterial: ['其他材料费_元', '其他材料费', 'other_material_cost'],
  machine: ['机械费_元', '机械费', '机械', 'machine', 'machine_cost'],
  slopeApplicable: ['坡度系数适用', '坡度适用', 'slope_factor_applicable'],
  quotaBasis: ['定额依据', '定额来源', 'quota_basis'],
  priceSource: ['价格来源', '来源', 'price_source'],
  priceDate: ['价格日期', '报价日期', '价格时点', 'quote_date', 'price_date'],
}
const BUDGET_RULE_DEFAULTS = {
  enterpriseManagementRate: 0.1488,
  safetyMeasureRate: 0.0264,
  winterRainRate: 0.0137,
  profitRate: 0.1275,
  taxRate: 0.09,
}
const THINNING_RULE_DEFAULTS = {
  targetClosure: 0.7,
  minRate: 0.15,
  publicForestRate: 0.15,
  commercialForestRate: 0.2,
  fallbackRate: 0.15,
  maxRate: 0.5,
  source: '森林抚育规程1995·5.4.3.2 疏伐',
  rateSource: '项目经验口径：公益林15%、商品林20%；林种未明确时按公益林15%试算',
}
const RESIDUAL_RULE_DEFAULTS = {
  outputVolumeRate: 0.7,
  massPerHarvestVolume: 0.1,
  outputSource: '峤岭林场样本作业设计明细表：出材量 = 采伐蓄积 × 0.70',
  source: '峤岭林场样本作业设计明细表：采伐蓄积 × 0.1 吨/立方米',
}
const CALCULATION_RULE_CONFIRMATION_TEXT = '确认计算规则：公益林15%、商品林20%、目标郁闭度0.70、采伐剩余物按0.10吨/立方米折算'

function designCalculationRules(confirmed = false, confirmedBy, confirmedAt) {
  return {
    publicForestThinningRate: THINNING_RULE_DEFAULTS.publicForestRate,
    commercialForestThinningRate: THINNING_RULE_DEFAULTS.commercialForestRate,
    targetClosure: THINNING_RULE_DEFAULTS.targetClosure,
    thinningRateRange: {
      min: THINNING_RULE_DEFAULTS.minRate,
      max: THINNING_RULE_DEFAULTS.maxRate,
    },
    outputVolumeRate: RESIDUAL_RULE_DEFAULTS.outputVolumeRate,
    residualMassPerHarvestVolume: RESIDUAL_RULE_DEFAULTS.massPerHarvestVolume,
    residualMassUnit: '吨/立方米',
    confirmed,
    ...(confirmedBy ? { confirmedBy } : {}),
    ...(confirmedAt ? { confirmedAt } : {}),
    source: `${THINNING_RULE_DEFAULTS.source}；${THINNING_RULE_DEFAULTS.rateSource}；${RESIDUAL_RULE_DEFAULTS.outputSource}；${RESIDUAL_RULE_DEFAULTS.source}`,
  }
}

// LY/T 1955—2011 A.4、A.10：11/12 及 111—127 属公益林类别，21/22 及 231—255 属商品林类别。
const PUBLIC_FOREST_TYPE_CODES = new Set(['11', '12', '111', '112', '113', '114', '115', '116', '117', '121', '122', '123', '124', '125', '126', '127'])
const COMMERCIAL_FOREST_TYPE_CODES = new Set(['21', '22', '231', '232', '233', '240', '251', '252', '253', '254', '255'])

function now() { return new Date().toISOString() }
function parseJson(value, fallback) {
  try { return value ? JSON.parse(value) : fallback } catch { return fallback }
}
function clone(value) { return JSON.parse(JSON.stringify(value)) }
function json(value) { return JSON.stringify(value ?? null) }
function asString(value) { return value == null ? '' : String(value).trim() }

function pestZoneStatus(value) {
  const normalized = asString(value).toLowerCase()
  if (['是', '有', 'true', '1', 'yes'].includes(normalized)) return 'PRESENT'
  if (['否', '无', 'false', '0', 'no'].includes(normalized)) return 'ABSENT'
  return 'UNKNOWN'
}

function buildPineWiltRegionEntries() {
  const entries = new Map()
  const baseline = PINE_WILT_ZONE_RULES.sources.find((source) => source.event === 'ACTIVE_BASELINE')
  for (const cityEntry of PINE_WILT_ZONE_RULES.baselineActiveRegions) {
    for (const county of cityEntry.counties) {
      const region = { province: PINE_WILT_ZONE_RULES.coverageProvince, city: cityEntry.city, county }
      const key = `${region.province}/${region.city}/${region.county}`
      entries.set(key, { ...region, status: 'ACTIVE', noticeNumber: baseline?.noticeNumber || '', sourceUrl: baseline?.url || '' })
    }
  }
  for (const update of PINE_WILT_ZONE_RULES.updates) {
    const source = PINE_WILT_ZONE_RULES.sources.find((item) => item.noticeNumber === update.noticeNumber)
    for (const region of update.regions) {
      const fullRegion = { province: PINE_WILT_ZONE_RULES.coverageProvince, ...region }
      const key = `${fullRegion.province}/${fullRegion.city}/${fullRegion.county}`
      entries.set(key, {
        ...fullRegion,
        status: update.event === 'REVOKE' ? 'REVOKED' : 'ACTIVE',
        noticeNumber: source?.noticeNumber || update.noticeNumber,
        sourceUrl: source?.url || '',
      })
    }
  }
  return [...entries.values()]
}

const PINE_WILT_REGION_ENTRIES = buildPineWiltRegionEntries()

function officialPineWiltZone(project) {
  const location = asString(project?.form?.constructionLocation).replace(/[\s，,、；;]+/g, '')
  if (!location) return { status: 'UNKNOWN', location: '', coverageNote: PINE_WILT_ZONE_RULES.coverageNote }
  if (/(省|自治区|特别行政区)/.test(location) && !location.includes(PINE_WILT_ZONE_RULES.coverageProvince)) {
    return { status: 'UNKNOWN', location, coverageNote: PINE_WILT_ZONE_RULES.coverageNote }
  }
  const cityNamesInLocation = [...new Set(PINE_WILT_REGION_ENTRIES.map((entry) => entry.city))].filter((city) => location.includes(city))
  const matched = PINE_WILT_REGION_ENTRIES.filter((region) => (
    location.includes(region.county) && (cityNamesInLocation.length === 0 || cityNamesInLocation.includes(region.city))
  ))
  if (matched.length !== 1) return { status: 'UNKNOWN', location, coverageNote: PINE_WILT_ZONE_RULES.coverageNote }
  const region = matched[0]
  const description = region.status === 'ACTIVE'
    ? `${region.province}${region.city}${region.county}列入${region.noticeNumber}疫区名录；已按2026年第8号、第9号公告核对变更。`
    : `${region.province}${region.city}${region.county}依据${region.noticeNumber}撤销疫区。`
  return {
    status: region.status,
    location,
    region: `${region.province}${region.city}${region.county}`,
    noticeNumber: region.noticeNumber,
    sourceUrl: region.sourceUrl,
    description,
    coverageNote: PINE_WILT_ZONE_RULES.coverageNote,
  }
}

function assessPineWiltZone(row, project) {
  const rowStatus = pestZoneStatus(row?.pestZone)
  const official = officialPineWiltZone(project)
  if (rowStatus === 'PRESENT') {
    return { status: 'PRESENT', source: '小班矢量字段标记为疫区。', official, conflict: official.status === 'REVOKED' }
  }
  if (official.status === 'ACTIVE') {
    return { status: 'PRESENT', source: official.description, official, conflict: rowStatus === 'ABSENT' }
  }
  if (official.status === 'REVOKED') {
    return { status: 'ABSENT', source: official.description, official, conflict: false }
  }
  if (rowStatus === 'ABSENT') {
    return { status: 'ABSENT', source: '小班矢量字段标记为非疫区。', official, conflict: false }
  }
  return { status: 'UNKNOWN', source: `当前公告参数尚未覆盖该项目区县。${official.coverageNote || ''}`, official, conflict: false }
}

function normalizeRole(value) {
  return asString(value).toUpperCase().replace(/[\s-]+/g, '_')
}

function requestIdentity(req) {
  if (AUTH_MODE !== 'proxy') return { actor: '系统用户', role: 'SYSTEM', source: 'local' }
  const actor = asString(req.headers[AUTH_USER_HEADER])
  const role = normalizeRole(req.headers[AUTH_ROLE_HEADER])
  if (!actor || !role) throw new HttpError(401, '请先完成统一身份认证后再访问项目服务。', 'AUTHENTICATION_REQUIRED')
  if (!SUPPORTED_ROLES.has(role)) throw new HttpError(403, '当前登录角色未被项目服务识别，暂不能执行项目操作。', 'ROLE_NOT_ALLOWED', { role })
  return { actor, role, source: 'trusted-proxy' }
}

function currentActorRole() {
  return requestContext.getStore()?.identity?.role || 'SYSTEM'
}

function bodyWithIdentity(body, identity) {
  if (AUTH_MODE !== 'proxy' || !identity) return body
  return { ...body, actor: identity.actor, reviewer: identity.actor, signer: identity.actor, role: identity.role }
}

function requiredRoles(method, parts) {
  if (method !== 'POST' && method !== 'PATCH') return undefined
  if (parts[1] !== 'projects') return undefined
  if (parts.length === 3 && parts[2] === 'task-book-preview' && method === 'POST') return ['DESIGNER', 'PROJECT_MANAGER']
  if (parts.length === 2 && method === 'POST') return ['DESIGNER', 'PROJECT_MANAGER']
  if (parts.length === 3 && method === 'PATCH') return ['DESIGNER', 'PROJECT_MANAGER']
  const operation = parts.slice(3).join('/')
  if (operation.startsWith('data-package/')) return ['DESIGNER', 'DATA_MANAGER']
  if (operation === 'workflow/design/generate' || operation === 'workflow/design/select' || operation === 'workflow/design/submit') return ['DESIGNER']
  if (operation === 'workflow/design/confirm' || operation === 'workflow/design/confirm-rules' || operation === 'workflow/budget/confirm' || operation === 'workflow/review/approve') return ['CERTIFIED_TECHNICAL_LEAD']
  if (operation === 'workflow/budget/generate' || operation === 'workflow/budget/submit' || operation === 'workflow/deliverables/generate' || operation === 'workflow/deliverables/check' || operation === 'workflow/deliverables/submit' || operation === 'workflow/deliverables/preview') return ['DESIGNER']
  if (operation === 'workflow/review/initialize' || operation === 'workflow/review/open' || operation === 'workflow/review/return' || operation === 'workflow/review/issue/resolve') return ['REVIEWER']
  if (operation === 'workflow/review/modify' || operation === 'workflow/review/resubmit') return ['DESIGNER']
  if (operation.startsWith('agents/cycle/')) return ['PROJECT_MANAGER']
  if (operation === 'agents/supervision/plan') return ['PROJECT_MANAGER', 'FIELD_INSPECTOR']
  if (operation === 'agents/supervision/evidence/upload' || operation === 'agents/supervision/inspection' || operation === 'agents/supervision/rectification/complete') return ['FIELD_INSPECTOR']
  if (operation === 'agents/supervision/evaluation') return ['CERTIFIED_TECHNICAL_LEAD']
  if (operation === 'agents/diagnosis/generate') return ['DIAGNOSIS_SPECIALIST']
  if (operation === 'agents/diagnosis/confirm' || operation === 'agents/diagnosis/model-review') return ['CERTIFIED_TECHNICAL_LEAD', 'DIAGNOSIS_SPECIALIST']
  if (operation === 'agents/diagnosis/transfer') return ['DESIGNER']
  return undefined
}

function assertRole(method, parts, identity) {
  if (AUTH_MODE !== 'proxy' || !identity || identity.role === 'SUPER_ADMIN') return
  const allowedRoles = requiredRoles(method, parts)
  if (allowedRoles && !allowedRoles.includes(identity.role)) throw new HttpError(403, `当前角色不能执行该操作，需要：${allowedRoles.join('、')}。`, 'ROLE_FORBIDDEN', { role: identity.role, requiredRoles: allowedRoles })
}

function ensureRuleCatalog() {
  const timestamp = now()
  db.prepare(`
    INSERT OR IGNORE INTO rule_catalog (id, version, status, name, sources_json, rules_json, created_at, updated_at)
    VALUES (?, ?, 'ACTIVE', ?, ?, ?, ?, ?)
  `).run(
    DESIGN_RULE_CATALOG_ID,
    DESIGN_RULE_VERSION,
    DESIGN_RULE_CATALOG_NAME,
    json(DESIGN_RULE_SOURCES),
    json(DESIGN_RULES),
    timestamp,
    timestamp,
  )
  db.prepare('UPDATE rule_catalog SET rules_json = ?, updated_at = ? WHERE version = ?').run(json(DESIGN_RULES), timestamp, DESIGN_RULE_VERSION)
}

function rowToRuleCatalog(row) {
  if (!row) return undefined
  return {
    id: row.id,
    version: row.version,
    status: row.status,
    name: row.name,
    sources: parseJson(row.sources_json, []),
    rules: parseJson(row.rules_json, []),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    sourceMode: 'backend',
  }
}

function getRuleCatalog(version = DESIGN_RULE_VERSION) {
  return rowToRuleCatalog(db.prepare('SELECT * FROM rule_catalog WHERE version = ?').get(version))
}

ensureRuleCatalog()

function syncDatasetDefinitionMetadata() {
  const update = db.prepare("UPDATE datasets SET label = ?, description = ?, required = ?, source = ?, format = ?, status = CASE WHEN ? = 0 AND file_name IS NULL THEN 'OPTIONAL_NOT_PROVIDED' ELSE status END WHERE type = ?")
  for (const definition of DATASET_DEFINITIONS) {
    update.run(definition.label, definition.description, definition.required ? 1 : 0, definition.source, definition.format, definition.required ? 1 : 0, definition.type)
  }
  db.prepare("UPDATE data_packages SET dem_job_json = ?, last_updated_at = ? WHERE id IN (SELECT package_id FROM datasets WHERE type = 'DEM' AND file_name IS NULL)").run(json(defaultDemJob()), now())
}

syncDatasetDefinitionMetadata()

function safeFileName(value) {
  const cleaned = basename(value || 'upload.bin').replace(/[^\p{L}\p{N}._-]+/gu, '_')
  return cleaned || 'upload.bin'
}
function spatialArtifactPath(projectId, artifactKey) {
  const fileNames = {
    clippedDem: 'dem-clipped.tif',
    slope: 'slope.tif',
    aspect: 'aspect.tif',
  }
  const fileName = fileNames[artifactKey]
  if (!fileName) throw new HttpError(404, '空间成果不存在。', 'SPATIAL_ARTIFACT_NOT_FOUND')
  return { fileName, filePath: join(EXPORT_ROOT, 'spatial', safeFileName(projectId), fileName) }
}
function spatialArtifactDownloadPath(projectId, artifactKey) {
  return `/api/projects/${encodeURIComponent(projectId)}/data-package/spatial/artifacts/${encodeURIComponent(artifactKey)}/download`
}
function dataPackageId(projectId) { return `data-package-${projectId}` }
function datasetId(packageId, type) { return `${packageId}-${type.toLowerCase()}` }

function send(res, status, payload, headers = {}) {
  const body = JSON.stringify(payload)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers })
  res.end(body)
}
function sendError(res, status, message, code = 'REQUEST_FAILED', details, headers = {}) {
  send(res, status, { error: { code, message, ...(details ? { details } : {}) } }, headers)
}

async function sendArtifact(res, filePath, fileName, headers = {}) {
  try {
    const body = await readFile(filePath)
    const extension = extname(fileName).toLowerCase()
    const contentTypes = {
      '.csv': 'text/csv; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.md': 'text/markdown; charset=utf-8',
      '.geojson': 'application/geo+json',
      '.tif': 'image/tiff',
      '.tiff': 'image/tiff',
      '.asc': 'text/plain; charset=utf-8',
      '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      '.pdf': 'application/pdf',
    }
    res.writeHead(200, {
      ...headers,
      'Content-Type': contentTypes[extension] || 'application/octet-stream',
      'Content-Length': body.length,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      'Cache-Control': 'no-store',
    })
    res.end(body)
  } catch {
    sendError(res, 404, '成果文件不存在或已被清理，请重新生成成果包。', 'DELIVERABLE_FILE_NOT_FOUND', undefined, headers)
  }
}

function staticContentType(fileName) {
  const extension = extname(fileName).toLowerCase()
  return {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
  }[extension] || 'application/octet-stream'
}

async function sendFrontend(res, pathname, headers = {}) {
  if (!existsSync(FRONTEND_DIST_ROOT)) {
    return sendError(res, 503, '前端生产构建不存在，请先执行 frontend/npm run build。', 'FRONTEND_BUILD_NOT_FOUND', { dist: FRONTEND_DIST_ROOT }, headers)
  }
  let decodedPath
  try {
    decodedPath = decodeURIComponent(pathname.slice(FRONTEND_BASE_PATH.length) || '/')
  } catch {
    return sendError(res, 400, '前端资源路径格式错误。', 'INVALID_FRONTEND_PATH', undefined, headers)
  }
  const relativePath = decodedPath.replace(/^\/+/, '') || 'index.html'
  const candidate = resolve(FRONTEND_DIST_ROOT, relativePath)
  const safeRelativePath = relative(FRONTEND_DIST_ROOT, candidate)
  if (safeRelativePath.startsWith(`..${sep}`) || safeRelativePath === '..' || safeRelativePath.includes(`${sep}..${sep}`)) {
    return sendError(res, 400, '前端资源路径不合法。', 'INVALID_FRONTEND_PATH', undefined, headers)
  }
  const isAsset = relativePath.startsWith('assets' + sep) || relativePath.startsWith('assets/')
  let filePath = candidate
  try {
    if (!existsSync(filePath)) {
      if (isAsset) return sendError(res, 404, '前端资源不存在。', 'FRONTEND_ASSET_NOT_FOUND', undefined, headers)
      filePath = join(FRONTEND_DIST_ROOT, 'index.html')
    }
    const body = await readFile(filePath)
    res.writeHead(200, { ...headers, 'Content-Type': staticContentType(filePath), 'Content-Length': body.length, 'Cache-Control': isAsset ? 'public, max-age=31536000, immutable' : 'no-store' })
    res.end(body)
  } catch {
    return sendError(res, 503, '前端生产文件读取失败，请重新构建前端。', 'FRONTEND_BUILD_UNREADABLE', undefined, headers)
  }
}

function commonHeaders(req) {
  const origin = req.headers.origin
  const forwardedProtocol = asString(req.headers['x-forwarded-proto']).split(',')[0].trim() || 'http'
  const forwardedHost = asString(req.headers['x-forwarded-host']).split(',')[0].trim() || req.headers.host
  const sameOrigin = origin && forwardedHost && origin === `${forwardedProtocol}://${forwardedHost}`
  const corsAllowed = origin && (sameOrigin || CORS_ORIGINS.has(origin))
  return {
    ...(corsAllowed ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true', Vary: 'Origin' } : {}),
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
  }
}

async function readBody(req) {
  const chunks = []
  let length = 0
  for await (const chunk of req) {
    length += chunk.length
    if (length > MAX_BODY_BYTES) throw new HttpError(413, '请求体超过大小限制，请拆分后重新上传。', 'BODY_TOO_LARGE')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function readJsonBody(req) {
  const raw = await readBody(req)
  if (!raw.length) return {}
  try { return JSON.parse(raw.toString('utf8')) } catch { throw new HttpError(400, '请求数据格式错误。', 'INVALID_JSON') }
}

class HttpError extends Error {
  constructor(status, message, code = 'REQUEST_FAILED', details) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

function modelServiceConfigured() {
  return Boolean(MODEL_BASE_URL && MODEL_API_KEY && MODEL_NAME)
}

function modelCapability() {
  if (!modelServiceConfigured()) return { status: 'NOT_CONFIGURED', model: MODEL_NAME || undefined, detail: '未配置模型网关，系统不会生成模型替代结果。' }
  if (modelRuntimeStatus === 'READY') return { status: 'READY', model: MODEL_NAME, detail: '模型网关最近一次调用成功。', lastCheckedAt: modelLastCheckedAt }
  if (modelRuntimeStatus === 'CHECKING') return { status: 'CHECKING', model: MODEL_NAME, detail: '模型网关正在处理请求。', lastCheckedAt: modelLastCheckedAt }
  if (modelRuntimeStatus === 'UNAVAILABLE') return { status: 'UNAVAILABLE', model: MODEL_NAME, detail: `模型网关最近一次调用失败${modelLastError ? `：${modelLastError}` : '。'}`, lastCheckedAt: modelLastCheckedAt }
  return { status: 'CONFIGURED', model: MODEL_NAME, detail: '模型网关参数已配置，尚未完成一次调用验证。' }
}

function markModelUnavailable(detail) {
  modelRuntimeStatus = 'UNAVAILABLE'
  modelLastError = asString(detail).slice(0, 240)
  modelLastCheckedAt = now()
}

function executableConfigured(command) {
  if (!command) return false
  if (isAbsolute(command) || command.includes('/') || command.includes('\\')) return existsSync(command)
  const extensions = process.platform === 'win32'
    ? ['', ...(process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').map((extension) => extension.toLowerCase())]
    : ['']
  return (process.env.PATH || '').split(delimiter).filter(Boolean).some((directory) => extensions.some((extension) => existsSync(join(directory, command.endsWith(extension) ? command : `${command}${extension}`))))
}

function gisProcessEnv(command) {
  const commandDirectory = isAbsolute(command) ? dirname(command) : ''
  return {
    ...process.env,
    PATH: [commandDirectory, process.env.PATH || ''].filter(Boolean).join(delimiter),
  }
}

const gisToolChecks = new Map()
function gisToolReady(command) {
  if (!executableConfigured(command)) return false
  if (gisToolChecks.has(command)) return gisToolChecks.get(command)
  const result = spawnSync(command, ['--version'], { encoding: 'utf8', timeout: 5000, env: gisProcessEnv(command) })
  const output = `${result.stdout || ''}\n${result.stderr || ''}`
  const ready = !result.error && !/dyld|Library not loaded|image not found|symbol not found/i.test(output)
    && (result.status === 0 || /GDAL\s+\d/i.test(output))
  gisToolChecks.set(command, ready)
  return ready
}

let gisArchiveReadyCache
function gisArchiveReady() {
  if (gisArchiveReadyCache !== undefined) return gisArchiveReadyCache
  const result = spawnSync(PYTHON_BIN, [GIS_ARCHIVE_SCRIPT, '--check'], {
    encoding: 'utf8',
    timeout: 5000,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
  })
  gisArchiveReadyCache = !result.error && result.status === 0
  return gisArchiveReadyCache
}

async function runGisArchiveHelper(...args) {
  try {
    const { stdout } = await execFileAsync(PYTHON_BIN, [GIS_ARCHIVE_SCRIPT, ...args], {
      timeout: GIS_TIMEOUT_MS,
      maxBuffer: 8 * 1024 * 1024,
      env: {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        FOREST_QUALITY_GIS_ARCHIVE_MAX_BYTES: String(GIS_ARCHIVE_MAX_BYTES),
      },
    })
    return JSON.parse(stdout)
  } catch (error) {
    const output = typeof error?.stdout === 'string' ? error.stdout : ''
    let parsed
    try { parsed = output ? JSON.parse(output) : undefined } catch {}
    if (parsed?.error) throw new Error(parsed.error)
    throw new Error('GIS 压缩包读取失败，请确认 Python 3 可运行且 ZIP 文件完整。')
  }
}

function modelJsonContent(content) {
  let text = asString(content)
  if (text.startsWith('```')) {
    const firstNewline = text.indexOf('\n')
    const lastFence = text.lastIndexOf('```')
    if (firstNewline > 0 && lastFence > firstNewline) text = text.slice(firstNewline + 1, lastFence).trim()
  }
  const parsed = parseJson(text, undefined)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new HttpError(502, '模型返回内容不是合法的 JSON 对象。', 'MODEL_RESPONSE_INVALID')
  return parsed
}

async function callModelJson(systemPrompt, userText) {
  if (!modelServiceConfigured()) {
    modelRuntimeStatus = 'NOT_CONFIGURED'
    throw new HttpError(503, '模型服务尚未配置，当前只提供规则诊断结果。', 'MODEL_SERVICE_NOT_CONFIGURED', { required: ['FOREST_QUALITY_MODEL_BASE_URL', 'FOREST_QUALITY_MODEL_API_KEY', 'FOREST_QUALITY_MODEL_NAME'] })
  }
  modelRuntimeStatus = 'CHECKING'
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), MODEL_TIMEOUT_MS)
  const payload = {
    model: MODEL_NAME,
    temperature: 0.1,
    max_tokens: MODEL_MAX_TOKENS,
    response_format: { type: 'json_object' },
    chat_template_kwargs: { enable_thinking: false },
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userText },
    ],
  }
  if (['enabled', 'disabled'].includes(MODEL_THINKING_MODE)) payload.thinking = { type: MODEL_THINKING_MODE }
  if (['none', 'low', 'high', 'max'].includes(MODEL_REASONING_EFFORT)) payload.reasoning_effort = MODEL_REASONING_EFFORT
  let response
  let raw = ''
  const startedAt = Date.now()
  try {
    response = await fetch(`${MODEL_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8', Authorization: `Bearer ${MODEL_API_KEY}` },
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
    raw = await response.text()
  } catch (error) {
    const detail = error?.name === 'AbortError' ? `超过 ${MODEL_TIMEOUT_MS} ms` : (error instanceof Error ? error.message : '网络请求失败')
    markModelUnavailable(detail)
    throw new HttpError(502, `模型服务请求失败：${detail}。`, 'MODEL_SERVICE_UNAVAILABLE')
  } finally {
    clearTimeout(timeout)
  }
  if (!response.ok) {
    markModelUnavailable(`HTTP ${response.status}`)
    throw new HttpError(502, `模型服务返回 HTTP ${response.status}：${raw.slice(0, 500)}`, 'MODEL_SERVICE_RESPONSE_FAILED')
  }
  const body = parseJson(raw, undefined)
  if (!body) {
    markModelUnavailable('返回内容不是合法 JSON')
    throw new HttpError(502, '模型服务返回内容不是合法 JSON。', 'MODEL_RESPONSE_INVALID')
  }
  if (body?.choices?.[0]?.finish_reason === 'length') {
    markModelUnavailable('输出达到 token 上限，JSON 不完整')
    throw new HttpError(502, '模型服务输出达到 token 上限，未保存不完整结果。', 'MODEL_RESPONSE_TRUNCATED')
  }
  const content = body?.choices?.[0]?.message?.content
  if (!asString(content)) {
    markModelUnavailable('返回内容为空')
    throw new HttpError(502, '模型服务返回了空内容，未保存模型复核结果。', 'MODEL_RESPONSE_EMPTY')
  }
  let result
  try {
    result = modelJsonContent(content)
  } catch (error) {
    markModelUnavailable(error instanceof Error ? error.message : '返回 JSON 结构不合法')
    throw error
  }
  modelRuntimeStatus = 'READY'
  modelLastError = ''
  modelLastCheckedAt = now()
  return {
    result,
    model: asString(body.model) || MODEL_NAME,
    latencyMs: Date.now() - startedAt,
    usage: body.usage && typeof body.usage === 'object' ? body.usage : {},
  }
}

function capabilitySnapshot() {
  const officeReady = executableConfigured(OFFICE_BIN)
  const pdfTextReady = executableConfigured(PDFTOTEXT_BIN) || (executableConfigured(PYTHON_BIN) && existsSync(PDF_TEXT_SCRIPT))
  const vectorReady = gisToolReady(OGRINFO_BIN)
  const rasterReady = gisToolReady(GDALINFO_BIN)
  const geoJsonExportReady = gisToolReady(OGR2OGR_BIN)
  const demDerivativesReady = gisToolReady(GDALWARP_BIN) && gisToolReady(GDALDEM_BIN)
  const archiveReady = gisArchiveReady()
  const ruleCatalog = getRuleCatalog()
  const nativeFormats = ['GeoJSON', 'CSV']
  const pendingFormats = []
  if (vectorReady) nativeFormats.push('SHP', 'GDB', 'DBF')
  else pendingFormats.push('SHP', 'GDB', 'DBF')
  if (rasterReady) nativeFormats.push('GeoTIFF', 'ASC')
  else pendingFormats.push('GeoTIFF', 'ASC')
  return {
    rules: { status: ruleCatalog?.status === 'ACTIVE' ? 'READY' : 'NOT_CONFIGURED', version: ruleCatalog?.version, catalogId: ruleCatalog?.id, ruleCount: ruleCatalog?.rules.length || 0, sources: ruleCatalog?.sources || [] },
    gis: { status: vectorReady && rasterReady && geoJsonExportReady && archiveReady && demDerivativesReady ? 'READY' : 'PARTIAL', nativeFormats, pendingFormats, detail: vectorReady && rasterReady ? (geoJsonExportReady && archiveReady && demDerivativesReady ? 'GDAL/OGR、Python GIS 压缩包处理和 DEM 派生工具可正常启动。' : 'GIS 解析可用；部分空间转换或 DEM 工具仍需检查。') : 'GeoJSON 几何统计可用；专业 GIS 工具未配置或无法启动，请检查 GDAL/PROJ 运行环境。', tools: { ogrinfo: vectorReady ? 'READY' : 'UNAVAILABLE', ogr2ogr: geoJsonExportReady ? 'READY' : 'UNAVAILABLE', gdalinfo: rasterReady ? 'READY' : 'UNAVAILABLE', gdalwarp: gisToolReady(GDALWARP_BIN) ? 'READY' : 'UNAVAILABLE', gdaldem: gisToolReady(GDALDEM_BIN) ? 'READY' : 'UNAVAILABLE', archive: archiveReady ? 'READY' : 'NOT_CONFIGURED' } },
    model: modelCapability(),
    office: { status: officeReady ? 'READY' : 'NOT_CONFIGURED', detail: officeReady ? 'LibreOffice 转换服务已配置。' : '未检测到可执行的 LibreOffice soffice。' },
    documents: {
      status: officeReady && pdfTextReady ? 'READY' : officeReady || pdfTextReady ? 'PARTIAL' : 'NOT_CONFIGURED',
      tools: { office: officeReady ? 'READY' : 'NOT_CONFIGURED', pdfText: pdfTextReady ? 'READY' : 'NOT_CONFIGURED' },
      detail: officeReady && pdfTextReady ? '已配置 PDF、Word 和 Excel 文档解析服务。' : `文档解析仍需配置${officeReady ? '' : ' LibreOffice'}${officeReady || pdfTextReady ? '' : ' 和'}${pdfTextReady ? '' : ' PDF 文本解析器'}。`,
    },
  }
}

function validateProject(form, status) {
  const normalized = Object.fromEntries(Object.entries(form || {}).map(([key, value]) => [key, asString(value)]))
  const missing = PROJECT_REQUIRED_FIELDS.filter((field) => !normalized[field])
  const plannedArea = Number(normalized.plannedArea)
  if (normalized.plannedArea && (!Number.isFinite(plannedArea) || plannedArea <= 0)) {
    throw new HttpError(422, '计划面积必须是大于 0 的数字。', 'PROJECT_VALIDATION_FAILED', { fields: { plannedArea: '请输入大于 0 的数字' } })
  }
  if (normalized.investment && (!Number.isFinite(Number(normalized.investment)) || Number(normalized.investment) < 0)) {
    throw new HttpError(422, '投资金额必须是大于等于 0 的数字。', 'PROJECT_VALIDATION_FAILED', { fields: { investment: '请输入合法金额' } })
  }
  if (normalized.startDate && normalized.endDate && normalized.endDate < normalized.startDate) {
    throw new HttpError(422, '结束日期不能早于开始日期。', 'PROJECT_VALIDATION_FAILED', { fields: { endDate: '结束日期不能早于开始日期' } })
  }
  if (status === 'READY_FOR_DATA' && missing.length) {
    throw new HttpError(422, '请先补齐项目建档必填字段。', 'PROJECT_VALIDATION_FAILED', { missingFields: missing })
  }
  if (!['DRAFT', 'NEEDS_CONFIRMATION', 'READY_FOR_DATA'].includes(status)) {
    throw new HttpError(422, '项目状态不合法。', 'PROJECT_STATUS_INVALID')
  }
  return normalized
}

function rowToProject(row) {
  return {
    id: row.id,
    version: row.version,
    status: row.status,
    form: parseJson(row.form_json, {}),
    fieldSources: parseJson(row.field_sources_json, FIELD_SOURCES),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function listProjects() {
  return db.prepare('SELECT * FROM projects ORDER BY updated_at DESC').all().map(rowToProject)
}
function getProject(id) {
  const row = db.prepare('SELECT * FROM projects WHERE id = ?').get(id)
  return row ? rowToProject(row) : undefined
}
function nextProjectId() {
  const date = new Date().toISOString().slice(0, 10).replaceAll('-', '')
  const prefix = `FQ-${date}-`
  const rows = db.prepare('SELECT id FROM projects WHERE id LIKE ?').all(`${prefix}%`)
  const next = rows.reduce((max, row) => Math.max(max, Number(String(row.id).slice(-3)) || 0), 0) + 1
  return `${prefix}${String(next).padStart(3, '0')}`
}

function hasUploadedDataset(projectId) {
  const row = db.prepare(`SELECT COUNT(*) AS count FROM datasets d JOIN data_packages p ON p.id = d.package_id WHERE p.project_id = ? AND d.file_name IS NOT NULL`).get(projectId)
  return Number(row?.count || 0) > 0
}

function createProject(form, status) {
  const normalized = validateProject(form, status)
  const timestamp = now()
  const id = nextProjectId()
  db.prepare('INSERT INTO projects (id, version, status, form_json, field_sources_json, created_at, updated_at) VALUES (?, 1, ?, ?, ?, ?, ?)')
    .run(id, status, json(normalized), json(FIELD_SOURCES), timestamp, timestamp)
  return getProject(id)
}

function updateProject(id, form, status) {
  const current = getProject(id)
  if (!current) throw new HttpError(404, '项目档案不存在，请返回项目列表重新选择。', 'PROJECT_NOT_FOUND')
  if (hasUploadedDataset(id)) throw new HttpError(409, '项目已经接入资料，当前版本不能覆盖修改。请基于最新项目版本重新建档。', 'PROJECT_VERSION_LOCKED')
  const normalized = validateProject(form, status)
  const timestamp = now()
  db.prepare('UPDATE projects SET version = ?, status = ?, form_json = ?, updated_at = ? WHERE id = ?')
    .run(current.version + 1, status, json(normalized), timestamp, id)
  const packageRow = db.prepare('SELECT id FROM data_packages WHERE project_id = ?').get(id)
  if (packageRow) db.prepare('UPDATE data_packages SET project_version = ?, last_updated_at = ? WHERE id = ?').run(current.version + 1, timestamp, packageRow.id)
  return getProject(id)
}

async function deleteProject(id) {
  const project = getProject(id)
  if (!project) throw new HttpError(404, '项目档案不存在或已被删除。', 'PROJECT_NOT_FOUND')
  db.prepare('DELETE FROM projects WHERE id = ?').run(id)
  const cleanupResults = await Promise.allSettled([
    rm(join(UPLOAD_ROOT, safeFileName(id)), { recursive: true, force: true }),
    rm(join(EXPORT_ROOT, safeFileName(id)), { recursive: true, force: true }),
    rm(join(EXPORT_ROOT, 'spatial', safeFileName(id)), { recursive: true, force: true }),
  ])
  const cleanupPending = cleanupResults.some((result) => result.status === 'rejected')
  if (cleanupPending) console.warn(`[project-delete] 项目 ${id} 已从数据库删除，部分文件因占用暂未清理。`)
  return { id, deleted: true, cleanupPending }
}

function defaultDemJob() {
  return { status: 'SKIPPED', coverageStatus: 'SKIPPED', resultSummary: '未提供 DEM，已跳过项目范围覆盖率和栅格地形派生。', source: 'backend' }
}

function createPackage(project) {
  const id = dataPackageId(project.id)
  const timestamp = now()
  db.prepare('INSERT INTO data_packages (id, project_id, project_version, status, issues_acknowledged, dem_job_json, last_updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)')
    .run(id, project.id, project.version, 'EMPTY', json(defaultDemJob()), timestamp)
  const insert = db.prepare('INSERT INTO datasets (id, package_id, type, status, label, description, required, source, format) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
  for (const definition of DATASET_DEFINITIONS) {
    insert.run(datasetId(id, definition.type), id, definition.type, definition.required ? 'WAITING' : 'OPTIONAL_NOT_PROVIDED', definition.label, definition.description, definition.required ? 1 : 0, definition.source, definition.format)
  }
  appendAudit(id, project.version, '创建数据包', '已创建空数据包，等待上传项目资料。')
  return id
}

function getPackageRow(projectId) {
  return db.prepare('SELECT * FROM data_packages WHERE project_id = ?').get(projectId)
}

function ensurePackage(projectId) {
  const project = getProject(projectId)
  if (!project) throw new HttpError(404, '项目档案不存在，请返回项目列表重新选择。', 'PROJECT_NOT_FOUND')
  let row = getPackageRow(projectId)
  if (!row) row = db.prepare('SELECT * FROM data_packages WHERE id = ?').get(createPackage(project))
  if (row.project_version !== project.version && !hasUploadedDataset(projectId)) {
    db.prepare('UPDATE data_packages SET project_version = ?, last_updated_at = ? WHERE id = ?').run(project.version, now(), row.id)
    row = getPackageRow(projectId)
  }
  return { project, row }
}

function parseCsv(buffer) {
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '')
  const lines = []
  let current = ''
  let quoted = false
  for (const char of text) {
    if (char === '"') quoted = !quoted
    if (char === '\n' && !quoted) { lines.push(current.replace(/\r$/, '')); current = '' } else current += char
  }
  if (current.trim()) lines.push(current.replace(/\r$/, ''))
  const parseLine = (line) => {
    const cells = []
    let value = ''
    let inQuotes = false
    for (let index = 0; index < line.length; index += 1) {
      const char = line[index]
      if (char === '"' && line[index + 1] === '"' && inQuotes) { value += '"'; index += 1; continue }
      if (char === '"') { inQuotes = !inQuotes; continue }
      if (char === ',' && !inQuotes) { cells.push(value.trim()); value = ''; continue }
      value += char
    }
    cells.push(value.trim())
    return cells
  }
  const parsedRows = lines.filter((line) => line.trim()).map(parseLine)
  const headers = parsedRows.shift() || []
  const dataRows = parsedRows.filter((cells) => headers.length <= 1 || cells.length > 1 || cells.some((cell) => cell.trim() && !/[:：]/.test(cell)) === true)
  return { headers, rows: dataRows.map((cells) => Object.fromEntries(headers.map((header, index) => [header, cells[index] || '']))) }
}

function findHeader(headers, aliases) {
  for (const alias of aliases) {
    const header = headers.find((candidate) => normalizeFieldName(candidate) === normalizeFieldName(alias))
    if (header) return header
  }
  return undefined
}

function isPriceLibraryHeaders(headers) {
  return Boolean(
    findHeader(headers, PRICE_LIBRARY_ALIASES.quotaCode)
      && findHeader(headers, PRICE_LIBRARY_ALIASES.workItem)
      && findHeader(headers, PRICE_LIBRARY_ALIASES.unit)
      && findHeader(headers, PRICE_LIBRARY_ALIASES.basePrice),
  )
}

function priceLibraryRows(buffer) {
  const { rows } = parseCsv(buffer)
  const value = (row, key) => valueFromRow(row, PRICE_LIBRARY_ALIASES[key] || [])
  return rows.map((row) => {
    const otherMaterial = numericValue(value(row, 'otherMaterial')) || 0
    const material = numericValue(value(row, 'material')) || 0
    return {
      quotaCode: value(row, 'quotaCode'),
      division: value(row, 'division'),
      workItem: value(row, 'workItem'),
      workContent: value(row, 'workContent'),
      unit: value(row, 'unit'),
      applicability: value(row, 'applicability'),
      basePrice: numericValue(value(row, 'basePrice')),
      costs: {
        labor: numericValue(value(row, 'labor')) || 0,
        material: material + otherMaterial,
        machine: numericValue(value(row, 'machine')) || 0,
      },
      slopeApplicable: pestZoneStatus(value(row, 'slopeApplicable')) === 'PRESENT' || /适用|是|true|yes|1/i.test(value(row, 'slopeApplicable')),
      quotaBasis: value(row, 'quotaBasis'),
      priceSource: value(row, 'priceSource') || '通用标准价格库',
      priceDate: value(row, 'priceDate'),
    }
  }).filter((row) => row.quotaCode || row.workItem || row.basePrice != null)
}

function priceLibraryAnalysis(buffer) {
  const { headers } = parseCsv(buffer)
  const rows = priceLibraryRows(buffer)
  const requiredFields = [
    ['定额编号', PRICE_LIBRARY_ALIASES.quotaCode],
    ['费用项', PRICE_LIBRARY_ALIASES.workItem],
    ['计量单位', PRICE_LIBRARY_ALIASES.unit],
    ['基价_元', PRICE_LIBRARY_ALIASES.basePrice],
    ['定额依据', PRICE_LIBRARY_ALIASES.quotaBasis],
    ['价格日期', PRICE_LIBRARY_ALIASES.priceDate],
  ]
  const missing = requiredFields.filter(([, aliases]) => !findHeader(headers, aliases)).map(([label]) => label)
  const invalidRows = rows.filter((row) => !row.quotaCode || !row.workItem || !row.unit || row.basePrice == null || row.basePrice < 0)
  const checks = [
    { key: 'price-library-fields', label: '标准价格库字段', status: missing.length ? 'WARNING' : 'PASS', detail: missing.length ? `缺少：${missing.join('、')}。` : '已识别定额编号、费用项、单位、标准基价和依据字段。', source: 'backend' },
    { key: 'price-library-values', label: '标准定额单价', status: invalidRows.length ? 'WARNING' : 'PASS', detail: invalidRows.length ? `${invalidRows.length} 条定额记录的编号、费用项、单位或基价需要复核。` : `已读取 ${rows.length} 条通用定额费用项。`, source: 'backend' },
  ]
  const failed = missing.length || invalidRows.length || !rows.length
  return {
    status: failed ? 'NEEDS_MAPPING' : 'QUALITY_REVIEW',
    notes: failed
      ? [missing.length ? `标准价格库缺少字段：${missing.join('、')}` : !rows.length ? '未识别到通用定额费用项。' : `${invalidRows.length} 条标准定额记录的字段或基价需要核对。`]
      : [`已载入通用标准价格库，共 ${rows.length} 条定额费用项。当前项目的工程量将在生成概算时从设计结果读取。`],
    qualityReport: { calculationSource: 'backend', coordinateSystem: '不适用', featureCount: `${rows.length} 条定额费用项`, errorCount: 0, warningCount: failed ? 1 : 0, generatedAt: now(), checks },
    metadata: { parser: 'price-library-csv', dataKind: 'PRICE_LIBRARY', recordCount: rows.length, headers, invalidRows: invalidRows.length, calculationRules: BUDGET_RULE_DEFAULTS },
  }
}

function budgetPriceAnalysis(buffer) {
  const { headers, rows } = parseCsv(buffer)
  const requiredHeaders = [
    ['费用项', 'work_item'], ['单位', 'unit'], ['工程量', 'quantity'], ['单价_元', 'unit_price'],
    ['坡度系数', 'slope_factor'], ['定额依据', 'quota_basis'], ['价格来源', 'price_source'], ['价格日期', 'price_date'],
  ]
  const missing = requiredHeaders.filter(([header]) => !findHeader(headers, header === '单价_元' ? ['单价_元', '单价', '含税单价_元'] : [header])).map(([header]) => header)
  const quantityHeader = findHeader(headers, ['工程量', 'quantity'])
  const unitPriceHeader = findHeader(headers, ['单价_元', '单价', 'unit_price'])
  const factorHeader = findHeader(headers, ['坡度系数', 'slope_factor'])
  const invalidRows = rows.filter((row) => {
    const quantity = numericValue(quantityHeader ? row[quantityHeader] : '')
    const unitPrice = numericValue(unitPriceHeader ? row[unitPriceHeader] : '')
    const factor = numericValue(factorHeader ? row[factorHeader] : '')
    return quantity == null || quantity < 0 || unitPrice == null || unitPrice < 0 || factor == null || factor <= 0
  })
  const checks = [
    { key: 'budget-fields', label: '概算价格字段', status: missing.length ? 'WARNING' : 'PASS', detail: missing.length ? `缺少：${missing.join('、')}。` : '已识别费用项、工程量、单价和依据字段。', source: 'backend' },
    { key: 'budget-values', label: '工程量和单价', status: invalidRows.length ? 'WARNING' : 'PASS', detail: invalidRows.length ? `${invalidRows.length} 条记录的工程量、单价或坡度系数需要复核。` : `已读取 ${rows.length} 条价格依据记录。`, source: 'backend' },
  ]
  return {
    status: missing.length || invalidRows.length || !rows.length ? 'NEEDS_MAPPING' : 'QUALITY_REVIEW',
    notes: missing.length ? [`概算价格来源缺少字段：${missing.join('、')}`] : !rows.length ? ['未识别到可计算的费用明细行。'] : invalidRows.length ? [`${invalidRows.length} 条费用明细的工程量、单价或坡度系数需要核对。`] : ['已完成服务端概算价格来源检查。'],
    qualityReport: { calculationSource: 'backend', coordinateSystem: '不适用', featureCount: `${rows.length} 条价格依据`, errorCount: 0, warningCount: missing.length || invalidRows.length || !rows.length ? 1 : 0, generatedAt: now(), checks },
    metadata: { parser: 'budget-price-csv', recordCount: rows.length, headers, invalidRows: invalidRows.length },
  }
}

function csvAnalysis(type, buffer) {
  const { headers, rows } = parseCsv(buffer)
  if (type === 'SEEDLING_QUOTE' && isPriceLibraryHeaders(headers)) return priceLibraryAnalysis(buffer)
  if (type === 'SEEDLING_QUOTE' && findHeader(headers, ['费用项', 'work_item'])) return budgetPriceAnalysis(buffer)
  const aliases = CSV_FIELD_ALIASES[type] || {}
  const requiredTargets = type === 'SMALL_CLASS_VECTOR' ? SMALL_CLASS_REQUIRED_FIELDS : new Set(Object.keys(aliases))
  const mapping = {}
  const missingRequiredFields = []
  for (const [target, candidates] of Object.entries(aliases)) {
    const source = findHeader(headers, candidates)
    if (source) mapping[source] = target
    else if (requiredTargets.has(target)) missingRequiredFields.push(target)
  }
  const normalizedRows = type === 'SMALL_CLASS_VECTOR' ? rows.map(normalizedSmallClassRow) : []
  const attributeArea = smallClassAreaSummary(normalizedRows)
  const unresolvedAreaRows = normalizedRows.filter((row) => row.areaSourceField && !row.areaSourceUnit)
  if (unresolvedAreaRows.length && !missingRequiredFields.includes('area')) missingRequiredFields.push('area')
  const areaUnitNote = unresolvedAreaRows.length
    ? `字段“${unresolvedAreaRows[0].areaSourceField}”包含面积数值，但列名没有标明单位。请将列名改为 MIAN_JI/面积_亩、XBMJ/面积_平方米或 面积_ha 后重新上传。`
    : ''
  const checks = [
    { key: 'required-fields', label: '核心字段完整性', status: missingRequiredFields.length ? 'WARNING' : 'PASS', detail: missingRequiredFields.length ? `缺少：${missingRequiredFields.join('、')}` : '已识别核心字段。', source: 'backend' },
    { key: 'record-integrity', label: '记录完整性', status: rows.length ? 'PASS' : 'WARNING', detail: rows.length ? `已读取 ${rows.length} 条记录。` : '文件没有可读取的数据行。', source: 'backend' },
  ]
  return {
    status: missingRequiredFields.length ? 'NEEDS_MAPPING' : 'QUALITY_REVIEW',
    fieldMapping: { datasetId: '', mapping, missingRequiredFields, confirmed: false },
    qualityReport: {
      calculationSource: 'backend', coordinateSystem: 'CSV 未提供空间坐标系', featureCount: `${rows.length} 条记录`, areaSummary: attributeArea?.label, attributeAreaSummary: attributeArea?.label,
      errorCount: rows.length ? 0 : 1, warningCount: missingRequiredFields.length ? 1 : 0, generatedAt: now(), checks,
    },
    notes: [...(missingRequiredFields.length ? [`缺少必要字段：${missingRequiredFields.join('、')}`] : ['已完成服务端 CSV 结构检查。']), ...(areaUnitNote ? [areaUnitNote] : [])],
    metadata: { parser: 'csv', recordCount: rows.length, headers, attributeArea },
  }
}

function coordinatePairs(value, result = []) {
  if (Array.isArray(value) && value.length >= 2 && Number.isFinite(Number(value[0])) && Number.isFinite(Number(value[1]))) {
    result.push([Number(value[0]), Number(value[1])])
    return result
  }
  if (Array.isArray(value)) for (const item of value) coordinatePairs(item, result)
  return result
}

function polygonRings(geometry) {
  if (!geometry) return []
  if (geometry.type === 'Polygon') return geometry.coordinates || []
  if (geometry.type === 'MultiPolygon') return (geometry.coordinates || []).flat()
  if (geometry.type === 'GeometryCollection') return (geometry.geometries || []).flatMap(polygonRings)
  return []
}

function areaProjector(coordinateSystem) {
  const normalizedCrs = String(coordinateSystem || '').toLowerCase()
  const geographic = /4326|wgs.?84|crs.?84|longlat|geographic/.test(normalizedCrs)
  const metricProjected = /3857|meter|metre|cgcs2000|utm/.test(normalizedCrs)
  const projector = geographic
    ? ([longitude, latitude]) => {
      const radius = 6378137
      const safeLatitude = Math.max(-85.05112878, Math.min(85.05112878, latitude))
      return [radius * longitude * Math.PI / 180, radius * Math.log(Math.tan(Math.PI / 4 + safeLatitude * Math.PI / 360))]
    }
    : ([x, y]) => [x, y]
  return { projector, areaUnitConfirmed: geographic || metricProjected }
}

function ringArea(ring, projector) {
  const points = (ring || []).map((pair) => projector(pair)).filter(Boolean)
  if (points.length < 3) return 0
  let area = 0
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index]
    const next = points[(index + 1) % points.length]
    area += current[0] * next[1] - next[0] * current[1]
  }
  return Math.abs(area) / 2
}

function geographicRingArea(ring) {
  const coordinates = Array.isArray(ring) ? ring : []
  if (coordinates.length < 3) return 0
  const radians = Math.PI / 180
  const radius = 6378137
  let sum = 0
  for (let index = 0; index < coordinates.length; index += 1) {
    const current = coordinates[index]
    const next = coordinates[(index + 1) % coordinates.length]
    let longitudeDelta = (Number(next?.[0]) - Number(current?.[0])) * radians
    if (longitudeDelta > Math.PI) longitudeDelta -= 2 * Math.PI
    if (longitudeDelta < -Math.PI) longitudeDelta += 2 * Math.PI
    const currentLatitude = Number(current?.[1]) * radians
    const nextLatitude = Number(next?.[1]) * radians
    if (![longitudeDelta, currentLatitude, nextLatitude].every(Number.isFinite)) continue
    sum += longitudeDelta * (2 + Math.sin(currentLatitude) + Math.sin(nextLatitude))
  }
  return Math.abs(sum) * radius * radius / 2
}

function geoJsonSpatialStats(features, coordinateSystem) {
  const geometries = features.flatMap((feature) => {
    const geometry = feature?.geometry
    if (!geometry) return []
    return geometry.type === 'GeometryCollection' ? geometry.geometries || [] : [geometry]
  })
  const pairs = geometries.flatMap((geometry) => coordinatePairs(geometry.coordinates || geometry.geometries || []))
  const bbox = pairs.length ? [Math.min(...pairs.map((pair) => pair[0])), Math.min(...pairs.map((pair) => pair[1])), Math.max(...pairs.map((pair) => pair[0])), Math.max(...pairs.map((pair) => pair[1]))] : undefined
  const geometryTypes = [...new Set(geometries.map((geometry) => geometry.type))]
  const { projector, areaUnitConfirmed } = areaProjector(coordinateSystem)
  const geographic = /4326|wgs.?84|crs.?84|longlat|geographic/.test(String(coordinateSystem || '').toLowerCase())
  const planarArea = geometries.reduce((total, geometry) => {
    const rings = polygonRings(geometry)
    if (!rings.length) return total
    const areaOfRing = geographic ? geographicRingArea : (ring) => ringArea(ring, projector)
    const outer = areaOfRing(rings[0])
    const holes = rings.slice(1).reduce((sum, ring) => sum + areaOfRing(ring), 0)
    return total + Math.max(0, outer - holes)
  }, 0)
  return { geometryCount: geometries.length, geometryTypes, bbox, planarArea, areaHa: areaUnitConfirmed ? planarArea / 10000 : undefined, areaUnitConfirmed }
}

function clipRingToBbox(ring, bbox) {
  if (!Array.isArray(ring) || ring.length < 3 || !bbox) return []
  const [minX, minY, maxX, maxY] = bbox.map(Number)
  if (![minX, minY, maxX, maxY].every(Number.isFinite)) return []
  const edges = [
    { inside: ([x]) => x >= minX, intersect: ([x1, y1], [x2, y2]) => [minX, y1 + (y2 - y1) * ((minX - x1) / (x2 - x1 || Number.EPSILON))] },
    { inside: ([x]) => x <= maxX, intersect: ([x1, y1], [x2, y2]) => [maxX, y1 + (y2 - y1) * ((maxX - x1) / (x2 - x1 || Number.EPSILON))] },
    { inside: ([, y]) => y >= minY, intersect: ([x1, y1], [x2, y2]) => [x1 + (x2 - x1) * ((minY - y1) / (y2 - y1 || Number.EPSILON)), minY] },
    { inside: ([, y]) => y <= maxY, intersect: ([x1, y1], [x2, y2]) => [x1 + (x2 - x1) * ((maxY - y1) / (y2 - y1 || Number.EPSILON)), maxY] },
  ]
  let output = ring
    .map((pair) => [Number(pair?.[0]), Number(pair?.[1])])
    .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
  for (const edge of edges) {
    if (!output.length) break
    const input = output
    output = []
    let previous = input[input.length - 1]
    let previousInside = edge.inside(previous)
    for (const current of input) {
      const currentInside = edge.inside(current)
      if (currentInside !== previousInside) output.push(edge.intersect(previous, current))
      if (currentInside) output.push(current)
      previous = current
      previousInside = currentInside
    }
  }
  return output
}

function clippedPolygonArea(geometry, bbox, projector) {
  if (!geometry) return 0
  if (geometry.type === 'GeometryCollection') return (geometry.geometries || []).reduce((sum, item) => sum + clippedPolygonArea(item, bbox, projector), 0)
  if (geometry.type === 'MultiPolygon') return (geometry.coordinates || []).reduce((sum, polygon) => sum + clippedPolygonArea({ type: 'Polygon', coordinates: polygon }, bbox, projector), 0)
  if (geometry.type !== 'Polygon') return 0
  const rings = geometry.coordinates || []
  if (!rings.length) return 0
  const outer = ringArea(clipRingToBbox(rings[0], bbox), projector)
  const holes = rings.slice(1).reduce((sum, ring) => sum + ringArea(clipRingToBbox(ring, bbox), projector), 0)
  return Math.max(0, outer - holes)
}

function geoJsonCoverage(features, rasterBbox, coordinateSystem) {
  const { projector, areaUnitConfirmed } = areaProjector(coordinateSystem)
  const geometries = features.flatMap((feature) => {
    const geometry = feature?.geometry
    if (!geometry) return []
    return geometry.type === 'GeometryCollection' ? geometry.geometries || [] : [geometry]
  })
  const totalArea = geometries.reduce((sum, geometry) => {
    const rings = polygonRings(geometry)
    if (!rings.length) return sum
    const outer = ringArea(rings[0], projector)
    const holes = rings.slice(1).reduce((holeSum, ring) => holeSum + ringArea(ring, projector), 0)
    return sum + Math.max(0, outer - holes)
  }, 0)
  const coveredArea = geometries.reduce((sum, geometry) => sum + clippedPolygonArea(geometry, rasterBbox, projector), 0)
  if (!totalArea || !areaUnitConfirmed) return undefined
  return {
    coveragePercent: Math.max(0, Math.min(100, (coveredArea / totalArea) * 100)),
    method: 'geojson-polygon-intersection',
    areaUnitConfirmed,
  }
}

function geoJsonAnalysis(buffer, coordinateSystemHint = '') {
  let value
  try { value = JSON.parse(buffer.toString('utf8')) } catch { return { status: 'NEEDS_MAPPING', notes: ['GeoJSON 文件无法解析，请检查文件内容。'], qualityReport: qualityFailure('文件解析', 'GeoJSON 内容格式错误。') } }
  const features = value.type === 'FeatureCollection' ? value.features || [] : value.type === 'Feature' ? [value] : []
  const hasGeometry = features.some((feature) => feature?.geometry)
  const coordinateSystem = value.crs?.properties?.name || coordinateSystemHint
  const hasCoordinateSystem = Boolean(coordinateSystem)
  const spatialStats = geoJsonSpatialStats(features, coordinateSystem)
  const areaSummary = spatialStats.areaHa == null
    ? spatialStats.planarArea > 0 ? '已完成平面面积计算，坐标系未确认，面积单位待复核。' : undefined
    : `几何面积约 ${spatialStats.areaHa.toFixed(2)} ha`
  return {
    status: hasGeometry ? 'QUALITY_REVIEW' : 'NEEDS_MAPPING',
    qualityReport: {
      calculationSource: 'backend', coordinateSystem: coordinateSystem || '文件未声明坐标系', featureCount: `${features.length} 个要素`, areaSummary,
      errorCount: hasGeometry ? 0 : 1, warningCount: hasCoordinateSystem && spatialStats.areaUnitConfirmed ? 0 : 1, generatedAt: now(),
      checks: [
        { key: 'geometry', label: '几何要素', status: hasGeometry ? 'PASS' : 'WARNING', detail: hasGeometry ? `已读取 ${features.length} 个几何要素。` : '未找到有效几何要素。', source: 'backend' },
        { key: 'coordinate-system', label: '坐标系声明', status: hasCoordinateSystem ? 'PASS' : 'WARNING', detail: hasCoordinateSystem ? `已识别：${coordinateSystem}` : '文件未声明坐标系，空间计算前需要确认。', source: 'backend' },
        { key: 'spatial-summary', label: '空间统计', status: spatialStats.areaUnitConfirmed ? 'PASS' : 'WARNING', detail: areaSummary || '当前几何未形成可确认面积结果。', source: 'backend' },
      ],
    },
    notes: [spatialStats.areaUnitConfirmed ? '已完成服务端 GeoJSON 几何和面积统计。' : '已完成服务端 GeoJSON 几何检查；面积单位需要确认坐标系后才能用于工程量。'],
    metadata: { parser: 'geojson', featureCount: features.length, spatialStats },
  }
}

function gisCommandError(command, label, error) {
  const detail = error instanceof Error ? error.message : ''
  if (/dyld|Library not loaded|image not found|symbol not found|Cannot find proj\.db/i.test(detail)) return `${label}无法启动：GIS 运行环境缺少动态库或坐标参考数据库。原文件已保存，请检查服务端 GDAL/PROJ 配置后重新执行 GIS 解析。`
  if (!executableConfigured(command)) return `${label}未配置（${command}），文件已保存，等待配置 GIS 服务后重新解析。`
  const reason = /ETIMEDOUT|timed out/i.test(detail) ? '处理超时' : /unable to open|does not exist|not recognized as a supported dataset/i.test(detail) ? '文件无法打开' : '解析失败'
  const nextStep = label.includes('矢量')
    ? '请检查 ZIP 内同名 .shp、.shx、.dbf 文件是否齐全且文件完整。'
    : '请检查文件格式、完整性和坐标系信息。'
  return `${label}${reason}。${nextStep}原始文件已保存，可修复后重新执行 GIS 解析。`
}

async function runGisJson(command, args, label) {
  if (!executableConfigured(command)) throw new Error(`${label}未配置`)
  const { stdout } = await execFileAsync(command, args, { timeout: GIS_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024, env: gisProcessEnv(command) })
  const value = parseJson(stdout, undefined)
  if (!value) throw new Error(`${label}返回内容不是合法 JSON`)
  return value
}

async function runGisCommand(command, args, label) {
  if (!executableConfigured(command)) throw new Error(`${label}未配置`)
  try {
    await execFileAsync(command, args, { timeout: GIS_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024, env: gisProcessEnv(command) })
  } catch (error) {
    throw new Error(`${label}执行失败：${error instanceof Error ? error.message : '未知错误'}`)
  }
}

async function buildTerrainGrid(projectId, clippedPath) {
  if (!executableConfigured(GDALTRANSLATE_BIN)) return { status: 'PENDING', detail: 'DEM 已完成裁切；当前环境未配置 gdal_translate，等待生成前端高程网格。' }
  const spatialRoot = join(EXPORT_ROOT, 'spatial', safeFileName(projectId))
  const xyzPath = join(spatialRoot, 'dem-grid.xyz')
  try {
    await rm(xyzPath, { force: true })
    await runGisCommand(GDALTRANSLATE_BIN, ['-of', 'XYZ', '-outsize', '64', '64', '-r', 'bilinear', clippedPath, xyzPath], 'DEM 高程网格服务')
    const lines = (await readFile(xyzPath, 'utf8')).split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    const points = lines.map((line) => line.split(/\s+/).map(Number)).filter((values) => values.length >= 3 && values.every(Number.isFinite)).map(([x, y, value]) => ({ x, y, value }))
    const valid = points.filter((point) => point.value > -9990)
    if (!valid.length) return { status: 'PENDING', detail: 'DEM 已裁切，但没有读取到有效高程像元。' }
    const xs = [...new Set(points.map((point) => point.x))].sort((a, b) => a - b)
    const ys = [...new Set(points.map((point) => point.y))].sort((a, b) => b - a)
    const lookup = new Map(points.map((point) => [`${point.x.toFixed(8)}:${point.y.toFixed(8)}`, point.value]))
    const fallback = valid.reduce((sum, point) => sum + point.value, 0) / valid.length
    const values = ys.flatMap((y) => xs.map((x) => {
      const value = lookup.get(`${x.toFixed(8)}:${y.toFixed(8)}`)
      return value == null || value <= -9990 ? fallback : value
    }))
    const min = Math.min(...valid.map((point) => point.value))
    const max = Math.max(...valid.map((point) => point.value))
    return { status: 'READY', source: 'dem-clipped.tif', width: xs.length, height: ys.length, values, min, max, noData: -9999, generatedAt: now() }
  } catch (error) {
    return { status: 'PENDING', detail: error instanceof Error ? error.message : 'DEM 高程网格生成失败。' }
  }
}

function archiveEntryIsSafe(entry) {
  const normalized = String(entry || '').replaceAll('\\', '/')
  return Boolean(normalized) && !/[\u0000-\u001f\u007f]/.test(normalized) && !normalized.startsWith('/') && !/^[A-Za-z]:\//.test(normalized) && !normalized.split('/').some((segment) => segment === '..')
}

async function resolveGisInput(type, fileName, filePath) {
  if (extname(fileName).toLowerCase() !== '.zip') return { fileName, filePath, sourceFileName: fileName, outputRoot: filePath }
  if (!gisArchiveReady()) throw new Error(`GIS 压缩包解析需要可运行的 Python 3（当前配置：${PYTHON_BIN}）。请确认部署环境的 Python 配置后重新解析。`)
  let entries
  try {
    entries = await runGisArchiveHelper('inspect', filePath)
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : '无法读取 GIS 压缩包目录，请确认文件完整后重新上传。')
  }
  if (!Array.isArray(entries) || entries.some((entry) => !Number.isInteger(entry?.index) || typeof entry?.name !== 'string')) throw new Error('GIS 压缩包目录格式无效，请确认文件完整后重新上传。')
  if (entries.some((entry) => !archiveEntryIsSafe(entry.name))) throw new Error('GIS 压缩包包含不安全的目录项，已拒绝解析')
  const fileItems = entries.filter((entry) => !entry.directory && !entry.name.endsWith('/'))
  const fileEntries = fileItems.map((entry) => entry.name)
  const normalizedType = type === 'DEM' ? 'raster' : 'vector'
  const rasterEntry = fileEntries.find((entry) => ['.tif', '.tiff', '.asc'].includes(extname(entry).toLowerCase()))
  const shapefileEntry = fileEntries.find((entry) => extname(entry).toLowerCase() === '.shp')
  const dbfEntry = fileEntries.find((entry) => extname(entry).toLowerCase() === '.dbf')
  const gdbPart = fileEntries.map((entry) => entry.split('/').find((segment) => extname(segment).toLowerCase() === '.gdb')).find(Boolean)
  const selectedEntry = normalizedType === 'raster' ? rasterEntry : shapefileEntry || (gdbPart ? fileEntries.find((entry) => entry.includes(`${gdbPart}/`))?.slice(0, entryIndexAfterGdb(fileEntries.find((entry) => entry.includes(`${gdbPart}/`)), gdbPart)) : undefined) || dbfEntry
  if (!selectedEntry) throw new Error(normalizedType === 'raster' ? 'GIS 压缩包内没有 GeoTIFF 或 ASC 文件' : 'GIS 压缩包内没有 SHP、GDB 或 DBF 文件')
  const entryPath = selectedEntry.replaceAll('\\', '/')
  if (normalizedType === 'vector' && extname(entryPath).toLowerCase() === '.shp') {
    const entryStem = entryPath.slice(0, -extname(entryPath).length).toLowerCase()
    const lowerEntries = new Set(fileEntries.map((entry) => entry.toLowerCase()))
    const missingComponents = ['.shx', '.dbf'].filter((extension) => !lowerEntries.has(`${entryStem}${extension}`))
    if (missingComponents.length) throw new Error(`GIS 压缩包中的 SHP 缺少配套文件：${missingComponents.join('、')}。请将同名文件一起打包后重新上传。`)
  }
  const entryExtension = extname(entryPath).toLowerCase()
  if (['.shp', '.dbf', '.tif', '.tiff', '.asc'].includes(entryExtension)) {
    const entryStem = entryPath.slice(0, -extname(entryPath).length).toLowerCase()
    const extractionEntries = fileEntries.filter((entry) => {
      const lowerEntry = entry.toLowerCase()
      return lowerEntry === entryPath.toLowerCase() || lowerEntry.startsWith(`${entryStem}.`)
    })
    const extractionRoot = `${filePath}.gis`
    await rm(extractionRoot, { recursive: true, force: true })
    await mkdir(extractionRoot, { recursive: true })
    try {
      const extractionIndexes = extractionEntries.map((entry) => fileItems.find((item) => item.name === entry)?.index)
      if (extractionIndexes.some((index) => !Number.isInteger(index))) throw new Error('GIS 压缩包成员索引无效。')
      await runGisArchiveHelper('extract', filePath, extractionRoot, ...extractionIndexes.map((index) => `@index:${index}`))
      const resolvedRoot = await realpath(extractionRoot)
      const extractedPath = resolve(extractionRoot, entryPath)
      const resolvedEntry = await realpath(extractedPath)
      const relativeEntry = relative(resolvedRoot, resolvedEntry)
      const extractedStat = await lstat(extractedPath)
      if (relativeEntry.startsWith(`..${sep}`) || relativeEntry === '..' || extractedStat.isSymbolicLink() || !extractedStat.isFile()) {
        throw new Error('GIS 压缩包中的目标文件路径无效。')
      }
      return {
        fileName: basename(entryPath),
        filePath: extractedPath,
        sourceFileName: fileName,
        outputRoot: filePath,
        archiveEntry: entryPath,
      }
    } catch {
      await rm(extractionRoot, { recursive: true, force: true })
      throw new Error('GIS 压缩包解包失败。请检查同名空间文件及其配套文件是否完整。')
    }
  }
  const effectiveFileName = basename(entryPath)
  return {
    fileName: effectiveFileName,
    filePath: `/vsizip/${filePath}/${entryPath}`,
    sourceFileName: fileName,
    outputRoot: filePath,
    archiveEntry: entryPath,
  }
}

function entryIndexAfterGdb(entry, gdbPart) {
  if (!entry || !gdbPart) return -1
  const marker = `${gdbPart}/`
  const index = entry.indexOf(marker)
  return index >= 0 ? index + gdbPart.length : -1
}

function normalizedSmallClassRow(row) {
  const areaField = findHeader(Object.keys(row || {}), CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.area)
  const sourceArea = areaField ? row[areaField] : ''
  const convertedArea = convertSmallClassArea(sourceArea, areaField)
  const dominantSpeciesCode = valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.dominantSpecies)
  return {
    smallClassId: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.smallClassId),
    area: convertedArea.areaHa == null ? '' : String(convertedArea.areaHa),
    areaMu: convertedArea.areaMu == null ? '' : String(convertedArea.areaMu),
    areaSourceField: areaField || '',
    areaSourceUnit: convertedArea.sourceUnit || '',
    landType: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.landType),
    forestType: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.forestType),
    speciesComposition: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.speciesComposition),
    dominantSpeciesCode,
    dominantSpecies: speciesLabel(dominantSpeciesCode),
    closure: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.closure),
    ageGroup: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.ageGroup),
    slope: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.slope),
    aspect: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.aspect),
    origin: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.origin),
    averageDBH: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.averageDBH),
    averageHeight: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.averageHeight),
    averageTreeCountPerHa: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.averageTreeCountPerHa),
    averageVolumePerHa: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.averageVolumePerHa),
    pestZone: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.pestZone),
    constructionUnit: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.constructionUnit),
    township: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.township),
    village: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.village),
    constructionType: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.constructionType),
    elevation: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.elevation),
    slopePosition: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.slopePosition),
    soilName: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.soilName),
    soilTexture: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.soilTexture),
    soilDepth: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.soilDepth),
    treeSpecies: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.treeSpecies),
    standDensity: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.standDensity),
    volumePerMu: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.volumePerMu),
    suitableTree: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.suitableTree),
    baseConstruction: valueFromRow(row, CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR.baseConstruction),
  }
}

function normalizeFieldName(value) {
  return asString(value).toLowerCase().replace(/[\s\-]/g, '')
}

function convertSmallClassArea(value, sourceField) {
  const rawValue = numericValue(value)
  const field = normalizeFieldName(sourceField)
  if (rawValue == null || !field) return { rawValue, sourceUnit: '' }
  if (AREA_SQM_FIELDS.has(field)) return { rawValue, sourceUnit: '平方米', areaHa: rawValue / 10000, areaMu: rawValue * AREA_SQM_TO_MU }
  if (AREA_MU_FIELDS.has(field)) return { rawValue, sourceUnit: '亩', areaHa: rawValue / 15, areaMu: rawValue }
  if (AREA_HA_FIELDS.has(field)) return { rawValue, sourceUnit: '公顷', areaHa: rawValue, areaMu: rawValue * 15 }
  return { rawValue, sourceUnit: '' }
}

function speciesLabel(value) {
  const code = asString(value).replace(/\.0+$/, '')
  if (!code) return ''
  return SPECIES_CODE_LABELS[code] ? `${SPECIES_CODE_LABELS[code]}（${code}）` : code
}

function hasPineSpecies(row) {
  const speciesValues = `${asString(row?.speciesComposition)} ${asString(row?.dominantSpecies)} ${asString(row?.dominantSpeciesCode)}`
  return /松/.test(speciesValues) || /(?:^|[^\d])(?:210000|260000|261000|262000|290000)(?=$|[^\d])/.test(speciesValues)
}

function smallClassAreaSummary(rows) {
  const validRows = rows.filter((row) => {
    const areaMu = numericValue(row.areaMu)
    return areaMu != null && areaMu > 0
  })
  if (!validRows.length) return undefined
  const areaMu = validRows.reduce((sum, row) => sum + (numericValue(row.areaMu) || 0), 0)
  const areaHa = validRows.reduce((sum, row) => sum + (numericValue(row.area) || 0), 0)
  const sourceFields = [...new Set(validRows.map((row) => row.areaSourceField).filter(Boolean))]
  return {
    areaMu,
    areaHa,
    sourceFields,
    conversion: 'XBMJ 平方米 × 15/10000；MIAN_JI 及亩字段直接使用；公顷字段 × 15。',
    label: `属性面积合计 ${areaMu.toFixed(4)} 亩（${areaHa.toFixed(4)} 公顷）`,
  }
}

function gdalLayerFeatures(report) {
  return (Array.isArray(report?.layers) ? report.layers : []).flatMap((layer) => Array.isArray(layer.features) ? layer.features : [])
}

function bboxFromCoordinates(coordinates) {
  const pairs = Object.values(coordinates || {}).filter((pair) => Array.isArray(pair) && pair.length >= 2 && Number.isFinite(Number(pair[0])) && Number.isFinite(Number(pair[1])))
  if (!pairs.length) return undefined
  return [Math.min(...pairs.map((pair) => Number(pair[0]))), Math.min(...pairs.map((pair) => Number(pair[1]))), Math.max(...pairs.map((pair) => Number(pair[0]))), Math.max(...pairs.map((pair) => Number(pair[1])))]
}

async function analyzeGdalVector(type, fileName, filePath, sourceFileName = fileName, outputRoot = filePath, archiveEntry) {
  try {
    const report = await runGisJson(OGRINFO_BIN, ['-ro', '-json', '-al', '-features', '-geom=SUMMARY', filePath], 'OGR 矢量解析服务')
    const layers = Array.isArray(report.layers) ? report.layers : []
    const features = gdalLayerFeatures(report)
    const rows = features.map((feature) => normalizedSmallClassRow(feature.properties || {}))
    const firstLayer = layers[0]
    const geometrySrs = firstLayer?.geometryFields?.find((field) => field?.coordinateSystem)?.coordinateSystem
    const sourceCoordinateSystem = asString(geometrySrs?.projjson?.name) || asString(geometrySrs?.wkt) || asString(firstLayer?.srs?.name) || asString(firstLayer?.srs?.wkt)
    const coordinateSystem = sourceCoordinateSystem ? 'EPSG:4326' : '文件未声明坐标系'
    const missingRequiredFields = type === 'SMALL_CLASS_VECTOR'
      ? Object.entries(CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR).filter(([target, aliases]) => SMALL_CLASS_REQUIRED_FIELDS.has(target) && !features.some((feature) => valueFromRow(feature.properties || {}, aliases))).map(([target]) => target)
      : []
    const attributeArea = type === 'SMALL_CLASS_VECTOR' ? smallClassAreaSummary(rows) : undefined
    const unresolvedAreaRows = rows.filter((row) => row.areaSourceField && !row.areaSourceUnit)
    if (unresolvedAreaRows.length && !missingRequiredFields.includes('area')) missingRequiredFields.push('area')
    const areaUnitNote = unresolvedAreaRows.length
      ? `字段“${unresolvedAreaRows[0].areaSourceField}”包含面积数值，但列名没有标明单位。请将列名改为 MIAN_JI/面积_亩、XBMJ/面积_平方米或 面积_ha 后重新上传。`
      : ''
    const normalizedPath = `${outputRoot}.normalized.json`
    await writeFile(normalizedPath, JSON.stringify({ rows }, null, 2))
    let spatialGeoJsonPath
    let spatial = undefined
    const spatialConversionAttempted = executableConfigured(OGR2OGR_BIN) && Boolean(firstLayer?.name)
    if (spatialConversionAttempted) {
      spatialGeoJsonPath = `${outputRoot}.geojson`
      try {
        await rm(spatialGeoJsonPath, { force: true })
        const args = ['-f', 'GeoJSON', '-overwrite', spatialGeoJsonPath, filePath, firstLayer.name]
        if (sourceCoordinateSystem) args.push('-t_srs', 'EPSG:4326', '-lco', 'RFC7946=YES')
        await execFileAsync(OGR2OGR_BIN, args, { timeout: GIS_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024, env: gisProcessEnv(OGR2OGR_BIN) })
        if (existsSync(spatialGeoJsonPath)) spatial = geoJsonAnalysis(await readFile(spatialGeoJsonPath), sourceCoordinateSystem ? 'EPSG:4326' : '')
      } catch (error) {
        spatialGeoJsonPath = undefined
        spatial = { notes: [gisCommandError(OGR2OGR_BIN, 'OGR GeoJSON 转换服务', error)] }
      }
    }
    const featureCount = features.length || Number(firstLayer?.featureCount || 0)
    const hasGeometry = features.some((feature) => feature.geometry)
    const baseQualityReport = spatial?.qualityReport || {
      calculationSource: 'backend', coordinateSystem, featureCount: `${featureCount} 个要素`, errorCount: missingRequiredFields.length ? 1 : 0,
      warningCount: missingRequiredFields.length || !hasGeometry || coordinateSystem === '文件未声明坐标系' ? 1 : 0, generatedAt: now(),
      checks: [
        { key: 'gdal-vector', label: '专业矢量解析', status: featureCount ? 'PASS' : 'WARNING', detail: featureCount ? `GDAL/OGR 已读取 ${featureCount} 个要素。` : 'GIS 文件没有可读取的要素。', source: 'backend' },
        { key: 'vector-fields', label: '小班核心字段', status: missingRequiredFields.length ? 'WARNING' : 'PASS', detail: missingRequiredFields.length ? `缺少：${missingRequiredFields.join('、')}。` : '已识别小班核心字段。', source: 'backend' },
        { key: 'vector-crs', label: '坐标系声明', status: coordinateSystem === '文件未声明坐标系' ? 'WARNING' : 'PASS', detail: coordinateSystem === '文件未声明坐标系' ? '文件未声明坐标系，面积单位需要人工确认。' : `已识别：${coordinateSystem}。`, source: 'backend' },
      ],
    }
    const qualityReport = {
      ...baseQualityReport,
      coordinateSystem: baseQualityReport.coordinateSystem || coordinateSystem,
      featureCount: `${featureCount} 个要素`,
      areaSummary: baseQualityReport.areaSummary || attributeArea?.label,
      attributeAreaSummary: attributeArea?.label,
      errorCount: Math.max(baseQualityReport.errorCount || 0, missingRequiredFields.length ? 1 : 0),
      warningCount: Math.max(baseQualityReport.warningCount || 0, missingRequiredFields.length || areaUnitNote ? 1 : 0),
      checks: [
        ...(baseQualityReport.checks || []).filter((check) => !['vector-fields', 'attribute-area'].includes(check.key)),
        { key: 'vector-fields', label: '小班核心字段', status: missingRequiredFields.length ? 'WARNING' : 'PASS', detail: missingRequiredFields.length ? `需补充或修复：${missingRequiredFields.join('、')}。` : '已识别小班核心字段。', source: 'backend' },
        { key: 'attribute-area', label: '属性面积与单位', status: attributeArea ? 'PASS' : 'WARNING', detail: attributeArea?.label || areaUnitNote || '未读取到可计算的属性面积，请检查面积字段及单位。', source: 'backend' },
      ],
    }
    return {
      status: missingRequiredFields.length || !featureCount ? 'NEEDS_MAPPING' : 'QUALITY_REVIEW',
      fieldMapping: type === 'SMALL_CLASS_VECTOR' ? { mapping: Object.fromEntries(Object.entries(CSV_FIELD_ALIASES.SMALL_CLASS_VECTOR).flatMap(([target, aliases]) => { const source = findHeader(features.flatMap((feature) => Object.keys(feature.properties || {})), aliases); return source ? [[source, target]] : [] })), missingRequiredFields, confirmed: false } : undefined,
      notes: [
        `已使用 GDAL/OGR 读取 ${featureCount} 个要素。`,
        ...(missingRequiredFields.length ? [`缺少小班核心字段：${missingRequiredFields.join('、')}。`] : []),
        ...(attributeArea ? [attributeArea.label] : []),
        ...(areaUnitNote ? [areaUnitNote] : []),
        ...(spatialGeoJsonPath ? ['已生成服务端 GeoJSON 转换文件，可用于成果空间数据导出。'] : spatialConversionAttempted ? ['GeoJSON 转换失败，空间成果暂不可用。'] : ['GeoJSON 成果转换工具未配置，空间成果保持阻塞。']),
        ...(spatial?.notes || []),
      ],
      qualityReport,
      metadata: { parser: 'gdal/ogrinfo', layerNames: layers.map((layer) => layer.name).filter(Boolean), featureCount, normalizedDataPath: normalizedPath, spatialGeoJsonPath, spatialStats: spatial?.metadata?.spatialStats, sourceCoordinateSystem: sourceCoordinateSystem || undefined, attributeArea, sourceFileName, archiveEntry, gisInputPath: filePath },
    }
  } catch (error) {
    const detail = gisCommandError(OGRINFO_BIN, 'OGR 矢量解析服务', error)
    return { status: 'NEEDS_MAPPING', notes: [detail], qualityReport: qualityFailure('专业矢量解析', detail), metadata: { parser: 'gdal/ogrinfo', parserStatus: 'BLOCKED', fileName: sourceFileName, archiveEntry, gisInputPath: filePath } }
  }
}

async function analyzeGdalRaster(type, fileName, filePath, sourceFileName = fileName, outputRoot = filePath, archiveEntry) {
  try {
    const report = await runGisJson(GDALINFO_BIN, ['-json', '-stats', filePath], 'GDAL 栅格解析服务')
    const size = Array.isArray(report.size) ? report.size : []
    const coordinateSystem = asString(report.coordinateSystem?.wkt) || asString(report.coordinateSystem?.proj4) || '文件未声明坐标系'
    const hasRaster = size.length === 2 && size.every((value) => Number(value) > 0)
    const rasterBbox = bboxFromCoordinates(report.cornerCoordinates)
    const elevationStats = Array.isArray(report.bands) ? report.bands.map((band, index) => ({ band: index + 1, minimum: band.statistics?.minimum, maximum: band.statistics?.maximum, mean: band.statistics?.mean, stdDev: band.statistics?.stdDev })).filter((band) => [band.minimum, band.maximum, band.mean].some((value) => Number.isFinite(Number(value)))) : []
    const demJob = { status: 'READY', coverageStatus: 'PENDING', resultSummary: '已读取 DEM 栅格元数据和高程统计，项目范围覆盖率与坡度等待空间任务；坡向为选填参考项。', source: 'backend', rasterBbox, coordinateSystem, elevationStats }
    return {
      status: hasRaster ? 'QUALITY_REVIEW' : 'NEEDS_MAPPING',
      demJob,
      notes: [hasRaster ? `已使用 GDAL 读取 DEM 栅格 ${size[0]} × ${size[1]}。` : 'GDAL 未读取到有效栅格尺寸。', '项目范围覆盖率、坡度和高程统计需要绑定项目空间范围后执行；坡向为选填参考项。'],
      qualityReport: {
        calculationSource: 'backend', coordinateSystem, featureCount: hasRaster ? `${size[0]} × ${size[1]} 像元` : undefined, errorCount: hasRaster ? 0 : 1, warningCount: coordinateSystem === '文件未声明坐标系' ? 1 : 0, generatedAt: now(),
        checks: [
          { key: 'gdal-raster', label: 'DEM 栅格解析', status: hasRaster ? 'PASS' : 'WARNING', detail: hasRaster ? `已读取 ${size[0]} × ${size[1]} 像元。` : '没有读取到有效栅格尺寸。', source: 'backend' },
          { key: 'raster-crs', label: '坐标系声明', status: coordinateSystem === '文件未声明坐标系' ? 'WARNING' : 'PASS', detail: coordinateSystem === '文件未声明坐标系' ? '文件未声明坐标系，空间统计前需要确认。' : '已读取栅格坐标系。', source: 'backend' },
          { key: 'raster-coverage', label: '项目范围覆盖率', status: 'PENDING', detail: '项目空间范围绑定后执行覆盖率计算。', source: 'backend' },
        ],
      },
      metadata: { parser: 'gdal/gdalinfo', raster: { size, driverShortName: report.driverShortName, cornerCoordinates: report.cornerCoordinates, bbox: rasterBbox, coordinateSystem, elevationStats }, fileName: sourceFileName, archiveEntry, gisInputPath: filePath },
    }
  } catch (error) {
    const detail = gisCommandError(GDALINFO_BIN, 'GDAL 栅格解析服务', error)
    return { status: 'NEEDS_MAPPING', demJob: { status: 'UNFILLED', coverageStatus: 'PENDING', resultSummary: detail, source: 'backend' }, notes: [detail], qualityReport: qualityFailure('DEM 栅格解析', detail), metadata: { parser: 'gdal/gdalinfo', parserStatus: 'BLOCKED', fileName: sourceFileName, archiveEntry, gisInputPath: filePath } }
  }
}

function taskBookFieldValue(text, labels) {
  const labelPattern = labels.map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  const match = text.match(new RegExp(`(?:^|\\n)\\s*(?:[-*]\\s*)?(?:${labelPattern})\\s*[：:]\\s*([^\\n\\r]+)`, 'i'))
  const value = asString(match?.[1]).replace(/^[|｜]+|[|｜]+$/g, '').trim()
  if (!value || /待确认|待补充|待定|未提供|未填写|无/.test(value)) return ''
  return value
}

function extractTaskBookFields(text) {
  const content = asString(text).replace(/^\uFEFF/u, '').replace(/([\u3400-\u9fff])[ \t]{2,}(?=[\u3400-\u9fff])/gu, '$1')
  const projectName = taskBookFieldValue(content, ['项目名称', '项目名'])
  const constructionLocation = taskBookFieldValue(content, ['建设地点', '实施地点'])
    || content.match(/本次作业设计地点\s*[：:]\s*([^，。\n]+)/u)?.[1]?.trim()
    || ''
  const constructionUnit = taskBookFieldValue(content, ['建设单位', '实施单位', '委托单位'])
  const areaWithUnitLabel = content.match(/(?:^|\n)\s*(?:建设规模|项目规模|计划面积)\s*[（(]\s*(公顷|亩|平方米|㎡)\s*[）)]\s*[：:]\s*([\d,.]+)/u)
  const narrativeArea = content.match(/本次作业设计地点[^\n]{0,100}?面积共计\s*([\d,.]+)\s*(亩|公顷|平方米|㎡)/u)
  const plannedAreaRaw = areaWithUnitLabel
    ? areaWithUnitLabel[2] + areaWithUnitLabel[1]
    : taskBookFieldValue(content, ['建设规模', '项目规模', '计划面积']) || (narrativeArea ? narrativeArea[1] + narrativeArea[2] : '')
  const areaMatch = plannedAreaRaw.replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*(公顷|亩|平方米|㎡|ha|m²|m2)/iu)
  const areaNumber = Number(areaMatch?.[1])
  const areaUnit = areaMatch?.[2]?.toLowerCase()
  const plannedArea = !areaMatch || !Number.isFinite(areaNumber) || areaNumber <= 0
    ? ''
    : areaUnit === '亩'
      ? (areaNumber / 15).toFixed(4)
      : ['平方米', '㎡', 'm²', 'm2'].includes(areaUnit)
        ? (areaNumber / 10000).toFixed(4)
        : areaMatch[1]
  const duration = taskBookFieldValue(content, ['建设期限', '实施期限', '项目期限'])
  const dates = duration.match(/(\d{4}[-/.]\d{1,2}[-/.]\d{1,2})\s*(?:至|到|—|-)\s*(\d{4}[-/.]\d{1,2}[-/.]\d{1,2})/)
  const investmentWithUnitLabel = content.match(/(?:^|\n)\s*(?:投资金额|项目投资|总投资|计划投资)\s*[（(]\s*(万元|元)\s*[）)]\s*[：:]\s*([\d,.]+)/u)
  const investmentRaw = investmentWithUnitLabel
    ? investmentWithUnitLabel[2] + investmentWithUnitLabel[1]
    : taskBookFieldValue(content, ['投资金额', '项目投资', '总投资', '计划投资'])
      || content.match(/共需投入\s*([\d,.]+\s*万元)/u)?.[1]
      || ''
  const investmentMatch = investmentRaw.replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*(万元|元)/u)
  const investment = investmentMatch?.[2] === '万元'
    ? investmentMatch[1]
    : investmentMatch?.[2] === '元'
      ? (Number(investmentMatch[1]) / 10000).toFixed(4)
      : ''
  const projectType = taskBookFieldValue(content, ['作业类型', '项目类型', '建设类型'])
    || (/森林可持续经营试点/u.test(projectName) && /本次抚育间伐面积/u.test(content) ? '森林可持续经营试点（森林抚育间伐）' : '')
  const purpose = content.match(/(?:^|\n)1\.1\s*设计目的\s*\n([^\n]+)/u)?.[1]?.trim() || ''
  const overallGoal = taskBookFieldValue(content, ['目标', '建设目标', '总体目标'])
    || (purpose ? purpose.split('。')[0].trim() + '。' : '')
  const hasAppendix = /(?:^|\n)附表\s*[：:]/u.test(content) || /(?:^|\n)附图\s*[：:]/u.test(content)
  const appendixNames = ['作业设计汇总表', '作业设计一览表', '作业设计图'].filter((name) => content.includes(name))
  const deliveryScope = taskBookFieldValue(content, ['成果范围', '交付范围', '成果要求'])
    || (hasAppendix && appendixNames.length ? appendixNames.join('、') : '')
  const scopeCountMatch = content.match(/(?:区划分为|划分为|分为|共(?:计)?有)\s*(\d+)\s*个小班/u)
  const scopeAreaMatch = content.match(/(?:抚育间伐面积共计|面积共计|面积合计)\s*([\d,.]+)\s*亩/u)
  const expectedSmallClassCount = Number(scopeCountMatch?.[1])
  const plannedAreaMu = Number(scopeAreaMatch?.[1]?.replace(/,/g, ''))
  const scope = Number.isFinite(expectedSmallClassCount) && expectedSmallClassCount > 0 || Number.isFinite(plannedAreaMu) && plannedAreaMu > 0
    ? {
      expectedSmallClassCount: Number.isFinite(expectedSmallClassCount) && expectedSmallClassCount > 0 ? expectedSmallClassCount : undefined,
      plannedAreaMu: Number.isFinite(plannedAreaMu) && plannedAreaMu > 0 ? plannedAreaMu : undefined,
      plannedAreaHa: Number.isFinite(plannedAreaMu) && plannedAreaMu > 0 ? Number((plannedAreaMu / 15).toFixed(4)) : undefined,
      source: '任务书原文',
    }
    : undefined
  const values = { projectName, constructionLocation, constructionUnit, plannedArea, startDate: dates?.[1] || '', endDate: dates?.[2] || '', investment, projectType, overallGoal, deliveryScope }
  const labels = TASK_BOOK_FIELD_LABELS
  const missingKeys = Object.entries(values).filter(([, value]) => !value).map(([key]) => key)
  return { values, scope, missingLabels: [...new Set(missingKeys.map((key) => labels[key]))] }
}

function textAnalysis(type, buffer) {
  const text = buffer.toString('utf8')
  if (type === 'DEM') {
    const coverageMatch = text.match(/覆盖率\s*[：:]\s*(\d+(?:\.\d+)?)\s*%/)
    const coveragePercent = coverageMatch ? Number(coverageMatch[1]) : undefined
    const missingArea = text.match(/未覆盖范围\s*[：:]\s*([^\n]+)/)?.[1]?.trim()
    const coverageStatus = coveragePercent == null ? 'PENDING' : coveragePercent >= 100 ? 'COMPLETE' : 'PARTIAL'
    return {
      status: 'QUALITY_REVIEW',
      notes: coveragePercent == null ? ['DEM 文件已接收，等待 GIS 服务计算项目范围覆盖率。'] : [`已读取 DEM 覆盖率 ${coveragePercent}%。`],
      qualityReport: {
        calculationSource: 'backend', coordinateSystem: '待 GIS 服务确认', featureCount: coveragePercent == null ? undefined : `项目范围覆盖率 ${coveragePercent}%`,
        errorCount: 0, warningCount: coverageStatus === 'COMPLETE' ? 0 : 1, generatedAt: now(),
        checks: [{ key: 'dem-coverage', label: 'DEM 覆盖状态', status: coverageStatus === 'COMPLETE' ? 'PASS' : 'WARNING', detail: coveragePercent == null ? '当前文件未提供可解析的覆盖率。' : `已读取覆盖率 ${coveragePercent}%。${missingArea ? ` ${missingArea}` : ''}`, source: 'backend' }],
      },
      metadata: { parser: 'text-dem', coveragePercent, coverageStatus, missingArea },
    }
  }
  if (type !== 'TASK_BOOK') return { status: 'QUALITY_REVIEW', notes: ['文件已保存，等待对应解析器生成结构化字段。'], qualityReport: qualityFailure('解析状态', '文件已保存，当前格式需要对应文档解析器。'), metadata: { parser: 'binary-file-received' } }
  const extracted = extractTaskBookFields(text)
  const missing = extracted.missingLabels
  return {
    status: missing.length ? 'NEEDS_MAPPING' : 'QUALITY_REVIEW',
    notes: missing.length ? [`任务书字段待补充或人工确认：${missing.join('、')}`] : ['已完成服务端任务书字段提取和质量检查。'],
    qualityReport: {
      calculationSource: 'backend', coordinateSystem: '不适用', errorCount: 0, warningCount: missing.length ? 1 : 0, generatedAt: now(), extractedFields: extracted.values, scope: extracted.scope,
      checks: [{ key: 'task-book-fields', label: '任务书关键字段', status: missing.length ? 'WARNING' : 'PASS', detail: missing.length ? `待补充或人工确认：${missing.join('、')}` : '已完成项目名称、地点、规模、期限、投资、作业类型和交付范围提取。', source: 'backend' }],
    },
    metadata: { parser: 'text', length: text.length, extractedFields: extracted.values, sourceExtractedFields: extracted.values, scope: extracted.scope, missingFields: missing },
  }
}

function decodeXmlText(value) {
  return String(value || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
}

function docxXmlToText(xml) {
  return decodeXmlText(xml
    .replace(/<w:tab[^>]*\/>/g, '\t')
    .replace(/<w:(?:br|cr)[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, ''))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

async function convertOfficeFile(filePath, targetFormat, outputExtension) {
  if (!executableConfigured(OFFICE_BIN)) throw new Error(`文档转换服务未配置（${OFFICE_BIN}）`)
  const outputDir = await mkdtemp(join(tmpdir(), 'forest-quality-document-'))
  const userProfile = pathToFileURL(join(outputDir, 'libreoffice-profile')).href
  try {
    try {
      await execFileAsync(OFFICE_BIN, [`-env:UserInstallation=${userProfile}`, '--headless', '--nologo', '--nodefault', '--norestore', '--convert-to', targetFormat, '--outdir', outputDir, filePath], { timeout: DOCUMENT_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024 })
    } catch (error) {
      throw new Error(`LibreOffice 文档转换失败：${error instanceof Error ? error.message : '未知错误'}`)
    }
    const outputPath = join(outputDir, `${basename(filePath, extname(filePath))}.${outputExtension}`)
    if (!existsSync(outputPath)) throw new Error(`LibreOffice 未生成预期文件（${outputExtension}）`)
    return await readFile(outputPath)
  } finally {
    await rm(outputDir, { recursive: true, force: true })
  }
}

async function extractPdfText(filePath) {
  try {
    const usePdfToText = executableConfigured(PDFTOTEXT_BIN)
    if (!usePdfToText && (!executableConfigured(PYTHON_BIN) || !existsSync(PDF_TEXT_SCRIPT))) throw new Error('pdftotext 和 Python pypdf 均不可用')
    const command = usePdfToText ? PDFTOTEXT_BIN : PYTHON_BIN
    const args = usePdfToText ? ['-layout', '-enc', 'UTF-8', filePath, '-'] : [PDF_TEXT_SCRIPT, filePath]
    const { stdout } = await execFileAsync(command, args, { timeout: DOCUMENT_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 })
    return stdout
  } catch (error) {
    throw new Error(`PDF 文本解析失败：${error instanceof Error ? error.message : '未知错误'}`)
  }
}

async function readDocxXml(filePath) {
  if (executableConfigured(ARCHIVE_BIN)) {
    const { stdout } = await execFileAsync(ARCHIVE_BIN, ['-p', filePath, 'word/document.xml'], { timeout: DOCUMENT_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024 })
    return stdout
  }
  if (executableConfigured(PYTHON_BIN)) {
    const script = "import sys,zipfile; sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]))"
    const { stdout } = await execFileAsync(PYTHON_BIN, ['-c', script, filePath, 'word/document.xml'], { timeout: DOCUMENT_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024 })
    return stdout
  }
  throw new Error(`DOCX 文档读取工具未配置（${ARCHIVE_BIN} 或 ${PYTHON_BIN}）`)
}

async function extractDocxText(filePath) {
  try {
    const stdout = await readDocxXml(filePath)
    const text = docxXmlToText(stdout)
    if (!text) throw new Error('DOCX 文档正文为空')
    return text
  } catch (error) {
    throw new Error(`DOCX 文本解析失败：${error instanceof Error ? error.message : '未知错误'}`)
  }
}

async function analyzeWordPriceBasis(filePath, sourceFileName, includeCsv = false) {
  const xml = await readDocxXml(filePath)
  const tables = [...xml.matchAll(/<w:tbl(?:\s[^>]*)?>[\s\S]*?<\/w:tbl>/g)].map(([table]) =>
    [...table.matchAll(/<w:tr(?:\s[^>]*)?>[\s\S]*?<\/w:tr>/g)].map(([row]) =>
      [...row.matchAll(/<w:tc(?:\s[^>]*)?>[\s\S]*?<\/w:tc>/g)].map(([cell]) =>
        decodeXmlText([...cell.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map(([, value]) => value).join('')).trim(),
      ),
    ),
  )
  const quote = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`
  const toCsv = (table, index) => [table[index], ...table.slice(index + 1).filter((row) => row.some((cell) => cell.trim()))].map((row) => row.map(quote).join(',')).join('\n')
  const libraryCandidates = tables.flatMap((table) => table.map((headers, index) => ({ table, headers, index,
    score: [PRICE_LIBRARY_ALIASES.quotaCode, PRICE_LIBRARY_ALIASES.workItem, PRICE_LIBRARY_ALIASES.unit, PRICE_LIBRARY_ALIASES.basePrice, PRICE_LIBRARY_ALIASES.quotaBasis, PRICE_LIBRARY_ALIASES.priceDate].filter((aliases) => findHeader(headers, aliases)).length,
  })))
  const bestLibrary = libraryCandidates.sort((left, right) => right.score - left.score)[0]
  if (bestLibrary && bestLibrary.score >= 4 && findHeader(bestLibrary.headers, PRICE_LIBRARY_ALIASES.quotaCode) && findHeader(bestLibrary.headers, PRICE_LIBRARY_ALIASES.basePrice)) {
    const analysis = priceLibraryAnalysis(Buffer.from(toCsv(bestLibrary.table, bestLibrary.index), 'utf8'))
    return { ...analysis, notes: [`已读取 Word 中的通用定额价格表。`, ...(analysis.notes || [])], metadata: { ...(analysis.metadata || {}), parser: 'docx-price-library', sourceFileName, tableCount: tables.length }, ...(includeCsv ? { csv: toCsv(bestLibrary.table, bestLibrary.index) } : {}) }
  }
  const requiredHeaders = ['费用项', '单位', '工程量', '单价', '定额依据', '价格来源', '价格日期']
  const candidates = tables.flatMap((table) => table.map((headers, index) => ({ table, headers, index, score: requiredHeaders.filter((header) => findHeader(headers, header === '单价' ? ['单价', '单价_元', '含税单价_元'] : [header])).length })))
  const best = candidates.sort((left, right) => right.score - left.score)[0]
  if (!best || best.score < requiredHeaders.length) {
    const missing = requiredHeaders.filter((header) => !findHeader(best?.headers || [], header === '单价' ? ['单价', '单价_元', '含税单价_元'] : [header]))
    const detail = `Word 已保存，但未找到完整的概算明细表。请提供含${missing.join('、')}列的表格，或上传 Excel / CSV 明细。`
    return { status: 'NEEDS_MAPPING', notes: [detail], qualityReport: qualityFailure('Word 概算价格明细', detail), metadata: { parser: 'docx-budget-table', sourceFileName, tableCount: tables.length, missingHeaders: missing } }
  }
  const csv = [best.headers, ...best.table.slice(best.index + 1).filter((row) => row.some((cell) => cell.trim()))].map((row) => row.map(quote).join(',')).join('\n')
  const analysis = budgetPriceAnalysis(Buffer.from(csv, 'utf8'))
  return { ...analysis, notes: [`已读取 Word 中的概算价格明细表。`, ...(analysis.notes || [])], metadata: { ...(analysis.metadata || {}), parser: 'docx-budget-table', sourceFileName, tableCount: tables.length }, ...(includeCsv ? { csv } : {}) }
}

function documentTextAnalysis(type, text, parser, sourceFileName) {
  const content = asString(text)
  if (!content) throw new Error('文档未提取到可读文本')
  const analysis = textAnalysis(type, Buffer.from(content, 'utf8'))
  return {
    ...analysis,
    notes: [`已使用 ${parser} 提取文档文本。`, ...(analysis.notes || [])],
    metadata: { ...(analysis.metadata || {}), parser, sourceFileName, extractedCharacterCount: content.length },
  }
}

function normalizeTaskBookFields(fields) {
  const normalized = Object.fromEntries(TASK_BOOK_FIELD_KEYS.map((key) => {
    const value = asString(fields?.[key]).trim()
    return [key, /^(待确认|待补充|待定|未提供|未填写|文档中补充|无)$/u.test(value) ? '' : value]
  }))
  if (normalized.plannedArea && (!Number.isFinite(Number(normalized.plannedArea)) || Number(normalized.plannedArea) <= 0)) {
    throw new HttpError(422, '计划面积必须是大于 0 的数字。', 'TASK_BOOK_FIELDS_INVALID', { fields: { plannedArea: '请输入大于 0 的数字' } })
  }
  if (normalized.investment && (!Number.isFinite(Number(normalized.investment)) || Number(normalized.investment) < 0)) {
    throw new HttpError(422, '计划投资必须是大于等于 0 的数字。', 'TASK_BOOK_FIELDS_INVALID', { fields: { investment: '请输入合法金额' } })
  }
  if (normalized.startDate && normalized.endDate && normalized.endDate < normalized.startDate) {
    throw new HttpError(422, '建设结束日期不能早于建设开始日期。', 'TASK_BOOK_FIELDS_INVALID', { fields: { endDate: '结束日期不能早于开始日期' } })
  }
  return normalized
}

function confirmTaskBookFields(projectId, fields, actor) {
  const { project, row } = ensurePackage(projectId)
  if (row.status === 'READY_FOR_DESIGN') throw new HttpError(409, '数据包已经确认，当前版本不能修改任务书字段。请基于新项目版本重新接入资料。', 'DATA_PACKAGE_VERSION_LOCKED')
  const dataset = db.prepare('SELECT * FROM datasets WHERE package_id = ? AND type = ?').get(row.id, 'TASK_BOOK')
  if (!dataset?.file_name) throw new HttpError(409, '请先上传任务书或委托文件。', 'TASK_BOOK_REQUIRED')
  const normalized = normalizeTaskBookFields(fields)
  const previousQuality = parseJson(dataset.quality_report_json, {}) || {}
  const previousMetadata = parseJson(dataset.metadata_json, {}) || {}
  const previousScope = previousQuality.scope || previousMetadata.scope || {}
  const authoritativeAreaHa = numericValue(previousScope.plannedAreaHa)
  if (authoritativeAreaHa != null) normalized.plannedArea = authoritativeAreaHa.toFixed(4)
  const missing = TASK_BOOK_FIELD_KEYS.filter((key) => !normalized[key])
  if (missing.length) {
    throw new HttpError(422, `请补齐任务书关键信息：${missing.map((key) => TASK_BOOK_FIELD_LABELS[key]).join('、')}。`, 'TASK_BOOK_FIELDS_REQUIRED', {
      missingFields: missing,
      missingLabels: missing.map((key) => TASK_BOOK_FIELD_LABELS[key]),
    })
  }
  const timestamp = now()
  const previousNotes = parseJson(dataset.notes_json, []) || []
  const fieldMapping = {
    datasetId: dataset.id,
    mapping: Object.fromEntries(TASK_BOOK_FIELD_KEYS.map((key) => [TASK_BOOK_FIELD_LABELS[key], '人工补充/确认'])),
    missingRequiredFields: [],
    confirmed: true,
  }
  const qualityReport = {
    ...previousQuality,
    extractedFields: normalized,
    sourceExtractedFields: previousQuality.sourceExtractedFields || previousMetadata.sourceExtractedFields || previousMetadata.extractedFields,
    scope: previousQuality.scope || previousMetadata.scope,
    errorCount: 0,
    warningCount: 0,
    generatedAt: timestamp,
    checks: [{ key: 'task-book-fields', label: '任务书关键字段', status: 'PASS', detail: '已由经办人补充或核对关键字段。', source: 'backend' }],
  }
  const metadata = {
    ...previousMetadata,
    extractedFields: normalized,
    sourceExtractedFields: previousMetadata.sourceExtractedFields || previousMetadata.extractedFields,
    scope: previousMetadata.scope || previousQuality.scope,
    missingFields: [],
    manualFieldsConfirmed: true,
    manualFieldsConfirmedAt: timestamp,
  }
  const notes = [...new Set([...previousNotes, '任务书关键字段已由经办人补充或核对。'])]
  db.prepare('UPDATE datasets SET status = ?, updated_at = ?, metadata_json = ?, field_mapping_json = ?, quality_report_json = ?, notes_json = ? WHERE id = ?')
    .run('QUALITY_REVIEW', timestamp, json(metadata), json(fieldMapping), json(qualityReport), json(notes), dataset.id)
  const nextStatus = row.issues_acknowledged ? 'NEEDS_CONFIRMATION' : 'NEEDS_REVIEW'
  db.prepare('UPDATE data_packages SET status = ?, last_updated_at = ? WHERE id = ?').run(nextStatus, timestamp, row.id)
  appendAudit(row.id, project.version, '确认任务书关键字段', `已补充或核对任务书关键字段：${TASK_BOOK_FIELD_KEYS.map((key) => TASK_BOOK_FIELD_LABELS[key]).join('、')}。`, actor || '系统用户')
  return getPackage(projectId)
}

async function previewTaskBook(req) {
  const body = await readBody(req)
  const parts = parseMultipart(body, req.headers['content-type'] || '')
  const filePart = parts.find((part) => part.fileName)
  if (!filePart || !filePart.buffer.length) throw new HttpError(400, '请选择作业设计任务书。', 'FILE_REQUIRED')
  const fileName = safeFileName(filePart.fileName)
  const extension = extname(fileName).toLowerCase()
  if (!['.pdf', '.doc', '.docx'].includes(extension)) throw new HttpError(422, '请上传 PDF、DOC 或 DOCX 格式的作业设计任务书。', 'TASK_BOOK_FORMAT_INVALID')

  const previewDir = await mkdtemp(join(tmpdir(), 'forest-quality-taskbook-preview-'))
  try {
    const filePath = join(previewDir, fileName)
    await writeFile(filePath, filePart.buffer)
    const analysis = await analyzeUploadedFile('TASK_BOOK', fileName, filePart.buffer, filePath)
    return {
      fileName,
      status: analysis.status,
      extractedFields: analysis.qualityReport?.extractedFields || {},
      scope: analysis.metadata?.scope || analysis.qualityReport?.scope,
      missingFields: analysis.metadata?.missingFields || [],
      notes: analysis.notes || [],
      parser: analysis.metadata?.parser,
      parserStatus: analysis.metadata?.parserStatus,
    }
  } finally {
    await rm(previewDir, { recursive: true, force: true })
  }
}

function spreadsheetAnalysis(type, buffer, sourceFileName) {
  if (type === 'SEEDLING_QUOTE') {
    const analysis = csvAnalysis(type, buffer)
    return { ...analysis, notes: [`已使用 LibreOffice 读取工作簿活动表。`, ...(analysis.notes || [])], metadata: { ...(analysis.metadata || {}), parser: 'libreoffice-calc-csv', sourceFileName, sheetScope: 'active' } }
  }
  const { headers, rows } = parseCsv(buffer)
  return {
    status: 'NEEDS_MAPPING',
    notes: [`已使用 LibreOffice 读取工作簿活动表，共 ${rows.length} 条记录；当前资源调查字段仍需绑定业务模板。`],
    qualityReport: {
      calculationSource: 'backend', coordinateSystem: '不适用', featureCount: `${rows.length} 条记录`, errorCount: 0, warningCount: 1, generatedAt: now(),
      checks: [{ key: 'survey-schema', label: '资源调查字段', status: 'WARNING', detail: '已读取工作簿内容，等待资源调查字段模板绑定。', source: 'backend' }],
    },
    metadata: { parser: 'libreoffice-calc-csv', sourceFileName, sheetScope: 'active', recordCount: rows.length, headers },
  }
}

function qualityFailure(label, detail) {
  return { calculationSource: 'backend', coordinateSystem: '待确认', errorCount: 1, warningCount: 0, generatedAt: now(), checks: [{ key: 'parse', label, status: 'WARNING', detail, source: 'backend' }] }
}

async function analyzeUploadedFile(type, fileName, buffer, filePath) {
  let gisInput
  if (extname(fileName).toLowerCase() === '.zip' && ['SMALL_CLASS_VECTOR', 'DEM'].includes(type)) {
    try {
      gisInput = await resolveGisInput(type, fileName, filePath)
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'GIS 压缩包无法读取。'
      return { status: 'NEEDS_MAPPING', notes: [detail], qualityReport: qualityFailure('GIS 压缩包解析', detail), metadata: { parser: 'zip-gis-input', parserStatus: 'BLOCKED', fileName } }
    }
  } else {
    gisInput = { fileName, filePath, sourceFileName: fileName, outputRoot: filePath }
  }
  const effectiveFileName = gisInput.fileName
  const effectivePath = gisInput.filePath
  const extension = extname(effectiveFileName).toLowerCase()
  if (extension === '.shp' && !effectivePath.startsWith('/vsizip/')) {
    const fileStem = effectivePath.slice(0, -extname(effectivePath).length)
    const missingComponents = ['.shx', '.dbf'].filter((component) => !existsSync(`${fileStem}${component}`) && !existsSync(`${fileStem}${component.toUpperCase()}`))
    if (missingComponents.length) {
      const detail = `SHP 文件缺少配套文件：${missingComponents.join('、')}。请将同名 .shp、.shx、.dbf（建议同时包含 .prj）打包为 ZIP 后重新上传。`
      return {
        status: 'NEEDS_MAPPING',
        notes: [detail],
        qualityReport: qualityFailure('小班矢量文件完整性', detail),
        metadata: { parser: 'shapefile-components', parserStatus: 'BLOCKED', reason: 'MISSING_SHAPEFILE_COMPONENTS', missingComponents, sourceFileName: gisInput.sourceFileName },
      }
    }
  }
  if (extension === '.csv') return csvAnalysis(type, buffer)
  if (extension === '.json' || extension === '.geojson') {
    const analysis = geoJsonAnalysis(buffer)
    return { ...analysis, metadata: { ...(analysis.metadata || {}), sourcePath: filePath } }
  }
  if (extension === '.md' || extension === '.txt') return textAnalysis(type, buffer)
  if (extension === '.pdf') {
    try {
      return documentTextAnalysis(type, await extractPdfText(filePath), 'pdftotext', fileName)
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'PDF 文本解析失败。'
      return { status: 'NEEDS_MAPPING', notes: [detail], qualityReport: qualityFailure('PDF 文档解析', detail), metadata: { parser: 'pdftotext', parserStatus: 'BLOCKED', sourceFileName: fileName } }
    }
  }
  if (extension === '.docx' || extension === '.docm') {
    try {
      if (type === 'SEEDLING_QUOTE') return await analyzeWordPriceBasis(filePath, fileName)
      return documentTextAnalysis(type, await extractDocxText(filePath), 'DOCX XML', fileName)
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Word 文档解析失败。'
      return { status: 'NEEDS_MAPPING', notes: [detail], qualityReport: qualityFailure('Word 文档解析', detail), metadata: { parser: 'docx-xml', parserStatus: 'BLOCKED', sourceFileName: fileName } }
    }
  }
  if (extension === '.doc' || extension === '.rtf') {
    try {
      if (type === 'SEEDLING_QUOTE' && extension === '.doc') {
        const converted = await convertOfficeFile(filePath, 'docx', 'docx')
        const convertedPath = `${filePath}.docx`
        try { await writeFile(convertedPath, converted, { flag: 'wx' }); return await analyzeWordPriceBasis(convertedPath, fileName) }
        finally { await rm(convertedPath, { force: true }) }
      }
      return documentTextAnalysis(type, (await convertOfficeFile(filePath, 'txt:Text', 'txt')).toString('utf8'), 'LibreOffice Writer', fileName)
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Word 文档解析失败。'
      return { status: 'NEEDS_MAPPING', notes: [detail], qualityReport: qualityFailure('Word 文档解析', detail), metadata: { parser: 'libreoffice-writer', parserStatus: 'BLOCKED', sourceFileName: fileName } }
    }
  }
  if (extension === '.xlsx' || extension === '.xls' || extension === '.ods') {
    try {
      return spreadsheetAnalysis(type, await convertOfficeFile(filePath, 'csv', 'csv'), fileName)
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Excel 文档解析失败。'
      return { status: 'NEEDS_MAPPING', notes: [detail], qualityReport: qualityFailure('Excel 文档解析', detail), metadata: { parser: 'libreoffice-calc-csv', parserStatus: 'BLOCKED', sourceFileName: fileName } }
    }
  }
  if (['.shp', '.gdb', '.dbf'].includes(extension)) return analyzeGdalVector(type, effectiveFileName, effectivePath, gisInput.sourceFileName, gisInput.outputRoot, gisInput.archiveEntry)
  if (type === 'DEM' && ['.tif', '.tiff', '.asc'].includes(extension)) return analyzeGdalRaster(type, effectiveFileName, effectivePath, gisInput.sourceFileName, gisInput.outputRoot, gisInput.archiveEntry)
  return {
    status: 'NEEDS_MAPPING',
    notes: ['文件已保存，当前服务未启用该格式的结构化解析器；请完成解析器配置后再进行质量确认。'],
    qualityReport: qualityFailure('解析器状态', `已接收 ${extension || '未知'} 文件，等待对应解析器。`),
    metadata: { parser: 'file-received', extension },
  }
}

function packageStatus(row, datasets) {
  if (row.status === 'READY_FOR_DESIGN') return row.status
  if (!datasets.some((dataset) => dataset.fileName)) return 'EMPTY'
  return row.issues_acknowledged ? 'NEEDS_CONFIRMATION' : 'NEEDS_REVIEW'
}

function rowToDataset(row) {
  return {
    id: row.id, type: row.type, label: row.label, description: row.description, required: Boolean(row.required), source: row.source, format: row.format,
    fileName: row.file_name || undefined, fileSize: row.file_size == null ? undefined : formatBytes(row.file_size), updatedAt: row.updated_at || undefined, status: row.status,
    metadata: parseJson(row.metadata_json, undefined), fieldMapping: parseJson(row.field_mapping_json, undefined), qualityReport: parseJson(row.quality_report_json, undefined), notes: parseJson(row.notes_json, undefined),
  }
}
function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
function rowToPackage(row) {
  const datasetRows = db.prepare('SELECT * FROM datasets WHERE package_id = ? ORDER BY required DESC, type').all(row.id)
  const datasets = datasetRows.map(rowToDataset)
  return {
    id: row.id, projectId: row.project_id, projectVersion: row.project_version, status: packageStatus(row, datasets), datasets,
    demJob: parseJson(row.dem_job_json, defaultDemJob()), issuesAcknowledged: Boolean(row.issues_acknowledged),
    confirmedBy: row.confirmed_by || undefined, confirmedAt: row.confirmed_at || undefined, lastUpdatedAt: row.last_updated_at,
  }
}
function getPackage(projectId) {
  const { row } = ensurePackage(projectId)
  return rowToPackage(row)
}

function spatialReferenceKey(value) {
  const text = asString(value).toLowerCase()
  if (!text || /未声明|待确认|csv 未提供/.test(text)) return undefined
  const epsg = text.match(/epsg[^0-9]*(\d{3,6})|authority[^0-9]*(\d{3,6})/i)
  return epsg ? `epsg:${epsg[1] || epsg[2]}` : text.includes('wgs 84') || text.includes('wgs84') || text.includes('crs84') || text.includes('4326') ? 'epsg:4326' : text ? text.slice(0, 120) : undefined
}

function bboxIntersectionCoverage(sourceBbox, targetBbox) {
  if (!sourceBbox || !targetBbox) return undefined
  const sourceWidth = Math.max(0, sourceBbox[2] - sourceBbox[0])
  const sourceHeight = Math.max(0, sourceBbox[3] - sourceBbox[1])
  const sourceArea = sourceWidth * sourceHeight
  if (!sourceArea) return undefined
  const width = Math.max(0, Math.min(sourceBbox[2], targetBbox[2]) - Math.max(sourceBbox[0], targetBbox[0]))
  const height = Math.max(0, Math.min(sourceBbox[3], targetBbox[3]) - Math.max(sourceBbox[1], targetBbox[1]))
  return Math.max(0, Math.min(100, (width * height / sourceArea) * 100))
}

async function calculateVectorCoverage(vectorMetadata, vectorBbox, rasterBbox, coordinateSystem) {
  const vectorPath = vectorMetadata.spatialGeoJsonPath || vectorMetadata.sourcePath
  if (vectorPath && !vectorPath.startsWith('/vsizip/') && existsSync(vectorPath)) {
    try {
      const value = JSON.parse((await readFile(vectorPath)).toString('utf8'))
      const features = value.type === 'FeatureCollection' ? value.features || [] : value.type === 'Feature' ? [value] : []
      const exact = geoJsonCoverage(features, rasterBbox, coordinateSystem)
      if (exact) return { ...exact, exact: true }
    } catch {
      // 保留包络框计算作为明确的降级结果；原文件和错误状态仍然保留。
    }
  }
  const coveragePercent = bboxIntersectionCoverage(vectorBbox, rasterBbox)
  return coveragePercent == null ? undefined : { coveragePercent, method: 'bbox-intersection', exact: false }
}

function rasterReportSummary(report) {
  const band = Array.isArray(report?.bands) ? report.bands[0] : undefined
  const metadata = band?.metadata?.[''] || {}
  const statistics = [band?.minimum, band?.maximum, band?.mean].some((value) => Number.isFinite(Number(value)))
    ? { minimum: band.minimum, maximum: band.maximum, mean: band.mean, stdDev: band.stdDev }
    : undefined
  const validPercent = Number(metadata.STATISTICS_VALID_PERCENT)
  return {
    size: Array.isArray(report?.size) ? report.size : undefined,
    bbox: bboxFromCoordinates(report?.cornerCoordinates),
    coordinateSystem: asString(report?.coordinateSystem?.wkt) || asString(report?.coordinateSystem?.proj4) || undefined,
    statistics,
    validPercent: Number.isFinite(validPercent) ? validPercent : undefined,
  }
}

async function runDemSpatialTask(projectId, vectorRow, vectorMetadata, demRow, demMetadata) {
  const vectorCutline = vectorMetadata.spatialGeoJsonPath || vectorMetadata.sourcePath
  const demInput = demMetadata.gisInputPath || demRow.file_path
  if (!vectorCutline || !existsSync(vectorCutline)) return { status: 'PENDING', method: 'gdalwarp-cutline+gdaldem', reason: '等待小班空间边界 GeoJSON 成果。' }
  if (!demInput || (!demInput.startsWith('/vsizip/') && !existsSync(demInput))) return { status: 'PENDING', method: 'gdalwarp-cutline+gdaldem', reason: '等待可读取的 DEM 空间输入。' }
  if (!executableConfigured(GDALWARP_BIN) || !executableConfigured(GDALDEM_BIN)) return { status: 'PENDING', method: 'gdalwarp-cutline+gdaldem', reason: 'DEM 裁切或坡度派生工具未配置；坡向结果为选填参考。' }

  const spatialRoot = join(EXPORT_ROOT, 'spatial', safeFileName(projectId))
  await mkdir(spatialRoot, { recursive: true })
  const clippedPath = join(spatialRoot, 'dem-clipped.tif')
  const slopePath = join(spatialRoot, 'slope.tif')
  const aspectPath = join(spatialRoot, 'aspect.tif')
  const clearRasterArtifacts = async (outputPath) => {
    for (const artifactPath of [outputPath, `${outputPath}.aux.xml`, `${outputPath}.ovr`, `${outputPath}.msk`]) {
      await rm(artifactPath, { force: true })
    }
  }
  try {
    await clearRasterArtifacts(clippedPath)
    await runGisCommand(GDALWARP_BIN, ['-overwrite', '-of', 'GTiff', '-cutline', vectorCutline, '-crop_to_cutline', '-dstnodata', '-9999', '-dstalpha', demInput, clippedPath], 'GDAL 项目范围裁切服务')
  } catch (error) {
    return { status: 'BLOCKED', method: 'gdalwarp-cutline+gdaldem', reason: error instanceof Error ? error.message : '项目范围裁切失败。' }
  }

  let clipped
  try {
    clipped = rasterReportSummary(await runGisJson(GDALINFO_BIN, ['-json', '-stats', clippedPath], 'GDAL 裁切结果检查服务'))
  } catch (error) {
    return { status: 'PARTIAL', method: 'gdalwarp-cutline+gdaldem', reason: error instanceof Error ? error.message : '裁切结果检查失败。', clippedDem: { status: 'READY', fileName: basename(clippedPath), downloadPath: spatialArtifactDownloadPath(projectId, 'clippedDem') } }
  }

  const derive = async (kind, outputPath, label) => {
    try {
      await clearRasterArtifacts(outputPath)
      await runGisCommand(GDALDEM_BIN, [kind, clippedPath, outputPath, '-of', 'GTiff', '-compute_edges'], label)
      const summary = rasterReportSummary(await runGisJson(GDALINFO_BIN, ['-json', '-stats', outputPath], `${label}结果检查服务`))
      return { status: summary.statistics ? 'READY' : 'PENDING', fileName: basename(outputPath), downloadPath: spatialArtifactDownloadPath(projectId, kind), ...summary, ...(summary.statistics ? {} : { detail: '栅格已生成，但当前栅格没有足够有效像元形成统计值。' }) }
    } catch (error) {
      return { status: 'BLOCKED', fileName: basename(outputPath), downloadPath: spatialArtifactDownloadPath(projectId, kind), detail: error instanceof Error ? error.message : `${label}失败。` }
    }
  }

  const slope = await derive('slope', slopePath, 'GDAL 坡度派生服务')
  const aspect = await derive('aspect', aspectPath, 'GDAL 坡向派生服务')
  const terrain = await buildTerrainGrid(projectId, clippedPath)
  return {
    status: slope.status === 'READY' ? 'READY' : 'PARTIAL',
    method: 'gdalwarp-cutline+gdaldem',
    generatedAt: now(),
    clippedDem: { status: 'READY', fileName: basename(clippedPath), downloadPath: spatialArtifactDownloadPath(projectId, 'clippedDem'), ...clipped },
    slope,
    aspect,
    terrain,
  }
}

async function refreshDemSpatialJob(projectId) {
  const packageRow = getPackageRow(projectId)
  if (!packageRow) return
  const demRow = db.prepare('SELECT * FROM datasets WHERE package_id = ? AND type = ?').get(packageRow.id, 'DEM')
  if (!demRow?.file_path) return
  const current = parseJson(packageRow.dem_job_json, defaultDemJob()) || defaultDemJob()
  const demMetadata = parseJson(demRow.metadata_json, {}) || {}
  if (demMetadata.parserStatus === 'BLOCKED') return
  const vectorRow = db.prepare('SELECT * FROM datasets WHERE package_id = ? AND type = ?').get(packageRow.id, 'SMALL_CLASS_VECTOR')
  const vectorMetadata = parseJson(vectorRow?.metadata_json, {}) || {}
  const vectorQuality = parseJson(vectorRow?.quality_report_json, {}) || {}
  const vectorStats = vectorMetadata.spatialStats
  const vectorBbox = vectorStats?.bbox
  const vectorCrs = spatialReferenceKey(vectorQuality.coordinateSystem || vectorStats?.coordinateSystem || vectorStats?.crs)
  const raster = demMetadata.raster
  const rasterBbox = raster?.bbox
  const rasterCrs = spatialReferenceKey(raster?.coordinateSystem)
  if (!vectorBbox || !rasterBbox || !vectorCrs || !rasterCrs || vectorCrs !== rasterCrs) {
    if (demMetadata.parser === 'gdal/gdalinfo') {
      const reason = !vectorBbox ? '等待小班空间范围' : !rasterBbox ? '等待 DEM 地理范围' : !vectorCrs || !rasterCrs ? '等待确认矢量和栅格坐标系' : '矢量和栅格坐标系不一致，等待坐标转换'
      const next = { ...current, status: 'READY', coverageStatus: 'PENDING', resultSummary: `DEM 已解析，${reason}后计算项目范围覆盖率与坡度；坡向为选填参考项。`, source: 'backend', spatialTask: { status: 'PENDING', method: 'gdalwarp-cutline+gdaldem', reason } }
      db.prepare('UPDATE data_packages SET dem_job_json = ?, last_updated_at = ? WHERE id = ?').run(json(next), now(), packageRow.id)
    }
    return
  }
  const coverage = await calculateVectorCoverage(vectorMetadata, vectorBbox, rasterBbox, vectorQuality.coordinateSystem || raster?.coordinateSystem)
  if (!coverage) return
  const coveragePercent = coverage.coveragePercent
  const qualityReport = parseJson(demRow.quality_report_json, {}) || {}
  const coverageDetail = coverage.exact
    ? `已完成小班多边形与 DEM 范围相交面积计算，覆盖率约 ${coveragePercent.toFixed(2)}%。`
    : `已完成小班与 DEM 包络框交集计算，覆盖率约 ${coveragePercent.toFixed(2)}%；精确几何覆盖率待补充。`
  const qualityChecks = (qualityReport.checks || []).filter((check) => check.key !== 'raster-coverage')
  qualityChecks.push({ key: 'raster-coverage', label: '项目范围覆盖率', status: coveragePercent >= 99.99 ? 'PASS' : 'WARNING', detail: coverageDetail, source: 'backend' })
  const refreshedQualityReport = { ...qualityReport, warningCount: qualityChecks.filter((check) => check.status === 'WARNING').length, checks: qualityChecks, generatedAt: now() }
  const oldNotes = parseJson(demRow.notes_json, []) || []
  const refreshedNotes = oldNotes.filter((note) => !String(note).includes('项目范围覆盖率、坡度和高程统计需要绑定项目空间范围后执行'))
  refreshedNotes.push(coverageDetail)
  db.prepare('UPDATE datasets SET quality_report_json = ?, notes_json = ?, updated_at = ? WHERE id = ?').run(json(refreshedQualityReport), json([...new Set(refreshedNotes)]), now(), demRow.id)
  const spatialTask = await runDemSpatialTask(projectId, vectorRow, vectorMetadata, demRow, demMetadata)
  const derivedSummary = spatialTask.status === 'READY' ? `已完成项目范围 DEM 裁切和坡度派生；${spatialTask.aspect?.status === 'READY' ? '坡向结果可供参考。' : '坡向为选填参考项。'}` : spatialTask.status === 'PARTIAL' ? '项目范围 DEM 已裁切，坡度栅格结果仍待补充；坡向为选填参考项。' : 'DEM 派生任务保持待处理。'
  const coverageSummary = coverage.exact ? '已完成小班多边形与 DEM 范围相交面积计算' : '已完成小班与 DEM 包络框交集计算，精确几何覆盖率待补充'
  const next = {
    ...current,
    status: 'READY',
    coverageStatus: coveragePercent >= 99.99 ? 'COMPLETE' : 'PARTIAL',
    coveragePercent: Number(coveragePercent.toFixed(2)),
    missingArea: coveragePercent >= 99.99 ? '无' : '项目范围存在未覆盖区域，请补齐 DEM 后重新执行 GIS 解析。',
    resultSummary: `${coverageSummary}，覆盖比例约 ${coveragePercent.toFixed(2)}%；${derivedSummary}`,
    source: 'backend',
    spatialTask: { status: spatialTask.status, method: spatialTask.method, coverageMethod: coverage.method, coverageExact: coverage.exact, vectorCrs, rasterCrs, vectorBbox, rasterBbox, coveragePercent: Number(coveragePercent.toFixed(2)), generatedAt: spatialTask.generatedAt || now(), ...(spatialTask.reason ? { reason: spatialTask.reason } : {}), ...(spatialTask.clippedDem ? { clippedDem: spatialTask.clippedDem } : {}), ...(spatialTask.slope ? { slope: spatialTask.slope } : {}), ...(spatialTask.aspect ? { aspect: spatialTask.aspect } : {}), ...(spatialTask.terrain ? { terrain: spatialTask.terrain } : {}) },
  }
  db.prepare('UPDATE data_packages SET dem_job_json = ?, last_updated_at = ? WHERE id = ?').run(json(next), now(), packageRow.id)
}

function appendAudit(packageId, projectVersion, action, details, actor = '系统用户') {
  db.prepare('INSERT INTO audit_events (id, package_id, action, actor, actor_role, timestamp, project_version, details) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(`${packageId}-${Date.now()}-${Math.random().toString(16).slice(2)}`, packageId, action, actor, currentActorRole(), now(), projectVersion, details)
}
function listAudit(packageId) {
  return db.prepare('SELECT id, package_id AS packageId, action, actor, actor_role AS actorRole, timestamp, project_version AS projectVersion, details FROM audit_events WHERE package_id = ? ORDER BY timestamp DESC LIMIT 50').all(packageId)
}

function parseMultipart(buffer, contentType) {
  const match = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i)
  if (!match) throw new HttpError(400, '上传请求缺少 multipart boundary。', 'INVALID_MULTIPART')
  const boundary = Buffer.from(`--${match[1] || match[2]}`)
  const parts = []
  let cursor = 0
  while (cursor < buffer.length) {
    const start = buffer.indexOf(boundary, cursor)
    if (start < 0) break
    const contentStart = start + boundary.length
    if (buffer.slice(contentStart, contentStart + 2).toString() === '--') break
    const headerStart = contentStart + 2
    const separator = buffer.indexOf(Buffer.from('\r\n\r\n'), headerStart)
    if (separator < 0) break
    const headers = buffer.slice(headerStart, separator).toString('utf8')
    const nextBoundary = buffer.indexOf(boundary, separator + 4)
    if (nextBoundary < 0) break
    const contentEnd = nextBoundary - 2
    const disposition = headers.match(/content-disposition:\s*form-data;\s*name="([^"]+)"(?:;\s*filename="([^"]*)")?/i)
    if (disposition) parts.push({ name: disposition[1], fileName: disposition[2], contentType: headers.match(/content-type:\s*([^\r\n]+)/i)?.[1] || 'application/octet-stream', buffer: buffer.slice(separator + 4, contentEnd) })
    cursor = nextBoundary
  }
  return parts
}

async function uploadDataset(req, projectId, type, actor) {
  const { project, row } = ensurePackage(projectId)
  const definition = DATASET_DEFINITIONS.find((item) => item.type === type)
  if (!definition) throw new HttpError(422, '数据类型不受支持。', 'DATASET_TYPE_INVALID')
  const budget = getWorkflowRecord(projectId, 'budget')
  const supplementalPriceSource = row.status === 'READY_FOR_DESIGN' && type === 'SEEDLING_QUOTE'
  if (row.status === 'READY_FOR_DESIGN' && !supplementalPriceSource) throw new HttpError(409, '已确认的数据包不能覆盖必需资料。请建立新项目版本后重新接入。', 'DATA_PACKAGE_VERSION_LOCKED')
  if (supplementalPriceSource && budget?.status === 'CONFIRMED') throw new HttpError(409, '概算已经确认，当前版本不能替换价格依据。请建立新项目版本后重新接入。', 'BUDGET_VERSION_LOCKED')
  const body = await readBody(req)
  const parts = parseMultipart(body, req.headers['content-type'] || '')
  const filePart = parts.find((part) => part.fileName)
  if (!filePart || !filePart.buffer.length) throw new HttpError(400, '请选择要上传的文件。', 'FILE_REQUIRED')
  const fileName = safeFileName(filePart.fileName)
  const projectDir = join(UPLOAD_ROOT, projectId)
  await mkdir(projectDir, { recursive: true })
  const storedName = `${Date.now()}-${fileName}`
  const storedPath = join(projectDir, storedName)
  await writeFile(storedPath, filePart.buffer, { flag: 'wx' })
  const analysis = await analyzeUploadedFile(type, fileName, filePart.buffer, storedPath)
  const timestamp = now()
  const existing = db.prepare('SELECT id FROM datasets WHERE package_id = ? AND type = ?').get(row.id, type)
  const id = existing?.id || datasetId(row.id, type)
  const mapping = analysis.fieldMapping ? { ...analysis.fieldMapping, datasetId: id } : undefined
  db.prepare(`UPDATE datasets SET status = ?, file_name = ?, file_path = ?, mime_type = ?, file_size = ?, updated_at = ?, metadata_json = ?, field_mapping_json = ?, quality_report_json = ?, notes_json = ? WHERE id = ?`)
    .run(analysis.status, fileName, storedPath, filePart.contentType, filePart.buffer.length, timestamp, json(analysis.metadata), json(mapping), json(analysis.qualityReport), json(analysis.notes), id)
  let demJob = parseJson(row.dem_job_json, defaultDemJob())
  if (type === 'DEM') demJob = analysis.demJob || { status: 'READY', coverageStatus: 'PENDING', resultSummary: 'DEM 文件已接收，项目范围覆盖率将在 GIS 空间任务中计算。', source: 'backend' }
  const nextStatus = supplementalPriceSource ? row.status : row.issues_acknowledged ? 'NEEDS_CONFIRMATION' : 'NEEDS_REVIEW'
  db.prepare('UPDATE data_packages SET status = ?, dem_job_json = ?, last_updated_at = ? WHERE id = ?').run(nextStatus, json(demJob), timestamp, row.id)
  if (!supplementalPriceSource) await refreshDemSpatialJob(projectId)
  appendAudit(row.id, project.version, '上传资料', `${definition.label}已上传：${fileName}。`, actor || '系统用户')
  return getPackage(projectId)
}

async function refreshSpatialDatasets(projectId, actor) {
  const { project, row } = ensurePackage(projectId)
  if (row.status === 'READY_FOR_DESIGN') throw new HttpError(409, '数据包已经确认，当前版本不能重新解析空间资料。请基于新版本重新接入资料。', 'DATA_PACKAGE_VERSION_LOCKED')
  const datasetRows = db.prepare("SELECT * FROM datasets WHERE package_id = ? AND type IN ('SMALL_CLASS_VECTOR', 'DEM')").all(row.id)
  const targets = datasetRows.filter((dataset) => dataset.file_path && existsSync(dataset.file_path))
  if (!targets.length) throw new HttpError(409, '当前项目还没有可重新解析的小班矢量或 DEM 文件。', 'GIS_DATASET_REQUIRED')
  let refreshed = 0
  for (const dataset of targets) {
    const fileName = safeFileName(dataset.file_name)
    const analysis = await analyzeUploadedFile(dataset.type, fileName, await readFile(dataset.file_path), dataset.file_path)
    const timestamp = now()
    db.prepare(`UPDATE datasets SET status = ?, updated_at = ?, metadata_json = ?, field_mapping_json = ?, quality_report_json = ?, notes_json = ? WHERE id = ?`)
      .run(analysis.status, timestamp, json(analysis.metadata), json(analysis.fieldMapping), json(analysis.qualityReport), json(analysis.notes), dataset.id)
    if (dataset.type === 'DEM' && analysis.demJob) db.prepare('UPDATE data_packages SET dem_job_json = ?, last_updated_at = ? WHERE id = ?').run(json(analysis.demJob), timestamp, row.id)
    refreshed += 1
  }
  const nextStatus = row.issues_acknowledged ? 'NEEDS_CONFIRMATION' : 'NEEDS_REVIEW'
  db.prepare('UPDATE data_packages SET status = ?, last_updated_at = ? WHERE id = ?').run(nextStatus, now(), row.id)
  await refreshDemSpatialJob(projectId)
  appendAudit(row.id, project.version, '重新执行 GIS 解析', `已重新处理 ${refreshed} 份空间资料，结果已写入当前数据包。`, actor || '系统用户')
  return getPackage(projectId)
}

function acknowledgePackage(projectId, actor) {
  const { project, row } = ensurePackage(projectId)
  const datasets = db.prepare('SELECT * FROM datasets WHERE package_id = ?').all(row.id).map(rowToDataset)
  if (!datasets.some((dataset) => dataset.fileName)) throw new HttpError(409, '请先上传至少一份项目资料，再确认质量提示。', 'DATASET_NOT_READY')
  const timestamp = now()
  db.prepare('UPDATE data_packages SET status = ?, issues_acknowledged = 1, last_updated_at = ? WHERE id = ?').run('NEEDS_CONFIRMATION', timestamp, row.id)
  appendAudit(row.id, project.version, '确认质量提示', '已阅读当前服务端质量检查结果，进入人工确认。', actor || '系统用户')
  return getPackage(projectId)
}

function confirmPackage(projectId, actor) {
  const { project, row } = ensurePackage(projectId)
  const datasetRows = db.prepare('SELECT * FROM datasets WHERE package_id = ?').all(row.id)
  const datasets = datasetRows.map(rowToDataset)
  const missing = datasets.filter((dataset) => dataset.required && !dataset.fileName).map((dataset) => dataset.label)
  if (missing.length) throw new HttpError(409, `请先上传必需资料：${missing.join('、')}。`, 'REQUIRED_DATASET_MISSING', { missing })
  const parserBlocked = datasetRows
    .filter((dataset) => {
      const metadata = parseJson(dataset.metadata_json, {}) || {}
      return Boolean(dataset.required) && metadata.parserStatus === 'BLOCKED' && !metadata.manualFieldsConfirmed
    })
    .map((dataset) => {
      const qualityReport = parseJson(dataset.quality_report_json, {}) || {}
      const detail = qualityReport.checks?.find((check) => check.status === 'WARNING')?.detail || '服务端解析未完成，请重新上传可读取的文件。'
      return { label: dataset.label, detail }
    })
  if (parserBlocked.length) throw new HttpError(409, `以下资料尚未完成服务端解析：${parserBlocked.map((item) => `${item.label}：${item.detail}`).join('；')}`, 'DATASET_PARSER_BLOCKED', { datasets: parserBlocked })
  const requiredQualityBlocked = datasetRows.filter((dataset) => dataset.required && ['WAITING', 'PROCESSING', 'NEEDS_MAPPING', 'UNFILLED'].includes(dataset.status)).map((dataset) => dataset.label)
  if (requiredQualityBlocked.length) throw new HttpError(409, `以下必需资料尚未通过结构化质量检查：${requiredQualityBlocked.join('、')}。请补充字段或重新上传后再确认。`, 'DATASET_QUALITY_BLOCKED', { datasets: requiredQualityBlocked })
  if (!row.issues_acknowledged) throw new HttpError(409, '请先确认质量提示，再确认数据包。', 'QUALITY_ACKNOWLEDGEMENT_REQUIRED')
  const timestamp = now()
  const confirmer = asString(actor) || '系统用户'
  db.prepare('UPDATE data_packages SET status = ?, confirmed_by = ?, confirmed_at = ?, last_updated_at = ? WHERE id = ?').run('READY_FOR_DESIGN', confirmer, timestamp, timestamp, row.id)
  db.prepare("UPDATE datasets SET status = CASE WHEN file_name IS NOT NULL THEN 'CONFIRMED' ELSE status END WHERE package_id = ?").run(row.id)
  appendAudit(row.id, project.version, '确认数据包', `数据包已确认，可进入设计。确认人：${confirmer}。`, confirmer)
  return getPackage(projectId)
}

function rowToWorkflow(row) {
  return row ? parseJson(row.payload_json, undefined) : undefined
}

function getWorkflowRecord(projectId, kind) {
  return rowToWorkflow(db.prepare('SELECT * FROM workflow_records WHERE project_id = ? AND kind = ?').get(projectId, kind))
}

function saveWorkflowRecord(project, kind, payload, actor, action, details) {
  const timestamp = now()
  const existing = db.prepare('SELECT * FROM workflow_records WHERE project_id = ? AND kind = ?').get(project.id, kind)
  const version = existing ? Number(existing.version) + 1 : 1
  const record = {
    ...payload,
    id: existing?.id || `${project.id}-${kind}`,
    projectId: project.id,
    projectVersion: project.version,
    sourceMode: payload.sourceMode || 'backend',
    version,
    createdAt: existing?.created_at || timestamp,
    updatedAt: timestamp,
  }
  if (existing) {
    db.prepare('UPDATE workflow_records SET project_version = ?, version = ?, status = ?, payload_json = ?, updated_at = ? WHERE id = ?')
      .run(project.version, version, record.status, json(record), timestamp, existing.id)
  } else {
    db.prepare('INSERT INTO workflow_records (id, project_id, kind, project_version, version, status, payload_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(record.id, project.id, kind, project.version, version, record.status, json(record), timestamp, timestamp)
  }
  appendWorkflowAudit(project.id, kind, record.id, version, action, actor || '系统用户', project.version, details)
  return record
}

function appendWorkflowAudit(projectId, kind, entityId, entityVersion, action, actor, projectVersion, details) {
  db.prepare('INSERT INTO workflow_audit_events (id, project_id, kind, entity_id, entity_version, action, actor, actor_role, timestamp, project_version, details) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(`${projectId}-${kind}-${Date.now()}-${Math.random().toString(16).slice(2)}`, projectId, kind, entityId, entityVersion, action, actor, currentActorRole(), now(), projectVersion, details)
}

function listWorkflowAudit(projectId) {
  return db.prepare('SELECT id, kind AS entityType, entity_id AS entityId, action, actor, actor_role AS actorRole, timestamp, project_id AS projectId, project_version AS projectVersion, entity_version AS version, details FROM workflow_audit_events WHERE project_id = ? ORDER BY timestamp DESC LIMIT 100').all(projectId).map((item) => ({ ...item, sourceMode: 'backend' }))
}

function valueFromRow(row, aliases) {
  const headers = Object.keys(row)
  const header = findHeader(headers, aliases)
  return header ? asString(row[header]) : ''
}

function numericValue(value) {
  if (value == null || !String(value).trim()) return undefined
  const number = Number(String(value).replaceAll(',', ''))
  return Number.isFinite(number) ? number : undefined
}

function projectAreaBasis(project, dataPackage, rows = []) {
  const taskBook = dataPackage?.datasets?.find((dataset) => dataset.type === 'TASK_BOOK')
  const scope = taskBook?.metadata?.scope || taskBook?.qualityReport?.scope || {}
  const extractedFields = taskBook?.qualityReport?.extractedFields || taskBook?.metadata?.extractedFields || {}
  const taskBookScopeAreaHa = numericValue(scope.plannedAreaHa)
  const taskBookFieldAreaHa = numericValue(extractedFields.plannedArea)
  const archiveAreaHa = numericValue(project?.form?.plannedArea)
  const taskBookAreaHa = taskBookScopeAreaHa ?? taskBookFieldAreaHa
  return {
    areaHa: parcelAreaTotal(rows) || taskBookAreaHa || archiveAreaHa,
    source: parcelAreaTotal(rows) > 0 ? '设计小班属性面积合计' : taskBookScopeAreaHa != null ? '任务书范围' : taskBookFieldAreaHa != null ? '任务书计划面积字段' : '项目档案',
    taskBookAreaHa,
    taskBookAreaMu: numericValue(scope.plannedAreaMu),
    archiveAreaHa,
  }
}

function thinningMethodForOperation(operationType) {
  const text = asString(operationType)
  return /间伐|疏伐|中幼林抚育|森林抚育/u.test(text) ? '疏伐（抚育间伐）' : ''
}

function thinningRateRuleForForestType(value) {
  const text = asString(value)
  const normalized = text.replace(/\s+/gu, '')
  const code = /^\d{2,3}$/u.test(normalized) ? normalized : ''
  if (PUBLIC_FOREST_TYPE_CODES.has(code) || /公益林|防护林|特种用途林|生态公益林/u.test(text)) {
    return {
      category: 'PUBLIC',
      label: '公益林',
      rate: THINNING_RULE_DEFAULTS.publicForestRate,
      basis: '公益林经验口径 15%',
    }
  }
  if (COMMERCIAL_FOREST_TYPE_CODES.has(code) || /商品林|用材林|经济林|薪炭林/u.test(text)) {
    return {
      category: 'COMMERCIAL',
      label: '商品林',
      rate: THINNING_RULE_DEFAULTS.commercialForestRate,
      basis: '商品林经验口径 20%',
    }
  }
  return {
    category: 'UNKNOWN',
    label: '林种待核对',
    rate: THINNING_RULE_DEFAULTS.fallbackRate,
    basis: '林种未映射，按公益林经验口径 15% 试算',
  }
}

function estimateThinningPlan(row, operationType) {
  const method = thinningMethodForOperation(operationType)
  const targetClosure = THINNING_RULE_DEFAULTS.targetClosure
  const rateRule = thinningRateRuleForForestType(row?.forestType)
  const base = {
    method,
    targetClosure,
    minRate: THINNING_RULE_DEFAULTS.minRate,
    maxRate: THINNING_RULE_DEFAULTS.maxRate,
    averageTreeCountPerHa: numericValue(row?.averageTreeCountPerHa),
    averageVolumePerHa: numericValue(row?.averageVolumePerHa),
    areaHa: numericValue(row?.areaHa ?? row?.area),
    closure: numericValue(row?.closure),
    forestType: asString(row?.forestType),
    forestTypeCategory: rateRule.category,
    forestTypeLabel: rateRule.label,
    thinningRateBasis: rateRule.basis,
    source: THINNING_RULE_DEFAULTS.source,
  }
  if (!method) return { ...base, status: 'NOT_APPLICABLE', thinningRate: 0, thinningTreeCount: 0 }
  if (base.closure == null || base.closure < 0 || base.closure > 1) return { ...base, status: 'MISSING_INPUT', missingFields: ['郁闭度'] }

  const rawRate = base.closure > targetClosure ? (base.closure - targetClosure) / base.closure : 0
  const thinningRate = rawRate > 0 ? Math.min(THINNING_RULE_DEFAULTS.maxRate, Math.max(THINNING_RULE_DEFAULTS.minRate, rateRule.rate)) : 0
  if (thinningRate === 0) {
    return {
      ...base,
      status: 'NO_THINNING',
      rawRate,
      thinningRate,
      thinningRatePercent: '0.0%',
      calculationBasis: `现状郁闭度 ${base.closure.toFixed(2)} 不高于目标郁闭度 ${targetClosure.toFixed(2)}，当前试算不生成间伐株数；${rateRule.basis}。`,
    }
  }
  const missingFields = []
  if (base.averageTreeCountPerHa == null || base.averageTreeCountPerHa < 0) missingFields.push('每公顷平均株数')
  if (base.areaHa == null || base.areaHa <= 0) missingFields.push('小班面积（公顷）')
  if (missingFields.length) return { ...base, status: 'MISSING_INPUT', rawRate, thinningRate, missingFields }

  const beforeTreeCount = Math.max(0, Math.round(base.averageTreeCountPerHa * base.areaHa))
  const thinningTreeCount = Math.max(0, Math.round(beforeTreeCount * thinningRate))
  const afterTreeCount = Math.max(0, beforeTreeCount - thinningTreeCount)
  const beforeVolume = base.averageVolumePerHa != null ? Math.max(0, base.averageVolumePerHa * base.areaHa) : undefined
  const thinningVolume = beforeVolume != null ? Math.max(0, beforeVolume * thinningRate) : undefined
  const outputVolume = thinningVolume != null ? Math.max(0, thinningVolume * RESIDUAL_RULE_DEFAULTS.outputVolumeRate) : undefined
  const afterVolume = thinningVolume != null ? Math.max(0, beforeVolume - thinningVolume) : undefined
  const volumeBasis = thinningVolume != null
    ? `；每公顷蓄积 ${base.averageVolumePerHa.toFixed(2)} m³/ha × 小班面积 ${base.areaHa.toFixed(4)} ha = 作业前蓄积 ${beforeVolume.toFixed(2)} m³，按间伐比例折算采伐蓄积 ${thinningVolume.toFixed(2)} m³，${RESIDUAL_RULE_DEFAULTS.outputSource}，出材量 ${outputVolume.toFixed(2)} m³，作业后蓄积 ${afterVolume.toFixed(2)} m³`
    : '；小班矢量未提供每公顷蓄积，暂不自动计算采伐蓄积和剩余物清理量'
  const calculationBasis = `每公顷平均株数 ${base.averageTreeCountPerHa.toFixed(2)} × 小班面积 ${base.areaHa.toFixed(4)} ha = 作业前 ${beforeTreeCount} 株；按${method}将郁闭度控制到 ${targetClosure.toFixed(2)}，采用${rateRule.basis}，试算间伐比例 ${(thinningRate * 100).toFixed(1)}%（规范区间 15%—50%），间伐 ${thinningTreeCount} 株，作业后 ${afterTreeCount} 株${volumeBasis}。`
  return {
    ...base,
    status: thinningTreeCount > 0 ? 'ESTIMATED' : 'NO_THINNING',
    rawRate,
    thinningRate,
    thinningRatePercent: `${(thinningRate * 100).toFixed(1)}%`,
    beforeTreeCount,
    afterTreeCount,
    thinningTreeCount,
    beforeVolume,
    thinningVolume,
    outputVolume,
    afterVolume,
    calculationBasis,
  }
}

function normalizedSmallClassRows(buffer) {
  const extension = buffer.toString('utf8', 0, 32).includes('{') ? 'json' : undefined
  if (extension === 'json') {
    try {
      const value = JSON.parse(buffer.toString('utf8'))
      const features = value.type === 'FeatureCollection' ? value.features || [] : value.type === 'Feature' ? [value] : []
      return features.map((feature) => normalizedSmallClassRow(feature.properties || {}))
    } catch {
      return []
    }
  }
  const { rows } = parseCsv(buffer)
  return rows.map(normalizedSmallClassRow)
}

async function readUploadedDataset(projectId, type) {
  const packageRow = getPackageRow(projectId)
  if (!packageRow) return undefined
  const dataset = db.prepare('SELECT * FROM datasets WHERE package_id = ? AND type = ?').get(packageRow.id, type)
  if (!dataset?.file_path) return undefined
  const metadata = parseJson(dataset.metadata_json, {}) || {}
  const buffer = await readFile(dataset.file_path)
  let rows
  if (metadata.normalizedDataPath && existsSync(metadata.normalizedDataPath)) {
    const normalized = parseJson(await readFile(metadata.normalizedDataPath, 'utf8'), {})
    rows = Array.isArray(normalized?.rows) ? normalized.rows : undefined
    const needsFieldRefresh = rows?.some((row) => !Object.prototype.hasOwnProperty.call(row || {}, 'averageTreeCountPerHa') || !Object.prototype.hasOwnProperty.call(row || {}, 'averageVolumePerHa') || !Object.prototype.hasOwnProperty.call(row || {}, 'constructionUnit'))
    if (needsFieldRefresh && metadata.spatialGeoJsonPath && existsSync(metadata.spatialGeoJsonPath)) {
      try {
        const spatial = parseJson(await readFile(metadata.spatialGeoJsonPath, 'utf8'), {})
        const features = spatial?.type === 'FeatureCollection' ? spatial.features || [] : spatial?.type === 'Feature' ? [spatial] : []
        if (features.length) rows = features.map((feature) => normalizedSmallClassRow(feature.properties || {}))
      } catch {
        // 保留已保存的规范化结果，字段补全在下一次上传或重新解析时完成。
      }
    } else if (needsFieldRefresh) {
      rows = normalizedSmallClassRows(buffer)
    }
  }
  return { dataset, buffer, metadata, rows }
}

async function buildDesignDecision(project) {
  const dataPackage = getPackage(project.id)
  const ruleCatalog = getRuleCatalog()
  if (!ruleCatalog) throw new HttpError(500, '服务端规则目录未初始化，无法生成设计决策。', 'RULE_CATALOG_NOT_READY')
  if (dataPackage.status !== 'READY_FOR_DESIGN') {
    throw new HttpError(409, '数据包尚未确认，完成资料上传和质量确认后才能生成设计决策。', 'DATA_PACKAGE_NOT_READY', { status: dataPackage.status })
  }
  const vector = await readUploadedDataset(project.id, 'SMALL_CLASS_VECTOR')
  if (!vector) throw new HttpError(409, '缺少小班矢量原文件，无法生成设计决策。', 'SMALL_CLASS_VECTOR_REQUIRED')
  const rows = vector.rows || normalizedSmallClassRows(vector.buffer)
  if (!rows.length) throw new HttpError(422, '小班矢量没有可计算的记录。', 'SMALL_CLASS_VECTOR_EMPTY')

  const diagnosis = getWorkflowRecord(project.id, 'diagnosis')
  const diagnosisTransferred = diagnosis?.status === 'TRANSFERRED'
  const selectedSmallClassIds = diagnosisTransferred
    ? (diagnosis.selectedSmallClassIds?.length ? diagnosis.selectedSmallClassIds : diagnosis.plots.map((plot) => plot.smallClassId))
    : []
  const selectedIds = new Set(selectedSmallClassIds)
  const scopeRows = selectedIds.size ? rows.filter((row) => selectedIds.has(asString(row.smallClassId))) : rows
  const scopeMismatch = selectedIds.size > scopeRows.length
  const requiredFields = ['smallClassId', 'area', 'landType', 'forestType', 'closure', 'ageGroup', 'slope']
  const missingFieldCounts = Object.fromEntries(requiredFields.map((field) => [field, scopeRows.filter((row) => !asString(row[field])).length]))
  const invalidAreaRows = scopeRows.filter((row) => { const value = numericValue(row.area); return value == null || value <= 0 })
  const invalidClosureRows = scopeRows.filter((row) => { const value = numericValue(row.closure); return value == null || value < 0 || value > 1 })
  const invalidSlopeRows = scopeRows.filter((row) => { const value = numericValue(row.slope); return value == null || value < 0 || value > 90 })
  const pestAssessments = new Map(scopeRows.map((row) => [row, assessPineWiltZone(row, project)]))
  const pestRows = scopeRows.filter((row) => pestAssessments.get(row)?.status === 'PRESENT' && hasPineSpecies(row))
  const pestReviewRows = scopeRows.filter((row) => {
    const assessment = pestAssessments.get(row)
    const speciesKnown = Boolean(asString(row.speciesComposition) || asString(row.dominantSpecies) || asString(row.dominantSpeciesCode))
    return (assessment?.status === 'PRESENT' && !speciesKnown) || (hasPineSpecies(row) && assessment?.status === 'UNKNOWN') || assessment?.conflict
  })
  const validClosures = scopeRows.map((row) => numericValue(row.closure)).filter((value) => value != null && value >= 0 && value <= 1)
  const closureRange = validClosures.length ? `${Math.min(...validClosures).toFixed(2)}—${Math.max(...validClosures).toFixed(2)}` : '待补充调查'
  const maxSlope = Math.max(...scopeRows.map((row) => numericValue(row.slope) || 0))
  const demDataset = dataPackage.datasets.find((dataset) => dataset.type === 'DEM')
  const priceDataset = dataPackage.datasets.find((dataset) => dataset.type === 'SEEDLING_QUOTE')
  const taskBookDataset = dataPackage.datasets.find((dataset) => dataset.type === 'TASK_BOOK')
  const areaBasis = projectAreaBasis(project, dataPackage, scopeRows)
  const demJob = dataPackage.demJob || defaultDemJob()
  const demCoverage = demJob.coveragePercent == null ? (demDataset?.qualityReport?.featureCount || demDataset?.notes?.[0] || '待 GIS 服务计算项目范围覆盖率') : `项目范围覆盖率 ${demJob.coveragePercent}%`
  const demSpatialReady = demJob.coverageStatus === 'COMPLETE' && demJob.spatialTask?.status === 'READY'
  const missingFields = Object.entries(missingFieldCounts).filter(([, count]) => count > 0).map(([field, count]) => `${field}（${count} 条）`)
  const totalAreaMu = scopeRows.reduce((sum, row) => sum + (numericValue(row.areaMu) || 0), 0)
  const totalAreaHa = scopeRows.reduce((sum, row) => sum + (numericValue(row.area) || 0), 0)
  const plannedAreaHa = areaBasis.areaHa
  const areaDifferenceHa = plannedAreaHa == null ? 0 : plannedAreaHa - totalAreaHa
  const areaDifferencePercent = plannedAreaHa == null || plannedAreaHa <= 0 ? 0 : Math.abs(areaDifferenceHa) / plannedAreaHa * 100
  const projectAreaMismatch = plannedAreaHa != null && areaDifferencePercent > 1
  const taskBookScope = taskBookDataset?.metadata?.scope || taskBookDataset?.qualityReport?.scope
  const sourceDocumentSmallClassCount = Number(taskBookScope?.expectedSmallClassCount)
  const sourceDocumentAreaMu = Number(taskBookScope?.plannedAreaMu)
  const taskBookCountMismatch = sourceDocumentSmallClassCount > 0 && rows.length !== sourceDocumentSmallClassCount
  const taskBookAreaMismatch = sourceDocumentAreaMu > 0 && Math.abs(totalAreaMu - sourceDocumentAreaMu) / sourceDocumentAreaMu > 0.01
  const taskBookScopeDetail = sourceDocumentSmallClassCount > 0
    ? `当前按已确认的小班矢量纳入 ${rows.length} 个小班、${totalAreaMu.toFixed(4)} 亩进行设计；任务书原文提取到 ${sourceDocumentSmallClassCount} 个小班${sourceDocumentAreaMu > 0 ? `、${sourceDocumentAreaMu.toFixed(2)} 亩` : ''}，两份资料的范围口径需要在成果签发前完成编号核对。`
    : '当前按已确认的小班矢量纳入设计范围。'

  const gateChecks = [
    { key: 'data-package', label: '数据包确认状态', status: 'PASS', detail: '数据包已完成项目版本确认。', ruleRefs: ['data-package-confirmed'], sourceMode: 'backend' },
    { key: 'taskbook-scope', label: '任务书与矢量范围核对', status: taskBookCountMismatch || taskBookAreaMismatch ? 'WARNING' : 'PASS', detail: taskBookScopeDetail, ruleRefs: [], sourceMode: 'backend' },
    { key: 'selected-scope', label: '设计小班范围', status: scopeMismatch ? 'BLOCKED' : 'PASS', detail: scopeMismatch ? `诊断选中的 ${selectedIds.size} 个小班中，有 ${selectedIds.size - scopeRows.length} 个未出现在当前矢量文件。` : `本次设计范围包含 ${scopeRows.length} 个小班。`, ruleRefs: [], sourceMode: 'backend' },
    { key: 'field-completeness', label: '小班核心字段', status: missingFields.length ? 'WARNING' : 'PASS', detail: missingFields.length ? `存在缺失字段：${missingFields.join('、')}。生成前需要人工补充或确认规则默认值。` : `已读取 ${scopeRows.length} 个小班的核心字段。`, ruleRefs: ['small-class-required-fields'], sourceMode: 'backend' },
    { key: 'value-integrity', label: '数值范围校验', status: invalidAreaRows.length || invalidClosureRows.length || invalidSlopeRows.length ? 'BLOCKED' : 'PASS', detail: invalidAreaRows.length || invalidClosureRows.length || invalidSlopeRows.length ? `异常记录：面积 ${invalidAreaRows.length} 条、郁闭度 ${invalidClosureRows.length} 条、坡度 ${invalidSlopeRows.length} 条。` : '面积、郁闭度和坡度通过范围校验。', ruleRefs: ['small-class-area-positive', 'small-class-closure-range', 'small-class-slope-range'], sourceMode: 'backend' },
    { key: 'project-area', label: '项目面积与小班面积', status: projectAreaMismatch ? 'WARNING' : 'PASS', detail: plannedAreaHa == null ? '任务书和项目档案均没有可比较的计划面积。' : projectAreaMismatch ? `${areaBasis.source}面积基准 ${plannedAreaHa.toFixed(4)} 公顷，小班属性面积合计 ${totalAreaHa.toFixed(4)} 公顷，差异 ${Math.abs(areaDifferenceHa).toFixed(4)} 公顷（${areaDifferencePercent.toFixed(2)}%）。${areaBasis.archiveAreaHa != null && areaBasis.taskBookAreaHa != null ? `档案人工录入 ${areaBasis.archiveAreaHa.toFixed(4)} 公顷已保留为录入值。` : ''}请在成果签发前核对设计范围。` : `${areaBasis.source}面积基准与小班属性面积差异在 1% 以内（${Math.abs(areaDifferenceHa).toFixed(4)} 公顷）。`, ruleRefs: ['project-parcel-area-reconciliation'], sourceMode: 'backend' },
    {
      key: 'pest-rule', label: '松材线虫病约束',
      status: pestRows.length ? 'BLOCKED' : pestReviewRows.length ? 'WARNING' : 'PASS',
      detail: pestRows.length
        ? `发现 ${pestRows.length} 个疫区松类小班，需先核定疫木处置或改培路径。${pestAssessments.get(pestRows[0])?.source || ''}`
        : pestReviewRows.length
          ? `${pestReviewRows.length} 个小班的疫区公告与树种信息需人工核验；设计可继续。`
          : officialPineWiltZone(project).status === 'ACTIVE'
            ? `${officialPineWiltZone(project).description} 当前设计范围未识别到松类小班。`
            : officialPineWiltZone(project).status === 'UNKNOWN'
              ? `当前可识别的信息未触发疫区松类处置规则。${officialPineWiltZone(project).coverageNote || ''}`
              : '当前可识别的信息未触发疫区松类处置规则。',
      sourceUrl: officialPineWiltZone(project).sourceUrl,
      sourceReference: officialPineWiltZone(project).noticeNumber,
      ruleRefs: ['pest-host-constraint'], sourceMode: 'backend',
    },
    { key: 'dem-status', label: 'DEM 空间分析', status: !demDataset?.fileName ? 'PASS' : demSpatialReady ? 'PASS' : 'WARNING', detail: !demDataset?.fileName ? 'DEM 为选填资料，本项目未提供；已跳过覆盖率和栅格地形派生。' : demSpatialReady ? `DEM 覆盖率 ${demJob.coveragePercent}%，栅格地形分析已完成。` : `已接收 DEM，当前状态：${demCoverage}；空间派生任务状态：${demJob.spatialTask?.status || '待处理'}。`, ruleRefs: ['dem-spatial-input'], sourceMode: 'backend' },
    { key: 'diagnosis-context', label: '小班诊断上下文', status: diagnosisTransferred ? 'PASS' : 'WARNING', detail: diagnosisTransferred ? `已接收诊断 v${diagnosis.version}，${selectedSmallClassIds.length} 个小班进入设计范围。` : '尚未接收已确认的诊断结果，当前设计仅依据数据包规则结果生成。', ruleRefs: [], sourceMode: 'backend' },
  ]

  const hasBlockingGate = gateChecks.some((check) => check.status === 'BLOCKED')
  const operationType = asString(project.form.projectType) || '经营方案待确认'
  const dominantSpecies = [...new Set(scopeRows.map((row) => asString(row.dominantSpecies)).filter(Boolean))]
  const compositionValues = [...new Set(scopeRows.map((row) => asString(row.speciesComposition)).filter(Boolean))]
  const dominantSpeciesBasis = dominantSpecies.join('、') || '未提供'
  const speciesBasis = compositionValues.length
    ? `树种组成：${compositionValues.join('；')}`
    : `树种组合参考优势树种：${dominantSpeciesBasis}（不推算树种比例）`
  const thinningEstimates = scopeRows.map((row) => ({ row, plan: estimateThinningPlan(row, operationType) }))
  const estimatedThinning = thinningEstimates.filter(({ plan }) => plan.status === 'ESTIMATED')
  const missingThinningInput = thinningEstimates.filter(({ plan }) => plan.status === 'MISSING_INPUT')
  const thinningMethod = thinningMethodForOperation(operationType)
  const totalEstimatedBeforeTreeCount = estimatedThinning.reduce((sum, item) => sum + (item.plan.beforeTreeCount || 0), 0)
  const totalEstimatedAfterTreeCount = estimatedThinning.reduce((sum, item) => sum + (item.plan.afterTreeCount || 0), 0)
  const totalEstimatedThinningTreeCount = estimatedThinning.reduce((sum, item) => sum + (item.plan.thinningTreeCount || 0), 0)
  const estimatedRates = estimatedThinning.map(({ plan }) => plan.thinningRate).filter((value) => value != null)
  const thinningRateLabel = estimatedRates.length
    ? `${(Math.min(...estimatedRates) * 100).toFixed(1)}%—${(Math.max(...estimatedRates) * 100).toFixed(1)}%`
    : '待补充'
  const thinningRateBasisLabel = [...new Set(estimatedThinning.map(({ plan }) => plan.thinningRateBasis).filter(Boolean))].join('；') || THINNING_RULE_DEFAULTS.rateSource
  const averageTreeCounts = scopeRows.map((row) => numericValue(row.averageTreeCountPerHa)).filter((value) => value != null)
  const averageTreeCountLabel = averageTreeCounts.length
    ? `${Math.min(...averageTreeCounts).toFixed(0)}—${Math.max(...averageTreeCounts).toFixed(0)} 株/公顷`
    : '待补充'
  const averageVolumes = scopeRows.map((row) => numericValue(row.averageVolumePerHa)).filter((value) => value != null)
  const averageVolumeLabel = averageVolumes.length
    ? `${Math.min(...averageVolumes).toFixed(2)}—${Math.max(...averageVolumes).toFixed(2)} m³/公顷`
    : '待补充'
  const candidates = [{
    id: pestRows.length ? 'pest-treatment' : 'taskbook-operation-draft',
    name: pestRows.length ? '疫区小班处置草案' : operationType,
    composition: compositionValues.length ? `${speciesBasis}；优势树种：${dominantSpeciesBasis}` : speciesBasis,
    habitatBasis: `依据 ${scopeRows.length} 个设计范围小班的真实属性；郁闭度范围 ${closureRange}，最大坡度 ${maxSlope.toFixed(1)}°。`,
    target: asString(project.form.overallGoal) || '具体作业措施和量化指标待任务书及适用依据核定。',
    sourceMode: 'backend',
  }]
  const parameters = [
    { key: 'observed-closure', label: '现状郁闭度范围', value: closureRange, range: '小班矢量实测值', constraint: '仅展示现状数据，目标值需按适用规程和任务书确认', basis: '小班矢量属性', sourceMode: 'backend' },
    { key: 'average-tree-count', label: '每公顷平均株数', value: averageTreeCountLabel, range: '小班矢量 MEI_GQ_ZS', constraint: '按小班面积折算作业前株数，作为间伐工程量计算基础', basis: '小班矢量属性', sourceMode: 'backend' },
    { key: 'average-volume', label: '每公顷蓄积', value: averageVolumeLabel, range: '小班矢量 MEI_GQ_XJ', constraint: '按小班面积和间伐比例折算采伐蓄积，再计算剩余物清理量', basis: '小班矢量属性；峤岭样本剩余物公式', sourceMode: 'backend' },
    { key: 'target-closure', label: '目标郁闭度', value: thinningMethod ? THINNING_RULE_DEFAULTS.targetClosure.toFixed(2) : '—', range: thinningMethod ? THINNING_RULE_DEFAULTS.source : '当前作业方法不适用', constraint: thinningMethod ? '试算目标；最终值需专业负责人确认' : '当前作业方法未启用自动间伐量计算', basis: THINNING_RULE_DEFAULTS.source, sourceMode: 'backend' },
    { key: 'operation-intensity', label: '作业强度', value: estimatedThinning.length ? thinningRateLabel : missingThinningInput.length ? '待补充每公顷平均株数' : '无需间伐', range: thinningMethod ? '公益林15%、商品林20%；规范区间15%—50%' : '不适用', constraint: estimatedThinning.length ? `已估算 ${estimatedThinning.length} 个小班，间伐 ${totalEstimatedThinningTreeCount} 株；作业后约 ${totalEstimatedAfterTreeCount} 株；${thinningRateBasisLabel}` : '当前资料不足以生成间伐株数', basis: `${THINNING_RULE_DEFAULTS.source}；${THINNING_RULE_DEFAULTS.rateSource}`, sourceMode: 'backend' },
    { key: 'estimated-thinning-count', label: '预计间伐株数', value: estimatedThinning.length ? `${totalEstimatedThinningTreeCount} 株（作业前 ${totalEstimatedBeforeTreeCount} 株）` : '待补充', range: '由每公顷株数 × 小班面积换算', constraint: '仅作为概算试算值，提交前需专业确认', basis: `${THINNING_RULE_DEFAULTS.source}；面积换算`, sourceMode: 'backend' },
    { key: 'operation-area', label: '作业面积', value: `${totalAreaMu.toFixed(4)} 亩（${totalAreaHa.toFixed(4)} 公顷）`, range: '以当前设计小班范围为准', constraint: invalidAreaRows.length ? '存在异常面积，需复核后用于概算' : '由小班面积字段按单位换算汇总', basis: '小班矢量属性面积；平方米按 15/10000 换算为亩', sourceMode: 'backend' },
  ]
  const smallClassPlans = scopeRows.map((row) => {
    const pestRisk = pestAssessments.get(row)?.status === 'PRESENT' && hasPineSpecies(row)
    const recordedComposition = asString(row.speciesComposition)
    const dominantSpeciesReference = asString(row.dominantSpecies)
    const thinning = estimateThinningPlan(row, operationType)
    return {
      smallClassId: asString(row.smallClassId) || '待补充编号',
      areaMu: numericValue(row.areaMu)?.toFixed(4) || '',
      areaHa: numericValue(row.area)?.toFixed(4) || '',
      landType: asString(row.landType),
      forestType: asString(row.forestType),
      dominantSpecies: asString(row.dominantSpecies),
      speciesComposition: recordedComposition || dominantSpeciesReference,
      speciesCompositionSource: recordedComposition ? 'speciesComposition' : dominantSpeciesReference ? 'dominantSpecies' : undefined,
      closure: asString(row.closure),
      ageGroup: asString(row.ageGroup),
      slope: asString(row.slope),
      averageTreeCountPerHa: asString(row.averageTreeCountPerHa),
      averageVolumePerHa: asString(row.averageVolumePerHa),
      forestTypeCategory: thinning.forestTypeCategory,
      forestTypeLabel: thinning.forestTypeLabel,
      targetClosure: thinning.targetClosure?.toFixed(2),
      beforeTreeCount: thinning.beforeTreeCount?.toFixed(0),
      afterTreeCount: thinning.afterTreeCount?.toFixed(0),
      thinningTreeCount: thinning.thinningTreeCount?.toFixed(0),
      beforeVolume: thinning.beforeVolume?.toFixed(2),
      thinningVolume: thinning.thinningVolume?.toFixed(2),
      outputVolume: thinning.outputVolume?.toFixed(2),
      afterVolume: thinning.afterVolume?.toFixed(2),
      thinningRate: thinning.thinningRatePercent,
      thinningMethod: thinning.method,
      thinningRateBasis: thinning.thinningRateBasis,
      thinningCalculationBasis: thinning.calculationBasis,
      requestedOperationType: operationType,
      status: pestRisk ? '先核定处置路径' : thinning.status === 'MISSING_INPUT' ? '缺少间伐计算字段' : thinning.status === 'NO_THINNING' ? '目标郁闭度无需间伐' : '待确认具体措施与强度',
    }
  })
  const pendingConfirmations = [
    ...(taskBookCountMismatch || taskBookAreaMismatch ? [`在成果签发前核对任务书附表与 ${rows.length} 个矢量小班的编号和面积口径`] : []),
    ...(scopeMismatch ? ['核对诊断选中的小班与当前矢量文件是否一致'] : []),
    ...(missingFields.length ? ['补充或确认小班核心字段'] : []),
    ...(projectAreaMismatch ? [`核对${areaBasis.source}面积基准与小班矢量面积差异`] : []),
    ...(!diagnosisTransferred ? ['小班诊断完成确认并转入设计'] : []),
    ...(pestRows.length ? ['完成疫区松林小班的处置或改培路径确认'] : []),
    ...(pestReviewRows.length ? ['人工核实有害生物区状态与对应树种'] : []),
    ...(missingThinningInput.length ? [`补充 ${missingThinningInput.length} 个小班的每公顷平均株数或面积，才能计算间伐株数`] : []),
    CALCULATION_RULE_CONFIRMATION_TEXT,
    '核定各小班具体措施、作业强度及目标指标',
    ...(!priceDataset?.fileName ? ['补充当前项目的概算价格和定额依据'] : []),
    ...ruleCatalog.sources.map((source) => `确认规则依据：${source}`),
  ]
  return {
    status: hasBlockingGate ? 'BLOCKED' : 'DRAFT', operationType: project.form.projectType || '森林质量提升', goal: project.form.overallGoal || '待补充项目目标', dataPackageId: dataPackage.id,
    areaBasis: { ...areaBasis, vectorAreaHa: totalAreaHa, vectorAreaMu: totalAreaMu, differenceHa: areaDifferenceHa, differencePercent: areaDifferencePercent },
    gateChecks, speciesCandidates: candidates, parameters, smallClassPlans,
    calculationRules: designCalculationRules(false),
    pendingConfirmations: [...pendingConfirmations, ...(demDataset?.fileName && !demSpatialReady ? ['复核 DEM 覆盖率与栅格地形分析结果'] : [])],
    diagnosisId: diagnosisTransferred ? diagnosis.id : undefined,
    diagnosisVersion: diagnosisTransferred ? diagnosis.version : undefined,
    selectedSmallClassIds,
    ruleCatalogId: ruleCatalog.id,
    ruleVersion: ruleCatalog.version,
    ruleRefs: [...new Set(gateChecks.flatMap((check) => check.ruleRefs || []))],
  }
}

async function getDeliverablesForView(projectId) {
  const current = getWorkflowRecord(projectId, 'deliverables')
  if (!current || current.documentPreview?.content != null) return current
  const artifact = current.artifacts?.find((item) => item.key === 'DESIGN_MARKDOWN')
  if (!artifact?.filePath || !existsSync(artifact.filePath)) return current
  try {
    const content = await readFile(artifact.filePath, 'utf8')
    return {
      ...current,
      documentPreview: {
        artifactKey: 'DESIGN_MARKDOWN',
        title: artifact.label || '经营方案与作业设计说明',
        content,
        savedAt: current.updatedAt,
      },
    }
  } catch {
    return current
  }
}

async function getWorkflow(projectId) {
  const project = getProject(projectId)
  return {
    designDecision: await enrichDesignForView(project, getWorkflowRecord(projectId, 'designDecision')),
    budget: budgetForView(getWorkflowRecord(projectId, 'budget')),
    deliverables: await getDeliverablesForView(projectId),
    review: getWorkflowRecord(projectId, 'review'),
    auditEvents: listWorkflowAudit(projectId),
  }
}

function parcelGateFromRow(row, project) {
  const forestType = asString(row.forestType) || '待确认'
  const ageGroup = asString(row.ageGroup) || '待确认'
  const pestAssessment = assessPineWiltZone(row, project)
  const zoneStatus = pestAssessment.status
  const pest = zoneStatus === 'PRESENT' && hasPineSpecies(row)
  const speciesKnown = Boolean(asString(row.speciesComposition) || asString(row.dominantSpecies) || asString(row.dominantSpeciesCode))
  const speciesBasis = asString(row.speciesComposition) || asString(row.dominantSpecies) || asString(row.dominantSpeciesCode)
  const pestResult = pest
    ? `${pestAssessment.source} 树种识别依据：${speciesBasis}；先核定处置路径。`
    : pestAssessment.conflict
      ? `${pestAssessment.source} 官方公告与小班字段需要核对。`
      : pestAssessment.official.status === 'ACTIVE'
        ? `${pestAssessment.source} 树种识别未命中松类。`
        : pestAssessment.official.status === 'REVOKED'
          ? pestAssessment.source
          : zoneStatus === 'ABSENT'
            ? '小班矢量字段标记为非疫区，未触发松类处置规则。'
            : zoneStatus === 'PRESENT' && !speciesKnown
              ? '已标记疫区；树种信息未提供，建议人工核实。'
              : '选填信息未触发处置规则；涉及松类作业时可人工核实。'
  const checks = [
    { key: 'forestType', label: '林种', result: forestType === '待确认' ? '缺少林种字段，需人工确认' : `${forestType} → 服务端规则待核对`, pass: forestType !== '待确认' },
    { key: 'ageGroup', label: '龄组', result: ageGroup === '待确认' ? '缺少龄组字段，需人工确认' : `${ageGroup} → 服务端规则待核对`, pass: ageGroup !== '待确认' },
    { key: 'pestZone', label: '松材线虫病疫区', result: pestResult, pass: !pest && !pestAssessment.conflict, sourceUrl: pestAssessment.official.sourceUrl, sourceReference: pestAssessment.official.noticeNumber },
  ]
  return { checks, pass: checks.every((check) => check.pass) }
}

async function listProjectParcels(projectId) {
  const project = getProject(projectId)
  if (!project) throw new HttpError(404, '项目档案不存在。', 'PROJECT_NOT_FOUND')
  const vector = await readUploadedDataset(projectId, 'SMALL_CLASS_VECTOR')
  if (!vector) return { items: [], sourceMode: 'backend', spatial: { available: false, detail: '尚未接收小班矢量原文件。' } }
  const rows = vector.rows || normalizedSmallClassRows(vector.buffer)
  let features = []
  const spatialPath = vector.metadata?.spatialGeoJsonPath || (/\.(geojson|json)$/i.test(vector.dataset.file_name || '') ? vector.dataset.file_path : undefined)
  if (spatialPath && existsSync(spatialPath)) {
    try {
      const value = JSON.parse((await readFile(spatialPath, 'utf8')))
      features = value.type === 'FeatureCollection' ? value.features || [] : value.type === 'Feature' ? [value] : []
    } catch {
      features = []
    }
  }
  const items = rows.map((row, index) => {
    const id = asString(row.smallClassId) || `P-${String(index + 1).padStart(3, '0')}`
    return {
      id,
      name: `${id} 小班`,
      area: asString(row.area),
      areaMu: asString(row.areaMu),
      areaSourceField: asString(row.areaSourceField),
      areaSourceUnit: asString(row.areaSourceUnit),
      landType: asString(row.landType),
      forestType: asString(row.forestType),
      dominantSpeciesCode: asString(row.dominantSpeciesCode),
      dominantSpecies: asString(row.dominantSpecies),
      speciesComposition: asString(row.speciesComposition) || asString(row.dominantSpecies),
      speciesCompositionSource: asString(row.speciesComposition) ? 'speciesComposition' : asString(row.dominantSpecies) ? 'dominantSpecies' : undefined,
      closure: asString(row.closure),
      ageGroup: asString(row.ageGroup),
      slope: asString(row.slope),
      aspect: asString(row.aspect),
      origin: asString(row.origin),
      averageDBH: asString(row.averageDBH),
      averageHeight: asString(row.averageHeight),
      averageTreeCountPerHa: asString(row.averageTreeCountPerHa),
      averageVolumePerHa: asString(row.averageVolumePerHa),
      pestZone: asString(row.pestZone),
      gate: parcelGateFromRow(row, project),
      geometry: features[index]?.geometry,
    }
  })
  return {
    items,
    sourceMode: 'backend',
    spatial: { available: features.some((feature) => feature?.geometry), detail: features.some((feature) => feature?.geometry) ? '已返回服务端解析的真实小班几何。' : '当前资料已解析属性字段，尚未返回可渲染几何。' },
  }
}

async function listProjectAgents(projectId) {
  const project = getProject(projectId)
  if (!project) throw new HttpError(404, '项目档案不存在。', 'PROJECT_NOT_FOUND')
  const dataPackage = getPackage(projectId)
  const workflow = await getWorkflow(projectId)
  const statusLabels = {
    EMPTY: '待上传资料', NEEDS_REVIEW: '待核对质量检查', NEEDS_CONFIRMATION: '待人工确认', READY_FOR_DESIGN: '数据包已确认',
    DRAFT: '草稿', BLOCKED: '待处理阻断项', NEEDS_CHECK: '待一致性检查', READY_FOR_REVIEW: '待提交评审',
    IN_REVIEW: '评审中', RETURNED: '已退回修改', MODIFYING: '修改中',
  }
  const statusText = (status) => statusLabels[status] || '待处理'
  const statusFor = (record, ready) => record?.status === 'CONFIRMED' || record?.status === 'SUBMITTED' || record?.status === 'APPROVED' ? { status: 'done', currentTask: '' } : record ? { status: 'running', currentTask: statusText(record.status) } : ready ? { status: 'running', currentTask: '等待服务端生成' } : { status: 'idle', currentTask: '' }
  const design = statusFor(workflow.designDecision, dataPackage.status === 'READY_FOR_DESIGN')
  const budget = statusFor(workflow.budget, workflow.designDecision?.status === 'CONFIRMED')
  const deliverables = statusFor(workflow.deliverables, workflow.budget?.status === 'CONFIRMED')
  const review = statusFor(workflow.review, workflow.deliverables?.status === 'SUBMITTED')
  return {
    items: [
      { id: 'D1', name: '数据接入 Agent', status: dataPackage.status === 'READY_FOR_DESIGN' ? 'done' : dataPackage.status === 'EMPTY' ? 'idle' : 'running', currentTask: dataPackage.status === 'READY_FOR_DESIGN' ? '' : statusText(dataPackage.status) },
      { id: 'D2', name: '合规审查 Agent', status: design.status, currentTask: design.currentTask },
      { id: 'D3', name: '方案设计 Agent', status: design.status, currentTask: design.currentTask },
      { id: 'D4', name: '概算 Agent', status: budget.status, currentTask: budget.currentTask },
      { id: 'D5', name: '文书 Agent', status: deliverables.status, currentTask: deliverables.currentTask },
      { id: 'D6', name: '评审 Agent', status: review.status, currentTask: review.currentTask },
    ],
    sourceMode: 'backend',
  }
}

async function generateDesign(projectId, actor) {
  const project = getProject(projectId)
  if (!project) throw new HttpError(404, '项目档案不存在。', 'PROJECT_NOT_FOUND')
  const existing = getWorkflowRecord(projectId, 'designDecision')
  if (existing?.status === 'CONFIRMED') throw new HttpError(409, '设计决策已经确认，当前版本不能覆盖生成。', 'DESIGN_VERSION_LOCKED')
  const payload = await buildDesignDecision(project)
  return saveWorkflowRecord(project, 'designDecision', payload, actor, '生成设计决策草稿', `按 ${DESIGN_RULE_VERSION} 读取已确认数据包并生成服务端设计草稿。`)
}

async function updateDesignCandidate(projectId, candidateId, actor) {
  const project = getProject(projectId)
  const current = getWorkflowRecord(projectId, 'designDecision')
  if (!project || !current) throw new HttpError(409, '请先生成设计决策草稿。', 'DESIGN_DRAFT_REQUIRED')
  if (!['DRAFT', 'NEEDS_CONFIRMATION'].includes(current.status)) throw new HttpError(409, '当前设计状态不允许修改候选方案。', 'DESIGN_STATE_INVALID')
  if (!current.speciesCandidates.some((candidate) => candidate.id === candidateId)) throw new HttpError(422, '所选设计候选不在当前服务端结果中。', 'DESIGN_CANDIDATE_INVALID')
  return saveWorkflowRecord(project, 'designDecision', { ...current, selectedCandidateId: candidateId }, actor, '选择设计候选', `已选择候选方案：${candidateId}。`)
}

async function submitDesign(projectId, actor) {
  const project = getProject(projectId)
  const current = getWorkflowRecord(projectId, 'designDecision')
  if (!project || !current) throw new HttpError(409, '请先生成设计决策草稿。', 'DESIGN_DRAFT_REQUIRED')
  if (current.status === 'BLOCKED') throw new HttpError(409, '当前设计门禁存在阻断项，处理后才能提交负责人确认。', 'DESIGN_GATE_BLOCKED')
  if (!current.selectedCandidateId) throw new HttpError(409, '请先选择一个设计候选方案。', 'DESIGN_CANDIDATE_REQUIRED')
  return saveWorkflowRecord(project, 'designDecision', { ...current, status: 'NEEDS_CONFIRMATION' }, actor, '提交设计确认', '设计候选与参数已提交负责人确认。')
}

function markCalculationRulesConfirmed(design, confirmer, timestamp) {
  const calculationRules = {
    ...designCalculationRules(true, confirmer, timestamp),
    ...(design.calculationRules || {}),
    confirmed: true,
    confirmedBy: confirmer,
    confirmedAt: timestamp,
  }
  const pendingConfirmations = (design.pendingConfirmations || []).filter((item) => item !== CALCULATION_RULE_CONFIRMATION_TEXT && !item.startsWith('确认计算规则：'))
  return { ...design, calculationRules, pendingConfirmations }
}

async function confirmDesignRules(projectId, actor) {
  const confirmer = asString(actor)
  if (!confirmer) throw new HttpError(422, '请填写计算规则确认人姓名。', 'ACTOR_REQUIRED')
  const project = getProject(projectId)
  const current = getWorkflowRecord(projectId, 'designDecision')
  if (!project || !current) throw new HttpError(409, '请先生成设计决策草稿。', 'DESIGN_DRAFT_REQUIRED')
  if (current.status === 'BLOCKED') throw new HttpError(409, '当前设计存在阻断项，处理后才能确认计算规则。', 'DESIGN_GATE_BLOCKED')
  if (current.calculationRules?.confirmed) return current
  const timestamp = now()
  const confirmed = markCalculationRulesConfirmed(current, confirmer, timestamp)
  db.prepare('UPDATE workflow_records SET project_version = ?, status = ?, payload_json = ?, updated_at = ? WHERE id = ?')
    .run(project.version, confirmed.status, json(confirmed), timestamp, current.id)
  appendWorkflowAudit(project.id, 'designDecision', current.id, current.version, '确认计算规则', confirmer, project.version, '已确认公益林15%、商品林20%、目标郁闭度0.70，以及采伐剩余物按0.10吨/立方米折算；出材量按采伐蓄积的70%折算。')
  return confirmed
}

async function confirmDesign(projectId, actor) {
  const confirmer = asString(actor)
  if (!confirmer) throw new HttpError(422, '请填写设计负责人姓名。', 'ACTOR_REQUIRED')
  const project = getProject(projectId)
  const current = getWorkflowRecord(projectId, 'designDecision')
  if (!project || !current || current.status !== 'NEEDS_CONFIRMATION') throw new HttpError(409, '当前设计不处于待确认状态。', 'DESIGN_CONFIRMATION_INVALID')
  const timestamp = now()
  const confirmed = await saveWorkflowRecord(project, 'designDecision', markCalculationRulesConfirmed({ ...current, status: 'CONFIRMED' }, confirmer, timestamp), confirmer, '确认设计决策', `设计负责人 ${confirmer} 已确认候选方案、参数和计算规则。`)
  const budget = getWorkflowRecord(projectId, 'budget')
  if (!budget) {
    const budgetDraft = {
      status: 'DRAFT', decisionId: confirmed.id, decisionVersion: confirmed.version, quotaVersion: '待接入地区定额版本', quoteDate: '', quoteSource: '待接入真实询价资料', quoteStale: false,
      lineItems: [], costBreakdown: { labor: '0.00', material: '0.00', machine: '0.00', management: '0.00', profit: '0.00', tax: '0.00' }, total: '0.00', notes: ['设计已确认；请上传真实概算价格来源后生成概算。'],
    }
    saveWorkflowRecord(project, 'budget', budgetDraft, confirmer, '建立概算草稿', '设计决策已确认，建立空的服务端概算工作项，等待真实价格依据。')
  }
  return confirmed
}

function budgetSourceRows(buffer) {
  const { rows } = parseCsv(buffer)
  return rows.map((row) => ({
    workItem: valueFromRow(row, ['费用项', '工作项', 'work_item']),
    unit: valueFromRow(row, ['单位', 'unit']),
    quantity: numericValue(valueFromRow(row, ['工程量', 'quantity'])),
    unitPrice: numericValue(valueFromRow(row, ['单价_元', '单价', '含税单价_元', 'unit_price'])),
    slopeFactor: numericValue(valueFromRow(row, ['坡度系数', 'slope_factor'])) || 1,
    quotaBasis: valueFromRow(row, ['定额依据', 'quota_basis']),
    priceSource: valueFromRow(row, ['价格来源', 'price_source']),
    priceDate: valueFromRow(row, ['价格日期', '报价日期', 'quote_date']),
    costs: Object.fromEntries(Object.entries(COST_COMPONENT_ALIASES).map(([key, aliases]) => [key, numericValue(valueFromRow(row, aliases))])),
  })).filter((row) => row.workItem || row.quantity != null || row.unitPrice != null)
}

function priceDateTimestamp(value) {
  const text = asString(value)
  if (!text) return undefined
  const direct = new Date(text).getTime()
  if (Number.isFinite(direct)) return direct
  const quarter = text.match(/(20\d{2})年.*?第?([一二三四1-4])季度/u)
  if (quarter) {
    const quarterNumber = { 一: 1, 二: 2, 三: 3, 四: 4 }[quarter[2]] || Number(quarter[2])
    return new Date(Number(quarter[1]), quarterNumber * 3, 0).getTime()
  }
  const yearMonth = text.match(/(20\d{2})[年\-/](\d{1,2})/)
  if (yearMonth) return new Date(Number(yearMonth[1]), Number(yearMonth[2]), 0).getTime()
  const year = text.match(/(20\d{2})年/u)
  return year ? new Date(Number(year[1]), 11, 31).getTime() : undefined
}

function isQuoteStale(priceDate) {
  const timestamp = priceDateTimestamp(priceDate)
  return !Number.isFinite(timestamp) || Date.now() - timestamp > 183 * 24 * 60 * 60 * 1000
}

async function enrichDesignForBudget(project, design) {
  if (!design?.smallClassPlans?.length) return design
  const vector = await readUploadedDataset(project.id, 'SMALL_CLASS_VECTOR')
  if (!vector) return design
  const rows = vector.rows || normalizedSmallClassRows(vector.buffer)
  const rowsById = new Map(rows.map((row) => [asString(row.smallClassId), row]))
  const smallClassPlans = design.smallClassPlans.map((plan) => {
    const source = rowsById.get(asString(plan.smallClassId))
    return {
      ...plan,
      areaMu: asString(source?.areaMu) || asString(plan.areaMu),
      areaHa: asString(source?.area) || asString(plan.areaHa),
      constructionType: asString(source?.constructionType) || asString(plan.requestedOperationType),
      closure: asString(plan.closure) || asString(source?.closure),
      slope: asString(plan.slope) || asString(source?.slope),
      averageTreeCountPerHa: asString(plan.averageTreeCountPerHa) || asString(source?.averageTreeCountPerHa),
      averageVolumePerHa: asString(plan.averageVolumePerHa) || asString(source?.averageVolumePerHa),
    }
  })
  return { ...design, smallClassPlans }
}

async function enrichDesignForView(project, design) {
  if (!project || !design) return design
  const enriched = await enrichDesignForBudget(project, design)
  const dataPackage = getPackage(project.id)
  const areaBasis = projectAreaBasis(project, dataPackage, enriched?.smallClassPlans)
  if (!enriched?.smallClassPlans?.length) {
    const calculationRules = enriched.calculationRules || designCalculationRules(false)
    const pendingWithoutCalculationRules = (enriched.pendingConfirmations || []).filter((item) => item !== CALCULATION_RULE_CONFIRMATION_TEXT && !item.startsWith('确认计算规则：'))
    return { ...enriched, calculationRules, pendingConfirmations: [...pendingWithoutCalculationRules, ...(calculationRules.confirmed ? [] : [CALCULATION_RULE_CONFIRMATION_TEXT])], areaBasis }
  }
  const smallClassPlans = enriched.smallClassPlans.map((plan) => {
    const thinning = estimateThinningPlan(plan, enriched.operationType)
    return {
      ...plan,
      targetClosure: thinning.targetClosure?.toFixed(2),
      beforeTreeCount: thinning.beforeTreeCount?.toFixed(0),
      afterTreeCount: thinning.afterTreeCount?.toFixed(0),
      thinningTreeCount: thinning.thinningTreeCount?.toFixed(0),
      thinningRate: thinning.thinningRatePercent,
      thinningMethod: thinning.method,
      forestTypeCategory: thinning.forestTypeCategory,
      forestTypeLabel: thinning.forestTypeLabel,
      thinningRateBasis: thinning.thinningRateBasis,
      averageVolumePerHa: numericValue(thinning.averageVolumePerHa)?.toFixed(2) || asString(plan.averageVolumePerHa),
      beforeVolume: numericValue(thinning.beforeVolume)?.toFixed(2) || '',
      thinningVolume: numericValue(thinning.thinningVolume)?.toFixed(2) || '',
      outputVolume: numericValue(thinning.outputVolume)?.toFixed(2) || '',
      afterVolume: numericValue(thinning.afterVolume)?.toFixed(2) || '',
      thinningCalculationBasis: thinning.calculationBasis,
    }
  })
  const thinningRows = smallClassPlans.map((plan) => estimateThinningPlan(plan, enriched.operationType))
  const estimatedRows = thinningRows.filter((plan) => plan.status === 'ESTIMATED')
  const averageTreeCounts = smallClassPlans.map((plan) => numericValue(plan.averageTreeCountPerHa)).filter((value) => value != null)
  const estimatedRates = estimatedRows.map((plan) => plan.thinningRate).filter((value) => value != null)
  const thinningMethod = thinningMethodForOperation(enriched.operationType)
  const calculationRules = enriched.calculationRules || designCalculationRules(false)
  const derivedParameters = [
    averageTreeCounts.length
      ? { key: 'average-tree-count', label: '每公顷平均株数', value: `${Math.min(...averageTreeCounts).toFixed(0)}—${Math.max(...averageTreeCounts).toFixed(0)} 株/公顷`, range: '小班矢量 MEI_GQ_ZS', constraint: '按小班面积折算作业前株数，作为间伐工程量计算基础', basis: '小班矢量属性', sourceMode: 'backend' }
      : undefined,
    (() => {
      const averageVolumes = smallClassPlans.map((plan) => numericValue(plan.averageVolumePerHa)).filter((value) => value != null)
      return averageVolumes.length
        ? { key: 'average-volume', label: '每公顷蓄积', value: `${Math.min(...averageVolumes).toFixed(2)}—${Math.max(...averageVolumes).toFixed(2)} m³/公顷`, range: '小班矢量 MEI_GQ_XJ', constraint: '按小班面积和间伐比例折算采伐蓄积，再计算剩余物清理量', basis: '小班矢量属性；峤岭样本剩余物公式', sourceMode: 'backend' }
        : undefined
    })(),
    { key: 'target-closure', label: '目标郁闭度', value: thinningMethod ? THINNING_RULE_DEFAULTS.targetClosure.toFixed(2) : '—', range: thinningMethod ? THINNING_RULE_DEFAULTS.source : '当前作业方法不适用', constraint: thinningMethod ? (calculationRules.confirmed ? '已确认目标值；现场按保留木和作业后郁闭度复核' : '试算目标；最终值需专业负责人确认') : '当前作业方法未启用自动间伐量计算', basis: THINNING_RULE_DEFAULTS.source, sourceMode: 'backend' },
    { key: 'operation-intensity', label: '作业强度', value: estimatedRows.length ? `${(Math.min(...estimatedRates) * 100).toFixed(1)}%—${(Math.max(...estimatedRates) * 100).toFixed(1)}%` : '无需间伐', range: thinningMethod ? '公益林15%、商品林20%；规范区间15%—50%' : '不适用', constraint: estimatedRows.length ? `已估算 ${estimatedRows.length} 个小班的间伐株数；${[...new Set(estimatedRows.map((plan) => plan.thinningRateBasis).filter(Boolean))].join('；')}${calculationRules.confirmed ? '；计算规则已确认，具体小班措施仍需核定' : ''}` : '当前小班数据未生成间伐株数', basis: `${THINNING_RULE_DEFAULTS.source}；${THINNING_RULE_DEFAULTS.rateSource}`, sourceMode: 'backend' },
    estimatedRows.length
      ? { key: 'estimated-thinning-count', label: '预计间伐株数', value: `${estimatedRows.reduce((sum, plan) => sum + (plan.thinningTreeCount || 0), 0)} 株（作业前 ${estimatedRows.reduce((sum, plan) => sum + (plan.beforeTreeCount || 0), 0)} 株）`, range: '每公顷株数 × 小班面积换算', constraint: calculationRules.confirmed ? '计算规则已确认；具体小班措施和工程量仍需专业核定' : '概算试算值，提交前需专业负责人确认', basis: `${THINNING_RULE_DEFAULTS.source}；面积换算`, sourceMode: 'backend' }
      : undefined,
  ].filter(Boolean)
  const derivedByKey = new Map(derivedParameters.map((parameter) => [parameter.key, parameter]))
  const parameters = [...(enriched.parameters || []).map((parameter) => derivedByKey.get(parameter.key) || parameter)]
  derivedParameters.forEach((parameter) => {
    if (!parameters.some((item) => item.key === parameter.key)) parameters.push(parameter)
  })
  const vectorAreaHa = smallClassPlans.reduce((sum, plan) => sum + (numericValue(plan.areaHa) || 0), 0)
  const areaDifferenceHa = areaBasis.areaHa == null ? 0 : areaBasis.areaHa - vectorAreaHa
  const areaDifferencePercent = areaBasis.areaHa == null || areaBasis.areaHa <= 0 ? 0 : Math.abs(areaDifferenceHa) / areaBasis.areaHa * 100
  const areaMismatch = areaBasis.areaHa != null && areaDifferencePercent > 1
  const pendingWithoutCalculationRules = (enriched.pendingConfirmations || []).filter((item) => item !== CALCULATION_RULE_CONFIRMATION_TEXT && !item.startsWith('确认计算规则：'))
  const pendingConfirmations = [
    ...pendingWithoutCalculationRules.filter((item) => !/(?:项目档案计划面积与小班矢量面积差异|核对.*面积基准与小班矢量面积差异)/u.test(item)),
    ...(calculationRules.confirmed ? [] : [CALCULATION_RULE_CONFIRMATION_TEXT]),
    ...(areaMismatch ? [`核对${areaBasis.source}面积基准与小班矢量面积差异`] : []),
  ]
  const gateChecks = (enriched.gateChecks || []).map((check) => check.key === 'project-area'
    ? {
      ...check,
      status: areaMismatch ? 'WARNING' : 'PASS',
      detail: areaBasis.areaHa == null
        ? '任务书和项目档案均没有可比较的计划面积。'
        : areaMismatch
          ? `${areaBasis.source}面积基准 ${areaBasis.areaHa.toFixed(4)} 公顷，小班属性面积合计 ${vectorAreaHa.toFixed(4)} 公顷，差异 ${Math.abs(areaDifferenceHa).toFixed(4)} 公顷（${areaDifferencePercent.toFixed(2)}%）。${areaBasis.archiveAreaHa != null && areaBasis.taskBookAreaHa != null ? `档案人工录入 ${areaBasis.archiveAreaHa.toFixed(4)} 公顷已保留为录入值。` : ''}请在成果签发前核对设计范围。`
          : `${areaBasis.source}面积基准与小班属性面积差异在 1% 以内（${Math.abs(areaDifferenceHa).toFixed(4)} 公顷）。`,
    }
    : check)
  return { ...enriched, parameters, smallClassPlans, gateChecks, calculationRules, pendingConfirmations, areaBasis: { ...areaBasis, vectorAreaHa, differenceHa: areaDifferenceHa, differencePercent: areaDifferencePercent } }
}

function budgetDesignContext(design) {
  const plans = Array.isArray(design?.smallClassPlans) ? design.smallClassPlans : []
  const totalAreaMu = plans.reduce((sum, plan) => sum + (numericValue(plan.areaMu) || 0), 0)
  const totalAreaHa = plans.reduce((sum, plan) => sum + (numericValue(plan.areaHa) || 0), 0)
  const weightedSlope = plans.reduce((sum, plan) => sum + (numericValue(plan.slope) || 0) * (numericValue(plan.areaMu) || 0), 0)
  const slopeWeight = plans.reduce((sum, plan) => sum + (numericValue(plan.areaMu) || 0), 0)
  const explicitTreeCount = plans.reduce((sum, plan) => sum + (numericValue(plan.thinnedTreeCount || plan.thinningTreeCount || plan.operationQuantity || plan.quantity) || 0), 0)
  const explicitQuantityRows = Array.isArray(design?.projectQuantities) ? design.projectQuantities : []
  const thinningRows = plans.map((plan) => ({ plan, thinningPlan: estimateThinningPlan(plan, design?.operationType) }))
  const thinningTreeCount = thinningRows.reduce((sum, item) => sum + (item.thinningPlan.thinningTreeCount || 0), 0)
  return {
    plans,
    totalAreaMu,
    totalAreaHa,
    averageSlope: slopeWeight > 0 ? weightedSlope / slopeWeight : undefined,
    explicitTreeCount: explicitTreeCount > 0 ? explicitTreeCount : undefined,
    explicitQuantityRows,
    thinningRows,
    thinningTreeCount,
  }
}

function libraryOperationTarget(design) {
  const text = `${asString(design?.operationType)} ${asString(design?.goal)}`
  const candidates = [
    [/间伐|疏伐|中幼林抚育|森林抚育/u, '抚育间伐'],
    [/修剪|修枝/u, '抚育间伐'],
    [/块状清理/u, '块状清理'],
    [/片状割草/u, '片状割草'],
    [/块状割草/u, '块状割草'],
    [/补植|补造/u, '补植补造'],
    [/病虫|防治/u, '喷洒农药'],
    [/施肥|树盘/u, '施肥及做树盘'],
    [/整地|水平带|坑塘/u, '穴状坑塘'],
    [/运输|运苗/u, '人工运输苗木'],
  ]
  return candidates.find(([pattern]) => pattern.test(text))?.[1] || asString(design?.operationType)
}

function selectPriceLibraryRows(libraryRows, design) {
  const target = libraryOperationTarget(design)
  if (!target) return { target: '当前设计工序', rows: [] }
  let rows = libraryRows.filter((row) => row.workItem === target || row.workItem.includes(target))
  if (target === '抚育间伐') {
    if (/修剪|修枝/u.test(`${asString(design?.operationType)} ${asString(design?.goal)}`)) {
      const pruningRows = rows.filter((row) => row.division.includes('修剪') || row.workContent.includes('枝'))
      if (pruningRows.length) rows = pruningRows
    } else {
      const divisionRows = rows.filter((row) => row.division.includes('抚育间伐'))
      if (divisionRows.length) rows = divisionRows
    }
  }
  const text = `${asString(design?.operationType)} ${asString(design?.goal)}`
  const density = text.match(/(\d+(?:\.\d+)?)\s*株[／/]亩/u)
  if (density) {
    const densityRows = rows.filter((row) => row.applicability.includes(`${density[1]}株/亩`) || row.applicability.includes(`${density[1]}株／亩`))
    if (densityRows.length) rows = densityRows
  }
  return { target, rows }
}

function explicitProjectQuantity(row, context) {
  const match = context.explicitQuantityRows.find((item) => (
    asString(item.quotaCode) === row.quotaCode
      || asString(item.workItem) === row.workItem
  ))
  return numericValue(match?.quantity)
}

function libraryQuantity(row, context) {
  const unit = asString(row.unit).replace(/\s+/g, '')
  const explicit = explicitProjectQuantity(row, context)
  if (explicit != null && explicit >= 0) return { quantity: explicit, basis: '当前项目工程量明细' }
  const areaMu = context.totalAreaMu
  const areaSqm = areaMu / AREA_SQM_TO_MU
  const areaUnit = unit.match(/^(\d+(?:\.\d+)?)亩$/u)
  if (areaUnit) return { quantity: areaMu / Number(areaUnit[1]), basis: '设计小班属性面积（亩）' }
  const squareUnit = unit.match(/^(\d+(?:\.\d+)?)(?:m²|m2|平方米)$/iu)
  if (squareUnit) return { quantity: areaSqm / Number(squareUnit[1]), basis: '设计小班属性面积（平方米）' }
  const lengthUnit = unit.match(/^(\d+(?:\.\d+)?)(?:m|米)$/iu)
  if (lengthUnit && /水平带|水平沟|带面/u.test(`${row.workItem || ''} ${row.applicability || ''}`)) {
    const widthMatch = `${row.workItem || ''} ${row.applicability || ''}`.match(/(?:宽|带面宽)\s*([0-9]+(?:\.[0-9]+)?)\s*(?:-|—|至)\s*([0-9]+(?:\.[0-9]+)?)\s*m?/iu)
    const width = widthMatch ? (Number(widthMatch[1]) + Number(widthMatch[2])) / 2 : 2.5
    return { quantity: areaSqm / width / Number(lengthUnit[1]), basis: `设计小班属性面积 ÷ 水平带平均带面宽 ${width.toFixed(2)} m` }
  }
  const treeUnit = unit.match(/^(\d+(?:\.\d+)?)株$/u)
  if (treeUnit && context.explicitTreeCount != null) return { quantity: context.explicitTreeCount / Number(treeUnit[1]), basis: '当前项目设计中的作业株数' }
  if (/株/u.test(unit)) return { reason: `定额单位为“${row.unit}”，当前设计没有可用的作业株数；请补充作业前后株数或项目工程量。` }
  if (/亩|m²|m2|平方米/iu.test(unit)) return { reason: `定额单位“${row.unit}”需要有效的小班面积；当前设计范围没有可用面积。` }
  return { reason: `定额单位为“${row.unit}”，当前设计暂不能自动换算工程量；请补充项目工程量。` }
}

function buildThinningBudgetItems(project, row, context) {
  const unit = asString(row.unit).replace(/\s+/g, '')
  // 部分历史价格库把“每10株”误写成“10m”；在抚育间伐工序中按株定额兼容该写法。
  const unitMatch = unit.match(/^(\d+(?:\.\d+)?)(?:株|m)$/iu)
  if (!unitMatch) {
    return { pendingItems: [{ workItem: row.workItem, quotaCode: row.quotaCode, unit: row.unit, reason: `当前抚育间伐定额单位为“${row.unit}”，需要可换算为“每若干株”的定额单位。` }], lineItems: [] }
  }
  const unitBase = Number(unitMatch[1])
  const thinningRows = context.thinningRows || []
  const missingRows = thinningRows.filter(({ thinningPlan }) => thinningPlan.status === 'MISSING_INPUT')
  const estimatedRows = thinningRows.filter(({ thinningPlan }) => thinningPlan.status === 'ESTIMATED' && thinningPlan.thinningTreeCount > 0)
  const pendingItems = []
  if (missingRows.length) {
    const missing = [...new Set(missingRows.flatMap(({ thinningPlan }) => thinningPlan.missingFields || []))]
    pendingItems.push({
      workItem: row.workItem,
      quotaCode: row.quotaCode,
      unit: row.unit,
      reason: `${missingRows.length} 个小班缺少${missing.join('、')}，无法完成间伐株数换算。请补充后重新生成概算。`,
    })
  }
  if (!estimatedRows.length) {
    pendingItems.push({
      workItem: row.workItem,
      quotaCode: row.quotaCode,
      unit: row.unit,
      reason: '当前设计没有生成可计价的间伐株数，请核对作业方式、目标郁闭度和小班现状参数。',
    })
    return { pendingItems, lineItems: [] }
  }
  const slopeResult = projectSlopeFactor(row, context)
  if (slopeResult.reason) {
    pendingItems.push({ workItem: row.workItem, quotaCode: row.quotaCode, unit: row.unit, reason: slopeResult.reason })
    return { pendingItems, lineItems: [] }
  }
  const lineItems = estimatedRows.map(({ plan, thinningPlan }, index) => {
    const quantity = thinningPlan.thinningTreeCount / unitBase
    const result = libraryCost(row, quantity, slopeResult.factor, project)
    const formattedCost = formatLibraryCost(result)
    return {
      id: `${project.id}-budget-thinning-${index + 1}`,
      workItem: row.workItem,
      budgetSection: '直接工程费 · 抚育间伐',
      unit: row.unit,
      quantity: quantity.toFixed(2),
      unitPrice: row.basePrice.toFixed(2),
      slopeFactor: slopeResult.factor.toFixed(2),
      subtotal: result.total.toFixed(2),
      quotaBasis: `${row.quotaCode}${row.quotaBasis ? `；${row.quotaBasis}` : ''}`,
      priceSource: row.priceSource,
      sourceMode: 'backend',
      smallClassId: asString(plan.smallClassId),
      areaMu: numericValue(plan.areaMu)?.toFixed(4) || '',
      areaHa: numericValue(plan.areaHa)?.toFixed(4) || '',
      averageTreeCountPerHa: numericValue(thinningPlan.averageTreeCountPerHa)?.toFixed(2) || '',
      averageVolumePerHa: numericValue(thinningPlan.averageVolumePerHa)?.toFixed(2) || '',
      targetClosure: thinningPlan.targetClosure.toFixed(2),
      beforeTreeCount: String(thinningPlan.beforeTreeCount),
      afterTreeCount: String(thinningPlan.afterTreeCount),
      thinningTreeCount: String(thinningPlan.thinningTreeCount),
      beforeVolume: numericValue(thinningPlan.beforeVolume)?.toFixed(2) || '',
      thinningVolume: numericValue(thinningPlan.thinningVolume)?.toFixed(2) || '',
      outputVolume: numericValue(thinningPlan.outputVolume)?.toFixed(2) || '',
      afterVolume: numericValue(thinningPlan.afterVolume)?.toFixed(2) || '',
      thinningRate: thinningPlan.thinningRatePercent,
      forestTypeCategory: thinningPlan.forestTypeCategory,
      forestTypeLabel: thinningPlan.forestTypeLabel,
      thinningRateBasis: thinningPlan.thinningRateBasis,
      costBreakdown: Object.fromEntries(Object.entries(formattedCost.costBreakdown).map(([key, value]) => [key, value.toFixed(2)])),
      feeBreakdown: Object.fromEntries(Object.entries(formattedCost.feeBreakdown).map(([key, value]) => [key, value.toFixed(2)])),
      quantityBasis: `${thinningPlan.thinningTreeCount} 株 ÷ ${unitBase} 株/定额单位`,
      calculationBasis: `${thinningPlan.calculationBasis}；定额工程量 = ${thinningPlan.thinningTreeCount} 株 ÷ ${unitBase} = ${quantity.toFixed(2)} ${row.unit}；${slopeResult.basis}；管理费按企业管理费、安措费和冬雨季施工增加费合并计算，利润 ${result.profitRate * 100}%，税金 ${result.taxRate * 100}%。`,
    }
  })
  return { pendingItems, lineItems }
}

function buildResidualBudgetItems(project, row, context) {
  const thinningRows = context.thinningRows || []
  const estimatedRows = thinningRows.filter(({ thinningPlan }) => thinningPlan.status === 'ESTIMATED' && thinningPlan.thinningTreeCount > 0)
  if (!estimatedRows.length) return { pendingItems: [], lineItems: [] }
  const missingVolumeRows = estimatedRows.filter(({ thinningPlan }) => numericValue(thinningPlan.thinningVolume) == null)
  const pendingItems = []
  if (missingVolumeRows.length) {
    pendingItems.push({
      workItem: '采伐剩余物处理',
      quotaCode: row?.quotaCode || '1-15',
      unit: row?.unit || 't',
      reason: `${missingVolumeRows.length} 个小班缺少每公顷蓄积，无法按采伐蓄积折算剩余物清理量；可补充每公顷蓄积后重新生成。`,
    })
  }
  if (!row) {
    pendingItems.push({ workItem: '采伐剩余物处理', quotaCode: '1-15', unit: 't', reason: '标准价格库缺少“采伐剩余物处理”定额，暂不能计价。' })
    return { pendingItems, lineItems: [] }
  }
  const slopeResult = projectSlopeFactor(row, context)
  if (slopeResult.reason) {
    pendingItems.push({ workItem: row.workItem, quotaCode: row.quotaCode, unit: row.unit, reason: slopeResult.reason })
    return { pendingItems, lineItems: [] }
  }
  const lineItems = estimatedRows
    .filter(({ thinningPlan }) => numericValue(thinningPlan.thinningVolume) != null)
    .map(({ plan, thinningPlan }, index) => {
      const thinningVolume = numericValue(thinningPlan.thinningVolume) || 0
      const residualMass = thinningVolume * RESIDUAL_RULE_DEFAULTS.massPerHarvestVolume
      const result = libraryCost(row, residualMass, slopeResult.factor, project)
      const formattedCost = formatLibraryCost(result)
      return {
        id: `${project.id}-budget-residual-${index + 1}`,
        workItem: row.workItem,
        budgetSection: '直接工程费 · 采伐剩余物处理',
        unit: row.unit,
        quantity: residualMass.toFixed(2),
        unitPrice: row.basePrice.toFixed(2),
        slopeFactor: slopeResult.factor.toFixed(2),
        subtotal: result.total.toFixed(2),
        quotaBasis: `${row.quotaCode}${row.quotaBasis ? `；${row.quotaBasis}` : ''}`,
        priceSource: row.priceSource,
        sourceMode: 'backend',
        smallClassId: asString(plan.smallClassId),
        areaMu: numericValue(plan.areaMu)?.toFixed(4) || '',
        areaHa: numericValue(plan.areaHa)?.toFixed(4) || '',
        averageTreeCountPerHa: numericValue(thinningPlan.averageTreeCountPerHa)?.toFixed(2) || '',
        averageVolumePerHa: numericValue(thinningPlan.averageVolumePerHa)?.toFixed(2) || '',
        targetClosure: thinningPlan.targetClosure.toFixed(2),
        beforeTreeCount: String(thinningPlan.beforeTreeCount),
        afterTreeCount: String(thinningPlan.afterTreeCount),
        thinningTreeCount: String(thinningPlan.thinningTreeCount),
        beforeVolume: numericValue(thinningPlan.beforeVolume)?.toFixed(2) || '',
        thinningVolume: thinningVolume.toFixed(2),
        outputVolume: numericValue(thinningPlan.outputVolume)?.toFixed(2) || '',
        afterVolume: numericValue(thinningPlan.afterVolume)?.toFixed(2) || '',
        thinningRate: thinningPlan.thinningRatePercent,
        forestTypeCategory: thinningPlan.forestTypeCategory,
        forestTypeLabel: thinningPlan.forestTypeLabel,
        thinningRateBasis: thinningPlan.thinningRateBasis,
        residualMass: residualMass.toFixed(2),
        costBreakdown: Object.fromEntries(Object.entries(formattedCost.costBreakdown).map(([key, value]) => [key, value.toFixed(2)])),
        feeBreakdown: Object.fromEntries(Object.entries(formattedCost.feeBreakdown).map(([key, value]) => [key, value.toFixed(2)])),
        quantityBasis: `采伐蓄积 ${thinningVolume.toFixed(2)} m³ × ${RESIDUAL_RULE_DEFAULTS.massPerHarvestVolume.toFixed(1)} t/m³`,
        calculationBasis: `${thinningPlan.calculationBasis}；${RESIDUAL_RULE_DEFAULTS.source}；${thinningVolume.toFixed(2)} m³ × ${RESIDUAL_RULE_DEFAULTS.massPerHarvestVolume.toFixed(1)} = ${residualMass.toFixed(2)} t；${slopeResult.basis}；管理费按企业管理费、安措费和冬雨季施工增加费合并计算，利润 ${result.profitRate * 100}%，税金 ${result.taxRate * 100}%。`,
      }
    })
  return { pendingItems, lineItems }
}

function projectSlopeFactor(row, context) {
  if (!row.slopeApplicable) return { factor: 1, basis: '该定额不适用坡度系数' }
  const slope = context.averageSlope
  if (slope == null) return { reason: '该定额适用坡度系数，但当前设计没有可用坡度。' }
  if (slope <= 15) return { factor: 1, basis: `平均坡度 ${slope.toFixed(2)}°，≤15°` }
  if (slope <= 25) return { factor: 1.1, basis: `平均坡度 ${slope.toFixed(2)}°，16°—25°` }
  return { factor: 1.2, basis: `平均坡度 ${slope.toFixed(2)}°，>25°` }
}

function libraryCost(row, quantity, slopeFactor, project) {
  const directTotal = row.basePrice * quantity * slopeFactor
  const labor = row.costs.labor * quantity * slopeFactor
  const providedMaterial = row.costs.material * quantity * slopeFactor
  const machine = row.costs.machine * quantity * slopeFactor
  const material = providedMaterial + (directTotal - labor - providedMaterial - machine)
  const managementRate = BUDGET_RULE_DEFAULTS.enterpriseManagementRate + BUDGET_RULE_DEFAULTS.safetyMeasureRate + BUDGET_RULE_DEFAULTS.winterRainRate
  const profitRate = BUDGET_RULE_DEFAULTS.profitRate
  const taxRate = numericValue(project?.form?.taxRate) ?? BUDGET_RULE_DEFAULTS.taxRate
  const enterpriseManagement = labor * BUDGET_RULE_DEFAULTS.enterpriseManagementRate
  const safetyMeasure = labor * BUDGET_RULE_DEFAULTS.safetyMeasureRate
  const winterRain = labor * BUDGET_RULE_DEFAULTS.winterRainRate
  const management = enterpriseManagement + safetyMeasure + winterRain
  const profit = labor * profitRate
  const tax = (directTotal + management + profit) * taxRate
  const costs = { labor, material, machine, management, profit, tax }
  const feeBreakdown = {
    directCost: directTotal,
    enterpriseManagement,
    safetyMeasure,
    winterRain,
    management,
    profit,
    tax,
    indirectCost: management + profit + tax,
  }
  return { costs, feeBreakdown, total: Object.values(costs).reduce((sum, value) => sum + value, 0), managementRate, profitRate, taxRate }
}

function roundMoney(value) {
  return Number((Number(value) || 0).toFixed(2))
}

function formatLibraryCost(result) {
  const subtotal = roundMoney(result.total)
  const directCost = roundMoney(result.feeBreakdown.directCost)
  const labor = roundMoney(result.costs.labor)
  const machine = roundMoney(result.costs.machine)
  const material = roundMoney(directCost - labor - machine)
  const enterpriseManagement = roundMoney(result.feeBreakdown.enterpriseManagement)
  const safetyMeasure = roundMoney(result.feeBreakdown.safetyMeasure)
  const winterRain = roundMoney(result.feeBreakdown.winterRain)
  const management = roundMoney(enterpriseManagement + safetyMeasure + winterRain)
  const profit = roundMoney(result.feeBreakdown.profit)
  const tax = roundMoney(subtotal - directCost - management - profit)
  const indirectCost = roundMoney(management + profit + tax)
  return {
    costBreakdown: { labor, material, machine, management, profit, tax },
    feeBreakdown: { directCost, enterpriseManagement, safetyMeasure, winterRain, management, profit, tax, indirectCost },
  }
}

function buildBudgetFromPriceLibrary(project, current, design, source, structuredSource) {
  const rows = priceLibraryRows(structuredSource)
  if (!rows.length) throw new HttpError(422, '标准价格库没有可使用的定额费用项。', 'PRICE_LIBRARY_EMPTY')
  const context = budgetDesignContext(design)
  const selection = selectPriceLibraryRows(rows, design)
  if (selection.rows.length > 1 && context.averageSlope != null) {
    const slope = context.averageSlope
    const slopeRows = selection.rows.filter((row) => {
      const text = `${row.applicability || ''} ${row.quotaCode || ''}`
      if (slope <= 15) return /≤?\s*15|15°以下|2-1/u.test(text)
      if (slope <= 25) return /≤?\s*25|16°.?25°|2-2/u.test(text)
      return /25以上|>\s*25|2-3/u.test(text)
    })
    if (slopeRows.length === 1) selection.rows = slopeRows
  }
  const pendingItems = []
  const lineItems = []
  const breakdown = { labor: 0, material: 0, machine: 0, management: 0, profit: 0, tax: 0 }
  const investmentBreakdown = { directCost: 0, indirectCost: 0, enterpriseManagement: 0, safetyMeasure: 0, winterRain: 0, management: 0, profit: 0, tax: 0 }
  const appendLineItems = (items) => {
    lineItems.push(...items)
    items.forEach((item) => {
      Object.entries(item.costBreakdown || {}).forEach(([key, value]) => { breakdown[key] += Number(value) })
      Object.entries(item.feeBreakdown || {}).forEach(([key, value]) => {
        if (Object.prototype.hasOwnProperty.call(investmentBreakdown, key)) investmentBreakdown[key] += Number(value)
      })
    })
  }
  if (!selection.rows.length) {
    pendingItems.push({ workItem: selection.target, quotaCode: '—', unit: '—', reason: `标准价格库中没有找到与“${selection.target}”对应的定额费用项。请确认作业措施或补充定额映射。` })
  } else if (selection.rows.length > 1) {
    pendingItems.push({ workItem: selection.target, quotaCode: selection.rows.map((row) => row.quotaCode).join('、'), unit: '—', reason: `匹配到多个定额：${selection.rows.map((row) => `${row.quotaCode}（${row.applicability || '条件未填写'}）`).join('；')}。请确认作业方式或适用条件。` })
  } else {
    const row = selection.rows[0]
    if (selection.target === '抚育间伐') {
      const thinningResult = buildThinningBudgetItems(project, row, context)
      pendingItems.push(...thinningResult.pendingItems)
      appendLineItems(thinningResult.lineItems)
      const residualRow = rows.find((candidate) => candidate.quotaCode === '1-15' || candidate.workItem === '采伐剩余物处理')
      const residualResult = buildResidualBudgetItems(project, residualRow, context)
      pendingItems.push(...residualResult.pendingItems)
      appendLineItems(residualResult.lineItems)
    } else {
      const quantityResult = libraryQuantity(row, context)
      const slopeResult = quantityResult.quantity == null ? { factor: 1 } : projectSlopeFactor(row, context)
      if (quantityResult.reason) pendingItems.push({ workItem: row.workItem, quotaCode: row.quotaCode, unit: row.unit, reason: quantityResult.reason })
      else if (slopeResult.reason) pendingItems.push({ workItem: row.workItem, quotaCode: row.quotaCode, unit: row.unit, reason: slopeResult.reason })
      else {
        const quantity = quantityResult.quantity
        const slopeFactor = slopeResult.factor
        const result = libraryCost(row, quantity, slopeFactor, project)
        const formattedCost = formatLibraryCost(result)
        appendLineItems([{
          id: `${project.id}-budget-generic-1`, workItem: row.workItem, budgetSection: `直接工程费 · ${row.workItem}`, unit: row.unit, quantity: quantity.toFixed(2), unitPrice: row.basePrice.toFixed(2), slopeFactor: slopeFactor.toFixed(2), subtotal: result.total.toFixed(2),
          quotaBasis: `${row.quotaCode}${row.quotaBasis ? `；${row.quotaBasis}` : ''}`, priceSource: row.priceSource, sourceMode: 'backend', costBreakdown: Object.fromEntries(Object.entries(formattedCost.costBreakdown).map(([key, value]) => [key, value.toFixed(2)])),
          feeBreakdown: Object.fromEntries(Object.entries(formattedCost.feeBreakdown).map(([key, value]) => [key, value.toFixed(2)])),
          quantityBasis: quantityResult.basis,
          calculationBasis: `${quantityResult.basis}；${slopeResult.basis}；管理费按企业管理费、安措费和冬雨季施工增加费合并计算，利润 ${result.profitRate * 100}%，税金 ${result.taxRate * 100}%`,
        }])
      }
    }
  }
  const total = lineItems.reduce((sum, item) => sum + Number(item.subtotal), 0)
  const estimatedPlans = context.thinningRows.filter(({ thinningPlan }) => thinningPlan.status === 'ESTIMATED')
  const quantitySummary = {
    smallClassCount: String(context.plans.length),
    estimatedSmallClassCount: String(estimatedPlans.length),
    areaMu: context.totalAreaMu.toFixed(4),
    areaHa: context.totalAreaHa.toFixed(4),
    beforeTreeCount: String(estimatedPlans.reduce((sum, item) => sum + (item.thinningPlan.beforeTreeCount || 0), 0)),
    thinningTreeCount: String(estimatedPlans.reduce((sum, item) => sum + (item.thinningPlan.thinningTreeCount || 0), 0)),
    afterTreeCount: String(estimatedPlans.reduce((sum, item) => sum + (item.thinningPlan.afterTreeCount || 0), 0)),
    beforeVolume: estimatedPlans.reduce((sum, item) => sum + (item.thinningPlan.beforeVolume || 0), 0).toFixed(2),
    thinningVolume: estimatedPlans.reduce((sum, item) => sum + (item.thinningPlan.thinningVolume || 0), 0).toFixed(2),
    outputVolume: estimatedPlans.reduce((sum, item) => sum + (item.thinningPlan.outputVolume || 0), 0).toFixed(2),
    residualMass: lineItems.filter((item) => item.workItem === '采伐剩余物处理').reduce((sum, item) => sum + Number(item.quantity || 0), 0).toFixed(2),
    afterVolume: estimatedPlans.reduce((sum, item) => sum + (item.thinningPlan.afterVolume || 0), 0).toFixed(2),
  }
  const quoteDates = rows.map((row) => row.priceDate).filter(Boolean)
  const quoteDate = quoteDates.sort().at(-1) || ''
  const quoteStale = isQuoteStale(quoteDate)
  return {
    status: pendingItems.length ? 'BLOCKED' : 'DRAFT', decisionId: design.id, decisionVersion: design.version, quotaVersion: `通用标准价格库${quoteDate ? ` · ${quoteDate}` : ''}`, quoteDate, quoteSource: [...new Set(rows.map((row) => row.priceSource).filter(Boolean))].join('、') || '通用标准价格库', quoteStale,
    lineItems, pendingItems, quantitySummary, costBreakdown: Object.fromEntries(Object.entries(breakdown).map(([key, value]) => [key, value.toFixed(2)])), investmentBreakdown: Object.fromEntries(Object.entries(investmentBreakdown).map(([key, value]) => [key, value.toFixed(2)])), total: total.toFixed(2),
    notes: [
      `已载入通用标准价格库 ${rows.length} 条定额费用项；项目价格库与当前项目资料保持分离。`,
      ...(!design.selectedSmallClassIds?.length ? [`当前设计尚未接收已确认的小班筛选范围，概算按当前设计中的 ${context.plans.length} 个小班试算；请先核对任务书要求的小班范围。`] : []),
      ...(lineItems.length ? [selection.target === '抚育间伐' ? `已按小班每公顷平均株数与面积换算作业前株数，按林种经验口径（公益林15%、商品林20%）并受15%—50%规范区间约束试算间伐株数，再按每 ${selection.rows[0]?.unit || '100 株'} 定额计价；结果需专业负责人确认。` : '已按当前设计范围工程量、定额基价和适用坡度系数生成费用明细。'] : []),
      ...(lineItems.some((item) => item.workItem === '采伐剩余物处理') ? [`已按小班每公顷蓄积、面积和间伐比例折算采伐蓄积，再按“${RESIDUAL_RULE_DEFAULTS.source}”计入剩余物清理费用；该项需专业负责人复核。`] : []),
      ...(lineItems.length ? [`概算已汇总直接工程费、企业管理费、安措费、冬雨季施工增加费、利润和税金；页面同时保留六项费用拆分。`] : []),
      ...(pendingItems.length ? pendingItems.map((item) => `${item.workItem}（${item.quotaCode}）：${item.reason}`) : []),
      ...(quoteStale ? ['价格日期距当前超过六个月或无法确认有效期，概算需要人工复核。'] : []),
    ],
    basedOn: { sourceDatasetId: source.dataset.id, sourceFileName: source.dataset.file_name, sourceMode: 'backend', sourceKind: 'PRICE_LIBRARY', calculationRules: { ...BUDGET_RULE_DEFAULTS, publicForestThinningRate: THINNING_RULE_DEFAULTS.publicForestRate, commercialForestThinningRate: THINNING_RULE_DEFAULTS.commercialForestRate, targetClosure: THINNING_RULE_DEFAULTS.targetClosure, outputVolumeRate: RESIDUAL_RULE_DEFAULTS.outputVolumeRate, residualMassPerHarvestVolume: RESIDUAL_RULE_DEFAULTS.massPerHarvestVolume, outputRuleSource: RESIDUAL_RULE_DEFAULTS.outputSource, residualRuleSource: RESIDUAL_RULE_DEFAULTS.source } }, currentVersion: current?.version || 0,
  }
}

async function buildBudget(project, current, options = {}) {
  const storedDesign = getWorkflowRecord(project.id, 'designDecision')
  const design = await enrichDesignForBudget(project, storedDesign)
  if (!design || design.status !== 'CONFIRMED') throw new HttpError(409, '设计决策尚未确认，不能生成概算。', 'DESIGN_NOT_CONFIRMED')
  if (options.pricingMode === 'MANUAL_MU') {
    try { return buildManualMuBudget(design, options, options.actor) }
    catch (error) { throw new HttpError(422, error.message, 'MANUAL_PRICE_INVALID') }
  }
  if (options.pricingMode && options.pricingMode !== 'UPLOADED_BASIS') throw new HttpError(422, '计价方式无效。', 'BUDGET_PRICING_MODE_INVALID')
  const source = await readUploadedDataset(project.id, 'SEEDLING_QUOTE')
  if (!source) throw new HttpError(409, '请先上传概算价格依据或通用标准价格库。', 'BUDGET_PRICE_SOURCE_REQUIRED')
  const sourceExtension = extname(source.dataset.file_name).toLowerCase()
  if (sourceExtension === '.pdf') throw new HttpError(422, 'PDF 已保存为价格依据附件。生成概算请上传含完整费用明细的 Word、Excel 或 CSV 文件。', 'BUDGET_PRICE_SOURCE_UNSTRUCTURED')
  if (!['.csv', '.xlsx', '.xls', '.ods', '.doc', '.docx'].includes(sourceExtension)) throw new HttpError(422, '概算价格明细仅支持 Word、Excel 或 CSV 文件。', 'BUDGET_PRICE_SOURCE_FORMAT_INVALID')
  let structuredSource = source.buffer
  if (sourceExtension === '.doc' || sourceExtension === '.docx') {
    let wordPath = source.dataset.file_path
    if (sourceExtension === '.doc') {
      try {
        const converted = await convertOfficeFile(wordPath, 'docx', 'docx')
        wordPath = `${wordPath}.docx`
        await writeFile(wordPath, converted, { flag: 'wx' })
      } catch (error) {
        throw new HttpError(503, `Word 概算价格解析失败：${error instanceof Error ? error.message : '请检查文档转换服务。'}`, 'BUDGET_PRICE_SOURCE_PARSE_FAILED')
      }
    }
    try {
      const analysis = await analyzeWordPriceBasis(wordPath, source.dataset.file_name, true)
      if (analysis.status !== 'QUALITY_REVIEW') throw new HttpError(422, analysis.notes?.at(-1) || 'Word 概算明细未通过检查。', 'BUDGET_PRICE_SOURCE_UNSTRUCTURED')
      structuredSource = Buffer.from(analysis.csv, 'utf8')
    } finally {
      if (sourceExtension === '.doc') await rm(wordPath, { force: true })
    }
  } else if (sourceExtension !== '.csv') {
    try {
      structuredSource = await convertOfficeFile(source.dataset.file_path, 'csv', 'csv')
    } catch (error) {
      throw new HttpError(503, `Excel 概算价格解析失败：${error instanceof Error ? error.message : '请检查文档转换服务。'}`, 'BUDGET_PRICE_SOURCE_PARSE_FAILED')
    }
  }
  const sourceKind = source.metadata?.dataKind || (isPriceLibraryHeaders(parseCsv(structuredSource).headers) ? 'PRICE_LIBRARY' : 'PROJECT_DETAIL')
  if (sourceKind === 'PRICE_LIBRARY') {
    if (options.pricingScope === 'ALL_DESIGNED_PARCELS') throw new HttpError(422, '全部设计小班计价当前仅支持按面积报价；按株等定额需先核定实际作业工程量。', 'BUDGET_SCOPE_UNIT_UNSUPPORTED')
    return buildBudgetFromPriceLibrary(project, current, design, source, structuredSource)
  }
  const rows = budgetSourceRows(structuredSource)
  if (!rows.length) throw new HttpError(422, '价格依据文件没有可计算的费用记录。', 'BUDGET_PRICE_SOURCE_EMPTY')
  const invalidRows = rows.filter((row) => !row.workItem || !row.unit || row.quantity == null || row.quantity < 0 || row.unitPrice == null || row.unitPrice < 0 || row.slopeFactor <= 0)
  if (invalidRows.length) throw new HttpError(422, `价格依据中有 ${invalidRows.length} 条记录字段或数值无效。`, 'BUDGET_PRICE_SOURCE_INVALID', { invalidRows: invalidRows.length })
  const costKeys = Object.keys(COST_COMPONENT_LABELS)
  const partiallyMappedCostRows = rows.filter((row) => {
    const present = costKeys.filter((key) => row.costs[key] != null).length
    return present > 0 && present < costKeys.length
  })
  if (partiallyMappedCostRows.length) throw new HttpError(422, `价格依据中有 ${partiallyMappedCostRows.length} 条记录只提供了部分费用拆分，需同时提供人工、材料、机械、管理费、利润和税金。`, 'BUDGET_COST_BREAKDOWN_INCOMPLETE', { invalidRows: partiallyMappedCostRows.length })
  const hasCompleteCostBreakdown = rows.every((row) => costKeys.every((key) => row.costs[key] != null && row.costs[key] >= 0))
  if (hasCompleteCostBreakdown) {
    const mismatchedRows = rows.filter((row) => {
      const subtotal = row.quantity * row.unitPrice * row.slopeFactor
      const componentTotal = costKeys.reduce((sum, key) => sum + row.costs[key], 0)
      return Math.abs(subtotal - componentTotal) > 0.05
    })
    if (mismatchedRows.length) throw new HttpError(422, `价格依据中有 ${mismatchedRows.length} 条记录的六项费用合计与工程量×单价×坡度系数不一致，请核对后重新上传。`, 'BUDGET_COST_BREAKDOWN_MISMATCH', { invalidRows: mismatchedRows.length })
  }
  const allDesigned = options.pricingScope === 'ALL_DESIGNED_PARCELS'
  const pricingScope = {
    mode: allDesigned ? 'ALL_DESIGNED_PARCELS' : 'ESTIMATED_OPERATIONS',
    reason: allDesigned ? asString(options.pricingScopeReason) : '按现有作业工程量试算结果确定计价小班',
    ...(allDesigned ? { requestedBy: asString(options.actor), requestedAt: now() } : {}),
  }
  const actual = actualProjectQuoteRows(rows, design.smallClassPlans || [], design.operationType, estimateThinningPlan, { pricingScope: pricingScope.mode })
  const lineItems = actual.items.map(({ row, plan, areaHa, quantity }, index) => {
    const subtotal = roundMoney(quantity * row.unitPrice * row.slopeFactor)
    const thinning = estimateThinningPlan(plan, plan.requestedOperationType || design.operationType)
    return {
      id: `${project.id}-budget-line-${index + 1}`, workItem: row.workItem,
      budgetSection: `直接工程费 · ${row.workItem}`, smallClassId: asString(plan.smallClassId),
      areaHa: String(areaHa), areaMu: String(areaHa * 15), unit: row.unit,
      quantity: String(Number(quantity.toFixed(8))), unitPrice: row.unitPrice.toFixed(2), slopeFactor: row.slopeFactor.toFixed(2), subtotal: subtotal.toFixed(2),
      originalQuantity: String(row.quantity), quantityBasis: allDesigned ? '按明确选择的全部设计小班属性面积测算，逐小班汇总' : '实际设计作业小班面积，逐小班汇总',
      pricingScope: pricingScope.mode, operationQuantityStatus: thinning.status,
      quotaBasis: row.quotaBasis || '价格依据未提供定额编号', priceSource: row.priceSource || '价格依据未提供来源', sourceMode: 'backend',
      forestTypeLabel: thinning.forestTypeLabel, beforeTreeCount: thinning.beforeTreeCount?.toFixed(0),
      thinningTreeCount: thinning.thinningTreeCount?.toFixed(0), afterTreeCount: thinning.afterTreeCount?.toFixed(0),
      thinningRate: thinning.thinningRatePercent, thinningRateBasis: thinning.thinningRateBasis,
      calculationBasis: `小班面积 ${areaHa} 公顷；工程量 ${quantity} ${row.unit} × 单价 ${row.unitPrice} 元 × 坡度系数 ${row.slopeFactor}；费用拆分沿用原报价构成比例。${allDesigned && thinning.status === 'NO_THINNING' ? '本小班按全部设计小班计价范围纳入面积报价，现有郁闭度规则未生成采伐株数，具体作业措施及株数须另行核定，不以计价结果替代。' : ''}`,
      ...(hasCompleteCostBreakdown ? { costBreakdown: allocateCostComponents(subtotal, row.costs) } : {}),
    }
  })
  const total = lineItems.reduce((sum, item) => sum + Math.round(Number(item.subtotal) * 100), 0) / 100
  const pricedPlans = [...new Map(actual.items.map(({ plan }) => [plan.smallClassId, plan])).values()]
  const pricedAreaHa = parcelAreaTotal(pricedPlans)
  const quantitySummary = {
    smallClassCount: String(design.smallClassPlans.length), estimatedSmallClassCount: String(pricedPlans.length),
    areaHa: parcelAreaTotal(design.smallClassPlans).toFixed(4), areaMu: (parcelAreaTotal(design.smallClassPlans) * 15).toFixed(4),
    pricedAreaHa: pricedAreaHa.toFixed(4), pricedAreaMu: (pricedAreaHa * 15).toFixed(4),
    ...Object.fromEntries(['beforeTreeCount', 'thinningTreeCount', 'afterTreeCount', 'beforeVolume', 'thinningVolume', 'outputVolume', 'afterVolume'].map((key) => [key, pricedPlans.reduce((sum, plan) => sum + (numericValue(estimateThinningPlan(plan, plan.requestedOperationType || design.operationType)[key]) || 0), 0).toFixed(2)])),
    residualMass: '0.00',
  }
  const quoteDate = rows.map((row) => row.priceDate).filter(Boolean).sort().at(-1) || ''
  const quoteStale = isQuoteStale(quoteDate)
  const currentVersion = current?.version || 0
  const costBreakdown = hasCompleteCostBreakdown
    ? Object.fromEntries(costKeys.map((key) => [key, (lineItems.reduce((sum, item) => sum + Math.round(Number(item.costBreakdown[key]) * 100), 0) / 100).toFixed(2)]))
    : Object.fromEntries(costKeys.map((key) => [key, '未拆分']))
  const directCost = ['labor', 'material', 'machine'].reduce((sum, key) => sum + (Number(costBreakdown[key]) || 0), 0)
  return {
    status: actual.pendingItems.length || !lineItems.length ? 'BLOCKED' : 'DRAFT', decisionId: design.id, decisionVersion: design.version,
    quotaVersion: rows.map((row) => row.quotaBasis).filter(Boolean).join('、') || '价格依据未提供定额版本', quoteDate,
    quoteSource: [...new Set(lineItems.map((row) => row.priceSource))].join('、') || '价格依据文件', quoteStale,
    lineItems, costBreakdown, quantitySummary, pricingScope, excludedItems: actual.excludedItems,
    pendingItems: [...actual.pendingItems, ...(!lineItems.length && !actual.pendingItems.length ? [{ workItem: '当前设计', quotaCode: '', unit: '', reason: '报价中没有与当前小班实际作业相匹配的可计价项目。' }] : [])],
    investmentBreakdown: { directCost: directCost.toFixed(2), indirectCost: (total - directCost).toFixed(2), management: costBreakdown.management, profit: costBreakdown.profit, tax: costBreakdown.tax }, total: total.toFixed(2),
    notes: [
      `设计总面积 ${quantitySummary.areaHa} 公顷，实际计价 ${pricedPlans.length} 个小班、${quantitySummary.pricedAreaHa} 公顷。`,
      allDesigned ? `按全部设计小班面积和文件标注的作业类型测算，单价和坡度系数沿用报价。计价范围依据：${pricingScope.reason}。现有规则未生成采伐株数的小班，具体措施和株数需另行核定，本次未虚构或追加采伐工程量。` : '仅按当前小班实际设计的作业计费，无需间伐的小班不计间伐施工费；单价和坡度系数沿用报价。',
      ...actual.excludedItems.map((row) => `未计费：${row.workItem}，${row.reason}。`),
      ...(quoteStale ? ['价格日期距当前超过六个月或无法确认有效期，概算不能直接确认。'] : []),
      ...(hasCompleteCostBreakdown ? ['六项费用依原报价构成比例分摊至实际计价小班，按分归集并与概算总额一致。'] : ['当前价格依据缺少六项费用拆分，补齐后才能确认概算。']),
    ],
    basedOn: { sourceDatasetId: source.dataset.id, sourceFileName: source.dataset.file_name, sourceMode: 'backend', quantityRuleVersion: QUANTITY_RULE_VERSION }, currentVersion,
  }
}

function budgetForView(budget) {
  return budget ? { ...budget, requiresRecalculation: budget.quantityRuleVersion !== QUANTITY_RULE_VERSION } : budget
}

async function generateBudget(projectId, actor, options = {}) {
  const project = getProject(projectId)
  if (!project) throw new HttpError(404, '项目档案不存在。', 'PROJECT_NOT_FOUND')
  const current = getWorkflowRecord(projectId, 'budget')
  const scope = asString(options.pricingScope) || 'ESTIMATED_OPERATIONS'
  if (!['ESTIMATED_OPERATIONS', 'ALL_DESIGNED_PARCELS'].includes(scope)) throw new HttpError(422, '计价范围无效。', 'BUDGET_SCOPE_INVALID')
  if (scope === 'ALL_DESIGNED_PARCELS' && !asString(options.pricingScopeReason)) throw new HttpError(422, '全部设计小班计价需填写范围选择依据。', 'BUDGET_SCOPE_REASON_REQUIRED')
  if (current?.status === 'CONFIRMED' && current.quantityRuleVersion === QUANTITY_RULE_VERSION) throw new HttpError(409, '概算已经确认，当前版本不能覆盖生成。', 'BUDGET_VERSION_LOCKED')
  const payload = { ...await buildBudget(project, current, { ...options, pricingScope: scope, actor }), quantityRuleVersion: QUANTITY_RULE_VERSION, ...(current ? { recalculatedFrom: { version: current.version, total: current.total, status: current.status } } : {}) }
  return saveWorkflowRecord(project, 'budget', payload, actor, '生成概算草稿', payload.pricingMode === 'MANUAL_MU' ? '按全部设计小班实际亩数与人工填报综合单价计价，不额外加费。' : '读取真实价格依据文件，计算工程量、单价、坡度系数和小计。')
}

async function submitBudget(projectId, actor, options = {}) {
  const project = getProject(projectId)
  const current = getWorkflowRecord(projectId, 'budget')
  if (!project || !current || (!current.lineItems?.length && !current.pendingItems?.length)) throw new HttpError(409, '请先上传价格依据并生成概算草稿。', 'BUDGET_DRAFT_REQUIRED')
  if (current.pendingItems?.length) throw new HttpError(409, `概算还有 ${current.pendingItems.length} 项待补充：${current.pendingItems.map((item) => item.reason).join('；')}`, 'BUDGET_INPUT_INCOMPLETE', { pendingItems: current.pendingItems })
  const acknowledgeQuoteDate = Boolean(options?.acknowledgeQuoteDate)
  if (current.quoteStale && !current.quoteDateAcknowledged && !acknowledgeQuoteDate) {
    throw new HttpError(409, '价格日期需要人工核对。请确认价格来源和有效期后再提交概算确认。', 'BUDGET_QUOTE_STALE', { quoteDate: current.quoteDate, requiresQuoteDateAcknowledgement: true })
  }
  const acknowledgement = current.quoteStale && acknowledgeQuoteDate
    ? { quoteDateAcknowledged: true, quoteDateAcknowledgedBy: actor, quoteDateAcknowledgedAt: now() }
    : {}
  return saveWorkflowRecord(project, 'budget', { ...current, ...acknowledgement, status: 'NEEDS_CONFIRMATION' }, actor, current.quoteStale ? '核对价格日期并提交概算确认' : '提交概算确认', current.quoteStale ? `已由 ${actor || '当前用户'} 核对价格日期 ${current.quoteDate || '未标注'}，概算明细提交技术负责人确认。` : '概算明细已提交技术负责人确认。')
}

async function confirmBudget(projectId, actor) {
  const confirmer = asString(actor)
  if (!confirmer) throw new HttpError(422, '请填写概算确认人姓名。', 'ACTOR_REQUIRED')
  const project = getProject(projectId)
  const current = getWorkflowRecord(projectId, 'budget')
  if (!project || !current || current.status !== 'NEEDS_CONFIRMATION') throw new HttpError(409, '当前概算不处于待确认状态。', 'BUDGET_CONFIRMATION_INVALID')
  const breakdownValues = Object.values(current.costBreakdown || {})
  if (current.pricingMode !== 'MANUAL_MU' && breakdownValues.some((value) => numericValue(value) == null)) throw new HttpError(409, '当前价格依据未提供六项费用拆分，补齐人工、材料、机械、管理费、利润和税金后才能确认。', 'BUDGET_BREAKDOWN_REQUIRED')
  return saveWorkflowRecord(project, 'budget', { ...current, status: 'CONFIRMED', confirmedBy: confirmer, confirmedAt: now() }, confirmer, '确认概算', `概算负责人 ${confirmer} 已确认概算。`)
}

function csvCell(value) {
  const text = asString(value)
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

function budgetCsv(budget) {
  const headers = ['小班号', '费用项', '概算分组', '单位', '工程量', '工程量依据', '林种分类', '每公顷平均株数', '每公顷蓄积', '作业前株数', '间伐比例', '间伐比例依据', '间伐株数', '作业后株数', '作业前蓄积', '采伐蓄积', '出材量', '剩余物清理量_吨', '作业后蓄积', '单价_元', '坡度系数', '小计_元', '定额依据', '价格来源', '计算依据']
  const rows = budget.lineItems.map((item) => [item.smallClassId, item.workItem, item.budgetSection, item.unit, item.quantity, item.quantityBasis, item.forestTypeLabel || item.forestTypeCategory, item.averageTreeCountPerHa, item.averageVolumePerHa, item.beforeTreeCount, item.thinningRate, item.thinningRateBasis, item.thinningTreeCount, item.afterTreeCount, item.beforeVolume, item.thinningVolume, item.outputVolume, item.residualMass, item.afterVolume, item.unitPrice, item.slopeFactor, item.subtotal, item.quotaBasis, item.priceSource, item.calculationBasis])
  return `\uFEFF${[headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\n')}\n`
}

function htmlEscape(value) {
  return asString(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

function designHtml(project, design) {
  const gates = design.gateChecks.map((check) => `<li><strong>${htmlEscape(check.label)}</strong>：${htmlEscape(check.status)}；${htmlEscape(check.detail)}</li>`).join('')
  const candidates = design.speciesCandidates.map((candidate) => `<li><strong>${htmlEscape(candidate.name)}</strong>：${htmlEscape(candidate.composition)}；目标：${htmlEscape(candidate.target)}；依据：${htmlEscape(candidate.habitatBasis)}</li>`).join('')
  const parameters = design.parameters.map((parameter) => `<tr><td>${htmlEscape(parameter.label)}</td><td>${htmlEscape(parameter.value)}</td><td>${htmlEscape(parameter.range)}</td><td>${htmlEscape(parameter.constraint)}</td><td>${htmlEscape(parameter.basis)}</td></tr>`).join('')
  const pending = design.pendingConfirmations.length ? design.pendingConfirmations.map((item) => `<li>${htmlEscape(item)}</li>`).join('') : '<li>无</li>'
  const diagnosisLine = design.diagnosisId ? `已引用小班诊断 v${htmlEscape(design.diagnosisVersion)}，范围 ${htmlEscape(design.selectedSmallClassIds?.length || 0)} 个小班。` : '当前设计未引用已转入的诊断上下文。'
  return `<!doctype html><html><head><meta charset="utf-8"><title>${htmlEscape(project.form.projectName)} · 经营方案与作业设计</title><style>body{font-family:Arial,"Microsoft YaHei",sans-serif;color:#25352b;line-height:1.6}h1{font-size:22px}h2{font-size:16px;border-bottom:1px solid #cbd9cf;padding-bottom:4px;margin-top:24px}table{border-collapse:collapse;width:100%;font-size:11px}th,td{border:1px solid #cbd9cf;padding:6px;text-align:left;vertical-align:top}th{background:#eef6ef}</style></head><body><h1>${htmlEscape(project.form.projectName)} · 经营方案与作业设计</h1><p>项目编号：${htmlEscape(project.id)}<br>项目版本：v${htmlEscape(project.version)}<br>设计版本：v${htmlEscape(design.version)}<br>规则版本：${htmlEscape(design.ruleVersion || '未记录')}<br>作业类型：${htmlEscape(design.operationType)}<br>经营目标：${htmlEscape(design.goal)}<br>${htmlEscape(diagnosisLine)}</p><h2>设计前置门禁</h2><ul>${gates}</ul><h2>候选方案</h2><ul>${candidates}</ul><h2>关键作业参数</h2><table><thead><tr><th>参数</th><th>建议值</th><th>允许范围</th><th>约束</th><th>依据</th></tr></thead><tbody>${parameters}</tbody></table><h2>待确认项</h2><ul>${pending}</ul></body></html>`
}

async function convertWithOffice(sourceName, sourceContent, outputFormat, outputFileName, outputDir) {
  const workDir = await mkdtemp(join(tmpdir(), 'forest-quality-office-'))
  const profileDir = join(workDir, 'profile')
  await mkdir(profileDir, { recursive: true })
  const userProfile = pathToFileURL(profileDir).href
  const sourcePath = join(workDir, sourceName)
  const outputPath = join(outputDir, outputFileName)
  try {
    await writeFile(sourcePath, sourceContent)
    await execFileAsync(OFFICE_BIN, [`-env:UserInstallation=${userProfile}`, '--headless', '--nologo', '--nodefault', '--norestore', '--convert-to', outputFormat, '--outdir', outputDir, sourcePath], { timeout: 120000, maxBuffer: 4 * 1024 * 1024 })
    if (!existsSync(outputPath)) throw new Error(`转换完成但未找到输出文件：${outputFileName}`)
    return outputPath
  } finally {
    await rm(workDir, { recursive: true, force: true })
  }
}

const REPORT_PDF_HEADER = String.raw`
\usepackage{fancyhdr}
\usepackage{etoolbox}
\usepackage{caption}
\usepackage{booktabs}
\usepackage{array}
\usepackage{pdflscape}
\usepackage{xcolor}
\definecolor{ForestGreen}{HTML}{000000}
\definecolor{ForestGold}{HTML}{000000}
\definecolor{ForestMuted}{HTML}{000000}
\setlength{\parindent}{2em}
\setlength{\parskip}{0pt}
\linespread{1.5}
\setlength{\tabcolsep}{4pt}
\renewcommand{\arraystretch}{1.24}
\AtBeginEnvironment{longtable}{\small\setlength{\tabcolsep}{4pt}}
\setlength{\LTleft}{0pt}
\setlength{\LTright}{0pt}
\setlength{\heavyrulewidth}{0.55pt}
\setlength{\lightrulewidth}{0.35pt}
\makeatletter
\renewcommand{\section}{\@startsection{section}{1}{0pt}{20pt}{9pt}{\normalfont\Large\bfseries\color{ForestGreen}}}
\renewcommand{\subsection}{\@startsection{subsection}{2}{0pt}{13pt}{5pt}{\normalfont\large\bfseries\color{ForestGreen}}}
\renewcommand{\subsubsection}{\@startsection{subsubsection}{3}{0pt}{10pt}{3pt}{\normalfont\normalsize\bfseries\color{ForestGold}}}
\makeatother
\captionsetup{labelformat=empty,font=small,skip=4pt}
\newcommand{\fronttitle}[1]{\begin{center}{\Large\bfseries #1}\end{center}}
\renewcommand{\contentsname}{目录}
\setcounter{tocdepth}{2}
\fancypagestyle{report}{%
  \fancyhf{}%
  \fancyfoot[C]{\small\color{ForestMuted}\thepage}%
  \renewcommand{\headrulewidth}{0pt}%
  \renewcommand{\footrulewidth}{0pt}%
}
\fancypagestyle{landscape-report}{%
  \fancyhf{}%
  \fancyfoot[C]{\small\color{ForestMuted}\thepage}%
  \renewcommand{\headrulewidth}{0pt}%
  \renewcommand{\footrulewidth}{0pt}%
}
\pagestyle{report}
`

const REPORT_HTML_CSS = `
@page { size: A4; margin: 17mm 16mm 18mm 16mm; }
* { box-sizing: border-box; }
body {
  font-family: "Hiragino Sans GB", "PingFang SC", "Microsoft YaHei", sans-serif;
  color: #20372B;
  font-size: 10pt;
  line-height: 1.55;
  max-width: 178mm;
  margin: 0 auto;
}
h1 { color: #20372B; font-size: 24pt; line-height: 1.25; margin: 0 0 10pt; page-break-after: avoid; }
h2 { color: #2D5940; font-size: 16pt; border-bottom: 1.2pt solid #AFC6B4; padding-bottom: 4pt; margin: 18pt 0 8pt; page-break-after: avoid; }
h3 { color: #A9782F; font-size: 11.5pt; margin: 11pt 0 5pt; page-break-after: avoid; }
p { margin: 0 0 6pt; }
blockquote { margin: 10pt 0; padding: 8pt 12pt; background: #F1F6F2; border-left: 3pt solid #4E8060; color: #4B6152; }
ul, ol { margin-top: 4pt; margin-bottom: 7pt; padding-left: 18pt; }
li { margin: 2pt 0; }
table { width: 100%; table-layout: fixed; border-collapse: collapse; margin: 7pt 0 10pt; font-size: 8.4pt; page-break-inside: auto; }
thead { display: table-header-group; }
tr { page-break-inside: avoid; page-break-after: auto; }
th, td { border: 0.6pt solid #C9D7CC; padding: 4pt 5pt; vertical-align: top; overflow-wrap: anywhere; word-break: break-all; }
th { color: #FFFFFF; background: #2D5940; font-weight: 700; }
tr:nth-child(even) td { background: #F5F8F5; }
img { display: block; max-width: 100%; height: auto; margin: 8pt auto 3pt; }
em { color: #65766A; font-size: 9pt; }
hr { border: 0; border-top: 0.7pt solid #C9D7CC; margin: 15pt 0; }
code { font-family: "SFMono-Regular", Consolas, monospace; font-size: 8.5pt; }
`

async function copyReportAssets(assetDir, workDir) {
  if (!assetDir || !existsSync(assetDir)) return
  const targetDir = join(workDir, 'assets')
  await mkdir(targetDir, { recursive: true })
  for (const fileName of (await readdir(assetDir)).filter(name => /^(?:report-|appendix-).+\.(?:png|jpe?g|json)$/u.test(name))) {
    const sourcePath = join(assetDir, fileName)
    if (existsSync(sourcePath)) await copyFile(sourcePath, join(targetDir, fileName))
  }
}

async function convertMarkdownToDocx(sourceName, sourceContent, outputFileName, outputDir, assetDir) {
  const workDir = await mkdtemp(join(tmpdir(), 'forest-quality-report-docx-'))
  const markdownPath = join(workDir, sourceName)
  const generatedPath = join(workDir, outputFileName)
  const outputPath = join(outputDir, outputFileName)
  try {
    await writeFile(markdownPath, sourceContent, 'utf8')
    await copyReportAssets(assetDir, workDir)
    await execFileAsync(PYTHON_BIN, [REPORT_DOCX_SCRIPT, markdownPath, generatedPath], { timeout: 180000, maxBuffer: 8 * 1024 * 1024 })
    // Layout evaluates PAGEREF fields, but PDF export does not save their DOCX caches.
    // Re-save in a separate directory and copy only evaluated caches to retain our styles.
    const evaluatedDir = join(workDir, 'evaluated')
    await mkdir(evaluatedDir)
    const evaluatedPath = await convertExistingWithOffice(generatedPath, 'docx', outputFileName, evaluatedDir)
    await execFileAsync(PYTHON_BIN, [join(BACKEND_ROOT, 'scripts', 'cache_report_page_refs.py'), generatedPath, evaluatedPath], { timeout: 30000, maxBuffer: 4 * 1024 * 1024 })
    await copyFile(generatedPath, outputPath)
    if (!existsSync(outputPath)) throw new Error(`转换完成但未找到输出文件：${outputFileName}`)
    return outputPath
  } finally {
    await rm(workDir, { recursive: true, force: true })
  }
}

async function convertExistingWithOffice(sourcePath, outputFormat, outputFileName, outputDir) {
  const workDir = await mkdtemp(join(tmpdir(), 'forest-quality-office-existing-'))
  const profileDir = join(workDir, 'profile')
  await mkdir(profileDir, { recursive: true })
  const userProfile = pathToFileURL(profileDir).href
  const outputPath = join(outputDir, outputFileName)
  try {
    await execFileAsync(OFFICE_BIN, [`-env:UserInstallation=${userProfile}`, '--headless', '--nologo', '--nodefault', '--norestore', '--convert-to', outputFormat, '--outdir', outputDir, sourcePath], { timeout: 120000, maxBuffer: 4 * 1024 * 1024 })
    if (!existsSync(outputPath)) throw new Error(`转换完成但未找到输出文件：${outputFileName}`)
    return outputPath
  } finally {
    await rm(workDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
}

async function convertMarkdownToPdf(sourceName, sourceContent, outputFileName, outputDir, assetDir, reportHeaderLabel = '森林质量提升项目管理产品') {
  const workDir = await mkdtemp(join(tmpdir(), 'forest-quality-pandoc-'))
  const sourcePath = join(workDir, sourceName)
  const headerPath = join(workDir, 'report-header.tex')
  const outputPath = join(outputDir, outputFileName)
  try {
    await writeFile(sourcePath, sourceContent)
    await writeFile(headerPath, REPORT_PDF_HEADER.replace('森林质量提升项目管理产品', reportHeaderLabel), 'utf8')
    await copyReportAssets(assetDir, workDir)
    await execFileAsync(PANDOC_BIN, [sourcePath, '--from', 'markdown', '--output', outputPath, '--pdf-engine', PDF_ENGINE_BIN, '--include-in-header', headerPath, '--lua-filter', REPORT_TABLE_FILTER, '--resource-path', workDir, '-V', `CJKmainfont=${PDF_CJK_FONT}`, '-V', `mainfont=${PDF_CJK_FONT}`, '-V', 'fontsize=10pt', '-V', 'geometry:a4paper', '-V', 'geometry:margin=1.7cm', '-V', 'geometry:headheight=15pt'], { timeout: 180000, maxBuffer: 8 * 1024 * 1024 })
    if (!existsSync(outputPath)) throw new Error(`转换完成但未找到输出文件：${outputFileName}`)
    return outputPath
  } finally {
    await rm(workDir, { recursive: true, force: true })
  }
}

function legacyDesignMarkdown(project, design) {
  const gates = design.gateChecks.map((check) => `- ${check.label}：${check.status}；${check.detail}`).join('\n')
  const parameters = design.parameters.map((parameter) => `| ${parameter.label} | ${parameter.value} | ${parameter.range} | ${parameter.constraint} | ${parameter.basis} |`).join('\n')
  const calculationRules = design.calculationRules || designCalculationRules(false)
  const calculationRuleStatus = calculationRules.confirmed ? `本项目已确认公益林${(calculationRules.publicForestThinningRate * 100).toFixed(0)}%、商品林${(calculationRules.commercialForestThinningRate * 100).toFixed(0)}%、目标郁闭度${calculationRules.targetClosure.toFixed(2)}及采伐剩余物${calculationRules.residualMassPerHarvestVolume.toFixed(2)}吨/立方米折算口径。` : '以上口径待专业负责人确认。'
  const smallClassRows = (design.smallClassPlans || []).map((plan) => {
    const residualMass = numericValue(plan.thinningVolume) == null ? '' : (numericValue(plan.thinningVolume) * RESIDUAL_RULE_DEFAULTS.massPerHarvestVolume).toFixed(2)
    return `| ${plan.smallClassId || ''} | ${plan.areaMu || ''} | ${plan.forestTypeLabel || plan.forestType || ''} | ${plan.averageTreeCountPerHa || ''} | ${plan.averageVolumePerHa || ''} | ${plan.closure || ''} | ${plan.targetClosure || ''} | ${plan.thinningRate || ''} | ${plan.beforeTreeCount || ''} | ${plan.thinningTreeCount || ''} | ${plan.afterTreeCount || ''} | ${plan.thinningVolume || ''} | ${plan.outputVolume || ''} | ${residualMass} |`
  }).join('\n')
  const diagnosisLine = design.diagnosisId ? `已引用小班诊断 v${design.diagnosisVersion}，范围 ${design.selectedSmallClassIds?.length || 0} 个小班。` : '当前设计未引用已转入的诊断上下文。'
  return `# ${project.form.projectName} · 经营方案与作业设计\n\n- 项目编号：${project.id}\n- 项目版本：v${project.version}\n- 设计版本：v${design.version}\n- 规则版本：${design.ruleVersion || '未记录'}\n- 作业类型：${design.operationType}\n- 经营目标：${design.goal}\n- ${diagnosisLine}\n\n## 设计前置门禁\n\n${gates}\n\n## 候选方案\n\n${design.speciesCandidates.map((candidate) => `- ${candidate.name}：${candidate.composition}；目标：${candidate.target}；依据：${candidate.habitatBasis}`).join('\n')}\n\n## 关键作业参数\n\n| 参数 | 建议值 | 允许范围 | 约束 | 依据 |\n| --- | --- | --- | --- | --- |\n${parameters}\n\n## 小班间伐工程量试算\n\n计算说明：以小班矢量中的每公顷平均株数和每公顷蓄积 × 小班面积换算作业前株数、作业前蓄积；依据 ${THINNING_RULE_DEFAULTS.source}，按林种经验口径（公益林15%、商品林20%）并受15%—50%区间约束试算间伐株数。出材量按采伐蓄积 × ${RESIDUAL_RULE_DEFAULTS.outputVolumeRate.toFixed(2)}，剩余物清理量按采伐蓄积 × ${RESIDUAL_RULE_DEFAULTS.massPerHarvestVolume.toFixed(1)} 吨/立方米计算。${calculationRuleStatus}\n\n| 小班号 | 面积（亩） | 林种分类 | 每公顷平均株数 | 每公顷蓄积 | 现状郁闭度 | 目标郁闭度 | 间伐比例 | 作业前株数 | 间伐株数 | 作业后株数 | 采伐蓄积 | 出材量 | 剩余物（吨） |\n| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |\n${smallClassRows || '| — | — | — | — | — | — | — | — | — | — | — | — | — | — |'}\n\n## 待确认项\n\n${design.pendingConfirmations.length ? design.pendingConfirmations.map((item) => `- ${item}`).join('\n') : '- 无'}\n`
}

function reportText(value, fallback = '—') {
  const text = asString(value).replace(/\s+/gu, ' ').trim()
  let compactText = text
  let nextText = compactText.replace(/([\p{Script=Han}])\s+([\p{Script=Han}])/gu, '$1$2')
  while (nextText !== compactText) {
    compactText = nextText
    nextText = compactText.replace(/([\p{Script=Han}])\s+([\p{Script=Han}])/gu, '$1$2')
  }
  return compactText || fallback
}

function reportNumber(value, digits = 2, fallback = '—') {
  const number = numericValue(value)
  if (number == null) return fallback
  return number.toFixed(digits).replace(/\.0+$/u, '').replace(/(\.\d*?)0+$/u, '$1')
}

function reportCell(value, fallback = '—') {
  return reportText(value, fallback).replaceAll('|', '\\|').replace(/[\r\n]+/gu, ' ').replaceAll('<br>', '；').replaceAll('；', '； ').replaceAll('，', '， ').replaceAll('、', '、 ')
}

function markdownTable(headers, rows) {
  // 宽表交由 DOCX 生成器用横向页承载，这里只负责输出标准 Markdown 表格。
  const head = `| ${headers.map((header) => `**${reportCell(header)}**`).join(' | ')} |`
  const divider = `| ${headers.map(() => '---').join(' | ')} |`
  const body = rows.length ? rows.map((row) => `| ${headers.map((_, index) => reportCell(row[index])).join(' | ')} |`).join('\n') : `| ${headers.map((_, index) => index === 0 ? '—' : '').join(' | ')} |`
  return `${head}\n${divider}\n${body}`
}

function markdownTableWithEmptyCells(headers, rows) {
  const head = `| ${headers.map((header) => `**${reportCell(header, '')}**`).join(' | ')} |`
  const divider = `| ${headers.map(() => '---').join(' | ')} |`
  const body = rows.length
    ? rows.map((row) => `| ${headers.map((_, index) => reportCell(row[index], '')).join(' | ')} |`).join('\n')
    : `| ${headers.map(() => '').join(' | ')} |`
  return `${head}\n${divider}\n${body}`
}

function reportSum(items, key) {
  return items.reduce((sum, item) => sum + (numericValue(item?.[key]) || 0), 0)
}

function reportStatus(value) {
  return {
    PASS: '通过', WARNING: '提示', BLOCKED: '阻断', CONFIRMED: '已确认', READY: '已生成', DRAFT: '草案',
    NEEDS_CONFIRMATION: '待确认', NEEDS_CHECK: '待检查', READY_FOR_DESIGN: '可进入设计',
    NEEDS_REVIEW: '待质量复核', EMPTY: '待上传资料', WAITING: '待上传资料', OPTIONAL_NOT_PROVIDED: '未提供（选填）',
    READY_FOR_REVIEW: '待一致性检查', IN_REVIEW: '评审中', SUBMITTED: '已提交评审', QUALITY_REVIEW: '待质量复核',
  }[value] || reportText(value)
}

function reportDatasetStatus(dataset) {
  if (!dataset) return '未上传'
  if (dataset.type === 'SEEDLING_QUOTE' && ['QUALITY_REVIEW', 'CONFIRMED', 'READY_FOR_DESIGN'].includes(dataset.status)) return '已采用通用价格依据'
  if (dataset.type === 'DEM' && ['QUALITY_REVIEW', 'CONFIRMED', 'READY_FOR_DESIGN'].includes(dataset.status)) return '已完成地形分析'
  if (dataset.type === 'SMALL_CLASS_VECTOR' && ['QUALITY_REVIEW', 'CONFIRMED', 'READY_FOR_DESIGN'].includes(dataset.status)) return '已完成空间解析'
  if (dataset.type === 'TASK_BOOK' && ['QUALITY_REVIEW', 'CONFIRMED', 'READY_FOR_DESIGN'].includes(dataset.status)) return '已完成内容核对'
  return reportStatus(dataset.status || dataset.qualityReport?.status) || '已接收'
}

function reportRange(plans, key, digits) {
  const values = plans.map((plan) => numericValue(plan[key])).filter((value) => value != null)
  return values.length ? `${reportNumber(Math.min(...values), digits)}—${reportNumber(Math.max(...values), digits)}` : '—'
}

async function buildProductionReportData(project, design, budget) {
  const dataPackage = getPackage(project.id)
  const vector = await readUploadedDataset(project.id, 'SMALL_CLASS_VECTOR')
  const vectorRows = vector?.rows || (vector?.buffer ? normalizedSmallClassRows(vector.buffer) : [])
  const rowsById = new Map(vectorRows.map((row) => [asString(row.smallClassId), row]))
  const plans = (design.smallClassPlans || []).map((plan, index) => {
    const source = rowsById.get(asString(plan.smallClassId)) || {}
    const value = (key) => asString(plan[key]) || asString(source[key])
    return {
      ...source,
      ...plan,
      serial: index + 1,
      smallClassId: value('smallClassId'),
      areaMu: value('areaMu') || value('area_mu'),
      areaHa: value('areaHa') || value('area'),
      landType: value('landType'),
      forestType: value('forestType'),
      forestTypeLabel: value('forestTypeLabel') || value('forestType'),
      speciesComposition: value('speciesComposition'),
      dominantSpecies: value('dominantSpecies'),
      closure: value('closure'),
      ageGroup: value('ageGroup'),
      slope: value('slope'),
      aspect: value('aspect'),
      origin: value('origin'),
      averageDBH: value('averageDBH'),
      averageHeight: value('averageHeight'),
      averageTreeCountPerHa: value('averageTreeCountPerHa'),
      averageVolumePerHa: value('averageVolumePerHa'),
      pestZone: value('pestZone'),
    }
  })
  const areaBasis = projectAreaBasis(project, dataPackage, plans)
  const taskBook = dataPackage.datasets.find((dataset) => dataset.type === 'TASK_BOOK')
  const taskFields = taskBook?.qualityReport?.extractedFields || taskBook?.metadata?.extractedFields || {}
  const lineItems = budget?.lineItems || []
  const budgetByPlot = new Map()
  for (const item of lineItems) {
    const id = asString(item.smallClassId)
    if (!id) continue
    const current = budgetByPlot.get(id) || { subtotal: 0, workItems: [] }
    current.subtotal += numericValue(item.subtotal) || 0
    if (item.workItem && !current.workItems.includes(item.workItem)) current.workItems.push(item.workItem)
    budgetByPlot.set(id, current)
  }
  const plotRows = plans.map((plan) => ({ ...plan, budgetTotal: budgetByPlot.get(asString(plan.smallClassId))?.subtotal || 0, budgetWorkItems: budgetByPlot.get(asString(plan.smallClassId))?.workItems || [] }))
  const ruleCatalog = getRuleCatalog()
  return {
    dataPackage,
    areaBasis,
    vector,
    vectorRows,
    taskBook,
    taskFields,
    datasets: dataPackage.datasets || [],
    plans: plotRows,
    lineItems,
    ruleCatalog,
    areaMu: reportSum(plotRows, 'areaMu'),
    areaHa: reportSum(plotRows, 'areaHa'),
    totals: {
      beforeTreeCount: reportSum(plotRows, 'beforeTreeCount'),
      thinningTreeCount: reportSum(plotRows, 'thinningTreeCount'),
      afterTreeCount: reportSum(plotRows, 'afterTreeCount'),
      beforeVolume: reportSum(plotRows, 'beforeVolume'),
      thinningVolume: reportSum(plotRows, 'thinningVolume'),
      outputVolume: reportSum(plotRows, 'outputVolume'),
      afterVolume: reportSum(plotRows, 'afterVolume'),
      residualMass: reportSum(plotRows, 'thinningVolume') * RESIDUAL_RULE_DEFAULTS.massPerHarvestVolume,
      budgetTotal: reportSum(lineItems, 'subtotal'),
    },
  }
}

async function buildReportAssets(project, design, budget, data, exportDir) {
  const assetDir = join(exportDir, 'assets')
  await mkdir(assetDir, { recursive: true })
  const inputDir = await mkdtemp(join(tmpdir(), 'forest-quality-report-assets-'))
  const inputPath = join(inputDir, 'input.json')
  const geojsonPath = data.vector?.metadata?.spatialGeoJsonPath
  const payload = {
    project: { id: project.id, name: project.form?.projectName, location: project.form?.constructionLocation },
    plans: data.plans,
    areaMu: data.areaMu,
    geojsonPath: geojsonPath && existsSync(geojsonPath) ? geojsonPath : '',
    budget: {
      total: budget?.total,
      costBreakdown: budget?.costBreakdown || {},
      pricingMode: budget?.pricingMode,
    },
  }
  try {
    await writeFile(inputPath, JSON.stringify(payload), 'utf8')
    await execFileAsync(PYTHON_BIN, [REPORT_ASSET_SCRIPT, BACKEND_ROOT, inputPath, assetDir], { timeout: 600000, maxBuffer: 8 * 1024 * 1024 })
    const expected = ['report-map.png', 'report-structure-species.png', 'report-structure-age.png', 'report-budget.png', 'report-process.png']
    const ready = expected.filter((fileName) => existsSync(join(assetDir, fileName)))
    if (ready.length !== expected.length) throw new Error(`图件生成不完整：${expected.filter((fileName) => !ready.includes(fileName)).join('、')}`)
    const appendixPath = join(assetDir, 'appendix-maps.json')
    const appendixMaps = existsSync(appendixPath) ? JSON.parse(await readFile(appendixPath, 'utf8')) : undefined
    return {
      assetDir,
      refs: { map: 'assets/report-map.png', structureSpecies: 'assets/report-structure-species.png', structureAge: 'assets/report-structure-age.png', budget: 'assets/report-budget.png', process: 'assets/report-process.png', appendixMaps },
      files: [...ready, ...(appendixMaps?.layout ? [basename(appendixMaps.layout)] : []), ...(appendixMaps?.parcels || []).map(item => basename(item.image))],
      warnings: appendixMaps?.warnings || [],
    }
  } finally {
    await rm(inputDir, { recursive: true, force: true })
  }
}

function reportFigure(assetRefs, key, caption) {
  const reference = assetRefs?.[key]
  return reference ? `![${reportText(caption)}](${reference}){width=92%}` : ''
}

function reportLatexText(value, fallback = '—') {
  return reportText(value, fallback).replace(/[&%_$#{}]/gu, (character) => `\\${character}`)
}

function reportOwnerName(projectName, constructionUnit) {
  const compactName = reportText(projectName, '').replace(/\s+/gu, '')
  const matched = compactName.match(/((?:国营|国有)?[^，,。；;]{2,24}林场)/u)
  return reportText(matched?.[1] || constructionUnit || '项目建设单位')
}

function reportRegionProfile(form, datasets = []) {
  const evidence = [form?.constructionLocation, form?.projectName, form?.constructionUnit, ...datasets.map((dataset) => dataset.fileName)].map((value) => asString(value)).join(' ')
  return REPORT_REGION_PROFILES.find((profile) => profile.matchTerms?.some((term) => evidence.includes(term)))
}

function reportYear(value) {
  return reportText(value, '').match(/\d{4}/u)?.[0] || String(new Date().getFullYear())
}

function chineseDateLabel(date = new Date()) {
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月`
}

async function designMarkdown(project, design, budget, assetRefs = {}) {
  const data = await buildProductionReportData(project, design, budget)
  const form = project.form || {}
  const plans = data.plans
  const demDataset = data.datasets.find((dataset) => dataset.type === 'DEM')
  const demStatus = demDataset ? reportStatus(demDataset.status) : '未上传，跳过地形栅格计算'
  const authoritativeArea = data.areaBasis.areaHa
  const taskFieldRows = TASK_BOOK_FIELD_KEYS.map((key) => {
    if (key === 'plannedArea' && authoritativeArea != null) return [TASK_BOOK_FIELD_LABELS[key], reportNumber(authoritativeArea, 4), data.areaBasis.source]
    if (key === 'investment') return ['概算投资（万元）', reportNumber(Number(budget?.total || 0) / 10000, 6), '当前实际作业概算']
    return [TASK_BOOK_FIELD_LABELS[key], form[key] || data.taskFields[key], data.taskFields[key] ? '任务书/委托文件' : '项目档案']
  })
  const datasetRows = data.datasets.map((dataset) => [dataset.label, dataset.fileName, dataset.format, reportDatasetStatus(dataset), dataset.qualityReport?.featureCount || dataset.qualityReport?.recordCount || '—', dataset.description])
  const gateRows = (design.gateChecks || []).map((check) => [check.label, reportStatus(check.status), check.detail, check.sourceMode || '服务端规则'])
  const parameterRows = (design.parameters || []).map((parameter) => [parameter.label, parameter.value, parameter.range, parameter.constraint, parameter.basis])
  const calculationRules = design.calculationRules || designCalculationRules(false)
  const calculationRuleConfirmedDate = calculationRules.confirmedAt ? new Date(calculationRules.confirmedAt).toLocaleDateString('zh-CN') : '确认时'
  const calculationRuleStatus = calculationRules.confirmed
    ? `本项目已由${reportText(calculationRules.confirmedBy, '技术负责人')}于${calculationRuleConfirmedDate}确认以下计算口径。`
    : '以下计算口径待项目负责人确认，确认前仅用于工程量试算。'
  const basicRows = plans.map((plan) => [plan.serial, plan.smallClassId, reportNumber(plan.areaMu, 2), reportNumber(plan.areaHa, 4), plan.forestTypeLabel || plan.forestType, plan.speciesComposition || plan.dominantSpecies, reportNumber(plan.closure, 2), reportNumber(plan.ageGroup, 0), reportNumber(plan.slope, 1), reportNumber(plan.averageTreeCountPerHa, 0), reportNumber(plan.averageVolumePerHa, 2)])
  const vectorRowsById = new Map(data.vectorRows.map((row) => [asString(row.smallClassId), row]))
  const layoutGroups = new Map()
  for (const plan of plans) {
    const source = vectorRowsById.get(asString(plan.smallClassId)) || {}
    const name = reportText(source.township || plan.township || form.constructionLocation, '未分组')
    const operation = reportText(source.constructionType || source.operationType || plan.requestedOperationType || design.operationType, '')
    const group = layoutGroups.get(name) || { name, replacement: 0, combined: 0, planting: 0, lowYield: 0, thinning: 0, other: 0 }
    const area = numericValue(plan.areaMu) || 0
    // Match specific interventions before the generic word “改造”.
    const key = /低产/u.test(operation) ? 'lowYield'
      : /补植/u.test(operation) && /间伐|抚育|疏伐/u.test(operation) ? 'combined'
      : /补植/u.test(operation) ? 'planting'
      : /更替/u.test(operation) ? 'replacement'
      : /间伐|抚育|疏伐/u.test(operation) ? 'thinning' : 'other'
    group[key] += area
    layoutGroups.set(name, group)
  }
  const groups = [...layoutGroups.values()]
  const columns = [['replacement', '更替改造'], ['combined', '间伐补植'], ['planting', '补植改造']]
  if (groups.some((group) => group.thinning > 0)) columns.push(['thinning', '间伐抚育'])
  if (groups.some((group) => group.other > 0)) columns.push(['other', '其他作业'])
  columns.push(['lowYield', '低产改造'])
  const totalOf = (group) => columns.reduce((sum, [key]) => sum + group[key], 0)
  const layoutTotal = groups.reduce((sum, group) => sum + totalOf(group), 0)
  const layoutRows = groups.map((group, index) => [String(index + 1), group.name,
    ...columns.map(([key]) => reportNumber(group[key], 2)), reportNumber(totalOf(group), 2),
    reportNumber(layoutTotal ? totalOf(group) / layoutTotal * 100 : 0, 1)])
  layoutRows.push(['', '合计', ...columns.map(([key]) => reportNumber(groups.reduce((sum, group) => sum + group[key], 0), 2)), reportNumber(layoutTotal, 2), layoutTotal ? '100' : '0'])
  const layoutTable = markdownTable(['序号', '乡镇（场）', ...columns.map(([, label]) => label), '总计', '占比（%）'], layoutRows)
  const surveySummary = buildSurveySummary(plans, data.vectorRows, design.operationType)
  const surveyHeaders = ['序号', '乡镇（场）', ...surveySummary.columns.flatMap(([, label]) => [`${label}图斑数（个）`, `${label}面积（亩）`]), '合计图斑数（个）', '合计面积（亩）']
  const surveyPair = (item) => item?.count ? [String(item.count), reportNumber(item.areaMu, 2)] : ['', '']
  const surveySummaryRows = surveySummary.groups.map((group, index) => [String(index + 1), group.name, ...surveySummary.columns.flatMap(([key]) => surveyPair(group.categories[key])), String(group.count), reportNumber(group.areaMu, 2)])
  surveySummaryRows.push(['', '合计', ...surveySummary.columns.flatMap(([key]) => surveyPair(surveySummary.totals[key])), String(surveySummary.count), reportNumber(surveySummary.areaMu, 2)])
  const surveySummaryTable = markdownTableWithEmptyCells(surveyHeaders, surveySummaryRows)
  const surveyComposition = surveySummary.columns.filter(([key]) => surveySummary.totals[key]?.count).map(([key, label]) => `${label} ${surveySummary.totals[key].count} 个小班、${reportNumber(surveySummary.totals[key].areaMu, 2)} 亩`).join('；')
  const surveyTownNames = surveySummary.groups.map(group => group.name)
  const surveyTownNote = surveyTownNames.some(name => /^\d+$/u.test(name)) ? '上传资料中的乡镇以行政区划代码记录，表中沿用原代码；正式签发前应核对代码与乡镇名称的对应关系。' : ''
  const surveyRows = plans.map((plan) => [plan.serial, plan.smallClassId, reportNumber(plan.areaMu, 2), plan.landType, plan.forestTypeLabel || plan.forestType, plan.speciesComposition || plan.dominantSpecies, reportNumber(plan.closure, 2), reportNumber(plan.ageGroup, 0), reportNumber(plan.slope, 1)])
  const appendix1Rows = data.vectorRows.map((row, index) => [
    index + 1,
    row.constructionUnit,
    row.township,
    row.village,
    row.smallClassId,
    row.areaMu,
    row.constructionType,
    row.landType,
    row.elevation,
    row.slope,
    row.aspect,
    row.slopePosition,
    row.soilName,
    row.soilTexture,
    row.soilDepth,
    row.speciesComposition,
    row.origin,
    row.treeSpecies || row.dominantSpecies,
    row.ageGroup,
    row.closure,
    row.averageDBH,
    row.averageHeight,
    row.standDensity,
    row.volumePerMu,
    row.suitableTree,
    row.baseConstruction,
  ])
  const appendix2Rows = [
    ['I', '丘陵坡地立地类型', '丘陵组', '50—300 米', '15°—30°', '全坡', '红壤', '壤土', '中厚层(40cm)', '', ''],
    ['II', '丘陵顶部立地类型', '丘陵组', '50—300 米', '15°—30°', '不分', '红壤', '壤土', '中厚层(>40cm)', '油茶、马尾松、杉木', '灌草丛'],
    ['III', '低山阳陡坡中厚土立地类型', '低山组', '300—800 米', '>35°', '阳坡、半阳坡', '红壤', '壤土', '中厚层(>40cm)', '', ''],
    ['IV', '低山阴陡坡中厚土立地类型', '低山组', '300—800 米', '>35°', '阴坡、半阴坡', '红壤', '壤土', '中厚层(>40cm)', '', ''],
    ['V', '低山阴缓斜坡中厚土立地类型', '低山组', '300—800 米', '≤35°', '阴坡、半阴坡', '红壤', '壤土', '中厚层(>40cm)', '', ''],
    ['VI', '低山阳缓斜坡中厚土立地类型', '低山组', '300—800 米', '≤35°', '阳坡、半阳坡', '红壤', '壤土', '中厚层(>40cm)', '', ''],
    ['VII', '中山脊顶部立地类型', '中山组', '>800 米', '15°—30°', '全坡', '红壤', '壤土', '中厚层(>40cm)', '', ''],
    ['VIII', '中山带坡地立地类型', '中山组', '>800 米', '不分', '不分', '红壤', '壤土', '中厚层(>40cm)', '', ''],
    ['IX', '中山带坡间洼地立地类型', '中山组', '>800 米', '≤15°', '不分', '红壤', '壤土', '中厚层(>40cm)', '', ''],
  ]
  const quantityRows = plans.map((plan) => [plan.smallClassId, plan.requestedOperationType || design.operationType, reportNumber(plan.targetClosure, 2), plan.thinningRate, reportNumber(plan.beforeTreeCount, 0), reportNumber(plan.thinningTreeCount, 0), reportNumber(plan.afterTreeCount, 0), reportNumber(plan.beforeVolume, 2), reportNumber(plan.thinningVolume, 2), reportNumber(plan.outputVolume, 2), reportNumber(plan.afterVolume, 2), reportNumber((numericValue(plan.thinningVolume) || 0) * RESIDUAL_RULE_DEFAULTS.massPerHarvestVolume, 2)])
  const budgetRows = data.lineItems.map((item) => [item.smallClassId || '项目合计', item.workItem, item.budgetSection, item.unit, reportNumber(item.quantity, 2), reportNumber(item.unitPrice, 2), reportNumber(item.slopeFactor, 2), reportNumber(item.subtotal, 2), item.quotaBasis, item.priceSource, item.quantityBasis, item.calculationBasis])
  const plotBudgetRows = plans.map((plan) => [plan.smallClassId, (plan.budgetWorkItems || []).join('、'), reportNumber(plan.areaMu, 2), reportNumber(plan.thinningTreeCount, 0), reportNumber(plan.thinningVolume, 2), reportNumber(plan.budgetTotal, 2)])
  const sourceRows = data.datasets.map((dataset) => [dataset.label, dataset.fileName || '未提供', dataset.source || '项目资料', dataset.description])
  const speciesCandidates = design.speciesCandidates?.length ? design.speciesCandidates.map((candidate) => `- ${reportText(candidate.name)}：树种组合 ${reportText(candidate.composition)}；目标 ${reportText(candidate.target)}；依据 ${reportText(candidate.habitatBasis)}`).join('\n') : '- 当前设计未返回候选树种组合。'
  const pending = design.pendingConfirmations?.length ? design.pendingConfirmations.map((item) => `- ${item}`).join('\n') : '- 当前设计没有待确认事项。'
  const areaBasisNote = `项目面积以当前设计小班属性面积合计 ${reportNumber(data.areaHa, 4)} 公顷（${reportNumber(data.areaMu, 2)} 亩）为准。`
  const scopeNote = `${design.selectedSmallClassIds?.length ? `本次作业设计纳入 ${design.selectedSmallClassIds.length} 个小班，范围依据项目任务书、调查资料和设计核定结果确定。` : `本次作业设计以当前确认的 ${plans.length} 个小班为范围。`}${areaBasisNote}`
  const ruleSources = data.ruleCatalog?.sources?.length
    ? data.ruleCatalog.sources.map((source) => {
      const label = typeof source === 'string' ? source : source.title || source.name || source.noticeNumber
      return `- ${reportText(label)}`
    }).join('\n')
    : '- 当前规则目录未返回外部链接，具体依据见规则版本和任务书。'
  const investment = budget?.investmentBreakdown || {}
  const fee = budget?.costBreakdown || {}
  const generatedAt = new Date().toLocaleString('zh-CN', { hour12: false })
  const compactProjectName = reportText(form.projectName, '森林质量提升项目').replace(/\s+/gu, '')
  const ownerName = reportOwnerName(compactProjectName, form.constructionUnit)
  const yearLabel = reportYear(compactProjectName.match(/\d{4}/u)?.[0] || form.startDate)
  const themeName = /森林可持续经营.*项目/u.test(compactProjectName)
    ? '森林可持续经营试点项目'
    : `${reportText(form.projectType, '森林质量提升')}项目`
  const reportMonth = `${new Date().getFullYear()} 年 ${new Date().getMonth() + 1} 月`
  const reportHeaderLabel = ownerName
  const regionProfile = reportRegionProfile(form, data.datasets)
  const resolvedLocation = regionProfile?.name || reportText(form.constructionLocation)
  const projectTypeText = `${form.projectType || ''} ${form.projectName || ''} ${design.operationType || ''} ${design.goal || ''}`
  const vectorOperationText = data.vectorRows.map((row) => `${row.constructionType || ''} ${row.operationType || ''} ${row.landType || ''}`).join(' ')
  const isAfforestation = /造林|补植|补造|更新造林|营造林/u.test(`${projectTypeText} ${vectorOperationText}`)
  const isThinning = /间伐|抚育|疏伐/u.test(projectTypeText)
  // 附表编号按实际生成顺序连续编排；造林类附表存在时，后续附表顺延。
  const appendixNumbers = isAfforestation
    ? { operation: 5, budget: 6 }
    : { operation: 3, budget: 4 }
  const planOperationText = (plan) => `${plan.requestedOperationType || ''} ${plan.operationType || ''} ${plan.constructionType || ''} ${plan.landType || ''} ${design.operationType || ''}`
  const planIsAfforestation = (plan) => /造林|补植|补造|更新造林|营造林/u.test(planOperationText(plan))
  const planIsThinning = (plan) => /间伐|抚育|疏伐/u.test(planOperationText(plan))
  const planIsPlanting = (plan) => planIsAfforestation(plan) || (!planIsThinning(plan) && isAfforestation)
  const plantingSpecies = (plan) => reportText(plan.speciesComposition || plan.dominantSpecies || plan.requestedSpecies, '')
  const plantingDensity = (plan) => reportNumber(plan.plantingDensity || plan.afforestationDensity || plan.targetDensity, 0, '')
  const constructionYear = (plan) => reportText(plan.constructionYear || plan.implementationYear || form.startDate || yearLabel, '')
  const appendix5Rows = plans.map((plan) => {
    const planting = planIsPlanting(plan)
    const thinning = planIsThinning(plan) || (!planting && isThinning)
    const species = plantingSpecies(plan)
    const fertilizer = numericValue(plan.fertilizerQuantity || plan.fertilizer || plan.baseFertilizer) || 0
    const seedlingTotal = numericValue(plan.seedlingQuantity || plan.seedlingCount) || 0
    const labor = numericValue(plan.laborQuantity || plan.workQuantity || plan.workload) || 0
    return [
      plan.serial, form.constructionUnit, plan.township || resolvedLocation, plan.village || '', plan.smallClassId,
      reportNumber(plan.areaMu, 1), plan.requestedOperationType || plan.operationType || design.operationType, constructionYear(plan),
      thinning ? (plan.thinningSpecies || plan.dominantSpecies || species) : '', thinning ? reportText(plan.thinningRate, '') : '', thinning ? reportNumber(plan.targetClosure || plan.afterClosure, 2, '') : '',
      planting ? species : '', planting ? plantingDensity(plan) : '', planting ? reportText(plan.sitePreparationSpec || plan.landPreparationSpec || '50×50×40', '') : '', planting ? reportText(plan.mixedMode || plan.mixingMode || '带状混交', '') : '',
      planting ? reportNumber(fertilizer * 0.4, 2, '') : '', planting ? reportNumber(fertilizer * 0.6, 2, '') : '',
      planting ? reportNumber(seedlingTotal, 2, '') : '', planting ? reportNumber(seedlingTotal * 0.3, 2, '') : '', planting ? reportNumber(seedlingTotal * 0.3, 2, '') : '', planting ? reportNumber(seedlingTotal * 0.4, 2, '') : '',
      labor ? reportNumber(labor, 2, '') : '', reportNumber((numericValue(plan.budgetTotal) || 0) / 10000, 6, ''),
    ]
  })
  appendix5Rows.unshift([
    '', form.constructionUnit, '', '', '', reportNumber(appendix5Rows.reduce((sum, row) => sum + (numericValue(row[5]) || 0), 0), 1), '合计', '', '', '', '', '', '', '', '',
    reportNumber(appendix5Rows.reduce((sum, row) => sum + (numericValue(row[15]) || 0), 0), 2), reportNumber(appendix5Rows.reduce((sum, row) => sum + (numericValue(row[16]) || 0), 0), 2),
    reportNumber(appendix5Rows.reduce((sum, row) => sum + (numericValue(row[17]) || 0), 0), 2), reportNumber(appendix5Rows.reduce((sum, row) => sum + (numericValue(row[18]) || 0), 0), 2), reportNumber(appendix5Rows.reduce((sum, row) => sum + (numericValue(row[19]) || 0), 0), 2), reportNumber(appendix5Rows.reduce((sum, row) => sum + (numericValue(row[20]) || 0), 0), 2),
    reportNumber(appendix5Rows.reduce((sum, row) => sum + (numericValue(row[21]) || 0), 0), 2), reportNumber(appendix5Rows.reduce((sum, row) => sum + (numericValue(row[22]) || 0), 0), 6),
  ])
  const lineItemsByPlot = new Map()
  for (const item of data.lineItems) {
    const id = asString(item.smallClassId)
    if (!id) continue
    const rows = lineItemsByPlot.get(id) || []
    rows.push(item)
    lineItemsByPlot.set(id, rows)
  }
  const areaTotal = plans.reduce((sum, plan) => sum + (numericValue(plan.areaMu) || 0), 0)
  const appendix7Rows = plans.map((plan) => {
    const allocated = parcelBudgetItems(data.lineItems, plan.smallClassId, areaTotal > 0 ? (numericValue(plan.areaMu) || 0) / areaTotal : 0)
    const costValue = (item, key) => numericValue(item.costBreakdown?.[key]) || 0
    const sumCost = (predicate, key) => allocated.filter(predicate).reduce((sum, item) => sum + (key === 'subtotal' ? (numericValue(item.subtotal) || 0) : costValue(item, key)) * item._factor, 0)
    const workText = (item) => `${item.workItem || ''} ${item.budgetSection || ''}`
    const category = (pattern, component) => sumCost((item) => pattern.test(workText(item)), component)
    const subtotal = sumCost(() => true, 'subtotal')
    return [
      plan.serial, form.county || form.constructionLocation || '', plan.township || resolvedLocation, plan.village || '', plan.smallClassId,
      reportNumber(plan.areaMu, 1), plan.requestedOperationType || plan.operationType || design.operationType, constructionYear(plan), reportNumber(subtotal / 10000, 6),
      reportNumber(sumCost(() => true, 'material') / 10000, 6), reportNumber(category(/苗木|种苗|造林/u, 'material') / 10000, 6), reportNumber(category(/肥|施肥/u, 'material') / 10000, 6),
      reportNumber(sumCost(() => true, 'labor') / 10000, 6), reportNumber(category(/采伐|间伐|疏伐/u, 'labor') / 10000, 6), reportNumber(category(/清理|割草/u, 'labor') / 10000, 6), reportNumber(category(/整地|坑塘|水平带|基肥/u, 'labor') / 10000, 6), reportNumber(category(/栽植|补植|造林/u, 'labor') / 10000, 6), reportNumber(category(/幼林|幼树|栽后抚育/u, 'labor') / 10000, 6), reportNumber(category(/护林|管护/u, 'labor') / 10000, 6),
      reportNumber(['machine', 'management', 'profit', 'tax'].reduce((sum, key) => sum + sumCost(() => true, key), 0) / 10000, 6), '0', '0',
    ]
  })
  appendix7Rows.unshift(['', '', '', '', '', reportNumber(appendix7Rows.reduce((sum, row) => sum + (numericValue(row[5]) || 0), 0), 1), '合计', '', ...Array.from({ length: 14 }, (_, index) => reportNumber(appendix7Rows.reduce((sum, row) => sum + (numericValue(row[index + 8]) || 0), 0), 6))])
  if (budget?.pricingMode === 'MANUAL_MU') {
    for (const row of appendix7Rows) for (let index = 9; index < row.length; index++) row[index] = '已含，未单列'
  }
  const appendix3Rows = [
    ['1', '樟（Cinnamomum camphora）', '常绿乔木，喜温暖湿润气候，适应性强，为南方重要的用材、香料、生态防护及城市绿化树种。春季开花。', '一般用材林；景观绿化', '√', '√', '√', '√', '√', '', '适应全省栽培'],
    ['2', '木荷（Schima superba）', '壤、红壤黄、黄壤上均可生长，耐寒、耐火，适宜防污染和防火林带，夏季开花。', '一般用材林；景观绿化', '√', '√', '√', '√', '√', '', '山坡中上部或山背，通风良好区域'],
    ['3', '枫香（Liquidambar formosana）', '落叶，喜光，抗风，耐旱，耐火，适应性强，秋季彩叶树种。', '一般用材林；景观绿化', '√', '√', '√', '√', '√', '', '适应全省栽培'],
  ]
  const appendix4Rows = [
    ['樟树枫重带造林', '4 樟 3 木荷 3 枫香', '带状混交', '坡度25°以下采用带状整地；坡度25°以上采用局部带状整地。', '110', '2×3', '穴状整地', '50×50×40', '植苗', '樟地径≥2.0cm，苗高≥30cm，2年生容器苗；木荷、枫香地径≥2.0cm，苗高≥80cm，2年生容器苗', '40', '72', '连续抚育三年，一年两次', '', ''],
    ['荷香间伐补植', '5 木荷 5 枫香', '块状补植/插花补植', '采伐木运出或均匀堆放，采用局部带状清理。', '60', '根据现有林木分布确定', '穴状整地', '50×50×40', '植苗', '木荷、枫香地径≥2.0cm，苗高≥80cm，2年生容器苗', '23', '42', '进行透光伐、疏伐或生长伐', '3年6次', '防火、防病虫害；配置专职护林员'],
    ['荷香补植改造', '5 木荷 5 枫香', '块状补植/插花补植', '', '40', '', '', '', '', '', '15', '28', '', '', ''],
    ['油茶抚育改造', '', '', '每年冬季清除林地杂草、杂树、灌木、枯枝落叶，剪除病虫枝、枯枝、交叉枝、过密枝、下脚枝、萌芽枝、徒长枝等。', '', '', '', '', '', '', '', '', '抚育管理3年3次', '', ''],
  ]
  const ageLabels = { 1: '幼龄林', 2: '中龄林', 3: '近熟林', 4: '成熟林', 5: '过熟林' }
  const areaBy = (keyFn) => {
    const values = new Map()
    for (const plan of plans) {
      const key = reportText(keyFn(plan), '未分类')
      values.set(key, (values.get(key) || 0) + (numericValue(plan.areaMu) || 0))
    }
    return [...values.entries()].sort((left, right) => right[1] - left[1])
  }
  const speciesArea = areaBy((plan) => plan.dominantSpecies || plan.speciesComposition)
  const ageArea = areaBy((plan) => ageLabels[numericValue(plan.ageGroup)] || '未分组')
  const totalAreaMu = numericValue(data.areaMu) || 0
  const areaShare = (value) => totalAreaMu > 0 ? `${reportNumber(value / totalAreaMu * 100, 1)}%` : '—'
  const leadingSpecies = speciesArea[0] || ['未分类', 0]
  const leadingAge = ageArea[0] || ['未分组', 0]
  const publicCount = plans.filter((plan) => /公益/u.test(reportText(plan.forestTypeLabel || plan.forestType, ''))).length
  const commercialCount = plans.filter((plan) => /商品/u.test(reportText(plan.forestTypeLabel || plan.forestType, ''))).length
  const highClosureCount = plans.filter((plan) => (numericValue(plan.closure) || 0) >= 0.8).length
  const structureNarrative = plans.length
    ? `本次设计范围包含 ${plans.length} 个小班，面积 ${reportNumber(data.areaMu, 2)} 亩。按面积统计，${reportText(speciesLabel(leadingSpecies[0]))}占 ${areaShare(leadingSpecies[1])}，是当前范围内的主要优势树种；${reportText(leadingAge[0])}占 ${areaShare(leadingAge[1])}，构成林分年龄结构的主体。林种方面，公益林 ${publicCount} 个小班、商品林 ${commercialCount} 个小班，经营目标需要同时兼顾生态功能和林分培育。`
    : '当前设计范围缺少可用于结构分析的小班记录。'
  const closureNarrative = plans.length
    ? `小班现状郁闭度范围为 ${reportRange(plans, 'closure', 2)}，其中 ${highClosureCount} 个小班达到或超过 0.80。郁闭度较高的林分具有较明显的林木竞争关系，设计阶段需要结合每公顷株数、蓄积、龄组和现场保留木调查，核定抚育间伐强度；郁闭度较低的小班重点关注目标树保留、林下更新和生态功能维护，避免仅按统一比例安排作业。`
    : '当前没有足够的郁闭度数据形成结构判断。'
  const designRationale = `本项目采用小班为基本作业单元，先核对边界和林分现状，再确定作业方式、目标郁闭度、间伐比例和工程量。设计参数以任务书要求、现状调查数据、森林抚育相关规程和江西省项目管理要求为依据；自动测算结果用于形成审查底稿，施工前仍需由技术负责人结合现场调查确认。`
  const budgetNarrative = budget?.pricingMode === 'MANUAL_MU'
    ? '本项目按已确认设计全部小班的实际面积计价（1公顷=15亩），按作业类型采用人工填报的亩均综合单价。每个小班费用为实际亩数乘以对应单价，按分四舍五入后汇总。综合单价包含全部费用，不另加费或应用坡度系数；人工、材料、机械、管理费、利润及税金已包含但未单列，单价真实性由填报人及概算负责人核实。'
    : `本项目概算以已确认的工程量为基础，按照工序、定额、工程量、标准单价和坡度系数逐项测算，并汇总人工费、材料费、机械费、管理费、利润和税金。价格依据作为通用标准库使用，项目小班数量、面积和作业量随本项目设计范围变化，概算结果应与附表逐项核对。`
  const projectTitle = `${reportText(ownerName)} ${reportText(yearLabel)} 年度${reportText(themeName)}`
  const coverDate = chineseDateLabel()
  const coverPage = String.raw`\thispagestyle{report}
\begin{center}
{\Huge\bfseries ${reportLatexText(projectTitle)}}
{\Huge\bfseries 经营方案与作业设计报告}
\end{center}
\vfill
\begin{center}
{\normalsize 编制单位：项目作业设计组}
{\normalsize 建设单位：${reportLatexText(form.constructionUnit)}}
{\normalsize ${reportLatexText(coverDate)}}
\end{center}`
  const personnelPage = String.raw`\newpage
\thispagestyle{report}
\fronttitle{${reportLatexText(projectTitle)}经营方案与作业设计报告编制人员}

项目负责：待建设单位补充确认

技术负责：待建设单位补充确认

参加人员：待建设单位补充确认

报告撰写：项目作业设计组

数据处理：项目作业设计组

图纸制作：项目作业设计组`
  const prefacePage = String.raw`\newpage
\thispagestyle{report}
## 前言

本作业设计依据项目档案、小班矢量、调查资料以及适用的国家标准、行业规程和地方管理要求编制，面向项目建设、施工、监理和验收全过程，系统说明${REPORT_CHAPTER_TITLES.join('、')}。

本报告中的小班边界、林分属性、工程量和投资测算均以当前已确认资料为基础。施工前应由建设单位和技术负责人结合现场调查，复核小班边界、保留木、采伐木、作业强度和安全条件；发生设计变更时，应履行审核程序并保存完整记录。

《经营方案与作业设计报告》编制组

${reportLatexText(coverDate)}`
  const tocPage = String.raw`\newpage
\thispagestyle{report}
\tableofcontents`
  const mapFigure = reportFigure(assetRefs, 'map', '图 1  当前设计小班空间分布图')
  const speciesFigure = reportFigure(assetRefs, 'structureSpecies', '图 2  优势树种面积结构图')
  const ageFigure = reportFigure(assetRefs, 'structureAge', '图 3  龄组面积结构图')
  const processFigure = reportFigure(assetRefs, 'process', '图 4  作业设计成果关系示意图')
  const budgetFigure = reportFigure(assetRefs, 'budget', '图 5  投资概算六项费用构成图')
  const infoTable = markdownTable(['项目字段', '内容'], [['项目编号', project.id], ['项目名称', form.projectName], ['项目类型', form.projectType], ['建设单位', form.constructionUnit], ['建设地点', resolvedLocation], ['计划面积（公顷）', reportNumber(authoritativeArea, 4)], ['面积基准来源', data.areaBasis.source], ['概算投资（万元）', reportNumber(Number(budget?.total || 0) / 10000, 6)], ['建设期限', `${reportText(form.startDate)} 至 ${reportText(form.endDate)}`], ['作业类型', design.operationType], ['经营目标', design.goal], ['项目版本', `v${project.version}`], ['设计版本', `v${design.version}`], ['概算版本', `v${budget?.version}`], ['报告编制日期', reportMonth]])
  const resourceTable = markdownTable(['指标', '汇总值', '数据来源'], [['设计小班数', plans.length, '小班矢量/设计范围'], ['设计面积（亩）', reportNumber(data.areaMu, 2), '小班面积字段换算'], ['设计面积（公顷）', reportNumber(data.areaHa, 4), '小班面积字段换算'], ['作业前株数（株）', reportNumber(data.totals.beforeTreeCount, 0), '每公顷平均株数 × 小班面积'], ['作业前蓄积（m3）', reportNumber(data.totals.beforeVolume, 2), '每公顷蓄积 × 小班面积'], ['现状郁闭度范围', reportRange(plans, 'closure', 2), '小班属性'], ['平均株数范围（株/公顷）', reportRange(plans, 'averageTreeCountPerHa', 0), '小班属性'], ['平均蓄积范围（m3/公顷）', reportRange(plans, 'averageVolumePerHa', 2), '小班属性'], ['DEM 状态', demStatus, '项目资料']])
  const standTable = markdownTable(['小班号', '林种', '树种组成', '优势树种', '龄组', '起源', '坡度（°）', '坡向'], plans.map((plan) => [plan.smallClassId, plan.forestTypeLabel || plan.forestType, plan.speciesComposition, plan.dominantSpecies, plan.ageGroup, plan.origin, plan.slope, plan.aspect]))
  const resourceNarrative = plans.length
    ? `本项目已确认 ${plans.length} 个设计小班，设计面积合计 ${reportNumber(data.areaMu, 2)} 亩（${reportNumber(data.areaHa, 4)} 公顷）。根据小班属性，作业前株数约为 ${reportNumber(data.totals.beforeTreeCount, 0)} 株，作业前蓄积约为 ${reportNumber(data.totals.beforeVolume, 2)} 立方米，现状郁闭度介于 ${reportRange(plans, 'closure', 2)}，平均株数介于 ${reportRange(plans, 'averageTreeCountPerHa', 0)} 株/公顷，平均蓄积介于 ${reportRange(plans, 'averageVolumePerHa', 2)} 立方米/公顷。${reportText(speciesLabel(leadingSpecies[0]))}为当前设计范围的主要优势树种，面积占比约 ${areaShare(leadingSpecies[1])}；${reportText(leadingAge[0])}为主要龄组，面积占比约 ${areaShare(leadingAge[1])}。林种包括公益林 ${publicCount} 个小班和商品林 ${commercialCount} 个小班，经营安排需兼顾生态功能维护与林分质量提升。${demStatus === '未提供（选填）' ? '当前未提供 DEM 资料，地形空间分析以小班属性和现场复核为准。' : `当前 DEM 状态为${demStatus}，相关地形信息以已解析成果和现场复核为准。`}`
    : '当前尚无已确认的小班资源资料，森林资源与经营状况应在数据接入和现场调查完成后补充。'
  const indicatorTable = markdownTable(['指标', '数量', '口径'], [['设计小班数', plans.length, '设计范围'], ['设计面积（亩）', reportNumber(data.areaMu, 2), '小班面积合计'], ['设计面积（公顷）', reportNumber(data.areaHa, 4), '小班面积合计'], ['作业前株数', reportNumber(data.totals.beforeTreeCount, 0), '株'], ['间伐株数', reportNumber(data.totals.thinningTreeCount, 0), '株'], ['作业后株数', reportNumber(data.totals.afterTreeCount, 0), '株'], ['采伐蓄积', reportNumber(data.totals.thinningVolume, 2), 'm3'], ['出材量', reportNumber(data.totals.outputVolume, 2), 'm3'], ['剩余物清理量', reportNumber(data.totals.residualMass, 2), '吨'], ['概算总额', reportNumber(budget?.total, 2), '元']])
  const feeTable = budget?.pricingMode === 'MANUAL_MU'
    ? markdownTable(['作业类型', '单价（元/亩）', '计价面积（亩）', '综合费用（元）'], [...(budget.pricingGroups || []).map((group) => [group.operationType, budget.manualRates.find((rate) => rate.operationType === group.operationType)?.unitPrice, reportNumber(group.areaMu, 6), group.subtotal]), ['合计', '—', reportNumber(budget.quantitySummary?.pricedAreaMu, 6), budget.total]])
    : markdownTable(['费用项', '金额（元）', '组成说明'], [['人工费', fee.labor, '直接工程费中的人工组成'], ['材料费', fee.material, '直接工程费中的材料组成'], ['机械费', fee.machine, '直接工程费中的机械组成'], ['管理费', fee.management, '项目管理和施工组织相关费用'], ['利润', fee.profit, '按适用费率计算'], ['税金', fee.tax, '按适用税率计算'], ['直接工程费', investment.directCost, '人工费 + 材料费 + 机械费'], ['概算总额', budget?.total, '六项费用合计']])
  const scheduleTable = markdownTable(['阶段', '计划时间', '主要工作', '交付记录'], [['资料核验与现场复核', `${reportText(form.startDate)} 前后`, '核对小班边界、林分参数和作业条件', '现场核查表、照片、问题清单'], ['作业准备', reportText(form.startDate), '放样、标记、人员设备和安全交底', '作业交底记录'], ['抚育施工', `${reportText(form.startDate)} 至 ${reportText(form.endDate)}`, '按小班实施抚育间伐和剩余物处理', '施工日志、工程量记录'], ['质量验收', reportText(form.endDate), '按小班核验面积、株数、郁闭度和保留木', '验收表、复核照片'], ['成果归档', `${reportText(form.endDate)} 后`, '汇总图件、附表、概算和审批资料', '项目成果包']])
  const monitorTable = markdownTable(['监测阶段', '指标', '记录方式', '责任人'], [['作业前', '小班边界、郁闭度、株数、蓄积、平均胸径、树高', '小班调查表、照片、空间数据', '调查/设计人员'], ['作业中', '作业面积、采伐木标记、施工安全、剩余物处理', '施工日志、抽查记录', '施工/监理人员'], ['作业后', '作业后株数、郁闭度、保留木、林下植被保护', '验收表、复核照片、抽样调查', '验收人员'], ['成果归档', '报告、附表、图件、概算、审批和变更记录', '项目成果包和版本记录', '项目负责人']])
  const reviewItems = [...new Set([...(design.pendingConfirmations || []), `核对设计小班数量与正式任务书/附表范围；当前报告包含 ${plans.length} 个小班。`, '核对小班边界、面积单位、林种、树种组成、郁闭度、每公顷株数和每公顷蓄积。', '核定目标郁闭度、间伐比例、保留木和采伐木，确认设计工程量。', '核对标准价格库的定额依据、价格来源、价格日期和六项费用拆分。', '完成技术负责人签字、县级林业主管部门审批和成果归档。'])]
  const reviewList = reviewItems.map((item) => `- ${item}`).join('\n')
  const chapters = []
  chapters.push(`## 1 ${REPORT_CHAPTER_TITLES[0]}

### 1.1 项目名称

${reportText(form.projectName)}。

### 1.2 项目主管部门

待建设单位补充确认。

### 1.3 项目建设主体

${reportText(form.constructionUnit)}。

### 1.4 项目建设性质

新建。

### 1.5 项目建设地点

${resolvedLocation}。

### 1.6 项目建设内容

作业类型为${reportText(design.operationType)}。当前设计范围：${plans.length} 个小班，${reportNumber(data.areaMu, 2)} 亩，${reportNumber(data.areaHa, 4)} 公顷。项目基本信息汇总见下表。

${infoTable}

### 1.7 项目建设期限

${reportText(form.startDate)} 至 ${reportText(form.endDate)}。

### 1.8 项目投资概算

本项目概算投资为 ${reportNumber(Number(budget?.total || 0) / 10000, 6)} 万元（${reportNumber(budget?.total, 2)} 元），按小班实际设计作业的工程量和价格依据计算，详见第 8 章。`)
  chapters.push(`## 2 ${REPORT_CHAPTER_TITLES[1]}

### 2.1 项目区位置

项目区位于${resolvedLocation}，建设单位为${reportText(form.constructionUnit)}。${regionProfile?.location || '当前上传资料和项目档案尚不足以确定完整行政区划与四至范围，正式签发前应依据主管部门资料核验。'}

### 2.2 地形地貌

${regionProfile?.terrain || '项目区地形地貌应依据当地自然资源部门资料和 DEM 成果说明。'}当前设计范围包含 ${plans.length} 个小班，面积合计 ${reportNumber(data.areaMu, 2)} 亩，平均坡度 ${reportNumber(plans.reduce((sum, plan) => sum + (numericValue(plan.slope) || 0), 0) / Math.max(plans.length, 1), 1)}°；坡度分布和空间差异以已上传小班属性、DEM 派生成果及现场复核为准。

### 2.3 气候与水文

${regionProfile?.climateHydrology || '当前项目结构化资料未提供可核验的气候、水文资料，正式签发前应补充当地气象、水文部门公开资料。'}

### 2.4 土壤与植被

${regionProfile?.soilVegetation || '项目区土壤和植被状况以小班调查资料及现场调查为准。'}当前已确认小班的主要树种信息、林种结构和龄组结构见 2.7 节；未在数据中提供的土壤类型、厚度和肥力指标不得以县域概况替代，应在现场调查中补充。

### 2.5 社会经济条件

${regionProfile?.socioEconomic || '当前项目尚未匹配可核验的社会经济资料，正式签发前应补充当地统计部门公开数据并注明年份。'}

### 2.6 土地利用现状与林地权属

${regionProfile?.landUse || '土地利用现状与林地权属以项目审批资料、小班矢量及权属证明为准。'}当前设计范围 ${plans.length} 个小班、面积 ${reportNumber(data.areaMu, 2)} 亩；施工前应逐小班复核地类、林种、权属、界址和是否存在争议。

### 2.7 森林资源与经营状况

${resourceNarrative}

${closureNarrative}后续经营措施应围绕目标树培育、竞争关系调整、林下更新保护和现场复核结果安排。

`)
  chapters.push(`## 3 ${REPORT_CHAPTER_TITLES[2]}

### 3.1 规划背景

本项目位于${resolvedLocation}，依据项目档案、已确认设计范围、小班调查资料和建设目标编制作业设计。${regionProfile ? '区域层面衔接国土空间规划提出的森林生态系统修复、生态廊道保护和国土绿化要求；' : ''}项目层面以 ${plans.length} 个小班、${reportNumber(data.areaMu, 2)} 亩为对象，重点解决当前小班林分培育、结构调整和质量提升需求。

### 3.2 指导思想

坚持生态优先、因地制宜和质量可验收，以小班为基本作业单元组织森林抚育与间伐设计，兼顾林分培育和生态功能维护。

### 3.3 设计原则

设计坚持小班化、目标树培育、生态优先、强度适度和结果可验收。每个小班先看现状林分结构，再安排作业方式和工程量；对公益林重点维护生态功能，对商品林兼顾林分培育和经营目标，对郁闭度较低的小班保留必要的培育空间和天然更新条件。

### 3.4 设计依据

${ruleSources}

### 3.5 目标任务

- 总体目标：${reportText(form.overallGoal || design.goal)}
- 交付范围：${reportText(form.deliveryScope || form.overallGoal)}
- 当前设计范围：${plans.length} 个小班，${reportNumber(data.areaMu, 2)} 亩，${reportNumber(data.areaHa, 4)} 公顷。
- 资源基础：主要优势树种为${reportText(speciesLabel(leadingSpecies[0]))}，现状郁闭度范围 ${reportNumber(Math.min(...plans.map((plan) => numericValue(plan.closure) || 0)), 2)}—${reportNumber(Math.max(...plans.map((plan) => numericValue(plan.closure) || 0)), 2)}，设计与验收均落实到小班。
- 投资控制：以已确认概算 ${reportNumber(budget?.total, 2)} 元为控制基线，工程量、定额和价格依据保持可追溯。
- 本报告重点交付：项目概况、资源现状、经营方向、作业技术设计、工程量、投资概算、施工组织、监测验收、图件和附表。

表 3-1 项目建设布局一览表

单位：亩、%

${layoutTable}

### 3.6 建设布局

项目以已确认的 ${plans.length} 个小班为基本建设单元，结合小班边界、林种、树种、龄组、郁闭度和坡度组织作业布局。小班空间分布如下图所示。

${mapFigure}`)
  chapters.push(`## 4 ${REPORT_CHAPTER_TITLES[3]}

### 4.1 项目用地筛选原则

本项目以已上传并确认的小班矢量、任务书及资源属性为基础，按照用地合规、权属清晰、作业适宜和便于实施的原则确定设计范围。当前纳入 ${plans.length} 个小班，面积合计 ${reportNumber(data.areaHa, 4)} 公顷（${reportNumber(data.areaMu, 2)} 亩）。

施工前应将小班边界与最新国土调查及年度变更调查成果、林地管理资料和权属证明逐一核对，核查是否涉及耕地、永久基本农田、生态保护红线、自然保护地及其他限制条件，按照相应管控要求履行审核手续。优先选择权属无争议、林分现状与设计作业相适应、具备施工及管护条件的地块。当前上传的小班属性不能替代上述空间叠加核验和权属确认，不据此认定全部地块已完成用地合规审查。

### 4.2 设计小班区划与调查

以本项目已确认的小班矢量为调查底图，保留原始小班编号，按乡镇（场）、村（分场）和小班组织区划与资料核对。当前资料覆盖 ${surveySummary.groups.length} 个乡镇（场）分组。结合小班边界、地类、林种、树种、郁闭度及立地因子识别作业对象；边界或属性发生变更时，应复核实测成果并同步更新设计范围和面积。${demDataset ? `当前 DEM 资料状态为${demStatus}，地形判断仍应与小班属性和现场情况交叉核对。` : '当前未上传 DEM，地形描述采用小班属性，不能替代现场地形核查。'}

#### 4.2.1 调查内容

（1）地理位置：核对乡镇（场）、村（分场）、小班编号及边界位置，建立图斑与调查记录的对应关系。${surveyTownNote}

（2）立地特征：核对海拔、坡度、坡向、坡位、土壤类型、质地及土层厚度。当前小班坡度范围为 ${reportRange(plans, 'slope', 1)}°；未提供或不能确认的立地指标应在现场补测，不能以零值代表已调查结果。

（3）林下植被：调查主要灌木、草本的种类、盖度、高度、分布及天然更新情况。现有资料尚不能形成完整的林下植被调查记录，实施前应补充，作为植被保护和剩余物处理的依据。

（4）林分现状：核对林种、起源、优势树种、树种组成、龄组、郁闭度、平均胸径、平均树高、株数及蓄积，并补充灾害、退化和幼苗幼树状况。当前小班现状郁闭度范围为 ${reportRange(plans, 'closure', 2)}，平均株数范围为 ${reportRange(plans, 'averageTreeCountPerHa', 0)} 株/公顷，平均蓄积范围为 ${reportRange(plans, 'averageVolumePerHa', 2)} 立方米/公顷；以上指标来源于上传属性，相关数据尚需现场复核。

（5）作业便道：现场核查既有道路、集材线路、装运点及通行条件，优先利用现有设施，避让沟谷、水土保持设施及生态敏感部位，明确施工安全和防火要求。

（6）社会调查：核查权属及经营主体意见，了解历次营林、采伐、管护和资源利用情况，补充地块争议、作业协调及后续管护责任等记录。

#### 4.2.2 调查方法

##### 4.2.2.1 小班面积测量

本报告采用上传小班属性中的面积作为当前设计面积基准，先统一换算为公顷、再按 1 公顷＝15 亩汇总；当前合计 ${reportNumber(data.areaHa, 4)} 公顷（${reportNumber(data.areaMu, 2)} 亩）。计算保留原始有效精度，亩数展示保留两位小数，不以展示后的小班面积反推概算工程量。

施工前应核验矢量的原始坐标系、投影及单位，使用适合项目所在地的投影坐标计算几何面积，并与属性面积、权属范围及现场界址对照。不得直接以经纬度平面面积或展示图的像素面积代替实施面积；发现差异时，应核实原因、确认采用口径后更新设计。投影参数应以核验后的原始坐标系资料为准。

##### 4.2.2.2 标准地调查

（1）标准地设置

根据作业小班的起源、树种组成、龄组、郁闭度、坡度及生长状况分层布设有代表性的标准地。标准地面积、数量及抽样比例应依据适用调查规程和现场林分差异确定，记录样地坐标、边界、编号及其对应小班。当前上传资料未包含可核验的标准地位置、数量和原始记录，标准地布设数量及抽样比例待现场调查确认。

（2）林分调查检尺

标准地内按采用规程确定起测胸径及检尺要求，记录树种、胸径、树高和健康状况，区分保留木、目标树及拟采伐木，核对株数和径阶分布。对枯死木、濒死木、病虫受害木和竞争木分别记载，保留可追溯的每木调查表。

（3）蓄积量计算

现场调查完成后，按适用于当地树种和调查口径的材积表或材积模型计算单木及样地蓄积，并换算小班单位面积和总蓄积。当前报告采用上传的每公顷蓄积与小班面积进行汇总，现场检尺成果形成后应复核更新；材积模型、参数来源和复测差异应在调查记录中注明。

### 4.3 调查结果

本项目当前确认 ${surveySummary.count} 个调查设计小班，设计总面积 ${reportNumber(surveySummary.areaMu, 2)} 亩（${reportNumber(surveySummary.areaMu / 15, 4)} 公顷），按上传资料中的乡镇（场）和作业类型统计：${surveyComposition || '尚无可汇总的作业类型'}。调查范围包含当前全部设计小班，与实际施工计费小班的范围分别统计。${surveyTownNote}

表 4-1 调查小班汇总表

单位：亩、个

${surveySummaryTable}

注：图斑数按当前设计范围内小班记录数统计，面积按对应原始面积汇总；未设计的作业类型留空，合计包括全部已列作业类型。具体林分与立地因子见附表 1；用地、权属、标准地和现场检尺仍按本章要求复核。`)
  chapters.push(`## 5 ${REPORT_CHAPTER_TITLES[4]}

### 5.1 立地类型划分

本项目以已确认小班的坡度、坡向和林分现状作为立地条件基础，结合 LY/T 3315-2022 森林立地质量评价技术规程划分立地类型，具体立地类型在施工前结合现场调查核定。

### 5.2 树种选择

${speciesCandidates}

树种组合以优势树种属性为主要参考，目标是明确保留和培育方向。对于树种组成、起源或龄组存在不确定的小班，施工前应结合现场调查补充确认，避免仅凭单一属性安排作业。

### 5.3 技术设计

- 作业类型：${reportText(design.operationType)}。
- 经营目标：${reportText(design.goal)}。
- 设计原则：改善林分结构，保持生态公益功能，控制作业强度，保护保留木、幼树和林下植被，形成可检查、可验收的作业边界。

${markdownTable(['参数', '建议值', '允许范围', '控制要求', '依据'], parameterRows)}

1. 以小班为作业组织单元，现场放样确认边界、作业面积和作业方式。
2. 抚育间伐优先清理枯死木、濒死木、病虫危害木、明显被压木和影响目标树生长的竞争木，保留优势木、目标树和生态功能需要保留的树木。
3. 采伐木标记、集材路线、装运范围和剩余物处理范围应与小班边界及安全要求一致。
4. 保护幼树、天然更新、林下植被、林缘和水土保持设施；遇到病虫害风险，按检疫和防治要求单独记录。
5. 现场核查结果、变更原因、复核人员和时间应回填项目档案，形成设计版本与施工版本的可追溯关系。

当前方案以改善林分空间结构和培育目标树为核心。对郁闭度达到控制条件、且株数和蓄积具备测算基础的小班，按林种类别采用差异化经验比例试算；对现状郁闭度偏低或关键调查值不足的小班，保留现场核定环节，避免自动扩大作业范围。

${processFigure}

### 5.4 苗木组织

本项目作业类型为${reportText(design.operationType)}，不涉及苗木栽植，苗木组织不适用。

### 5.5 配套设施设计

配套设施以现有林区道路和集材条件为基础；作业便道、集材线路、临时堆场和作业点布置由建设单位结合现场确定，并避让幼树、水土保持设施和生态敏感区。`)
  chapters.push(`## 6 ${REPORT_CHAPTER_TITLES[5]}

本项目已确认设计范围为 ${surveySummary.count} 个小班、${reportNumber(surveySummary.areaMu, 2)} 亩，作业构成为：${surveyComposition || reportText(design.operationType)}。生境保护贯穿施工准备、林分经营、剩余物处理和验收全过程，以保护原有植被、维持林地水土保持功能、减少对野生动植物的干扰为重点。施工前应逐小班核查水体、敏感生境、保护植物和野生动物活动迹象；发现实际情况与设计资料不一致时，应暂停相关部位作业，报建设单位和技术负责人复核，落实保护措施后再施工。

### 6.1 水土保持

（1）作业布置。优先利用现有林道、作业道和集材通道，避免新开道路；施工便道、临时堆放点和集材线路不得占压河沟、塘坝、排水沟、饮用水源保护设施及明显冲沟。坡面作业应按等高线方向组织，减少顺坡长距离集材和车辆反复碾压。

（2）林地扰动控制。${surveySummary.count > 0 && surveySummary.totals.thinning?.count === surveySummary.count ? '本项目当前全部设计小班均为间伐抚育，不安排整地、补植和施肥作业。' : '各小班严格执行批准的作业内容；涉及补植、整地或施肥时，应另行落实相应的水土保护措施。'}禁止炼山清理林地，不采用大面积翻耕或全垦方式处理林下植被。采伐木应定向放倒，避让幼树、保留木和天然更新层；集材采用小范围、短距离方式，严禁将枝桠和土石推入水体。坡度较大、土壤松散或雨季前后作业时，应缩小作业面，必要时采取截排水、覆盖、拦挡和简易沉沙措施。

（3）恢复与检查。作业结束后及时回填车辙、平整临时堆放点，疏通被扰动的排水通道，利用枯落物或就地植被覆盖裸露土面。施工单位应在每个小班完成后检查是否形成新的冲沟、泥水下泄或水体淤积，发现问题立即整改并留存记录。施肥、药剂和机械维护不得在水体边缘进行，防止造成面源污染。

### 6.2 野生植物保护

施工前由调查或监理人员沿小班边界和主要作业路线巡查，记录古树名木、国家和地方重点保护野生植物、珍稀树种、天然更新幼树及集中分布的林下植被。现有保留木、目的树种和有培育价值的幼树不得作为采伐对象；采伐木标记应实行“先标记、后施工”，未经复核不得擅自扩大采伐范围。

发现疑似保护植物、古树名木或重要植物群落时，应设置明显保护范围，停止其周边作业并向林业主管部门或建设单位报告，按认定结果调整小班边界、采伐方向和集材路线。林下清理以保障作业安全和改善林分通透条件为限，保留天然更新、灌草层和枯落物连续性，禁止以清理为名破坏完整植被斑块。施工人员应接受简明的植物保护和现场识别交底。

### 6.3 野生动物保护

野生动物保护应结合动物活动、繁殖和迁移特点安排施工时序。施工前应重点检查林缘、水沟、林窗、树洞、鸟巢、兽洞及两栖动物活动点，并将确认的重要栖息地和活动路线标注在施工示意图或作业记录中。存在正在使用的巢穴或集中繁殖活动时，应由专业人员结合物种习性确定避让范围和暂停作业时段，不得以一般清场代替生态保护。

#### 6.3.1 栖息地保护

避让已确认的巢穴、洞穴、繁殖地、饮水点和集中取食地，保留必要的乔灌草垂直结构、倒木和枯落物。不得捕捉、伤害、买卖或投喂野生动物，不得破坏巢穴、洞穴、鸟卵和幼体。对必须经过的路线采取缩小作业面、降低噪声和限时施工等措施。

#### 6.3.2 迁徙通道保护

对连接林斑、溪沟、林缘和水域的连续林带进行现场识别，避免将集材路线横穿连续通道。确需穿越时，采用分段、错峰、短时作业，减少机械停留和夜间照明；施工结束后清除阻断通行的枝桠、钢丝和废弃物，保持林带和水沟的连续性。

#### 6.3.3 野生动物救助

发现受伤、受困或误入作业区的野生动物时，立即停止周边作业，保持安全距离，不擅自捕捉、运输或放生，并联系当地林业主管部门、野生动物救护机构或公安机关处理。救助过程应记录发现时间、地点、动物状态和移交情况；发现死亡或疑似违法猎捕情形时，保护现场并及时报告。

### 6.4 森林防火

按照《森林草原防灭火条例》（国务院令第822号，2026年1月1日起施行）执行“预防为主、积极消灭、生命至上、安全第一”的要求。建设单位、施工单位和作业队伍应明确防火责任人，施工前完成防火交底，掌握当地防火区、防火期和火险预警要求。进入作业区的机械设备应按规定配备灭火器材并检查燃油、电气和排气系统，作业人员不得携带火种进入林内。

作业区严禁吸烟、烧荒、焚烧一般枝桠和使用未经批准的明火。防火期内防火区禁止野外用火；因防治病虫害等特殊情况确需用火的，应依法取得县级人民政府批准，并落实专人看守、清理可燃物和余火检查。遇高温、干旱、大风、雷电等不利条件，按预警等级和现场风险评估停止高风险作业，执行当地禁火、停工等管控要求。

开工前确定撤离路线、人员集合点和报警联系方式，保持作业道路与疏散通道畅通，并根据现场条件配置灭火器、扑火工具和通信设备。每日收工前清查火源和可燃物；发现火情立即报警、撤离受威胁人员，由专业力量统一指挥处置。不得组织未经训练人员盲目迎火扑救，也不得进入沟谷、陡坡等危险地段追火。

### 6.5 林业有害生物防控

施工前核查小班内松科等寄主树种、病死木、蛀干害虫危害木和异常枯死木分布，作业中发现疑似检疫性有害生物、异常死亡或集中危害时，立即标记、隔离并报告，不得擅自转运。对依法应施检疫的木材、种子、苗木等植物及植物产品，调运前按规定办理检疫手续，核对来源、批次和去向；机械、车辆和工具转场前应清理附着的木屑、枝叶和泥土，避免携带传播有害生物。

病虫危害木和采伐剩余物应按林业主管部门确认的技术要求分类处理。涉及松材线虫病风险的松木及枝条，按《松材线虫病防治技术方案（2024年版）》和当地疫木管理规定执行，未经除害处理不得擅自外运、销售或作为薪柴使用。药剂防治应以监测结果为依据，优先采用人工、物理和生物措施，确需用药时严格执行登记、配制、施用、回收和安全间隔要求，禁止污染水体和伤害非靶标生物。

### 6.6 采伐剩余物处理

采伐剩余物应与可利用木材、病虫危害木和一般枝桠分类管理。可利用木材及时造册、归集和转运；病虫危害木按检疫和除害要求单独标识、封闭管理、定点处理；一般枝桠、树梢和枯枝落叶在不影响更新、防火和通行的前提下，采取就地归拢、分散铺放或安全清运方式处理。不得将剩余物倾倒入河沟、塘坝、道路排水设施或保护植物周围。

剩余物处理应与间伐进度同步，重点清除道路、集材线和高火险地段的连续可燃物。严禁露天焚烧；确有特殊处置需要时，须按防火和环保要求办理手续。每个小班完工后由施工负责人和监理人员共同检查剩余物数量、堆放位置和病虫木去向，并在施工日志中记录。

### 6.7 环境污染防治

机械加油、维修和清洗应在指定的防渗位置进行，配备吸油毡、收集桶等应急物资。废机油、受污染的容器和含油抹布应与一般生活垃圾分开收集，对依法属于危险废物的交由有相应资质的单位处理，不得埋入林地、随意倾倒或混入生活垃圾。运输车辆和机械不得在水体、沟渠内清洗或排放污水。发生燃油泄漏时应立即停止作业、切断泄漏源，用吸附材料围堵收集，防止污染向水体扩散，并报告建设单位组织清理。

车辆运输应控制车速并覆盖易散落物料，机械尽量安排在白天作业，靠近居民点时减少连续高噪声作业，避免长时间鸣笛和怠速运行。生活垃圾实行袋装收集并运往规范收集点，禁止在林地设置简易倾倒点或排污点。未经批准不得擅自增加整地、施肥或药剂处理等作业；批准变更后应同步补充环境保护措施。确需施肥或用药时，应按批准方案和产品标签控制用量、范围及天气条件，避开水体和敏感生境，包装物及时回收。

施工结束后清理生活垃圾、废弃材料和临时设施，恢复场地整洁。建设单位、监理和施工单位逐小班核查植被损伤、土壤扰动、水体污染、剩余物处置及敏感点保护情况，对问题明确整改责任和完成时限；整改复查记录、病虫木处置凭证及环境事件处理记录随小班验收资料一并归档。`)
  chapters.push(`## 7 ${REPORT_CHAPTER_TITLES[6]}

### 7.1 项目整体进度安排

${scheduleTable}

### 7.2 施工管理

施工前完成安全技术交底和作业区风险辨识，作业中设置警戒范围、避让路线和通信方式；雨天、雷电、大风等不利天气按现场安全制度停工。集材、装运和机械作业避让河沟、陡坡、幼树和水土保持设施，作业完成后及时清理影响更新和通行的剩余物。生态保护要求贯穿放样、采伐、集材和验收全过程，作为作业质量的重要组成部分。

### 7.3 项目检查验收

- 林分结构：通过清理竞争木和不良木，改善目标树生长空间。
- 郁闭度：间伐小班按目标值${reportNumber(THINNING_RULE_DEFAULTS.targetClosure, 2)}进行现场控制，最终值以验收调查为准。
- 作业强度：公益林和商品林分别采用当前规则目录的经验口径，现场根据林分结构核定。
- 成果完整性：每个作业小班均应具备边界、面积、作业方式、工程量、质量验收和照片记录。

上述目标把设计参数转化为可现场检查的结果：作业前核对现状，作业中检查标记和过程，作业后复核株数、郁闭度、保留木和生态保护情况。

${monitorTable}`)
  chapters.push(`## 8 ${REPORT_CHAPTER_TITLES[7]}

### 8.1 主要技术经济指标

${indicatorTable}

${budgetNarrative}

### 8.2 工程量统计

${markdownTable(['小班号', '作业方式', '目标郁闭度', '间伐比例', '作业前株数', '间伐株数', '作业后株数', '作业前蓄积', '采伐蓄积', '出材量', '作业后蓄积', '剩余物（吨）'], quantityRows)}

### 8.3 投资概算

${(budget?.notes || []).join("\n\n")}

${feeTable}

${markdownTable(['小班号', '费用项', '面积（亩）', '间伐株数', '采伐蓄积（m3）', '小班概算（元）'], plotBudgetRows)}

价格来源：${reportText(budget?.priceSource || budget?.quoteSource || data.datasets.find((dataset) => dataset.type === 'SEEDLING_QUOTE')?.fileName)}。${budget?.pricingMode === 'MANUAL_MU' ? '采用人工填报亩均综合单价，工程量仅按已确认设计小班的实际面积计算；不另计其他费用。' : '价格依据用于提供通用工序定额和标准单价，工程量由本项目小班面积、株数、蓄积、作业方式和坡度条件计算形成。'}

表 8-1 费用项工程量及概算明细表

${markdownTable(['费用项', '概算分组', '单位', '工程量', '单价（元）', '坡度系数', '小计（元）', '定额依据', '价格来源'], data.lineItems.map((item) => [item.workItem, item.budgetSection, item.unit, item.quantity, item.unitPrice, item.slopeFactor, item.subtotal, item.quotaBasis, item.priceSource]))}

${budgetFigure}`)
  chapters.push(`## 9 ${REPORT_CHAPTER_TITLES[8]}

### 9.1 组织保障

项目建设单位${reportText(form.constructionUnit)}应承担项目组织实施责任，明确项目负责人、技术负责人、施工管理人员和财务经办人员，形成职责清楚、相互配合的工作机制。开工前建立岗位责任清单，明确资料核对、手续衔接、现场交底、质量检查、资金审核和成果归档的具体责任，避免管理职责空缺。施工、监理等参建单位及责任人以实际签订合同和任命文件为准。

本项目当前设计范围为 ${surveySummary.count} 个小班、${reportNumber(surveySummary.areaMu, 2)} 亩，作业构成为：${surveyComposition || reportText(design.operationType)}。建设单位应以小班清单为基本管理单元，把放样、标记、施工、检查、验收和移交对应到小班编号，确保图件、记录、工程量和结算能够相互核对。对无需实施采伐或其他施工的小班，也应明确保护及巡查责任，不能为完成面积任务而增加不必要的作业。

项目负责人应结合施工节点组织协调，及时处理边界争议、道路通行、作业干扰及设计与现场不符等问题。与属地林业主管部门、乡镇及林地经营者保持工作联系，涉及林长制调度和部门协同的，按当地实际工作机制衔接；需作出审批决定的事项按权限报办，不以协调意见替代法定审批。

### 9.2 资金保障

项目资金应按批准的建设内容、合同和适用的资金管理制度使用，分项目核算，保留完整支付凭证，严禁挤占、挪用、重复申报和虚列工程量。涉及财政专项资金时，执行该资金渠道相应的预算、支付、绩效和监督要求；资金来源、额度及拨付计划以有效批复和落实文件为依据，不将概算金额视为资金已经到位的证明。

当前确认概算为 ${reportNumber(budget?.total, 2)} 元，与第八章及小班费用附表采用同一口径。建设单位应根据实际作业进度安排用款，建立合同金额、已完成工程量、已审核金额、已支付金额和余额台账。工程款支付以合同约定、有效计量记录和质量检查结果为依据，履行经办核对、技术审核和财务审批程序；不得仅以设计范围面积代替实际完成且符合计价条件的工程量。

计量和结算应逐小班核对面积、作业内容、单价依据及费用组成，避免公顷与亩混用、重复计算同一工序或向未施工小班分摊其他小班费用。未经批准增加的整地、补植、施肥等内容不得直接纳入支付依据；合同价款、批准变更与概算的关系应在结算审核时说明。对工程量、质量或价格有争议的部分，应先核实、形成书面意见，再按合同和管理制度处理。

财务资料与现场资料应同步归集，确保每笔支付可对应合同、计量和验收记录。建设单位应接受主管部门及财政、审计等部门依法监督，发现资金使用或计量偏差时及时纠正，并按要求办理竣工结算和财务收尾工作。

### 9.3 技术保障

设计编制单位和技术负责人应做好施工技术对接，开工前逐小班核对边界、林种、树种、郁闭度、株数、蓄积及拟采取的技术措施。对调查资料缺项、参数异常或现场与资料差异明显的小班，应补充调查并履行核定程序，不能用统一经验值代替必要的现场判断。设计、图件和附表应保持同一版本，作业人员使用经确认的现行成果。

技术交底应围绕本项目实际作业内容开展。涉及间伐的小班，重点说明保留木与采伐木选择、标记方法、间伐株数和蓄积控制、作业后林分状态、定向伐倒、集材及剩余物处置要求；涉及其他措施的小班，按批准设计补充相应技术要点。对林下幼树、保护植物、水体和敏感生境，应在图上标注、现场交底，使保护要求落实到作业位置和操作环节。

施工负责人、机具操作人员和检查人员应分别接受岗位培训，采用图件讲解、现场示范和操作核验相结合的方式，培训与交底内容、参加人员和问题处理情况应留档。对难以判断的林木选择、病虫害识别和生态保护问题，应及时请具备相应专业能力的技术人员指导，不凭施工习惯自行决定。

作业设计的执行、变更和归档，可结合《国土绿化项目作业设计管理规定》完善管理流程；属于其适用范围的项目严格按规定执行，其他项目按批准文件及地方管理要求办理。发生地块、措施或强度调整时，应先由设计单位复核，按适用程序完成审查、审批或备案，同步修订图件、附表和概算，向施工人员重新交底。

### 9.4 施工保障

施工单位应按批准设计和合同编制现场作业安排，落实人员、机具、防护用品、运输组织和应急措施。开工前检查手续、作业边界及风险控制条件，依法需要采伐许可等手续的，应在手续完备后施工。对边界不清、权属存在争议、保护对象未核实或安全条件不具备的地段，暂停相关作业，待问题解决并确认后再进入。

先选择具有代表性且具备开工条件的小范围进行样板作业，由技术负责人和质量检查人员核对标记、采伐强度、保留木保护、集材及剩余物处理效果，形成样板确认记录。其他作业组按确认的要求实施；林分条件变化较大时，应重新交底，不能把一个样板的间伐比例直接套用于所有小班。

施工过程实行作业队自检、质量复核和建设单位检查相结合的控制方式；依法或按合同设置监理的，由监理单位履行相应职责。重点检查是否越界、错伐、漏伐、损伤保留木，以及是否超过批准的株数、蓄积和强度控制要求。发现问题应记录位置、问题类型及整改责任；涉及扩大作业或明显生态损害的，立即停工核查，未经复核不得继续。

各小班建立施工日志和工程量记录，写明日期、人员、位置、作业内容、完成数量及异常情况，必要的影像资料应与小班编号和拍摄位置对应。遇雷电、大风、暴雨或高火险等不利条件，按预警和现场风险采取停工、撤离或调整工序措施。完工后及时清理现场，提交自检资料，经质量复核、整改闭合后办理验收和移交。

### 9.5 管护保障

作业完成后，建设单位应与林地经营者、施工单位明确管护移交边界、责任主体、巡护内容和问题处理渠道，管护期限、费用及缺陷责任以适用制度和合同约定为准。移交时应核对小班位置、保留木状况、林下更新、剩余物处置和需持续关注的问题，形成双方确认的记录，避免施工结束后无人管护。

管护重点是维持作业后林分稳定，保护保留木和天然更新，防止乱砍滥伐、放牧损伤、火灾及有害生物扩散。按风险和季节安排巡查，重点关注林缘、道路、临时堆放点和施工扰动部位；大风、暴雨或火情后及时复查倒伏、冲刷、沟渠堵塞和林木异常枯死情况，记录并组织处置。不得以管护名义擅自追加间伐、清空林下植被或焚烧剩余物。

本项目管护应与实际设计措施相匹配。${surveySummary.count > 0 && surveySummary.totals.thinning?.count === surveySummary.count ? '当前全部设计小班均为间伐抚育，后续复查侧重保留木损伤、作业后密度与郁闭度、天然更新和病虫害状况，不套用造林成活率或补植需苗量作为本次作业验收指标。' : '涉及造林、补植的小班，应按批准方案和适用标准复查成活、保存及补植需求；仅涉及抚育的小班，应重点复查林分状态与保留木保护，不混用不同作业类型的评价指标。'}复查方法、点位、时间和结果应留档，成效评价以实际监测和复查结果为依据。

### 9.6 管理保障

建设单位应建立设计、合同、实施进度、质量、资金、变更和验收台账，实行小班编号统一管理。采购、施工和监理等服务的组织方式，应按项目性质、资金来源、采购目录、金额标准及适用制度确定，依法履行相应程序；不得以报告中的原则性表述代替实际采购、审批或合同手续。

档案管理应指定专人，随工程进度及时收集和核对资料，保存项目批复、权属及用地核查资料、调查表、作业设计及图件、审查意见、合同、交底记录、施工及检查日志、设计变更、计量支付、验收整改、管护移交和结算资料。涉及采伐、检疫、病虫木处置或其他依法需办理事项的，保留相应凭证；涉及种苗的，按实际作业和管理要求归集种苗质量及检疫等资料，不为未设计工序补造记录。

纸质档案和电子成果应建立对应目录，保存可编辑文件、签章成果、小班矢量和影像资料，对版本、修改日期及责任人进行登记。按主管部门要求办理落地上图或成果汇交，设计变更后同步更新空间数据和附表，保持设计位置、施工记录、验收结果与结算范围一致。重要资料定期备份，限制无关人员修改，对历史版本保留必要的追溯依据。

项目验收应以批准设计、合同和适用技术标准为依据，逐项核对作业范围、工程量、质量及生态保护要求。未达到要求的事项列明整改责任、时限和复查结论，整改到位后再办理相应验收。不得以报告已经生成作为项目已获批、已施工、已验收或资金已落实的证明。正式签发前应完成以下核定事项：

${reviewList}`)
  /* 附录 A 及其后的附录已按客户要求移除。

${markdownTable(['序号', '小班号', '面积（亩）', '林种', '树种组成/优势树种', '现状郁闭度', '目标郁闭度', '间伐比例', '作业方式', '作业前株数', '间伐株数', '作业后株数', '采伐蓄积（m3）', '出材量（m3）', '概算（元）'], plans.map((plan) => [plan.serial, plan.smallClassId, reportNumber(plan.areaMu, 2), plan.forestTypeLabel || plan.forestType, plan.speciesComposition || plan.dominantSpecies, plan.closure, plan.targetClosure, plan.thinningRate, plan.requestedOperationType || design.operationType, reportNumber(plan.beforeTreeCount, 0), reportNumber(plan.thinningTreeCount, 0), reportNumber(plan.afterTreeCount, 0), reportNumber(plan.thinningVolume, 2), reportNumber(plan.outputVolume, 2), reportNumber(plan.budgetTotal, 2)]))}`)
  chapters.push(`## 附录 B 概算明细与费用拆分

${markdownTable(['小班号', '费用项', '单位', '工程量', '单价（元）', '坡度系数', '小计（元）', '工程量依据', '定额依据', '价格来源'], budgetRows.map((row) => [row[0], row[1], row[3], row[4], row[5], row[6], row[7], row[10], row[8], row[9]]))}

${markdownTable(['费用项', '金额（元）'], [['人工费', fee.labor], ['材料费', fee.material], ['机械费', fee.machine], ['管理费', fee.management], ['利润', fee.profit], ['税金', fee.tax], ['概算总额', budget?.total]])}`)
  */
  chapters.push(`## 附表 1 小班因子调查表

单位：亩、米、厘米、厘米、厘米、米、株、立方米

${markdownTableWithEmptyCells(['序号', '建设单位', '乡（镇、场）', '村（工区）', '小班编号', '小班面积', '建设类型', '现状地类', '平均海拔', '坡度', '坡向', '坡位', '土壤名称', '土壤质地', '土层厚度', '树种组成', '起源', '林种', '龄组', '郁闭度', '平均胸径', '平均树高', '亩均株数', '亩均蓄积', '适生树种', '是否伴板基地'], appendix1Rows)}`)
  chapters.push(`## 附表 2 立地类型划分表

${markdownTableWithEmptyCells(['立地类型编号', '立地类型', '立地类型组', '海拔', '坡度', '坡向', '土壤类型', '土壤质地', '土层厚度', '主要乔木树种', '主要灌草植被'], appendix2Rows)}`)
  if (isAfforestation) {
    chapters.push(`## 附表 3 主要树种特征表

${markdownTable(['序号', '树种', '适宜生境（立地条件）及树种特性', '培育方向', '适宜绿化类型-荒山', '适宜绿化类型-平原', '适宜绿化类型-城市', '适宜绿化类型-乡村', '适宜绿化类型-通道', '适宜绿化类型-水系', '适宜区域', '图例'], appendix3Rows)}`)
    chapters.push(`## 附表 4 项目绿化模式设计表

${markdownTable(['绿化模式', '树种配置', '混交比例/补植比例', '林地清理', '造林密度（株/亩）', '株行距（m）', '整地方式', '整地规格（cm）', '造林方式', '种苗规格', '基肥（kg/亩）', '追肥（kg/亩）', '抚育管理', '抚育次数', '管护'], appendix4Rows)}`)
  }
  const appendix5Headers = ['序号', '建设单位', '乡（镇、场）', '村（工区）', '小班编号', '设计面积（亩）', '建设方式', '建设年度', '采伐（间伐）树种', '间伐强度', '间伐后郁闭度', '造林（补植）树种组成', '造林（补植）密度', '整地规格', '混交方式', '基肥', '追肥', '需苗量合计', '木荷', '枫香', '樟木', '用工量', '投资额']
  chapters.push(`## 附表 ${appendixNumbers.operation} 小班作业设计表

单位：亩、株/亩、厘米、次/年、千克、株、工日、万元

${markdownTable(appendix5Headers, appendix5Rows)}`)
  const appendix7Headers = ['序号', '县', '乡镇（场）', '村（分场）', '小班号', '小班面积', '绿化模式', '实施年度', '合计', '材料费', '苗木费', '肥料费', '人工费', '林木采伐', '林地清理', '整地（含灌基肥）', '苗木栽植', '幼林抚育', '护林管护', '其他费用', '成效监测、验收费', '基本预备费']
  chapters.push(`## 附表 ${appendixNumbers.budget} 项目费用投资概算一览表

单位：亩、万元

${markdownTable(appendix7Headers, appendix7Rows)}`)
  const appendixMaps = assetRefs.appendixMaps
  if (appendixMaps?.layout) {
    chapters.push(`\\mapplate{${JSON.stringify({ title: '附图 1 作业设计布局图', image: appendixMaps.layout })}}`)
  }
  for (const [mapIndex, map] of (appendixMaps?.parcels || []).entries()) {
    const row = appendix5Rows.find(row => asString(row[4]) === asString(map.smallClassId))
    if (!row) throw new Error(`小班 ${map.smallClassId} 附图缺少对应作业设计表数据。`)
    chapters.push(`\\mapplate{${JSON.stringify({
      title: `附图 ${mapIndex + (appendixMaps.layout ? 2 : 1)} 小班 ${map.smallClassId} 作业设计图`,
      image: map.image, headers: appendix5Headers,
      row: row.map(value => ['—', '未提供', '未分类'].includes(asString(value)) ? '' : value),
      note: '单位：亩、株/亩、厘米、次/年、千克、株、工日、万元。影像：Esri World Imagery and contributors；影像日期未核验。',
    })}}`)
  }
  /* 旧附表 5、7 及附录 C、D 不纳入当前客户模板。
  chapters.push(`## 附表 5 小班作业设计表

${isAfforestation ? markdownTable(['序号', '小班编号', '设计面积（亩）', '造林方式', '树种组成', '目标郁闭度', '投资额（元）'], appendix5Rows) : markdownTable(['序号', '建设单位', '乡（镇、场）', '小班编号', '设计面积（亩）', '林种', '现状郁闭度', '采伐（间伐）株数', '间伐强度', '间伐后郁闭度', '采伐蓄积', '出材量', '投资额（元）'], plans.map((plan) => [plan.serial, form.constructionUnit, resolvedLocation, plan.smallClassId, reportNumber(plan.areaMu, 2), plan.forestTypeLabel || plan.forestType, plan.closure, reportNumber(plan.thinningTreeCount, 0), plan.thinningRate, plan.targetClosure, reportNumber(plan.thinningVolume, 2), reportNumber(plan.outputVolume, 2), reportNumber(plan.budgetTotal, 2)]))}`)
  chapters.push(`## 附表 7 作业设计汇总表

${markdownTable(['小班编号', '作业类型', '面积（亩）', '工程量', '投资额（元）'], plans.map((plan) => [plan.smallClassId, plan.requestedOperationType || design.operationType, reportNumber(plan.areaMu, 2), isAfforestation ? '造林' : `${reportNumber(plan.thinningTreeCount, 0)} 株；${reportNumber(plan.thinningVolume, 2)} m3`, reportNumber(plan.budgetTotal, 2)]))}`)
  chapters.push(`## 附录 C 主要计算公式

本附录保留客户审查和施工核算所需的业务口径，字段名称以报告正文和小班作业设计明细表为准。

${markdownTable(['计算结果', '公式', '说明'], [['作业前株数', '每公顷平均株数 × 小班面积（公顷）', '按小班计算后汇总'], ['间伐株数', '作业前株数 × 间伐比例', '公益林 15%、商品林 20% 作为经验试算，现场核定'], ['作业后株数', '作业前株数 − 间伐株数', '按整数株数核算'], ['作业前蓄积', '每公顷蓄积 × 小班面积（公顷）', '按小班计算后汇总'], ['采伐蓄积', '作业前蓄积 × 间伐比例', '结合目标郁闭度和现场保留木确认'], budget?.pricingMode === 'MANUAL_MU' ? ['概算小计', '小班实际面积（亩）× 亩均综合单价', '包含全部费用，按小班四舍五入至分后汇总，不另加费'] : ['概算小计', '定额工程量 × 标准单价 × 坡度系数', '按费用项汇总人工、材料、机械等组成']])}`)
  chapters.push(`## 附录 D 资料来源与成果清单

### D.1 资料来源

${markdownTable(['资料类别', '文件或依据', '资料来源', '在本项目中的用途'], sourceRows)}

### D.2 客户成果清单

- 经营方案与作业设计报告 PDF：固定版式正式报告。
- 经营方案与作业设计报告 DOCX：可编辑正式报告。
- 小班作业设计明细表：小班范围、现状参数、作业措施和工程量。
- 概算明细表：${budget?.pricingMode === 'MANUAL_MU' ? '小班作业类型、实际亩数、亩均综合单价、综合费用和人工填报来源；六项费用已含但未单列。' : '费用项、工程量、单价、定额依据、价格来源和六项费用拆分。'}
- 小班空间成果和报告附图：小班边界、编号索引、树种结构和投资构成。

---

报告版本：正式成果版 V${reportText(design.version)}.0  
编制日期：${reportMonth}`) */
  const frontMatter = [coverPage, personnelPage, prefacePage, tocPage].join('\n\n')
  const body = chapters.map((chapter) => String.raw`\newpage` + `\n\n${chapter}`).join('\n\n')
  return `${frontMatter}\n\n${body}\n`.replaceAll('³', '3').replaceAll('²', '2')
}

async function buildDeliverables(project, current) {
  const dataPackage = getPackage(project.id)
  const design = await enrichDesignForView(project, getWorkflowRecord(project.id, 'designDecision'))
  const budget = getWorkflowRecord(project.id, 'budget')
  if (dataPackage.status !== 'READY_FOR_DESIGN') throw new HttpError(409, '数据包尚未确认，不能生成成果包。', 'DATA_PACKAGE_NOT_READY', { status: dataPackage.status })
  if (!design || design.status !== 'CONFIRMED') throw new HttpError(409, '设计决策尚未确认，不能生成成果包。', 'DESIGN_NOT_CONFIRMED')
  if (!budget || budget.status !== 'CONFIRMED') throw new HttpError(409, '概算尚未确认，不能生成成果包。', 'BUDGET_NOT_CONFIRMED')
  if (budget.quantityRuleVersion !== QUANTITY_RULE_VERSION) throw new HttpError(409, '旧概算尚未按实际小班作业重算，请先重新生成并确认概算。', 'BUDGET_RECALCULATION_REQUIRED')
  const version = (current?.version || 0) + 1
  const exportDir = join(EXPORT_ROOT, project.id, `v${version}`)
  await mkdir(exportDir, { recursive: true })
  const basePath = `/api/projects/${encodeURIComponent(project.id)}/workflow/deliverables/artifacts`
  const artifacts = []
  const addFile = async (key, label, format, fileName, content, note) => {
    const filePath = join(exportDir, fileName)
    await writeFile(filePath, content)
    artifacts.push({ key, label, format, status: 'READY', version: `v${version}`, note, sourceMode: 'backend', fileName, filePath, downloadPath: `${basePath}/${encodeURIComponent(key)}/download` })
  }
  const reportData = await buildProductionReportData(project, design, budget)
  let reportAssets
  let reportAssetWarning = ''
  try {
    reportAssets = await buildReportAssets(project, design, budget, reportData, exportDir)
    reportAssetWarning = (reportAssets.warnings || []).join('；')
  } catch (error) {
    reportAssetWarning = `报告图件生成失败：${error instanceof Error ? error.message : '图件服务未返回结果。'}`
    reportAssets = { refs: {}, files: [] }
  }
  const designMarkdownContent = await designMarkdown(project, design, budget, reportAssets.refs)
  const reportHeaderLabel = reportOwnerName(project.form?.projectName, project.form?.constructionUnit)
  const budgetCsvContent = budgetCsv(budget)
  await addFile('DESIGN_MARKDOWN', '内部文书编辑源稿', 'Markdown', '经营方案与作业设计.md', designMarkdownContent, '仅供平台内部预览和编辑使用，不纳入客户成果交付包。')
  await addFile('BUDGET_CSV', '概算明细表', 'CSV', '概算明细表.csv', budgetCsvContent, '服务端按已确认概算版本生成，保留价格依据和工程量字段。')
  const addOfficeFile = async (key, label, format, sourceName, sourceContent, fileName, note) => {
    try {
      const filePath = await convertWithOffice(sourceName, sourceContent, format, fileName, exportDir)
      artifacts.push({ key, label, format, status: 'READY', version: `v${version}`, note, sourceMode: 'backend', fileName, filePath, downloadPath: `${basePath}/${encodeURIComponent(key)}/download` })
    } catch (error) {
      const reason = error instanceof Error ? error.message : '办公文件转换服务未返回结果。'
      artifacts.push({ key, label, format, status: 'BLOCKED', version: `v${version}`, note: `未生成 ${fileName}：${reason}。请配置 FOREST_QUALITY_OFFICE_BIN 指向 LibreOffice soffice。`, sourceMode: 'backend' })
    }
  }
  try {
    const fileName = '经营方案与作业设计报告.docx'
    const filePath = await convertMarkdownToDocx('经营方案与作业设计报告.md', designMarkdownContent, fileName, exportDir, reportAssets.assetDir)
    artifacts.push({ key: 'DESIGN_DOCX', label: '经营方案与作业设计报告（可编辑）', format: 'docx', status: 'READY', version: `v${version}`, note: '服务端按生产版报告样式转换生成，Word 与 PDF 共用同一套图件和窄表格结构。', sourceMode: 'backend', fileName, filePath, downloadPath: `${basePath}/DESIGN_DOCX/download` })
  } catch (error) {
    const reason = error instanceof Error ? error.message : '办公文件转换服务未返回结果。'
    artifacts.push({ key: 'DESIGN_DOCX', label: '经营方案与作业设计报告（可编辑）', format: 'docx', status: 'BLOCKED', version: `v${version}`, note: `未生成经营方案与作业设计报告.docx：${reason}。请配置 FOREST_QUALITY_OFFICE_BIN 指向 LibreOffice soffice。`, sourceMode: 'backend' })
  }
  const docxArtifact = artifacts.find((artifact) => artifact.key === 'DESIGN_DOCX')
  if (docxArtifact?.status === 'READY' && docxArtifact.filePath) {
    try {
      const pdfFileName = '经营方案与作业设计报告.pdf'
      let pdfPath
      let pdfNote = '由论文格式 DOCX 经 LibreOffice 导出，与可编辑报告同版式，用于固定版式交付和打印归档。'
      try {
        pdfPath = await convertExistingWithOffice(docxArtifact.filePath, 'pdf', pdfFileName, exportDir)
      } catch (primaryError) {
        pdfPath = await convertMarkdownToPdf('经营方案与作业设计报告.md', designMarkdownContent, pdfFileName, exportDir, reportAssets.assetDir, reportHeaderLabel)
        pdfNote = `DOCX 转 PDF 不可用，已回退 Pandoc + XeLaTeX 生成 PDF：${primaryError instanceof Error ? primaryError.message : '转换服务未返回结果。'}`
      }
      artifacts.push({ key: 'DESIGN_PDF', label: '经营方案与作业设计报告（PDF）', format: 'pdf', status: 'READY', version: `v${version}`, note: pdfNote, sourceMode: 'backend', fileName: pdfFileName, filePath: pdfPath, downloadPath: `${basePath}/DESIGN_PDF/download` })
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'PDF 转换服务未返回结果。'
      artifacts.push({ key: 'DESIGN_PDF', label: '经营方案与作业设计报告（PDF）', format: 'pdf', status: 'BLOCKED', version: `v${version}`, note: `未生成 PDF：${reason}。请配置 FOREST_QUALITY_OFFICE_BIN 指向 LibreOffice soffice。`, sourceMode: 'backend' })
    }
  } else {
    artifacts.push({ key: 'DESIGN_PDF', label: '经营方案与作业设计报告（PDF）', format: 'pdf', status: 'BLOCKED', version: `v${version}`, note: 'DOCX 未生成，PDF 暂不能生成。', sourceMode: 'backend' })
  }
  await addOfficeFile('BUDGET_XLSX', '概算明细表', 'xlsx', '概算明细表.csv', budgetCsvContent, '概算明细表.xlsx', '服务端按已确认概算版本转换生成，来源为当前 CSV 成果内容。')
  const vector = await readUploadedDataset(project.id, 'SMALL_CLASS_VECTOR')
  const vectorName = vector?.dataset?.file_name || ''
  const spatialPath = vector?.metadata?.spatialGeoJsonPath || (/\.(geojson|json)$/i.test(vectorName) ? vector?.dataset?.file_path : undefined)
  if (spatialPath && existsSync(spatialPath)) {
    await addFile('SPATIAL_GEOJSON', '小班空间数据', 'GeoJSON', '小班空间数据.geojson', await readFile(spatialPath), vector?.metadata?.spatialGeoJsonPath ? '由 GDAL/OGR 根据已接收专业矢量资料转换生成。' : '沿用已接收并完成解析的 GeoJSON 原文件。')
  } else {
    artifacts.push({ key: 'SPATIAL_GEOJSON', label: '小班空间数据', format: 'GeoJSON', status: 'BLOCKED', version: `v${version}`, note: vectorName ? `当前小班资料为 ${extname(vectorName).toUpperCase()}，需要配置 GDAL/OGR 转换服务后才能生成 GeoJSON。` : '缺少小班空间原文件。', sourceMode: 'backend' })
  }
  const manifest = {
    schemaVersion: 'FQ-DELIVERABLES-2026.09.19', reportTemplateVersion: REPORT_TEMPLATE_REQUIREMENTS.version, generatedAt: now(), project: { id: project.id, version: project.version, form: project.form },
    dataPackage: { id: dataPackage.id, projectVersion: dataPackage.projectVersion, status: dataPackage.status },
    design: { id: design.id, version: design.version, ruleVersion: design.ruleVersion, status: design.status },
    budget: { id: budget.id, version: budget.version, status: budget.status, total: budget.total, quoteDate: budget.quoteDate },
    reportAssets: reportAssets.files || [],
    artifacts: artifacts.map(({ filePath, ...artifact }) => artifact),
    sourceMode: 'backend',
  }
  await addFile('PROJECT_MANIFEST', '内部成果索引', 'JSON', '项目成果清单.json', `${JSON.stringify(manifest, null, 2)}\n`, '仅供平台内部追踪项目版本和文件索引，不纳入客户成果交付包。')
  return {
    status: 'NEEDS_CHECK', decisionId: design.id, decisionVersion: design.version, budgetId: budget.id, budgetVersion: budget.version,
    reportTemplateVersion: REPORT_TEMPLATE_REQUIREMENTS.version,
    artifacts,
    documentPreview: { artifactKey: 'DESIGN_MARKDOWN', title: '经营方案与作业设计报告', content: designMarkdownContent, savedAt: now() },
    consistencyChecks: [], pendingIssues: [...artifacts.filter((artifact) => artifact.status !== 'READY').map((artifact) => artifact.note), ...(reportAssetWarning ? [reportAssetWarning] : [])], generatedAt: now(),
  }
}

async function generateDeliverables(projectId, actor) {
  const project = getProject(projectId)
  if (!project) throw new HttpError(404, '项目档案不存在。', 'PROJECT_NOT_FOUND')
  const current = getWorkflowRecord(projectId, 'deliverables')
  if (current?.status === 'SUBMITTED') throw new HttpError(409, '成果包已经提交评审，当前版本不能覆盖生成。', 'DELIVERABLE_VERSION_LOCKED')
  const payload = await buildDeliverables(project, current)
  return saveWorkflowRecord(project, 'deliverables', payload, actor, '生成成果包', '按已确认设计和概算版本写出完整 Markdown、CSV、JSON、DOCX、PDF、XLSX 及可用的 GeoJSON 成果文件。')
}

async function updateDeliverablePreview(projectId, content, actor) {
  const project = getProject(projectId)
  const current = getWorkflowRecord(projectId, 'deliverables')
  if (!project || !current) throw new HttpError(409, '请先生成成果包，再编辑文书预览。', 'DELIVERABLE_DRAFT_REQUIRED')
  if (current.status === 'SUBMITTED') throw new HttpError(409, '成果包已经提交评审，当前版本只读。', 'DELIVERABLE_VERSION_LOCKED')
  if (typeof content !== 'string' || !content.trim()) throw new HttpError(422, '文书内容不能为空。', 'DOCUMENT_PREVIEW_EMPTY')
  if (content.length > 1_000_000) throw new HttpError(413, '文书内容超过 1 MB，请拆分后再保存。', 'DOCUMENT_PREVIEW_TOO_LARGE')
  const markdownArtifact = current.artifacts?.find((item) => item.key === 'DESIGN_MARKDOWN')
  if (!markdownArtifact?.filePath || markdownArtifact.status !== 'READY') throw new HttpError(409, '经营方案与作业设计报告源稿尚未生成，暂不能编辑。', 'DOCUMENT_PREVIEW_NOT_READY')

  const timestamp = now()
  await writeFile(markdownArtifact.filePath, content, 'utf8')
  let saveWarning = ''
  const artifacts = (current.artifacts || []).map((artifact) => ({ ...artifact }))
  const docxArtifact = artifacts.find((item) => item.key === 'DESIGN_DOCX')
  if (docxArtifact?.status === 'READY' && docxArtifact.filePath && docxArtifact.fileName) {
    try {
      const assetDir = join(dirname(docxArtifact.filePath), 'assets')
      await convertMarkdownToDocx('经营方案与作业设计报告.md', content, docxArtifact.fileName, dirname(docxArtifact.filePath), assetDir)
      let pdfArtifact = artifacts.find((item) => item.key === 'DESIGN_PDF')
      if (!pdfArtifact) {
        pdfArtifact = { key: 'DESIGN_PDF', label: '经营方案与作业设计报告（PDF）', format: 'pdf', status: 'READY', version: docxArtifact.version, note: '由可编辑 Word 报告转换生成，用于固定版式交付和打印归档。', sourceMode: 'backend', fileName: '经营方案与作业设计报告.pdf', filePath: join(dirname(docxArtifact.filePath), '经营方案与作业设计报告.pdf'), downloadPath: `/api/projects/${encodeURIComponent(project.id)}/workflow/deliverables/artifacts/DESIGN_PDF/download` }
        artifacts.push(pdfArtifact)
      }
      if (pdfArtifact.fileName) {
        try {
          pdfArtifact.filePath = await convertExistingWithOffice(docxArtifact.filePath, 'pdf', pdfArtifact.fileName, dirname(docxArtifact.filePath))
          pdfArtifact.note = '由已更新目录页码的 Word 报告生成，已同步最新编辑内容。'
        } catch (primaryError) {
          const reportHeaderLabel = reportOwnerName(project.form?.projectName, project.form?.constructionUnit)
          pdfArtifact.filePath = await convertMarkdownToPdf('经营方案与作业设计报告.md', content, pdfArtifact.fileName, dirname(docxArtifact.filePath), assetDir, reportHeaderLabel)
          pdfArtifact.note = `LibreOffice 不可用，已回退 Pandoc + XeLaTeX 生成 PDF：${primaryError instanceof Error ? primaryError.message : '转换服务未返回结果。'}`
        }
        pdfArtifact.status = 'READY'
      }
    } catch (error) {
      saveWarning = `正文已保存，但 DOCX 同步失败：${error instanceof Error ? error.message : '办公文件转换服务未返回结果。'}`
      docxArtifact.status = 'BLOCKED'
      docxArtifact.note = `${saveWarning} 请重新生成或配置 LibreOffice。`
      const pdfArtifact = artifacts.find((item) => item.key === 'DESIGN_PDF')
      if (pdfArtifact) {
        pdfArtifact.status = 'BLOCKED'
        pdfArtifact.note = saveWarning
      }
    }
  }

  const requiresCheck = current.status === 'READY_FOR_REVIEW' || current.status === 'BLOCKED'
  const status = requiresCheck ? 'NEEDS_CHECK' : current.status
  const pendingIssues = status === 'NEEDS_CHECK'
    ? [...new Set([...(current.pendingIssues || []).filter((item) => !item.startsWith('文书内容已修改')), '文书内容已修改，请重新执行一致性检查。', ...(saveWarning ? [saveWarning] : [])])]
    : current.pendingIssues || []
  const record = {
    ...current,
    status,
    artifacts,
    consistencyChecks: requiresCheck ? [] : current.consistencyChecks || [],
    pendingIssues,
    checkedAt: requiresCheck ? undefined : current.checkedAt,
    documentPreview: {
      artifactKey: 'DESIGN_MARKDOWN',
      title: current.documentPreview?.title || markdownArtifact.label || '经营方案与作业设计报告',
      content,
      savedAt: timestamp,
      savedBy: actor || '系统用户',
      ...(saveWarning ? { saveWarning } : {}),
    },
    updatedAt: timestamp,
  }
  db.prepare('UPDATE workflow_records SET status = ?, payload_json = ?, updated_at = ? WHERE id = ?')
    .run(record.status, json(record), timestamp, current.id)
  appendWorkflowAudit(project.id, 'deliverables', current.id, current.version, '保存文书预览内容', actor || '系统用户', project.version, saveWarning ? '已保存 Markdown 正文；办公文件同步失败，已标记为阻断。' : '已保存 Markdown 正文并同步更新 DOCX、PDF 成果文件。')
  return record
}

async function checkDeliverables(projectId, actor) {
  const project = getProject(projectId)
  let current = getWorkflowRecord(projectId, 'deliverables')
  const design = getWorkflowRecord(projectId, 'designDecision')
  const budget = getWorkflowRecord(projectId, 'budget')
  if (!project || !current) throw new HttpError(409, '请先生成成果包。', 'DELIVERABLE_DRAFT_REQUIRED')
  if (current.status !== 'SUBMITTED' && current.reportTemplateVersion !== REPORT_TEMPLATE_REQUIREMENTS.version) {
    const previousTemplateVersion = current.reportTemplateVersion || '未记录'
    const refreshed = await buildDeliverables(project, current)
    current = saveWorkflowRecord(project, 'deliverables', refreshed, actor, '自动升级成果模板', `报告模板由 ${previousTemplateVersion} 升级为 ${REPORT_TEMPLATE_REQUIREMENTS.version}，已重新生成成果文件。`)
  }
  const dataPackage = getPackage(projectId)
  const spatialArtifact = current.artifacts.find((artifact) => artifact.key === 'SPATIAL_GEOJSON')
  const officeKeys = ['DESIGN_DOCX', 'DESIGN_PDF', 'BUDGET_XLSX']
  const officeArtifacts = officeKeys.map((key) => current.artifacts.find((artifact) => artifact.key === key))
  const officeReadable = officeArtifacts.length === officeKeys.length && (await Promise.all(officeArtifacts.map(async (artifact) => {
    if (!artifact || artifact.status !== 'READY' || !artifact.filePath) return false
    try {
      await readFile(artifact.filePath)
      return true
    } catch {
      return false
    }
  }))).every(Boolean)
  const total = Number(budget?.total)
  const lineTotal = (budget?.lineItems || []).reduce((sum, item) => sum + Number(item.subtotal || 0), 0)
  const reportArtifact = current.artifacts.find((artifact) => artifact.key === 'DESIGN_PDF')
  let reportTemplateCheck
  if (!reportArtifact || reportArtifact.status !== 'READY' || !reportArtifact.filePath) {
    reportTemplateCheck = { key: 'report-template', label: '报告模板规范', status: 'BLOCKED', detail: '正式 PDF 尚未生成。', sourceMode: 'backend' }
  } else {
    try {
      const stdout = await extractPdfText(reportArtifact.filePath)
      const requiredText = ['目录', '前言', ...REPORT_CHAPTER_TITLES]
      const normalizedPdfText = stdout.replace(/[\s\u3000]+/gu, '')
      const hasAfforestationAppendix = normalizedPdfText.includes('附表3主要树种特征表')
      const requiredReportHeadings = [
        '附表1小班因子调查表',
        '附表2立地类型划分表',
        ...(hasAfforestationAppendix ? ['附表3主要树种特征表', '附表4项目绿化模式设计表', '附表5小班作业设计表', '附表6项目费用投资概算一览表'] : ['附表3小班作业设计表', '附表4项目费用投资概算一览表']),
      ]
      const forbiddenAppendixText = ['附录 A', '附录 B', '附录 C', '附录 D']
      const forbiddenText = ['已使用 LibreOffice Writer 提取文档文本', '经营方案与作业设计.md', '项目成果清单.json', '生成来源：森林质量提升项目管理产品服务端', 'ewpage', '![图']
      const missing = [
        ...requiredText.filter((item) => !stdout.includes(item)),
        ...requiredReportHeadings.filter((item) => !normalizedPdfText.includes(item.replace(/[\s\u3000]+/gu, ''))),
      ]
      const leaked = forbiddenText.filter((item) => stdout.includes(item))
      const appendixLeak = forbiddenAppendixText.filter((item) => stdout.includes(item))
      reportTemplateCheck = missing.length || leaked.length || appendixLeak.length
        ? { key: 'report-template', label: '报告模板规范', status: 'BLOCKED', detail: `模板检查未通过${missing.length ? `；缺少：${missing.join('、')}` : ''}${leaked.length ? `；发现内部过程信息：${leaked.join('、')}` : ''}${appendixLeak.length ? `；不应出现附录：${appendixLeak.join('、')}` : ''}`, sourceMode: 'backend' }
        : { key: 'report-template', label: '报告模板规范', status: 'PASS', detail: `已按 ${REPORT_TEMPLATE_REQUIREMENTS.version} 检查封面、目录、正文、图件、附表和客户交付边界；表格版心目标为 ${Math.round(REPORT_TEMPLATE_REQUIREMENTS.layout.tableMinWidthRatio * 100)}%。`, sourceMode: 'backend' }
    } catch (error) {
      reportTemplateCheck = { key: 'report-template', label: '报告模板规范', status: 'BLOCKED', detail: `无法读取正式 PDF：${error instanceof Error ? error.message : '文本检查服务未返回结果。'}`, sourceMode: 'backend' }
    }
  }
  const checks = [
    reportTemplateCheck,
    { key: 'data-package', label: '数据包版本', status: dataPackage.status === 'READY_FOR_DESIGN' ? 'PASS' : 'BLOCKED', detail: dataPackage.status === 'READY_FOR_DESIGN' ? `已绑定 ${dataPackage.id}。` : `当前状态为 ${dataPackage.status}。`, sourceMode: 'backend' },
    { key: 'upstream-version', label: '设计与概算版本', status: design?.status === 'CONFIRMED' && budget?.status === 'CONFIRMED' && current.decisionId === design.id && current.budgetId === budget.id && current.decisionVersion === design.version && current.budgetVersion === budget.version ? 'PASS' : 'BLOCKED', detail: '成果包引用已确认的设计和概算版本。', sourceMode: 'backend' },
    { key: 'budget-total', label: '概算数字一致性', status: Number.isFinite(total) && Math.abs(total - lineTotal) < 0.01 ? 'PASS' : 'BLOCKED', detail: Number.isFinite(total) && Math.abs(total - lineTotal) < 0.01 ? `概算总额 ${total.toFixed(2)} 与明细合计一致。` : '概算总额与明细合计不一致，不能提交评审。', sourceMode: 'backend' },
    { key: 'spatial-output', label: '空间成果文件', status: spatialArtifact?.status === 'READY' ? 'PASS' : 'BLOCKED', detail: spatialArtifact?.status === 'READY' ? '已生成 GeoJSON 空间成果。' : (spatialArtifact?.note || '未生成空间成果文件。'), sourceMode: 'backend' },
    { key: 'office-output', label: '办公成果文件', status: officeReadable ? 'PASS' : 'BLOCKED', detail: officeReadable ? 'DOCX、PDF 和 XLSX 文件均已生成并可读取。' : 'DOCX、PDF 或 XLSX 文件未生成或无法读取，不能提交评审。', sourceMode: 'backend' },
    { key: 'files', label: '成果文件可读取', status: (await Promise.all(current.artifacts.filter((artifact) => artifact.status === 'READY').map(async (artifact) => { try { await readFile(artifact.filePath); return true } catch { return false } }))).every(Boolean) ? 'PASS' : 'BLOCKED', detail: '已检查服务端成果文件路径。', sourceMode: 'backend' },
  ]
  const blocked = checks.filter((check) => check.status === 'BLOCKED')
  return saveWorkflowRecord(project, 'deliverables', { ...current, status: blocked.length ? 'BLOCKED' : 'READY_FOR_REVIEW', consistencyChecks: checks, pendingIssues: blocked.map((check) => `${check.label}：${check.detail}`), checkedAt: now() }, actor, '执行成果一致性检查', blocked.length ? `一致性检查发现 ${blocked.length} 个阻断项。` : '成果文件、版本引用和概算数字检查通过。')
}

async function submitDeliverables(projectId, actor) {
  const project = getProject(projectId)
  const current = getWorkflowRecord(projectId, 'deliverables')
  if (!project || !current || current.status !== 'READY_FOR_REVIEW') throw new HttpError(409, '成果一致性检查未通过，不能提交评审。', 'DELIVERABLE_SUBMIT_INVALID')
  const submitted = saveWorkflowRecord(project, 'deliverables', { ...current, status: 'SUBMITTED', submittedAt: now() }, actor, '提交成果评审', '成果包已通过服务端一致性检查，提交评审闭环。')
  if (!getWorkflowRecord(projectId, 'review')) ensureReviewDraft(project, submitted, actor)
  return submitted
}

async function exportDeliverablePackage(projectId) {
  const project = getProject(projectId)
  const deliverables = getWorkflowRecord(projectId, 'deliverables')
  if (!project || !deliverables) throw new HttpError(404, '成果包不存在。', 'DELIVERABLE_NOT_FOUND')
  if (!['READY_FOR_REVIEW', 'SUBMITTED'].includes(deliverables.status)) throw new HttpError(409, '成果包尚未完成生成和检查，不能导出。', 'DELIVERABLE_EXPORT_INVALID')
  const readyArtifacts = (deliverables.artifacts || []).filter((artifact) => artifact.status === 'READY' && !CLIENT_PACKAGE_EXCLUDED_KEYS.has(artifact.key) && artifact.filePath && artifact.fileName)
  if (!readyArtifacts.length) throw new HttpError(409, '当前成果包没有可导出的文件。', 'DELIVERABLE_ARTIFACT_NOT_READY')
  const outputDir = join(EXPORT_ROOT, projectId)
  await mkdir(outputDir, { recursive: true })
  const zipName = `${projectId}-成果交付包-v${deliverables.version}.zip`
  const zipPath = join(outputDir, zipName)
  if (!existsSync(zipPath)) {
    if (!executableConfigured(PYTHON_BIN) || !existsSync(DELIVERY_ZIP_SCRIPT)) throw new HttpError(503, '成果压缩服务未配置。', 'DELIVERABLE_ARCHIVE_UNAVAILABLE')
    await execFileAsync(PYTHON_BIN, [DELIVERY_ZIP_SCRIPT, zipPath, ...readyArtifacts.map((artifact) => artifact.filePath)], { timeout: DOCUMENT_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 })
  }
  return { filePath: zipPath, fileName: zipName }
}

async function exportExecutionState(projectId) {
  const project = getProject(projectId)
  const review = getWorkflowRecord(projectId, 'review')
  if (!project || !review || review.status !== 'APPROVED') throw new HttpError(409, '评审尚未签字，不能导出执行段。', 'EXECUTION_EXPORT_INVALID')
  const design = getWorkflowRecord(projectId, 'designDecision')
  const budget = getWorkflowRecord(projectId, 'budget')
  const deliverables = getWorkflowRecord(projectId, 'deliverables')
  const outputDir = join(EXPORT_ROOT, projectId)
  await mkdir(outputDir, { recursive: true })
  const fileName = `${projectId}-执行段初始状态.json`
  const filePath = join(outputDir, fileName)
  const state = { schemaVersion: 'FQ-EXECUTION-2026.09.20', exportedAt: now(), project: { id: project.id, version: project.version, form: project.form }, design: design ? { id: design.id, version: design.version, status: design.status, operationType: design.operationType, selectedCandidateId: design.selectedCandidateId } : undefined, budget: budget ? { id: budget.id, version: budget.version, status: budget.status, total: budget.total } : undefined, deliverables: deliverables ? { id: deliverables.id, version: deliverables.version, status: deliverables.status } : undefined, review: { id: review.id, version: review.version, status: review.status, signerName: review.signerName, approvedAt: review.approvedAt }, sourceMode: 'backend' }
  await writeFile(filePath, `${JSON.stringify(state, null, 2)}\n`)
  return { filePath, fileName }
}

function reviewChecklist(project, deliverables) {
  const dataPackage = getPackage(project.id)
  const design = getWorkflowRecord(project.id, 'designDecision')
  const budget = getWorkflowRecord(project.id, 'budget')
  const checkFromDeliverables = (key) => deliverables.consistencyChecks?.find((check) => check.key === key)
  const mapCheck = (key, label, status, detail) => ({ key, label, status, detail, sourceMode: 'backend' })
  const dataCheck = dataPackage.status === 'READY_FOR_DESIGN'
    ? mapCheck('data-package', '数据包版本已确认', 'PASS', `数据包 ${dataPackage.id} 已完成项目版本确认。`)
    : mapCheck('data-package', '数据包版本已确认', 'BLOCKED', `当前数据包状态为 ${dataPackage.status}。`)
  const designCheck = design?.status === 'CONFIRMED'
    ? mapCheck('design-confirmed', '设计决策已确认', 'PASS', `设计决策 ${design.id} v${design.version} 已确认。`)
    : mapCheck('design-confirmed', '设计决策已确认', 'BLOCKED', '设计决策尚未确认。')
  const budgetCheck = budget?.status === 'CONFIRMED'
    ? mapCheck('budget-confirmed', '概算已确认', 'PASS', `概算 ${budget.id} v${budget.version} 已确认。`)
    : mapCheck('budget-confirmed', '概算已确认', 'BLOCKED', '概算尚未确认。')
  const spatialCheck = checkFromDeliverables('spatial-output')
  const officeCheck = checkFromDeliverables('office-output')
  const filesCheck = checkFromDeliverables('files')
  return [
    dataCheck,
    designCheck,
    budgetCheck,
    mapCheck('spatial-output', '空间成果文件', spatialCheck?.status || 'BLOCKED', spatialCheck?.detail || '成果一致性检查尚未提供空间成果结果。'),
    mapCheck('office-output', '办公成果文件', officeCheck?.status || 'BLOCKED', officeCheck?.detail || '成果一致性检查尚未完成 DOCX/XLSX 文件检查。'),
    mapCheck('files', '成果文件可读取', filesCheck?.status || 'BLOCKED', filesCheck?.detail || '成果一致性检查尚未完成文件读取检查。'),
  ]
}

function buildReviewDraft(project, deliverables) {
  const checklist = reviewChecklist(project, deliverables)
  const issues = checklist.filter((check) => check.status === 'BLOCKED').map((check, index) => ({
    id: `${project.id}-review-issue-${index + 1}`,
    label: check.label,
    detail: check.detail,
    status: 'OPEN',
    sourceMode: 'backend',
  }))
  return {
    status: issues.length ? 'BLOCKED' : 'DRAFT',
    deliverableId: deliverables.id,
    deliverableVersion: deliverables.version,
    checklist,
    issues,
    comments: [],
  }
}

function ensureReviewDraft(project, deliverables, actor) {
  const current = getWorkflowRecord(project.id, 'review')
  if (current) return current
  return saveWorkflowRecord(project, 'review', buildReviewDraft(project, deliverables), actor, '建立评审记录', `已引用成果包 ${deliverables.id} v${deliverables.version} 建立评审记录。`)
}

async function initializeReview(projectId, actor) {
  const project = getProject(projectId)
  const deliverables = getWorkflowRecord(projectId, 'deliverables')
  if (!project || !deliverables) throw new HttpError(409, '请先生成成果包。', 'DELIVERABLE_DRAFT_REQUIRED')
  if (deliverables.status !== 'SUBMITTED') throw new HttpError(409, '成果包尚未提交评审，不能建立评审记录。', 'DELIVERABLE_NOT_SUBMITTED')
  return ensureReviewDraft(project, deliverables, actor)
}

async function openReview(projectId, reviewer) {
  const reviewerName = asString(reviewer)
  if (!reviewerName) throw new HttpError(422, '请填写评审人姓名。', 'ACTOR_REQUIRED')
  const project = getProject(projectId)
  const deliverables = getWorkflowRecord(projectId, 'deliverables')
  const current = getWorkflowRecord(projectId, 'review')
  if (!project || !deliverables || !current) throw new HttpError(409, '请先提交成果包并建立评审记录。', 'REVIEW_DRAFT_REQUIRED')
  if (deliverables.status !== 'SUBMITTED') throw new HttpError(409, '成果包尚未提交评审。', 'DELIVERABLE_NOT_SUBMITTED')
  if (current.status !== 'DRAFT') throw new HttpError(409, '当前评审状态不允许发起评审。', 'REVIEW_STATE_INVALID')
  const blocked = current.checklist.filter((check) => check.status === 'BLOCKED')
  if (blocked.length) throw new HttpError(409, `评审前置检查存在阻断项：${blocked.map((check) => check.label).join('、')}。`, 'REVIEW_CHECK_BLOCKED')
  return saveWorkflowRecord(project, 'review', { ...current, status: 'IN_REVIEW', reviewerName, openedAt: now() }, reviewerName, '发起评审', `评审人 ${reviewerName} 已发起成果评审。`)
}

async function returnReview(projectId, comment, reviewer) {
  const text = asString(comment)
  if (!text) throw new HttpError(422, '请填写退回意见。', 'REVIEW_COMMENT_REQUIRED')
  const project = getProject(projectId)
  const current = getWorkflowRecord(projectId, 'review')
  if (!project || !current || !['IN_REVIEW', 'MODIFYING'].includes(current.status)) throw new HttpError(409, '当前评审状态不允许退回修改。', 'REVIEW_STATE_INVALID')
  const reviewerName = asString(reviewer) || current.reviewerName
  if (!reviewerName) throw new HttpError(422, '请填写评审人姓名。', 'ACTOR_REQUIRED')
  const commentRecord = { id: `${project.id}-review-comment-${Date.now()}-${Math.random().toString(16).slice(2)}`, type: 'RETURN', text, actor: reviewerName, createdAt: now() }
  const issue = { id: `${project.id}-review-issue-${current.version + 1}`, label: '评审退回意见', detail: text, status: 'OPEN', sourceMode: 'backend' }
  return saveWorkflowRecord(project, 'review', { ...current, status: 'RETURNED', reviewerName, issues: [...(current.issues || []), issue], comments: [...(current.comments || []), commentRecord] }, reviewerName, '退回修改', `评审人 ${reviewerName} 提交退回意见：${text}`)
}

async function startModification(projectId, actor) {
  const project = getProject(projectId)
  const current = getWorkflowRecord(projectId, 'review')
  if (!project || !current || current.status !== 'RETURNED') throw new HttpError(409, '当前评审状态不允许进入修改处理。', 'REVIEW_STATE_INVALID')
  return saveWorkflowRecord(project, 'review', { ...current, status: 'MODIFYING' }, actor, '进入修改处理', '项目已进入评审意见修改处理。')
}

async function resolveReviewIssue(projectId, issueId, response, actor) {
  const text = asString(response)
  if (!text) throw new HttpError(422, '请填写意见处理结果和依据。', 'REVIEW_RESPONSE_REQUIRED')
  const project = getProject(projectId)
  const current = getWorkflowRecord(projectId, 'review')
  if (!project || !current || current.status !== 'MODIFYING') throw new HttpError(409, '当前评审状态不允许回应意见。', 'REVIEW_STATE_INVALID')
  const issue = current.issues.find((item) => item.id === issueId)
  if (!issue) throw new HttpError(404, '评审意见不存在。', 'REVIEW_ISSUE_NOT_FOUND')
  if (issue.status === 'RESOLVED') throw new HttpError(409, '该评审意见已经处理。', 'REVIEW_ISSUE_RESOLVED')
  const actorName = asString(actor) || '系统用户'
  const commentRecord = { id: `${project.id}-review-comment-${Date.now()}-${Math.random().toString(16).slice(2)}`, type: 'RESPONSE', text, actor: actorName, createdAt: now() }
  const issues = current.issues.map((item) => item.id === issueId ? { ...item, status: 'RESOLVED', response: text } : item)
  return saveWorkflowRecord(project, 'review', { ...current, issues, comments: [...(current.comments || []), commentRecord] }, actorName, '回应评审意见', `已回应评审意见：${issue.label}。`)
}

async function resubmitReview(projectId, actor) {
  const project = getProject(projectId)
  const current = getWorkflowRecord(projectId, 'review')
  if (!project || !current || current.status !== 'MODIFYING') throw new HttpError(409, '当前评审状态不允许重新提交。', 'REVIEW_STATE_INVALID')
  if (current.issues.some((issue) => issue.status !== 'RESOLVED')) throw new HttpError(409, '仍有未处理的评审意见，不能重新提交。', 'REVIEW_ISSUES_OPEN')
  const actorName = asString(actor) || '系统用户'
  const commentRecord = { id: `${project.id}-review-comment-${Date.now()}-${Math.random().toString(16).slice(2)}`, type: 'COMMENT', text: '已完成评审意见回应，重新提交评审。', actor: actorName, createdAt: now() }
  return saveWorkflowRecord(project, 'review', { ...current, status: 'IN_REVIEW', comments: [...(current.comments || []), commentRecord] }, actorName, '重新提交评审', '评审意见已全部回应，成果重新进入评审。')
}

async function approveReview(projectId, signer, signatureDataUrl) {
  const signerName = asString(signer)
  if (!signerName) throw new HttpError(422, '请填写持证负责人姓名。', 'ACTOR_REQUIRED')
  const project = getProject(projectId)
  const current = getWorkflowRecord(projectId, 'review')
  if (!project || !current || current.status !== 'IN_REVIEW') throw new HttpError(409, '当前评审状态不允许签字确认。', 'REVIEW_STATE_INVALID')
  if (current.issues.some((issue) => issue.status !== 'RESOLVED')) throw new HttpError(409, '仍有未关闭的评审意见，不能签字确认。', 'REVIEW_ISSUES_OPEN')
  if (current.checklist.some((check) => check.status !== 'PASS')) throw new HttpError(409, '评审自查项存在未通过项，不能签字确认。', 'REVIEW_CHECK_BLOCKED')
  const signature = asString(signatureDataUrl)
  const signaturePayload = signature.startsWith('data:image/png;base64,') && signature.length < 500000 ? { signatureDataUrl: signature } : {}
  return saveWorkflowRecord(project, 'review', { ...current, status: 'APPROVED', signerName, approvedAt: now(), ...signaturePayload }, signerName, '持证负责人签字', `持证负责人 ${signerName} 已确认评审结果。`)
}

function dateOnly(value) {
  const text = asString(value)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return undefined
  const date = new Date(`${text}T00:00:00.000Z`)
  return Number.isNaN(date.getTime()) ? undefined : date
}

function dateAtRatio(start, end, ratio) {
  const timestamp = start.getTime() + (end.getTime() - start.getTime()) * ratio
  return new Date(timestamp).toISOString().slice(0, 10)
}

function cycleRisk(id, title, detail, level, action) {
  return { id, title, detail, level, status: 'OPEN', impact: detail, action, sourceMode: 'backend' }
}

async function buildCycleBaseline(project) {
  const start = dateOnly(project.form.startDate)
  const end = dateOnly(project.form.endDate)
  if (!start || !end || end < start) throw new HttpError(422, '项目开始日期和结束日期需要使用有效的 YYYY-MM-DD 日期，且结束日期不能早于开始日期。', 'PROJECT_DATE_INVALID')
  const dataPackage = getPackage(project.id)
  const design = getWorkflowRecord(project.id, 'designDecision')
  const budget = getWorkflowRecord(project.id, 'budget')
  const deliverables = getWorkflowRecord(project.id, 'deliverables')
  const risks = []
  if (dataPackage.status !== 'READY_FOR_DESIGN') risks.push(cycleRisk(`${project.id}-risk-data`, '项目数据包尚未确认', `当前状态：${dataPackage.status}。`, 'HIGH', '完成必需资料上传、质量提示确认和数据包确认。'))
  if (design?.status !== 'CONFIRMED') risks.push(cycleRisk(`${project.id}-risk-design`, '设计决策尚未确认', '执行计划暂时没有已锁定的树种与作业参数。', 'HIGH', '完成设计决策候选和负责人确认。'))
  if (budget?.status !== 'CONFIRMED') risks.push(cycleRisk(`${project.id}-risk-budget`, '概算尚未确认', '投资控制基线尚未锁定。', 'MEDIUM', '补齐价格依据和六项费用拆分后确认概算。'))
  if (!deliverables || !['READY_FOR_REVIEW', 'SUBMITTED'].includes(deliverables.status)) risks.push(cycleRisk(`${project.id}-risk-deliverables`, '成果尚未通过一致性检查', '成果版本还不能作为完整交付基线。', 'MEDIUM', '生成成果包并完成服务端一致性检查。'))
  const owner = asString(project.form.constructionUnit) || '待指定'
  const stages = [
    ['project-archive', '项目建档与数据确认', 0.2, '完成项目底册、必需资料和数据包确认。'],
    ['design-budget', '设计决策与概算确认', 0.45, '锁定经营方向、作业参数和投资概算。'],
    ['deliverables-review', '成果交付与评审', 0.65, '完成成果文件、空间成果和评审准备。'],
    ['implementation-acceptance', '现场实施与验收', 1, '完成现场实施、证据补齐和项目验收。'],
  ]
  const milestones = stages.map(([key, name, ratio]) => ({ id: `${project.id}-milestone-${key}`, name, dueDate: dateAtRatio(start, end, ratio), owner, status: 'PENDING', sourceMode: 'backend' }))
  const tasks = stages.map(([key, name, , action]) => ({ id: `${project.id}-task-${key}`, name: action, phase: name, owner, dueDate: milestones.find((item) => item.id.endsWith(`-${key}`)).dueDate, status: 'TODO', sourceMode: 'backend' }))
  return {
    status: 'BASELINE_PENDING', baselineGoal: project.form.overallGoal, baselineStart: project.form.startDate, baselineEnd: project.form.endDate,
    milestones, tasks, risks, changes: [], acceptanceComplete: false,
    missingAcceptance: ['现场照片、定位和时间证据', '作业前后指标和验收意见'],
    dependencySnapshot: { dataPackage: { id: dataPackage.id, status: dataPackage.status }, design: design ? { id: design.id, version: design.version, status: design.status } : undefined, budget: budget ? { id: budget.id, version: budget.version, status: budget.status } : undefined, deliverables: deliverables ? { id: deliverables.id, version: deliverables.version, status: deliverables.status } : undefined },
  }
}

async function generateCycleBaseline(projectId, actor) {
  const project = getProject(projectId)
  if (!project) throw new HttpError(404, '项目档案不存在。', 'PROJECT_NOT_FOUND')
  const current = getWorkflowRecord(projectId, 'cycle')
  if (current && current.status !== 'DRAFT') throw new HttpError(409, '项目基线已经建立，后续调整需要登记变更。', 'CYCLE_BASELINE_LOCKED')
  const payload = await buildCycleBaseline(project)
  return saveWorkflowRecord(project, 'cycle', payload, actor, '建立项目基线', `依据项目日期、目标和当前上游版本建立 ${payload.milestones.length} 个里程碑。`)
}

async function confirmCycleBaseline(projectId, actor) {
  const confirmer = asString(actor)
  if (!confirmer) throw new HttpError(422, '请填写基线确认人姓名。', 'ACTOR_REQUIRED')
  const project = getProject(projectId)
  const current = getWorkflowRecord(projectId, 'cycle')
  if (!project || !current || current.status !== 'BASELINE_PENDING') throw new HttpError(409, '当前项目基线不处于待确认状态。', 'CYCLE_BASELINE_CONFIRMATION_INVALID')
  return saveWorkflowRecord(project, 'cycle', { ...current, status: 'BASELINED', confirmedBy: confirmer, confirmedAt: now() }, confirmer, '确认项目基线', `项目经理 ${confirmer} 已确认项目基线、里程碑和任务。`)
}

async function completeCycleMilestone(projectId, actor) {
  const project = getProject(projectId)
  const current = getWorkflowRecord(projectId, 'cycle')
  if (!project || !current) throw new HttpError(409, '请先建立项目基线。', 'CYCLE_BASELINE_REQUIRED')
  if (current.status === 'COMPLETED') throw new HttpError(409, '项目已经完成，不能继续更新里程碑。', 'CYCLE_COMPLETED')
  if (!['BASELINED', 'IN_PROGRESS', 'PENDING_ACCEPTANCE'].includes(current.status)) throw new HttpError(409, '项目基线尚未确认，不能推进里程碑。', 'CYCLE_BASELINE_NOT_CONFIRMED')
  const index = current.milestones.findIndex((item) => item.status !== 'DONE')
  if (index < 0) throw new HttpError(409, '所有里程碑已完成，请先确认验收材料。', 'CYCLE_ACCEPTANCE_REQUIRED')
  const milestone = current.milestones[index]
  const milestones = current.milestones.map((item, itemIndex) => itemIndex === index ? { ...item, status: 'DONE' } : item)
  const tasks = current.tasks.map((task) => task.phase === milestone.name ? { ...task, status: 'DONE' } : task)
  const allCompleted = milestones.every((item) => item.status === 'DONE')
  return saveWorkflowRecord(project, 'cycle', { ...current, status: allCompleted ? 'PENDING_ACCEPTANCE' : 'IN_PROGRESS', milestones, tasks }, actor, '完成里程碑', `已完成里程碑：${milestone.name}。`)
}

async function addCycleChange(projectId, summary, impact, actor) {
  const project = getProject(projectId)
  const current = getWorkflowRecord(projectId, 'cycle')
  const text = asString(summary)
  if (!project || !current) throw new HttpError(409, '请先建立项目基线。', 'CYCLE_BASELINE_REQUIRED')
  if (!text) throw new HttpError(422, '请填写变更内容。', 'CYCLE_CHANGE_REQUIRED')
  const change = { id: `${project.id}-change-${current.version + 1}`, summary: text, impact: asString(impact) || '待评估影响', requester: asString(actor) || '系统用户', createdAt: now(), status: 'PENDING', sourceMode: 'backend' }
  return saveWorkflowRecord(project, 'cycle', { ...current, changes: [...current.changes, change] }, actor, '登记项目变更', `已登记项目变更：${text}。`)
}

async function confirmCycleChange(projectId, changeId, actor) {
  const confirmer = asString(actor)
  if (!confirmer) throw new HttpError(422, '请填写变更确认人姓名。', 'ACTOR_REQUIRED')
  const project = getProject(projectId)
  const current = getWorkflowRecord(projectId, 'cycle')
  if (!project || !current) throw new HttpError(409, '请先建立项目基线。', 'CYCLE_BASELINE_REQUIRED')
  const target = current.changes.find((item) => item.id === asString(changeId))
  if (!target) throw new HttpError(404, '项目变更不存在。', 'CYCLE_CHANGE_NOT_FOUND')
  if (target.status !== 'PENDING') throw new HttpError(409, '该项目变更已经确认。', 'CYCLE_CHANGE_ALREADY_CONFIRMED')
  const changes = current.changes.map((item) => item.id === target.id ? { ...item, status: 'CONFIRMED', confirmedBy: confirmer, confirmedAt: now() } : item)
  return saveWorkflowRecord(project, 'cycle', { ...current, changes }, confirmer, '确认项目变更', `变更 ${target.summary} 已由 ${confirmer} 确认。`)
}

async function markCycleAcceptance(projectId, actor) {
  const project = getProject(projectId)
  const current = getWorkflowRecord(projectId, 'cycle')
  if (!project || !current) throw new HttpError(409, '请先建立项目基线。', 'CYCLE_BASELINE_REQUIRED')
  if (current.status === 'COMPLETED') throw new HttpError(409, '项目已经归档，不能重复确认验收材料。', 'CYCLE_COMPLETED')
  return saveWorkflowRecord(project, 'cycle', { ...current, acceptanceComplete: true, missingAcceptance: [], status: current.milestones.every((item) => item.status === 'DONE') ? 'PENDING_ACCEPTANCE' : current.status, acceptanceMarkedAt: now(), acceptanceMarkedBy: asString(actor) || '系统用户' }, actor, '确认验收材料', '项目全周期页面已记录验收材料齐全声明，等待完成所有里程碑后归档。')
}

async function completeCycle(projectId, actor) {
  const project = getProject(projectId)
  const current = getWorkflowRecord(projectId, 'cycle')
  if (!project || !current) throw new HttpError(409, '请先建立项目基线。', 'CYCLE_BASELINE_REQUIRED')
  if (!current.milestones.every((item) => item.status === 'DONE')) throw new HttpError(409, '仍有未完成里程碑，不能完成项目。', 'CYCLE_MILESTONE_INCOMPLETE')
  if (!current.acceptanceComplete) throw new HttpError(409, '验收材料尚未确认齐全，不能完成项目。', 'CYCLE_ACCEPTANCE_INCOMPLETE')
  if (current.changes.some((item) => item.status !== 'CONFIRMED')) throw new HttpError(409, '存在待确认的项目变更，不能完成项目。', 'CYCLE_CHANGE_PENDING')
  return saveWorkflowRecord(project, 'cycle', { ...current, status: 'COMPLETED', completedAt: now(), completedBy: asString(actor) || '系统用户' }, actor, '完成项目', '项目里程碑、验收材料和变更状态均已满足完成条件。')
}

async function buildSupervisionPlan(project) {
  const design = getWorkflowRecord(project.id, 'designDecision')
  if (!design || design.status !== 'CONFIRMED') throw new HttpError(409, '设计决策尚未确认，不能建立现场检查计划。', 'DESIGN_NOT_CONFIRMED')
  const vector = await readUploadedDataset(project.id, 'SMALL_CLASS_VECTOR')
  if (!vector) throw new HttpError(409, '缺少小班矢量原文件，不能建立现场检查计划。', 'SMALL_CLASS_VECTOR_REQUIRED')
  const rows = vector.rows || normalizedSmallClassRows(vector.buffer)
  const diagnosis = getWorkflowRecord(project.id, 'diagnosis')
  const diagnosedIds = diagnosis?.status === 'TRANSFERRED' && diagnosis.selectedSmallClassIds?.length ? diagnosis.selectedSmallClassIds : []
  const plotIds = diagnosedIds.length ? diagnosedIds : rows.map((row) => asString(row.smallClassId)).filter(Boolean)
  if (!plotIds.length) throw new HttpError(422, '小班矢量没有可检查的小班编号。', 'SUPERVISION_PLOT_REQUIRED')
  return {
    status: 'PLAN_READY', designVersion: design.version, plannedSmallClassIds: plotIds, operationType: design.operationType,
    inspectionItems: [
      { key: 'photo', label: '现场照片', required: true, status: 'PENDING', sourceMode: 'backend' },
      { key: 'location', label: '定位信息', required: true, status: 'PENDING', sourceMode: 'backend' },
      { key: 'timestamp', label: '检查日期', required: true, status: 'PENDING', sourceMode: 'backend' },
      { key: 'metrics', label: '作业前后指标', required: true, status: 'PENDING', sourceMode: 'backend' },
      { key: 'design-match', label: '设计一致性判断', required: true, status: 'PENDING', sourceMode: 'backend' },
    ],
    rectifications: [], effectSummary: '等待现场证据和作业前后指标。', evidenceFiles: [], missingEvidence: ['现场照片', '定位信息', '检查日期', '作业前后指标', '设计一致性判断'],
  }
}

async function createSupervisionPlan(projectId, actor) {
  const project = getProject(projectId)
  if (!project) throw new HttpError(404, '项目档案不存在。', 'PROJECT_NOT_FOUND')
  const current = getWorkflowRecord(projectId, 'supervision')
  if (current && current.status !== 'DRAFT') throw new HttpError(409, '现场检查计划已经建立，当前版本不能覆盖。', 'SUPERVISION_PLAN_LOCKED')
  const payload = await buildSupervisionPlan(project)
  return saveWorkflowRecord(project, 'supervision', payload, actor, '建立检查计划', `已绑定设计 v${payload.designVersion} 和 ${payload.plannedSmallClassIds.length} 个真实小班编号。`)
}

async function uploadSupervisionEvidence(req, projectId, actor) {
  const project = getProject(projectId)
  const current = getWorkflowRecord(projectId, 'supervision')
  if (!project || !current) throw new HttpError(409, '请先建立现场检查计划。', 'SUPERVISION_PLAN_REQUIRED')
  if (!['PLAN_READY', 'EVIDENCE_PENDING'].includes(current.status)) throw new HttpError(409, '当前监管状态不允许补充现场证据。', 'SUPERVISION_EVIDENCE_STATE_INVALID')
  const body = await readBody(req)
  const parts = parseMultipart(body, req.headers['content-type'] || '')
  const files = parts.filter((part) => part.fileName && part.buffer.length)
  if (!files.length) throw new HttpError(400, '请选择至少一份现场照片或证据文件。', 'EVIDENCE_FILE_REQUIRED')
  const evidenceDir = join(UPLOAD_ROOT, projectId, 'supervision')
  await mkdir(evidenceDir, { recursive: true })
  const uploaded = []
  for (const [index, file] of files.entries()) {
    const fileName = safeFileName(file.fileName)
    const id = `${projectId}-evidence-${Date.now()}-${index}`
    const storedPath = join(evidenceDir, `${id}-${fileName}`)
    await writeFile(storedPath, file.buffer, { flag: 'wx' })
    uploaded.push({ id, fileName, mimeType: file.contentType, fileSize: file.buffer.length, storedPath, uploadedAt: now(), sourceMode: 'backend' })
  }
  const evidenceFiles = [...(current.evidenceFiles || []), ...uploaded]
  const record = saveWorkflowRecord(project, 'supervision', { ...current, evidenceFiles }, actor, '上传现场证据', `已保存 ${uploaded.length} 份现场证据文件。`)
  return { record, files: uploaded.map(({ storedPath, ...file }) => ({ ...file, sourceMode: 'backend' })) }
}

async function submitSupervisionInspection(projectId, input, actor) {
  const project = getProject(projectId)
  const current = getWorkflowRecord(projectId, 'supervision')
  const design = getWorkflowRecord(projectId, 'designDecision')
  if (!project || !current) throw new HttpError(409, '请先建立现场检查计划。', 'SUPERVISION_PLAN_REQUIRED')
  if (!design || design.status !== 'CONFIRMED' || current.designVersion !== design.version) throw new HttpError(409, '现场记录引用的设计版本已失效，请重新建立检查计划。', 'SUPERVISION_DESIGN_VERSION_INVALID')
  if (!['PLAN_READY', 'EVIDENCE_PENDING'].includes(current.status)) throw new HttpError(409, '当前状态不允许提交现场记录。', 'SUPERVISION_INSPECTION_STATE_INVALID')
  const smallClassId = asString(input.smallClassId)
  const inspectionDate = asString(input.inspectionDate)
  const location = asString(input.location)
  const beforeClosure = numericValue(input.beforeClosure)
  const afterClosure = numericValue(input.afterClosure)
  const beforeTreeCount = numericValue(input.beforeTreeCount)
  const afterTreeCount = numericValue(input.afterTreeCount)
  const photoFileIds = Array.isArray(input.photoFileIds) ? input.photoFileIds.map(asString).filter(Boolean) : []
  const missingEvidence = []
  if (!current.plannedSmallClassIds.includes(smallClassId)) missingEvidence.push('有效的小班编号')
  if (!dateOnly(inspectionDate)) missingEvidence.push('检查日期')
  if (!location) missingEvidence.push('定位信息')
  if (!photoFileIds.length || !photoFileIds.every((id) => (current.evidenceFiles || []).some((file) => file.id === id))) missingEvidence.push('现场照片')
  if (beforeClosure == null || afterClosure == null || beforeClosure < 0 || beforeClosure > 1 || afterClosure < 0 || afterClosure > 1 || beforeTreeCount == null || beforeTreeCount < 0 || afterTreeCount == null || afterTreeCount < 0) missingEvidence.push('作业前后指标')
  const designMatch = input.designMatch === true || input.designMatch === 'MATCHED'
  if (!['MATCHED', 'MISMATCHED'].includes(input.designMatch)) missingEvidence.push('设计一致性判断')
  const photos = (current.evidenceFiles || []).filter((file) => photoFileIds.includes(file.id)).map((file) => file.fileName)
  const inspection = {
    smallClassId, inspectionDate, location, photos, evidenceStatus: missingEvidence.length ? 'INCOMPLETE' : 'COMPLETE', designMatch: designMatch ? 'MATCHED' : 'MISMATCHED',
    beforeClosure: beforeClosure == null ? '待补充' : beforeClosure.toFixed(2), afterClosure: afterClosure == null ? '待补充' : afterClosure.toFixed(2), beforeTreeCount: beforeTreeCount == null ? '待补充' : String(beforeTreeCount), afterTreeCount: afterTreeCount == null ? '待补充' : String(afterTreeCount), sourceMode: 'backend',
  }
  const rectifications = designMatch ? [] : [{ id: `${project.id}-rectification-${current.version + 1}`, title: '现场措施与设计基线不一致', owner: asString(input.rectificationOwner) || '待指定', deadline: asString(input.rectificationDeadline) || project.form.endDate, status: 'OPEN', sourceMode: 'backend' }]
  const status = missingEvidence.length ? 'EVIDENCE_PENDING' : designMatch ? 'READY_FOR_ACCEPTANCE' : 'RECTIFICATION'
  return saveWorkflowRecord(project, 'supervision', { ...current, status, inspection, missingEvidence, rectifications, effectSummary: missingEvidence.length ? `证据待补充：${missingEvidence.join('、')}。` : designMatch ? '现场证据和作业前后指标已接收，等待验收。' : '已根据设计偏差生成整改项，完成整改复检后才能验收。' }, actor, '提交现场检查记录', missingEvidence.length ? `现场记录缺少：${missingEvidence.join('、')}。` : designMatch ? '现场证据完整且与设计基线一致。' : '现场记录与设计基线存在偏差，已生成整改项。')
}

async function completeSupervisionRectification(projectId, actor) {
  const project = getProject(projectId)
  const current = getWorkflowRecord(projectId, 'supervision')
  if (!project || !current || current.status !== 'RECTIFICATION') throw new HttpError(409, '当前没有待复检的整改记录。', 'SUPERVISION_RECTIFICATION_INVALID')
  const rectifications = current.rectifications.map((item) => ({ ...item, status: 'COMPLETED', recheckNote: '已完成整改复检。', recheckedAt: now() }))
  return saveWorkflowRecord(project, 'supervision', { ...current, status: 'READY_FOR_ACCEPTANCE', rectifications, effectSummary: '整改项已完成复检，现场证据和作业前后指标待验收。' }, actor, '完成整改复检', '全部整改项已标记完成并通过复检。')
}

async function submitSupervisionEvaluation(projectId, actor) {
  const confirmer = asString(actor)
  if (!confirmer) throw new HttpError(422, '请填写验收负责人姓名。', 'ACTOR_REQUIRED')
  const project = getProject(projectId)
  const current = getWorkflowRecord(projectId, 'supervision')
  if (!project || !current || current.status !== 'READY_FOR_ACCEPTANCE' || !current.inspection || current.inspection.evidenceStatus !== 'COMPLETE' || current.rectifications.some((item) => item.status !== 'COMPLETED')) throw new HttpError(409, '现场证据、整改复检或现场记录尚未满足验收条件。', 'SUPERVISION_ACCEPTANCE_BLOCKED')
  const inspection = current.inspection
  const conclusion = `小班 ${inspection.smallClassId}：作业前郁闭度 ${inspection.beforeClosure}，作业后 ${inspection.afterClosure}；作业前株数 ${inspection.beforeTreeCount}，作业后 ${inspection.afterTreeCount}。`
  return saveWorkflowRecord(project, 'supervision', { ...current, status: 'ACCEPTED', effectSummary: conclusion, acceptedBy: confirmer, acceptedAt: now() }, confirmer, '提交成效评估', `验收负责人 ${confirmer} 已确认现场证据和作业前后指标。`)
}

function demCoverageForPackage(dataPackage) {
  const dataset = dataPackage.datasets.find((item) => item.type === 'DEM')
  if (!dataset?.fileName) return 'NONE'
  const detail = `${dataset.qualityReport?.featureCount || ''} ${dataset.notes?.join(' ') || ''}`
  const percent = Number(detail.match(/(\d+(?:\.\d+)?)\s*%/)?.[1])
  if (Number.isFinite(percent)) return percent >= 100 ? 'COMPLETE' : 'PARTIAL'
  return 'PARTIAL'
}

function diagnosisPlotFromRow(project, row, demCoverage, surveyAvailable) {
  const areaValue = numericValue(row.area)
  const closureValue = numericValue(row.closure)
  const slopeValue = numericValue(row.slope)
  const missingFields = ['smallClassId', 'area', 'landType', 'forestType', 'closure', 'ageGroup', 'slope'].filter((field) => !asString(row[field]))
  const areaInvalid = areaValue == null || areaValue <= 0
  const closureInvalid = closureValue == null || closureValue < 0 || closureValue > 1
  const slopeInvalid = slopeValue == null || slopeValue < 0 || slopeValue > 90
  const pestAssessment = assessPineWiltZone(row, project)
  const zoneStatus = pestAssessment.status
  const speciesKnown = Boolean(asString(row.speciesComposition) || asString(row.dominantSpecies) || asString(row.dominantSpeciesCode))
  const pestRule = zoneStatus === 'PRESENT' && hasPineSpecies(row)
  const pestInfoNeedsReview = (zoneStatus === 'PRESENT' && !speciesKnown) || (hasPineSpecies(row) && zoneStatus === 'UNKNOWN') || pestAssessment.conflict
  const issues = []
  const tags = []
  const fieldReviewPrompts = []
  const ruleDefaults = []
  const ruleRefs = []
  if (missingFields.length) {
    ruleRefs.push('small-class-required-fields')
    tags.push('缺字段')
    issues.push(`缺少字段：${missingFields.join('、')}。`)
    fieldReviewPrompts.push('补充缺失字段，或由技术人员确认规则默认值。')
  }
  if (areaInvalid) {
    ruleRefs.push('small-class-area-positive')
    tags.push('面积异常')
    issues.push('面积必须为大于 0 的数值，当前记录不能直接进入工程量计算。')
    fieldReviewPrompts.push('复核小班面积及面积单位。')
  }
  if (closureInvalid) {
    ruleRefs.push('small-class-closure-range')
    tags.push('郁闭度异常')
    issues.push('郁闭度应在 0—1 范围内，当前记录需要现场或资料复核。')
    fieldReviewPrompts.push('复核郁闭度取值和调查方法。')
  }
  if (slopeInvalid) {
    ruleRefs.push('small-class-slope-range')
    tags.push('坡度异常')
    issues.push('坡度应在 0—90 度范围内，当前记录不能直接用于作业难度判断。')
    fieldReviewPrompts.push('复核坡度字段和单位，等待 GIS 任务结果。')
  } else if (slopeValue > 25) {
    ruleRefs.push('small-class-slope-range')
    tags.push('坡度较大')
    issues.push(`已读取坡度 ${slopeValue.toFixed(1)}°，作业组织需要增加安全和运输约束。`)
    fieldReviewPrompts.push('结合 GIS 坡度统计和现场条件确认作业方式。')
  }
  if (pestRule) {
    ruleRefs.push('pest-host-constraint')
    tags.push('疫区松林')
    issues.push(`${pestAssessment.source} 树种识别依据：${asString(row.speciesComposition) || asString(row.dominantSpecies) || asString(row.dominantSpeciesCode)}；须优先核定疫木处置或改培路径。`)
    fieldReviewPrompts.push('确认疫木处置范围、方式和现场检疫要求。')
  }
  if (pestInfoNeedsReview) {
    ruleRefs.push('pest-host-constraint')
    tags.push('有害生物信息待核实')
    issues.push(`${pestAssessment.source} 请核实县级公告状态、小班疫区字段及树种依据。`)
    fieldReviewPrompts.push('核实该小班的疫区状态、公告依据和树种信息。')
  }
  if (demCoverage === 'PARTIAL') {
    ruleRefs.push('dem-spatial-input')
    tags.push('DEM 部分覆盖')
    issues.push('已提供的 DEM 未完整覆盖项目范围；地形分析结果供参考，必要时可补充数据。')
    fieldReviewPrompts.push('结合小班已有地形字段复核立地条件。')
  }
  if (!surveyAvailable) {
    ruleRefs.push('survey-missing-no-fabrication')
    tags.push('无每木调查')
    issues.push('未接收每木调查成果，不生成株数、蓄积或健康度数值。')
    ruleDefaults.push('每木调查缺失：规则结果仅供问题筛选，需现场复核。')
  }
  const severity = pestRule || areaInvalid || closureInvalid || slopeInvalid ? 'HIGH' : missingFields.length || pestInfoNeedsReview || demCoverage === 'PARTIAL' || slopeValue > 25 ? 'MEDIUM' : 'LOW'
  const recommendation = pestRule
    ? '暂停常规抚育方案，先完成疫木处置与改培路径确认。'
    : areaInvalid || closureInvalid || slopeInvalid || missingFields.length
      ? '先补齐或复核异常字段，再决定抚育、补植或改培措施。'
      : pestInfoNeedsReview
        ? '核实有害生物区与松类树种信息后，再确定相关小班作业措施。'
      : '按当前规则进入现场复核，确认林分结构和作业条件后再下达措施。'
  return {
    id: `${project.id}-diagnosis-${asString(row.smallClassId) || 'unidentified'}`,
    smallClassId: asString(row.smallClassId) || '待补充编号',
    area: areaInvalid ? '待复核' : `${areaValue.toFixed(2)} ha`,
    closure: closureInvalid ? '待复核' : closureValue.toFixed(2),
    health: issues.length ? '需现场复核' : '规则条件通过，待现场复核',
    severity, tags: tags.length ? tags : ['未命中当前规则'], issues: issues.length ? issues : ['当前已接入字段未命中阻断规则。'], recommendation, ruleRefs: [...new Set(ruleRefs)],
    evidenceNote: `规则版本 ${DESIGN_RULE_VERSION}；${surveyAvailable ? '已接收调查成果。' : '未接收每木调查，未生成调查指标。'}`,
    sourceMode: 'backend', demCoverage, individualTreeSurvey: surveyAvailable ? 'AVAILABLE' : 'NOT_AVAILABLE', missingFields, areaAnomaly: areaInvalid ? '面积无效' : undefined, closureAnomaly: closureInvalid ? '郁闭度无效' : undefined, fieldReviewPrompts, ruleDefaults,
  }
}

async function buildDiagnosis(project) {
  const dataPackage = getPackage(project.id)
  const ruleCatalog = getRuleCatalog()
  if (!ruleCatalog) throw new HttpError(500, '服务端规则目录未初始化，无法生成小班诊断。', 'RULE_CATALOG_NOT_READY')
  if (dataPackage.status !== 'READY_FOR_DESIGN') throw new HttpError(409, '数据包尚未确认，完成资料上传和质量确认后才能执行小班诊断。', 'DATA_PACKAGE_NOT_READY', { status: dataPackage.status })
  const vector = await readUploadedDataset(project.id, 'SMALL_CLASS_VECTOR')
  if (!vector) throw new HttpError(409, '缺少小班矢量原文件，无法执行小班诊断。', 'SMALL_CLASS_VECTOR_REQUIRED')
  const rows = vector.rows || normalizedSmallClassRows(vector.buffer)
  if (!rows.length) throw new HttpError(422, '小班矢量没有可诊断的记录。', 'SMALL_CLASS_VECTOR_EMPTY')
  const surveyAvailable = Boolean(dataPackage.datasets.find((item) => item.type === 'SURVEY')?.fileName)
  const demCoverage = demCoverageForPackage(dataPackage)
  const plots = rows.map((row) => diagnosisPlotFromRow(project, row, demCoverage, surveyAvailable))
  const taskBook = dataPackage.datasets.find((item) => item.type === 'TASK_BOOK')
  const taskBookScope = taskBook?.metadata?.scope || taskBook?.qualityReport?.scope
  return {
    status: 'DRAFT', dataPackageId: dataPackage.id, ruleCatalogId: ruleCatalog.id, ruleVersion: ruleCatalog.version,
    ruleRefs: ['data-package-confirmed', ...new Set(plots.flatMap((plot) => plot.ruleRefs || []))],
    plots,
    scopeExpectation: {
      designSmallClassCount: rows.length,
      sourceDocumentSmallClassCount: taskBookScope?.expectedSmallClassCount,
      sourceDocumentAreaMu: taskBookScope?.plannedAreaMu,
      source: taskBookScope?.source || '小班矢量与任务书核对结果',
    },
    selectedSmallClassIds: plots.map((plot) => plot.smallClassId),
  }
}

async function generateDiagnosis(projectId, actor) {
  const project = getProject(projectId)
  if (!project) throw new HttpError(404, '项目档案不存在。', 'PROJECT_NOT_FOUND')
  const current = getWorkflowRecord(projectId, 'diagnosis')
  if (current?.status === 'CONFIRMED' || current?.status === 'TRANSFERRED') throw new HttpError(409, '诊断已经确认，当前版本不能覆盖生成。', 'DIAGNOSIS_VERSION_LOCKED')
  const payload = await buildDiagnosis(project)
  return saveWorkflowRecord(project, 'diagnosis', payload, actor, '生成小班诊断', `按 ${DESIGN_RULE_VERSION} 读取已确认小班资料和 DEM 状态生成诊断结果。`)
}

async function confirmDiagnosis(projectId, actor, requestedSmallClassIds) {
  const confirmer = asString(actor)
  if (!confirmer) throw new HttpError(422, '请填写诊断负责人姓名。', 'ACTOR_REQUIRED')
  const project = getProject(projectId)
  const current = getWorkflowRecord(projectId, 'diagnosis')
  if (!project || !current || current.status !== 'DRAFT') throw new HttpError(409, '当前诊断不处于待确认状态。', 'DIAGNOSIS_CONFIRMATION_INVALID')
  const plotIds = new Set((current.plots || []).map((plot) => asString(plot.smallClassId)).filter(Boolean))
  const expectedCount = Number(current.scopeExpectation?.designSmallClassCount)
  const requested = Array.isArray(requestedSmallClassIds) ? [...new Set(requestedSmallClassIds.map(asString).filter(Boolean))] : []
  const selectedSmallClassIds = requested.length ? requested : expectedCount > 0 ? [] : [...plotIds]
  const unknownIds = selectedSmallClassIds.filter((id) => !plotIds.has(id))
  if (unknownIds.length) throw new HttpError(422, `所选小班编号不在当前矢量中：${unknownIds.join('、')}。`, 'DIAGNOSIS_SCOPE_INVALID')
  if (!selectedSmallClassIds.length) throw new HttpError(422, '请先从诊断清单勾选本次作业设计纳入的小班。', 'DIAGNOSIS_SCOPE_REQUIRED')
  if (expectedCount > 0 && selectedSmallClassIds.length !== expectedCount) {
    throw new HttpError(422, `当前项目设计范围为 ${expectedCount} 个小班，当前已选 ${selectedSmallClassIds.length} 个。请完成正式范围核对后再确认。`, 'DIAGNOSIS_SCOPE_COUNT_MISMATCH', { expectedCount, selectedCount: selectedSmallClassIds.length })
  }
  const scopeConfirmation = expectedCount > 0
    ? { confirmed: true, expectedCount, selectedCount: selectedSmallClassIds.length, confirmedBy: confirmer, confirmedAt: now(), source: '按安义.zip真实矢量核对确认' }
    : undefined
  return saveWorkflowRecord(project, 'diagnosis', { ...current, status: 'CONFIRMED', selectedSmallClassIds, scopeConfirmation, confirmedBy: confirmer, confirmedAt: now() }, confirmer, '确认诊断结论', `诊断负责人 ${confirmer} 已确认 ${selectedSmallClassIds.length} 个小班进入作业设计。`)
}

async function transferDiagnosis(projectId, actor) {
  const project = getProject(projectId)
  const current = getWorkflowRecord(projectId, 'diagnosis')
  if (!project || !current || current.status !== 'CONFIRMED') throw new HttpError(409, '请先确认诊断结论，再转入设计。', 'DIAGNOSIS_NOT_CONFIRMED')
  const transferredAt = now()
  const expectedCount = Number(current.scopeExpectation?.designSmallClassCount)
  const selectedSmallClassIds = current.selectedSmallClassIds?.length ? current.selectedSmallClassIds : expectedCount > 0 ? [] : current.plots.map((plot) => plot.smallClassId)
  if (expectedCount > 0 && selectedSmallClassIds.length !== expectedCount) throw new HttpError(409, `当前设计范围为 ${expectedCount} 个小班，请先确认正式设计范围。`, 'DIAGNOSIS_SCOPE_REQUIRED')
  return saveWorkflowRecord(project, 'diagnosis', {
    ...current,
    status: 'TRANSFERRED',
    selectedSmallClassIds,
    designTransfer: {
      diagnosisId: current.id,
      diagnosisVersion: current.version,
      smallClassIds: selectedSmallClassIds,
      confirmedBy: current.confirmedBy || actor || '系统用户',
      confirmedAt: current.confirmedAt || transferredAt,
      transferredAt,
      sourceMode: 'backend',
    },
    transferredAt,
  }, actor, '转入设计', `已将诊断 v${current.version} 的 ${selectedSmallClassIds.length} 个小班结果转入设计上下文。`)
}

function boundedModelText(value, maxLength = 1200) {
  return asString(value).slice(0, maxLength)
}

function normalizeDiagnosisModelReview(result, plotIds) {
  const summary = boundedModelText(result.summary, 2000)
  if (!summary) throw new HttpError(502, '模型复核缺少 summary，未保存模型结果。', 'MODEL_RESPONSE_INVALID')
  const knownIds = new Set(plotIds)
  const normalizeRows = (value, fields) => {
    if (value == null) return []
    if (!Array.isArray(value)) throw new HttpError(502, '模型复核列表格式错误，未保存模型结果。', 'MODEL_RESPONSE_INVALID')
    return value.map((item) => {
      if (!item || typeof item !== 'object' || !knownIds.has(asString(item.smallClassId))) throw new HttpError(502, '模型复核引用了不存在的小班编号，未保存模型结果。', 'MODEL_RESPONSE_INVALID')
      return Object.fromEntries(fields.map((field) => [field, field === 'fields' ? (Array.isArray(item[field]) ? item[field].map((value) => boundedModelText(value, 120)).filter(Boolean).slice(0, 10) : []) : boundedModelText(item[field])]))
    })
  }
  const risks = normalizeRows(result.risks, ['smallClassId', 'severity', 'note']).map((item) => {
    if (!['HIGH', 'MEDIUM', 'LOW'].includes(item.severity)) throw new HttpError(502, '模型复核返回了非法风险等级，未保存模型结果。', 'MODEL_RESPONSE_INVALID')
    return item
  })
  return {
    summary,
    priorityActions: normalizeRows(result.priorityActions, ['smallClassId', 'action', 'reason']),
    fieldFollowUps: normalizeRows(result.fieldFollowUps, ['smallClassId', 'fields', 'question']),
    risks,
  }
}

async function runDiagnosisModelReview(projectId, actor) {
  const project = getProject(projectId)
  const diagnosis = getWorkflowRecord(projectId, 'diagnosis')
  if (!project || !diagnosis) throw new HttpError(409, '请先生成服务端诊断结果，再执行模型复核。', 'DIAGNOSIS_REQUIRED')
  if (!['DRAFT', 'CONFIRMED', 'TRANSFERRED'].includes(diagnosis.status)) throw new HttpError(409, '当前诊断状态不允许执行模型复核。', 'DIAGNOSIS_MODEL_REVIEW_STATE_INVALID')
  if (!diagnosis.plots?.length) throw new HttpError(409, '当前诊断没有可供模型复核的小班记录。', 'DIAGNOSIS_PLOTS_REQUIRED')
  const plotIds = diagnosis.plots.map((plot) => plot.smallClassId)
  const facts = diagnosis.plots.map((plot) => ({
    smallClassId: plot.smallClassId,
    area: plot.area,
    closure: plot.closure,
    health: plot.health,
    severity: plot.severity,
    tags: plot.tags,
    issues: plot.issues,
    recommendation: plot.recommendation,
    evidenceNote: plot.evidenceNote,
  }))
  const modelResponse = await callModelJson(
    '你是森林质量提升项目的技术复核助手。规则引擎已经给出事实、风险和建议，你只做文本归纳、优先级整理和补充调查问题。不得修改面积、郁闭度、风险等级、规则版本或生成不存在的小班编号。必须只返回 JSON：{"summary":"总体复核摘要","priorityActions":[{"smallClassId":"已有编号","action":"优先动作","reason":"依据"}],"fieldFollowUps":[{"smallClassId":"已有编号","fields":["需补充字段"],"question":"现场问题"}],"risks":[{"smallClassId":"已有编号","severity":"HIGH|MEDIUM|LOW","note":"复核说明"}]}。没有依据的内容留空。',
    JSON.stringify({ projectType: project.form.projectType, operationType: diagnosis.operationType, ruleCatalogId: diagnosis.ruleCatalogId, ruleVersion: diagnosis.ruleVersion, ruleRefs: diagnosis.ruleRefs, plots: facts }),
  )
  const review = normalizeDiagnosisModelReview(modelResponse.result, plotIds)
  const payload = {
    status: 'READY',
    diagnosisId: diagnosis.id,
    diagnosisVersion: diagnosis.version,
    ruleCatalogId: diagnosis.ruleCatalogId,
    ruleVersion: diagnosis.ruleVersion,
    ...review,
    model: modelResponse.model,
    generatedAt: now(),
    provenance: { service: 'openai-compatible-chat-completions', model: modelResponse.model, latencyMs: modelResponse.latencyMs, usage: modelResponse.usage, sourceMode: 'model' },
    sourceMode: 'model',
  }
  return saveWorkflowRecord(project, 'diagnosisModelReview', payload, actor, '执行模型复核', `模型 ${modelResponse.model} 已基于诊断 v${diagnosis.version} 生成复核摘要；规则事实仍以服务端诊断为准。`)
}

function getAgentSnapshot(projectId, kind) {
  const record = getWorkflowRecord(projectId, kind)
  const candidateModelReview = kind === 'diagnosis' ? getWorkflowRecord(projectId, 'diagnosisModelReview') : undefined
  const modelReview = candidateModelReview && record && candidateModelReview.diagnosisId === record.id && candidateModelReview.diagnosisVersion === record.version ? candidateModelReview : undefined
  return { record, ...(modelReview ? { modelReview } : {}), auditEvents: listWorkflowAudit(projectId).filter((event) => event.entityType === kind || (kind === 'diagnosis' && event.entityType === 'diagnosisModelReview')).map((event) => ({ ...event, agent: kind })) }
}

async function routeCore(req, res, identity) {
  const headers = commonHeaders(req)
  if (req.method === 'OPTIONS') { res.writeHead(204, headers); res.end(); return }
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
  const parts = url.pathname.split('/').filter(Boolean)
  try {
    if (req.method === 'GET' && url.pathname === '/api/health') return send(res, 200, { status: 'UP', database: 'OK', service: 'forest-quality-backend', timestamp: now() }, headers)
    if (req.method === 'GET' && url.pathname === '/api/capabilities') return send(res, 200, capabilitySnapshot(), headers)
    if (req.method === 'GET' && parts[0] === 'api' && parts[1] === 'rules' && parts.length === 2) return send(res, 200, getRuleCatalog(), headers)
    if (req.method === 'GET' && parts[0] === 'api' && parts[1] === 'rules' && parts.length === 3) {
      const catalog = getRuleCatalog(decodeURIComponent(parts[2]))
      if (!catalog) return sendError(res, 404, '规则目录版本不存在。', 'RULE_CATALOG_NOT_FOUND', undefined, headers)
      return send(res, 200, catalog, headers)
    }
    if (req.method === 'GET' && (url.pathname === FRONTEND_BASE_PATH || url.pathname.startsWith(`${FRONTEND_BASE_PATH}/`))) return sendFrontend(res, url.pathname, headers)
    if (parts[0] !== 'api') return sendError(res, 404, '接口不存在。', 'NOT_FOUND', undefined, headers)
    if (req.method === 'GET' && parts[1] === 'projects' && parts.length === 2) return send(res, 200, { items: listProjects() }, headers)
    if (req.method === 'POST' && parts[1] === 'projects' && parts[2] === 'task-book-preview' && parts.length === 3) return send(res, 200, await previewTaskBook(req), headers)
    if (req.method === 'POST' && parts[1] === 'projects' && parts.length === 2) {
      const body = bodyWithIdentity(await readJsonBody(req), identity)
      const status = body.status || 'DRAFT'
      return send(res, 201, createProject(body.form || body, status), headers)
    }
    if (parts[1] === 'projects' && parts[2]) {
      const projectId = decodeURIComponent(parts[2])
      if (req.method === 'GET' && parts.length === 3) {
        const project = getProject(projectId)
        if (!project) return sendError(res, 404, '项目档案不存在，请返回项目列表重新选择。', 'PROJECT_NOT_FOUND', undefined, headers)
        return send(res, 200, project, headers)
      }
      if (req.method === 'PATCH' && parts.length === 3) {
        const body = bodyWithIdentity(await readJsonBody(req), identity)
        return send(res, 200, updateProject(projectId, body.form || body, body.status || 'DRAFT'), headers)
      }
      if (req.method === 'DELETE' && parts.length === 3) return send(res, 200, await deleteProject(projectId), headers)
      if (req.method === 'GET' && parts[3] === 'parcels' && parts.length === 4) return send(res, 200, await listProjectParcels(projectId), headers)
      if (req.method === 'GET' && parts[3] === 'agents' && parts.length === 4) return send(res, 200, await listProjectAgents(projectId), headers)
      if (parts[3] === 'data-package') {
        if (req.method === 'GET' && parts.length === 4) return send(res, 200, getPackage(projectId), headers)
        if (req.method === 'GET' && parts[4] === 'audit') {
          const { row } = ensurePackage(projectId)
          return send(res, 200, { items: listAudit(row.id) }, headers)
        }
        if (req.method === 'GET' && parts[4] === 'spatial' && parts[5] === 'artifacts' && parts[6] && parts[7] === 'download') {
          const artifact = spatialArtifactPath(projectId, decodeURIComponent(parts[6]))
          return sendArtifact(res, artifact.filePath, artifact.fileName, headers)
        }
        if (req.method === 'POST' && parts[4] === 'datasets' && parts[5] === 'TASK_BOOK' && parts[6] === 'confirm') {
          const body = bodyWithIdentity(await readJsonBody(req), identity)
          return send(res, 200, confirmTaskBookFields(projectId, body.fields || {}, body.actor), headers)
        }
        if (req.method === 'POST' && parts[4] === 'datasets' && parts[5] && parts.length === 6) return send(res, 200, await uploadDataset(req, projectId, parts[5], identity?.actor), headers)
        if (req.method === 'POST' && parts[4] === 'spatial' && parts[5] === 'refresh') {
          const body = bodyWithIdentity(await readJsonBody(req), identity)
          return send(res, 200, await refreshSpatialDatasets(projectId, body.actor), headers)
        }
        if (req.method === 'POST' && parts[4] === 'acknowledge') {
          const body = bodyWithIdentity(await readJsonBody(req), identity)
          return send(res, 200, acknowledgePackage(projectId, body.actor), headers)
        }
        if (req.method === 'POST' && parts[4] === 'confirm') {
          const body = bodyWithIdentity(await readJsonBody(req), identity)
          return send(res, 200, confirmPackage(projectId, body.actor), headers)
        }
      }
      if (parts[3] === 'workflow') {
        if (req.method === 'GET' && parts[4] === 'deliverables' && parts[5] === 'package' && parts[6] === 'download') {
          const artifact = await exportDeliverablePackage(projectId)
          return sendArtifact(res, artifact.filePath, artifact.fileName, headers)
        }
        if (req.method === 'GET' && parts[4] === 'review' && parts[5] === 'execution' && parts[6] === 'download') {
          const artifact = await exportExecutionState(projectId)
          return sendArtifact(res, artifact.filePath, artifact.fileName, headers)
        }
        if (req.method === 'GET' && parts[4] === 'deliverables' && parts[5] === 'artifacts' && parts[6] && parts[7] === 'download') {
          const current = getWorkflowRecord(projectId, 'deliverables')
          const artifact = current?.artifacts?.find((item) => item.key === decodeURIComponent(parts[6]))
          if (!artifact || artifact.status !== 'READY' || !artifact.filePath || !artifact.fileName) return sendError(res, 404, '成果文件尚未生成。', 'DELIVERABLE_ARTIFACT_NOT_READY', undefined, headers)
          return sendArtifact(res, artifact.filePath, artifact.fileName, headers)
        }
        if (req.method === 'GET' && parts.length === 4) {
          if (!getProject(projectId)) return sendError(res, 404, '项目档案不存在。', 'PROJECT_NOT_FOUND', undefined, headers)
          return send(res, 200, await getWorkflow(projectId), headers)
        }
        if (req.method === 'POST' && parts[4] === 'design' && parts[5]) {
          const body = bodyWithIdentity(await readJsonBody(req), identity)
          if (parts[5] === 'generate') return send(res, 201, { designDecision: await generateDesign(projectId, body.actor) }, headers)
          if (parts[5] === 'select') return send(res, 200, { designDecision: await updateDesignCandidate(projectId, body.candidateId, body.actor) }, headers)
          if (parts[5] === 'submit') return send(res, 200, { designDecision: await submitDesign(projectId, body.actor) }, headers)
          if (parts[5] === 'confirm-rules') return send(res, 200, { designDecision: await confirmDesignRules(projectId, body.actor) }, headers)
          if (parts[5] === 'confirm') return send(res, 200, { designDecision: await confirmDesign(projectId, body.actor) }, headers)
        }
        if (req.method === 'GET' && parts[4] === 'budget' && parts[5] === 'pricing-context') {
          const project = getProject(projectId)
          if (!project) throw new HttpError(404, '项目档案不存在。', 'PROJECT_NOT_FOUND')
          try {
            const { parcels, ...context } = manualPricingContext(await enrichDesignForBudget(project, getWorkflowRecord(projectId, 'designDecision')))
            return send(res, 200, context, headers)
          } catch (error) { throw new HttpError(422, error.message, 'MANUAL_PRICING_CONTEXT_INVALID') }
        }
        if (req.method === 'POST' && parts[4] === 'budget' && parts[5]) {
          const body = bodyWithIdentity(await readJsonBody(req), identity)
          if (parts[5] === 'generate') return send(res, 201, { budget: await generateBudget(projectId, body.actor, body) }, headers)
          if (parts[5] === 'submit') return send(res, 200, { budget: await submitBudget(projectId, body.actor, body) }, headers)
          if (parts[5] === 'confirm') return send(res, 200, { budget: await confirmBudget(projectId, body.actor) }, headers)
        }
        if (req.method === 'POST' && parts[4] === 'deliverables' && parts[5]) {
          const body = bodyWithIdentity(await readJsonBody(req), identity)
          if (parts[5] === 'generate') return send(res, 201, { deliverables: await generateDeliverables(projectId, body.actor) }, headers)
          if (parts[5] === 'check') return send(res, 200, { deliverables: await checkDeliverables(projectId, body.actor) }, headers)
          if (parts[5] === 'submit') return send(res, 200, { deliverables: await submitDeliverables(projectId, body.actor) }, headers)
        }
        if (req.method === 'PATCH' && parts[4] === 'deliverables' && parts[5] === 'preview') {
          const body = bodyWithIdentity(await readJsonBody(req), identity)
          return send(res, 200, { deliverables: await updateDeliverablePreview(projectId, body.content, body.actor) }, headers)
        }
        if (req.method === 'POST' && parts[4] === 'review' && parts[5]) {
          const body = bodyWithIdentity(await readJsonBody(req), identity)
          if (parts[5] === 'initialize') return send(res, 201, { review: await initializeReview(projectId, body.actor) }, headers)
          if (parts[5] === 'open') return send(res, 200, { review: await openReview(projectId, body.reviewer || body.actor) }, headers)
          if (parts[5] === 'return') return send(res, 200, { review: await returnReview(projectId, body.comment, body.reviewer || body.actor) }, headers)
          if (parts[5] === 'modify') return send(res, 200, { review: await startModification(projectId, body.actor) }, headers)
          if (parts[5] === 'issue' && parts[6] === 'resolve') return send(res, 200, { review: await resolveReviewIssue(projectId, body.issueId, body.response, body.actor) }, headers)
          if (parts[5] === 'resubmit') return send(res, 200, { review: await resubmitReview(projectId, body.actor) }, headers)
          if (parts[5] === 'approve') return send(res, 200, { review: await approveReview(projectId, body.signer || body.actor, body.signatureDataUrl) }, headers)
        }
      }
      if (parts[3] === 'agents' && parts[4]) {
        const agentKind = parts[4]
        if (agentKind === 'cycle') {
          if (req.method === 'GET' && parts.length === 5) {
            if (!getProject(projectId)) return sendError(res, 404, '项目档案不存在。', 'PROJECT_NOT_FOUND', undefined, headers)
            return send(res, 200, getAgentSnapshot(projectId, 'cycle'), headers)
          }
          if (req.method === 'POST' && parts[5]) {
            const body = bodyWithIdentity(await readJsonBody(req), identity)
            if (parts[5] === 'baseline' && parts[6] === 'confirm') return send(res, 200, { record: await confirmCycleBaseline(projectId, body.actor) }, headers)
            if (parts[5] === 'baseline') return send(res, 201, { record: await generateCycleBaseline(projectId, body.actor) }, headers)
            if (parts[5] === 'milestone' && parts[6] === 'complete') return send(res, 200, { record: await completeCycleMilestone(projectId, body.actor) }, headers)
            if (parts[5] === 'change' && parts[6] === 'confirm') return send(res, 200, { record: await confirmCycleChange(projectId, body.changeId, body.actor) }, headers)
            if (parts[5] === 'change') return send(res, 200, { record: await addCycleChange(projectId, body.summary, body.impact, body.actor) }, headers)
            if (parts[5] === 'acceptance') return send(res, 200, { record: await markCycleAcceptance(projectId, body.actor) }, headers)
            if (parts[5] === 'complete') return send(res, 200, { record: await completeCycle(projectId, body.actor) }, headers)
          }
        }
        if (agentKind === 'supervision') {
          if (req.method === 'GET' && parts.length === 5) {
            if (!getProject(projectId)) return sendError(res, 404, '项目档案不存在。', 'PROJECT_NOT_FOUND', undefined, headers)
            return send(res, 200, getAgentSnapshot(projectId, 'supervision'), headers)
          }
          if (req.method === 'POST' && parts[5]) {
            if (parts[5] === 'evidence' && parts[6] === 'upload') return send(res, 200, await uploadSupervisionEvidence(req, projectId, identity?.actor || '现场证据上传人'), headers)
            const body = bodyWithIdentity(await readJsonBody(req), identity)
            if (parts[5] === 'plan') return send(res, 201, { record: await createSupervisionPlan(projectId, body.actor) }, headers)
            if (parts[5] === 'inspection') return send(res, 200, { record: await submitSupervisionInspection(projectId, body, body.actor) }, headers)
            if (parts[5] === 'rectification' && parts[6] === 'complete') return send(res, 200, { record: await completeSupervisionRectification(projectId, body.actor) }, headers)
            if (parts[5] === 'evaluation') return send(res, 200, { record: await submitSupervisionEvaluation(projectId, body.actor) }, headers)
          }
        }
        if (agentKind === 'diagnosis') {
          if (req.method === 'GET' && parts.length === 5) {
            if (!getProject(projectId)) return sendError(res, 404, '项目档案不存在。', 'PROJECT_NOT_FOUND', undefined, headers)
            return send(res, 200, getAgentSnapshot(projectId, 'diagnosis'), headers)
          }
          if (req.method === 'POST' && parts[5]) {
            const body = bodyWithIdentity(await readJsonBody(req), identity)
            if (parts[5] === 'generate') return send(res, 201, { record: await generateDiagnosis(projectId, body.actor) }, headers)
            if (parts[5] === 'confirm') return send(res, 200, { record: await confirmDiagnosis(projectId, body.actor, body.selectedSmallClassIds) }, headers)
            if (parts[5] === 'transfer') return send(res, 200, { record: await transferDiagnosis(projectId, body.actor) }, headers)
            if (parts[5] === 'model-review') return send(res, 201, { record: await runDiagnosisModelReview(projectId, body.actor) }, headers)
          }
        }
      }
    }
    return sendError(res, 404, '接口不存在。', 'NOT_FOUND', undefined, headers)
  } catch (error) {
    if (error instanceof HttpError) return sendError(res, error.status, error.message, error.code, error.details, headers)
    console.error(error)
    return sendError(res, 500, '服务处理失败，请查看服务日志。', 'INTERNAL_ERROR', undefined, headers)
  }
}

async function route(req, res) {
  const headers = commonHeaders(req)
  if (req.method === 'OPTIONS') return routeCore(req, res, undefined)
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
  const parts = url.pathname.split('/').filter(Boolean)
  try {
    const publicApi = parts[0] === 'api' && ['health', 'capabilities'].includes(parts[1])
    const identity = parts[0] === 'api' && !publicApi ? requestIdentity(req) : undefined
    assertRole(req.method, parts, identity)
    return await requestContext.run({ identity }, () => routeCore(req, res, identity))
  } catch (error) {
    if (error instanceof HttpError) return sendError(res, error.status, error.message, error.code, error.details, headers)
    console.error(error)
    return sendError(res, 500, '服务处理失败，请查看服务日志。', 'INTERNAL_ERROR', undefined, headers)
  }
}

const server = createServer(route)
server.listen(PORT, HOST, () => console.log(`forest-quality-backend listening on http://${HOST}:${PORT}`))

function shutdown() {
  server.close(() => { db.close(); process.exit(0) })
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
