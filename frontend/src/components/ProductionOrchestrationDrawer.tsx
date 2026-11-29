import { useCallback, useEffect, useState } from 'react'
import { CloseOutlined } from '@ant-design/icons'
import { productionApi } from '@/production/api'
import type { WorkflowAuditEvent } from '@/features/workflow/types'
import './OrchestrationDrawer.css'

interface Props {
  open: boolean
  projectId: string
  onClose: () => void
}

export function ProductionOrchestrationDrawer({ open, projectId, onClose }: Props) {
  const [events, setEvents] = useState<WorkflowAuditEvent[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(() => {
    if (!projectId) return
    setLoading(true)
    void productionApi.getWorkflow(projectId)
      .then((snapshot) => { setEvents(snapshot.auditEvents || []); setError('') })
      .catch((nextError: unknown) => setError(nextError instanceof Error ? nextError.message : '编排记录加载失败。'))
      .finally(() => setLoading(false))
  }, [projectId])

  useEffect(() => {
    if (open) load()
  }, [open, load])

  if (!open) return null

  return (
    <div className="orch" role="dialog" aria-label="主Agent编排过程">
      <button type="button" className="orch__backdrop" aria-label="关闭编排" onClick={onClose} />
      <aside className="orch__panel glass-panel anim-fade-up">
        <header className="orch__head">
          <div>
            <strong>主Agent 编排过程</strong>
            <span>项目版本审计记录</span>
          </div>
          <button type="button" className="orch__close btn-press" title="关闭编排" aria-label="关闭编排" onClick={onClose}><CloseOutlined /></button>
        </header>
        <div className="orch__status">状态 · <em data-status={loading ? 'running' : 'done'}>{loading ? '读取中' : '服务端记录'}</em></div>
        {error ? <p className="orch__empty">{error}</p> : events.length ? (
          <ol className="orch__steps">
            {events.map((event) => (
              <li key={event.id} className="orch__step is-done" data-kind={event.entityType}>
                <span className="orch__kind">{event.entityType}</span>
                <span className="orch__label">{event.action} · {event.details}</span>
                <span className="orch__sub">{event.actor}</span>
              </li>
            ))}
          </ol>
        ) : <p className="orch__empty">完成服务端操作后，编排记录会显示在这里。</p>}
        <footer className="orch__controls">
          <button type="button" className="btn-press primary" onClick={load} disabled={loading}>刷新记录</button>
        </footer>
      </aside>
    </div>
  )
}
