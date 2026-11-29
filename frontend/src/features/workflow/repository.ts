import { apiRequest } from '@/lib/api'
import type * as WorkflowTypes from './types'

export class WorkflowError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WorkflowError'
  }
}

export interface WorkflowSnapshot {
  designDecision?: WorkflowTypes.DesignDecision
  budget?: WorkflowTypes.BudgetSnapshot
  deliverables?: WorkflowTypes.DeliverablePackage
  review?: WorkflowTypes.ReviewRecord
  auditEvents: WorkflowTypes.WorkflowAuditEvent[]
}

interface DesignResponse {
  designDecision: WorkflowTypes.DesignDecision
}

interface BudgetResponse {
  budget: WorkflowTypes.BudgetSnapshot
}

interface DeliverableResponse {
  deliverables: WorkflowTypes.DeliverablePackage
}

interface ReviewResponse {
  review: WorkflowTypes.ReviewRecord
}

const pathFor = (projectId: string, suffix = '') => `/projects/${encodeURIComponent(projectId)}/workflow${suffix}`

async function designAction(projectId: string, action: string, body: Record<string, unknown> = {}) {
  const response = await apiRequest<DesignResponse>(pathFor(projectId, `/design/${action}`), {
    method: 'POST',
    body: JSON.stringify(body),
  })
  return response.designDecision
}

async function budgetAction(projectId: string, action: string, body: Record<string, unknown> = {}) {
  const response = await apiRequest<BudgetResponse>(pathFor(projectId, `/budget/${action}`), {
    method: 'POST',
    body: JSON.stringify(body),
  })
  return response.budget
}

async function deliverablesAction(projectId: string, action: string, body: Record<string, unknown> = {}) {
  const response = await apiRequest<DeliverableResponse>(pathFor(projectId, `/deliverables/${action}`), {
    method: 'POST',
    body: JSON.stringify(body),
  })
  return response.deliverables
}

export const workflowRepository = {
  getSnapshot(projectId: string) {
    return apiRequest<WorkflowSnapshot>(pathFor(projectId))
  },
  generateDesignDraft(projectId: string, _projectVersion: number) {
    return designAction(projectId, 'generate')
  },
  selectDesignCandidate(projectId: string, _projectVersion: number, candidateId: string) {
    return designAction(projectId, 'select', { candidateId })
  },
  submitDesign(projectId: string, _projectVersion: number) {
    return designAction(projectId, 'submit')
  },
  confirmDesign(projectId: string, _projectVersion: number, confirmer: string) {
    return designAction(projectId, 'confirm', { actor: confirmer })
  },
  confirmDesignRules(projectId: string, _projectVersion: number, confirmer: string) {
    return designAction(projectId, 'confirm-rules', { actor: confirmer })
  },
  getManualPricingContext(projectId: string) {
    return apiRequest<WorkflowTypes.ManualPricingContext>(pathFor(projectId, '/budget/pricing-context'))
  },
  generateBudget(projectId: string, _projectVersion: number, options?: WorkflowTypes.BudgetGenerateOptions) {
    return budgetAction(projectId, 'generate', options ? { ...options } : {})
  },
  submitBudget(projectId: string, _projectVersion: number, acknowledgeQuoteDate = false) {
    return budgetAction(projectId, 'submit', { acknowledgeQuoteDate })
  },
  confirmBudget(projectId: string, _projectVersion: number, confirmer: string) {
    return budgetAction(projectId, 'confirm', { actor: confirmer })
  },
  generateDeliverables(projectId: string, _projectVersion: number) {
    return deliverablesAction(projectId, 'generate', { actor: '系统用户' })
  },
  checkDeliverables(projectId: string, _projectVersion: number) {
    return deliverablesAction(projectId, 'check', { actor: '系统用户' })
  },
  submitDeliverables(projectId: string, _projectVersion: number) {
    return deliverablesAction(projectId, 'submit', { actor: '系统用户' })
  },
  saveDeliverablePreview(projectId: string, _projectVersion: number, content: string) {
    const response = apiRequest<DeliverableResponse>(pathFor(projectId, '/deliverables/preview'), {
      method: 'PATCH',
      body: JSON.stringify({ content, actor: '系统用户' }),
    })
    return response.then((result) => result.deliverables)
  },
  initializeReview(projectId: string, _projectVersion: number) {
    return apiRequest<ReviewResponse>(pathFor(projectId, '/review/initialize'), { method: 'POST', body: JSON.stringify({ actor: '系统用户' }) }).then((response) => response.review)
  },
  openReview(projectId: string, _projectVersion: number, reviewer: string) {
    return apiRequest<ReviewResponse>(pathFor(projectId, '/review/open'), { method: 'POST', body: JSON.stringify({ reviewer, actor: reviewer }) }).then((response) => response.review)
  },
  returnReview(projectId: string, _projectVersion: number, comment: string, reviewer: string) {
    return apiRequest<ReviewResponse>(pathFor(projectId, '/review/return'), { method: 'POST', body: JSON.stringify({ comment, reviewer, actor: reviewer }) }).then((response) => response.review)
  },
  startModification(projectId: string, _projectVersion: number) {
    return apiRequest<ReviewResponse>(pathFor(projectId, '/review/modify'), { method: 'POST', body: JSON.stringify({ actor: '系统用户' }) }).then((response) => response.review)
  },
  resolveReviewIssue(projectId: string, _projectVersion: number, issueId: string, responseText: string) {
    return apiRequest<ReviewResponse>(pathFor(projectId, '/review/issue/resolve'), { method: 'POST', body: JSON.stringify({ issueId, response: responseText, actor: '系统用户' }) }).then((response) => response.review)
  },
  resubmitReview(projectId: string, _projectVersion: number) {
    return apiRequest<ReviewResponse>(pathFor(projectId, '/review/resubmit'), { method: 'POST', body: JSON.stringify({ actor: '系统用户' }) }).then((response) => response.review)
  },
  approveReview(projectId: string, _projectVersion: number, signer: string, signatureDataUrl?: string) {
    return apiRequest<ReviewResponse>(pathFor(projectId, '/review/approve'), { method: 'POST', body: JSON.stringify({ signer, actor: signer, signatureDataUrl }) }).then((response) => response.review)
  },
}
