import { apiRequest, uploadFile } from '@/lib/api'
import type { ProjectArchive, ProjectArchiveForm, ProjectStatus } from '@/features/projectArchive/types'
import type { DataPackage, DatasetType } from '@/features/dataIngest/types'
import type { TerrainSurface } from '@/terrain/terrainData'
import type { WorkflowAuditEvent, DesignDecision, BudgetSnapshot, DeliverablePackage, ReviewRecord } from '@/features/workflow/types'

export interface ParcelRecord {
  id: string
  name: string
  area: string
  areaMu: string
  areaSourceField: string
  areaSourceUnit: string
  landType: string
  forestType: string
  dominantSpeciesCode: string
  dominantSpecies: string
  speciesComposition: string
  speciesCompositionSource?: 'speciesComposition' | 'dominantSpecies'
  closure: string
  ageGroup: string
  slope: string
  aspect: string
  origin: string
  averageDBH: string
  averageHeight: string
  pestZone: string
  gate: { checks: Array<{ key: string; label: string; result: string; pass: boolean; sourceUrl?: string; sourceReference?: string }>; pass: boolean }
  geometry?: unknown
}

export interface AgentRuntime {
  id: string
  name: string
  status: 'idle' | 'running' | 'done' | 'blocked'
  currentTask: string
}

export interface WorkflowSnapshot {
  designDecision?: DesignDecision
  budget?: BudgetSnapshot
  deliverables?: DeliverablePackage
  review?: ReviewRecord
  auditEvents: WorkflowAuditEvent[]
}

export interface AgentListResponse { items: AgentRuntime[] }
export interface ParcelListResponse { items: ParcelRecord[]; sourceMode: 'backend'; spatial?: { available: boolean; detail: string } }

export function terrainSurfaceFromPackage(dataPackage?: DataPackage): TerrainSurface | undefined {
  const terrain = dataPackage?.demJob.spatialTask?.terrain
  if (!terrain || terrain.status !== 'READY' || !terrain.width || !terrain.height || !terrain.values || terrain.min == null || terrain.max == null) return undefined
  return { status: 'READY', source: terrain.source, width: terrain.width, height: terrain.height, values: terrain.values, min: terrain.min, max: terrain.max, noData: terrain.noData, generatedAt: terrain.generatedAt }
}

export interface ProjectAreaBasis {
  areaHa?: number
  source: '任务书范围' | '任务书计划面积字段' | '项目档案'
  taskBookAreaHa?: number
  taskBookAreaMu?: number
  archiveAreaHa?: number
}

export function projectAreaBasis(project?: ProjectArchive, dataPackage?: DataPackage): ProjectAreaBasis {
  const taskBook = dataPackage?.datasets.find((dataset) => dataset.type === 'TASK_BOOK')
  const metadataScope = taskBook?.metadata?.scope as { plannedAreaHa?: number; plannedAreaMu?: number } | undefined
  const scope = taskBook?.qualityReport?.scope || metadataScope
  const extractedFields = taskBook?.qualityReport?.extractedFields || (taskBook?.metadata?.extractedFields as Record<string, string> | undefined)
  const scopeAreaHa = Number(scope?.plannedAreaHa)
  const fieldAreaHa = Number(extractedFields?.plannedArea)
  const archiveAreaHa = Number(project?.form.plannedArea)
  const taskBookScopeAreaHa = Number.isFinite(scopeAreaHa) && scopeAreaHa > 0 ? scopeAreaHa : undefined
  const taskBookFieldAreaHa = Number.isFinite(fieldAreaHa) && fieldAreaHa > 0 ? fieldAreaHa : undefined
  const archiveArea = Number.isFinite(archiveAreaHa) && archiveAreaHa > 0 ? archiveAreaHa : undefined
  const taskBookAreaHa = taskBookScopeAreaHa ?? taskBookFieldAreaHa
  const taskBookAreaMu = Number(scope?.plannedAreaMu)
  return {
    areaHa: taskBookAreaHa ?? archiveArea,
    source: taskBookScopeAreaHa != null ? '任务书范围' : taskBookFieldAreaHa != null ? '任务书计划面积字段' : '项目档案',
    taskBookAreaHa,
    taskBookAreaMu: Number.isFinite(taskBookAreaMu) && taskBookAreaMu > 0 ? taskBookAreaMu : undefined,
    archiveAreaHa: archiveArea,
  }
}

export const productionApi = {
  listProjects() {
    return apiRequest<{ items: ProjectArchive[] }>('/projects').then((response) => response.items)
  },
  getProject(projectId: string) {
    return apiRequest<ProjectArchive>(`/projects/${encodeURIComponent(projectId)}`)
  },
  createProject(form: ProjectArchiveForm, status: ProjectStatus = 'DRAFT') {
    return apiRequest<ProjectArchive>('/projects', { method: 'POST', body: JSON.stringify({ form, status }) })
  },
  updateProject(projectId: string, form: ProjectArchiveForm, status: ProjectStatus) {
    return apiRequest<ProjectArchive>(`/projects/${encodeURIComponent(projectId)}`, { method: 'PATCH', body: JSON.stringify({ form, status }) })
  },
  deleteProject(projectId: string) {
    return apiRequest<{ id: string; deleted: true; cleanupPending: boolean }>(`/projects/${encodeURIComponent(projectId)}`, { method: 'DELETE' })
  },
  getDataPackage(projectId: string) {
    return apiRequest<DataPackage>(`/projects/${encodeURIComponent(projectId)}/data-package`)
  },
  uploadDataset(projectId: string, type: DatasetType, file: File) {
    return uploadFile<DataPackage>(`/projects/${encodeURIComponent(projectId)}/data-package/datasets/${type}`, file)
  },
  refreshSpatial(projectId: string) {
    return apiRequest<DataPackage>(`/projects/${encodeURIComponent(projectId)}/data-package/spatial/refresh`, { method: 'POST', body: JSON.stringify({ actor: '系统用户' }) })
  },
  acknowledgeData(projectId: string) {
    return apiRequest<DataPackage>(`/projects/${encodeURIComponent(projectId)}/data-package/acknowledge`, { method: 'POST', body: JSON.stringify({ actor: '系统用户' }) })
  },
  confirmData(projectId: string) {
    return apiRequest<DataPackage>(`/projects/${encodeURIComponent(projectId)}/data-package/confirm`, { method: 'POST', body: JSON.stringify({ actor: '系统用户' }) })
  },
  getDataAudit(projectId: string) {
    return apiRequest<{ items: Array<{ action: string; actor: string; actorRole?: string; timestamp: string; details: string }> }>(`/projects/${encodeURIComponent(projectId)}/data-package/audit`).then((response) => response.items)
  },
  getWorkflow(projectId: string) {
    return apiRequest<WorkflowSnapshot>(`/projects/${encodeURIComponent(projectId)}/workflow`)
  },
  getAgents(projectId: string) {
    return apiRequest<AgentListResponse>(`/projects/${encodeURIComponent(projectId)}/agents`).then((response) => response.items)
  },
  getParcels(projectId: string) {
    return apiRequest<ParcelListResponse>(`/projects/${encodeURIComponent(projectId)}/parcels`)
  },
}

export function projectQuery(projectId: string) {
  return `?projectId=${encodeURIComponent(projectId)}`
}
