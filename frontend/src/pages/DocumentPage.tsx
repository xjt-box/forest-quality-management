import { ArrowLeftOutlined, CheckCircleOutlined, CloseOutlined, DownloadOutlined, FileTextOutlined, LinkOutlined, SaveOutlined } from '@ant-design/icons'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { useWorkflowState, type WorkflowState } from '@/features/workflow/state'
import { DELIVERABLE_STATUS_LABEL, type DeliverableArtifact, type DeliverablePackage, type DocumentPreview } from '@/features/workflow/types'
import { projectQuery } from '@/production/api'
import { useProjectFromQuery } from '@/production/hooks'
import { ProductionEmptyState } from '@/components/ProductionEmptyState'
import '../styles/workbench.css'
import '../styles/design.css'

const CHAPTERS = ['项目概况与依据', '数据与现状分析', '范围与小班明细', '技术设计', '工程量与概算', '施工与验收', '附表与溯源']

type PreviewSaveState = 'saved' | 'pending' | 'saving' | 'warning' | 'error'

function previewSaveLabel(state: PreviewSaveState) {
  if (state === 'saving') return '保存中…'
  if (state === 'pending') return '待自动保存'
  if (state === 'warning') return '正文已保存，DOCX需复核'
  if (state === 'error') return '保存失败'
  return '已自动保存'
}

