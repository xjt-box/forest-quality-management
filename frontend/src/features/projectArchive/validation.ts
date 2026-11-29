import {
  PROJECT_FIELD_LABELS,
  REQUIRED_PROJECT_FIELDS,
  type ProjectArchiveField,
  type ProjectArchiveForm,
} from './types'

export interface ProjectArchiveValidation {
  errors: Partial<Record<ProjectArchiveField, string>>
  missingFields: string[]
}

export function validateProjectArchive(form: ProjectArchiveForm): ProjectArchiveValidation {
  const errors: Partial<Record<ProjectArchiveField, string>> = {}

  REQUIRED_PROJECT_FIELDS.forEach((field) => {
    if (!form[field].trim()) errors[field] = `${PROJECT_FIELD_LABELS[field]}不能为空`
  })

  if (form.plannedArea.trim()) {
    const area = Number(form.plannedArea)
    if (!Number.isFinite(area) || area <= 0) {
      errors.plannedArea = '计划面积需填写大于 0 的数字'
    }
  }

  if (form.investment.trim()) {
    const investment = Number(form.investment)
    if (!Number.isFinite(investment) || investment < 0) {
      errors.investment = '计划投资需填写非负数字'
    }
  }

  if (form.startDate && form.endDate && form.endDate < form.startDate) {
    errors.endDate = '建设结束日期不能早于开始日期'
  }

  return {
    errors,
    missingFields: REQUIRED_PROJECT_FIELDS
      .filter((field) => !form[field].trim())
      .map((field) => PROJECT_FIELD_LABELS[field]),
  }
}

export function completenessForProjectArchive(form: ProjectArchiveForm): number {
  const completed = REQUIRED_PROJECT_FIELDS.filter((field) => form[field].trim()).length
  return Math.round((completed / REQUIRED_PROJECT_FIELDS.length) * 100)
}

