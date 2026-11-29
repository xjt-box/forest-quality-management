export type DiagnosisSourceMode = 'backend'

export type DiagnosisStatus = 'NEEDS_CONFIRMATION' | 'CONFIRMED' | 'TRANSFERRED' | 'BLOCKED'

export type DiagnosisSeverity = 'HIGH' | 'MEDIUM' | 'LOW'

export type DiagnosisIssueKey =
  | 'MISSING_FIELDS'
  | 'CLOSURE_ANOMALY'
  | 'AREA_ANOMALY'
  | 'DEM_UNCOVERED'
  | 'NO_TREE_SURVEY'

export interface DiagnosisIssue {
  key: DiagnosisIssueKey
  label: string
  severity: DiagnosisSeverity
  detail: string
  recommendation: string
  ruleBasis: string
  sourceMode: DiagnosisSourceMode
}

export interface DiagnosisPlot {
  id: string
  smallClassId: string
  area: string
  forestType: string
  ageGroup: string
  closure: string
  speciesComposition: string
  demCoverage: 'COMPLETE' | 'PARTIAL' | 'NONE'
  individualTreeSurvey: 'AVAILABLE' | 'NOT_AVAILABLE'
  missingFields: string[]
  areaAnomaly?: string
  closureAnomaly?: string
  issues: DiagnosisIssue[]
  ruleDefaults: string[]
  fieldReviewPrompts: string[]
  recommendation: string
  sourceMode: DiagnosisSourceMode
}

export interface DiagnosisDesignTransfer {
  id: string
  projectId: string
  projectVersion: number
  diagnosisId: string
  diagnosisVersion: number
  smallClassIds: string[]
  confirmedBy: string
  confirmedAt: string
  transferredAt: string
  sourceMode: DiagnosisSourceMode
}

export interface DiagnosisRecord {
  id: string
  projectId: string
  projectVersion: number
  dataPackageId: string
  sourceMode: DiagnosisSourceMode
  version: number
  ruleVersion: string
  status: DiagnosisStatus
  plots: DiagnosisPlot[]
  selectedSmallClassIds: string[]
  transfers: DiagnosisDesignTransfer[]
  confirmedBy?: string
  confirmedAt?: string
  confirmationNote?: string
  createdAt: string
  updatedAt: string
}

export type DiagnosisAuditAction =
  | 'LOAD_DIAGNOSIS'
  | 'SELECT_SMALL_CLASSES'
  | 'CONFIRM_DIAGNOSIS'
  | 'TRANSFER_TO_DESIGN'
  | 'RESET_DIAGNOSIS'

export interface DiagnosisAuditEvent {
  id: string
  diagnosisId: string
  action: DiagnosisAuditAction
  actor: string
  timestamp: string
  projectId: string
  projectVersion: number
  diagnosisVersion: number
  sourceMode: DiagnosisSourceMode
  smallClassIds?: string[]
  details: string
}

export type DiagnosisDependencyStatus = 'MISSING' | 'NOT_READY' | 'READY'

export interface DiagnosisDependency {
  status: DiagnosisDependencyStatus
  dataPackageId?: string
  packageStatus?: string
  reason: string
}

export const DIAGNOSIS_STATUS_LABEL: Record<DiagnosisStatus, string> = {
  NEEDS_CONFIRMATION: '待人工确认',
  CONFIRMED: '诊断已确认',
  TRANSFERRED: '已转入设计',
  BLOCKED: '已阻塞',
}

export const DIAGNOSIS_SEVERITY_LABEL: Record<DiagnosisSeverity, string> = {
  HIGH: '高',
  MEDIUM: '中',
  LOW: '低',
}

export const DIAGNOSIS_ISSUE_LABEL: Record<DiagnosisIssueKey, string> = {
  MISSING_FIELDS: '缺字段',
  CLOSURE_ANOMALY: '郁闭度异常',
  AREA_ANOMALY: '面积异常',
  DEM_UNCOVERED: 'DEM 覆盖不足',
  NO_TREE_SURVEY: '无每木调查',
}

export const DIAGNOSIS_DEM_LABEL: Record<DiagnosisPlot['demCoverage'], string> = {
  COMPLETE: '已覆盖',
  PARTIAL: '部分覆盖',
  NONE: '未提供（选填）',
}

export const DIAGNOSIS_SURVEY_LABEL: Record<DiagnosisPlot['individualTreeSurvey'], string> = {
  AVAILABLE: '已提供',
  NOT_AVAILABLE: '未提供',
}

export const DIAGNOSIS_SOURCE_LABEL = '服务端结果'
