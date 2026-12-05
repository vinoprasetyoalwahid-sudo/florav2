import { useEffect, useState } from 'react'
import {
  Activity, Check, CircleHelp, Cloud, Cpu, Link2, LockKeyhole, Radio,
  Save, Server, Sprout, Unplug, Wifi,
} from 'lucide-react'
import GlassCard from '../components/GlassCard.jsx'
import StatusBadge from '../components/StatusBadge.jsx'
import { normalizeApiUrl } from '../lib/floraApi.js'

function connectionName(status, type) {
  if (type === 'api') return status === 'online' ? 'Connected' : status === 'loading' ? 'Checking' : status === 'offline' ? 'Offline' : 'Not checked'
  return status === 'connected' ? 'Connected' : status === 'connecting' ? 'Connecting' : status === 'offline' ? 'Offline' : status === 'error' ? 'Error' : 'Disconnected'
}

export default function Settings({
  apiUrl, onSave, onRefresh, apiStatus, mqttBroker, mqttStatus, mqttError,
  mqttUsername, setMqttUsername, mqttPassword, setMqttPassword,
  mqttTopics, setMqttTopics, mqttSubscribedTopics, onConnectMqtt, onDisconnectMqtt,
}) {
  const [value, setValue] = useState(apiUrl)
  const [message, setMessage] = useState('')

  useEffect(() => setValue(apiUrl), [apiUrl])

  function submit(event) {
    event.preventDefault()
    const normalized = normalizeApiUrl(value)
    try {
      const parsed = new URL(normalized)
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Gunakan alamat HTTP atau HTTPS.')
      onSave(normalized)
      setMessage('API base URL saved in this browser.')
    } catch (error) {
      setMessage(error.message === 'Gunakan alamat HTTP atau HTTPS.' ? error.message : 'Masukkan URL API yang valid, misalnya https://example.up.railway.app.')
    }
  }

  return (
    <div className="page-content page-settings">
      <section className="settings-hero">
        <div><span className="section-eyebrow"><Activity size={13} /> CONFIGURATION</span><h2>Every signal,<br /><em>in its place.</em></h2><p>Manage service connections and check what FLORA can access.</p></div>
        <div className="settings-hero__plant"><Sprout size={54} strokeWidth={1.2} /><span>FLORA SYSTEM</span></div>
      </section>

      <div className="settings-grid">
        <GlassCard className="settings-card settings-card--api">
          <div className="card-heading"><div><span className="section-eyebrow">REST API</span><h3>Backend connection</h3><p>Health checks and leaf-image predictions.</p></div><span className="card-heading__icon"><Server size={18} /></span></div>
          <div className="settings-status-row"><span>Current status</span><StatusBadge status={apiStatus} label={connectionName(apiStatus, 'api')} /></div>
          <form onSubmit={submit}>
            <label className="field-label" htmlFor="api-url">API base URL</label>
            <div className="input-with-icon"><Link2 size={16} /><input id="api-url" className="text-input" type="url" value={value} onChange={(event) => { setValue(event.target.value); setMessage('') }} placeholder="https://example.up.railway.app" required /></div>
            <p className="field-help">Default from local environment: {import.meta.env.VITE_FLORA_API_URL || 'https://web-production-681f8f4e.up.railway.app'}</p>
            <div className="form-actions">
              <button className="button button-leaf" type="submit"><Save size={15} /> Save URL</button>
              <button className="button button-glass" type="button" onClick={onRefresh}><Check size={15} /> Check connection</button>
            </div>
            {message && <p className="form-message" role="status">{message}</p>}
          </form>
        </GlassCard>

        <GlassCard className="settings-card settings-card--mqtt">
          <div className="card-heading"><div><span className="section-eyebrow">MQTT · WSS</span><h3>Broker connection</h3><p>Secure WebSocket for browser-based subscriptions.</p></div><span className="card-heading__icon card-heading__icon--blue"><Wifi size={19} /></span></div>
          <div className="broker-summary">
            <div><small>Broker address</small><strong>{mqttBroker.host}</strong></div>
            <div><small>Transport</small><strong>WSS · {mqttBroker.port}{mqttBroker.path}</strong></div>
          </div>
          <div className="settings-status-row"><span>Connection status</span><StatusBadge status={mqttStatus} label={connectionName(mqttStatus, 'mqtt')} /></div>
          <form onSubmit={(event) => { event.preventDefault(); onConnectMqtt() }}>
            <div className="settings-two-fields">
              <div><label className="field-label" htmlFor="mqtt-username">Username</label><input id="mqtt-username" className="text-input" type="text" autoComplete="username" value={mqttUsername} onChange={(event) => setMqttUsername(event.target.value)} required /></div>
              <div><label className="field-label" htmlFor="mqtt-password">Password</label><input id="mqtt-password" className="text-input" type="password" autoComplete="current-password" value={mqttPassword} onChange={(event) => setMqttPassword(event.target.value)} required /></div>
            </div>
            <label className="field-label spaced-label" htmlFor="mqtt-topics">Subscription topics</label>
            <textarea id="mqtt-topics" className="text-input topic-input" value={mqttTopics} onChange={(event) => setMqttTopics(event.target.value)} placeholder="One topic per line or comma-separated" />
            <p className="field-help">Masukkan topik yang dipakai perangkat. Kredensial tidak ditampilkan sebagai teks atau ditulis ke log.</p>
            <div className="form-actions">
              <button className="button button-leaf" type="submit" disabled={mqttStatus === 'connecting'}><Wifi size={15} /> {mqttStatus === 'connected' ? 'Update subscriptions' : 'Connect MQTT'}</button>
              <button className="button button-glass" type="button" onClick={onDisconnectMqtt} disabled={mqttStatus === 'disconnected'}><Unplug size={15} /> Disconnect</button>
            </div>
            {mqttError && <div className="inline-error" role="alert">{mqttError}</div>}
            {mqttSubscribedTopics.length > 0 && <p className="subscribed-topics"><strong>Subscribed:</strong> {mqttSubscribedTopics.join(', ')}</p>}
          </form>
        </GlassCard>
      </div>

      <section className="integration-section">
        <div className="section-headline"><div><span className="section-eyebrow">INTEGRATION MAP</span><h2>Connected capabilities</h2><p>Live status reflects the available API and MQTT client.</p></div></div>
        <div className="integration-grid">
          <GlassCard className="integration-card"><span className="integration-card__icon"><Cloud size={18} /></span><span className="section-eyebrow">BACKEND</span><strong>FLORA API</strong><StatusBadge status={apiStatus} label={connectionName(apiStatus, 'api')} /></GlassCard>
          <GlassCard className="integration-card"><span className="integration-card__icon integration-card__icon--blue"><Radio size={18} /></span><span className="section-eyebrow">MESSAGE BROKER</span><strong>EMQX MQTT</strong><StatusBadge status={mqttStatus} label={connectionName(mqttStatus, 'mqtt')} /></GlassCard>
          <GlassCard className="integration-card"><span className="integration-card__icon"><Sprout size={18} /></span><span className="section-eyebrow">AI VISION</span><strong>Leaf classifier</strong><StatusBadge status={apiStatus === 'online' ? 'online' : apiStatus === 'loading' ? 'loading' : 'unavailable'} label={apiStatus === 'online' ? 'API health available' : 'Waiting for API'} /></GlassCard>
          <GlassCard className="integration-card"><span className="integration-card__icon integration-card__icon--muted"><Cpu size={18} /></span><span className="section-eyebrow">FIELD DEVICE</span><strong>ESP32 & pump</strong><StatusBadge status="unavailable" label="Not mapped" /></GlassCard>
        </div>
      </section>
      <div className="settings-security-note"><LockKeyhole size={15} /><span>MQTT credentials stay masked in this form. The local `.env.local` values are intended for this demo workspace.</span><CircleHelp size={15} /></div>
    </div>
  )
}
