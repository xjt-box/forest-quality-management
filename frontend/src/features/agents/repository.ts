import { apiRequest, uploadFile } from '@/lib/api'
import type * as AgentTypes from './types'

export class AgentWorkflowError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AgentWorkflowError'
  }
}

const NO_RECORD_MESSAGE = '当前项目还没有建立服务端记录，请先完成对应的前置步骤。'
function unavailable<T>(): T {
  throw new AgentWorkflowError(NO_RECORD_MESSAGE)
}

interface CycleSnapshot {
  record?: AgentTypes.CycleRecord
  auditEvents: AgentTypes.AgentAuditEvent[]
}

interface DiagnosisSnapshot {
  record?: AgentTypes.DiagnosisRecord
  modelReview?: AgentTypes.DiagnosisModelReview
  auditEvents: AgentTypes.AgentAuditEvent[]
}

interface SupervisionSnapshot {
  record?: AgentTypes.SupervisionRecord
  auditEvents: AgentTypes.AgentAuditEvent[]
}

const cyclePath = (projectId: string, suffix = '') => `/projects/${encodeURIComponent(projectId)}/agents/cycle${suffix}`
const diagnosisPath = (projectId: string, suffix = '') => `/projects/${encodeURIComponent(projectId)}/agents/diagnosis${suffix}`
const supervisionPath = (projectId: string, suffix = '') => `/projects/${encodeURIComponent(projectId)}/agents/supervision${suffix}`

async function cycleAction(projectId: string, action: string, body: Record<string, unknown> = {}) {
  const response = await apiRequest<{ record: AgentTypes.CycleRecord }>(cyclePath(projectId, `/${action}`), { method: 'POST', body: JSON.stringify(body) })
  return response.record
}

export const agentRepository = {
  getCycleSnapshot(projectId: string) { return apiRequest<CycleSnapshot>(cyclePath(projectId)) },
  getCycle(projectId: string) { return apiRequest<CycleSnapshot>(cyclePath(projectId)).then((snapshot) => snapshot.record) },
  ensureCycle(projectId: string, _projectVersion: number) { return apiRequest<CycleSnapshot>(cyclePath(projectId)).then((snapshot) => snapshot.record || unavailable<AgentTypes.CycleRecord>()) },
  buildCycleBaseline(projectId: string, _projectVersion: number) { return cycleAction(projectId, 'baseline', { actor: '系统用户' }) },
  confirmCycleBaseline(projectId: string, _projectVersion: number, confirmer: string) { return cycleAction(projectId, 'baseline/confirm', { actor: confirmer }) },
  completeMilestone(projectId: string, _projectVersion: number) { return cycleAction(projectId, 'milestone/complete', { actor: '系统用户' }) },
  addCycleChange(projectId: string, _projectVersion: number, summary: string, impact: string) { return cycleAction(projectId, 'change', { summary, impact, actor: '系统用户' }) },
  confirmCycleChange(projectId: string, _projectVersion: number, changeId: string, confirmer: string) { return cycleAction(projectId, 'change/confirm', { changeId, actor: confirmer }) },
  markCycleAcceptance(projectId: string, _projectVersion: number) { return cycleAction(projectId, 'acceptance', { actor: '系统用户' }) },
  completeCycle(projectId: string, _projectVersion: number) { return cycleAction(projectId, 'complete', { actor: '系统用户' }) },
  getDiagnosisSnapshot(projectId: string) { return apiRequest<DiagnosisSnapshot>(diagnosisPath(projectId)) },
  loadDiagnosis(projectId: string, _projectVersion: number) { return apiRequest<{ record: AgentTypes.DiagnosisRecord }>(diagnosisPath(projectId, '/generate'), { method: 'POST', body: JSON.stringify({ actor: '系统用户' }) }).then((response) => response.record) },
  confirmDiagnosis(projectId: string, _projectVersion: number, confirmer: string, selectedSmallClassIds: string[]) { return apiRequest<{ record: AgentTypes.DiagnosisRecord }>(diagnosisPath(projectId, '/confirm'), { method: 'POST', body: JSON.stringify({ actor: confirmer, selectedSmallClassIds }) }).then((response) => response.record) },
  transferDiagnosis(projectId: string, _projectVersion: number) { return apiRequest<{ record: AgentTypes.DiagnosisRecord }>(diagnosisPath(projectId, '/transfer'), { method: 'POST', body: JSON.stringify({ actor: '系统用户' }) }).then((response) => response.record) },
  runDiagnosisModelReview(projectId: string, _projectVersion: number) { return apiRequest<{ record: AgentTypes.DiagnosisModelReview }>(diagnosisPath(projectId, '/model-review'), { method: 'POST', body: JSON.stringify({ actor: '模型复核服务' }) }).then((response) => response.record) },
  getSupervisionSnapshot(projectId: string) { return apiRequest<SupervisionSnapshot>(supervisionPath(projectId)) },
  ensureSupervision(projectId: string, _projectVersion: number) { return apiRequest<SupervisionSnapshot>(supervisionPath(projectId)).then((snapshot) => snapshot.record || unavailable<AgentTypes.SupervisionRecord>()) },
  createInspectionPlan(projectId: string, _projectVersion: number) { return apiRequest<{ record: AgentTypes.SupervisionRecord }>(supervisionPath(projectId, '/plan'), { method: 'POST', body: JSON.stringify({ actor: '系统用户' }) }).then((response) => response.record) },
  uploadSupervisionEvidence(projectId: string, file: File) { return uploadFile<{ files: Array<{ id: string; fileName: string; mimeType?: string; fileSize?: number; uploadedAt?: string; sourceMode: AgentTypes.AgentSourceMode }> }>(supervisionPath(projectId, '/evidence/upload'), file) },
  submitInspectionRecord(projectId: string, _projectVersion: number, input: Record<string, unknown>) { return apiRequest<{ record: AgentTypes.SupervisionRecord }>(supervisionPath(projectId, '/inspection'), { method: 'POST', body: JSON.stringify({ ...input, actor: '现场检查人员' }) }).then((response) => response.record) },
  completeRectification(projectId: string, _projectVersion: number) { return apiRequest<{ record: AgentTypes.SupervisionRecord }>(supervisionPath(projectId, '/rectification/complete'), { method: 'POST', body: JSON.stringify({ actor: '复检人员' }) }).then((response) => response.record) },
  submitEvaluation(projectId: string, _projectVersion: number, confirmer: string) { return apiRequest<{ record: AgentTypes.SupervisionRecord }>(supervisionPath(projectId, '/evaluation'), { method: 'POST', body: JSON.stringify({ actor: confirmer }) }).then((response) => response.record) },
}
