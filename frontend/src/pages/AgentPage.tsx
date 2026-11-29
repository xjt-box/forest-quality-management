import { useEffect, useState, type ReactNode } from 'react'
import {
  ApartmentOutlined,
  ArrowRightOutlined,
  AuditOutlined,
  CameraOutlined,
  CheckCircleOutlined,
  EnvironmentOutlined,
  ExclamationCircleOutlined,
  FlagOutlined,
  PlusOutlined,
  RadarChartOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
} from '@ant-design/icons'
import { useNavigate } from 'react-router-dom'
import { ProductionEmptyState } from '@/components/ProductionEmptyState'
import { useProjectFromQuery } from '@/production/hooks'
import { projectQuery } from '@/production/api'
import { dataIngestRepository } from '@/features/dataIngest/repository'
import { useCycleState, useDiagnosisState, useSupervisionState } from '@/features/agents/state'
import {
  AGENT_SOURCE_LABEL,
  CYCLE_STATUS_LABEL,
  DIAGNOSIS_STATUS_LABEL,
  SUPERVISION_STATUS_LABEL,
  type DiagnosisSeverity,
} from '@/features/agents/types'
import { useWorkflowState } from '@/features/workflow/state'
import { apiRequest } from '@/lib/api'
import '../styles/workbench.css'
import '../styles/design.css'

function LoadingPanel({ title }: { title: string }) {
  return <div className="wb agent-page"><section className="wb__panel"><h2>正在读取{title}</h2><p className="wb__sub">页面正在读取服务端项目记录。</p></section></div>
}

function Feedback({ error, success, onDismiss }: { error?: string; success?: string; onDismiss: () => void }) {
  const message = error || success
  if (!message) return null
  return <div className={`wb-toast${error ? ' is-error' : ''}`} role={error ? 'alert' : 'status'}>{message}<button type="button" onClick={onDismiss}>知道了</button></div>
}

function ProjectEmpty({ title, description, icon, error }: { title: string; description: string; icon: ReactNode; error?: string }) {
  return <div className="wb agent-page"><ProductionEmptyState icon={icon} title={title} description={error || description} actionText="进入项目建档" to="/archive" /></div>
}

function AgentContext({ name, projectId, version, status, icon }: { name: string; projectId: string; version: number; status: string; icon: ReactNode }) {
  return <section className="wb__panel agent-context" aria-label={name}><div className="wb__panel-head"><div className="agent-context__title"><span className="agent-context__icon">{icon}</span><div><h2>项目上下文</h2><p className="wb__sub">项目编号：{projectId} · 项目版本：v{version} · 数据来源：{AGENT_SOURCE_LABEL}</p></div></div><span className="wb-pill pending">{status}</span></div></section>
}

function AuditList({ events, empty = '完成服务端操作后显示操作记录。' }: { events: Array<{ id: string; action: string; details: string; actor: string; timestamp: string }>; empty?: string }) {
  if (!events.length) return <div className="data-panel-empty"><AuditOutlined /><p>{empty}</p></div>
  return <div className="agent-audit-list">{events.slice(0, 8).map((event) => <div className="agent-audit-row" key={event.id}><span className="agent-audit-dot" /><div><strong>{event.action}</strong><p>{event.details}</p><small>{event.actor} · {event.timestamp.slice(0, 16).replace('T', ' ')}</small></div></div>)}</div>
}

