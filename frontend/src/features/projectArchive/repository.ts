import { apiRequest } from '@/lib/api'
import type { ProjectArchive, ProjectArchiveForm, ProjectStatus } from './types'

interface ProjectListResponse {
  items: ProjectArchive[]
}

export interface ProjectArchiveRepository {
  list(): Promise<ProjectArchive[]>
  get(id: string): Promise<ProjectArchive | undefined>
  create(form: ProjectArchiveForm, status?: ProjectStatus): Promise<ProjectArchive>
  update(id: string, form: ProjectArchiveForm, status: ProjectStatus): Promise<ProjectArchive>
}

export const projectArchiveRepository: ProjectArchiveRepository = {
  async list() {
    const response = await apiRequest<ProjectListResponse>('/projects')
    return response.items
  },

  async get(id) {
    try {
      return await apiRequest<ProjectArchive>(`/projects/${encodeURIComponent(id)}`)
    } catch (error) {
      if (error instanceof Error && 'status' in error && (error as { status?: number }).status === 404) return undefined
      throw error
    }
  },

  create(form, status = 'DRAFT') {
    return apiRequest<ProjectArchive>('/projects', {
      method: 'POST',
      body: JSON.stringify({ form, status }),
    })
  },

  update(id, form, status) {
    return apiRequest<ProjectArchive>(`/projects/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ form, status }),
    })
  },
}
