import { useCallback, useEffect, useRef, useState } from 'react'
import { workflowRepository } from './repository'
import type { BudgetSnapshot, BudgetGenerateOptions, DeliverablePackage, DesignDecision, ReviewRecord, WorkflowAuditEvent } from './types'

export interface WorkflowState {
  designDecision?: DesignDecision
  budget?: BudgetSnapshot
  deliverables?: DeliverablePackage
  review?: ReviewRecord
  auditEvents: WorkflowAuditEvent[]
  loading: boolean
  error?: string
  success?: string
  clearError: () => void
  clearFeedback: () => void
  refresh: () => Promise<void>
  selectDesignCandidate: (candidateId: string) => Promise<boolean>
  generateDesignDraft: () => Promise<boolean>
  submitDesign: () => Promise<boolean>
  confirmDesignRules: (confirmer: string) => Promise<boolean>
  confirmDesign: (confirmer: string) => Promise<boolean>
  generateBudget: (options?: BudgetGenerateOptions) => Promise<boolean>
  submitBudget: (acknowledgeQuoteDate?: boolean) => Promise<boolean>
  confirmBudget: (confirmer: string) => Promise<boolean>
  generateDeliverables: () => Promise<boolean>
  checkDeliverables: () => Promise<boolean>
  submitDeliverables: () => Promise<boolean>
  saveDeliverablePreview: (content: string) => Promise<DeliverablePackage>
  initializeReview: () => Promise<boolean>
  openReview: (reviewer: string) => Promise<boolean>
  returnReview: (comment: string, reviewer: string) => Promise<boolean>
  startModification: () => Promise<boolean>
  resolveReviewIssue: (issueId: string, response: string) => Promise<boolean>
  resubmitReview: () => Promise<boolean>
  approveReview: (signer: string, signatureDataUrl?: string) => Promise<boolean>
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : '操作未完成，请稍后重试。'
}

