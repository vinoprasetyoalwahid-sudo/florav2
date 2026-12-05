import {
  Activity,
  Camera,
  ChartNoAxesCombined,
  Droplets,
  Radio,
  Settings,
  Sprout,
} from 'lucide-react'
import StatusBadge from './StatusBadge.jsx'

const items = [
  { id: 'overview', label: 'Overview', icon: Activity },
  { id: 'plants', label: 'Plant Monitoring', icon: Sprout },
  { id: 'vision', label: 'AI Vision', icon: Camera },
  { id: 'irrigation', label: 'Irrigation System', icon: Droplets },
  { id: 'history', label: 'History & Analytics', icon: ChartNoAxesCombined },
  { id: 'settings', label: 'System Settings', icon: Settings },
]

function connectionLabel(status, kind) {
  if (kind === 'api') {
    return { online: 'API online', loading: 'Memeriksa API', offline: 'API offline', unknown: 'API belum diperiksa' }[status]
  }
  return {
    connected: 'MQTT terhubung',
    connecting: 'Menghubungkan MQTT',
    offline: 'MQTT terputus',
    error: 'MQTT bermasalah',
    disconnected: 'MQTT belum dihubungkan',
  }[status]
}

export default function Sidebar({ activePage, onNavigate, apiStatus, mqttStatus }) {
  return (
    <aside className="sidebar">
      <div className="brand-block">
        <div className="brand-mark"><img src="/flora-logo.png" alt="FLORA" /></div>
        <div className="brand-copy">
          <div className="brand-subtitle">environmental intelligence</div>
        </div>
      </div>

      <div className="nav-kicker">Workspace</div>
      <nav className="side-nav" aria-label="Navigasi utama">
        {items.map(({ id, label, icon: Icon }) => (
          <button
            className={`nav-item ${activePage === id ? 'active' : ''}`}
            key={id}
            onClick={() => onNavigate(id)}
            aria-current={activePage === id ? 'page' : undefined}
          >
            <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
            <span>{label}</span>
            {activePage === id && <span className="nav-active-mark" aria-hidden="true" />}
          </button>
        ))}
      </nav>

      <div className="sidebar-spacer" />
      <section className="sidebar-status" aria-label="Status koneksi">
        <div className="sidebar-status__heading"><Radio size={15} /> Live connections</div>
        <StatusBadge status={apiStatus} label={connectionLabel(apiStatus, 'api')} />
        <StatusBadge status={mqttStatus} label={connectionLabel(mqttStatus, 'mqtt')} />
        <p>Data sensor mengikuti pesan yang benar-benar diterima.</p>
      </section>
      <div className="sidebar-footer"><span className="sidebar-footer__leaf"><Sprout size={14} /></span> Botanical Eco-Tech <span>·</span> V2</div>
    </aside>
  )
}
