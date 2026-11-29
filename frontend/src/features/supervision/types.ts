export type SupervisionSourceMode = 'backend'

export type SupervisionStatus =
  | 'WAITING_FOR_PLAN'
  | 'PLAN_CONFIRMED'
  | 'INSPECTING'
  | 'EVIDENCE_INCOMPLETE'
  | 'NEEDS_RECTIFICATION'
  | 'WAITING_RECHECK'
  | 'READY_FOR_ACCEPTANCE'
  | 'ACCEPTED'
  | 'BLOCKED'

export type EvidenceStatus = 'PRESENT' | 'MISSING'
export type RectificationStatus = 'OPEN' | 'COMPLETED' | 'RECHECK_PASSED'

export interface SupervisionBaseRecord {
  id: string
  projectId: string
  projectVersion: number
  designVersion: number
  supervisionVersion: number
  sourceMode: SupervisionSourceMode
  createdAt: string
  updatedAt: string
}

export interface InspectionPlan {
  id: string
  plotIds: string[]
  operationType: string
  checklist: string[]
  inspector: string
  plannedDate: string
  sourceMode: SupervisionSourceMode
}

export interface EvidenceItem {
  key: 'photo' | 'location' | 'timestamp'
  label: string
  status: EvidenceStatus
  source: string
  capturedAt?: string
  sourceMode: SupervisionSourceMode
}

export interface SiteEvidence {
  items: EvidenceItem[]
  completeness: 'COMPLETE' | 'PENDING_SUPPLEMENT'
  sourceMode: SupervisionSourceMode
}

export interface SiteInspectionRecord {
  id: string
  plotId: string
  designMeasure: string
  actualMeasure: string
  designQuantity: string
  actualQuantity: string
  measureMatch: boolean
  notes: string
  evidence: SiteEvidence
  submittedAt?: string
  sourceMode: SupervisionSourceMode
}

export interface RectificationItem {
  id: string
  issue: string
  expected: string
  actual: string
  owner: string
  dueDate: string
  status: RectificationStatus
  response?: string
  recheckNote?: string
  sourceMode: SupervisionSourceMode
}

export interface EffectMetric {
  key: string
  label: string
  before: string
  after: string
  unit: string
  change: string
  evidenceSource: string
  sourceMode: SupervisionSourceMode
}

export interface EffectEvaluation {
  submittedBy: string
  submittedAt: string
  conclusion: string
  sourceMode: SupervisionSourceMode
}

export interface SupervisionRecord extends SupervisionBaseRecord {
  status: SupervisionStatus
  plan?: InspectionPlan
  siteRecord?: SiteInspectionRecord
  rectifications: RectificationItem[]
  effectMetrics: EffectMetric[]
  effectEvaluation?: EffectEvaluation
}

export interface DesignDependency {
  ready: boolean
  designId?: string
  designVersion?: number
  designStatus?: string
  reason?: string
  sourceMode: SupervisionSourceMode
}

export interface SupervisionAuditEvent {
  id: string
  entityId: string
  action: string
  actor: string
  timestamp: string
  projectId: string
  projectVersion: number
  designVersion: number
  supervisionVersion: number
  sourceMode: SupervisionSourceMode
  details: string
}

export const SUPERVISION_STATUS_LABEL: Record<SupervisionStatus, string> = {
  WAITING_FOR_PLAN: '待建计划',
  PLAN_CONFIRMED: '计划已确认',
  INSPECTING: '检查中',
  EVIDENCE_INCOMPLETE: '证据待补充',
  NEEDS_RECTIFICATION: '待整改',
  WAITING_RECHECK: '待复检',
  READY_FOR_ACCEPTANCE: '待验收',
  ACCEPTED: '已验收',
  BLOCKED: '已阻塞',
}

export const SUPERVISION_SOURCE_LABEL = '服务端结果'
