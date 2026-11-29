import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Modal } from 'antd'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  ApartmentOutlined,
  AuditOutlined,
  CloudUploadOutlined,
  DashboardOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  HomeOutlined,
  LeftOutlined,
  PauseOutlined,
  PayCircleOutlined,
  PartitionOutlined,
  RadarChartOutlined,
  SafetyCertificateOutlined,
  DeleteOutlined,
} from '@ant-design/icons'
import { ProductionOrchestrationDrawer } from '@/components/ProductionOrchestrationDrawer'
import { projectQuery } from '@/production/api'
import { useProjectContext } from '@/production/useProjectContext'
import './AppShell.css'

interface NavItem { path: string; label: string; icon: ReactNode }

const DESIGN_NAV: NavItem[] = [
  { path: '/portal', label: '门户项目台', icon: <HomeOutlined /> },
  { path: '/command', label: '设计指挥台', icon: <DashboardOutlined /> },
  { path: '/archive', label: '项目建档', icon: <FolderOpenOutlined /> },
  { path: '/import', label: '数据接入台', icon: <CloudUploadOutlined /> },
  { path: '/gate', label: '合规审查台', icon: <SafetyCertificateOutlined /> },
  { path: '/scheme', label: '方案设计台', icon: <PartitionOutlined /> },
  { path: '/budget', label: '概算台', icon: <PayCircleOutlined /> },
  { path: '/document', label: '文书生成台', icon: <FileTextOutlined /> },
  { path: '/review', label: '评审与交付台', icon: <AuditOutlined /> },
]

const AGENT_NAV: NavItem[] = [
  { path: '/cycle', label: '项目全周期管理 Agent', icon: <ApartmentOutlined /> },
  { path: '/diagnosis', label: '小班质量诊断 Agent', icon: <RadarChartOutlined /> },
  { path: '/evaluation', label: '抚育监管与成效评估 Agent', icon: <SafetyCertificateOutlined /> },
]

const META: Record<string, { title: string; sub: string }> = {
  '/portal': { title: '门户 · 项目台', sub: 'D01 · 选择项目进入设计工作台' },
  '/command': { title: '设计指挥台', sub: 'D02 · 流水线进度 · 待确认队列 · 编排可视化' },
  '/archive': { title: '项目建档', sub: '建立项目档案并进入数据接入' },
  '/import': { title: '数据接入台', sub: 'D03 · 小班矢量导入 · DEM 地形分析（选填）' },
  '/gate': { title: '合规审查台', sub: 'D04 · 合规审查 · 林种/龄组/疫区' },
  '/scheme': { title: '方案设计台', sub: 'D05 · 树种推荐 · 间伐参数演示校验（人工确认）' },
  '/budget': { title: '概算台', sub: 'D06 · 定额计价 · 费用构成 · 附表预览' },
  '/document': { title: '文书生成台', sub: 'D07 · 分章生成 · 数字引擎回填可溯源' },
  '/review': { title: '评审与交付台', sub: 'D08 · 评审自检 · 持证人签字 · 交付包导出' },
  '/cycle': { title: '项目全周期管理 Agent', sub: '项目计划、执行、验收和归档' },
  '/diagnosis': { title: '小班质量诊断 Agent', sub: '质量问题识别与诊断结论' },
  '/evaluation': { title: '抚育监管与成效评估 Agent', sub: '现场监管与成效评估' },
}

function isActive(pathname: string, path: string) {
  return pathname === path || pathname.startsWith(`${path}/`)
}

