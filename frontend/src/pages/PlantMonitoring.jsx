import { Droplets, Flame, Radio, Thermometer, Wind } from 'lucide-react'
import GlassCard from '../components/GlassCard.jsx'
import SensorCard from '../components/SensorCard.jsx'
import StatusBadge from '../components/StatusBadge.jsx'
import { EmptyState } from '../components/Notice.jsx'

const sensors = [
  { kind: 'temperature', title: 'Air temperature', sensor: 'DHT22', unit: '°C' },
  { kind: 'humidity', title: 'Air humidity', sensor: 'DHT22', unit: '%' },
  { kind: 'soil', title: 'Soil moisture', sensor: 'Soil Moisture Sensor', unit: '%' },
  { kind: 'fire', title: 'Flame sensor · 5 channel', sensor: 'Fire direction', unit: '' },
]

function formatTime(timestamp) {
  return new Date(timestamp).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
}

export default function PlantMonitoring({ messages = [], mqttStatus }) {
  return (
    <div className="page-content page-monitoring">
      <section className="monitoring-banner">
        <div className="monitoring-banner__icon"><Radio size={20} /></div>
        <div className="monitoring-banner__copy"><span className="section-eyebrow">DEVICE STREAM</span><h2>Sensor monitoring</h2><p>Nilai sensor hanya muncul setelah payload MQTT dipetakan ke field yang benar.</p></div>
        <div className="monitoring-banner__status"><StatusBadge status={mqttStatus} label={mqttStatus === 'connected' ? 'Broker connected' : mqttStatus === 'connecting' ? 'Connecting to broker' : mqttStatus === 'error' ? 'Connection error' : 'Broker not connected'} /><span>{messages.length} message{messages.length === 1 ? '' : 's'} this session</span></div>
      </section>

      <div className="monitoring-section-heading"><div><span className="section-eyebrow">SENSOR OVERVIEW</span><h2>Environmental channels</h2></div><span className="sensor-count"><span /> 4 channels planned</span></div>
      <div className="sensor-grid sensor-grid--monitoring">
        {sensors.map((sensor) => <SensorCard key={sensor.kind} {...sensor} value={null} status="unavailable" condition="Belum dipetakan" updatedAt="Menunggu payload" />)}
      </div>

      <div className="monitoring-lower-grid">
        <GlassCard className="mqtt-feed-card">
          <div className="card-heading">
            <div><span className="section-eyebrow">RAW MQTT FEED</span><h3>Incoming messages</h3><p>Payload asli dari broker, belum ditafsirkan sebagai pembacaan sensor.</p></div>
            <span className="card-heading__icon card-heading__icon--blue"><Radio size={19} /></span>
          </div>
          {messages.length ? <div className="raw-message-list">
            {messages.map((message, index) => <article className="raw-message" key={`${message.receivedAt}-${index}`}>
              <div className="raw-message__head"><strong>{message.topic}</strong><span>{formatTime(message.receivedAt)}</span></div>
              <pre>{message.payload}</pre>
            </article>)}
          </div> : <EmptyState title="Belum menerima pesan">Hubungkan broker dan tambahkan topik yang digunakan perangkat pada System Settings.</EmptyState>}
        </GlassCard>

        <GlassCard className="sensor-info-card">
          <div className="card-heading"><div><span className="section-eyebrow">CHANNEL DETAILS</span><h3>Connected sensors</h3></div><span className="card-heading__icon"><Droplets size={18} /></span></div>
          <div className="channel-list">
            <div><Thermometer size={16} /><span>DHT22</span><small>Temperature · Humidity</small></div>
            <div><Droplets size={16} /><span>Soil moisture</span><small>Soil condition</small></div>
            <div><Flame size={16} /><span>Flame sensor</span><small>Five-channel direction</small></div>
          </div>
          <div className="channel-footnote"><Wind size={15} /><span>Topik and field mapping are needed before status indicators can use sensor values.</span></div>
        </GlassCard>
      </div>
    </div>
  )
}
