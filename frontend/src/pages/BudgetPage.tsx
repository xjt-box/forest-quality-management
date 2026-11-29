import { useCallback, useEffect, useMemo, useState } from 'react'
import { Table, Tag } from 'antd'
import { ArrowLeftOutlined, CalculatorOutlined, CheckCircleOutlined, CloudUploadOutlined } from '@ant-design/icons'
import { useNavigate } from 'react-router-dom'
import { useWorkflowState, type WorkflowState } from '@/features/workflow/state'
import { BUDGET_STATUS_LABEL, type BudgetLineItem, type BudgetSnapshot } from '@/features/workflow/types'
import { DATASET_STATUS_LABEL, type Dataset } from '@/features/dataIngest/types'
import { productionApi, projectQuery } from '@/production/api'
import { useProjectFromQuery } from '@/production/hooks'
import { ProductionEmptyState } from '@/components/ProductionEmptyState'
import { ManualMuPricing } from '@/components/ManualMuPricing'
import '../styles/workbench.css'
import '../styles/design.css'

const PRICE_BASIS_ACCEPT = '.doc,.docx,.xlsx,.xls,.csv,.pdf'
const PRICE_BASIS_READY_STATUSES = new Set<Dataset['status']>(['QUALITY_REVIEW', 'CONFIRMED'])
const isStructuredPriceBasis = (dataset?: Dataset) => Boolean(dataset?.fileName && /\.(csv|xlsx|xls|doc|docx)$/i.test(dataset.fileName))
const isPriceBasisReady = (dataset?: Dataset) => Boolean(dataset && isStructuredPriceBasis(dataset) && PRICE_BASIS_READY_STATUSES.has(dataset.status) && (dataset.qualityReport?.errorCount || 0) === 0)

interface PriceBasisUploadProps {
  dataset?: Dataset
  uploading: boolean
  error?: string
  success?: string
  onUpload: (file: File) => void
}

function PriceBasisUpload({ dataset, uploading, error, success, onUpload }: PriceBasisUploadProps) {
  const ready = isPriceBasisReady(dataset)
  const attachmentOnly = Boolean(dataset?.fileName && /\.pdf$/i.test(dataset.fileName))
  const standardLibrary = dataset?.metadata?.dataKind === 'PRICE_LIBRARY'
  const statusLabel = attachmentOnly ? '参考附件已保存' : dataset ? DATASET_STATUS_LABEL[dataset.status] : '尚未上传'
  const note = attachmentOnly
    ? 'PDF 已留存。请上传带结构化定额或费用明细的 Word、Excel 或 CSV 后生成概算。'
    : standardLibrary
      ? `标准价格库已载入${dataset?.qualityReport?.featureCount ? `（${dataset.qualityReport.featureCount}）` : ''}；生成概算时读取当前项目工程量。`
      : dataset?.notes?.join(' ') || (ready ? '已通过基础字段检查，可以生成概算。' : '正在检查价格字段。')

  return <section className="budget-source-card">
    <div className="budget-source-card__head">
      <div>
        <h3><CloudUploadOutlined /> 概算价格依据</h3>
        <p>价格依据统一在概算台上传和替换；已有文件会自动读取，无需重复上传。</p>
      </div>
      <span className={`wb-pill ${ready ? 'pass' : dataset?.fileName ? 'pending' : 'muted'}`}>{statusLabel}</span>
    </div>
    <div className="budget-source-card__action-row">
      <label className="wb-btn primary btn-press">
        {uploading ? '上传处理中…' : dataset?.fileName ? '替换价格依据' : '上传价格依据'}
        <input type="file" hidden accept={PRICE_BASIS_ACCEPT} disabled={uploading} onChange={(event) => { const file = event.target.files?.[0]; if (file) onUpload(file); event.currentTarget.value = '' }} />
      </label>
      {dataset?.fileName && <span className="budget-source-card__status">{note}</span>}
    </div>
    {dataset?.fileName && <div className="budget-source-card__file"><CheckCircleOutlined /> {dataset.fileName}</div>}
    <p className="budget-source-card__guide">推荐上传一个 CSV 标准价格库。也支持 DOC、DOCX、Excel；PDF 可作参考附件。标准价格库需含：定额编号、费用项、计量单位、基价、适用条件、定额依据、价格日期。项目工程量由当前项目设计读取。</p>
    <p className="budget-source-card__guide">确认概算需含六项拆分：人工费、材料费、机械费、管理费、利润、税金。</p>
    {error && <div className="wb-toast is-error budget-source-card__feedback" role="alert">{error}</div>}
    {success && <div className="wb-toast budget-source-card__feedback" role="status">{success}</div>}
  </section>
}

