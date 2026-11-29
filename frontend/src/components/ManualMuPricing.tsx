import { useEffect, useState } from 'react'
import { InputNumber } from 'antd'
import { CalculatorOutlined, ReloadOutlined } from '@ant-design/icons'
import { workflowRepository } from '@/features/workflow/repository'
import type { WorkflowState } from '@/features/workflow/state'
import type { ManualPricingContext } from '@/features/workflow/types'
import './manual-mu-pricing.css'

export function ManualMuPricing({ projectId, workflow, onDirty }: { projectId: string; workflow: WorkflowState; onDirty?: (dirty: boolean) => void }) {
  const [context, setContext] = useState<ManualPricingContext>()
  const [rates, setRates] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [loading, setLoading] = useState(false)
  const budget = workflow.budget
  const locked = budget?.status === 'CONFIRMED' || budget?.status === 'NEEDS_CONFIRMATION'
  useEffect(() => {
    let active = true
    setContext(undefined)
    setError('')
    setLoading(true)
    workflowRepository.getManualPricingContext(projectId).then((value) => { if (active) setContext(value) }).catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : '读取小班类型与面积失败。') }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [projectId, workflow.designDecision?.version, retry])
  useEffect(() => {
    setRates(Object.fromEntries((budget?.manualRates || []).map((rate) => [rate.operationType, rate.unitPrice])))
    onDirty?.(false)
  }, [projectId, budget?.version, budget?.manualRates, onDirty])
  const valid = Boolean(context?.groups.length && context.groups.every((group) => /^\d+(?:\.\d{1,2})?$/.test(rates[group.operationType] || '') && Number(rates[group.operationType]) > 0 && Number(rates[group.operationType]) <= 100000000))
  const areaMu = context?.groups.reduce((sum, group) => sum + group.areaMu, 0) || 0
  const count = context?.groups.reduce((sum, group) => sum + group.smallClassCount, 0) || 0
  return <section className="budget-source-card manual-mu-pricing">
    <div className="budget-source-card__head"><div><h3><CalculatorOutlined /> 手动填写亩均综合费用</h3><p>全部费用包干 · 元/亩</p></div><span className="wb-pill muted">可替代上传价格依据</span></div>
    {loading && <p role="status">正在读取设计小班…</p>}
    {error && <div className="wb-toast is-error" role="alert">{error}<button type="button" className="wb-btn" title="重新读取" onClick={() => setRetry((value) => value + 1)}><ReloadOutlined /></button></div>}
    {context && <><p className="budget-note">已确认设计：{count} 个小班，{areaMu.toLocaleString('zh-CN', { maximumFractionDigits: 6 })} 亩（1 公顷 = 15 亩）</p>
      <div className="manual-mu-pricing__rows">{context.groups.map((group) => <div className="manual-mu-pricing__row" key={group.operationType}>
        <div><strong>{group.operationType}</strong><small>{group.smallClassCount} 个小班 · {group.areaMu.toLocaleString('zh-CN', { maximumFractionDigits: 6 })} 亩</small></div>
        <label><span>综合单价（元/亩）</span><InputNumber aria-label={`${group.operationType}综合单价（元/亩）`} stringMode min="0.01" max="100000000" precision={2} placeholder="填写单价" value={rates[group.operationType] || null} disabled={locked || workflow.loading} onChange={(value) => { setRates((previous) => ({ ...previous, [group.operationType]: value == null ? '' : String(value) })); onDirty?.(true) }} /></label>
      </div>)}</div>
      <p className="budget-note">综合单价包含人工、材料、机械、管理费、利润及税金等全部费用，不另加费。小班金额按分四舍五入后汇总。</p>
      <button type="button" className="wb-btn primary btn-press" disabled={!valid || locked || workflow.loading} onClick={() => void workflow.generateBudget({ pricingMode: 'MANUAL_MU', designVersion: context.designVersion, manualRates: context.groups.map((group) => ({ operationType: group.operationType, unitPrice: rates[group.operationType] })) })}><CalculatorOutlined /> 按亩均综合单价生成概算</button>
    </>}
  </section>
}
