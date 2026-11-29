import { apiRequest, uploadFile } from '@/lib/api'
import type { AuditEvent, DataPackage, DatasetType, TaskBookFields } from './types'

interface AuditListResponse {
  items: AuditEvent[]
}

export interface DataIngestRepository {
  get(projectId: string): Promise<DataPackage>
  upload(projectId: string, type: DatasetType, file: File): Promise<DataPackage>
  confirmTaskBook(projectId: string, fields: TaskBookFields, actor?: string): Promise<DataPackage>
  refreshSpatial(projectId: string, actor?: string): Promise<DataPackage>
  acknowledgeIssues(projectId: string, actor?: string): Promise<DataPackage>
  confirm(projectId: string, actor?: string): Promise<DataPackage>
  listAuditEvents(projectId: string): Promise<AuditEvent[]>
}

export const dataIngestRepository: DataIngestRepository = {
  get(projectId) {
    return apiRequest<DataPackage>(`/projects/${encodeURIComponent(projectId)}/data-package`)
  },

  upload(projectId, type, file) {
    return uploadFile<DataPackage>(`/projects/${encodeURIComponent(projectId)}/data-package/datasets/${type}`, file)
  },

  confirmTaskBook(projectId, fields, actor = '系统用户') {
    return apiRequest<DataPackage>(`/projects/${encodeURIComponent(projectId)}/data-package/datasets/TASK_BOOK/confirm`, {
      method: 'POST',
      body: JSON.stringify({ fields, actor }),
    })
  },

  refreshSpatial(projectId, actor = '系统用户') {
    return apiRequest<DataPackage>(`/projects/${encodeURIComponent(projectId)}/data-package/spatial/refresh`, {
      method: 'POST',
      body: JSON.stringify({ actor }),
    })
  },

  acknowledgeIssues(projectId, actor = '系统用户') {
    return apiRequest<DataPackage>(`/projects/${encodeURIComponent(projectId)}/data-package/acknowledge`, {
      method: 'POST',
      body: JSON.stringify({ actor }),
    })
  },

  confirm(projectId, actor = '系统用户') {
    return apiRequest<DataPackage>(`/projects/${encodeURIComponent(projectId)}/data-package/confirm`, {
      method: 'POST',
      body: JSON.stringify({ actor }),
    })
  },

  async listAuditEvents(projectId) {
    const response = await apiRequest<AuditListResponse>(`/projects/${encodeURIComponent(projectId)}/data-package/audit`)
    return response.items
  },
}
