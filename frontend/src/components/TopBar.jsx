import { RefreshCw, Sprout } from 'lucide-react'
import StatusBadge from './StatusBadge.jsx'

const pageNames = {
  overview: 'Overview',
  plants: 'Plant Monitoring',
  vision: 'AI Vision',
  irrigation: 'Irrigation System',
  control: 'Robot Control',
  history: 'History & Analytics',
  settings: 'System Settings',
}

export default function TopBar({ activePage, apiStatus, mqttStatus, checkedAt, onRefresh }) {
  return (
    <header className="topbar">
      <div className="topbar-title">
        <div className="breadcrumb"><Sprout size={13} /> FLORA <span>/</span> {pageNames[activePage]}</div>
        <h1>{pageNames[activePage]}</h1>
      </div>
      <div className="topbar-actions">
        <div className="connection-list" aria-label="Koneksi layanan">
          <StatusBadge status={apiStatus} label={apiStatus === 'online' ? 'API online' : apiStatus === 'loading' ? 'Memeriksa API' : apiStatus === 'offline' ? 'API offline' : 'API menunggu'} />
          <StatusBadge status={mqttStatus} label={mqttStatus === 'connected' ? 'MQTT online' : mqttStatus === 'connecting' ? 'MQTT menghubungkan' : mqttStatus === 'offline' ? 'MQTT offline' : mqttStatus === 'error' ? 'MQTT error' : 'MQTT belum terhubung'} />
        </div>
        <div className="topbar-last-update">{checkedAt ? `API diperiksa ${checkedAt}` : 'Pemeriksaan API belum dilakukan'}</div>
        <button className="button button-refresh" onClick={onRefresh} disabled={apiStatus === 'loading'}>
          <RefreshCw size={16} className={apiStatus === 'loading' ? 'spin' : ''} />
          <span>Refresh API</span>
        </button>
      </div>
    </header>
  )
}
