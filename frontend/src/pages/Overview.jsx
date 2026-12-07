import {
  Activity, ArrowUpRight, Camera, Check, CloudSun, Droplets, Flame, Leaf,
  Radio, ShieldCheck, Sprout, Thermometer, Wind,
} from 'lucide-react'
import GlassCard from '../components/GlassCard.jsx'
import SensorCard from '../components/SensorCard.jsx'
import StatusBadge from '../components/StatusBadge.jsx'
import { EmptyState } from '../components/Notice.jsx'
import { getVisionHistory } from '../lib/visionHistory.js'
import { fireSensorSignal, isFireEmergencyLatched } from '../lib/floraMqtt.js'

const sensors = [
  { kind: 'temperature', title: 'Air temperature', sensor: 'DHT22', unit: '°C', icon: Thermometer },
  { kind: 'humidity', title: 'Air humidity', sensor: 'DHT22', unit: '%', icon: Wind },
  { kind: 'soil', title: 'Soil moisture', sensor: 'Soil sensor', unit: '%', icon: Droplets },
  { kind: 'fire', title: 'Fire detection', sensor: 'Flame · 5 channel', unit: '', icon: Flame },
]

const sensorKeys = [
  'temperature', 'Temperature', 'temp', 'air_temperature', 'temperature_status',
  'humidity', 'Humidity', 'air_humidity', 'humidity_status',
  'soil_moisture', 'soilMoisture', 'Soil Moisture', 'soil', 'moisture', 'soil_status',
]
const fireKeys = ['fire_detected', 'flame_detected', 'smoke_detected', 'fire_alarm', 'fire_status', 'flame_status', 'fire', 'flame']
const visionKeys = ['vision_prediction', 'vision_confidence']

function parsePayload(message) {
  try {
    const data = JSON.parse(message?.payload)
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null
  } catch {
    return null
  }
}

function hasAnyKey(data, keys) {
  return keys.some((key) => Object.prototype.hasOwnProperty.call(data, key))
}

function firstValue(data, keys) {
  for (const key of keys) {
    if (data?.[key] !== undefined && data[key] !== null && data[key] !== '') return data[key]
  }
  return null
}

function readNumber(data, keys) {
  const value = firstValue(data, keys)
  if (value === null) return null
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) ? number : null
}

function normalizeLevel(value) {
  const label = String(value ?? '').trim().toUpperCase()
  if (label === 'LOW' || label === 'MEDIUM' || label === 'HIGH') return label
  if (label === 'MODERATE') return 'MEDIUM'
  return null
}

function sensorLevel(data, statusKeys, value, lowMax, highMin) {
  const provided = normalizeLevel(firstValue(data, statusKeys))
  if (provided) return provided
  if (value === null) return null
  if (value < lowMax) return 'LOW'
  if (value >= highMin) return 'HIGH'
  return 'MEDIUM'
}

function displayLevel(level) {
  return level ? `${level[0]}${level.slice(1).toLowerCase()}` : 'Menunggu data'
}

function visionPrediction(data) {
  if (data?.vision_connected === false || String(data?.vision_prediction || '').toUpperCase() === 'STALE') return null
  const value = firstValue(data, ['vision_prediction', 'prediction', 'Prediction'])
  const normalized = String(value ?? '').trim().toLowerCase().replace(/[\s_-]+/g, '')
  if (normalized.includes('powdery')) return 'Powdery'
  if (normalized.includes('rust')) return 'Rust'
  if (normalized.includes('healthy')) return 'Healthy'
  return null
}

function messageTime(entry) {
  if (!entry?.message?.receivedAt) return 'Menunggu data'
  return `Update ${new Date(entry.message.receivedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}`
}

function recommendationState(label, tone) {
  return <span className={`recommendation-state recommendation-state--${tone}`}>{label}</span>
}

function statusLabel(status, online, connecting, offline, idle) {
  return status === 'online' || status === 'connected' ? online
    : status === 'loading' || status === 'connecting' ? connecting
      : status === 'offline' || status === 'error' ? offline : idle
}

