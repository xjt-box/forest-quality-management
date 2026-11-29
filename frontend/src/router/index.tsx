import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AppShell } from '@/layouts/AppShell'
import { ArchivePage } from '@/pages/ArchivePage'
import { BudgetPage } from '@/pages/BudgetPage'
import { CommandPage } from '@/pages/CommandPage'
import { DocumentPage } from '@/pages/DocumentPage'
import { GatePage } from '@/pages/GatePage'
import { ImportPage } from '@/pages/ImportPage'
import { PortalPage } from '@/pages/PortalPage'
import { ReviewPage } from '@/pages/ReviewPage'
import { SchemePage } from '@/pages/SchemePage'
import { AgentPage } from '@/pages/AgentPage'

function LegacyRedirect({ to }: { to: string }) {
  const location = useLocation()
  return <Navigate to={`${to}${location.search}`} replace />
}

export function AppRouter() {
  return <Routes>
    <Route element={<AppShell />}>
      <Route index element={<Navigate to="/portal" replace />} />
      <Route path="portal" element={<PortalPage />} />
      <Route path="command" element={<CommandPage />} />
      <Route path="archive" element={<ArchivePage />} />
      <Route path="import" element={<ImportPage />} />
      <Route path="gate" element={<GatePage />} />
      <Route path="scheme" element={<SchemePage />} />
      <Route path="budget" element={<BudgetPage />} />
      <Route path="document" element={<DocumentPage />} />
      <Route path="review" element={<ReviewPage />} />
      <Route path="cycle" element={<AgentPage title="项目全周期管理 Agent" description="统筹项目计划、执行、验收与归档。" />} />
      <Route path="cycle/overview" element={<AgentPage title="项目全周期管理 Agent" description="统筹项目计划、执行、验收与归档。" />} />
      <Route path="diagnosis" element={<AgentPage title="小班质量诊断 Agent" description="围绕真实小班数据形成质量问题识别和诊断结论。" />} />
      <Route path="diagnosis/overview" element={<AgentPage title="小班质量诊断 Agent" description="围绕真实小班数据形成质量问题识别和诊断结论。" />} />
      <Route path="evaluation" element={<AgentPage title="抚育监管与成效评估 Agent" description="跟踪现场实施证据并形成抚育成效评估。" />} />
      <Route path="evaluation/overview" element={<AgentPage title="抚育监管与成效评估 Agent" description="跟踪现场实施证据并形成抚育成效评估。" />} />
      <Route path="agent/design/overview" element={<LegacyRedirect to="/portal" />} />
      <Route path="agent/design/project-archive" element={<LegacyRedirect to="/archive" />} />
      <Route path="agent/design/project-archive/new" element={<LegacyRedirect to="/archive" />} />
      <Route path="agent/design/data-ingest" element={<LegacyRedirect to="/import" />} />
      <Route path="agent/design/decision" element={<LegacyRedirect to="/scheme" />} />
      <Route path="agent/design/budget" element={<LegacyRedirect to="/budget" />} />
      <Route path="agent/design/deliverables" element={<LegacyRedirect to="/document" />} />
      <Route path="agent/design/review" element={<LegacyRedirect to="/review" />} />
      <Route path="agent/cycle/overview" element={<LegacyRedirect to="/cycle" />} />
      <Route path="agent/diagnosis/overview" element={<LegacyRedirect to="/diagnosis" />} />
      <Route path="agent/evaluation/overview" element={<LegacyRedirect to="/evaluation" />} />
      <Route path="*" element={<Navigate to="/portal" replace />} />
    </Route>
  </Routes>
}
