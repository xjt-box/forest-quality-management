import { useEffect, useMemo, useState } from 'react'
import { Tag } from 'antd'
import { useNavigate } from 'react-router-dom'
import { CheckCircleOutlined, CloseOutlined, FolderOpenOutlined } from '@ant-design/icons'
import { SatelliteParcelMap } from '@/components/SatelliteParcelMap'
import { productionApi, projectAreaBasis, projectQuery, terrainSurfaceFromPackage, type ParcelRecord } from '@/production/api'
import { parcelGeometryToTerrain } from '@/production/parcelGeometry'
import { useProjectContext } from '@/production/useProjectContext'
import { PACKAGE_STATUS_LABEL, type DataPackage } from '@/features/dataIngest/types'
import { useWorkflowState } from '@/features/workflow/state'
import { PIPELINE_STAGES, pipelineStageFor } from '@/features/workflow/pipeline'
import { ProductionEmptyState } from '@/components/ProductionEmptyState'
import '../styles/workbench.css'
import '../styles/design.css'

function numberLabel(value: string | undefined, suffix: string) {
  return value ? `${value} ${suffix}` : '—'
}

export function PortalPage() {
  const navigate = useNavigate()
  const { projects, loading, error, project, projectId, projectLoading } = useProjectContext()
  const [dataPackage, setDataPackage] = useState<DataPackage>()
  const [parcels, setParcels] = useState<ParcelRecord[]>([])
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null)
  const activeProject = project || projects.find((item) => item.id === projectId)
  const activeProjectId = activeProject?.id
  const terrainParcels = useMemo(() => parcelGeometryToTerrain(parcels), [parcels])
  const terrainSurface = useMemo(() => terrainSurfaceFromPackage(dataPackage), [dataPackage])
  const demDataset = dataPackage?.datasets.find(dataset => dataset.type === 'DEM' && dataset.fileName)
  const demJob = dataPackage?.demJob
  const demStatusNote = terrainSurface
    ? 'DEM 高程网格已就绪。'
    : demDataset
      ? demJob?.spatialTask?.status === 'READY'
        ? 'DEM 空间分析已完成，高程网格尚不可用。'
        : 'DEM 已上传；' + (demJob?.spatialTask?.reason || demJob?.resultSummary || '地形分析待处理。')
      : '尚未上传 DEM，可选上传以补充高程与坡度分析。'
  const selectedParcel = selectedIndex == null ? undefined : parcels[selectedIndex - 1]
  const hasVectorFile = Boolean(dataPackage?.datasets.some((dataset) => dataset.type === 'SMALL_CLASS_VECTOR' && dataset.fileName))
  const rendered = terrainParcels.length > 0
  const dataReady = dataPackage?.status === 'READY_FOR_DESIGN'
  const vectorArea = parcels.reduce((sum, parcel) => sum + (Number(parcel.area) || 0), 0)
  const areaBasis = projectAreaBasis(activeProject, dataPackage)
  const designArea = areaBasis.areaHa
  const areaNeedsReview = rendered && designArea != null
    && Math.abs(designArea - vectorArea) > Math.max(0.01, designArea * 0.01)
  const workflow = useWorkflowState(activeProject?.id || '', activeProject?.version || 0)
  const pipelineStage = pipelineStageFor(
    workflow.designDecision || workflow.budget || workflow.deliverables || workflow.review
      ? { designDecision: workflow.designDecision, budget: workflow.budget, deliverables: workflow.deliverables, review: workflow.review, auditEvents: workflow.auditEvents }
      : undefined,
    dataPackage?.status,
  )

  useEffect(() => {
    let active = true
    setDataPackage(undefined)
    setParcels([])
    setSelectedIndex(null)
    if (!activeProjectId) return () => { active = false }
    void Promise.all([productionApi.getDataPackage(activeProjectId), productionApi.getParcels(activeProjectId)])
      .then(([nextPackage, nextParcels]) => { if (active) { setDataPackage(nextPackage); setParcels(nextParcels.items) } })
      .catch(() => { if (active) setParcels([]) })
    return () => { active = false }
  }, [activeProjectId])

  if ((loading && !projects.length) || (projectId && projectLoading && !activeProject)) return <div className="wb"><section className="wb__panel"><h2>正在读取项目</h2><p className="wb__sub">正在从服务端读取项目档案。</p></section></div>
  if (!activeProject) return <div className="wb"><ProductionEmptyState icon={<FolderOpenOutlined />} title={projects.length ? '请选择项目' : '还没有项目档案'} description={error || '请从右上角选择项目，或新建项目档案。'} actionText="新建项目档案" to="/archive?mode=new" /></div>

  return (
    <div className="portal3d">
      <div className="portal3d__scene">
        <SatelliteParcelMap parcels={parcels} selectedId={rendered ? selectedIndex : null} onSelect={rendered ? setSelectedIndex : undefined} unrendered={!rendered} />
      </div>

      {!rendered ? (
        <section className="portal3d__guide">
          <h1>{activeProject.form.projectName || '未命名项目'}</h1>
          <p>{hasVectorFile ? '小班文件已接收，当前尚无可显示的空间边界。请到数据接入台查看解析和质量结果。' : '项目已建档，上传小班矢量后可在这里查看真实边界。DEM 可选上传，用于补充地形分析。'}</p>
          <div className="portal3d__guide-step"><span className="step-no">当前状态</span><strong>{dataPackage ? PACKAGE_STATUS_LABEL[dataPackage.status] : '读取中'}</strong></div>
          <button type="button" className="wb-btn primary btn-press" onClick={() => navigate(`/import${projectQuery(activeProject.id)}`)}>查看数据接入 →</button>
        </section>
      ) : (
        <>
          <section className="portal3d__card anim-fade-up">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}><span className="portal-source-tag"><CheckCircleOutlined /> 服务端项目</span><Tag color="green">{activeProject.form.projectType || '森林质量提升'}</Tag></div>
            <h1>{activeProject.form.projectName}</h1>
            <div className="stat-grid">
              <div className="stat-cell"><span>项目面积基准</span><strong>{designArea ? `${designArea.toFixed(4)} 公顷` : '—'}</strong><small>{areaBasis.source}</small></div>
              <div className="stat-cell"><span>小班汇总面积</span><strong>{vectorArea ? `${vectorArea.toFixed(4)} 公顷` : '—'}</strong></div>
              <div className="stat-cell"><span>小班数</span><strong>{parcels.length || '—'} 个</strong></div>
              <div className="stat-cell"><span>计划投资</span><strong>{numberLabel(activeProject.form.investment, '万元')}</strong></div>
            </div>
            <p className="portal3d__source-note">项目编号：{activeProject.id} · 地图显示已解析的小班真实边界。{demStatusNote}{!dataReady && '数据包待确认，完成质量核对后继续设计。'}</p>
            {areaNeedsReview && <p className="portal3d__area-warning">{areaBasis.source}面积基准 {designArea?.toFixed(4)} 公顷，与小班汇总相差 {Math.abs((designArea || 0) - vectorArea).toFixed(4)} 公顷；成果签发前请核对设计范围。{areaBasis.archiveAreaHa != null && areaBasis.taskBookAreaHa != null ? ` 档案人工录入 ${areaBasis.archiveAreaHa.toFixed(4)} 公顷已保留为档案值。` : ''}</p>}
          </section>
          <div className="portal3d__cta"><button type="button" className="wb-btn primary btn-press" onClick={() => navigate(`${dataReady ? '/command' : '/import'}${projectQuery(activeProject.id)}`)}>{dataReady ? '进入设计指挥台' : '核对并确认数据包'}</button></div>
          {selectedParcel && (
            <aside className="portal3d__drawer anim-fade-up">
              <h2>{selectedParcel.name}<button type="button" className="portal3d__close" aria-label="关闭" onClick={() => setSelectedIndex(null)}><CloseOutlined /></button></h2>
              <div className="wb__section-title">合规审查</div>
              <div className="wb-list portal3d__check-list">{selectedParcel.gate.checks.map((check) => <div className="wb-row portal3d__check-row" key={check.key}><span className="portal3d__check-label">{check.label}</span><div className="portal3d__check-detail"><span className={`wb-pill ${check.pass ? 'pass' : 'fail'}`}>{check.result} {check.pass ? '✓' : '!'}</span>{check.sourceUrl && <a href={check.sourceUrl} target="_blank" rel="noreferrer">查看依据</a>}</div></div>)}</div>
              <div className="wb__section-title">小班属性</div>
              <div className="wb-list"><div className="wb-row"><span>面积</span><strong>{selectedParcel.areaMu ? `${Number(selectedParcel.areaMu).toFixed(4)} 亩（${Number(selectedParcel.area).toFixed(4)} 公顷）` : '—'}</strong></div><div className="wb-row"><span>优势树种</span><strong>{selectedParcel.dominantSpecies || '未提供'}</strong></div><div className="wb-row"><span>树种组合</span><strong>{selectedParcel.speciesComposition ? selectedParcel.speciesCompositionSource === 'dominantSpecies' ? `参考优势树种：${selectedParcel.speciesComposition}` : selectedParcel.speciesComposition : '未提供（选填）'}</strong></div><div className="wb-row"><span>郁闭度</span><strong>{selectedParcel.closure || '—'}</strong></div><div className="wb-row"><span>坡度</span><strong>{selectedParcel.slope || '—'}</strong></div></div>
              <button type="button" className="wb-btn primary btn-press" onClick={() => navigate(`/gate${projectQuery(activeProject.id)}`)}>去合规审查台查看 →</button>
            </aside>
          )}
        </>
      )}
      <div className="portal3d__hint">{rendered ? '点击真实小班查看详情' : '空间小班待接入'}</div>
      <div className="portal3d__pipeline">
        {PIPELINE_STAGES.map((item, index) => (
          <span key={item} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span className={`pipe-node${index < pipelineStage ? ' is-done' : index === pipelineStage ? ' is-current' : ''}`}><span className="dot" />{item}</span>
            {index < PIPELINE_STAGES.length - 1 && <span className="pipe-arrow">→</span>}
          </span>
        ))}
      </div>
    </div>
  )
}
