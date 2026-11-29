import { useCallback, useEffect, useMemo, useState, type PropsWithChildren } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { productionApi } from './api'
import { ProjectContext, type ProjectContextValue } from './projectContextStore'
import type { ProjectArchive } from '@/features/projectArchive/types'

const LAST_PROJECT_STORAGE_KEY = 'forest-quality:last-project-id'

function readLastProjectId() {
  try {
    return window.sessionStorage.getItem(LAST_PROJECT_STORAGE_KEY) || ''
  } catch {
    return ''
  }
}

function rememberProject(projectId: string) {
  try {
    window.sessionStorage.setItem(LAST_PROJECT_STORAGE_KEY, projectId)
  } catch {
    // 浏览器禁用会话存储时，URL 仍然是项目状态的唯一来源。
  }
}

export function ProjectProvider({ children }: PropsWithChildren) {
  const location = useLocation()
  const navigate = useNavigate()
  const [projects, setProjects] = useState<ProjectArchive[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [project, setProject] = useState<ProjectArchive>()
  const [projectLoading, setProjectLoading] = useState(false)
  const [projectError, setProjectError] = useState('')

  const projectId = useMemo(() => new URLSearchParams(location.search).get('projectId') || '', [location.search])

  const refreshProjects = useCallback(async () => {
    setLoading(true)
    try {
      const items = await productionApi.listProjects()
      setProjects(items)
      setError('')
    } catch (nextError: unknown) {
      setError(nextError instanceof Error ? nextError.message : '项目列表加载失败。')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void refreshProjects() }, [refreshProjects])

  useEffect(() => {
    let active = true
    if (!projectId) {
      setProject(undefined)
      setProjectError('')
      setProjectLoading(false)
      return () => { active = false }
    }
    setProjectLoading(true)
    setProjectError('')
    void productionApi.getProject(projectId)
      .then((nextProject) => { if (active) { setProject(nextProject); rememberProject(nextProject.id) } })
      .catch((nextError: unknown) => {
        if (active) {
          setProject(undefined)
          setProjectError(nextError instanceof Error ? nextError.message : '项目加载失败。')
        }
      })
      .finally(() => { if (active) setProjectLoading(false) })
    return () => { active = false }
  }, [projectId])

  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const isNewProject = (location.pathname === '/archive' && params.get('mode') === 'new') || location.pathname.endsWith('/project-archive/new')
    const isArchivePage = location.pathname === '/archive' || location.pathname.endsWith('/project-archive') || isNewProject
    if (projectId || isArchivePage || isNewProject || loading || !projects.length) return

    const rememberedId = readLastProjectId()
    const nextProject = projects.find((item) => item.id === rememberedId) || projects[0]
    if (!nextProject) return
    params.set('projectId', nextProject.id)
    navigate({ pathname: location.pathname, search: `?${params.toString()}` }, { replace: true })
  }, [loading, location.pathname, location.search, navigate, projectId, projects])

  const selectProject = useCallback((nextProjectId: string) => {
    if (!nextProjectId) return
    rememberProject(nextProjectId)
    const params = new URLSearchParams(location.search)
    params.set('projectId', nextProjectId)
    params.delete('mode')
    navigate({ pathname: location.pathname, search: `?${params.toString()}` })
  }, [location.pathname, location.search, navigate])

  const openNewProject = useCallback(() => {
    navigate({ pathname: '/archive', search: '?mode=new' })
  }, [navigate])

  const deleteProject = useCallback(async (deletedProjectId: string) => {
    await productionApi.deleteProject(deletedProjectId)
    const remaining = await productionApi.listProjects()
    setProjects(remaining)
    const nextProject = remaining[0]
    if (nextProject) {
      rememberProject(nextProject.id)
      navigate({ pathname: location.pathname, search: projectQueryString(nextProject.id) }, { replace: true })
    } else {
      try { window.sessionStorage.removeItem(LAST_PROJECT_STORAGE_KEY) } catch { /* URL 会回到无项目状态。 */ }
      navigate('/portal', { replace: true })
    }
  }, [location.pathname, navigate])

  const value = useMemo<ProjectContextValue>(() => ({
    projects,
    project,
    projectId,
    loading,
    error,
    projectLoading,
    projectError,
    refreshProjects,
    selectProject,
    openNewProject,
    deleteProject,
  }), [deleteProject, error, loading, openNewProject, project, projectError, projectId, projectLoading, projects, refreshProjects, selectProject])

  return <ProjectContext.Provider value={value}>{children}</ProjectContext.Provider>
}

function projectQueryString(projectId: string) {
  return `?projectId=${encodeURIComponent(projectId)}`
}
