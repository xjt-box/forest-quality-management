import { useCallback, useEffect, useState } from 'react'
import { Table, Tag } from 'antd'
import { ArrowLeftOutlined, ArrowRightOutlined, NodeIndexOutlined, SafetyCertificateOutlined } from '@ant-design/icons'
import { useNavigate } from 'react-router-dom'
import { useWorkflowState } from '@/features/workflow/state'
import { workflowRepository } from '@/features/workflow/repository'
import { DESIGN_DECISION_STATUS_LABEL, type DesignDecision, type SmallClassDesignRow } from '@/features/workflow/types'
import { productionApi, projectQuery } from '@/production/api'
import { useProjectFromQuery } from '@/production/hooks'
import { ProductionEmptyState } from '@/components/ProductionEmptyState'
import '../styles/workbench.css'
import '../styles/design.css'

function DecisionBoard({ decision, projectId, onRefresh }: { decision: DesignDecision; projectId: string; onRefresh: () => Promise<void> }) {
  const navigate = useNavigate()
  const workflow = useWorkflowState(projectId, decision.projectVersion)
  const [confirmer, setConfirmer] = useState('')
  const selected = decision.speciesCandidates.find((candidate) => candidate.id === decision.selectedCandidateId)
  const canConfirm = decision.status === 'NEEDS_CONFIRMATION'
  const calculationRules = decision.calculationRules
  const canConfirmRules = decision.status !== 'BLOCKED' && !calculationRules?.confirmed

  const run = async (action: () => Promise<boolean>, nextPath?: string) => {
    const completed = await action()
    await onRefresh()
    if (completed && nextPath) navigate(nextPath)
  }

  return <div className="wb scheme-page anim-fade-up">
    <div className="wb__body scheme-page__overview">
      <section className="wb__panel"><div className="wb__panel-head"><h2>立地类型划分 · 这块地什么样</h2><Tag color="cyan">服务端规则</Tag></div><div className="wb-list"><div className="wb-row"><span>作业类型</span><strong>{decision.operationType}</strong></div><div className="wb-row"><span>经营目标</span><strong>{decision.goal}</strong></div><div className="wb-row"><span>数据包</span><strong>{decision.dataPackageId}</strong></div><div className="wb-row"><span>规则版本</span><strong>{decision.ruleVersion || '—'}</strong></div></div><div className="wb__section-title">设计前置门禁</div><div className="wb-list">{decision.gateChecks.map((check) => <div className="wb-row" key={check.key}><div><span>{check.label}</span>{(check.status !== 'PASS' || check.key === 'pest-rule') && <div className="wb__sub">{check.detail}</div>}{check.key === 'pest-rule' && check.sourceUrl && <a href={check.sourceUrl} target="_blank" rel="noreferrer">查看{check.sourceReference || '公告'}来源</a>}</div><span className={`wb-pill ${check.status === 'PASS' ? 'pass' : check.status === 'BLOCKED' ? 'fail' : 'pending'}`}>{check.status === 'PASS' ? '通过' : check.status === 'BLOCKED' ? '阻断' : '需核对'}</span></div>)}</div><button type="button" className="wb-btn btn-press" onClick={() => navigate(`/gate${projectQuery(projectId)}`)}><SafetyCertificateOutlined /> 查看合规审查</button></section>
      <div className="scheme-page__decision-stack">
        <section className="wb__panel scheme-page__candidate-panel"><div className="wb__panel-head"><h2>经营方案草案</h2><span className="wb-pill running">依据项目资料生成</span></div><div className="scheme-page__candidate-list">{decision.speciesCandidates.map((candidate, index) => { const chosen = candidate.id === decision.selectedCandidateId; return <div key={candidate.id} className={`candidate${chosen ? ' is-best' : ''}`}><h3>{candidate.name} {index === 0 && <Tag color="gold">待确认草案</Tag>} {chosen && <Tag color="green">已选定</Tag>}</h3><p>树种信息：{candidate.composition}</p><p>小班依据：{candidate.habitatBasis}</p><p>项目目标：{candidate.target}</p>{!chosen && decision.status !== 'CONFIRMED' && <button type="button" className="wb-btn btn-press" onClick={() => void run(() => workflow.selectDesignCandidate(candidate.id))}>选择此草案</button>}</div> })}</div><p className="species-generate__note">具体措施、保留木指标和作业强度按任务书、适用规程及调查资料核定。</p></section>
        <section className="wb__panel scheme-page__parameters-panel"><div className="wb__panel-head"><h2>现状参数与设计边界</h2><span className={`wb-pill ${decision.status === 'CONFIRMED' ? 'pass' : 'pending'}`}>{DESIGN_DECISION_STATUS_LABEL[decision.status]}</span></div><div className="wb-list">{decision.parameters.map((parameter) => <div className="wb-row" key={parameter.key}><span>{parameter.label}</span><strong>{parameter.value}</strong></div>)}</div><div className="wb__section-title">参数依据与约束</div><Table className="scheme-parameter-table" size="small" rowKey="key" dataSource={decision.parameters} pagination={false} columns={[{ title: '参数', dataIndex: 'label', width: 100 }, { title: '来源范围', dataIndex: 'range', width: 140 }, { title: '说明', dataIndex: 'constraint' }]} /><div className="wb__section-title">当前选择</div><div className="wb-row"><span>经营方案</span><strong>{selected?.name || '尚未选择'}</strong></div></section>
        <section className="wb__panel scheme-page__rules-panel"><div className="wb__panel-head"><div><h2>计算规则</h2><p className="wb__sub">规则确认后，间伐工程量、采伐蓄积和概算会沿用同一套口径。</p></div><span className={`wb-pill ${calculationRules?.confirmed ? 'pass' : 'pending'}`}>{calculationRules?.confirmed ? '已确认' : '待确认'}</span></div><div className="wb-list"><div className="wb-row"><span>公益林间伐比例</span><strong>{((calculationRules?.publicForestThinningRate ?? 0.15) * 100).toFixed(0)}%</strong></div><div className="wb-row"><span>商品林间伐比例</span><strong>{((calculationRules?.commercialForestThinningRate ?? 0.2) * 100).toFixed(0)}%</strong></div><div className="wb-row"><span>目标郁闭度</span><strong>{(calculationRules?.targetClosure ?? 0.7).toFixed(2)}</strong></div><div className="wb-row"><span>采伐剩余物折算</span><strong>{(calculationRules?.residualMassPerHarvestVolume ?? 0.1).toFixed(2)} 吨/立方米</strong></div><div className="wb-row"><span>出材量折算</span><strong>{((calculationRules?.outputVolumeRate ?? 0.7) * 100).toFixed(0)}%</strong></div></div>{calculationRules?.source && <p className="wb__sub scheme-page__rules-source">依据：{calculationRules.source}</p>}{calculationRules?.confirmed ? <p className="wb__sub">确认人：{calculationRules.confirmedBy || '—'} · {calculationRules.confirmedAt ? calculationRules.confirmedAt.slice(0, 16).replace('T', ' ') : '—'}</p> : <div className="wb__actions"><label className="inline-field"><span>确认人</span><input value={confirmer} onChange={(event) => setConfirmer(event.target.value)} placeholder="填写姓名" /></label><button type="button" className="wb-btn primary btn-press" disabled={!canConfirmRules || !confirmer.trim() || workflow.loading} onClick={() => void run(() => workflow.confirmDesignRules(confirmer.trim()))}>确认计算规则</button></div>}</section>
      </div>
    </div>
    {Boolean(decision.smallClassPlans?.length) && <section className="wb__panel"><div className="wb__panel-head"><h2>小班设计范围</h2><span className="wb-pill running">{decision.smallClassPlans?.length} 个小班</span></div><p className="wb__sub">面积、优势树种、林种、龄组和立地字段来自当前项目资料；间伐比例按林种经验口径试算：公益林15%、商品林20%；闭度不高于0.70的小班不生成间伐量，提交前请专业确认。</p><Table<SmallClassDesignRow> size="small" rowKey="smallClassId" dataSource={decision.smallClassPlans} pagination={{ pageSize: 10, showSizeChanger: false }} scroll={{ x: 1600 }} columns={[{ title: '小班号', dataIndex: 'smallClassId', width: 100 }, { title: '面积（亩）', dataIndex: 'areaMu', width: 100, render: (value: string) => value ? Number(value).toFixed(4) : '—' }, { title: '优势树种', dataIndex: 'dominantSpecies', width: 130, render: (value: string) => value || '未提供' }, { title: '地类 / 林种', width: 160, render: (_, row) => `${row.landType || '未提供'} / ${row.forestTypeLabel || row.forestType || '未提供'}` }, { title: '龄组', dataIndex: 'ageGroup', width: 90 }, { title: '郁闭度', dataIndex: 'closure', width: 90 }, { title: '平均株数/公顷', dataIndex: 'averageTreeCountPerHa', width: 120, render: (value: string) => value ? `${Number(value).toFixed(0)} 株` : '—' }, { title: '目标郁闭度', dataIndex: 'targetClosure', width: 105, render: (value: string) => value || '—' }, { title: '间伐比例', dataIndex: 'thinningRate', width: 95, render: (value: string, row) => <span title={row.thinningRateBasis}>{value || '—'}</span> }, { title: '间伐株数', dataIndex: 'thinningTreeCount', width: 95, render: (value: string) => value ? `${value} 株` : '—' }, { title: '作业后株数', dataIndex: 'afterTreeCount', width: 105, render: (value: string) => value ? `${value} 株` : '—' }, { title: '坡度', dataIndex: 'slope', width: 90 }, { title: '任务书作业类型', dataIndex: 'requestedOperationType', width: 140 }, { title: '设计状态', dataIndex: 'status', width: 160, render: (value: string, row) => <span title={row.thinningCalculationBasis}>{value}</span> }]} /></section>}
    {decision.pendingConfirmations.length > 0 && <section className="wb__panel"><div className="wb__panel-head"><h2>需要确认的设计事项</h2><span className="wb-pill pending">{decision.pendingConfirmations.length} 项</span></div><div className="wb-list">{decision.pendingConfirmations.map((item, index) => <div className="wb-row" key={`${index}-${item}`}><span>{index + 1}. {item}</span></div>)}</div></section>}
    {(workflow.error || workflow.success) && <div className={`wb-toast ${workflow.error ? 'is-error' : ''}`}>{workflow.error || workflow.success}</div>}
    <footer className="wb__foot"><div className="wb__foot-note"><strong>{decision.status === 'CONFIRMED' ? '设计决策已确认' : decision.status === 'BLOCKED' ? '请先处理阻断项' : canConfirm ? '设计方案待负责人确认' : '先选择草案并提交负责人确认'}</strong>提交前请核对小班范围、设计事项和参数依据。</div><div className="wb__actions"><button type="button" className="wb-btn btn-press" onClick={() => navigate(`/command${projectQuery(projectId)}`)}><ArrowLeftOutlined /> 返回指挥台</button>{decision.status === 'DRAFT' && <button type="button" className="wb-btn btn-press" disabled={!selected} onClick={() => void run(() => workflow.submitDesign(), `/command${projectQuery(projectId)}`)}>提交负责人确认 <ArrowRightOutlined /></button>}{canConfirm && <label className="inline-field"><span>负责人</span><input value={confirmer} onChange={(event) => setConfirmer(event.target.value)} placeholder="填写姓名" /></label>}{canConfirm && <button type="button" className="wb-btn primary btn-press" disabled={!confirmer.trim()} onClick={() => void run(() => workflow.confirmDesign(confirmer.trim()), `/budget${projectQuery(projectId)}`)}>确认设计决策</button>}</div></footer>
  </div>
}

