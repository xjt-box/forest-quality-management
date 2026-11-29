import { useEffect, useMemo, useState } from 'react'
import { Tag } from 'antd'
import {
  CheckCircleOutlined,
  CheckOutlined,
  CloudUploadOutlined,
  DatabaseOutlined,
  EnvironmentOutlined,
  FileTextOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons'
import { useNavigate } from 'react-router-dom'
import { SatelliteParcelMap } from '@/components/SatelliteParcelMap'
import { useDataIngestState } from '@/features/dataIngest/state'
import { DATASET_STATUS_LABEL, DATASET_TYPE_LABEL, TASK_BOOK_FIELD_KEYS, TASK_BOOK_FIELD_LABELS, type DataPackage, type Dataset, type DatasetType } from '@/features/dataIngest/types'
import { useProjectFromQuery, useProjectList } from '@/production/hooks'
import { productionApi, projectAreaBasis, projectQuery, terrainSurfaceFromPackage, type ParcelRecord } from '@/production/api'
import { parcelGeometryToTerrain } from '@/production/parcelGeometry'
import { ProductionEmptyState } from '@/components/ProductionEmptyState'
import '../styles/workbench.css'
import '../styles/design.css'

const PRIMARY_TYPES: DatasetType[] = ['SMALL_CLASS_VECTOR']
const ALL_TYPES: DatasetType[] = ['SMALL_CLASS_VECTOR', 'SURVEY', 'DEM']
const STEP_LABELS = ['上传小班矢量', '核对字段映射', '确认数据包']
const VECTOR_FIELD_LABELS: Record<string, string> = {
  smallClassId: '小班编号', area: '小班面积及单位', landType: '地类', forestType: '林种', closure: '郁闭度', ageGroup: '龄组', slope: '坡度',
}
const EMPTY_DATASETS: Dataset[] = []

function datasetIcon(type: DatasetType) {
  if (type === 'SMALL_CLASS_VECTOR') return <EnvironmentOutlined />
  if (type === 'DEM') return <DatabaseOutlined />
  if (type === 'SURVEY') return <SafetyCertificateOutlined />
  return <FileTextOutlined />
}

function statusTone(status: Dataset['status']) {
  if (status === 'CONFIRMED') return 'pass'
  if (['QUALITY_REVIEW', 'NEEDS_MAPPING', 'NEEDS_CONFIRMATION', 'UNFILLED'].includes(status)) return 'pending'
  if (status === 'PROCESSING') return 'running'
  return 'muted'
}

function acceptFor(type: DatasetType) {
  if (type === 'TASK_BOOK') return '.pdf,.doc,.docx'
  if (type === 'SMALL_CLASS_VECTOR') return '.zip,.geojson,.csv'
  if (type === 'DEM') return '.zip,.tif,.tiff,.asc'
  if (type === 'SURVEY') return '.zip,.gdb,.xlsx,.xls,.pdf,.csv'
  return undefined
}

function UploadZone({ dataset, disabled, onUpload, uploading }: { dataset: Dataset; disabled: boolean; onUpload: (file: File) => void; uploading: boolean }) {
  const inputId = `primary-upload-${dataset.type.toLowerCase()}`
  return <label className={`reviewed-upload-card${disabled ? ' is-disabled' : ''}`} htmlFor={inputId} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const file = event.dataTransfer.files?.[0]; if (file && !disabled) onUpload(file) }}>
    <span className="reviewed-upload-card__icon">{datasetIcon(dataset.type)}</span>
    <strong>{dataset.label}</strong>
    <small>{dataset.format}</small>
    <span className="reviewed-upload-card__action">{uploading ? '上传处理中…' : '点击选择文件'}</span>
    <input id={inputId} className="reviewed-upload-card__file" type="file" aria-label={`选择${dataset.label}文件`} disabled={disabled} accept={acceptFor(dataset.type)} onChange={(event) => { const file = event.target.files?.[0]; if (file) onUpload(file); event.currentTarget.value = '' }} />
  </label>
}

