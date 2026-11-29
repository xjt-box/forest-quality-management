import { useState } from 'react'
import { ArrowLeftOutlined, AuditOutlined, CheckCircleOutlined, CheckOutlined, DownloadOutlined, ExclamationCircleOutlined, SafetyCertificateOutlined } from '@ant-design/icons'
import { useNavigate } from 'react-router-dom'
import { SignaturePad } from '@/components/SignaturePad'
import { useWorkflowState } from '@/features/workflow/state'
import { REVIEW_STATUS_LABEL, type ReviewRecord } from '@/features/workflow/types'
import { projectQuery } from '@/production/api'
import { useProjectFromQuery } from '@/production/hooks'
import { ProductionEmptyState } from '@/components/ProductionEmptyState'
import '../styles/workbench.css'
import '../styles/design.css'

function apiPath(path: string) { return `${(import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '')}${path}` }

function ReviewBoard({ projectId, projectVersion, review }: { projectId: string; projectVersion: number; review: ReviewRecord }) {
  const navigate = useNavigate()
  const workflow = useWorkflowState(projectId, projectVersion)
  const [reviewer, setReviewer] = useState(review.reviewerName || '')
  const [comment, setComment] = useState('')
  const [signer, setSigner] = useState('')
  const [signatureOpen, setSignatureOpen] = useState(false)
  const [responses, setResponses] = useState<Record<string, string>>({})
  const openIssues = review.issues.filter((issue) => issue.status === 'OPEN')
  const packageHref = apiPath(`/projects/${encodeURIComponent(projectId)}/workflow/deliverables/package/download`)
  const executionHref = apiPath(`/projects/${encodeURIComponent(projectId)}/workflow/review/execution/download`)

  return <div className="wb anim-fade-up">
    <section className="wb__panel"><div className="wb__panel-head"><div><h2>评审记录 · {review.deliverableId}</h2><p className="wb__sub">评审意见、签字记录和交付文件均绑定当前项目版本。</p></div><span className={`wb-pill ${review.status === 'APPROVED' ? 'pass' : review.status === 'BLOCKED' ? 'fail' : 'pending'}`}>{REVIEW_STATUS_LABEL[review.status]}</span></div><div className="reviewed-pipeline"><span className="pipe-node is-done"><span className="dot" />成果已提交</span><span className="pipe-arrow">→</span><span className={['IN_REVIEW', 'MODIFYING', 'APPROVED'].includes(review.status) ? 'pipe-node is-done' : 'pipe-node'}><span className="dot" />评审自检</span><span className="pipe-arrow">→</span><span className={review.status === 'APPROVED' ? 'pipe-node is-done' : 'pipe-node'}><span className="dot" />持证人签字</span><span className="pipe-arrow">→</span><span className={review.status === 'APPROVED' ? 'pipe-node is-current' : 'pipe-node'}><span className="dot" />交付导出</span></div></section>
    {(workflow.error || workflow.success) && <div className={`wb-toast ${workflow.error ? 'is-error' : ''}`}>{workflow.error || workflow.success}</div>}
    <div className="wb__body" style={{ gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)' }}>
      <section className="wb__panel"><div className="wb__panel-head"><h2><SafetyCertificateOutlined /> 评审自查项</h2><span className="wb-pill pass">服务端结果</span></div><div className="wb-list">{review.checklist.map((check) => <div className="wb-step" key={check.key}><div className={`wb-step__idx ${check.status === 'PASS' ? 'is-pass' : 'is-fail'}`}>{check.status === 'PASS' ? '✓' : '!'}</div><div><div className="wb-step__label">{check.label}</div><div className="wb-step__detail">{check.detail}</div></div><span className={`wb-pill ${check.status === 'PASS' ? 'pass' : 'fail'}`}>{check.status === 'PASS' ? '通过' : '阻断'}</span></div>)}</div></section>
      <section className="wb__panel"><div className="wb__panel-head"><h2><ExclamationCircleOutlined /> 评审意见</h2><span className={`wb-pill ${openIssues.length ? 'pending' : 'pass'}`}>{openIssues.length ? `${openIssues.length} 项待处理` : '已闭环'}</span></div>{review.issues.length ? review.issues.map((issue) => <div className={`review-issue ${issue.status === 'RESOLVED' ? 'is-resolved' : ''}`} key={issue.id}><div className="wb__panel-head"><strong>{issue.label}</strong><span className={`wb-pill ${issue.status === 'RESOLVED' ? 'pass' : 'pending'}`}>{issue.status === 'RESOLVED' ? '已处理' : '待处理'}</span></div><p>{issue.detail}</p>{issue.response && <p className="review-response"><CheckOutlined /> {issue.response}</p>}{issue.status === 'OPEN' && review.status === 'MODIFYING' && <><textarea value={responses[issue.id] || ''} onChange={(event) => setResponses((current) => ({ ...current, [issue.id]: event.target.value }))} placeholder="填写处理结果和依据" /><button type="button" className="wb-btn btn-press" onClick={() => void workflow.resolveReviewIssue(issue.id, responses[issue.id] || '')}>提交意见回应</button></>}</div>) : <div className="data-panel-empty"><CheckCircleOutlined /><p>当前没有新增评审意见。</p></div>}</section>
    </div>
    <section className="wb__panel review-records"><div className="wb__panel-head"><h2><AuditOutlined /> 评审操作记录</h2><span className="wb-pill muted">版本审计</span></div>{review.comments.length ? review.comments.map((item) => <div className="review-record" key={item.id}><span className="review-record__dot" /><div><strong>{item.type === 'RETURN' ? '退回意见' : item.type === 'RESPONSE' ? '修改回应' : '评审记录'}</strong><p>{item.text}</p><small>{item.actor} · {new Date(item.createdAt).toLocaleString('zh-CN')}</small></div></div>) : <p className="wb__sub">发起评审后，操作记录显示在这里。</p>}</section>
    <footer className="wb__foot"><div className="wb__foot-note"><strong>{review.status === 'APPROVED' ? '成果已完成签字' : review.status === 'IN_REVIEW' ? '评审处理中' : review.status === 'RETURNED' ? '评审已退回修改' : review.status === 'MODIFYING' ? '请完成意见回应' : '发起评审'}</strong>签字后才能导出交付包和执行段状态。</div><div className="wb__actions"><button type="button" className="wb-btn btn-press" onClick={() => navigate(`/document${projectQuery(projectId)}`)}><ArrowLeftOutlined /> 返回文书生成</button>{review.status === 'DRAFT' && <label className="inline-field"><span>评审人</span><input value={reviewer} onChange={(event) => setReviewer(event.target.value)} placeholder="填写姓名" /></label>}{review.status === 'DRAFT' && <button type="button" className="wb-btn primary btn-press" disabled={!reviewer.trim()} onClick={() => void workflow.openReview(reviewer.trim())}>发起评审</button>}{review.status === 'IN_REVIEW' && <><label className="inline-field inline-field--wide"><span>退回意见</span><input value={comment} onChange={(event) => setComment(event.target.value)} placeholder="退回时填写意见" /></label><button type="button" className="wb-btn btn-press" disabled={!comment.trim()} onClick={() => void workflow.returnReview(comment.trim(), reviewer.trim())}>退回修改</button>{openIssues.length === 0 && <><label className="inline-field"><span>签字人</span><input value={signer} onChange={(event) => setSigner(event.target.value)} placeholder="填写持证负责人" /></label><button type="button" className="wb-btn primary btn-press" disabled={!signer.trim()} onClick={() => setSignatureOpen(true)}>持证人签字</button></>}</>}{review.status === 'RETURNED' && <button type="button" className="wb-btn primary btn-press" onClick={() => void workflow.startModification()}>进入修改处理 →</button>}{review.status === 'MODIFYING' && <button type="button" className="wb-btn primary btn-press" disabled={openIssues.length > 0} onClick={() => void workflow.resubmitReview()}>重新提交评审</button>}{review.status === 'APPROVED' && <><a className="wb-btn primary btn-press" href={packageHref}><DownloadOutlined /> 导出交付包</a><a className="wb-btn btn-press" href={executionHref}><DownloadOutlined /> 导出执行段</a></>}</div></footer>
    <SignaturePad open={signatureOpen} onCancel={() => setSignatureOpen(false)} onConfirm={(dataUrl) => { setSignatureOpen(false); void workflow.approveReview(signer.trim(), dataUrl) }} />
  </div>
}

export function ReviewPage() {
  const { project } = useProjectFromQuery()
  const workflow = useWorkflowState(project?.id || '', project?.version || 0)
  if (!project) return <div className="wb"><ProductionEmptyState icon={<AuditOutlined />} title="请先选择项目" description="评审与交付需要已经提交的真实成果包。" actionText="进入项目门户" to="/portal" /></div>
  if (!workflow.deliverables || workflow.deliverables.status !== 'SUBMITTED') return <div className="wb"><ProductionEmptyState icon={<AuditOutlined />} title="成果尚未提交评审" description={workflow.error || '请先完成文书生成、成果一致性检查和提交评审。'} actionText="返回文书生成" to={`/document${projectQuery(project.id)}`} /></div>
  if (!workflow.review) return <div className="wb"><ProductionEmptyState icon={<AuditOutlined />} title="建立评审记录" description="成果包已经提交，服务端将创建当前版本评审记录。" actionText="建立评审记录" to={`/review${projectQuery(project.id)}`} /><button type="button" className="wb-btn primary btn-press" onClick={() => void workflow.initializeReview()}>建立评审记录</button></div>
  return <ReviewBoard projectId={project.id} projectVersion={project.version} review={workflow.review} />
}