export function SchemePage() {
  const { project, projectId } = useProjectFromQuery()
  const [decision, setDecision] = useState<DesignDecision>()
  const [dataReady, setDataReady] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    if (!projectId) return
    setLoading(true); setError('')
    try {
      const [snapshot, dataPackage] = await Promise.all([productionApi.getWorkflow(projectId), productionApi.getDataPackage(projectId)])
      setDecision(snapshot.designDecision)
      setDataReady(dataPackage.status === 'READY_FOR_DESIGN')
    } catch (nextError: unknown) {
      setError(nextError instanceof Error ? nextError.message : '设计决策读取失败。')
    } finally { setLoading(false) }
  }, [projectId])

  const generate = async () => {
    if (!project) return
    setLoading(true)
    setError('')
    try {
      await workflowRepository.generateDesignDraft(project.id, project.version)
      await load()
    } catch (nextError: unknown) {
      setError(nextError instanceof Error ? nextError.message : '设计决策生成失败。')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void load() }, [load])

  if (!project) return <div className="wb"><ProductionEmptyState icon={<NodeIndexOutlined />} title="请先选择项目" description="方案设计台需要已确认的数据包。" actionText="进入项目门户" to="/portal" /></div>
  if (loading && !decision) return <div className="wb"><section className="wb__panel"><h2>正在读取设计决策</h2><p className="wb__sub">服务端正在读取当前项目版本。</p></section></div>
  if (!decision) return <div className="wb"><ProductionEmptyState icon={<NodeIndexOutlined />} title="设计决策尚未生成" description={error || '完成数据包确认后，服务端会读取真实小班数据和规则目录生成设计决策。'} actionText="去数据接入台" to={`/import${projectQuery(project.id)}`} />{dataReady && <div className="production-empty-actions"><button type="button" className="wb-btn primary btn-press" disabled={loading} onClick={() => void generate()}>生成设计决策</button></div>}</div>
  return <DecisionBoard decision={decision} projectId={project.id} onRefresh={load} />
}