interface BudgetPreviewGroup {
  key: string
  workItem: string
  quotaBasis: string
  priceSource: string
  unit: string
  unitPrice: string
  quantity: number
  subtotal: number
  lineCount: number
  smallClassCount: number
}

const toNumber = (value?: string) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

const formatPreviewNumber = (value: number, maximumFractionDigits = 2) => value.toLocaleString('zh-CN', { maximumFractionDigits })

function BudgetPreview({ items }: { items: BudgetLineItem[] }) {
  const groups = useMemo<BudgetPreviewGroup[]>(() => {
    const grouped = new Map<string, BudgetPreviewGroup & { smallClassIds: Set<string> }>()
    items.forEach((item) => {
      const key = [item.workItem, item.quotaBasis, item.priceSource, item.unit, item.unitPrice].join('|')
      const current = grouped.get(key) || {
        key,
        workItem: item.workItem,
        quotaBasis: item.quotaBasis,
        priceSource: item.priceSource,
        unit: item.unit,
        unitPrice: item.unitPrice,
        quantity: 0,
        subtotal: 0,
        lineCount: 0,
        smallClassCount: 0,
        smallClassIds: new Set<string>(),
      }
      current.quantity += toNumber(item.quantity)
      current.subtotal += toNumber(item.subtotal)
      current.lineCount += 1
      if (item.smallClassId) current.smallClassIds.add(item.smallClassId)
      grouped.set(key, current)
    })
    return Array.from(grouped.values()).map(({ smallClassIds, ...group }) => ({ ...group, smallClassCount: smallClassIds.size || group.lineCount }))
  }, [items])

  const directCost = groups.reduce((sum, group) => sum + group.subtotal, 0)

  return <div className="budget-preview">
    <div className="budget-preview__stats" aria-label="附表汇总">
      <div className="budget-preview__stat"><span>费用项</span><strong>{groups.length} 项</strong></div>
      <div className="budget-preview__stat"><span>小班明细</span><strong>{items.length} 条</strong></div>
      <div className="budget-preview__stat"><span>费用项小计</span><strong>{formatPreviewNumber(directCost)} 元</strong></div>
    </div>
    <div className="budget-preview__table-wrap">
      <table className="budget-preview-table budget-preview-table--summary">
        <thead><tr><th>工作项</th><th>定额依据</th><th>工程量</th><th>单价</th><th className="budget-preview__amount">小计</th></tr></thead>
        <tbody>{groups.map((group) => <tr key={group.key}>
          <td data-label="工作项"><strong>{group.workItem}</strong><small>{group.smallClassCount} 个小班 · {group.lineCount} 条明细</small></td>
          <td data-label="定额依据">{group.quotaBasis}<small className="budget-preview__meta">价格来源：{group.priceSource}</small></td>
          <td data-label="工程量">{formatPreviewNumber(group.quantity, 4)} <small>{group.unit}</small></td>
          <td data-label="单价">{group.unitPrice}</td>
          <td data-label="小计" className="budget-preview__amount">{formatPreviewNumber(group.subtotal)} 元</td>
        </tr>)}</tbody>
      </table>
    </div>
    <details className="budget-preview-details">
      <summary>查看逐小班明细 <span>共 {items.length} 条</span></summary>
      <div className="budget-preview-details__body">
        <table className="budget-preview-table budget-preview-table--detail">
          <thead><tr><th>小班号</th><th>工作项</th><th>工程量</th><th>工程量依据</th><th>单价</th><th>小计</th></tr></thead>
          <tbody>{items.map((item) => <tr key={item.id}>
            <td>{item.smallClassId || '汇总'}</td>
            <td>{item.workItem}</td>
            <td>{item.quantity} <small>{item.unit}</small></td>
            <td>{item.quantityBasis || '—'}</td>
            <td>{item.unitPrice}</td>
            <td className="budget-preview__amount">{item.subtotal} 元</td>
          </tr>)}</tbody>
        </table>
      </div>
    </details>
  </div>
}