export function AppShell() {
  const location = useLocation()
  const navigate = useNavigate()
  const { project, projectId, projects, loading: projectsLoading, error: projectsError, selectProject, openNewProject, deleteProject } = useProjectContext()
  const [orchestrationOpen, setOrchestrationOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [navCollapsed, setNavCollapsed] = useState(() => {
    try { return localStorage.getItem('forest-quality-nav-collapsed') === 'true' } catch { return false }
  })
  const pathname = location.pathname
  const meta = useMemo(() => META[Object.keys(META).find((key) => isActive(pathname, key)) || '/portal'], [pathname])
  const withProject = (path: string) => `${path}${projectId ? projectQuery(projectId) : ''}`
  const confirmDeleteProject = () => {
    if (!project) return
    Modal.confirm({
      title: '删除当前项目？',
      content: `将永久删除“${project.form.projectName || project.id}”及其已上传资料和生成成果，此操作不可撤销。`,
      okText: '确认删除', cancelText: '取消', okButtonProps: { danger: true },
      onOk: async () => { setDeleting(true); try { await deleteProject(project.id) } finally { setDeleting(false) } },
    })
  }

  useEffect(() => {
    const open = () => setOrchestrationOpen(true)
    window.addEventListener('open-orchestration', open)
    return () => window.removeEventListener('open-orchestration', open)
  }, [])

  return (
    <div className={`app-shell jumang-app${navCollapsed ? ' app-shell--collapsed' : ''}`}>
      <div className="shell-body">
        <aside className="side-nav" aria-label="主导航">
          <button type="button" className="side-nav__back" onClick={() => navigate('/portal')}><LeftOutlined /><span>返回</span></button>
          <div className="side-nav__brand">
            <img className="side-nav__logo" src={`${import.meta.env.BASE_URL}favicon.svg`} alt="森林质量提升" />
            <div><div className="side-nav__title">森林质量提升</div><div className="side-nav__subtitle">项目管理产品</div></div>
          </div>

          <div className="side-nav__section-label">经营方案与作业设计 Agent</div>
          <nav className="side-nav__menu" aria-label="经营方案与作业设计导航">
            {DESIGN_NAV.map((item) => <NavLink key={item.path} title={item.label} aria-label={item.label} to={withProject(item.path)} className={`side-nav__item${isActive(pathname, item.path) ? ' is-active' : ''}`}><span className="side-nav__icon">{item.icon}</span><span className="side-nav__label">{item.label}</span></NavLink>)}
          </nav>

          <div className="side-nav__section-label side-nav__section-label--secondary">其他 Agent</div>
          <nav className="side-nav__menu" aria-label="其他 Agent 导航">
            {AGENT_NAV.map((item) => <NavLink key={item.path} title={item.label} aria-label={item.label} to={withProject(item.path)} className={`side-nav__item${isActive(pathname, item.path) ? ' is-active' : ''}`}><span className="side-nav__icon">{item.icon}</span><span className="side-nav__label">{item.label}</span></NavLink>)}
          </nav>
        </aside>
        <button type="button" className="nav-collapse" title={navCollapsed ? '展开导航' : '收起导航'} aria-label={navCollapsed ? '展开导航' : '收起导航'} aria-expanded={!navCollapsed} onClick={() => {
          const next = !navCollapsed
          setNavCollapsed(next)
          try { localStorage.setItem('forest-quality-nav-collapsed', String(next)) } catch { /* Navigation works without storage. */ }
        }}><PauseOutlined /></button>

        <div className="shell-content">
          <header className="top-bar">
            <div className="top-bar__right">
              <div className="top-bar__project-picker" title={projectsError || project?.form.projectName || '选择当前项目'}>
                <select aria-label="当前项目" className="top-bar__project-select" value={projectId} disabled={projectsLoading && !projects.length} onChange={(event) => selectProject(event.target.value)}>
                  <option value="">选择当前项目</option>
                  {projects.map((item) => <option key={item.id} value={item.id}>{item.form.projectName || '未命名项目'} · {item.id}</option>)}
                </select>
                <button type="button" className="top-bar__new-project" onClick={openNewProject}>新建项目</button>
                <button type="button" className="top-bar__delete-project" title="删除当前项目" aria-label="删除当前项目" disabled={!project || deleting} onClick={confirmDeleteProject}><DeleteOutlined /></button>
              </div>
              <div className="top-bar__user"><span className="top-bar__avatar">管</span><span className="top-bar__user-meta"><span className="top-bar__user-name">系统管理员</span><span className="top-bar__user-role">林草项目管理</span></span></div>
            </div>
          </header>
          <main className={`shell-main ${['/portal', '/gate'].some((route) => isActive(pathname, route)) ? 'content--workbench' : 'content--light'}`}>
            {!isActive(pathname, '/archive') && <div className="page-heading"><h1>{meta.title}</h1><p>{meta.sub}</p></div>}
            <Outlet />
          </main>
        </div>
      </div>
      <ProductionOrchestrationDrawer open={orchestrationOpen} projectId={projectId} onClose={() => setOrchestrationOpen(false)} />
    </div>
  )
}
