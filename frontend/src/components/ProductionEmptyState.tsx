import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

interface Props {
  icon?: ReactNode
  title: string
  description: string
  actionText?: string
  to?: string
}

export function ProductionEmptyState({ icon, title, description, actionText, to }: Props) {
  return (
    <section className="empty-state production-empty-state">
      {icon && <div className="empty-state__icon">{icon}</div>}
      <h2>{title}</h2>
      <p>{description}</p>
      {actionText && to && <Link className="wb-btn primary btn-press" to={to}>{actionText} →</Link>}
    </section>
  )
}
