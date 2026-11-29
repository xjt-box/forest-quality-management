import { useCallback, useEffect, useRef, useState } from 'react'
import { agentRepository, AgentWorkflowError } from './repository'
import type { CycleRecord, DiagnosisModelReview, DiagnosisRecord, SupervisionRecord, AgentAuditEvent } from './types'

function message(error: unknown) { return error instanceof Error ? error.message : '操作未完成，请稍后重试。' }

export function useCycleState(projectId: string, projectVersion: number) {
  const [record, setRecord] = useState<CycleRecord>()
  const [auditEvents, setAuditEvents] = useState<AgentAuditEvent[]>([])
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [loading, setLoading] = useState(false)
  const actionLock = useRef(false)
  const refresh = useCallback(async () => {
    if (!projectId || !projectVersion) { setRecord(undefined); setAuditEvents([]); return }
    setLoading(true)
    try {
      const snapshot = await agentRepository.getCycleSnapshot(projectId)
      setRecord(snapshot.record)
      setAuditEvents(snapshot.auditEvents || [])
      setError('')
    } catch (nextError) {
      setRecord(undefined)
      setAuditEvents([])
      setError(message(nextError))
    } finally {
      setLoading(false)
    }
  }, [projectId, projectVersion])
  useEffect(() => { void refresh() }, [refresh])
  const update = useCallback(async (action: () => Promise<unknown>, successMessage: string): Promise<boolean> => {
    if (actionLock.current) return false
    actionLock.current = true
    setLoading(true)
    try {
      await action()
      await refresh()
      setError('')
      setSuccess(successMessage)
      return true
    } catch (nextError) {
      setSuccess('')
      setError(message(nextError))
      return false
    } finally {
      actionLock.current = false
      setLoading(false)
    }
  }, [refresh])
  const clearFeedback = () => { setError(''); setSuccess('') }
  return { record, auditEvents, loading, error, success, clearError: () => setError(''), clearFeedback, buildBaseline: () => update(() => agentRepository.buildCycleBaseline(projectId, projectVersion), '项目基线已建立，等待负责人确认。'), confirmBaseline: (person: string) => update(() => agentRepository.confirmCycleBaseline(projectId, projectVersion, person), '项目基线已确认，允许推进里程碑。'), completeMilestone: () => update(() => agentRepository.completeMilestone(projectId, projectVersion), '里程碑已完成，项目进度已更新。'), addChange: (summary: string, impact: string) => update(() => agentRepository.addCycleChange(projectId, projectVersion, summary, impact), '项目变更已登记，等待负责人确认影响。'), confirmChange: (changeId: string, person: string) => update(() => agentRepository.confirmCycleChange(projectId, projectVersion, changeId, person), '项目变更已确认，归档条件已更新。'), markAcceptance: () => update(() => agentRepository.markCycleAcceptance(projectId, projectVersion), '验收材料齐全声明已保存。'), complete: () => update(() => agentRepository.completeCycle(projectId, projectVersion), '项目已完成并归档。') }
}

