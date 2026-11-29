import { useEffect, useMemo, useState } from 'react'
import { Steps, Tag } from 'antd'
import { DatabaseOutlined, NodeIndexOutlined, PlayCircleOutlined } from '@ant-design/icons'
import { useNavigate } from 'react-router-dom'
import { useWorkflowState } from '@/features/workflow/state'
import { productionApi, projectAreaBasis, projectQuery, type AgentRuntime, type ParcelRecord } from '@/production/api'
import { useProjectFromQuery } from '@/production/hooks'
import { PACKAGE_STATUS_LABEL } from '@/features/dataIngest/types'
import { ProductionEmptyState } from '@/components/ProductionEmptyState'
import { PIPELINE_STAGES, pipelineStageFor } from '@/features/workflow/pipeline'
import '../styles/workbench.css'
import '../styles/design.css'

const STATUS_LABEL = { idle: '待命', running: '运行中', done: '完成', blocked: '阻断' } as const

export function CommandPage() {
  const navigate = useNavigate()
  const { project, projectId } = useProjectFromQuery()
  const workflow = useWorkflowState(project?.id || '', project?.version || 0)
  const [agents, setAgents] = useState<AgentRuntime[]>([])
  const [dataStatus, setDataStatus] = useState<string>()
  const [dataPackage, setDataPackage] = useState<Awaited<ReturnType<typeof productionApi.getDataPackage>>>()
  const [parcels, setParcels] = useState<ParcelRecord[]>([])
  const [message, setMessage] = useState('')
  const stage = pipelineStageFor(workflow.designDecision || workflow.budget || workflow.deliverables || workflow.review ? { designDecision: workflow.designDecision, budget: workflow.budget, deliverables: workflow.deliverables, review: workflow.review, auditEvents: workflow.auditEvents } : undefined, dataStatus)

  useEffect(() => {
    let active = true
    if (!projectId) return () => { active = false }
    void Promise.all([productionApi.getAgents(projectId), productionApi.getDataPackage(projectId), productionApi.getParcels(projectId)])
      .then(([nextAgents, nextDataPackage, parcelResponse]) => { if (active) { setAgents(nextAgents); setDataPackage(nextDataPackage); setDataStatus(nextDataPackage.status); setParcels(parcelResponse.items) } })
      .catch((error: unknown) => { if (active) setMessage(error instanceof Error ? error.message : '项目运行状态加载失败。') })
    return () => { active = false }
  }, [projectId, workflow.auditEvents.length])

  const pending = useMemo(() => {
    if (!project) return undefined
    if (dataStatus !== 'READY_FOR_DESIGN') return { title: '数据包待确认', to: `/import${projectQuery(project.id)}`, priority: 'high' }
    if (!workflow.designDecision) return { title: '设计决策待生成', to: `/scheme${projectQuery(project.id)}`, priority: 'high' }
    if (workflow.designDecision.status !== 'CONFIRMED') return { title: '设计方案待负责人确认', to: `/scheme${projectQuery(project.id)}`, priority: 'high' }
    if (!workflow.budget || workflow.budget.status !== 'CONFIRMED') return { title: '概算待确认', to: `/budget${projectQuery(project.id)}`, priority: 'medium' }
    if (!workflow.deliverables || workflow.deliverables.status !== 'SUBMITTED') return { title: '成果待生成或提交评审', to: `/document${projectQuery(project.id)}`, priority: 'medium' }
    if (!workflow.review || workflow.review.status !== 'APPROVED') return { title: '评审与签字待处理', to: `/review${projectQuery(project.id)}`, priority: 'high' }
    return undefined
  }, [project, dataStatus, workflow.designDecision, workflow.budget, workflow.deliverables, workflow.review])

  const startDesignRun = async () => {
    setMessage('')
    if (!project) return
    if (dataStatus !== 'READY_FOR_DESIGN') { navigate(`/import${projectQuery(project.id)}`); return }
    const completed = await workflow.generateDesignDraft()
    if (completed) navigate(`/scheme${projectQuery(project.id)}`)
    else setMessage('设计决策生成未完成，请根据页面提示处理。')
  }

  if (!project) return <div className="wb"><ProductionEmptyState icon={<DatabaseOutlined />} title="请先选择项目" description="设计指挥台需要一个已建档项目作为当前上下文。" actionText="进入项目门户" to="/portal" /></div>

  const areaBasis = projectAreaBasis(project, dataPackage)

  return (
    <div className="wb anim-fade-up">
        <section className="wb__panel cmd__pipeline" style={{ flex: 'none' }}>
        <div className="wb__panel-head"><h2>设计流水线 · {project.form.projectName}</h2><div style={{ display: 'flex', gap: 8 }}><button type="button" className="wb-btn primary btn-press" onClick={() => void startDesignRun()}><PlayCircleOutlined /> 启动设计编排（run-design-full）</button><button type="button" className="wb-btn btn-press" onClick={() => window.dispatchEvent(new CustomEvent('open-orchestration'))}><NodeIndexOutlined /> 打开编排</button></div></div>
        <Steps size="small" current={Math.min(stage, PIPELINE_STAGES.length - 1)} status={stage >= PIPELINE_STAGES.length ? 'finish' : 'process'} items={PIPELINE_STAGES.map((item, index) => ({ title: item, status: stage >= PIPELINE_STAGES.length || index < stage ? 'finish' : index === stage ? 'process' : 'wait' }))} />
      </section>

      <div className="wb__body cmd__body">
        <section className="wb__panel">
          <h2>项目速览</h2>
          <div className="stat-grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}><div className="stat-cell"><span>项目面积基准</span><strong>{areaBasis.areaHa != null ? `${areaBasis.areaHa.toFixed(4)} ha` : '—'}</strong><small>{areaBasis.source}</small></div><div className="stat-cell"><span>小班数</span><strong>{parcels.length || '—'} 个</strong></div><div className="stat-cell"><span>计划投资</span><strong>{project.form.investment || '—'} 万元</strong></div><div className="stat-cell"><span>资料状态</span><strong>{dataStatus ? PACKAGE_STATUS_LABEL[dataStatus as keyof typeof PACKAGE_STATUS_LABEL] || dataStatus : '—'}</strong></div></div>
          <div className="wb__section-title">子 Agent 阵列 · 主 Agent 调度</div>
          <div className="cmd__agents">{agents.map((agent) => <div key={agent.id} className={`agent-chip status-${agent.status}`}><strong>{agent.name}</strong><span className="st">{STATUS_LABEL[agent.status]}</span>{agent.currentTask && <small>{agent.currentTask}</small>}</div>)}</div>
          <div className="wb__section-title">服务端编排状态</div>
          <div className="wb-list"><div className="wb-row"><span>当前记录</span><strong>{workflow.auditEvents[0]?.action || '尚未产生操作记录'}</strong></div><div className="wb-row"><span>最近动作</span><strong>{workflow.auditEvents[0] ? `${workflow.auditEvents[0].actor} · ${workflow.auditEvents[0].details}` : '等待页面操作'}</strong></div><div className="wb-row"><span>人批节点</span><strong>设计确认 / 概算确认 / 成果签字</strong></div></div>
          {(message || workflow.error || workflow.success) && <div className={`wb-toast ${workflow.error ? 'is-error' : ''}`}>{message || workflow.error || workflow.success}</div>}
        </section>

        <section className="wb__panel"><div className="wb__panel-head"><h2>待确认项队列</h2><span className={`wb-pill ${pending ? 'pending' : 'pass'}`}>{pending ? '1 待办' : '0 待办'}</span></div><div className="wb-list">{pending ? <button type="button" className="wb-row" onClick={() => navigate(pending.to)}><span><Tag color={pending.priority === 'high' ? 'red' : 'orange'}>{pending.priority === 'high' ? '高' : '中'}</Tag> {pending.title}</span><span className="wb-pill pending">去处理 →</span></button> : <div className="wb-row"><span>当前项目已完成设计链路</span><span className="wb-pill pass">✓</span></div>}</div><p style={{ margin: 'auto 0 0', fontSize: 12, color: 'var(--text-dim)' }}>待办状态随服务端项目版本和审计记录更新。</p></section>
      </div>
    </div>
  )
}