function DatasetRow({ dataset, onUpload, disabled, uploading }: { dataset: Dataset; onUpload: (file: File) => void; disabled: boolean; uploading: boolean }) {
  return <div className="file-row"><span className="file-row__icon">{datasetIcon(dataset.type)}</span><span className="name" title={dataset.fileName}>{dataset.fileName || DATASET_TYPE_LABEL[dataset.type]}</span><span className={`wb-pill ${statusTone(dataset.status)}`}>{DATASET_STATUS_LABEL[dataset.status]}</span><label className="file-row__replace">{uploading ? '处理中…' : '重新上传'}<input type="file" hidden disabled={disabled} accept={acceptFor(dataset.type)} onChange={(event) => { const file = event.target.files?.[0]; if (file) onUpload(file); event.currentTarget.value = '' }} /></label>{dataset.fileName && <span className="file-row__remove" title="服务端已保存原文件"><CheckOutlined /></span>}</div>
}

function importStepFor(datasets: Dataset[], dataPackage?: DataPackage) {
  if (!dataPackage) return 0
  const vector = datasets.find((dataset) => dataset.type === 'SMALL_CLASS_VECTOR')
  if (!vector?.fileName) return 0
  if (!vector.fieldMapping?.confirmed && vector.status !== 'QUALITY_REVIEW' && vector.status !== 'CONFIRMED') return 1
  return dataPackage.status === 'READY_FOR_DESIGN' ? 3 : 2
}

