import { Droplets, Flame, Radio, Thermometer, Wind } from 'lucide-react'
import GlassCard from '../components/GlassCard.jsx'
import SensorCard from '../components/SensorCard.jsx'
import StatusBadge from '../components/StatusBadge.jsx'
import { EmptyState } from '../components/Notice.jsx'
import { findLatestTelemetry, fireSensorSignal, isFireEmergencyLatched, parseMqttObject } from '../lib/floraMqtt.js'

function formatTime(timestamp) {
  return new Date(timestamp).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
}

export default function PlantMonitoring({ messages = [], mqttStatus }) {
  const telemetryEntry = findLatestTelemetry(messages)
  const data = telemetryEntry ? parseMqttObject(telemetryEntry) : null

  const tempVal = Number.isFinite(Number(data?.temperature)) ? Number(data.temperature) : null
  const humVal = Number.isFinite(Number(data?.humidity)) ? Number(data.humidity) : null
  const soilVal = Number.isFinite(Number(data?.soil_moisture)) ? Number(data.soil_moisture) : null
  const fireDetected = fireSensorSignal(data)
  const fireLatched = isFireEmergencyLatched(data)
  const fireDirection = data?.fire_direction ? String(data.fire_direction) : 'NONE'
  const activeFlameChannels = Array.isArray(data?.fire_channels)
    ? data.fire_channels.map((active, index) => active === true ? ['Far Left', 'Left', 'Center', 'Right', 'Far Right'][index] : null).filter(Boolean)
    : []
  const updatedLabel = telemetryEntry?.receivedAt ? `Update ${new Date(telemetryEntry.receivedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}` : 'Menunggu payload'

  const sensors = [
    {
      kind: 'temperature',
      title: 'Air temperature',
      sensor: 'DHT22',
      unit: '°C',
      value: tempVal,
      status: data?.temperature_status ? String(data.temperature_status).toLowerCase() : 'unavailable',
      condition: data?.temperature_status || 'Menunggu data',
      updatedAt: updatedLabel,
    },
    {
      kind: 'humidity',
      title: 'Air humidity',
      sensor: 'DHT22',
      unit: '%',
      value: humVal,
      status: data?.humidity_status ? String(data.humidity_status).toLowerCase() : 'unavailable',
      condition: data?.humidity_status || 'Menunggu data',
      updatedAt: updatedLabel,
    },
    {
      kind: 'soil',
      title: 'Soil moisture',
      sensor: 'Soil Moisture Sensor',
      unit: '%',
      value: soilVal,
      status: data?.soil_status ? String(data.soil_status).toLowerCase() : 'unavailable',
      condition: data?.soil_status || 'Menunggu data',
      updatedAt: updatedLabel,
    },
    {
      kind: 'fire',
      title: 'Flame sensor · 5 channel',
      sensor: 'Fire direction',
      unit: '',
      value: fireDetected === true ? 'ALERT' : fireLatched === true ? 'RESET' : fireDetected === false ? 'AMAN' : null,
      status: fireDetected === true ? 'alert' : fireLatched === true ? 'warning' : fireDetected === false ? 'healthy' : 'unavailable',
      detected: fireDetected === true,
      condition: fireDetected === true ? `Api: ${fireDirection}` : fireLatched === true ? 'Sensor aman · alarm terkunci' : fireDetected === false ? 'Normal (5 arah aman)' : 'Menunggu data',
      updatedAt: updatedLabel,
    },
  ]

  return (
    <div className="page-content page-monitoring">
      <section className="monitoring-banner">
        <div className="monitoring-banner__icon"><Radio size={20} /></div>
        <div className="monitoring-banner__copy"><span className="section-eyebrow">DEVICE STREAM</span><h2>Sensor monitoring</h2><p>Menampilkan pembacaan real-time dari topik MQTT FLORA v2 dan aliran pesan masuk.</p></div>
        <div className="monitoring-banner__status"><StatusBadge status={mqttStatus} label={mqttStatus === 'connected' ? 'Broker connected' : mqttStatus === 'connecting' ? 'Connecting to broker' : mqttStatus === 'error' ? 'Connection error' : 'Broker not connected'} /><span>{messages.length} message{messages.length === 1 ? '' : 's'} this session</span></div>
      </section>

      <div className="monitoring-section-heading"><div><span className="section-eyebrow">SENSOR OVERVIEW</span><h2>Environmental channels</h2></div><span className="sensor-count"><span /> 4 live channels</span></div>
      <div className="sensor-grid sensor-grid--monitoring">
        {sensors.map((sensor) => <SensorCard key={sensor.kind} {...sensor} />)}
      </div>

      <div className="monitoring-lower-grid">
        <GlassCard className="mqtt-feed-card">
          <div className="card-heading">
            <div><span className="section-eyebrow">RAW MQTT FEED</span><h3>Incoming messages</h3><p>Payload JSON aktual yang diterima dari broker EMQX.</p></div>
            <span className="card-heading__icon card-heading__icon--blue"><Radio size={19} /></span>
          </div>
          {messages.length ? <div className="raw-message-list">
            {messages.map((message, index) => <article className="raw-message" key={`${message.receivedAt}-${index}`}>
              <div className="raw-message__head"><strong>{message.topic}</strong><span>{formatTime(message.receivedAt)}</span></div>
              <pre>{message.payload}</pre>
            </article>)}
          </div> : <EmptyState title="Belum menerima pesan">Hubungkan broker pada System Settings untuk melihat telemetri FLORA v2.</EmptyState>}
        </GlassCard>

        <GlassCard className="sensor-info-card">
          <div className="card-heading"><div><span className="section-eyebrow">CHANNEL DETAILS</span><h3>Connected sensors</h3></div><span className="card-heading__icon"><Droplets size={18} /></span></div>
          <div className="channel-list">
            <div><Thermometer size={16} /><span>DHT22</span><small>{tempVal !== null ? `${tempVal.toFixed(1)}°C · ${humVal?.toFixed(1) ?? '—'}%` : 'Temperature · Humidity'}</small></div>
            <div><Droplets size={16} /><span>Soil moisture</span><small>{soilVal !== null ? `${soilVal.toFixed(1)}% (Tanaman #${(Number(data?.active_plant_index) || 0) + 1})` : 'Soil condition'}</small></div>
            <div><Flame size={16} /><span>Flame sensor (5 ch)</span><small>{fireDetected === null ? 'Five-channel direction' : fireDetected ? `Aktif: ${activeFlameChannels.join(', ') || fireDirection}` : fireLatched ? 'Semua kanal aman · alarm perlu di-reset di Robot Control' : 'All 5 directions clear'}</small></div>
          </div>
          <div className="channel-footnote"><Wind size={15} /><span>Data pada halaman ini selalu diperbarui langsung dari payload `florav2/telemetry`.</span></div>
        </GlassCard>
      </div>
    </div>
  )
}
