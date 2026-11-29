import { createContext } from 'react'
import type { ProjectArchive } from '@/features/projectArchive/types'

export interface ProjectContextValue {
  projects: ProjectArchive[]
  project?: ProjectArchive
  projectId: string
  loading: boolean
  error: string
  projectLoading: boolean
  projectError: string
  refreshProjects: () => Promise<void>
  selectProject: (projectId: string) => void
  openNewProject: () => void
  deleteProject: (projectId: string) => Promise<void>
}

export const ProjectContext = createContext<ProjectContextValue | undefined>(undefined)