export function CyclePage() {
  const navigate = useNavigate()
  const { project, loading: projectLoading, error: projectError } = useProjectFromQuery()
  const state = useCycleState(project?.id || '', project?.version || 0)
  const [baselineConfirmer, setBaselineConfirmer] = useState('')
  const [change, setChange] = useState('')
  const [changeImpact, setChangeImpact] = useState('')
  const [changeConfirmer, setChangeConfirmer] = useState('')

  if (projectLoading) return <LoadingPanel title="项目全周期管理 Agent" />
  if (!project) return <ProjectEmpty icon={<ApartmentOutlined />} title="请先选择项目" description="项目全周期管理需要项目档案作为执行基线。" error={projectError} />
  if (state.loading && !state.record) return <LoadingPanel title="项目全周期管理 Agent" />
  const record = state.record
  if (!record) return <div className="wb agent-page"><AgentContext name="项目全周期管理 Agent" projectId={project.id} version={project.version} status="尚未建立基线" icon={<ApartmentOutlined />} /><section className="wb__panel agent-empty-action"><h2>建立项目基线</h2><p>服务端会依据项目日期、目标和当前版本生成阶段、里程碑、任务与风险。</p><button type="button" className="wb-btn primary btn-press" disabled={state.loading} onClick={() => void state.buildBaseline()}><ApartmentOutlined /> 建立项目基线</button></section><Feedback error={state.error} success={state.success} onDismiss={state.clearFeedback} /></div>

  const doneMilestones = record.milestones.filter((item) => item.status === 'DONE').length
  const doneTasks = record.tasks.filter((item) => item.status === 'DONE').length
  const pendingChanges = record.changes.filter((item) => item.status === 'PENDING')
  const canCompleteMilestone = record.status === 'BASELINED' || record.status === 'IN_PROGRESS'
  const addChange = () => {
    if (!change.trim() || !changeImpact.trim()) return
    void state.addChange(change.trim(), changeImpact.trim())
    setChange('')
    setChangeImpact('')
  }
  const completeCycle = async () => {
    if (await state.complete()) navigate(`/evaluation${projectQuery(project.id)}`)
  }

  return <div className="wb agent-page anim-fade-up">
    <AgentContext name="项目全周期管理 Agent" projectId={project.id} version={record.projectVersion} status={CYCLE_STATUS_LABEL[record.status]} icon={<ApartmentOutlined />} />
    <Feedback error={state.error} success={state.success} onDismiss={state.clearFeedback} />
    <section className="agent-stat-grid"><div className="wb-metric"><strong>{doneMilestones}/{record.milestones.length}</strong><span>已完成里程碑</span></div><div className="wb-metric"><strong>{doneTasks}/{record.tasks.length}</strong><span>已完成任务</span></div><div className="wb-metric is-high"><strong>{record.risks.filter((item) => item.status !== 'CLOSED').length}</strong><span>开放风险</span></div><div className="wb-metric is-mid"><strong>{record.acceptanceComplete ? '齐全' : '待补'}</strong><span>验收材料</span></div></section>
    <div className="agent-two-column">
      <section className="wb__panel"><div className="wb__panel-head"><h2><FlagOutlined /> 项目基线与里程碑</h2><span className="wb-pill pending">{AGENT_SOURCE_LABEL}</span></div><div className="wb-list">{record.milestones.map((item) => <div className="wb-row" key={item.id}><span className={`agent-status-dot ${item.status === 'DONE' ? 'is-done' : ''}`} /><div className="agent-row-main"><strong>{item.name}</strong><small>{item.owner} · 截止 {item.dueDate}</small></div><span className={`wb-pill ${item.status === 'DONE' ? 'pass' : item.status === 'IN_PROGRESS' ? 'running' : 'pending'}`}>{item.status === 'DONE' ? '已完成' : item.status === 'IN_PROGRESS' ? '进行中' : '待开始'}</span></div>)}</div></section>
      <section className="wb__panel"><div className="wb__panel-head"><h2><SafetyCertificateOutlined /> 风险与变更</h2><span className="wb-pill pending">服务端记录</span></div><div className="wb-list">{record.risks.map((risk) => <div className="wb-row" key={risk.id}><span className={`agent-risk-mark ${risk.level.toLowerCase()}`}>{risk.level === 'HIGH' ? '高' : risk.level === 'MEDIUM' ? '中' : '低'}</span><div className="agent-row-main"><strong>{risk.title}</strong><small>{risk.impact} · {risk.action}</small></div><span className={`wb-pill ${risk.status === 'CLOSED' ? 'pass' : risk.level === 'HIGH' ? 'fail' : 'pending'}`}>{risk.status === 'CLOSED' ? '已关闭' : '跟踪中'}</span></div>)}{record.changes.map((item) => <div className="wb-row" key={item.id}><span className="agent-risk-mark medium">变</span><div className="agent-row-main"><strong>{item.summary}</strong><small>{item.impact} · 登记人：{item.requester}</small></div>{item.status === 'PENDING' ? <button type="button" className="wb-btn btn-press" disabled={!changeConfirmer.trim()} onClick={() => { void state.confirmChange(item.id, changeConfirmer.trim()); setChangeConfirmer('') }}>确认</button> : <span className="wb-pill pass">已确认</span>}</div>)}</div><div className="agent-form-row"><input value={change} onChange={(event) => setChange(event.target.value)} placeholder="填写范围或计划变更" /><input value={changeImpact} onChange={(event) => setChangeImpact(event.target.value)} placeholder="填写影响范围和处理动作" /><button type="button" className="wb-btn btn-press" disabled={!change.trim() || !changeImpact.trim()} onClick={addChange}><PlusOutlined /> 登记变更</button></div>{pendingChanges.length > 0 && <label className="inline-field"><span>变更确认人</span><input value={changeConfirmer} onChange={(event) => setChangeConfirmer(event.target.value)} placeholder="填写负责人姓名" /></label>}</section>
    </div>
    <section className="wb__panel"><div className="wb__panel-head"><h2>执行任务</h2><span className="wb-pill pending">当前项目基线</span></div><div className="agent-table-wrap"><table className="agent-table"><thead><tr><th>任务</th><th>阶段</th><th>责任人</th><th>截止日期</th><th>状态</th></tr></thead><tbody>{record.tasks.map((task) => <tr key={task.id}><td>{task.name}</td><td>{task.phase}</td><td>{task.owner}</td><td>{task.dueDate}</td><td><span className={`wb-pill ${task.status === 'DONE' ? 'pass' : 'pending'}`}>{task.status === 'DONE' ? '已完成' : task.status === 'IN_PROGRESS' ? '进行中' : '待处理'}</span></td></tr>)}</tbody></table></div></section>
    <section className="wb__panel"><div className="wb__panel-head"><h2>操作记录</h2><span className="wb-pill pending">项目隔离</span></div><AuditList events={state.auditEvents} /></section>
    <footer className="wb__foot"><div className="wb__foot-note"><strong>{record.status === 'COMPLETED' ? '项目已完成并归档' : record.status === 'BASELINE_PENDING' ? '项目基线待负责人确认' : record.status === 'PENDING_ACCEPTANCE' ? '验收材料已齐，可完成项目' : '继续推进项目节点'}</strong>{record.acceptanceComplete ? '服务端已标记验收材料齐全。' : `待补材料：${record.missingAcceptance.join('、') || '暂无'}`}</div><div className="wb__actions">{record.status === 'BASELINE_PENDING' && <><label className="inline-field"><span>确认人</span><input value={baselineConfirmer} onChange={(event) => setBaselineConfirmer(event.target.value)} placeholder="填写姓名" /></label><button type="button" className="wb-btn primary btn-press" disabled={!baselineConfirmer.trim() || state.loading} onClick={() => { void state.confirmBaseline(baselineConfirmer.trim()); setBaselineConfirmer('') }}><CheckCircleOutlined /> 确认基线</button></>}{canCompleteMilestone && <button type="button" className="wb-btn primary btn-press" disabled={state.loading} onClick={() => void state.completeMilestone()}><CheckCircleOutlined /> 完成下一里程碑</button>}{!record.acceptanceComplete && record.status !== 'BASELINE_PENDING' && <button type="button" className="wb-btn btn-press" disabled={state.loading} onClick={() => void state.markAcceptance()}><SafetyCertificateOutlined /> 标记验收材料齐全</button>}{record.status === 'PENDING_ACCEPTANCE' && record.acceptanceComplete && <button type="button" className="wb-btn primary btn-press" disabled={state.loading} onClick={() => void completeCycle()}>完成项目</button>}{record.status === 'COMPLETED' && <button type="button" className="wb-btn primary btn-press" onClick={() => navigate(`/evaluation${projectQuery(project.id)}`)}>进入监管评估 <ArrowRightOutlined /></button>}</div></footer>
  </div>
}

