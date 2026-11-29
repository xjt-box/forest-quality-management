export type WorkflowSourceMode = 'backend'

export type DesignDecisionStatus = 'DRAFT' | 'NEEDS_CONFIRMATION' | 'CONFIRMED' | 'BLOCKED'
export type BudgetStatus = 'DRAFT' | 'NEEDS_CONFIRMATION' | 'CONFIRMED' | 'BLOCKED'
export type DeliverableStatus = 'DRAFT' | 'NEEDS_CHECK' | 'READY_FOR_REVIEW' | 'SUBMITTED' | 'BLOCKED'
export type ReviewStatus = 'DRAFT' | 'IN_REVIEW' | 'RETURNED' | 'MODIFYING' | 'APPROVED' | 'BLOCKED'

export type WorkflowCheckStatus = 'PASS' | 'WARNING' | 'BLOCKED'

export interface WorkflowRecordBase {
  id: string
  projectId: string
  projectVersion: number
  sourceMode: WorkflowSourceMode
  version: number
  createdAt: string
  updatedAt: string
}

export interface WorkflowGateCheck {
  key: string
  label: string
  status: WorkflowCheckStatus
  detail: string
  ruleRefs?: string[]
  sourceUrl?: string
  sourceReference?: string
  sourceMode: WorkflowSourceMode
}

export interface SpeciesCandidate {
  id: string
  name: string
  composition: string
  habitatBasis: string
  target: string
  sourceMode: WorkflowSourceMode
}

export interface DesignParameter {
  key: string
  label: string
  value: string
  range: string
  constraint: string
  basis: string
  sourceMode: WorkflowSourceMode
}

export interface SmallClassDesignRow {
  smallClassId: string
  areaMu: string
  areaHa: string
  landType: string
  forestType: string
  forestTypeCategory?: 'PUBLIC' | 'COMMERCIAL' | 'UNKNOWN'
  forestTypeLabel?: string
  dominantSpecies: string
  speciesComposition: string
  speciesCompositionSource?: 'speciesComposition' | 'dominantSpecies'
  closure: string
  ageGroup: string
  slope: string
  averageTreeCountPerHa?: string
  averageVolumePerHa?: string
  targetClosure?: string
  beforeTreeCount?: string
  afterTreeCount?: string
  thinningTreeCount?: string
  beforeVolume?: string
  thinningVolume?: string
  outputVolume?: string
  afterVolume?: string
  thinningRate?: string
  thinningRateBasis?: string
  thinningMethod?: string
  thinningCalculationBasis?: string
  requestedOperationType: string
  status: string
}

export interface DesignCalculationRules {
  publicForestThinningRate: number
  commercialForestThinningRate: number
  targetClosure: number
  thinningRateRange: {
    min: number
    max: number
  }
  outputVolumeRate: number
  residualMassPerHarvestVolume: number
  residualMassUnit: string
  confirmed: boolean
  confirmedBy?: string
  confirmedAt?: string
  source: string
}

export interface DesignDecision extends WorkflowRecordBase {
  status: DesignDecisionStatus
  ruleCatalogId?: string
  ruleVersion?: string
  ruleRefs?: string[]
  operationType: string
  goal: string
  dataPackageId: string
  gateChecks: WorkflowGateCheck[]
  speciesCandidates: SpeciesCandidate[]
  selectedCandidateId?: string
  parameters: DesignParameter[]
  smallClassPlans?: SmallClassDesignRow[]
  calculationRules?: DesignCalculationRules
  pendingConfirmations: string[]
  diagnosisId?: string
  diagnosisVersion?: number
  selectedSmallClassIds?: string[]
  confirmedBy?: string
  confirmedAt?: string
}

export interface BudgetLineItem {
  id: string
  workItem: string
  unit: string
  quantity: string
  unitPrice: string
  slopeFactor: string
  subtotal: string
  quotaBasis: string
  priceSource: string
  sourceMode: WorkflowSourceMode
  calculationBasis?: string
  costBreakdown?: BudgetCostBreakdown
  smallClassId?: string
  areaMu?: string
  areaHa?: string
  averageTreeCountPerHa?: string
  averageVolumePerHa?: string
  targetClosure?: string
  beforeTreeCount?: string
  afterTreeCount?: string
  thinningTreeCount?: string
  beforeVolume?: string
  thinningVolume?: string
  outputVolume?: string
  afterVolume?: string
  residualMass?: string
  thinningRate?: string
  thinningRateBasis?: string
  forestTypeCategory?: 'PUBLIC' | 'COMMERCIAL' | 'UNKNOWN'
  forestTypeLabel?: string
  budgetSection?: string
  quantityBasis?: string
  feeBreakdown?: BudgetFeeBreakdown
}

export interface BudgetPendingItem {
  workItem: string
  quotaCode: string
  unit: string
  reason: string
}

export interface BudgetCostBreakdown {
  labor: string
  material: string
  machine: string
  management: string
  profit: string
  tax: string
}

export interface BudgetFeeBreakdown {
  directCost: string
  indirectCost: string
  enterpriseManagement: string
  safetyMeasure: string
  winterRain: string
  management: string
  profit: string
  tax: string
}