function BudgetBoard({
  projectId,
  budget,
  workflow,
  priceDataset,
  priceUploading,
  priceError,
  priceSuccess,
  onUploadPriceBasis,
}: {
  projectId: string
  budget: BudgetSnapshot
  workflow: WorkflowState
  priceDataset?: Dataset
  priceUploading: boolean
  priceError?: string
  priceSuccess?: string
  onUploadPriceBasis: (file: File) => void
}) {
  const navigate = useNavigate()
  const [confirmer, setConfirmer] = useState('')
  const [manualDirty, setManualDirty] = useState(false)
  const [quoteDateReviewed, setQuoteDateReviewed] = useState(Boolean(budget.quoteDateAcknowledged))
  useEffect(() => {
    setQuoteDateReviewed(Boolean(budget.quoteDateAcknowledged))
  }, [budget.id, budget.version, budget.quoteDate, budget.quoteDateAcknowledged])
  const total = Number(budget.total || 0)
  const priceSourceReady = isPriceBasisReady(priceDataset)
  const pendingItems = budget.pendingItems || []
  const investmentBreakdown = budget.investmentBreakdown
  const quantitySummary = budget.quantitySummary
  const quoteNeedsReview = budget.quoteStale && !budget.quoteDateAcknowledged
  const canSubmit = !manualDirty && budget.status === 'DRAFT' && budget.lineItems.length > 0 && pendingItems.length === 0 && (!quoteNeedsReview || quoteDateReviewed)
  const canConfirm = budget.status === 'NEEDS_CONFIRMATION'
  const canGenerate = (['DRAFT', 'BLOCKED'].includes(budget.status) || budget.requiresRecalculation) && priceSourceReady
  const submitBudget = async () => {
    if (await workflow.submitBudget(quoteDateReviewed)) navigate(`/command${projectQuery(projectId)}`)
  }
  const confirmBudget = async () => {
    if (await workflow.confirmBudget(confirmer.trim())) navigate(`/document${projectQuery(projectId)}`)
  }
  return <div className="wb anim-fade-up">
    <div className="wb__body budget-page__body">
      {budget.status !== 'CONFIRMED' && <section className="wb__panel budget-source-panel"><PriceBasisUpload dataset={priceDataset} uploading={priceUploading} error={priceError} success={priceSuccess} onUpload={onUploadPriceBasis} /><ManualMuPricing key={projectId} projectId={projectId} workflow={workflow} onDirty={setManualDirty} />{manualDirty && <p role="status" className="budget-note">单价已修改，请重新生成概算后再提交确认。</p>}</section>}
      <section className="wb__panel"><div className="wb__panel-head"><h2>概算总额</h2><Tag color="gold">{BUDGET_STATUS_LABEL[budget.status]}</Tag></div>{budget.requiresRecalculation && <p className="budget-note" role="alert">此概算沿用旧工程量，请按实际小班重新计算，并重新提交确认。</p>}<div className="budget-total">{budget.total || '0.00'} <small>元</small></div><p className="wb__sub">{budget.pricingMode === 'MANUAL_MU' ? '按实际亩数与人工填报综合单价计算，全部费用已包含，不另加费。' : '依据服务端工程量、单价和坡度系数计算，数字随当前设计版本锁定。'}</p><div className="wb-list"><div className="wb-row"><span>定额版本</span><strong>{budget.quotaVersion || '—'}</strong></div><div className="wb-row"><span>价格来源</span><strong>{budget.quoteSource || '—'}</strong></div><div className="wb-row"><span>报价日期</span><strong>{budget.quoteDate || '—'}</strong></div></div><div className="wb__section-title">概算提示</div>{budget.notes.map((note) => <p className="budget-note" key={note}>{note}</p>)}{quoteNeedsReview && budget.status === 'DRAFT' && <label className="budget-price-review"><input type="checkbox" checked={quoteDateReviewed} onChange={(event) => setQuoteDateReviewed(event.target.checked)} /><span>我已核对价格来源和有效期，允许提交技术负责人复核</span></label>}{budget.quoteDateAcknowledged && <p className="budget-price-review__done">已记录价格日期核对：{budget.quoteDateAcknowledgedBy || '当前用户'} · {budget.quoteDateAcknowledgedAt ? new Date(budget.quoteDateAcknowledgedAt).toLocaleString('zh-CN') : '已确认'}</p>}</section>
      <section className="wb__panel"><div className="wb__panel-head"><h2>工程量与费用构成</h2><span className="wb-pill pass">合计 {total.toFixed(2)} 元</span></div>{budget.lineItems.some((item) => item.thinningTreeCount) && <p className="budget-note">间伐工程量已按小班平均株数、面积和林种经验比例换算：公益林15%、商品林20%；表内株数为当前试算值，提交前请专业确认。</p>}{budget.lineItems.some((item) => item.workItem === '采伐剩余物处理') && <p className="budget-note">剩余物清理量已按小班每公顷蓄积、面积和间伐比例折算：采伐蓄积 × 0.1 吨/立方米；该项依据峤岭样本公式，提交前请专业复核。</p>}{pendingItems.length > 0 && <div className="budget-pending-list" role="alert"><strong>生成概算前需要补充</strong>{pendingItems.map((item) => <div key={`${item.quotaCode}-${item.workItem}`}><span>{item.workItem} · {item.quotaCode}</span><small>{item.reason}</small></div>)}</div>}{quantitySummary && <><div className="wb__section-title">工程量汇总</div><div className="wb-list"><div className="wb-row"><span>设计小班 / 已计算小班</span><strong>{quantitySummary.smallClassCount} / {quantitySummary.estimatedSmallClassCount} 个</strong></div><div className="wb-row"><span>设计总面积</span><strong>{quantitySummary.areaMu} 亩（{quantitySummary.areaHa} 公顷）</strong></div>{quantitySummary.pricedAreaHa && <div className="wb-row"><span>实际计价面积</span><strong>{quantitySummary.pricedAreaMu} 亩（{quantitySummary.pricedAreaHa} 公顷）</strong></div>}{budget.pricingMode !== 'MANUAL_MU' && <><div className="wb-row"><span>作业前 / 间伐 / 作业后株数</span><strong>{quantitySummary.beforeTreeCount} / {quantitySummary.thinningTreeCount} / {quantitySummary.afterTreeCount} 株</strong></div><div className="wb-row"><span>作业前 / 采伐 / 出材 / 作业后蓄积</span><strong>{quantitySummary.beforeVolume} / {quantitySummary.thinningVolume} / {quantitySummary.outputVolume} / {quantitySummary.afterVolume} m³</strong></div><div className="wb-row"><span>剩余物清理量</span><strong>{quantitySummary.residualMass} 吨</strong></div></>}</div></>}
        <Table size="small" rowKey="id" dataSource={budget.lineItems} pagination={false} scroll={{ y: 390, x: budget.pricingMode === 'MANUAL_MU' ? 900 : 1280 }} columns={budget.pricingMode === 'MANUAL_MU' ? [{ title: '小班号', dataIndex: 'smallClassId', width: 90 }, { title: '作业类型', dataIndex: 'workItem', width: 120 }, { title: '计价面积（亩）', dataIndex: 'quantity', width: 130 }, { title: '面积依据', dataIndex: 'quantityBasis', width: 210 }, { title: '综合单价（元/亩）', dataIndex: 'unitPrice', width: 140 }, { title: '综合费用（元）', dataIndex: 'subtotal', width: 140 }] : [{ title: '小班号', dataIndex: 'smallClassId', width: 82, render: (value: string) => value || '汇总' }, { title: '工作项', dataIndex: 'workItem', width: 125 }, { title: '单位', dataIndex: 'unit', width: 68 }, { title: '工程量', dataIndex: 'quantity', width: 78 }, { title: '工程量依据', dataIndex: 'quantityBasis', width: 180, render: (value: string) => value || '—' }, { title: '作业前株数', dataIndex: 'beforeTreeCount', width: 92, render: (value: string) => value ? `${value} 株` : '—' }, { title: '采伐蓄积', dataIndex: 'thinningVolume', width: 90, render: (value: string) => value ? `${value} m³` : '—' }, { title: '出材量', dataIndex: 'outputVolume', width: 82, render: (value: string) => value ? `${value} m³` : '—' }, { title: '剩余物', dataIndex: 'residualMass', width: 78, render: (value: string) => value ? `${value} t` : '—' }, { title: '间伐比例', dataIndex: 'thinningRate', width: 82, render: (value: string, item: { thinningRateBasis?: string }) => <span title={item.thinningRateBasis}>{value || '—'}</span> }, { title: '间伐株数', dataIndex: 'thinningTreeCount', width: 88, render: (value: string) => value ? `${value} 株` : '—' }, { title: '单价', dataIndex: 'unitPrice', width: 78 }, { title: '坡度系数', dataIndex: 'slopeFactor', width: 80 }, { title: '小计', dataIndex: 'subtotal', width: 90 }]} /><div className="wb__section-title">{budget.pricingMode === 'MANUAL_MU' ? '综合单价包含项（未单列）' : '六项费用拆分'}</div><div className="wb-list">{Object.entries(budget.costBreakdown).map(([key, value]) => <div className="wb-row" key={key}><span>{({ labor: '人工费', material: '材料费', machine: '机械费', management: '管理费', profit: '利润', tax: '税金' } as Record<string, string>)[key] || key}</span><strong>{value}</strong></div>)}</div>{investmentBreakdown && <><div className="wb__section-title">投资构成汇总</div><div className="wb-list">{Object.entries(investmentBreakdown).map(([key, value]) => <div className="wb-row" key={key}><span>{({ directCost: '直接工程费', indirectCost: '间接费用合计', enterpriseManagement: '企业管理费', safetyMeasure: '安全生产措施费', winterRain: '冬雨季施工增加费', management: '管理费合计', profit: '利润', tax: '税金' } as Record<string, string>)[key] || key}</span><strong>{value}</strong></div>)}</div></>}</section>
      <section className="wb__panel"><div className="wb__panel-head"><div><h2>附表预览</h2><p className="wb__sub">按工作项汇总，展开后可核对每个小班。</p></div><span className="wb-pill muted">当前版本</span></div>{budget.lineItems.length ? <BudgetPreview items={budget.lineItems} /> : <div className="data-panel-empty"><CalculatorOutlined /><p>上传价格依据并生成概算后，附表会显示在这里。</p></div>}<div className="wb__section-title">版本关系</div><div className="wb-list"><div className="wb-row"><span>设计版本</span><strong>v{budget.decisionVersion}</strong></div><div className="wb-row"><span>概算版本</span><strong>v{budget.version}</strong></div></div></section>
    </div>
    {(workflow.error || workflow.success) && <div className={`wb-toast ${workflow.error ? 'is-error' : ''}`}>{workflow.error || workflow.success}</div>}
    <footer className="wb__foot">
      <div className="wb__foot-note"><strong>{budget.status === 'CONFIRMED' ? '概算已确认' : canConfirm ? '人决策 · 概算待确认' : manualDirty ? '单价已修改，请重新生成概算' : budget.pricingMode === 'MANUAL_MU' ? '当前采用人工填报亩均综合单价' : pendingItems.length ? '概算已阻塞，请补充定额条件后重新生成' : quoteNeedsReview ? '请先核对价格日期' : budget.lineItems.length ? '当前采用上传价格依据' : '请选择上传价格依据或填写亩均综合单价'}</strong>确认后才能进入文书生成和成果交付。</div>
      <div className="wb__actions">
        <button type="button" className="wb-btn btn-press" onClick={() => navigate(`/scheme${projectQuery(projectId)}`)}><ArrowLeftOutlined /> 返回方案设计</button>
        {(['DRAFT', 'BLOCKED'].includes(budget.status) || budget.requiresRecalculation) && <button type="button" className="wb-btn primary btn-press" disabled={!canGenerate || workflow.loading} onClick={() => void workflow.generateBudget({ pricingMode: 'UPLOADED_BASIS' })}><CalculatorOutlined /> 按上传依据生成概算</button>}
        {budget.status === 'DRAFT' && budget.lineItems.length > 0 && <button type="button" className="wb-btn btn-press" disabled={!canSubmit || workflow.loading} onClick={() => void submitBudget()}>{quoteNeedsReview ? '核对后提交概算确认' : '提交概算确认'}</button>}
        {canConfirm && <label className="inline-field"><span>确认人</span><input value={confirmer} onChange={(event) => setConfirmer(event.target.value)} placeholder="填写姓名" /></label>}
        {canConfirm && <button type="button" className="wb-btn primary btn-press" disabled={!confirmer.trim()} onClick={() => void confirmBudget()}><CheckCircleOutlined /><span>概算确认</span></button>}
        {budget.status === 'CONFIRMED' && !budget.requiresRecalculation && <button type="button" className="wb-btn primary btn-press" onClick={() => navigate(`/document${projectQuery(projectId)}`)}>进入文书生成</button>}
      </div>
    </footer>
  </div>
}

