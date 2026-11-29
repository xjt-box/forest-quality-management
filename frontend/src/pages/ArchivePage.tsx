import { useEffect, useState } from 'react'
import { FolderOpenOutlined, SaveOutlined } from '@ant-design/icons'
import { useNavigate } from 'react-router-dom'
import { productionApi, projectQuery } from '@/production/api'
import { useProjectFromQuery } from '@/production/hooks'
import { useProjectContext } from '@/production/useProjectContext'
import { EMPTY_PROJECT_ARCHIVE_FORM, PROJECT_FIELD_LABELS, REQUIRED_PROJECT_FIELDS, type ProjectArchiveField, type ProjectArchiveForm } from '@/features/projectArchive/types'
import '../styles/workbench.css'
import '../styles/design.css'
import './ArchivePage.css'

const FIELDS: ProjectArchiveField[] = ['projectName', 'projectType', 'constructionUnit', 'constructionLocation', 'plannedArea', 'startDate', 'endDate', 'investment', 'overallGoal', 'deliveryScope']

export function ArchivePage() {
  const navigate = useNavigate()
  const { project } = useProjectFromQuery()
  const { refreshProjects } = useProjectContext()
  const [form, setForm] = useState<ProjectArchiveForm>(EMPTY_PROJECT_ARCHIVE_FORM)
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')

  useEffect(() => { setForm(project ? project.form : EMPTY_PROJECT_ARCHIVE_FORM) }, [project])

  const setField = (field: ProjectArchiveField, value: string) => {
    setForm((current) => ({ ...current, [field]: value }))
  }

  const save = async () => {
    const missing = REQUIRED_PROJECT_FIELDS.filter((field) => !form[field].trim())
    if (missing.length) { setError(`请补齐：${missing.map((field) => PROJECT_FIELD_LABELS[field]).join('、')}。`); return }
    setSaving(true); setError(''); setFeedback('')
    try {
      const saved = project ? await productionApi.updateProject(project.id, form, 'READY_FOR_DATA') : await productionApi.createProject(form, 'READY_FOR_DATA')
      await refreshProjects()
      setFeedback('项目档案已保存，正在进入数据接入。')
      navigate(`/import${projectQuery(saved.id)}`)
    } catch (nextError: unknown) {
      setError(nextError instanceof Error ? nextError.message : '项目档案保存失败。')
    } finally { setSaving(false) }
  }

  return (
    <div className="wb anim-fade-up">
      <section className="wb__panel archive-head"><div className="wb__panel-head"><div><h2><FolderOpenOutlined /> {project ? '修改项目档案' : '新建项目档案'}</h2><p className="wb__sub">完成项目基本信息后，保存即进入数据接入。</p></div><span className="wb-pill running">服务端保存</span></div></section>
      {(error || feedback) && <div className={`wb-toast ${error ? 'is-error' : ''}`} role="status">{error || feedback}</div>}
      <section className="wb__panel archive-form">
        <div className="archive-form__grid">
          {FIELDS.map((field) => <label key={field} className={`archive-field ${field === 'overallGoal' || field === 'deliveryScope' ? 'archive-field--wide' : ''}`}><span>{PROJECT_FIELD_LABELS[field]}{REQUIRED_PROJECT_FIELDS.includes(field) ? ' *' : ''}</span>{field === 'overallGoal' || field === 'deliveryScope' ? <textarea value={form[field]} onChange={(event) => setField(field, event.target.value)} placeholder={`填写${PROJECT_FIELD_LABELS[field]}`} rows={3} /> : <input type={field === 'startDate' || field === 'endDate' ? 'date' : field === 'plannedArea' || field === 'investment' ? 'number' : 'text'} value={form[field]} onChange={(event) => setField(field, event.target.value)} onInput={field === 'startDate' || field === 'endDate' ? (event) => setField(field, event.currentTarget.value) : undefined} placeholder={`填写${PROJECT_FIELD_LABELS[field]}`} />}</label>)}
        </div>
        <footer className="archive-form__footer"><div className="wb__foot-note"><strong>保存后自动进入数据接入</strong>下一步上传小班矢量，DEM 可选补充，保存结果由服务端记录。</div><div className="wb__actions"><button type="button" className="wb-btn primary btn-press" disabled={saving} onClick={() => void save()}><SaveOutlined /> {saving ? '保存中…' : '确认建档'}</button></div></footer>
      </section>
    </div>
  )
}
