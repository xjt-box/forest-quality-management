import { useContext } from 'react'
import { ProjectContext } from './projectContextStore'

export function useProjectContext() {
  const context = useContext(ProjectContext)
  if (!context) throw new Error('useProjectContext 必须在 ProjectProvider 内使用。')
  return context
}
