export type ProjectStatus = 'DRAFT' | 'NEEDS_CONFIRMATION' | 'READY_FOR_DATA'

export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
  DRAFT: '草稿',
  NEEDS_CONFIRMATION: '待确认',
  READY_FOR_DATA: '可进入数据接入',
}

export type ProjectArchiveField =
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

export interface ProjectArchiveForm {
  projectName: string
  projectType: string
  constructionUnit: string
  constructionLocation: string
  plannedArea: string
  startDate: string
  endDate: string
  investment: string
  overallGoal: string
  deliveryScope: string
}

export interface ProjectArchive {
  id: string
  version: number
  status: ProjectStatus
  form: ProjectArchiveForm
  fieldSources: Record<ProjectArchiveField, string>
  createdAt: string
  updatedAt: string
}

export const EMPTY_PROJECT_ARCHIVE_FORM: ProjectArchiveForm = {
  projectName: '',
  projectType: '',
  constructionUnit: '',
  constructionLocation: '',
  plannedArea: '',
  startDate: '',
  endDate: '',
  investment: '',
  overallGoal: '',
  deliveryScope: '',
}

export const PROJECT_FIELD_LABELS: Record<ProjectArchiveField, string> = {
  projectName: '项目名称',
  projectType: '项目类型',
  constructionUnit: '建设单位',
  constructionLocation: '建设地点',
  plannedArea: '计划面积（公顷）',
  startDate: '建设开始日期',
  endDate: '建设结束日期',
  investment: '计划投资（万元）',
  overallGoal: '总体目标',
  deliveryScope: '交付范围',
}

export const REQUIRED_PROJECT_FIELDS: ProjectArchiveField[] = [
  'projectName',
  'projectType',
  'constructionUnit',
  'constructionLocation',
  'plannedArea',
  'startDate',
  'endDate',
  'overallGoal',
  'deliveryScope',
]