export function DiagnosisPage() {
  const navigate = useNavigate()
  const { project, projectId, loading: projectLoading, error: projectError } = useProjectFromQuery()
  const state = useDiagnosisState(project?.id || '', project?.version || 0)
  const [dataReady, setDataReady] = useState(false)
  const [dataVersion, setDataVersion] = useState<number>()
  const [severity, setSeverity] = useState<'ALL' | DiagnosisSeverity>('ALL')
  const [selectedId, setSelectedId] = useState('')
  const [confirmer, setConfirmer] = useState('')
  const [selectedScopeIds, setSelectedScopeIds] = useState<string[]>([])
  const [modelStatus, setModelStatus] = useState<'READY' | 'CONFIGURED' | 'CHECKING' | 'UNAVAILABLE' | 'NOT_CONFIGURED'>('NOT_CONFIGURED')
  const [modelDetail, setModelDetail] = useState('正在读取模型服务状态。')
  const transferToDesign = async () => {
    if (project?.id && await state.transfer()) navigate(`/scheme${projectQuery(project.id)}`)
  }

  useEffect(() => {
    let active = true
    setDataReady(false)
    if (!projectId) return () => { active = false }
    void dataIngestRepository.get(projectId).then((pkg) => { if (active) { setDataVersion(pkg.projectVersion); setDataReady(pkg.projectVersion === project?.version && pkg.status === 'READY_FOR_DESIGN') } }).catch(() => { if (active) setDataReady(false) })
    return () => { active = false }
  }, [projectId, project?.version])

  useEffect(() => {
    let active = true
    void apiRequest<{ model: { status: typeof modelStatus; detail: string } }>('/capabilities').then((capabilities) => { if (active) { setModelStatus(capabilities.model.status); setModelDetail(capabilities.model.detail) } }).catch((error: unknown) => { if (active) { setModelStatus('UNAVAILABLE'); setModelDetail(error instanceof Error ? error.message : '模型服务状态读取失败。') } })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!state.record) return
    const persisted = state.record.selectedSmallClassIds || []
    const expectedCount = Number(state.record.scopeExpectation?.designSmallClassCount)
    setSelectedScopeIds(persisted.length ? persisted : expectedCount > 0 ? [] : state.record.plots.map((plot) => plot.smallClassId))
  }, [state.record?.id, state.record?.version])

  if (projectLoading) return <LoadingPanel title="小班质量诊断 Agent" />
  if (!project) return <ProjectEmpty icon={<RadarChartOutlined />} title="请先选择项目" description="小班质量诊断需要项目档案和已确认的数据包。" error={projectError} />
  if (state.loading && !state.record) return <LoadingPanel title="小班质量诊断 Agent" />
  if (!state.record) return <div className="wb agent-page"><AgentContext name="小班质量诊断 Agent" projectId={project.id} version={project.version} status={dataReady ? '可执行诊断' : '数据包待确认'} icon={<RadarChartOutlined />} /><section className="wb__panel agent-empty-action"><h2>{dataReady ? '载入服务端诊断' : '诊断已阻塞'}</h2><p>{state.error || (dataReady ? '服务端将读取小班资料、已提供的 DEM 数据和规则目录生成诊断结果。' : '完成数据包确认后，服务端才会执行诊断。')}</p>{dataReady ? <button type="button" className="wb-btn primary btn-press" disabled={state.loading} onClick={() => void state.load()}><RadarChartOutlined /> 执行服务端诊断</button> : <button type="button" className="wb-btn primary btn-press" onClick={() => navigate(`/import${projectQuery(project.id)}`)}>去数据接入台 <ArrowRightOutlined /></button>}</section><Feedback error={state.error} success={state.success} onDismiss={state.clearFeedback} /></div>

  const record = state.record
  const plots = record.plots
  const filteredPlots = severity === 'ALL' ? plots : plots.filter((plot) => plot.severity === severity)
  const selected = plots.find((plot) => plot.id === selectedId) || filteredPlots[0]
  const counts = { high: plots.filter((plot) => plot.severity === 'HIGH').length, medium: plots.filter((plot) => plot.severity === 'MEDIUM').length, low: plots.filter((plot) => plot.severity === 'LOW').length }
  const expectedScopeCount = Number(record.scopeExpectation?.designSmallClassCount)
  const scopeCountReady = expectedScopeCount <= 0 || selectedScopeIds.length === expectedScopeCount
  const toggleScopeId = (smallClassId: string) => setSelectedScopeIds((current) => current.includes(smallClassId) ? current.filter((id) => id !== smallClassId) : [...current, smallClassId])

  return <div className="wb agent-page anim-fade-up">
    <AgentContext name="小班质量诊断 Agent" projectId={project.id} version={record.projectVersion} status={DIAGNOSIS_STATUS_LABEL[record.status]} icon={<RadarChartOutlined />} />
    <Feedback error={state.error} success={state.success} onDismiss={state.clearFeedback} />
    {!dataReady && <div className="wb-toast is-error" role="alert"><ExclamationCircleOutlined /> 当前诊断引用的数据包版本尚未确认，请先完成数据接入。</div>}
    <section className="agent-stat-grid"><div className="wb-metric is-high"><strong>{counts.high}</strong><span>高风险小班</span></div><div className="wb-metric is-mid"><strong>{counts.medium}</strong><span>中风险小班</span></div><div className="wb-metric is-low"><strong>{counts.low}</strong><span>低风险小班</span></div><div className="wb-metric"><strong>v{record.version}</strong><span>诊断版本</span></div></section>
    {record.scopeExpectation?.designSmallClassCount && <section className="wb__panel agent-scope-panel"><div className="wb__panel-head"><div><h2>正式设计范围核对</h2><p className="wb__sub">当前按真实矢量纳入 {record.scopeExpectation.designSmallClassCount} 个小班进行设计{record.scopeExpectation.sourceDocumentSmallClassCount ? `；任务书原文记录 ${record.scopeExpectation.sourceDocumentSmallClassCount} 个小班，交付前核对编号口径` : ''}。</p></div><span className={`wb-pill ${scopeCountReady ? 'pass' : 'pending'}`}>已选 {selectedScopeIds.length} / {record.scopeExpectation.designSmallClassCount}</span></div><p className="agent-scope-hint">请核对清单后保留本次设计范围。当前安义项目按 20 个真实矢量小班计算工程量和概算。</p></section>}
    <div className="agent-two-column agent-two-column--wide"><section className="wb__panel"><div className="wb__panel-head"><h2><SearchOutlined /> 小班诊断清单</h2><span className="wb-pill pending">规则版本 {record.ruleVersion || '—'}</span></div><div className="agent-filter"><label htmlFor="diagnosis-severity">风险等级</label><select id="diagnosis-severity" value={severity} onChange={(event) => setSeverity(event.target.value as 'ALL' | DiagnosisSeverity)}><option value="ALL">全部</option><option value="HIGH">高风险</option><option value="MEDIUM">中风险</option><option value="LOW">低风险</option></select></div><div className="wb-list agent-list-scroll">{filteredPlots.map((plot) => <button type="button" className={`wb-row agent-select-row${selected?.id === plot.id ? ' is-active' : ''}`} key={plot.id} onClick={() => setSelectedId(plot.id)}><input className="agent-scope-checkbox" type="checkbox" aria-label={`纳入${plot.smallClassId}设计`} checked={selectedScopeIds.includes(plot.smallClassId)} onClick={(event) => event.stopPropagation()} onChange={() => toggleScopeId(plot.smallClassId)} /><span className={`agent-risk-mark ${plot.severity.toLowerCase()}`}>{plot.severity === 'HIGH' ? '高' : plot.severity === 'MEDIUM' ? '中' : '低'}</span><span className="agent-row-main"><strong>{plot.smallClassId}</strong><small>{plot.area} · 郁闭度 {plot.closure}</small><small>{plot.tags.join(' / ')}</small></span><span className="wb-pill pending">{plot.severity === 'HIGH' ? '高风险' : plot.severity === 'MEDIUM' ? '中风险' : '低风险'}</span></button>)}{!filteredPlots.length && <div className="data-panel-empty"><SearchOutlined /><p>当前筛选没有小班记录。</p></div>}</div></section><section className="wb__panel"><div className="wb__panel-head"><h2>诊断详情</h2><span className="wb-pill pending">服务端规则结果</span></div>{selected ? <div className="agent-detail"><div className="agent-detail-stats"><div><span>面积</span><strong>{selected.area}</strong></div><div><span>郁闭度</span><strong>{selected.closure}</strong></div><div><span>健康度</span><strong>{selected.health}</strong></div></div><h3>问题标签</h3><div className="agent-chip-list">{selected.tags.map((tag) => <span key={tag}>{tag}</span>)}</div><h3>识别问题</h3><ul>{selected.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul><h3>建议措施</h3><p>{selected.recommendation}</p><div className="agent-note"><ExclamationCircleOutlined /> {selected.evidenceNote}</div></div> : <div className="data-panel-empty"><SearchOutlined /><p>请选择小班查看诊断详情。</p></div>}</section></div>
    <section className="wb__panel"><div className="wb__panel-head"><div><h2>模型复核</h2><p className="wb__sub">模型只整理规则诊断事实，事实来源仍以服务端规则结果为准。</p></div><span className="wb-pill pending">{state.modelReview ? '已保存模型结果' : `模型：${modelStatus === 'READY' ? '可用' : modelStatus === 'CONFIGURED' ? '已配置待验证' : '暂不可用'}`}</span></div>{state.modelReview ? <div className="agent-detail"><h3>复核摘要</h3><p>{state.modelReview.summary}</p>{state.modelReview.priorityActions.length > 0 && <><h3>优先动作</h3><ul>{state.modelReview.priorityActions.map((item) => <li key={`${item.smallClassId}-${item.action}`}><strong>{item.smallClassId}</strong>：{item.action}（{item.reason}）</li>)}</ul></>}{state.modelReview.fieldFollowUps.length > 0 && <><h3>现场补充问题</h3><ul>{state.modelReview.fieldFollowUps.map((item) => <li key={`${item.smallClassId}-${item.question}`}><strong>{item.smallClassId}</strong>：{item.question} · {item.fields.join('、')}</li>)}</ul></>}<div className="agent-note">模型：{state.modelReview.model} · 生成时间：{state.modelReview.generatedAt.slice(0, 16).replace('T', ' ')}</div></div> : <div className="agent-model-empty"><p>{modelDetail}</p><button type="button" className="wb-btn btn-press" disabled={modelStatus !== 'READY' && modelStatus !== 'CONFIGURED' || state.loading} onClick={() => void state.runModelReview()}>执行模型复核</button></div>}</section>
    <section className="wb__panel"><div className="wb__panel-head"><h2>诊断操作记录</h2><span className="wb-pill pending">数据包 v{dataVersion || '—'}</span></div><AuditList events={state.auditEvents} /></section>
    <footer className="wb__foot"><div className="wb__foot-note"><strong>{record.status === 'TRANSFERRED' ? '诊断已转入设计' : record.status === 'CONFIRMED' ? '诊断结论已确认' : '请完成诊断确认'}</strong>{record.status === 'DRAFT' && expectedScopeCount > 0 && !scopeCountReady ? `当前已选 ${selectedScopeIds.length} 个小班，请选择 ${expectedScopeCount} 个后确认。` : '缺字段、异常值和无每木调查信息均保留现场复核提示。'}</div><div className="wb__actions">{record.status === 'DRAFT' && <><label className="inline-field"><span>确认人</span><input value={confirmer} onChange={(event) => setConfirmer(event.target.value)} placeholder="填写诊断负责人" /></label><button type="button" className="wb-btn primary btn-press" disabled={!confirmer.trim() || state.loading || !scopeCountReady} onClick={() => { void state.confirm(confirmer.trim(), selectedScopeIds); setConfirmer('') }}><CheckCircleOutlined /> 确认诊断结论与设计范围</button></>}{record.status === 'CONFIRMED' && <button type="button" className="wb-btn primary btn-press" disabled={state.loading} onClick={() => void transferToDesign()}>转入设计 <ArrowRightOutlined /></button>}{record.status === 'TRANSFERRED' && <button type="button" className="wb-btn primary btn-press" onClick={() => navigate(`/scheme${projectQuery(project.id)}`)}>查看设计决策 <ArrowRightOutlined /></button>}</div></footer>
  </div>
}

