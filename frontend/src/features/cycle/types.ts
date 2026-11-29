export type CycleSourceMode = 'backend'

export type CycleStatus =
  | 'NOT_STARTED'
  | 'EXECUTING'
  | 'AT_ACCEPTANCE'
  | 'COMPLETED'
  | 'ARCHIVED'
  | 'BLOCKED'

export type CyclePhaseStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED'
export type CycleMilestoneStatus = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED'
export type CycleTaskStatus = 'TODO' | 'IN_PROGRESS' | 'COMPLETED'
export type CycleRiskLevel = 'LOW' | 'MEDIUM' | 'HIGH'
export type CycleRiskStatus = 'OPEN' | 'MITIGATED'
export type CycleChangeStatus = 'PENDING_CONFIRMATION' | 'CONFIRMED'
export type CycleMaterialStatus = 'MISSING' | 'READY'
export type CycleAcceptanceStatus = 'NOT_READY' | 'READY_FOR_ACCEPTANCE' | 'COMPLETED'

export interface CycleBaseline {
  id: string
  version: number
  name: string
  goal: string
  startDate: string
  endDate: string
  owner: string
  createdAt: string
  createdBy: string
  sourceMode: CycleSourceMode
}

export interface CyclePhase {
  id: string
  name: string
  sequence: number
  period: string
  status: CyclePhaseStatus
  milestoneIds: string[]
  sourceMode: CycleSourceMode
}

export interface CycleMilestone {
  id: string
  phaseId: string
  name: string
  sequence: number
  plannedDate: string
  status: CycleMilestoneStatus
  owner: string
  sourceMode: CycleSourceMode
}

export interface CycleTask {
  id: string
  milestoneId: string
  name: string
  owner: string
  dueDate: string
  status: CycleTaskStatus
  sourceMode: CycleSourceMode
}

export interface CycleRisk {
  id: string
  title: string
  detail: string
  level: CycleRiskLevel
  status: CycleRiskStatus
  owner: string
  sourceMode: CycleSourceMode
}

export interface CycleChange {
  id: string
  version: number
  summary: string
  impact: string
  owner: string
  status: CycleChangeStatus
  createdAt: string
  confirmedAt?: string
  sourceMode: CycleSourceMode
}

export interface CycleAcceptanceMaterial {
  key: string
  label: string
  required: boolean
  status: CycleMaterialStatus
  note: string
  sourceMode: CycleSourceMode
}

export interface CycleAcceptance {
  status: CycleAcceptanceStatus
  materials: CycleAcceptanceMaterial[]
  completedAt?: string
  completedBy?: string
  archivedAt?: string
  archivedBy?: string
  sourceMode: CycleSourceMode
}

export interface CycleAuditEvent {
  id: string
  action: string
  actor: string
  actorRole?: string
  timestamp: string
  projectId: string
  projectVersion: number
  version: number
  sourceMode: CycleSourceMode
  details: string
}

export interface ProjectCycle {
  id: string
  projectId: string
  projectVersion: number
  version: number
  sourceMode: CycleSourceMode
  status: CycleStatus
  baseline?: CycleBaseline
  phases: CyclePhase[]
  milestones: CycleMilestone[]
  tasks: CycleTask[]
  risks: CycleRisk[]
  changes: CycleChange[]
  acceptance: CycleAcceptance
  auditEvents: CycleAuditEvent[]
  createdAt: string
  updatedAt: string
}

export interface CycleChangeInput {
  summary: string
  impact: string
  owner: string
}

export const CYCLE_STATUS_LABEL: Record<CycleStatus, string> = {
  NOT_STARTED: '未建立基线',
  EXECUTING: '执行中',
  AT_ACCEPTANCE: '待验收',
  COMPLETED: '已验收',
  ARCHIVED: '已归档',
  BLOCKED: '验收阻塞',
}

export const CYCLE_PHASE_STATUS_LABEL: Record<CyclePhaseStatus, string> = {
  NOT_STARTED: '未开始',
  IN_PROGRESS: '进行中',
  COMPLETED: '已完成',
}

export const CYCLE_MILESTONE_STATUS_LABEL: Record<CycleMilestoneStatus, string> = {
  PENDING: '待完成',
  IN_PROGRESS: '进行中',
  COMPLETED: '已完成',
}

export const CYCLE_TASK_STATUS_LABEL: Record<CycleTaskStatus, string> = {
  TODO: '待处理',
  IN_PROGRESS: '进行中',
  COMPLETED: '已完成',
}

export const CYCLE_RISK_LEVEL_LABEL: Record<CycleRiskLevel, string> = {
  LOW: '低',
  MEDIUM: '中',
  HIGH: '高',
}

export const CYCLE_RISK_STATUS_LABEL: Record<CycleRiskStatus, string> = {
  OPEN: '待处理',
  MITIGATED: '已缓解',
}

export const CYCLE_CHANGE_STATUS_LABEL: Record<CycleChangeStatus, string> = {
  PENDING_CONFIRMATION: '待确认',
  CONFIRMED: '已确认',
}

export const CYCLE_ACCEPTANCE_STATUS_LABEL: Record<CycleAcceptanceStatus, string> = {
  NOT_READY: '材料未齐',
  READY_FOR_ACCEPTANCE: '可验收',
  COMPLETED: '已完成',
}

export const CYCLE_SOURCE_LABEL = '服务端结果'
