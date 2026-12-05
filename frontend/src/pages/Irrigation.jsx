import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Camera, Clock3, Droplets, LockKeyhole, MapPin, Power, Radio, Sprout, Square, Waves } from 'lucide-react'
import GlassCard from '../components/GlassCard.jsx'
import StatusBadge from '../components/StatusBadge.jsx'
import { EmptyState } from '../components/Notice.jsx'

const detailItems = [
  { label: 'Soil condition', value: 'Awaiting sensor data', icon: Sprout },
  { label: 'Irrigation mode', value: 'Not configured', icon: Waves },
  { label: 'Target plant', value: 'Not assigned', icon: Sprout },
  { label: 'Watering point', value: 'Not assigned', icon: MapPin },
]

function parseObject(message) {
  try {
    const value = JSON.parse(message?.payload)
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

function parseSignal(value) {
  if (value === true || value === 1) return true
  if (value === false || value === 0) return false
  const label = String(value ?? '').trim().toLowerCase()
  if (['true', '1', 'active', 'on', 'yes'].includes(label)) return true
  if (['false', '0', 'inactive', 'off', 'no'].includes(label)) return false
  return null
}

function deviceOnlineFrom(message) {
  if (!message) return null
  let status = message.payload.trim().toLowerCase()
  try {
    const parsed = JSON.parse(message.payload)
    status = String(parsed?.status ?? parsed?.state ?? status).trim().toLowerCase()
  } catch { /* Firmware currently publishes plain-text online/offline. */ }
  if (['online', 'connected'].includes(status)) return true
  if (['offline', 'disconnected'].includes(status)) return false
  return null
}

function formatMotorState(value) {
  const state = String(value || '').trim().toUpperCase()
  if (state === 'LEFT') return 'MOVING LEFT'
  if (state === 'RIGHT') return 'MOVING RIGHT'
  if (state === 'STOPPED') return 'STOPPED'
  return 'UNKNOWN'
}

const unavailablePublisher = () => Promise.reject(new Error('MQTT publisher tidak tersedia.'))

export default function Irrigation({
  mqttStatus = 'disconnected', mqttMessages = [], mqttPublish = unavailablePublisher,
  mqttControlTopic = 'grenvis/device/control', mqttDataTopic = 'grenvis/sensor/data', mqttStatusTopic = 'grenvis/sensor/status',
}) {
  const [dispatchState, setDispatchState] = useState('idle')
  const [dispatchNote, setDispatchNote] = useState('Belum ada perintah dikirim.')
  const [lastCommand, setLastCommand] = useState('NONE')
  const [heldDirection, setHeldDirection] = useState('')
  const [now, setNow] = useState(Date.now())
  const holdRef = useRef({ direction: '', interval: null, transition: null })
  const publishRef = useRef(mqttPublish)
  const dispatchSequence = useRef(0)

  useEffect(() => { publishRef.current = mqttPublish }, [mqttPublish])
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const deviceStatusMessage = mqttMessages.find((message) => message.topic === mqttStatusTopic)
  const deviceOnline = deviceOnlineFrom(deviceStatusMessage)
  const telemetryEntry = mqttMessages.find((message) => {
    const data = parseObject(message)
    return data && (message.topic === mqttDataTopic || 'motor_state' in data || 'limit_left' in data || 'limit_right' in data)
  })
  const telemetry = telemetryEntry ? parseObject(telemetryEntry) : null
  const telemetryAge = telemetryEntry?.receivedAt ? now - new Date(telemetryEntry.receivedAt).getTime() : Infinity
  const telemetryFresh = Number.isFinite(telemetryAge) && telemetryAge <= 12000
  const reportedMotorState = telemetryFresh ? formatMotorState(telemetry?.motor_state) : 'UNKNOWN'
  const motorFeedbackAvailable = ['MOVING LEFT', 'MOVING RIGHT', 'STOPPED'].includes(reportedMotorState)
  const limitLeft = telemetryFresh ? parseSignal(telemetry?.limit_left) : null
  const limitRight = telemetryFresh ? parseSignal(telemetry?.limit_right) : null
  const limitsKnown = limitLeft !== null && limitRight !== null && telemetryFresh
  const deviceReady = mqttStatus === 'connected' && deviceOnline === true && telemetryFresh
  const motorCommandLocked = telemetry?.motor_command_locked === true
  const motorLockStateKnown = telemetry?.motor_command_locked === false
  const controllerReady = deviceReady && motorFeedbackAvailable && motorLockStateKnown && limitsKnown

  const sendCommand = useCallback(async (code, label, updateDispatch = true) => {
    const sequence = updateDispatch ? ++dispatchSequence.current : dispatchSequence.current
    if (updateDispatch) {
      setDispatchState('sending')
      setDispatchNote(`Mengirim ${label} ke broker MQTT.`)
      if (code !== 'C') setLastCommand(label)
    }
    try {
      await mqttPublish(mqttControlTopic, code, { qos: 1, retain: false })
      if (updateDispatch && sequence === dispatchSequence.current) {
        setDispatchState('delivered')
        setDispatchNote('Broker menerima perintah; status gerak tetap menunggu laporan ESP32.')
      }
    } catch (error) {
      if (updateDispatch && sequence === dispatchSequence.current) {
        setDispatchState('failed')
        setDispatchNote(error.message || 'Perintah gagal dikirim.')
      } else if (!updateDispatch && sequence === dispatchSequence.current) {
        setDispatchState('failed')
        setDispatchNote(`Heartbeat gerak gagal dikirim; ESP32 akan menghentikan motor saat lease berakhir. ${error.message || ''}`.trim())
      }
    }
  }, [mqttControlTopic, mqttPublish])

  const beginHold = useCallback((direction) => {
    if (!controllerReady || !limitsKnown) return
    if (direction === 'L' && limitLeft !== false) return
    if (direction === 'R' && limitRight !== false) return
    holdRef.current.direction = direction
    setHeldDirection(direction)
    void sendCommand(direction, direction === 'L' ? 'LEFT' : 'RIGHT')
    holdRef.current.interval = window.setInterval(() => {
      void sendCommand(direction, direction === 'L' ? 'LEFT' : 'RIGHT', false)
    }, 450)
  }, [controllerReady, limitsKnown, limitLeft, limitRight, sendCommand])

  const startHold = useCallback((direction) => {
    if (!controllerReady || !limitsKnown) return
    if (direction === 'L' && limitLeft !== false) return
    if (direction === 'R' && limitRight !== false) return
    if (holdRef.current.direction === direction) return
    if (holdRef.current.transition) window.clearTimeout(holdRef.current.transition)

    if (holdRef.current.direction) {
      if (holdRef.current.interval) window.clearInterval(holdRef.current.interval)
      holdRef.current.interval = null
      holdRef.current.direction = ''
      setHeldDirection('')
      void sendCommand('S', 'STOP')
      holdRef.current.transition = window.setTimeout(() => {
        holdRef.current.transition = null
        beginHold(direction)
      }, 150)
      return
    }
    beginHold(direction)
  }, [beginHold, controllerReady, limitsKnown, limitLeft, limitRight, sendCommand])

  const stopHold = useCallback((sendStop = true) => {
    if (holdRef.current.transition) window.clearTimeout(holdRef.current.transition)
    holdRef.current.transition = null
    if (holdRef.current.interval) window.clearInterval(holdRef.current.interval)
    holdRef.current.interval = null
    const wasHolding = Boolean(holdRef.current.direction)
    holdRef.current.direction = ''
    setHeldDirection('')
    if (wasHolding && sendStop) void sendCommand('S', 'STOP')
  }, [sendCommand])

  const stopMotorNow = useCallback(() => {
    stopHold(false)
    void sendCommand('S', 'STOP')
  }, [sendCommand, stopHold])

  useEffect(() => {
    if (controllerReady) return
    if (holdRef.current.direction || holdRef.current.transition) stopHold()
  }, [controllerReady, stopHold])

  useEffect(() => {
    const onBlur = () => stopHold()
    const onVisibilityChange = () => { if (document.hidden) stopHold() }
    window.addEventListener('blur', onBlur)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [stopHold])

  useEffect(() => () => {
    const held = Boolean(holdRef.current.direction)
    if (holdRef.current.interval) window.clearInterval(holdRef.current.interval)
    if (holdRef.current.transition) window.clearTimeout(holdRef.current.transition)
    if (held) publishRef.current(mqttControlTopic, 'S', { qos: 1, retain: false }).catch(() => {})
  }, [mqttControlTopic])

  let controllerLabel = 'CONTROLLER READY · MOTOR FEEDBACK UNKNOWN'
  let controllerTone = 'connected'
  if (mqttStatus !== 'connected') {
    controllerLabel = mqttStatus === 'connecting' ? 'MQTT CONNECTING' : 'MQTT DISCONNECTED'
    controllerTone = mqttStatus === 'connecting' ? 'connecting' : 'offline'
  } else if (deviceOnline === false) {
    controllerLabel = 'CONTROLLER OFFLINE'
    controllerTone = 'offline'
  } else if (deviceOnline === null || !telemetryFresh) {
    controllerLabel = 'WAITING FOR CONTROLLER TELEMETRY'
    controllerTone = 'unknown'
  } else if (motorCommandLocked) {
    controllerLabel = 'MOTOR COMMAND LOCKED · SEND STOP'
    controllerTone = 'warning'
  } else if (!motorFeedbackAvailable) {
    controllerLabel = 'FIRMWARE FEEDBACK REQUIRED'
    controllerTone = 'warning'
  } else if (!limitsKnown) {
    controllerLabel = 'WAITING FOR LIMIT SWITCHES'
    controllerTone = 'unknown'
  } else if (dispatchState === 'sending') {
    controllerLabel = 'COMMAND PENDING'
    controllerTone = 'connecting'
  } else if (limitLeft === true || limitRight === true) {
    controllerLabel = 'LIMIT SWITCH ACTIVE'
    controllerTone = 'warning'
  } else if (telemetry?.motor_command_result === 'BLOCKED_LIMIT') {
    controllerLabel = 'LAST MOVE BLOCKED BY LIMIT'
    controllerTone = 'warning'
  } else if (reportedMotorState.startsWith('MOVING')) {
    controllerLabel = `MOTOR ${reportedMotorState}`
    controllerTone = 'active'
  } else if (reportedMotorState === 'STOPPED') {
    controllerLabel = 'MOTOR STOPPED'
    controllerTone = 'healthy'
  }

  const dispatchLabel = ({ idle: 'Idle', sending: 'Sending', delivered: 'Delivered', failed: 'Failed' })[dispatchState]
  const limitLabel = (value) => value === null ? 'UNKNOWN' : value ? 'ACTIVE' : 'INACTIVE'
  const displayedLastCommand = lastCommand !== 'NONE' ? lastCommand : String(telemetry?.motor_last_command || 'NONE').toUpperCase()
  const controlHint = mqttStatus !== 'connected'
    ? 'Hubungkan MQTT untuk mengirim perintah ke perangkat.'
    : deviceOnline === false
      ? 'ESP32 sedang offline; STOP masih dapat dikirim ke broker, tetapi gerak tidak dapat dikonfirmasi.'
      : deviceOnline === null || !telemetryFresh
        ? 'Menunggu status online dan telemetri terbaru dari ESP32.'
          : motorCommandLocked
            ? 'ESP32 mengunci gerak setelah timeout/batas waktu. Tekan STOP untuk menghapus penguncian.'
        : !motorFeedbackAvailable
          ? 'Perbarui firmware ESP32 agar mengirim motor_state sebelum kontrol arah diaktifkan.'
            : !motorLockStateKnown
              ? 'Perbarui firmware ESP32 agar mengirim status penguncian motor sebelum kontrol arah diaktifkan.'
              : !limitsKnown
                ? 'Tombol arah menunggu status kedua limit switch dari ESP32.'
                : 'Kontrol carriage berdiri sendiri dari Watering Control dan status pompa.'
  const directionButton = (direction, label, Icon, blocked) => (
    <button
      type="button"
      className={`manual-direction-button ${heldDirection === direction ? 'is-held' : ''}`}
      disabled={!controllerReady || !limitsKnown || blocked}
      onPointerDown={(event) => {
        event.preventDefault()
        try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* Pointer capture is unavailable in some embedded browsers. */ }
        startHold(direction)
      }}
      onPointerUp={stopHold}
      onPointerLeave={stopHold}
      onPointerCancel={stopHold}
      onLostPointerCapture={stopHold}
      onKeyDown={(event) => {
        if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) {
          event.preventDefault()
          startHold(direction)
        }
      }}
      onKeyUp={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          stopHold()
        }
      }}
      aria-label={`Hold to move ${label.toLowerCase()}`}
    >
      <Icon size={17} /><span>Move {label}</span>
    </button>
  )

  return (
    <div className="page-content page-irrigation">
      <section className="irrigation-hero">
        <div className="irrigation-hero__copy"><span className="section-eyebrow"><Droplets size={13} /> WATER MANAGEMENT</span><h2>Water with<br /><em>intention.</em></h2><p>One view for soil conditions and watering activity, ready for live device integration.</p><StatusBadge status="unavailable" label="Pump integration unavailable" /></div>
        <div className="water-illustration" aria-hidden="true">
          <div className="water-illustration__sun" />
          <div className="water-illustration__leaf water-illustration__leaf--one" />
          <div className="water-illustration__leaf water-illustration__leaf--two" />
          <Sprout size={72} strokeWidth={1.15} />
          <div className="water-illustration__soil" />
          <Droplets size={18} className="water-illustration__drop" />
          <Droplets size={12} className="water-illustration__drop water-illustration__drop--small" />
        </div>
      </section>

      <div className="irrigation-grid">
        <GlassCard className="soil-status-card">
          <div className="card-heading"><div><span className="section-eyebrow">SOIL SENSOR</span><h3>Moisture level</h3><p>Latest reading from the soil sensor.</p></div><span className="card-heading__icon card-heading__icon--blue"><Droplets size={19} /></span></div>
          <div className="soil-reading"><strong>—<small>%</small></strong><StatusBadge status="unavailable" label="No reading received" /></div>
          <div className="soil-scale" aria-label="Moisture scale unavailable"><span /><span /><span /><span /><span /></div>
          <div className="soil-scale-labels"><span>Dry</span><span>Balanced</span><span>Wet</span></div>
          <div className="soil-source"><span>Source</span><strong>Soil Moisture Sensor</strong><small>Waiting for a mapped MQTT value</small></div>
        </GlassCard>

        <GlassCard className="pump-card">
          <div className="card-heading"><div><span className="section-eyebrow">ACTUATOR</span><h3>Pump status</h3><p>Command and state from the irrigation controller.</p></div><span className="card-heading__icon card-heading__icon--blue"><Power size={19} /></span></div>
          <div className="pump-visual"><div className="pump-visual__ring"><Power size={30} /></div><StatusBadge status="unavailable" label="Not connected" /><span>No pump state reported</span></div>
          <div className="pump-card__footer"><Clock3 size={15} /><span>Last watering activity</span><strong>—</strong></div>
        </GlassCard>

        <GlassCard className="watering-details-card">
          <div className="card-heading"><div><span className="section-eyebrow">FIELD CONFIGURATION</span><h3>Watering details</h3></div><span className="card-heading__icon"><MapPin size={18} /></span></div>
          <div className="watering-detail-list">{detailItems.map(({ label, value, icon: Icon }) => <div className="watering-detail" key={label}><span className="watering-detail__icon"><Icon size={16} /></span><span><small>{label}</small><strong>{value}</strong></span></div>)}</div>
        </GlassCard>

        <GlassCard className="irrigation-control-card">
          <div className="card-heading"><div><span className="section-eyebrow">CONTROL PANEL</span><h3>Watering controls</h3></div><span className="card-heading__icon"><LockKeyhole size={17} /></span></div>
          <div className="mode-switch" role="group" aria-label="Irrigation mode">
            <button type="button" disabled>Automatic</button><button type="button" disabled>Manual</button>
          </div>
          <div className="pump-actions"><button type="button" className="button button-water" disabled><Power size={16} /> Start pump</button><button type="button" className="button button-water-outline" disabled><Power size={16} /> Stop pump</button></div>
          <div className="disabled-control-note"><LockKeyhole size={14} /><span>Controls unlock when the backend provides pump commands.</span></div>
        </GlassCard>

        <GlassCard className="manual-motor-card">
          <div className="manual-motor-heading">
            <div><span className="section-eyebrow">ACTUATOR SUBSYSTEM</span><h3>Scanner carriage manual control</h3></div>
            <StatusBadge status={controllerTone} label={controllerLabel} />
          </div>
          <p className="manual-motor-description">Tahan tombol arah untuk menggerakkan carriage; lepaskan untuk mengirim STOP. ESP32 menghentikan gerak otomatis bila heartbeat perintah terputus.</p>

          <div className="manual-control-buttons" role="group" aria-label="Scanner carriage motor controls">
            {directionButton('L', 'Left', ArrowLeft, limitLeft !== false)}
            <button type="button" className="manual-stop-button" onClick={stopMotorNow}>
              <Square size={16} fill="currentColor" /> <span>STOP MOTOR</span>
            </button>
            {directionButton('R', 'Right', ArrowRight, limitRight !== false)}
          </div>
          <p className="manual-control-hint">{controlHint}</p>

          <div className="manual-secondary-actions">
            <button type="button" className="manual-capture-button" disabled={!deviceReady} onClick={() => { void sendCommand('C', 'CAPTURE PHOTO') }}>
              <Camera size={15} /> Capture Photo
            </button>
            <span><Radio size={13} /> Capture memakai perintah kamera ESP32 yang sudah tersedia.</span>
          </div>

          <div className="manual-motor-readouts">
            <div className="manual-readout"><span>COMMAND DISPATCH</span><strong className={`manual-dispatch manual-dispatch--${dispatchState}`}>{dispatchLabel}</strong></div>
            <div className="manual-readout"><span>LAST COMMAND SENT</span><strong>{displayedLastCommand}</strong></div>
            <div className="manual-readout manual-readout--limits"><span>LIMIT SWITCHES</span><strong><i className={`limit-state limit-state--${limitLeft === null ? 'unknown' : limitLeft ? 'active' : 'inactive'}`}>L: {limitLabel(limitLeft)}</i><b>|</b><i className={`limit-state limit-state--${limitRight === null ? 'unknown' : limitRight ? 'active' : 'inactive'}`}>R: {limitLabel(limitRight)}</i></strong></div>
          </div>

          <div className="manual-motor-footnote">
            <span>Motor output: <strong>{reportedMotorState}</strong>{telemetry?.motor_command_result ? ` · ESP32: ${String(telemetry.motor_command_result).replaceAll('_', ' ')}` : ''}</span>
            <span>{dispatchNote}</span>
            <small>Delivered berarti broker menerima perintah, bukan konfirmasi posisi fisik motor. Status gerak berasal dari output ESP32; tidak ada encoder posisi.</small>
          </div>
        </GlassCard>

        <GlassCard className="watering-history-card">
          <div className="card-heading"><div><span className="section-eyebrow">ACTIVITY LOG</span><h3>Watering history</h3></div><span className="card-heading__icon card-heading__icon--blue"><Waves size={18} /></span></div>
          <EmptyState title="No watering events yet">Pump activity has not been provided by the current backend.</EmptyState>
        </GlassCard>
      </div>
    </div>
  )
}
