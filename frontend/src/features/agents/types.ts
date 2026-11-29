export type AgentSourceMode = 'backend' | 'model'

export interface AgentAuditEvent {
  id: string
  agent: 'cycle' | 'diagnosis' | 'supervision'
  action: string
  actor: string
  actorRole?: string
  timestamp: string
  projectId: string
  projectVersion: number
  version: number
  sourceMode: AgentSourceMode
  details: string
}

export type CycleStatus = 'DRAFT' | 'BASELINE_PENDING' | 'BASELINED' | 'IN_PROGRESS' | 'PENDING_ACCEPTANCE' | 'COMPLETED' | 'BLOCKED'
export type MilestoneStatus = 'PENDING' | 'IN_PROGRESS' | 'DONE'

export interface CycleMilestone {
  id: string
  name: string
  dueDate: string
  owner: string
  status: MilestoneStatus
  sourceMode: AgentSourceMode
}

export interface CycleTask {
  id: string
  name: string
  phase: string
  owner: string
  dueDate: string
  status: 'TODO' | 'IN_PROGRESS' | 'DONE'
  sourceMode: AgentSourceMode
}

export interface CycleRisk {
  id: string
  title: string
  level: 'HIGH' | 'MEDIUM' | 'LOW'
  impact: string
  action: string
  status: 'OPEN' | 'TRACKING' | 'CLOSED'
  sourceMode: AgentSourceMode
}

export interface CycleChange {
  id: string
  summary: string
  impact: string
  requester: string
  createdAt: string
  status: 'PENDING' | 'CONFIRMED'
  confirmedBy?: string
  confirmedAt?: string
  sourceMode: AgentSourceMode
}

export interface CycleRecord {
  id: string
  projectId: string
  projectVersion: number
  version: number
  sourceMode: AgentSourceMode
  status: CycleStatus
  baselineGoal: string
  baselineStart: string
  baselineEnd: string
  milestones: CycleMilestone[]
  tasks: CycleTask[]
  risks: CycleRisk[]
  changes: CycleChange[]
  acceptanceComplete: boolean
  missingAcceptance: string[]
  confirmedBy?: string
  confirmedAt?: string
  updatedAt: string
}

export type DiagnosisStatus = 'EMPTY' | 'DRAFT' | 'CONFIRMED' | 'TRANSFERRED' | 'BLOCKED'
export type DiagnosisSeverity = 'HIGH' | 'MEDIUM' | 'LOW'

export interface PlotDiagnosis {
  id: string
  smallClassId: string
  area: string
  closure: string
  health: string
  severity: DiagnosisSeverity
  tags: string[]
  issues: string[]
  recommendation: string
  evidenceNote: string
  ruleRefs?: string[]
  sourceMode: AgentSourceMode
}

export interface DiagnosisRecord {
  id: string
  projectId: string
  projectVersion: number
  version: number
  ruleCatalogId?: string
  ruleVersion?: string
  ruleRefs?: string[]
  sourceMode: AgentSourceMode
  status: DiagnosisStatus
  plots: PlotDiagnosis[]
  scopeExpectation?: {
    designSmallClassCount?: number
    sourceDocumentSmallClassCount?: number
    sourceDocumentAreaMu?: number
    source?: string
  }
  selectedSmallClassIds?: string[]
  scopeConfirmation?: {
    confirmed: boolean
    expectedCount: number
    selectedCount: number
    confirmedBy: string
    confirmedAt: string
    source: string
  }
  confirmedBy?: string
  confirmedAt?: string
  transferredAt?: string
  updatedAt: string
}

export interface DiagnosisModelReview {
  id: string
  projectId: string
  projectVersion: number
  version: number
  status: 'READY'
  diagnosisId: string
  diagnosisVersion: number
  ruleCatalogId?: string
  ruleVersion?: string
  sourceMode: 'model'
  model: string
  summary: string
  priorityActions: Array<{ smallClassId: string; action: string; reason: string }>
  fieldFollowUps: Array<{ smallClassId: string; fields: string[]; question: string }>
  risks: Array<{ smallClassId: string; severity: DiagnosisSeverity; note: string }>
  generatedAt: string
  provenance: { service: string; model: string; latencyMs: number; usage?: Record<string, unknown>; sourceMode: 'model' }
  updatedAt: string
}

export type SupervisionStatus = 'DRAFT' | 'PLAN_READY' | 'EVIDENCE_PENDING' | 'RECTIFICATION' | 'READY_FOR_ACCEPTANCE' | 'ACCEPTED' | 'BLOCKED'

export interface InspectionItem {
  key: string
  label: string
  required: boolean
  status: 'PENDING' | 'READY'
  sourceMode: AgentSourceMode
}

export interface InspectionRecord {
  smallClassId: string
  inspectionDate: string
  location: string
  photos: string[]
  evidenceStatus: 'INCOMPLETE' | 'COMPLETE'
  designMatch: 'MATCHED' | 'MISMATCHED'
  beforeClosure: string
  afterClosure: string
  beforeTreeCount: string
  afterTreeCount: string
  sourceMode: AgentSourceMode
}

export interface RectificationItem {
  id: string
  title: string
  owner: string
  deadline: string
  status: 'OPEN' | 'COMPLETED'
  sourceMode: AgentSourceMode
}

export interface SupervisionRecord {
  id: string
  projectId: string
  projectVersion: number
  designVersion: number
  version: number
  sourceMode: AgentSourceMode
  status: SupervisionStatus
  plannedSmallClassIds?: string[]
  inspectionItems: InspectionItem[]
  inspection?: InspectionRecord
  evidenceFiles?: Array<{ id: string; fileName: string; mimeType?: string; fileSize?: number; uploadedAt?: string; sourceMode: AgentSourceMode }>
  missingEvidence?: string[]
  rectifications: RectificationItem[]
  effectSummary?: string
  acceptedBy?: string
  acceptedAt?: string
  updatedAt: string
}

export const CYCLE_STATUS_LABEL: Record<CycleStatus, string> = {
  DRAFT: '待建立基线',
  BASELINE_PENDING: '基线待确认',
  BASELINED: '基线已建立',
  IN_PROGRESS: '执行中',
  PENDING_ACCEPTANCE: '待验收',
  COMPLETED: '已完成',
  BLOCKED: '已阻塞',
}

export const DIAGNOSIS_STATUS_LABEL: Record<DiagnosisStatus, string> = {
  EMPTY: '待载入诊断',
  DRAFT: '待确认',
  CONFIRMED: '诊断已确认',
  TRANSFERRED: '已转入设计',
  BLOCKED: '已阻塞',
}

export const SUPERVISION_STATUS_LABEL: Record<SupervisionStatus, string> = {
  DRAFT: '待建立检查计划',
  PLAN_READY: '检查计划已建立',
  EVIDENCE_PENDING: '证据待补充',
  RECTIFICATION: '整改处理中',
  READY_FOR_ACCEPTANCE: '可提交验收',
  ACCEPTED: '成效评估已确认',
  BLOCKED: '已阻塞',
}

export const AGENT_SOURCE_LABEL = '服务端结果'
