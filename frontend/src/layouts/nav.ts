export const NAV_ITEMS = [
  { key: 'portal', path: '/portal', label: '门户项目台', icon: 'home' },
  { key: 'command', path: '/command', label: '设计指挥台', icon: 'radar' },
  { key: 'import', path: '/import', label: '数据接入台', icon: 'upload' },
  { key: 'gate', path: '/gate', label: '合规审查台', icon: 'gate' },
  { key: 'scheme', path: '/scheme', label: '方案设计台', icon: 'scheme' },
  { key: 'budget', path: '/budget', label: '概算台', icon: 'pay' },
  { key: 'document', path: '/document', label: '文书生成台', icon: 'doc' },
  { key: 'review', path: '/review', label: '评审交付台', icon: 'audit' },
] as const

export type NavKey = (typeof NAV_ITEMS)[number]['key']
