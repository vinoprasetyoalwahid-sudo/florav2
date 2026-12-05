import { CheckCircle2, CircleHelp, LoaderCircle, TriangleAlert, XCircle } from 'lucide-react'

const statusStyles = {
  online: ['success', CheckCircle2],
  connected: ['success', CheckCircle2],
  healthy: ['success', CheckCircle2],
  active: ['success', CheckCircle2],
  low: ['info', CircleHelp],
  medium: ['success', CheckCircle2],
  high: ['warning', TriangleAlert],
  loading: ['info', LoaderCircle],
  connecting: ['info', LoaderCircle],
  watering: ['info', LoaderCircle],
  warning: ['warning', TriangleAlert],
  offline: ['muted', XCircle],
  disconnected: ['muted', XCircle],
  error: ['danger', TriangleAlert],
  alert: ['danger', TriangleAlert],
  unavailable: ['muted', CircleHelp],
  unknown: ['muted', CircleHelp],
}

export default function StatusBadge({ status = 'unknown', label, className = '' }) {
  const [tone, Icon] = statusStyles[status] || statusStyles.unknown
  return (
    <span className={`status-badge status-badge--${tone} ${className}`.trim()}>
      <Icon size={14} className={status === 'loading' || status === 'connecting' ? 'spin' : ''} aria-hidden="true" />
      <span>{label || status}</span>
    </span>
  )
}
