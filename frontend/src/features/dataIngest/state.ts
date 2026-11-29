import { useCallback, useEffect, useRef, useState } from 'react'
import { dataIngestRepository } from './repository'
import type { AuditEvent, DataPackage, DatasetType, TaskBookFields } from './types'

export interface DataIngestState {
  dataPackage?: DataPackage
  auditEvents: AuditEvent[]
  loadedProjectId: string
  error?: string
  success?: string
  uploadingType?: DatasetType
  busyAction?: 'upload' | 'taskBook' | 'spatial' | 'acknowledge' | 'confirm'
  clearFeedback: () => void
  showError: (message: string) => void
  upload: (type: DatasetType, file: File) => Promise<boolean>
  confirmTaskBook: (fields: TaskBookFields) => Promise<boolean>
  refreshSpatial: () => Promise<boolean>
  acknowledgeIssues: () => Promise<boolean>
  confirmData: () => Promise<boolean>
}

export function useDataIngestState(projectId: string, _projectVersion: number): DataIngestState {
  const [dataPackage, setDataPackage] = useState<DataPackage>()
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([])
  const [loadedProjectId, setLoadedProjectId] = useState('')
  const [error, setError] = useState<string>()
  const [success, setSuccess] = useState<string>()
  const [uploadingType, setUploadingType] = useState<DatasetType>()
  const [busyAction, setBusyAction] = useState<DataIngestState['busyAction']>()
  const actionLock = useRef(false)

  const refresh = useCallback(async () => {
    if (!projectId) {
      setDataPackage(undefined)
      setAuditEvents([])
      setLoadedProjectId('')
      return
    }
    try {
      const next = await dataIngestRepository.get(projectId)
      setDataPackage(next)
      setAuditEvents(await dataIngestRepository.listAuditEvents(projectId))
      setError(undefined)
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '数据接入页面加载失败，请稍后重试。')
    } finally {
      setLoadedProjectId(projectId)
    }
  }, [projectId])

  useEffect(() => { void refresh() }, [refresh])

  const updatePackage = useCallback(async (
    action: () => Promise<DataPackage>,
    successMessage: string,
    actionKey: NonNullable<DataIngestState['busyAction']>,
  ): Promise<boolean> => {
    if (!projectId) {
      setSuccess(undefined)
      setError('请先选择一个项目。')
      return false
    }
    if (actionLock.current) return false
    actionLock.current = true
    setBusyAction(actionKey)
    try {
      const next = await action()
      setDataPackage(next)
      setAuditEvents(await dataIngestRepository.listAuditEvents(projectId))
      setError(undefined)
      setSuccess(successMessage)
      return true
    } catch (nextError) {
      setSuccess(undefined)
      setError(nextError instanceof Error ? nextError.message : '数据接入操作未完成，请稍后重试。')
      return false
    } finally {
      actionLock.current = false
      setBusyAction(undefined)
    }
  }, [projectId])

  const showError = useCallback((message: string) => {
    setSuccess(undefined)
    setError(message)
  }, [])

  const upload = useCallback(async (type: DatasetType, file: File) => {
    if (actionLock.current) return false
    setUploadingType(type)
    try {
      return await updatePackage(() => dataIngestRepository.upload(projectId, type, file), `${file.name} 已上传，服务端正在使用真实文件进行检查。`, 'upload')
    } finally {
      setUploadingType(undefined)
    }
  }, [projectId, updatePackage])

  const confirmTaskBook = useCallback((fields: TaskBookFields) => updatePackage(() => dataIngestRepository.confirmTaskBook(projectId, fields), '任务书关键字段已保存并确认。', 'taskBook'), [projectId, updatePackage])
  const acknowledgeIssues = useCallback(() => updatePackage(() => dataIngestRepository.acknowledgeIssues(projectId), '质量提示已确认，请继续完成数据包确认。', 'acknowledge'), [projectId, updatePackage])
  const confirmData = useCallback(() => updatePackage(() => dataIngestRepository.confirm(projectId), '数据包已确认，可以进入设计。', 'confirm'), [projectId, updatePackage])
  const refreshSpatial = useCallback(() => updatePackage(() => dataIngestRepository.refreshSpatial(projectId), 'GIS 解析已重新执行，服务端结果已更新。', 'spatial'), [projectId, updatePackage])
  const clearFeedback = useCallback(() => { setError(undefined); setSuccess(undefined) }, [])

  return { dataPackage, auditEvents, loadedProjectId, error, success, uploadingType, busyAction, clearFeedback, showError, upload, confirmTaskBook, refreshSpatial, acknowledgeIssues, confirmData }
}

export function dataPackageProgress(dataPackage?: DataPackage): number {
  if (!dataPackage || dataPackage.status === 'EMPTY') return 0
  if (dataPackage.status === 'READY_FOR_DESIGN') return 100
  if (dataPackage.status === 'NEEDS_CONFIRMATION') return 78
  return 45
}
