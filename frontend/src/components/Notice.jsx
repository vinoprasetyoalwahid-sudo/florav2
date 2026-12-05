import { Info, TriangleAlert } from 'lucide-react'

export function Notice({ children, tone = 'info' }) {
  const Icon = tone === 'warning' ? TriangleAlert : Info
  return (
    <div className={`notice notice-${tone}`} role={tone === 'warning' ? 'status' : undefined}>
      <Icon size={18} aria-hidden="true" />
      <div>{children}</div>
    </div>
  )
}

export function EmptyState({ title, children }) {
  return (
    <div className="empty-state">
      <div className="empty-state-icon"><Info size={19} /></div>
      <strong>{title}</strong>
      <p>{children}</p>
    </div>
  )
}