export default function Overview({ apiStatus, modelHealth, mqttStatus, messages = [], onNavigate }) {
  const modelClasses = modelHealth?.classes || ['Healthy', 'Powdery', 'Rust']
  const parsedMessages = messages.map((message) => ({ message, data: parsePayload(message) })).filter((entry) => entry.data)
  const sensorEntry = parsedMessages.find(({ data }) => hasAnyKey(data, sensorKeys))
  const fireEntry = parsedMessages.find(({ message, data }) => message.topic?.includes('telemetry') && hasAnyKey(data, fireKeys))
    || parsedMessages.find(({ data }) => hasAnyKey(data, fireKeys))
  const visionEntry = parsedMessages.find(({ message, data }) => hasAnyKey(data, visionKeys) || (message.topic?.includes('vision') && hasAnyKey(data, ['prediction', 'Prediction', 'confidence', 'Confidence'])))
  const sensorData = sensorEntry?.data || {}
  const temperature = readNumber(sensorData, ['temperature', 'Temperature', 'temp', 'air_temperature'])
  const humidity = readNumber(sensorData, ['humidity', 'Humidity', 'air_humidity'])
  const soil = readNumber(sensorData, ['soil_moisture', 'soilMoisture', 'Soil Moisture', 'soil', 'moisture'])
  const temperatureLevel = sensorLevel(sensorData, ['temperature_status', 'temp_status'], temperature, 18, 30)
  const humidityLevel = sensorLevel(sensorData, ['humidity_status', 'air_humidity_status'], humidity, 40, 70)
  const soilLevel = sensorLevel(sensorData, ['soil_status', 'soil_moisture_status'], soil, 30, 70)
  const fireData = fireEntry?.data || sensorData
  const fireDetected = fireSensorSignal(fireData)
  const fireLatched = isFireEmergencyLatched(fireData)
  const latestVisionRecord = getVisionHistory()[0] || null
  const savedPrediction = visionPrediction({ prediction: latestVisionRecord?.prediction })
  const prediction = savedPrediction || visionPrediction(visionEntry?.data || {})
  const predictionConfidence = savedPrediction
    ? readNumber({ confidence: latestVisionRecord?.confidence }, ['confidence'])
    : readNumber(visionEntry?.data || {}, ['vision_confidence', 'confidence', 'Confidence'])
  const confidencePercent = predictionConfidence
  const pumpActive = typeof sensorData.pump_active === 'boolean' ? sensorData.pump_active : null
  const wateringStatus = String(sensorData.watering_status || '').toUpperCase()
  const availableSensors = [temperature !== null || temperatureLevel !== null, humidity !== null || humidityLevel !== null, soil !== null || soilLevel !== null, fireDetected !== null].filter(Boolean).length
  const readings = [
    { ...sensors[0], value: temperature, condition: displayLevel(temperatureLevel), status: temperatureLevel?.toLowerCase() || 'unavailable', updatedAt: messageTime(sensorEntry) },
    { ...sensors[1], value: humidity, condition: displayLevel(humidityLevel), status: humidityLevel?.toLowerCase() || 'unavailable', updatedAt: messageTime(sensorEntry) },
    { ...sensors[2], value: soil, condition: displayLevel(soilLevel), status: soilLevel?.toLowerCase() || 'unavailable', updatedAt: messageTime(sensorEntry), detail: wateringStatus ? `Penyiraman: ${wateringStatus.replaceAll('_', ' ').toLowerCase()}` : '' },
    { ...sensors[3], value: fireDetected === true ? 'ALERT' : fireLatched === true ? 'RESET' : fireDetected === false ? 'AMAN' : null, condition: fireDetected === true ? 'Api terdeteksi' : fireLatched === true ? 'Sensor aman · alarm terkunci' : fireDetected === false ? 'Normal' : 'Menunggu data', status: fireDetected === true ? 'alert' : fireLatched === true ? 'warning' : fireDetected === false ? 'healthy' : 'unavailable', detected: fireDetected === true, updatedAt: messageTime(fireEntry || sensorEntry) },
  ]
  const recommendationRows = [
    {
      condition: 'Healthy', state: prediction === null ? ['Menunggu prediksi AI', 'pending'] : prediction === 'Healthy' ? ['Prediksi saat ini', 'clear'] : ['Bukan prediksi saat ini', 'clear'],
      solution: 'Pertahankan pencahayaan, sirkulasi udara, dan penyiraman sesuai kelembapan tanah. Lanjutkan pemantauan berkala.',
    },
    {
      condition: 'Powdery mildew', state: prediction === null ? ['Menunggu prediksi AI', 'pending'] : prediction === 'Powdery' ? ['Prediksi saat ini', 'watch'] : ['Bukan prediksi saat ini', 'clear'],
      solution: 'Pisahkan tanaman yang terindikasi, buang bagian daun yang terdampak, beri ruang dan sirkulasi udara yang cukup, lalu periksa tanaman di sekitarnya.',
    },
    {
      condition: 'Rust', state: prediction === null ? ['Menunggu prediksi AI', 'pending'] : prediction === 'Rust' ? ['Prediksi saat ini', 'alert'] : ['Bukan prediksi saat ini', 'clear'],
      solution: 'Pisahkan tanaman yang terindikasi, singkirkan daun terdampak dengan alat bersih, dan tingkatkan sirkulasi udara. Minta saran ahli sebelum memakai produk perawatan.',
    },
  ]
  return (
    <div className="page-content page-overview">
      <section className="hero-panel">
        <div className="hero-content">
          <div className="hero-kicker"><span className="hero-kicker__icon"><Leaf size={14} /></span> FLORA · ENVIRONMENTAL INTELLIGENCE</div>
          <h2>A healthier habitat<br />starts with <em>attention.</em></h2>
          <p>One calm workspace for plant health, environmental signals, and early awareness.</p>
          <div className="hero-status-row">
            <StatusBadge status={apiStatus} label={`API · ${statusLabel(apiStatus, 'online', 'checking', 'offline', 'pending')}`} />
            <StatusBadge status={mqttStatus} label={`MQTT · ${statusLabel(mqttStatus, 'online', 'connecting', 'offline', 'not connected')}`} />
          </div>
        </div>
        <div className="hero-side">
          <div className="hero-side__top"><span className="hero-side__orbit"><Sprout size={26} /></span><span>FLORA FIELD SYSTEM</span></div>
          <div className="hero-side__rule" />
          <div className="hero-side__metric"><strong>{messages.length.toLocaleString('id-ID')}</strong><span>MQTT messages in this session</span></div>
          <div className="hero-side__footer"><span><Radio size={13} /> {mqttStatus === 'connected' ? 'Live channel' : 'Channel status'}</span><span className={`hero-side__pulse ${mqttStatus === 'connected' ? 'is-live' : ''}`} /></div>
        </div>
        <div className="hero-image-credit">Chocolate Hills · Bohol, Philippines</div>
      </section>

      <section className="sensor-section">
        <div className="section-headline">
          <div><span className="section-eyebrow">FIELD SENSORS</span><h2>Environmental snapshot</h2><p>Nilai dan label Low/Medium/High dibaca dari payload MQTT sensor.</p></div>
          <div className="snapshot-note"><span className="snapshot-note__leaf"><Leaf size={15} /></span><span>{sensorEntry ? 'Payload diterima' : 'Menunggu payload'}</span></div>
        </div>
        <div className="sensor-grid">
          {readings.map((sensor) => <SensorCard key={sensor.kind} {...sensor} />)}
        </div>
      </section>

      <div className="overview-grid">
        <GlassCard className="overview-health-card">
          <div className="card-heading">
            <div><span className="section-eyebrow">SYSTEM HEALTH</span><h3>Environment overview</h3></div>
            <span className="card-heading__icon"><ShieldCheck size={19} /></span>
          </div>
          <div className="health-list">
            <div className="health-row"><span className="health-row__icon"><CloudSun size={17} /></span><span><strong>Sensor availability</strong><small>{sensorEntry ? 'Payload sensor terakhir diterima' : 'Menunggu payload sensor MQTT'}</small></span><span className="health-row__state">{availableSensors} / 4</span></div>
            <div className="health-row"><span className="health-row__icon"><Leaf size={17} /></span><span><strong>Plant condition</strong><small>{prediction ? `Hasil klasifikasi: ${prediction}` : 'Belum ada hasil klasifikasi gambar'}</small></span><span className="health-row__state">{prediction || '—'}</span></div>
            <div className="health-row"><span className="health-row__icon"><Activity size={17} /></span><span><strong>AI model</strong><small>{modelHealth ? `Ready · ${(modelClasses).join(', ')}` : 'Status model dari API'}</small></span><span className="health-row__state">{modelHealth ? <Check size={15} /> : '—'}</span></div>
          </div>
          <div className="health-footer"><StatusBadge status={apiStatus} label={apiStatus === 'online' ? 'Backend is reachable' : 'Backend status unavailable'} /><span className="health-footer__note">{fireDetected === true ? 'Peringatan api terdeteksi' : fireLatched === true ? 'Sensor api aman; alarm perlu di-reset' : fireDetected === false ? 'Sensor api normal' : 'Status api menunggu payload sensor'}</span></div>
        </GlassCard>

        <GlassCard className="irrigation-overview-card">
          <div className="card-heading"><div><span className="section-eyebrow">WATER MANAGEMENT</span><h3>Irrigation system</h3></div><span className="card-heading__icon card-heading__icon--blue"><Droplets size={19} /></span></div>
          <div className="irrigation-preview">
            <div className="irrigation-preview__plant"><span className="soil-ripple" /><Sprout size={44} strokeWidth={1.35} /></div>
            <div className="irrigation-preview__readout"><span>Soil moisture</span><strong>{soil ?? '—'}<small>%</small></strong><StatusBadge status={soilLevel?.toLowerCase() || 'unavailable'} label={displayLevel(soilLevel)} /></div>
          </div>
          <div className="irrigation-preview__footer"><span><Droplets size={15} /> Pump status <strong>{pumpActive === null ? 'Menunggu data' : pumpActive ? 'Aktif' : 'Standby'}</strong></span><button className="quiet-link" onClick={() => onNavigate('irrigation')}>Open system <ArrowUpRight size={15} /></button></div>
        </GlassCard>

        <GlassCard className="vision-overview-card">
          <div className="card-heading"><div><span className="section-eyebrow">AI PLANT ANALYSIS</span><h3>Vision intelligence</h3></div><span className="card-heading__icon"><Camera size={18} /></span></div>
          <div className="vision-class-list">{modelClasses.map((label) => <span className={`class-pill class-pill--${label.toLowerCase()}`} key={label}>{label}</span>)}</div>
          <p className="body-copy">Analyze a leaf image with the connected model. This model does not detect fire or smoke.</p>
          <div className="vision-overview__footer"><StatusBadge status={apiStatus} label={modelHealth ? 'Model available' : 'Checking model'} /><button className="quiet-link" onClick={() => onNavigate('vision')}>Open AI Vision <ArrowUpRight size={15} /></button></div>
        </GlassCard>

        <GlassCard className="recent-activity-card">
          <div className="card-heading"><div><span className="section-eyebrow">LIVE ACTIVITY</span><h3>Recent MQTT messages</h3></div><span className="card-heading__icon card-heading__icon--blue"><Radio size={18} /></span></div>
          {messages.length ? <div className="activity-list">
            {messages.slice(0, 3).map((message, index) => <div className="activity-item" key={`${message.receivedAt}-${index}`}>
              <span className="activity-item__marker"><span /></span>
              <div className="activity-item__body"><strong>{message.topic}</strong><code>{message.payload}</code><small>{new Date(message.receivedAt).toLocaleString('id-ID')}</small></div>
            </div>)}
          </div> : <EmptyState title="No activity yet">Pesan aktual akan muncul setelah topik MQTT diterima.</EmptyState>}
          <button className="quiet-link recent-activity-card__link" onClick={() => onNavigate('plants')}>Open message stream <ArrowUpRight size={15} /></button>
        </GlassCard>
      </div>

      <div className="safety-note"><Flame size={16} /><span>{fireDetected ? 'Api terdeteksi oleh sensor. Periksa lokasi dengan aman.' : fireLatched ? 'Sensor api sudah tidak aktif, tetapi alarm sistem masih terkunci. Buka Robot Control untuk membersihkannya.' : 'Status api mengikuti kanal flame aktif pada telemetri MQTT.'}</span><Wind size={16} className="safety-note__wind" /></div>

      <section className="overview-guidance" aria-labelledby="overview-guidance-title">
        <GlassCard className="overview-guidance-card">
          <div className="card-heading overview-guidance__heading">
            <div><span className="section-eyebrow">AI VISION</span><h3 id="overview-guidance-title">Prediksi kondisi daun &amp; rekomendasi</h3><p>Label dan solusi mengikuti hasil prediksi AI Vision terakhir.</p></div>
            <span className="card-heading__icon card-heading__icon--blue"><Sprout size={19} /></span>
          </div>

          <div className="environment-risk-summary">
            <div><span className="section-eyebrow">PREDIKSI AI TERAKHIR</span><strong>{prediction || 'Belum ada prediksi'}</strong></div>
            <div>{confidencePercent === null ? <small>Confidence menunggu hasil AI Vision</small> : <small>Confidence {confidencePercent.toLocaleString('id-ID', { maximumFractionDigits: 2 })}%</small>}</div>
          </div>

          <p className="overview-guidance__note">Hasil AI Vision terakhir disimpan di browser ini. Unggah foto daun di halaman AI Vision untuk memperbarui prediksi dan rekomendasinya.</p>

          <div className="overview-guidance__table-wrap">
            <table className="recommendation-table">
              <thead><tr><th scope="col">Kondisi</th><th scope="col">Status saat ini</th><th scope="col">Rekomendasi solusi</th></tr></thead>
              <tbody>{recommendationRows.map((row) => <tr key={row.condition}>
                <th scope="row">{row.condition}</th>
                <td>{recommendationState(row.state[0], row.state[1])}</td>
                <td>{row.solution}</td>
              </tr>)}</tbody>
            </table>
          </div>
        </GlassCard>
      </section>
    </div>
  )
}