export function EvaluationPage() {
  const navigate = useNavigate()
  const { project, loading: projectLoading, error: projectError } = useProjectFromQuery()
  const state = useSupervisionState(project?.id || '', project?.version || 0)
  const workflow = useWorkflowState(project?.id || '', project?.version || 0)
  const [confirmer, setConfirmer] = useState('')
  const [evidenceFiles, setEvidenceFiles] = useState<File[]>([])
  const [form, setForm] = useState({ smallClassId: '', inspectionDate: '', location: '', beforeClosure: '', afterClosure: '', beforeTreeCount: '', afterTreeCount: '', designMatch: '', rectificationOwner: '', rectificationDeadline: '' })
  const designReady = Boolean(workflow.designDecision && workflow.designDecision.projectVersion === project?.version && workflow.designDecision.status === 'CONFIRMED')

  const setField = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }))
  const submitInspection = async () => {
    const uploaded = evidenceFiles.length ? await state.uploadEvidence(evidenceFiles) : []
    if (evidenceFiles.length && uploaded.length !== evidenceFiles.length) return
    await state.submitInspection({ ...form, smallClassId: form.smallClassId || state.record?.plannedSmallClassIds?.[0] || '', designMatch: form.designMatch || undefined, photoFileIds: uploaded.map((file) => file.id) })
    setEvidenceFiles([])
  }
  const submitEvaluation = async () => {
    if (project?.id && await state.submitEvaluation(confirmer.trim())) {
      setConfirmer('')
      navigate(`/cycle${projectQuery(project.id)}`)
    }
  }

  if (projectLoading) return <LoadingPanel title="抚育监管与成效评估 Agent" />
  if (!project) return <ProjectEmpty icon={<SafetyCertificateOutlined />} title="请先选择项目" description="监管与成效评估需要项目档案和已确认设计。" error={projectError} />
  if (state.loading && !state.record) return <LoadingPanel title="抚育监管与成效评估 Agent" />
  if (!state.record) return <div className="wb agent-page"><AgentContext name="抚育监管与成效评估 Agent" projectId={project.id} version={project.version} status={designReady ? '可建立检查计划' : '设计待确认'} icon={<SafetyCertificateOutlined />} /><section className="wb__panel agent-empty-action"><h2>{designReady ? '建立现场检查计划' : '监管评估已阻塞'}</h2><p>{state.error || (designReady ? '服务端会依据已确认设计版本和真实小班记录建立检查计划。' : '请先确认方案设计和作业参数，现场监管才有可引用的设计基线。')}</p>{designReady ? <button type="button" className="wb-btn primary btn-press" disabled={state.loading} onClick={() => void state.createPlan()}><AuditOutlined /> 建立检查计划</button> : <button type="button" className="wb-btn primary btn-press" onClick={() => navigate(`/scheme${projectQuery(project.id)}`)}>去确认设计 <ArrowRightOutlined /></button>}</section><Feedback error={state.error} success={state.success} onDismiss={state.clearFeedback} /></div>

  const record = state.record
  const inspection = record.inspection
  const inspectionReady = record.status === 'PLAN_READY' || record.status === 'EVIDENCE_PENDING'
  const plannedIds = record.plannedSmallClassIds || []
  const query = projectQuery(project.id)
  const progress = [record.status !== 'DRAFT', ['EVIDENCE_PENDING', 'RECTIFICATION', 'READY_FOR_ACCEPTANCE', 'ACCEPTED'].includes(record.status), ['READY_FOR_ACCEPTANCE', 'ACCEPTED'].includes(record.status), record.status === 'ACCEPTED']

  return <div className="wb agent-page anim-fade-up">
    <AgentContext name="抚育监管与成效评估 Agent" projectId={project.id} version={record.projectVersion} status={SUPERVISION_STATUS_LABEL[record.status]} icon={<SafetyCertificateOutlined />} />
    <Feedback error={state.error} success={state.success} onDismiss={state.clearFeedback} />
    {!designReady && <div className="wb-toast is-error" role="alert"><ExclamationCircleOutlined /> 当前监管记录引用的设计版本尚未确认，请先完成方案设计。</div>}
    <section className="wb__panel"><div className="wb__panel-head"><div><h2>监管与成效进度</h2><p className="wb__sub">证据不完整、设计偏差和整改未完成都会保持阻塞。</p></div><span className="wb-pill pending">{SUPERVISION_STATUS_LABEL[record.status]}</span></div><div className="agent-step-track">{['检查计划', '现场证据', '整改复检', '成效验收'].map((label, index) => <span className={progress[index] ? 'is-done' : index === progress.findIndex((item) => !item) ? 'is-current' : ''} key={label}><i>{progress[index] ? '✓' : index + 1}</i>{label}</span>)}</div></section>
    <div className="agent-two-column"><section className="wb__panel"><div className="wb__panel-head"><h2><AuditOutlined /> 检查计划</h2><span className="wb-pill pending">{AGENT_SOURCE_LABEL}</span></div><div className="wb-list">{record.inspectionItems.map((item) => <div className="wb-row" key={item.key}><span className="agent-row-main"><strong>{item.label}</strong><small>{item.required ? '必需项' : '可选项'}</small></span><span className={`wb-pill ${item.status === 'READY' ? 'pass' : 'pending'}`}>{item.status === 'READY' ? '已具备' : '待补充'}</span></div>)}</div><div className="wb__section-title">计划小班</div><p className="agent-muted">{plannedIds.join('、') || '尚未返回小班编号'}</p></section><section className="wb__panel"><div className="wb__panel-head"><h2><CameraOutlined /> 现场记录</h2><span className="wb-pill pending">服务端记录</span></div>{inspection ? <div className="agent-detail"><div className="wb-list"><div className="wb-row"><span>小班与日期</span><strong>{inspection.smallClassId} · {inspection.inspectionDate}</strong></div><div className="wb-row"><span>证据状态</span><span className={`wb-pill ${inspection.evidenceStatus === 'COMPLETE' ? 'pass' : 'pending'}`}>{inspection.evidenceStatus === 'COMPLETE' ? '证据齐全' : '证据待补充'}</span></div><div className="wb-row"><span>设计一致性</span><span className={`wb-pill ${inspection.designMatch === 'MATCHED' ? 'pass' : 'fail'}`}>{inspection.designMatch === 'MATCHED' ? '与设计一致' : '存在偏差'}</span></div><div className="wb-row"><span>作业前 / 后郁闭度</span><strong>{inspection.beforeClosure} / {inspection.afterClosure}</strong></div><div className="wb-row"><span>作业前 / 后株数</span><strong>{inspection.beforeTreeCount} / {inspection.afterTreeCount}</strong></div></div></div> : <div className="data-panel-empty"><EnvironmentOutlined /><p>提交现场记录后显示证据和前后指标。</p></div>}</section></div>
    {inspectionReady && <section className="wb__panel"><div className="wb__panel-head"><div><h2><CameraOutlined /> 现场记录录入</h2><p className="wb__sub">提交真实现场记录和证据，服务端会校验证据完整性及设计一致性。</p></div><span className="wb-pill pending">真实文件接入</span></div><div className="agent-form-grid"><label className="inline-field"><span>小班编号</span><select value={form.smallClassId || plannedIds[0] || ''} onChange={(event) => setField('smallClassId', event.target.value)}><option value="">请选择</option>{plannedIds.map((id) => <option value={id} key={id}>{id}</option>)}</select></label><label className="inline-field"><span>检查日期</span><input type="date" value={form.inspectionDate} onChange={(event) => setField('inspectionDate', event.target.value)} /></label><label className="inline-field"><span>定位信息</span><input value={form.location} onChange={(event) => setField('location', event.target.value)} placeholder="填写坐标或现场位置" /></label><label className="inline-field"><span>作业前郁闭度</span><input value={form.beforeClosure} onChange={(event) => setField('beforeClosure', event.target.value)} placeholder="0—1" /></label><label className="inline-field"><span>作业后郁闭度</span><input value={form.afterClosure} onChange={(event) => setField('afterClosure', event.target.value)} placeholder="0—1" /></label><label className="inline-field"><span>作业前株数</span><input value={form.beforeTreeCount} onChange={(event) => setField('beforeTreeCount', event.target.value)} /></label><label className="inline-field"><span>作业后株数</span><input value={form.afterTreeCount} onChange={(event) => setField('afterTreeCount', event.target.value)} /></label><label className="inline-field"><span>设计一致性</span><select value={form.designMatch} onChange={(event) => setField('designMatch', event.target.value)}><option value="">请选择</option><option value="MATCHED">与设计一致</option><option value="MISMATCHED">存在偏差</option></select></label><label className="inline-field agent-form-grid__wide"><span>现场证据文件</span><input type="file" accept="image/*,.pdf" multiple onChange={(event) => setEvidenceFiles(Array.from(event.target.files || []))} /><small>{evidenceFiles.length ? `已选择 ${evidenceFiles.length} 份文件` : '至少上传一份真实现场证据文件'}</small></label><label className="inline-field"><span>整改责任人（偏差时）</span><input value={form.rectificationOwner} onChange={(event) => setField('rectificationOwner', event.target.value)} /></label><label className="inline-field"><span>整改截止日期</span><input type="date" value={form.rectificationDeadline} onChange={(event) => setField('rectificationDeadline', event.target.value)} /></label></div><div className="wb__actions"><button type="button" className="wb-btn primary btn-press" disabled={state.loading} onClick={() => void submitInspection()}><CameraOutlined /> 提交现场记录</button></div></section>}
    <section className="wb__panel"><div className="wb__panel-head"><h2><ExclamationCircleOutlined /> 整改与复检</h2><span className="wb-pill pending">服务端判定</span></div>{record.rectifications.length ? <div className="wb-list">{record.rectifications.map((item) => <div className="wb-row" key={item.id}><span className="agent-row-main"><strong>{item.title}</strong><small>责任人：{item.owner} · 截止：{item.deadline}</small></span><span className={`wb-pill ${item.status === 'COMPLETED' ? 'pass' : 'fail'}`}>{item.status === 'COMPLETED' ? '已复检' : '待整改'}</span></div>)}</div> : <div className="data-panel-empty"><CheckCircleOutlined /><p>当前没有待处理整改项。</p></div>}{record.effectSummary && <p className="agent-note"><CheckCircleOutlined /> {record.effectSummary}</p>}</section>
    <section className="wb__panel"><div className="wb__panel-head"><h2>监管操作记录</h2><span className="wb-pill pending">项目隔离</span></div><AuditList events={state.auditEvents} empty="建立检查计划后显示监管操作记录。" /></section>
    <footer className="wb__foot"><div className="wb__foot-note"><strong>{record.status === 'ACCEPTED' ? '成效评估已确认' : record.status === 'RECTIFICATION' ? '请完成整改复检' : record.status === 'READY_FOR_ACCEPTANCE' ? '证据齐全，可提交验收' : record.status === 'EVIDENCE_PENDING' ? '请补齐现场证据' : '按顺序建立监管记录'}</strong>现场照片、定位、时间和作业前后指标均来自当前项目。</div><div className="wb__actions">{record.status === 'RECTIFICATION' && <button type="button" className="wb-btn primary btn-press" disabled={state.loading} onClick={() => void state.completeRectification()}><CheckCircleOutlined /> 完成整改复检</button>}{record.status === 'READY_FOR_ACCEPTANCE' && <><label className="inline-field"><span>验收人</span><input value={confirmer} onChange={(event) => setConfirmer(event.target.value)} placeholder="填写验收负责人" /></label><button type="button" className="wb-btn primary btn-press" disabled={!confirmer.trim() || state.loading} onClick={() => void submitEvaluation()}><SafetyCertificateOutlined /> 提交成效评估</button></>}{record.status === 'ACCEPTED' && <button type="button" className="wb-btn primary btn-press" onClick={() => navigate(`/cycle${query}`)}>返回全周期管理 <ArrowRightOutlined /></button>}</div></footer>
  </div>
}

export function AgentPage({ title, description: _description }: { title: string; description: string }) {
  if (title.includes('全周期')) return <CyclePage />
  if (title.includes('质量诊断')) return <DiagnosisPage />
  return <EvaluationPage />
}
