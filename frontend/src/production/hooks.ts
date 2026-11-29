import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { productionApi } from './api'
import type { ProjectArchive } from '@/features/projectArchive/types'

export function useProjectFromQuery() {
  const [searchParams] = useSearchParams()
  const projectId = searchParams.get('projectId') || ''
  const [project, setProject] = useState<ProjectArchive>()
  const [loading, setLoading] = useState(Boolean(projectId))
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    if (!projectId) {
      setProject(undefined)
      setError('')
      setLoading(false)
      return () => { active = false }
    }
    setProject(undefined)
    setError('')
    setLoading(true)
    void productionApi.getProject(projectId)
      .then((next) => { if (active) { setProject(next); setError('') } })
      .catch((nextError: unknown) => { if (active) { setProject(undefined); setError(nextError instanceof Error ? nextError.message : '项目加载失败。') } })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [projectId])

  return { project, projectId, loading, error }
}

export function useProjectList() {
  const [projects, setProjects] = useState<ProjectArchive[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    void productionApi.listProjects()
      .then((items) => { if (active) setProjects(items) })
      .catch((nextError: unknown) => { if (active) setError(nextError instanceof Error ? nextError.message : '项目列表加载失败。') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  return { projects, loading, error }
}