export function ImportPage() {
  const navigate = useNavigate()
  const { project } = useProjectFromQuery()
  const { projects } = useProjectList()
  const ingest = useDataIngestState(project?.id || '', project?.version || 0)
  const dataPackage = ingest.dataPackage
  const datasets = useMemo(() => (dataPackage?.datasets ?? EMPTY_DATASETS).filter((dataset) => dataset.type !== 'SEEDLING_QUOTE'), [dataPackage?.datasets])
  const qualityIssues = useMemo(() => datasets.reduce((sum, dataset) => sum + (dataset.qualityReport?.warningCount || 0) + (dataset.qualityReport?.errorCount || 0), 0), [datasets])
  const currentStep = importStepFor(datasets, dataPackage)
  const vector = datasets.find((dataset) => dataset.type === 'SMALL_CLASS_VECTOR')
  const dem = datasets.find((dataset) => dataset.type === 'DEM')
  const demResultTone = !dem?.fileName ? 'muted' : dataPackage?.demJob.coverageStatus === 'COMPLETE' ? 'pass' : 'pending'
  const hasSpatialData = datasets.some((dataset) => ['SMALL_CLASS_VECTOR', 'DEM'].includes(dataset.type) && Boolean(dataset.fileName))
  const vectorMapping = Object.entries(vector?.fieldMapping?.mapping || {})
  const missingVectorFields = vector?.fieldMapping?.missingRequiredFields || []
  const areaUnitNote = vector?.notes?.find((note) => note.includes('列名没有标明单位'))
  const [previewParcels, setPreviewParcels] = useState<ParcelRecord[]>([])
  const [previewDetail, setPreviewDetail] = useState('')
  const [previewSelectedId, setPreviewSelectedId] = useState<number | null>(null)
  const terrainPreview = useMemo(() => parcelGeometryToTerrain(previewParcels), [previewParcels])
  const terrainSurface = useMemo(() => terrainSurfaceFromPackage(dataPackage), [dataPackage])
  const previewSelected = previewSelectedId == null ? undefined : previewParcels[previewSelectedId - 1]
  const vectorAreaHa = previewParcels.reduce((sum, parcel) => sum + (Number(parcel.area) || 0), 0)
  const areaBasis = projectAreaBasis(project, dataPackage)
  const areaNeedsReview = previewParcels.length > 0 && areaBasis.areaHa != null
    && Math.abs(vectorAreaHa - areaBasis.areaHa) > Math.max(0.01, areaBasis.areaHa * 0.01)

  useEffect(() => {
    let active = true
    setPreviewParcels([])
    setPreviewSelectedId(null)
    setPreviewDetail('')
    if (!project?.id || !vector?.fileName) return () => { active = false }
    void productionApi.getParcels(project.id)
      .then((response) => {
        if (!active) return
        setPreviewParcels(response.items)
        setPreviewDetail(response.spatial?.detail || '')
      })
      .catch((error: unknown) => {
        if (active) setPreviewDetail(error instanceof Error ? error.message : '小班边界读取失败，请刷新页面重试。')
      })
    return () => { active = false }
  }, [project?.id, vector?.fileName, vector?.updatedAt, dataPackage?.lastUpdatedAt])

  if (!project) return <div className="wb"><ProductionEmptyState icon={<CloudUploadOutlined />} title="选择项目后接入资料" description="数据接入使用服务端项目上下文，先选择一个可进入数据接入的项目。" actionText="返回项目门户" to="/portal" />{projects.length > 0 && <section className="wb__panel project-quick-list"><h2>可用项目</h2>{projects.map((item) => <button type="button" className="wb-row" key={item.id} onClick={() => navigate(`/import${projectQuery(item.id)}`)}><span>{item.form.projectName}</span><span>{item.id} →</span></button>)}</section>}</div>

  const upload = (type: DatasetType, file: File) => { void ingest.upload(type, file) }
  const confirmDataAndContinue = async () => {
    const completed = await ingest.confirmData()
    if (completed) navigate(`/gate${projectQuery(project.id)}`)
  }
  const enterGate = () => { if (dataPackage?.status === 'READY_FOR_DESIGN') navigate(`/gate${projectQuery(project.id)}`) }

  return <div className="wb import-page anim-fade-up">
    <div className="wb__body import-body" style={{ gridTemplateColumns: 'minmax(250px,0.9fr) minmax(0,1fr) minmax(0,1fr)' }}>
      <section className="wb__panel import-input-panel">
        <div className="wb__panel-head"><h2>接入文件</h2><span className="wb-pill pending">先完成必需资料</span></div>
        <p className="wb__sub">项目编号：{project.id} · 项目基本信息已从建档资料读取。</p>
        <div className="reviewed-upload-grid">{PRIMARY_TYPES.map((type) => { const dataset = datasets.find((item) => item.type === type); if (!dataset) return null; return <div key={type}><UploadZone dataset={dataset} disabled={Boolean(ingest.busyAction)} uploading={ingest.uploadingType === type} onUpload={(file) => upload(type, file)} />{dataset.fileName && <DatasetRow dataset={dataset} disabled={Boolean(ingest.busyAction)} uploading={ingest.uploadingType === type} onUpload={(file) => upload(type, file)} />}</div> })}</div>
        <div className="wb__section-title">导入步骤</div>
        <ol className="import-step-list">{STEP_LABELS.map((label, index) => <li className={index < currentStep ? 'is-done' : index === currentStep ? 'is-current' : ''} key={label}><i>{index < currentStep ? '✓' : index + 1}</i><span>{label}</span></li>)}</ol>
        {hasSpatialData && <div className="import-secondary-actions"><button type="button" className="wb-btn import-refresh-action btn-press" disabled={Boolean(ingest.busyAction)} onClick={() => void ingest.refreshSpatial()}><DatabaseOutlined /> {ingest.busyAction === 'spatial' ? 'GIS 解析处理中…' : '重新执行 GIS 解析'}</button></div>}
      </section>

      <section className="wb__panel">
        <div className="wb__panel-head"><h2>项目建档信息</h2><span className="wb-pill pass">已读取</span></div>
        <p className="import-panel-note">以下基本信息来自项目建档，无需重复上传任务书。</p>
          <div className="task-book-result-grid">
            {TASK_BOOK_FIELD_KEYS.map((field) => {
              const label = TASK_BOOK_FIELD_LABELS[field]
              const value = project.form[field] || ''
              return <label key={field} className="archive-field task-book-result-field">
                <span>{label}</span>
                <strong className="task-book-result-value">{value || '未填写'}</strong>
              </label>
            })}
          </div>
      </section>

      <section className="wb__panel">
        <div className="wb__panel-head"><h2>字段映射 profile · {vector?.fieldMapping ? '已读取' : '待导入'}</h2><Tag color="blue">小班矢量</Tag></div>
        {vector?.fileName && <div className="import-vector-preview">
          <div className="import-vector-preview__head"><div><strong>小班边界预览</strong><small>{terrainPreview.length ? `已显示 ${terrainPreview.length} 个小班 · ${vector.fileName}` : previewDetail || '正在读取空间边界…'}</small></div><button type="button" className="wb-btn btn-press" disabled={!terrainPreview.length} onClick={() => navigate(`/portal${projectQuery(project.id)}`)}>查看大图 →</button></div>
          {terrainPreview.length ? <><div className="import-vector-preview__scene"><SatelliteParcelMap parcels={previewParcels} unrendered={false} selectedId={previewSelectedId} onSelect={setPreviewSelectedId} /></div><p className="import-vector-preview__note">{previewSelected ? `${previewSelected.name} · ${Number(previewSelected.areaMu).toFixed(4)} 亩` : terrainSurface ? '真实卫星影像与小班边界已加载；DEM 用于高程分析。' : '点击小班查看编号和面积。红线按原矢量坐标显示。'}</p></> : <p className="import-vector-preview__empty">{previewDetail || '正在读取空间边界…'}</p>}
        </div>}
        {vectorMapping.length ? <div className="wb-list">{vectorMapping.map(([source, target]) => <div className="wb-row" key={source}><span>{source} → {target}</span><strong>已映射</strong></div>)}</div> : <div className="data-panel-empty"><EnvironmentOutlined /><p>上传小班矢量后，这里展示字段映射和服务端质量结果。</p></div>}
        {vector?.qualityReport?.attributeAreaSummary && <p className="import-panel-note">属性面积：{vector.qualityReport.attributeAreaSummary}</p>}
        {missingVectorFields.length > 0 && <div className="wb-toast is-error" role="alert">待补充字段：{missingVectorFields.map((field) => VECTOR_FIELD_LABELS[field] || field).join('、')}。请修正源文件字段后重新上传。{areaUnitNote && <div>{areaUnitNote}</div>}</div>}
        <div className="wb__section-title">DEM 空间分析（选填）</div>
        <p className="import-panel-note">可选上传 DEM，计算项目范围覆盖率和栅格地形因子。未上传时跳过这些计算，继续使用已接入的小班属性。</p>
        <div className="data-source-line"><span className="data-source-line__icon">{datasetIcon('DEM')}</span><div><strong>DEM 地形数据</strong><small>{dem?.format || 'GeoTIFF / ASC（可上传 ZIP）'} · {dem?.fileName || '未提供，相关分析已跳过'}</small></div><label className="wb-btn btn-press">{ingest.uploadingType === 'DEM' ? '处理中…' : dem?.fileName ? '重新上传' : '选填上传'}<input type="file" hidden disabled={Boolean(ingest.busyAction)} accept={acceptFor('DEM')} onChange={(event) => { const file = event.target.files?.[0]; if (file) upload('DEM', file); event.currentTarget.value = '' }} /></label></div>
        <div className="wb-list"><div className="wb-row"><span>分析内容</span><strong>项目范围覆盖率 / 高程统计 / 坡度派生</strong></div><div className="wb-row"><span>处理结果</span><span className={`wb-pill ${demResultTone}`}>{dataPackage?.demJob.resultSummary || '未提供 DEM，相关计算已跳过。'}</span></div></div>
        <div className="wb__section-title">服务端质量检查</div>
        {datasets.filter((dataset) => dataset.qualityReport).map((dataset) => <div className="import-quality-block" key={dataset.id}><strong>{dataset.label}</strong>{dataset.qualityReport?.checks.map((check) => <div className="wb-row" key={check.key}><span>{check.label}</span><span className={`wb-pill ${check.status === 'PASS' ? 'pass' : 'pending'}`}>{check.status === 'PASS' ? '通过' : check.status === 'WARNING' ? '提示' : '待处理'}</span></div>)}</div>)}
        <div className="wb__section-title">辅助资料</div>
        <div className="data-source-list">{ALL_TYPES.filter((type) => !PRIMARY_TYPES.includes(type) && type !== 'DEM').map((type) => { const dataset = datasets.find((item) => item.type === type); if (!dataset) return null; return <div className="data-source-line" key={type}><span className="data-source-line__icon">{datasetIcon(type)}</span><div><strong>{dataset.label}</strong><small>{dataset.format} · {dataset.fileName || '尚未上传'}</small></div><label className="wb-btn btn-press">{ingest.uploadingType === type ? '处理中…' : dataset.fileName ? '重新上传' : '可选上传'}<input type="file" hidden disabled={Boolean(ingest.busyAction)} accept={acceptFor(type)} onChange={(event) => { const file = event.target.files?.[0]; if (file) upload(type, file); event.currentTarget.value = '' }} /></label></div> })}</div>
      </section>
    </div>

    <footer className="wb__foot"><div className="wb__foot-note"><strong>{dataPackage?.status === 'READY_FOR_DESIGN' ? '数据包已确认' : dataPackage?.status === 'NEEDS_CONFIRMATION' ? '请确认数据包' : dataPackage?.status === 'NEEDS_REVIEW' ? `服务端质量提示 ${qualityIssues} 项` : '等待资料上传'}</strong>{areaNeedsReview ? <span className="import-area-warning" role="status">{areaBasis.source}面积基准 {areaBasis.areaHa?.toFixed(4)} 公顷，小班汇总 {vectorAreaHa.toFixed(4)} 公顷，相差 {Math.abs((areaBasis.areaHa || 0) - vectorAreaHa).toFixed(4)} 公顷。成果签发前请核对设计范围；确认数据包后可继续形成设计草案。{areaBasis.archiveAreaHa != null && areaBasis.taskBookAreaHa != null ? ` 档案人工录入 ${areaBasis.archiveAreaHa.toFixed(4)} 公顷已保留为档案值。` : ''}</span> : '原文件、解析状态和操作记录均由服务端保存，确认后进入合规审查。'}</div><div className="wb__foot-actions">{ingest.error && <div className="wb-toast is-error wb__foot-feedback" role="alert">{ingest.error}</div>}{ingest.success && <div className="wb-toast wb__foot-feedback" role="status">{ingest.success}</div>}<div className="wb__actions">{dataPackage?.status === 'NEEDS_REVIEW' && <button type="button" className="wb-btn btn-press" disabled={Boolean(ingest.busyAction)} onClick={() => void ingest.acknowledgeIssues()}><CheckOutlined /> 确认质量检查结果</button>}{dataPackage?.status === 'NEEDS_CONFIRMATION' && <button type="button" className="wb-btn primary btn-press" disabled={Boolean(ingest.busyAction)} onClick={() => void confirmDataAndContinue()}><CheckCircleOutlined /> 确认数据包</button>}{dataPackage?.status === 'READY_FOR_DESIGN' && <button type="button" className="wb-btn primary btn-press" onClick={enterGate}>进入合规审查 <Tag>→</Tag></button>}</div></div></footer>
  </div>
}