function formatSavedAt(value?: string) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return `最近保存 ${date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
}

type PreviewMode = 'preview' | 'markdown'

type PreviewBlock =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'table'; headers: string[]; rows: string[][] }
  | { kind: 'rule' }

function cleanMarkdownText(value: string) {
  return value
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\{(?:width|height)=[^}]+\}/g, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\\[a-zA-Z]+(?:\[[^\]]*\])?(?:\{[^}]*\})?/g, '')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function tableCells(line: string) {
  const value = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return value.split('|').map((cell) => cleanMarkdownText(cell))
}

function isTableDivider(line: string) {
  return /^\|?\s*:?-{3,}/.test(line.trim())
}

function parseMarkdownPreview(content: string): PreviewBlock[] {
  const lines = content.replace(/\r/g, '').split('\n')
  const blocks: PreviewBlock[] = []
  let index = 0
  while (index < lines.length) {
    const current = lines[index].trim()
    if (!current) {
      index += 1
      continue
    }
    if (current.startsWith('\\') || current === '}' || current.startsWith('{')) {
      index += 1
      continue
    }
    const heading = current.match(/^(#{1,3})\s+(.+)$/)
    if (heading) {
      blocks.push({ kind: 'heading', level: heading[1].length, text: cleanMarkdownText(heading[2]) })
      index += 1
      continue
    }
    if (current.startsWith('|') && index + 1 < lines.length && isTableDivider(lines[index + 1])) {
      const headers = tableCells(current)
      const rows: string[][] = []
      index += 2
      while (index < lines.length && lines[index].trim().startsWith('|')) {
        rows.push(tableCells(lines[index]))
        index += 1
      }
      blocks.push({ kind: 'table', headers, rows })
      continue
    }
    if (/^[-*_]{3,}$/.test(current)) {
      blocks.push({ kind: 'rule' })
      index += 1
      continue
    }
    const unordered = current.match(/^[-*]\s+(.+)$/)
    const ordered = current.match(/^\d+[.)]\s+(.+)$/)
    if (unordered || ordered) {
      const orderedList = Boolean(ordered)
      const items: string[] = []
      while (index < lines.length) {
        const line = lines[index].trim()
        const match = orderedList ? line.match(/^\d+[.)]\s+(.+)$/) : line.match(/^[-*]\s+(.+)$/)
        if (!match) break
        items.push(cleanMarkdownText(match[1]))
        index += 1
      }
      blocks.push({ kind: 'list', ordered: orderedList, items })
      continue
    }
    const paragraph: string[] = []
    while (index < lines.length) {
      const line = lines[index].trim()
      if (!line || line.startsWith('\\') || line.startsWith('#') || line.startsWith('|') || /^[-*]\s+/.test(line) || /^\d+[.)]\s+/.test(line)) break
      paragraph.push(cleanMarkdownText(line))
      index += 1
    }
    if (paragraph.length) blocks.push({ kind: 'paragraph', text: paragraph.join(' ') })
    else index += 1
  }
  return blocks
}

function MarkdownReportPreview({ content }: { content: string }) {
  const blocks = parseMarkdownPreview(content)
  return <article className="markdown-report-preview">
    {blocks.map((block, index) => {
      if (block.kind === 'heading') {
        const Heading = block.level === 1 ? 'h1' : block.level === 2 ? 'h2' : 'h3'
        return <Heading key={`${block.kind}-${index}`}>{block.text}</Heading>
      }
      if (block.kind === 'paragraph') return <p key={`${block.kind}-${index}`}>{block.text}</p>
      if (block.kind === 'rule') return <hr key={`${block.kind}-${index}`} />
      if (block.kind === 'list') {
        const List = block.ordered ? 'ol' : 'ul'
        return <List key={`${block.kind}-${index}`}>{block.items.map((item, itemIndex) => <li key={`${index}-${itemIndex}`}>{item}</li>)}</List>
      }
      return <div className="markdown-report-preview__table-wrap" key={`${block.kind}-${index}`}><table><thead><tr>{block.headers.map((header, headerIndex) => <th key={`${index}-h-${headerIndex}`}>{header}</th>)}</tr></thead><tbody>{block.rows.map((row, rowIndex) => <tr key={`${index}-r-${rowIndex}`}>{block.headers.map((_, cellIndex) => <td key={`${index}-${rowIndex}-${cellIndex}`}>{row[cellIndex] || '—'}</td>)}</tr>)}</tbody></table></div>
    })}
  </article>
}

function DocumentPreviewModal({ preview, locked, savePreview, onClose, docxDownloadPath, sourceArtifact }: { preview: DocumentPreview; locked: boolean; savePreview: (content: string) => Promise<DeliverablePackage>; onClose: () => void; docxDownloadPath?: string; sourceArtifact?: DeliverableArtifact }) {
  const [draft, setDraft] = useState(preview.content)
  const [mode, setMode] = useState<PreviewMode>('preview')
  const [saveState, setSaveState] = useState<PreviewSaveState>(preview.saveWarning ? 'warning' : 'saved')
  const [saveError, setSaveError] = useState('')
  const [saveWarning, setSaveWarning] = useState(preview.saveWarning || '')
  const [lastSavedAt, setLastSavedAt] = useState(preview.savedAt)
  const draftRef = useRef(preview.content)
  const savedContentRef = useRef(preview.content)
  const saveTimerRef = useRef<number | undefined>(undefined)
  const savingRef = useRef<Promise<DeliverablePackage> | null>(null)
  const editorRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    editorRef.current?.focus()
    return () => { document.body.style.overflow = previousOverflow }
  }, [])

  useEffect(() => {
    if (mode === 'markdown') editorRef.current?.focus()
  }, [mode])

  useEffect(() => {
    if (draftRef.current === savedContentRef.current && preview.content !== savedContentRef.current) {
      draftRef.current = preview.content
      savedContentRef.current = preview.content
      setDraft(preview.content)
      setLastSavedAt(preview.savedAt)
      setSaveWarning(preview.saveWarning || '')
      setSaveState(preview.saveWarning ? 'warning' : 'saved')
    }
  }, [preview.content, preview.saveWarning, preview.savedAt])

  const saveNow = useCallback(async () => {
    if (locked) return true
    if (savingRef.current) {
      try { await savingRef.current } catch { /* 由发起保存的调用展示错误 */ }
    }
    let target = draftRef.current
    while (target !== savedContentRef.current) {
      setSaveState('saving')
      setSaveError('')
      const request = savePreview(target)
      savingRef.current = request
      try {
        const result = await request
        savedContentRef.current = target
        const warning = result.documentPreview?.saveWarning || ''
        setLastSavedAt(result.documentPreview?.savedAt || new Date().toISOString())
        setSaveWarning(warning)
        setSaveState(warning ? 'warning' : 'saved')
      } catch (error) {
        setSaveState('error')
        setSaveError(error instanceof Error ? error.message : '文书内容保存失败，请重试。')
        return false
      } finally {
        savingRef.current = null
      }
      target = draftRef.current
    }
    return true
  }, [locked, savePreview])

  const scheduleSave = useCallback(() => {
    if (locked) return
    setSaveState('pending')
    setSaveError('')
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(() => { void saveNow() }, 800)
  }, [locked, saveNow])

  useEffect(() => () => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
  }, [])

  const handleClose = async () => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    if (await saveNow()) onClose()
  }

  const handleChange = (value: string) => {
    draftRef.current = value
    setDraft(value)
    scheduleSave()
  }

  return createPortal(<div className="document-preview-modal" role="dialog" aria-modal="true" aria-labelledby="document-preview-title">
    <div className="document-preview-modal__shell">
      <header className="document-preview-modal__head">
        <div>
          <div className="document-preview-modal__eyebrow">文书预览 · {sourceArtifact?.label || '全文报告'}</div>
          <h2 id="document-preview-title">{preview.title}</h2>
          <p>默认显示排版预览；切换到 Markdown 格式后可直接编辑，停止输入后自动保存。</p>
        </div>
        <div className="document-preview-modal__head-actions">
          <span className={`document-preview-modal__save-state is-${saveState}`}><SaveOutlined /> {previewSaveLabel(saveState)}</span>
          {docxDownloadPath && <a className="wb-btn document-preview-modal__download btn-press" href={docxDownloadPath} target="_blank" rel="noreferrer"><DownloadOutlined /> 下载 DOCX</a>}
          <button type="button" className="wb-btn document-preview-modal__close btn-press" onClick={() => void handleClose()}><CloseOutlined /> 关闭</button>
        </div>
      </header>

      <main className="document-preview-modal__body">
        <section className="document-preview-modal__editor-panel">
          <div className="document-preview-modal__toolbar">
            <div className="document-preview-modal__toolbar-title">经营方案与作业设计报告 · Markdown 正文</div>
            <div className="document-preview-modal__view-switch" role="tablist" aria-label="预览格式">
              <button type="button" className={mode === 'preview' ? 'is-active' : ''} onClick={() => setMode('preview')}>报告预览</button>
              <button type="button" className={mode === 'markdown' ? 'is-active' : ''} onClick={() => setMode('markdown')}>Markdown 格式</button>
            </div>
            <span>{mode === 'markdown' ? `${draft.length.toLocaleString('zh-CN')} 字` : '排版预览'}</span>
          </div>
          {mode === 'preview' ? <div className="document-preview-modal__rendered" aria-label="经营方案与作业设计报告排版预览"><MarkdownReportPreview content={draft} /></div> : <textarea
            ref={editorRef}
            className="document-preview-modal__editor"
            aria-label="经营方案与作业设计报告 Markdown 正文"
            value={draft}
            readOnly={locked}
            onChange={(event) => handleChange(event.target.value)}
            onBlur={() => { void saveNow() }}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
                event.preventDefault()
                void saveNow()
              }
            }}
          />}
        </section>
      </main>

      <footer className="document-preview-modal__foot">
        <div className="document-preview-modal__foot-note">
          <strong>{locked ? '成果已提交评审，当前版本只读。' : formatSavedAt(lastSavedAt) || '输入后约 0.8 秒自动保存。'}</strong>
          {saveWarning && <span>{saveWarning}</span>}
          {saveError && <span className="is-error">{saveError}</span>}
          {!locked && !saveError && !saveWarning && <span>{mode === 'preview' ? '切换到 Markdown 格式即可编辑正文。' : '也可以使用 Ctrl/Cmd + S 立即保存。'}</span>}
        </div>
        <button type="button" className="wb-btn primary btn-press" onClick={() => { if (!locked && mode === 'preview') setMode('markdown'); else void handleClose() }}>{!locked && mode === 'preview' ? '切换到 Markdown 格式' : <><CheckCircleOutlined /> 完成编辑</>}</button>
      </footer>
    </div>
  </div>, document.body)
}

function DocumentBoard({ projectId, deliverables, workflow }: { projectId: string; deliverables: DeliverablePackage; workflow: WorkflowState }) {
  const navigate = useNavigate()
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewArtifactKey, setPreviewArtifactKey] = useState('DESIGN_MARKDOWN')
  const ready = deliverables.status === 'READY_FOR_REVIEW' || deliverables.status === 'SUBMITTED'
  const hasBlockedOutput = deliverables.artifacts.some((artifact) => artifact.status === 'BLOCKED')
    || deliverables.consistencyChecks.some((check) => check.status === 'BLOCKED')
  const shouldRegenerate = deliverables.status === 'NEEDS_CHECK' && hasBlockedOutput
  const canRetryCheck = deliverables.status === 'BLOCKED' && !deliverables.artifacts.some((artifact) => artifact.status === 'BLOCKED')
  const chaptersDone = ready ? CHAPTERS.length : deliverables.status === 'NEEDS_CHECK' ? CHAPTERS.length - 1 : 0
  const designArtifact = deliverables.artifacts.find((artifact) => artifact.key === 'DESIGN_MARKDOWN')
  const docxArtifact = deliverables.artifacts.find((artifact) => artifact.key === 'DESIGN_DOCX')
  const previewArtifact = deliverables.artifacts.find((artifact) => artifact.key === previewArtifactKey) || designArtifact
  const preview = deliverables.documentPreview || {
    artifactKey: 'DESIGN_MARKDOWN',
    title: designArtifact?.label || '经营方案与作业设计报告',
    content: '',
  }
  const submitDeliverables = async () => {
    if (await workflow.submitDeliverables()) navigate(`/review${projectQuery(projectId)}`)
  }
  const openPreview = (artifact: DeliverableArtifact) => {
    if (artifact.status !== 'READY' || !preview.content) return
    setPreviewArtifactKey(artifact.key)
    setPreviewOpen(true)
  }
  return <div className="wb anim-fade-up">
    <section className="wb__panel"><div className="wb__panel-head"><div><h2>报告生成进度</h2><p className="wb__sub">服务端按已确认设计和概算生成完整正文、逐小班附表、概算明细和可追溯成果。</p></div><span className={`wb-pill ${ready ? 'pass' : 'pending'}`}>{DELIVERABLE_STATUS_LABEL[deliverables.status]}</span></div><div className="document-chapter-track">{CHAPTERS.map((chapter, index) => <div className={index < chaptersDone ? 'is-done' : index === chaptersDone ? 'is-current' : ''} key={chapter}><span>{index < chaptersDone ? '✓' : index + 1}</span><strong>{chapter}</strong></div>)}</div></section>
    <div className="wb__body" style={{ gridTemplateColumns: 'minmax(0,1.15fr) minmax(0,0.85fr)' }}>
      <section className="wb__panel"><div className="wb__panel-head"><h2>成果文件</h2><span className="wb-pill pass">在线预览</span></div><div className="export-cards">{deliverables.artifacts.map((artifact) => <button type="button" className="export-card export-card--action" key={artifact.key} disabled={artifact.status !== 'READY' || !preview.content} onClick={() => openPreview(artifact)}><div className="export-card__head"><strong>{artifact.label}</strong><span>{artifact.format} · {artifact.version}</span></div><p>{artifact.note}</p>{artifact.status === 'READY' && preview.content ? <span className="export-card__open">点击进入全文预览并编辑 →</span> : <span className={`wb-pill ${artifact.status === 'BLOCKED' ? 'fail' : 'pending'}`}>{artifact.status === 'BLOCKED' ? '阻断' : '待生成'}</span>}</button>)}</div><p className="export-cards__hint">成果文件统一从全文预览进入编辑，正式 DOCX 下载入口位于全文预览顶部。</p><div className="wb__section-title">文书预览</div><button type="button" className="doc-preview doc-preview--trigger" disabled={!preview.content} onClick={() => designArtifact && openPreview(designArtifact)}><div className="doc-preview__header"><h3>{preview.title}</h3><span>{deliverables.status === 'SUBMITTED' ? '已提交 · 只读预览' : '打开全文预览并编辑 →'}</span></div>{preview.content ? <div className="doc-preview__excerpt">{preview.content.slice(0, 720)}{preview.content.length > 720 ? '…' : ''}</div> : <p>服务端正文尚未返回，请重新生成成果包。</p>}<div className="doc-preview__meta"><span className="engine-num">设计 v{deliverables.decisionVersion}<em>来源</em></span><span className="engine-num">概算 v{deliverables.budgetVersion}<em>来源</em></span><span className="engine-num">项目版本 v{deliverables.projectVersion}<em>来源</em></span></div></button></section>
      <section className="wb__panel"><div className="wb__panel-head"><h2>来源溯源</h2><LinkOutlined /></div><div className="wb-list"><div className="wb-row"><span>项目版本</span><strong>v{deliverables.projectVersion}</strong></div><div className="wb-row"><span>设计版本</span><strong>v{deliverables.decisionVersion}</strong></div><div className="wb-row"><span>概算版本</span><strong>v{deliverables.budgetVersion}</strong></div><div className="wb-row"><span>生成状态</span><strong>{DELIVERABLE_STATUS_LABEL[deliverables.status]}</strong></div></div><div className="wb__section-title">成果一致性检查</div><div className="wb-list">{deliverables.consistencyChecks.map((check) => <div className="wb-row" key={check.key}><span>{check.label}</span><span className={`wb-pill ${check.status === 'PASS' ? 'pass' : check.status === 'BLOCKED' ? 'fail' : 'pending'}`}>{check.status === 'PASS' ? '通过' : check.status}</span></div>)}</div>{deliverables.pendingIssues.length > 0 && <div className="budget-note">{deliverables.pendingIssues.join('；')}</div>}</section>
    </div>
    {(workflow.error || workflow.success) && <div className={`wb-toast ${workflow.error ? 'is-error' : ''}`}>{workflow.error || workflow.success}</div>}
    <footer className="wb__foot"><div className="wb__foot-note"><strong>{deliverables.status === 'SUBMITTED' ? '成果已提交评审' : ready ? '一致性检查已完成' : shouldRegenerate ? '部分成果生成失败' : canRetryCheck ? '一致性检查未通过，可重新检查' : '成果包待生成'}</strong>{shouldRegenerate ? '请重新生成成果，成功后再执行一致性检查。' : '成果文件、数字来源和版本引用由服务端锁定。'}</div><div className="wb__actions"><button type="button" className="wb-btn btn-press" onClick={() => navigate(`/budget${projectQuery(projectId)}`)}><ArrowLeftOutlined /> 返回概算</button>{deliverables.status === 'DRAFT' && <button type="button" className="wb-btn primary btn-press" onClick={() => void workflow.generateDeliverables()}><FileTextOutlined /> 开始分章生成</button>}{shouldRegenerate && <button type="button" className="wb-btn primary btn-press" onClick={() => void workflow.generateDeliverables()}><FileTextOutlined /> 重新生成成果</button>}{(deliverables.status === 'NEEDS_CHECK' && !shouldRegenerate || canRetryCheck) && <button type="button" className="wb-btn primary btn-press" onClick={() => void workflow.checkDeliverables()}><CheckCircleOutlined /> 重新执行一致性检查</button>}{deliverables.status === 'READY_FOR_REVIEW' && <button type="button" className="wb-btn primary btn-press" onClick={() => void submitDeliverables()}>确认成果并提交评审</button>}{deliverables.status === 'SUBMITTED' && <button type="button" className="wb-btn primary btn-press" onClick={() => navigate(`/review${projectQuery(projectId)}`)}>进入评审闭环 →</button>}</div></footer>
    {previewOpen && <DocumentPreviewModal preview={preview} locked={deliverables.status === 'SUBMITTED'} savePreview={workflow.saveDeliverablePreview} onClose={() => setPreviewOpen(false)} docxDownloadPath={docxArtifact?.downloadPath} sourceArtifact={previewArtifact} />}
  </div>
}

export function DocumentPage() {
  const { project } = useProjectFromQuery()
  const workflow = useWorkflowState(project?.id || '', project?.version || 0)
  if (!project) return <div className="wb"><ProductionEmptyState icon={<FileTextOutlined />} title="请先选择项目" description="文书生成需要已经确认的设计和概算版本。" actionText="进入项目门户" to="/portal" /></div>
  if (!workflow.deliverables) return <div className="wb"><ProductionEmptyState icon={<FileTextOutlined />} title="成果包尚未建立" description={workflow.error || '设计和概算确认后，服务端会建立文书与成果包。'} actionText="返回概算台" to={`/budget${projectQuery(project.id)}`} />{workflow.budget?.status === 'CONFIRMED' && <div className="production-empty-actions"><button type="button" className="wb-btn primary btn-press" disabled={workflow.loading} onClick={() => void workflow.generateDeliverables()}>开始分章生成</button></div>}</div>
  return <DocumentBoard projectId={project.id} deliverables={workflow.deliverables} workflow={workflow} />
}