export function useWorkflowState(projectId: string, projectVersion: number): WorkflowState {
  const [designDecision, setDesignDecision] = useState<DesignDecision>()
  const [budget, setBudget] = useState<BudgetSnapshot>()
  const [deliverables, setDeliverables] = useState<DeliverablePackage>()
  const [review, setReview] = useState<ReviewRecord>()
  const [auditEvents, setAuditEvents] = useState<WorkflowAuditEvent[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string>()
  const [success, setSuccess] = useState<string>()
  const actionLock = useRef(false)

  const refresh = useCallback(async () => {
    if (!projectId || !projectVersion) {
      setDesignDecision(undefined)
      setBudget(undefined)
      setDeliverables(undefined)
      setReview(undefined)
      setAuditEvents([])
      return
    }
    setLoading(true)
    try {
      const snapshot = await workflowRepository.getSnapshot(projectId)
      setDesignDecision(snapshot.designDecision)
      setBudget(snapshot.budget)
      setDeliverables(snapshot.deliverables)
      setReview(snapshot.review)
      setAuditEvents(snapshot.auditEvents || [])
      setError(undefined)
    } catch (nextError) {
      setDesignDecision(undefined)
      setBudget(undefined)
      setDeliverables(undefined)
      setReview(undefined)
      setAuditEvents([])
      setError(errorMessage(nextError))
    } finally {
      setLoading(false)
    }
  }, [projectId, projectVersion])

  useEffect(() => { void refresh() }, [refresh])

  const update = useCallback(async (action: () => Promise<unknown>, successMessage: string): Promise<boolean> => {
    if (!projectId) {
      setSuccess(undefined)
      setError('请先选择一个项目。')
      return false
    }
    if (actionLock.current) return false
    actionLock.current = true
    setLoading(true)
    try {
      await action()
      await refresh()
      setError(undefined)
      setSuccess(successMessage)
      return true
    } catch (nextError) {
      setSuccess(undefined)
      setError(errorMessage(nextError))
      return false
    } finally {
      actionLock.current = false
      setLoading(false)
    }
  }, [projectId, refresh])

  const clearError = useCallback(() => setError(undefined), [])
  const clearFeedback = useCallback(() => { setError(undefined); setSuccess(undefined) }, [])

  const selectDesignCandidate = useCallback((candidateId: string) => update(() => workflowRepository.selectDesignCandidate(projectId, projectVersion, candidateId), '设计候选方案已保存。'), [projectId, projectVersion, update])
  const generateDesignDraft = useCallback(() => update(() => workflowRepository.generateDesignDraft(projectId, projectVersion), '设计决策草稿已由服务端生成并保存。'), [projectId, projectVersion, update])
  const submitDesign = useCallback(() => update(() => workflowRepository.submitDesign(projectId, projectVersion), '设计决策已提交负责人确认。'), [projectId, projectVersion, update])
  const confirmDesignRules = useCallback((confirmer: string) => update(() => workflowRepository.confirmDesignRules(projectId, projectVersion, confirmer), '计算规则已确认并记录。'), [projectId, projectVersion, update])
  const confirmDesign = useCallback((confirmer: string) => update(() => workflowRepository.confirmDesign(projectId, projectVersion, confirmer), '设计决策已确认，概算工作项已建立。'), [projectId, projectVersion, update])
  const generateBudget = useCallback((options?: BudgetGenerateOptions) => update(() => workflowRepository.generateBudget(projectId, projectVersion, options), '概算已由服务端生成并保存。'), [projectId, projectVersion, update])
  const submitBudget = useCallback((acknowledgeQuoteDate = false) => update(() => workflowRepository.submitBudget(projectId, projectVersion, acknowledgeQuoteDate), '概算已提交技术确认。'), [projectId, projectVersion, update])
  const confirmBudget = useCallback((confirmer: string) => update(() => workflowRepository.confirmBudget(projectId, projectVersion, confirmer), '概算已确认。'), [projectId, projectVersion, update])
  const generateDeliverables = useCallback(() => update(() => workflowRepository.generateDeliverables(projectId, projectVersion), '成果包已生成并保存。'), [projectId, projectVersion, update])
  const checkDeliverables = useCallback(() => update(() => workflowRepository.checkDeliverables(projectId, projectVersion), '成果一致性检查已完成。'), [projectId, projectVersion, update])
  const submitDeliverables = useCallback(() => update(() => workflowRepository.submitDeliverables(projectId, projectVersion), '成果包已提交评审。'), [projectId, projectVersion, update])
  const saveDeliverablePreview = useCallback(async (content: string) => {
    if (!projectId) {
      const nextError = new Error('请先选择一个项目。')
      setError(nextError.message)
      throw nextError
    }
    try {
      const nextDeliverables = await workflowRepository.saveDeliverablePreview(projectId, projectVersion, content)
      setDeliverables(nextDeliverables)
      setError(undefined)
      return nextDeliverables
    } catch (nextError) {
      setError(errorMessage(nextError))
      throw nextError
    }
  }, [projectId, projectVersion])
  const initializeReview = useCallback(() => update(() => workflowRepository.initializeReview(projectId, projectVersion), '评审记录已建立。'), [projectId, projectVersion, update])
  const openReview = useCallback((reviewer: string) => update(() => workflowRepository.openReview(projectId, projectVersion, reviewer), '评审已发起。'), [projectId, projectVersion, update])
  const returnReview = useCallback((comment: string, reviewer: string) => update(() => workflowRepository.returnReview(projectId, projectVersion, comment, reviewer), '评审意见已保存。'), [projectId, projectVersion, update])
  const startModification = useCallback(() => update(() => workflowRepository.startModification(projectId, projectVersion), '项目已进入修改处理。'), [projectId, projectVersion, update])
  const resolveReviewIssue = useCallback((issueId: string, response: string) => update(() => workflowRepository.resolveReviewIssue(projectId, projectVersion, issueId, response), '修改意见回应已保存。'), [projectId, projectVersion, update])
  const resubmitReview = useCallback(() => update(() => workflowRepository.resubmitReview(projectId, projectVersion), '成果已重新提交评审。'), [projectId, projectVersion, update])
  const approveReview = useCallback((signer: string, signatureDataUrl?: string) => update(() => workflowRepository.approveReview(projectId, projectVersion, signer, signatureDataUrl), '评审已完成签字。'), [projectId, projectVersion, update])

  return { designDecision, budget, deliverables, review, auditEvents, loading, error, success, clearError, clearFeedback, refresh, selectDesignCandidate, generateDesignDraft, submitDesign, confirmDesignRules, confirmDesign, generateBudget, submitBudget, confirmBudget, generateDeliverables, checkDeliverables, submitDeliverables, saveDeliverablePreview, initializeReview, openReview, returnReview, startModification, resolveReviewIssue, resubmitReview, approveReview }
}