export interface BudgetQuantitySummary {
  pricedAreaHa?: string
  pricedAreaMu?: string
  smallClassCount: string
  estimatedSmallClassCount: string
  areaMu: string
  areaHa: string
  beforeTreeCount: string
  thinningTreeCount: string
  afterTreeCount: string
  beforeVolume: string
  thinningVolume: string
  outputVolume: string
  residualMass: string
  afterVolume: string
}

export interface BudgetSnapshot extends WorkflowRecordBase {
  pricingMode?: 'MANUAL_MU' | 'UPLOADED_BASIS'
  manualRates?: { operationType: string; unitPrice: string }[]
  requiresRecalculation?: boolean
  quantityRuleVersion?: string
  status: BudgetStatus
  decisionId: string
  decisionVersion: number
  quotaVersion: string
  quoteDate: string
  quoteSource: string
  quoteStale: boolean
  quoteDateAcknowledged?: boolean
  quoteDateAcknowledgedBy?: string
  quoteDateAcknowledgedAt?: string
  lineItems: BudgetLineItem[]
  pendingItems?: BudgetPendingItem[]
  quantitySummary?: BudgetQuantitySummary
  costBreakdown: BudgetCostBreakdown
  investmentBreakdown?: BudgetFeeBreakdown
  total: string
  notes: string[]
  confirmedBy?: string
  confirmedAt?: string
}

export interface BudgetGenerateOptions {
  pricingMode: 'MANUAL_MU' | 'UPLOADED_BASIS'
  designVersion?: number
  manualRates?: { operationType: string; unitPrice: string }[]
}

export interface ManualPricingContext {
  designVersion: number
  groups: { operationType: string; smallClassCount: number; areaHa: number; areaMu: number }[]
}

export type DeliverableArtifactStatus = 'READY' | 'PENDING' | 'BLOCKED'

export interface DeliverableArtifact {
  key: string
  label: string
  format: string
  status: DeliverableArtifactStatus
  version: string
  note: string
  sourceMode: WorkflowSourceMode
  fileName?: string
  downloadPath?: string
}

export interface DocumentPreview {
  artifactKey: string
  title: string
  content: string
  savedAt?: string
  savedBy?: string
  saveWarning?: string
}

export interface ConsistencyCheck {
  key: string
  label: string
  status: WorkflowCheckStatus
  detail: string
  sourceMode: WorkflowSourceMode
}

export interface DeliverablePackage extends WorkflowRecordBase {
  status: DeliverableStatus
  decisionId: string
  decisionVersion: number
  budgetId: string
  budgetVersion: number
  artifacts: DeliverableArtifact[]
  consistencyChecks: ConsistencyCheck[]
  pendingIssues: string[]
  documentPreview?: DocumentPreview
  generatedAt?: string
  checkedAt?: string
  submittedAt?: string
}

export type ReviewIssueStatus = 'OPEN' | 'RESOLVED'

export interface ReviewIssue {
  id: string
  label: string
  detail: string
  status: ReviewIssueStatus
  response?: string
  sourceMode: WorkflowSourceMode
}

export interface ReviewChecklistItem {
  key: string
  label: string
  status: WorkflowCheckStatus
  detail: string
  sourceMode: WorkflowSourceMode
}

export type ReviewCommentType = 'RETURN' | 'RESPONSE' | 'COMMENT'

export interface ReviewComment {
  id: string
  type: ReviewCommentType
  text: string
  actor: string
  actorRole?: string
  createdAt: string
}

export interface ReviewRecord extends WorkflowRecordBase {
  status: ReviewStatus
  deliverableId: string
  deliverableVersion: number
  checklist: ReviewChecklistItem[]
  issues: ReviewIssue[]
  comments: ReviewComment[]
  reviewerName?: string
  signerName?: string
  openedAt?: string
  approvedAt?: string
}

export type WorkflowEntityType = 'designDecision' | 'budget' | 'deliverables' | 'review' | 'diagnosis'

export interface WorkflowAuditEvent {
  id: string
  entityType: WorkflowEntityType
  entityId: string
  action: string
  actor: string
  timestamp: string
  projectId: string
  projectVersion: number
  version: number
  sourceMode: WorkflowSourceMode
  details: string
}

export const DESIGN_DECISION_STATUS_LABEL: Record<DesignDecisionStatus, string> = {
  DRAFT: '设计初稿',
  NEEDS_CONFIRMATION: '待负责人确认',
  CONFIRMED: '设计已确认',
  BLOCKED: '已阻塞',
}

export const BUDGET_STATUS_LABEL: Record<BudgetStatus, string> = {
  DRAFT: '概算草稿',
  NEEDS_CONFIRMATION: '待技术确认',
  CONFIRMED: '概算已确认',
  BLOCKED: '已阻塞',
}

export const DELIVERABLE_STATUS_LABEL: Record<DeliverableStatus, string> = {
  DRAFT: '待生成成果',
  NEEDS_CHECK: '待一致性检查',
  READY_FOR_REVIEW: '可提交评审',
  SUBMITTED: '已提交评审',
  BLOCKED: '已阻塞',
}

export const REVIEW_STATUS_LABEL: Record<ReviewStatus, string> = {
  DRAFT: '待发起评审',
  IN_REVIEW: '评审中',
  RETURNED: '已退回修改',
  MODIFYING: '修改处理中',
  APPROVED: '已签字确认',
  BLOCKED: '已阻塞',
}

export const WORKFLOW_SOURCE_LABEL = '服务端结果'
