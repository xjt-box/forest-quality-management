import { useCallback, useEffect, useMemo, useState } from 'react'
import { Table, Tag } from 'antd'
import { ArrowRightOutlined, CloudUploadOutlined, ReloadOutlined, SafetyCertificateOutlined } from '@ant-design/icons'
import { useNavigate } from 'react-router-dom'
import { SatelliteParcelMap } from '@/components/SatelliteParcelMap'
import { ProductionEmptyState } from '@/components/ProductionEmptyState'
import { productionApi, projectQuery, terrainSurfaceFromPackage, type ParcelRecord } from '@/production/api'
import type { DataPackage } from '@/features/dataIngest/types'
import { parcelGeometryToTerrain } from '@/production/parcelGeometry'
import { useProjectFromQuery } from '@/production/hooks'
import '../styles/workbench.css'
import '../styles/design.css'

export function GatePage() {
  const navigate = useNavigate()
  const { project, projectId } = useProjectFromQuery()
  const [parcels, setParcels] = useState<ParcelRecord[]>([])
  const [dataPackage, setDataPackage] = useState<DataPackage>()
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [checked, setChecked] = useState(false)
  const terrainParcels = useMemo(() => parcelGeometryToTerrain(parcels), [parcels])
  const terrainSurface = useMemo(() => terrainSurfaceFromPackage(dataPackage), [dataPackage])
  const selected = parcels[selectedIndex]
  const allPass = parcels.length > 0 && parcels.every((parcel) => parcel.gate.pass)

  const load = useCallback(() => {
    if (!projectId) return
    setLoading(true); setError('')
    void Promise.all([productionApi.getParcels(projectId), productionApi.getDataPackage(projectId)])
      .then(([response, nextPackage]) => { setParcels(response.items); setDataPackage(nextPackage); setChecked(true) })
      .catch((nextError: unknown) => setError(nextError instanceof Error ? nextError.message : '小班合规结果读取失败。'))
      .finally(() => setLoading(false))
  }, [projectId])

  useEffect(() => { load() }, [load])

  if (!project) return <div className="wb"><ProductionEmptyState icon={<SafetyCertificateOutlined />} title="请先选择项目" description="合规审查需要已建档项目和真实小班数据。" actionText="进入项目门户" to="/portal" /></div>
  if (!parcels.length && !loading) return <div className="wb"><ProductionEmptyState icon={<CloudUploadOutlined />} title="尚未接入小班矢量" description={error || '完成数据接入后，服务端才会返回小班合规审查结果。'} actionText="去数据接入台" to={`/import${projectQuery(project.id)}`} /></div>

  return <div className="wb wb--map anim-fade-up">
    <section className="wb__panel gate-head"><div className="wb__panel-head"><div><h2>前置判定</h2><p className="wb__sub">树种组合和小班疫区字段为选填；系统结合县级公告与优势树种识别松类风险。</p></div><div className="gate-head__btns"><span className={`wb-pill ${allPass ? 'pass' : 'pending'}`}>{checked ? `${parcels.filter((parcel) => parcel.gate.pass).length} / ${parcels.length} 小班通过` : '待读取'}</span><button type="button" className="wb-btn primary btn-press" disabled={loading} onClick={load}><ReloadOutlined /> {loading ? '读取中…' : '刷新服务端判定'}</button></div></div></section>
    {error && <div className="wb-toast is-error">{error}</div>}
    <div className="wb__body gate__body">
      <section className="gate-scene"><div className="gate-scene__bar">{terrainParcels.length ? `真实小班边界 · 卫星影像${terrainSurface ? ' · DEM 已接入' : ''}` : '服务端小班记录 · 等待空间边界'} · 选中：{selected?.name || '—'}</div><div className="gate-scene__body"><SatelliteParcelMap parcels={parcels} unrendered={!terrainParcels.length} selectedId={selected ? selectedIndex + 1 : null} onSelect={terrainParcels.length ? (id) => setSelectedIndex(id - 1) : undefined} /></div></section>
      <section className="wb__panel"><div className="wb__panel-head"><h2>小班列表 · 合规审查</h2><span className={`wb-pill ${allPass ? 'pass' : 'pending'}`}>{allPass ? '全部通过' : '存在待核对项'}</span></div><Table<ParcelRecord> className="gate-parcel-table" size="small" rowKey="id" dataSource={parcels} pagination={false} scroll={{ y: 420, x: 560 }} onRow={(_, index) => ({ onClick: () => setSelectedIndex(index ?? 0), style: { cursor: 'pointer', background: index === selectedIndex ? 'rgba(var(--primary-rgb),0.12)' : undefined } })} columns={[{ title: '小班', dataIndex: 'name', width: 72 }, { title: '面积（亩）', dataIndex: 'areaMu', width: 88, render: (value: string) => value ? Number(value).toFixed(4) : '—' }, { title: '优势树种', dataIndex: 'dominantSpecies', width: 100, render: (value: string) => value || '未提供' }, { title: '林种', dataIndex: 'forestType', width: 72, render: (value: string) => <Tag color="green">{value || '待确认'}</Tag> }, { title: '龄组', dataIndex: 'ageGroup', width: 70, render: (value: string) => <Tag color="blue">{value || '待确认'}</Tag> }, { title: '审查', width: 64, render: (_, parcel) => <span className={`wb-pill ${parcel.gate.pass ? 'pass' : 'fail'}`}>{parcel.gate.pass ? '通过' : '拦截'}</span> }]} /></section>
      <section className="wb__panel"><div className="wb__panel-head"><h2>审查明细 · {selected?.name || '—'}</h2>{selected && <span className={`wb-pill ${selected.gate.pass ? 'pass' : 'fail'}`}>{selected.gate.pass ? '通过' : '需处理'}</span>}</div><div className="wb__section-title">三项合规审查</div><div className="wb-list">{selected?.gate.checks.map((check, index) => <div key={check.key} className={`wb-step${check.pass ? ' is-done' : ' is-running'}`}><div className="wb-step__idx">{check.pass ? '✓' : String(index + 1)}</div><div><div className="wb-step__label">{check.label}</div><div className="wb-step__detail">{check.result}</div>{check.sourceUrl && <a href={check.sourceUrl} target="_blank" rel="noreferrer">查看{check.sourceReference || '公告'}来源</a>}</div><span className={`wb-pill ${check.pass ? 'pass' : 'fail'}`}>{check.pass ? '通过' : '处理'}</span></div>)}</div><div className="wb__section-title">当前小班属性</div><div className="wb-list"><div className="wb-row"><span>小班面积</span><strong>{selected?.areaMu ? `${Number(selected.areaMu).toFixed(4)} 亩（${Number(selected.area).toFixed(4)} 公顷）` : '—'}</strong></div><div className="wb-row"><span>优势树种</span><strong>{selected?.dominantSpecies || '未提供'}</strong></div><div className="wb-row"><span>树种组合</span><strong>{selected?.speciesComposition ? selected.speciesCompositionSource === 'dominantSpecies' ? `参考优势树种：${selected.speciesComposition}` : selected.speciesComposition : '未提供（选填）'}</strong></div><div className="wb-row"><span>坡度</span><strong>{selected?.slope || '—'}</strong></div><div className="wb-row"><span>郁闭度</span><strong>{selected?.closure || '—'}</strong></div><div className="wb-row"><span>地类</span><strong>{selected?.landType || '—'}</strong></div></div></section>
    </div>
    <footer className="wb__foot"><div className="wb__foot-note"><strong>{allPass ? '前置门禁通过' : '请先处理阻断项'}</strong>全部小班通过后，才能进入方案设计和参数确认。</div><div className="wb__actions"><button type="button" className="wb-btn primary btn-press" disabled={!allPass} onClick={() => navigate(`/scheme${projectQuery(project.id)}`)}>进入方案设计 <ArrowRightOutlined /></button></div></footer>
  </div>
}