export function BudgetPage() {
  const { project } = useProjectFromQuery()
  const workflow = useWorkflowState(project?.id || '', project?.version || 0)
  const [priceDataset, setPriceDataset] = useState<Dataset>()
  const [priceUploading, setPriceUploading] = useState(false)
  const [priceError, setPriceError] = useState('')
  const [priceSuccess, setPriceSuccess] = useState('')

  const loadPriceDataset = useCallback(async () => {
    setPriceError('')
    if (!project?.id) {
      setPriceDataset(undefined)
      return
    }
    setPriceDataset(undefined)
    try {
      const dataPackage = await productionApi.getDataPackage(project.id)
      setPriceDataset(dataPackage.datasets.find((dataset) => dataset.type === 'SEEDLING_QUOTE'))
    } catch (nextError: unknown) {
      setPriceError(nextError instanceof Error ? nextError.message : '概算价格依据状态读取失败。')
    }
  }, [project?.id])

  useEffect(() => { void loadPriceDataset() }, [loadPriceDataset])

  const uploadPriceBasis = async (file: File) => {
    if (!project?.id) return
    setPriceUploading(true)
    setPriceError('')
    setPriceSuccess('')
    try {
      const dataPackage = await productionApi.uploadDataset(project.id, 'SEEDLING_QUOTE', file)
      const dataset = dataPackage.datasets.find((item) => item.type === 'SEEDLING_QUOTE')
      setPriceDataset(dataset)
      if (dataset?.status === 'NEEDS_MAPPING') {
        setPriceError(dataset.notes?.join(' ') || '价格依据字段未完整识别，请补充后重新上传。')
      } else {
        setPriceSuccess(isPriceBasisReady(dataset) ? `${file.name} 已上传并完成基础检查，可以继续生成概算。` : `${file.name} 已保存。生成概算请上传带费用明细的 Word、Excel 或 CSV。`)
        await workflow.refresh()
      }
    } catch (nextError: unknown) {
      setPriceError(nextError instanceof Error ? nextError.message : '价格依据上传失败，请稍后重试。')
    } finally {
      setPriceUploading(false)
    }
  }

  if (!project) return <div className="wb"><ProductionEmptyState icon={<CalculatorOutlined />} title="请先选择项目" description="概算需要已确认的设计决策和真实价格依据。" actionText="进入项目门户" to="/portal" /></div>
  if (!workflow.budget) return <div className="wb"><ProductionEmptyState icon={<CalculatorOutlined />} title="概算工作项尚未建立" description={workflow.error || '先在方案设计台确认设计决策，服务端会建立概算版本。'} actionText="返回方案设计" to={`/scheme${projectQuery(project.id)}`} />{workflow.designDecision?.status === 'CONFIRMED' && <><PriceBasisUpload dataset={priceDataset} uploading={priceUploading} error={priceError} success={priceSuccess} onUpload={(file) => void uploadPriceBasis(file)} /><div className="production-empty-actions"><button type="button" className="wb-btn primary btn-press" disabled={!isPriceBasisReady(priceDataset) || priceUploading || workflow.loading} onClick={() => void workflow.generateBudget()}><CalculatorOutlined /> 按上传依据生成概算</button></div><ManualMuPricing key={project.id} projectId={project.id} workflow={workflow} /></>}</div>
  return <BudgetBoard projectId={project.id} budget={workflow.budget} workflow={workflow} priceDataset={priceDataset} priceUploading={priceUploading} priceError={priceError} priceSuccess={priceSuccess} onUploadPriceBasis={(file) => void uploadPriceBasis(file)} />
}