export function useDiagnosisState(projectId: string, projectVersion: number) {
  const [record, setRecord] = useState<DiagnosisRecord>()
  const [modelReview, setModelReview] = useState<DiagnosisModelReview>()
  const [auditEvents, setAuditEvents] = useState<AgentAuditEvent[]>([])
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [loading, setLoading] = useState(false)
  const actionLock = useRef(false)
  const refresh = useCallback(async () => {
    if (!projectId || !projectVersion) { setRecord(undefined); setModelReview(undefined); setAuditEvents([]); return }
    setLoading(true)
    try {
      const snapshot = await agentRepository.getDiagnosisSnapshot(projectId)
      setRecord(snapshot.record)
      setModelReview(snapshot.modelReview)
      setAuditEvents(snapshot.auditEvents || [])
      setError('')
    } catch (nextError) {
      setRecord(undefined)
      setModelReview(undefined)
      setAuditEvents([])
      setError(message(nextError))
    } finally {
      setLoading(false)
    }
  }, [projectId, projectVersion])
  useEffect(() => { void refresh() }, [refresh])
  const update = useCallback(async (action: () => Promise<unknown>, successMessage: string): Promise<boolean> => {
    if (actionLock.current) return false
    actionLock.current = true
    setLoading(true)
    try {
      await action()
      await refresh()
      setError('')
      setSuccess(successMessage)
      return true
    } catch (nextError) {
      setSuccess('')
      setError(message(nextError))
      return false
    } finally {
      actionLock.current = false
      setLoading(false)
    }
  }, [refresh])
  const clearFeedback = () => { setError(''); setSuccess('') }
  return { record, modelReview, auditEvents, loading, error, success, clearError: () => setError(''), clearFeedback, load: () => update(() => agentRepository.loadDiagnosis(projectId, projectVersion), '诊断数据已由服务端生成并保存。'), confirm: (person: string, selectedSmallClassIds: string[]) => update(() => agentRepository.confirmDiagnosis(projectId, projectVersion, person, selectedSmallClassIds), '诊断结论和正式设计范围已确认。'), transfer: () => update(() => agentRepository.transferDiagnosis(projectId, projectVersion), '诊断结论已转入设计。'), runModelReview: () => update(() => agentRepository.runDiagnosisModelReview(projectId, projectVersion), '模型复核结果已生成并保存；规则诊断事实保持不变。') }
}

export function useSupervisionState(projectId: string, projectVersion: number) {
  const [record, setRecord] = useState<SupervisionRecord>()
  const [auditEvents, setAuditEvents] = useState<AgentAuditEvent[]>([])
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [loading, setLoading] = useState(false)
  const actionLock = useRef(false)
  const refresh = useCallback(async () => {
    if (!projectId || !projectVersion) { setRecord(undefined); setAuditEvents([]); return }
    setLoading(true)
    try {
      const snapshot = await agentRepository.getSupervisionSnapshot(projectId)
      setRecord(snapshot.record)
      setAuditEvents(snapshot.auditEvents || [])
      setError('')
    } catch (nextError) {
      setRecord(undefined)
      setAuditEvents([])
      setError(message(nextError))
    } finally {
      setLoading(false)
    }
  }, [projectId, projectVersion])
  useEffect(() => { void refresh() }, [refresh])
  const update = useCallback(async (action: () => Promise<unknown>, successMessage: string): Promise<boolean> => {
    if (actionLock.current) return false
    actionLock.current = true
    setLoading(true)
    try {
      await action()
      await refresh()
      setError('')
      setSuccess(successMessage)
      return true
    } catch (nextError) {
      setSuccess('')
      setError(message(nextError))
      return false
    } finally {
      actionLock.current = false
      setLoading(false)
    }
  }, [refresh])
  const uploadEvidence = useCallback(async (files: File[]) => {
    if (actionLock.current) return []
    actionLock.current = true
    setLoading(true)
    try {
      const uploaded = await Promise.all(files.map((file) => agentRepository.uploadSupervisionEvidence(projectId, file)))
      await refresh()
      setError('')
      setSuccess(`已保存 ${uploaded.reduce((sum, result) => sum + result.files.length, 0)} 份现场证据文件。`)
      return uploaded.flatMap((result) => result.files)
    } catch (nextError) {
      setSuccess('')
      setError(message(nextError))
      return []
    } finally {
      actionLock.current = false
      setLoading(false)
    }
  }, [projectId, refresh])
  const clearFeedback = () => { setError(''); setSuccess('') }
  return { record, auditEvents, loading, error, success, clearError: () => setError(''), clearFeedback, uploadEvidence, createPlan: () => update(() => agentRepository.createInspectionPlan(projectId, projectVersion), '检查计划已建立，已绑定当前设计版本。'), submitInspection: (input: Record<string, unknown>) => update(() => agentRepository.submitInspectionRecord(projectId, projectVersion, input), '现场检查记录已保存，服务端已更新证据状态。'), completeRectification: () => update(() => agentRepository.completeRectification(projectId, projectVersion), '整改复检已完成，可以提交成效评估。'), submitEvaluation: (person: string) => update(() => agentRepository.submitEvaluation(projectId, projectVersion, person), '成效评估已提交，监管闭环已完成。') }
}

export { AgentWorkflowError }
