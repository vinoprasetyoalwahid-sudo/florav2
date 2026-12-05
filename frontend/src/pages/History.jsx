import { useState } from 'react'
import { BarChart3, Clock3, Droplets, Flame, Sprout, Thermometer, Trash2 } from 'lucide-react'
import GlassCard from '../components/GlassCard.jsx'
import StatusBadge from '../components/StatusBadge.jsx'
import { EmptyState } from '../components/Notice.jsx'
import { clearVisionHistory, getVisionHistory } from '../lib/visionHistory.js'

const stats = [
  { label: 'Minimum', unit: '°C', icon: Thermometer },
  { label: 'Maximum', unit: '°C', icon: Thermometer },
  { label: 'Average', unit: '°C', icon: BarChart3 },
  { label: 'Recorded events', unit: '', icon: Clock3 },
]

export default function History() {
  const [visionHistory, setVisionHistory] = useState(getVisionHistory)

  function handleClearVisionHistory() {
    if (!visionHistory.length || !window.confirm('Hapus semua riwayat AI Vision yang tersimpan di browser ini?')) return
    clearVisionHistory()
    setVisionHistory([])
  }

  return (
    <div className="page-content page-history">
      <section className="history-hero">
        <div><span className="section-eyebrow"><BarChart3 size={13} /> DATA & INSIGHTS</span><h2>Patterns take<br /><em>time to grow.</em></h2><p>AI Vision results are kept in this browser. Sensor and irrigation history still need a backend history service.</p></div>
        <StatusBadge status="connected" label="AI Vision saved locally" />
      </section>

      <GlassCard className="history-chart-card">
        <div className="card-heading history-chart-heading"><div><span className="section-eyebrow">SENSOR HISTORY</span><h3>Environmental trends</h3><p>Temperature, air humidity, and soil moisture.</p></div><label className="range-select-label">Time range<select disabled aria-label="Time range"><option>Last 24 hours</option><option>Last 7 days</option><option>Last 30 days</option></select></label></div>
        <div className="chart-legend"><span><i className="legend-dot temperature" /> Air temperature</span><span><i className="legend-dot humidity" /> Air humidity</span><span><i className="legend-dot soil" /> Soil moisture</span></div>
        <div className="chart-empty-stage">
          <div className="chart-y-labels"><span>100</span><span>75</span><span>50</span><span>25</span><span>0</span></div>
          <div className="chart-grid-lines" aria-hidden="true"><i /><i /><i /><i /><i /></div>
          <div className="chart-empty-message"><span className="chart-empty-message__icon"><BarChart3 size={20} /></span><strong>No historical readings yet</strong><span>Charts will appear when the backend stores real sensor data.</span></div>
          <div className="chart-x-labels"><span>—</span><span>—</span><span>—</span><span>—</span><span>—</span></div>
        </div>
      </GlassCard>

      <div className="history-stats-grid">
        {stats.map(({ label, unit, icon: Icon }) => <GlassCard className="history-stat-card" key={label}><span className="history-stat-icon"><Icon size={17} /></span><span className="history-stat-label">{label}</span><strong>—<small>{unit}</small></strong><span className="history-stat-foot">No records to summarize</span></GlassCard>)}
      </div>

      <div className="history-events-grid">
        <GlassCard><div className="card-heading"><div><span className="section-eyebrow">IRRIGATION</span><h3>Pump activity</h3></div><span className="card-heading__icon card-heading__icon--blue"><Droplets size={18} /></span></div><EmptyState title="No irrigation records">Pump events are not available in the current API.</EmptyState></GlassCard>
        <GlassCard><div className="card-heading"><div><span className="section-eyebrow">EARLY WARNING</span><h3>Fire & smoke events</h3></div><span className="card-heading__icon card-heading__icon--amber"><Flame size={18} /></span></div><EmptyState title="No detection history">The current model and backend do not provide fire or smoke events.</EmptyState></GlassCard>
        <GlassCard className="vision-history-card">
          <div className="card-heading"><div><span className="section-eyebrow">PLANT HEALTH · LOCAL</span><h3>AI Vision history</h3><p>{visionHistory.length} result{visionHistory.length === 1 ? '' : 's'} stored on this device</p></div><span className="card-heading__icon"><Sprout size={18} /></span></div>
          {visionHistory.length ? <>
            <div className="vision-history-list">
              {visionHistory.map((record) => {
                const tone = ['Healthy', 'Powdery', 'Rust'].includes(record.prediction) ? record.prediction.toLowerCase() : 'healthy'
                const confidence = Number(record.confidence)
                return <article className="vision-history-item" key={record.id}>
                  <span className={`vision-history-tag vision-history-tag--${tone}`}>{record.prediction}</span>
                  <div className="vision-history-meta"><strong title={record.fileName}>{record.fileName || 'Leaf image'}</strong><small>{new Date(record.createdAt).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}</small></div>
                  <strong className="vision-history-confidence">{Number.isFinite(confidence) ? `${confidence.toFixed(1)}%` : '—'}</strong>
                </article>
              })}
            </div>
            <button className="vision-history-clear" type="button" onClick={handleClearVisionHistory}><Trash2 size={13} /> Clear local history</button>
          </> : <EmptyState title="No AI Vision scans yet">Successful image analyses will be saved in this browser. The image itself is not saved locally.</EmptyState>}
        </GlassCard>
      </div>

      <div className="history-footnote"><Clock3 size={15} /><span>AI Vision history is stored only in this browser (up to 50 results); sensor and irrigation records are not yet available from the backend.</span></div>
    </div>
  )
}
