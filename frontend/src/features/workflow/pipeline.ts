import type { WorkflowSnapshot } from '@/production/api'

/** 评审版确定的设计全流程节点，门户和指挥台共用同一组文案。 */
export const PIPELINE_STAGES = [
  '数据导入',
  '合规审查',
  '立地补全',
  '树种推荐',
  '间伐参数人批',
  '概算确认',
  '文书生成',
  '评审自检',
  '持证人签字',
  '交付导出',
] as const

export function pipelineStageFor(snapshot: WorkflowSnapshot | undefined, dataStatus?: string) {
  if (!dataStatus || dataStatus === 'EMPTY') return 0
  if (dataStatus !== 'READY_FOR_DESIGN') return 1
  if (!snapshot?.designDecision) return 3
  if (snapshot.designDecision.status !== 'CONFIRMED') return 4
  if (!snapshot.budget || snapshot.budget.status !== 'CONFIRMED') return 5
  if (!snapshot.deliverables || snapshot.deliverables.status !== 'SUBMITTED') return 7
  if (!snapshot.review || snapshot.review.status !== 'APPROVED') return 8
  return 9
}
