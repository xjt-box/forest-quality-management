export type DataPackageStatus =
  | 'EMPTY'
  | 'NEEDS_REVIEW'
  | 'NEEDS_CONFIRMATION'
  | 'READY_FOR_DESIGN'

export type DatasetType =
  | 'SMALL_CLASS_VECTOR'
  | 'TASK_BOOK'
  | 'SURVEY'
  | 'DEM'
  | 'SEEDLING_QUOTE'

export type TaskBookFieldKey =
  | 'projectName'
  | 'projectType'
  | 'constructionUnit'
  | 'constructionLocation'
  | 'plannedArea'
  | 'startDate'
  | 'endDate'
  | 'investment'
  | 'overallGoal'
  | 'deliveryScope'

export type TaskBookFields = Record<TaskBookFieldKey, string>

export const TASK_BOOK_FIELD_KEYS: TaskBookFieldKey[] = [
  'projectName', 'projectType', 'constructionUnit', 'constructionLocation', 'plannedArea',
  'startDate', 'endDate', 'investment', 'overallGoal', 'deliveryScope',
]

export const TASK_BOOK_FIELD_LABELS: Record<TaskBookFieldKey, string> = {
  projectName: '项目名称', projectType: '项目类型', constructionUnit: '建设单位', constructionLocation: '建设地点',
  plannedArea: '计划面积（公顷）', startDate: '建设开始日期', endDate: '建设结束日期', investment: '计划投资（万元）',
  overallGoal: '总体目标', deliveryScope: '交付范围',
}

export type DatasetStatus =
  | 'WAITING'
  | 'PROCESSING'
  | 'NEEDS_MAPPING'
  | 'QUALITY_REVIEW'
  | 'NEEDS_CONFIRMATION'
  | 'CONFIRMED'
  | 'OPTIONAL_NOT_PROVIDED'
  | 'UNFILLED'

export type CheckStatus = 'PASS' | 'WARNING' | 'PENDING' | 'BLOCKED'

export interface FieldMappingProfile {
  datasetId: string
  mapping: Record<string, string>
  missingRequiredFields: string[]
  confirmed: boolean
}

export interface QualityCheck {
  key: string
  label: string
  status: CheckStatus
  detail: string
  source: 'backend'
}

export interface QualityReport {
  checks: QualityCheck[]
  errorCount: number
  warningCount: number
  coordinateSystem: string
  featureCount?: string
  areaSummary?: string
  attributeAreaSummary?: string
  extractedFields?: Record<string, string>
  sourceExtractedFields?: Record<string, string>
  scope?: {
    expectedSmallClassCount?: number
    plannedAreaMu?: number
    plannedAreaHa?: number
    source?: string
  }
  calculationSource: 'backend'
  generatedAt: string
}

export interface DEMEnrichmentJob {
  status: 'WAITING' | 'READY' | 'UNFILLED' | 'SKIPPED'
  coverageStatus: 'PENDING' | 'PARTIAL' | 'COMPLETE' | 'SKIPPED'
  coveragePercent?: number
  missingArea?: string
  resultSummary: string
  spatialTask?: {
    status: 'PENDING' | 'PARTIAL' | 'READY'
    method?: string
    coverageMethod?: string
    coverageExact?: boolean
    reason?: string
    coveragePercent?: number
    generatedAt?: string
    clippedDem?: { status: string; fileName?: string; downloadPath?: string; size?: number[] }
    slope?: { status: string; fileName?: string; downloadPath?: string; detail?: string; statistics?: { minimum?: number; maximum?: number; mean?: number; stdDev?: number } }
    aspect?: { status: string; fileName?: string; downloadPath?: string; detail?: string; statistics?: { minimum?: number; maximum?: number; mean?: number; stdDev?: number } }
    terrain?: {
      status: 'READY' | 'PENDING'
      source?: string
      width?: number
      height?: number
      values?: number[]
      min?: number
      max?: number
      noData?: number
      generatedAt?: string
      detail?: string
    }
  }
  coordinateSystem?: string
  elevationStats?: Array<{ band: number; minimum?: number; maximum?: number; mean?: number; stdDev?: number }>
  source: 'backend'
}

export interface Dataset {
  id: string
  type: DatasetType
  label: string
  description: string
  required: boolean
  source: string
  format: string
  fileName?: string
  fileSize?: string
  updatedAt?: string
  status: DatasetStatus
  metadata?: Record<string, unknown>
  fieldMapping?: FieldMappingProfile
  qualityReport?: QualityReport
  notes?: string[]
}

export interface AuditEvent {
  id: string
  packageId: string
  action: string
  actor: string
  actorRole?: string
  timestamp: string
  projectVersion: number
  details: string
}

export interface DataPackage {
  id: string
  projectId: string
  projectVersion: number
  status: DataPackageStatus
  datasets: Dataset[]
  demJob: DEMEnrichmentJob
  issuesAcknowledged: boolean
  confirmedBy?: string
  confirmedAt?: string
  lastUpdatedAt: string
}

export const DATASET_TYPE_LABEL: Record<DatasetType, string> = {
  SMALL_CLASS_VECTOR: '小班矢量',
  TASK_BOOK: '任务书 / 委托文件',
  SURVEY: '资源调查成果',
  DEM: 'DEM 地形数据',
  SEEDLING_QUOTE: '苗木询价 / 价格依据',
}

export const DATASET_STATUS_LABEL: Record<DatasetStatus, string> = {
  WAITING: '待接入',
  PROCESSING: '处理中',
  NEEDS_MAPPING: '待字段映射',
  QUALITY_REVIEW: '待查看质量',
  NEEDS_CONFIRMATION: '待人工确认',
  CONFIRMED: '已确认',
  OPTIONAL_NOT_PROVIDED: '可选未提供',
  UNFILLED: '部分未补全',
}

export const PACKAGE_STATUS_LABEL: Record<DataPackageStatus, string> = {
  EMPTY: '待接入',
  NEEDS_REVIEW: '待处理问题',
  NEEDS_CONFIRMATION: '待人工确认',
  READY_FOR_DESIGN: '可进入设计',
}

export const DATASET_DEFINITIONS: Array<Pick<Dataset, 'type' | 'label' | 'description' | 'required' | 'source' | 'format'>> = [
  {
    type: 'SMALL_CLASS_VECTOR',
    label: '小班矢量',
    description: '支撑小班对象、面积和林分字段接入。',
    required: true,
    source: '项目资料',
    format: 'SHP / GDB（请将配套文件打包 ZIP）/ GeoJSON / CSV',
  },
  {
    type: 'TASK_BOOK',
    label: '任务书 / 委托文件',
    description: '历史兼容资料；项目基本信息以项目档案为准。',
    required: false,
    source: '项目资料',
    format: 'PDF / Word',
  },
  {
    type: 'SURVEY',
    label: '资源调查成果',
    description: '补充二类、三类调查等资源现状信息。',
    required: false,
    source: '调查成果',
    format: 'GDB / Excel / PDF / CSV',
  },
  {
    type: 'DEM',
    label: 'DEM 地形数据',
    description: '选填。上传后计算项目范围覆盖率和栅格地形因子；未上传时跳过相关计算。',
    required: false,
    source: '平台数据',
    format: 'GeoTIFF / ASC（可上传 ZIP）',
  },
  {
    type: 'SEEDLING_QUOTE',
    label: '概算价格依据 / 标准价格库',
    description: '通用定额和标准价格跨项目复用；项目工程量在概算阶段读取。',
    required: false,
    source: '市场资料',
    format: '推荐 CSV；支持 Excel / Word / PDF',
  },
]
