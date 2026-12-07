import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowRight, BookmarkPlus, Camera, Droplets, Flame,
  Play, Power, Radio, RotateCcw, Save, ShieldAlert, SlidersHorizontal,
  Square, Trash2, Video,
} from 'lucide-react'
import GlassCard from '../components/GlassCard.jsx'
import StatusBadge from '../components/StatusBadge.jsx'
import { findLatestAlert, findLatestVision, fireSensorSignal, parseMqttObject, useMqttCommandCenter } from '../lib/floraMqtt.js'

const unavailablePublisher = () => Promise.reject(new Error('MQTT publisher tidak tersedia.'))
const flameChannelNames = ['Far Left', 'Left', 'Center', 'Right', 'Far Right']

export default function RobotControl({
  mqttStatus = 'disconnected',
  mqttMessages = [],
  mqttPublish = unavailablePublisher,
  mqttControlTopic = 'florav2/control',
  mqttDataTopic = 'florav2/telemetry',
  mqttStatusTopic = 'florav2/status',
  mqttVisionTopic = 'florav2/vision',
  mqttAlertTopic = 'florav2/alert',
}) {
  const ctrl = useMqttCommandCenter({
    mqttStatus,
    mqttMessages,
    mqttPublish,
    mqttControlTopic,
    mqttDataTopic,
    mqttStatusTopic,
  })
  const [servoSpeedInput, setServoSpeedInput] = useState(50)
  const [heldServoDirection, setHeldServoDirection] = useState('')
  const servoHoldRef = useRef({ direction: '', interval: null, transition: null })
  const mqttPublishRef = useRef(mqttPublish)

  const t = ctrl.telemetry || {}
  const fsmState = ctrl.telemetryFresh ? String(t.fsm_state || 'STATE_IDLE') : 'UNKNOWN'
  const virtualPosMs = Number.isFinite(Number(t.virtual_pos_ms)) ? Number(t.virtual_pos_ms) : 0
  const virtualPosPct = Number.isFinite(Number(t.virtual_pos_pct)) ? Math.max(0, Math.min(100, Number(t.virtual_pos_pct))) : 0
  const maxTravelMs = Number.isFinite(Number(t.max_travel_ms)) ? Number(t.max_travel_ms) : 0
  const isHomed = t.is_homed === true
  const positionValid = t.position_valid === true

  const servoState = ctrl.telemetryFresh ? String(t.servo_state || 'STOPPED') : 'UNKNOWN'
  const servoCommandLocked = ctrl.telemetryFresh && t.servo_command_locked === true
  const reportedServoSpeed = Number.isFinite(Number(t.servo_speed)) ? Number(t.servo_speed) : 50
  const servoOffsetMs = Number.isFinite(Number(t.servo_offset_ms)) ? Number(t.servo_offset_ms) : 0
  const servoCalibrated = t.servo_calibrated === true
  const recordingActive = ctrl.telemetryFresh && t.recording_active === true
  const recordingSteps = Number.isFinite(Number(t.recording_steps)) ? Number(t.recording_steps) : 0
  const recordingCapacity = Number.isFinite(Number(t.recording_capacity)) ? Number(t.recording_capacity) : 100
  const playbackActive = ctrl.telemetryFresh && t.playback_active === true
  const playbackStep = Number.isFinite(Number(t.playback_step)) ? Number(t.playback_step) : 0

  const pumpActive = t.pump_active === true
  const liveFireDetected = fireSensorSignal(t)
  const flameChannels = ctrl.telemetryFresh && Array.isArray(t.fire_channels) && t.fire_channels.length === 5 ? t.fire_channels : null
  const flameStatusKnown = ctrl.telemetryFresh && liveFireDetected !== null
  const fireDirection = String(t.fire_direction || 'NONE')
  const plants = Array.isArray(t.plants) ? t.plants : []

  const visionEntry = findLatestVision(mqttMessages, mqttVisionTopic)
  const visionData = visionEntry ? parseMqttObject(visionEntry) : null
  const alertEntry = findLatestAlert(mqttMessages, mqttAlertTopic)
  const alertData = alertEntry ? parseMqttObject(alertEntry) : null

  useEffect(() => {
    if (ctrl.telemetryFresh && Number.isFinite(Number(t.servo_speed))) {
      setServoSpeedInput(Number(t.servo_speed))
    }
  }, [ctrl.telemetryFresh, t.servo_speed])

  const canSendSafeCmd = ctrl.deviceReady && !ctrl.isFireEmergency && !ctrl.isErrorState
  const canMoveServo = canSendSafeCmd && t.motor_state === 'STOPPED' && !pumpActive
  const canStartRecording = canSendSafeCmd && ['STATE_IDLE', 'STATE_MANUAL'].includes(fsmState) &&
    t.motor_state === 'STOPPED' && servoState === 'STOPPED' && !pumpActive &&
    !ctrl.motorCommandLocked && !servoCommandLocked
  const canStartPlayback = canSendSafeCmd && ['STATE_IDLE', 'STATE_MANUAL'].includes(fsmState) &&
    !recordingActive && !playbackActive && recordingSteps > 0 &&
    t.motor_state === 'STOPPED' && servoState === 'STOPPED' && !pumpActive &&
    !ctrl.motorCommandLocked && !servoCommandLocked
  const canTestPump = canSendSafeCmd && ['STATE_IDLE', 'STATE_MANUAL'].includes(fsmState) &&
    t.motor_state === 'STOPPED' && servoState === 'STOPPED' && !pumpActive
  const fsmTone = ctrl.isFireEmergency || ctrl.isErrorState
    ? 'alert'
    : recordingActive
      ? 'warning'
      : playbackActive || fsmState === 'STATE_AUTO' || fsmState === 'STATE_WATERING' || fsmState === 'STATE_HOMING'
        ? 'active'
        : ctrl.deviceReady ? 'healthy' : 'unavailable'

  useEffect(() => { mqttPublishRef.current = mqttPublish }, [mqttPublish])

  const stopServoHold = useCallback((sendStop = true) => {
    if (servoHoldRef.current.transition) window.clearTimeout(servoHoldRef.current.transition)
    if (servoHoldRef.current.interval) window.clearInterval(servoHoldRef.current.interval)
    servoHoldRef.current.transition = null
    servoHoldRef.current.interval = null
    const wasHolding = Boolean(servoHoldRef.current.direction)
    servoHoldRef.current.direction = ''
    setHeldServoDirection('')
    if (wasHolding && sendStop) void ctrl.sendCommand('SERVO_STOP', 'SERVO STOP')
  }, [ctrl.sendCommand])

  const beginServoHold = useCallback((direction) => {
    if (!canSendSafeCmd) return
    const command = `SERVO_${direction}`
    servoHoldRef.current.direction = direction
    setHeldServoDirection(direction)
    void ctrl.sendCommand(command, command.replace('_', ' '))
    servoHoldRef.current.interval = window.setInterval(() => {
      void ctrl.sendCommand(command, command.replace('_', ' '), false)
    }, 450)
  }, [canSendSafeCmd, ctrl.sendCommand])

  const startServoHold = useCallback((direction) => {
    if (!canSendSafeCmd || servoHoldRef.current.direction === direction) return
    if (servoHoldRef.current.transition) window.clearTimeout(servoHoldRef.current.transition)
    if (servoHoldRef.current.direction) {
      stopServoHold()
      servoHoldRef.current.transition = window.setTimeout(() => {
        servoHoldRef.current.transition = null
        beginServoHold(direction)
      }, 150)
      return
    }
    beginServoHold(direction)
  }, [beginServoHold, canSendSafeCmd, stopServoHold])

  useEffect(() => {
    if (!canSendSafeCmd && (servoHoldRef.current.direction || servoHoldRef.current.transition)) stopServoHold()
  }, [canSendSafeCmd, stopServoHold])

  useEffect(() => {
    const onBlur = () => stopServoHold()
    const onVisibilityChange = () => { if (document.hidden) stopServoHold() }
    window.addEventListener('blur', onBlur)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [stopServoHold])

  useEffect(() => () => {
    const wasHolding = Boolean(servoHoldRef.current.direction)
    if (servoHoldRef.current.interval) window.clearInterval(servoHoldRef.current.interval)
    if (servoHoldRef.current.transition) window.clearTimeout(servoHoldRef.current.transition)
    if (wasHolding) {
      Promise.resolve(mqttPublishRef.current(mqttControlTopic, 'SERVO_STOP', { qos: 1, retain: false })).catch(() => {})
    }
  }, [mqttControlTopic])

  const servoDirectionButton = (direction, label, Icon) => (
    <button
      type="button"
      className={`manual-direction-button button ${heldServoDirection === direction ? 'is-held' : ''}`}
      disabled={!canMoveServo}
      onPointerDown={(event) => {
        event.preventDefault()
        try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* Optional pointer capture */ }
        startServoHold(direction)
      }}
      onPointerUp={() => stopServoHold()}
      onPointerLeave={() => stopServoHold()}
      onPointerCancel={() => stopServoHold()}
      onLostPointerCapture={() => stopServoHold()}
      onKeyDown={(event) => {
        if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) {
          event.preventDefault()
          startServoHold(direction)
        }
      }}
      onKeyUp={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          stopServoHold()
        }
      }}
      aria-label={`Tahan untuk memutar servo ke ${label.toLowerCase()}`}
    >
      <Icon size={15} /> Servo {label}
    </button>
  )

  const directionButton = (direction, label, Icon, blocked) => (
    <button
      type="button"
      className={`manual-direction-button ${ctrl.heldDirection === direction ? 'is-held' : ''}`}
      disabled={!ctrl.controllerReady || !ctrl.limitsKnown || blocked}
      onPointerDown={(event) => {
        event.preventDefault()
        try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* Optional pointer capture */ }
        ctrl.startHold(direction)
      }}
      onPointerUp={ctrl.stopHold}
      onPointerLeave={ctrl.stopHold}
      onPointerCancel={ctrl.stopHold}
      onLostPointerCapture={ctrl.stopHold}
      onKeyDown={(event) => {
        if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) {
          event.preventDefault()
          ctrl.startHold(direction)
        }
      }}
      onKeyUp={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          ctrl.stopHold()
        }
      }}
      aria-label={`Tahan untuk menggerakkan carriage ke ${label.toLowerCase()}`}
    >
      <Icon size={17} /><span>Move {label}</span>
    </button>
  )

  return (
    <div className="page-content page-robot-control">
      <section className="robot-hero">
        <div>
          <span className="section-eyebrow"><SlidersHorizontal size={13} /> FLORA v2 ACTUATOR COMMAND DECK</span>
          <h2>Precision motion,<br /><em>manual control.</em></h2>
          <p>Gerakkan carriage dan servo secara manual atau rekam urutan gerak untuk diputar sekali. Siklus siram otomatis dan playback berulang tetap nonaktif.</p>
          <div className="hero-status-row">
            <StatusBadge status={fsmTone} label={`FSM · ${fsmState}`} />
            <StatusBadge status={ctrl.deviceReady ? 'connected' : 'offline'} label={ctrl.deviceReady ? 'ESP32 Online' : 'ESP32 Offline / Menunggu'} />
          </div>
        </div>
        <div className="robot-hero__actions">
          <button
            type="button"
            className="estop-button"
            disabled={mqttStatus !== 'connected'}
            onClick={() => {
              ctrl.stopHold(false)
              void ctrl.sendCommand('ESTOP', 'EMERGENCY STOP')
            }}
          >
            <ShieldAlert size={18} />
            <span>EMERGENCY STOP</span>
          </button>
          <span className="robot-hero__dispatch">
            Dispatch: <strong>{ctrl.dispatchState.toUpperCase()}</strong> · Last: <strong>{ctrl.lastCommand}</strong>
          </span>
        </div>
      </section>

      {(ctrl.isFireEmergency || ctrl.isErrorState) && (
        <div className="emergency-banner" role="alert">
          <div className="emergency-banner__copy">
            <Flame size={20} />
            <div>
              <strong>{ctrl.isFireEmergency ? (liveFireDetected ? `FIRE EMERGENCY · ${fireDirection}` : 'FIRE ALARM LATCHED · SENSOR CLEAR') : `SYSTEM ERROR (${t.error_reason || 'CHECK HARDWARE'})`}</strong>
              <span>Semua gerak otomatis, playback, dan penyiraman dihentikan. Periksa lokasi perangkat sebelum membersihkan status darurat.</span>
            </div>
          </div>
          <button
            type="button"
            className="button button-glass"
            disabled={mqttStatus !== 'connected'}
            onClick={() => { void ctrl.sendCommand('CLEAR_EMERGENCY', 'CLEAR EMERGENCY') }}
          >
            <RotateCcw size={15} /> Clear Emergency
          </button>
        </div>
      )}

      <div className="robot-grid">
        {/* 1. Linear Carriage & Virtual Position */}
        <GlassCard className="robot-card robot-card--wide">
          <div className="manual-motor-heading">
            <div>
              <span className="section-eyebrow">LINEAR CARRIAGE &amp; HOMING</span>
              <h3>Pergerakan Motor DC &amp; Koordinat Virtual</h3>
            </div>
            <StatusBadge status={isHomed && positionValid ? 'healthy' : 'warning'} label={isHomed && positionValid ? `Position ready · ${t.homing_status || 'HOMED'}` : 'Manual position · uncalibrated'} />
          </div>

          <div className="manual-control-buttons" role="group" aria-label="Kontrol manual carriage">
            {directionButton('L', 'Left', ArrowLeft, ctrl.limitLeft !== false || pumpActive || servoState !== 'STOPPED')}
            <button type="button" className="manual-stop-button" disabled={mqttStatus !== 'connected'} onClick={ctrl.stopMotorNow}>
              <Square size={16} fill="currentColor" /> <span>STOP MOTOR</span>
            </button>
            {directionButton('R', 'Right', ArrowRight, ctrl.limitRight !== false || pumpActive || servoState !== 'STOPPED')}
          </div>

          <div className="virtual-pos-panel">
            <div className="virtual-pos-header">
              <span>Estimasi Posisi Virtual (X)</span>
              <strong>
                {virtualPosPct.toFixed(1)}% <small>({virtualPosMs} ms / {maxTravelMs || '—'} ms)</small>
              </strong>
            </div>
            <div className="virtual-pos-track" aria-label="Estimasi posisi virtual carriage">
              <div className="virtual-pos-fill" style={{ width: `${virtualPosPct}%` }} />
            </div>
            <div className="virtual-pos-actions">
              <span className="limit-pill-group">
                <i className={`limit-state limit-state--${ctrl.limitLeft === null ? 'unknown' : ctrl.limitLeft ? 'active' : 'inactive'}`}>L: {ctrl.limitLeft === null ? 'UNKNOWN' : ctrl.limitLeft ? 'ACTIVE' : 'FREE'}</i>
                <i className={`limit-state limit-state--${ctrl.limitRight === null ? 'unknown' : ctrl.limitRight ? 'active' : 'inactive'}`}>R: {ctrl.limitRight === null ? 'UNKNOWN' : ctrl.limitRight ? 'ACTIVE' : 'FREE'}</i>
              </span>
            </div>
            <small className="robot-note">Mode manual: motor berhenti saat tombol dilepas, koneksi putus, limit switch tersentuh, atau durasi jalan mencapai 15 detik. Posisi hanya estimasi tanpa encoder.</small>
          </div>
        </GlassCard>

        {/* 2. Continuous Rotation 360 Servo */}
        <GlassCard className="robot-card">
          <div className="card-heading">
            <div>
              <span className="section-eyebrow">CONTINUOUS SERVO 360°</span>
              <h3>Kontrol Servo Kamera / Nozzle</h3>
              <p>Mengatur arah putaran dan kecepatan PWM; tidak memiliki sensor sudut absolut.</p>
            </div>
            <StatusBadge status={servoCommandLocked ? 'warning' : servoState === 'UNKNOWN' ? 'unavailable' : servoState === 'STOPPED' ? 'healthy' : 'active'} label={servoCommandLocked ? 'MAX RUN · RELEASE TO RESET' : servoState} />
          </div>

          <div className="servo-control-row">
            {servoDirectionButton('LEFT', 'Left', ArrowLeft)}
            <button type="button" className="button button-leaf" disabled={mqttStatus !== 'connected'} onClick={() => { stopServoHold(false); void ctrl.sendCommand('SERVO_STOP', 'SERVO STOP') }}>
              <Square size={14} /> Stop Servo
            </button>
            {servoDirectionButton('RIGHT', 'Right', ArrowRight)}
          </div>

          <div className="servo-speed-box">
            <label htmlFor="servo-speed-range">
              <span>Kecepatan Servo</span>
              <strong>{servoSpeedInput}% <small>(Aktif: {reportedServoSpeed}%)</small></strong>
            </label>
            <div className="servo-speed-controls">
              <input
                id="servo-speed-range"
                type="range"
                min="10"
                max="100"
                step="5"
                value={servoSpeedInput}
                onChange={(event) => setServoSpeedInput(Number(event.target.value))}
              />
              <button
                type="button"
                className="button button-leaf"
                disabled={!canSendSafeCmd || playbackActive}
                onClick={() => { void ctrl.sendCommand(`SERVO_SPEED ${servoSpeedInput}`, `SERVO_SPEED ${servoSpeedInput}`) }}
              >
                Set Speed
              </button>
            </div>
          </div>

          <div className="servo-ref-row">
            <button type="button" className="button button-glass" disabled={!canSendSafeCmd || recordingActive || playbackActive} onClick={() => { void ctrl.sendCommand('SAVE_CENTER', 'SAVE CENTER') }}>
              <Save size={14} /> Save Center
            </button>
          </div>
          <small className="robot-note">
            Tahan tombol arah untuk memutar servo; lepaskan untuk berhenti. Jika berhenti pada batas 15 detik, lepaskan tombol untuk reset. Referensi: {servoCalibrated ? `estimasi offset ${servoOffsetMs} ms` : 'posisikan manual lalu klik Save Center'}.
          </small>
        </GlassCard>

        {/* 3. Manual recording and one-shot playback */}
        <GlassCard className="robot-card">
          <div className="card-heading">
            <div>
              <span className="section-eyebrow">MANUAL TEACH</span>
              <h3>Rekam gerakan servo &amp; carriage</h3>
              <p>Mulai rekaman, gerakkan aktuator dengan tombol manual, lalu hentikan rekaman.</p>
            </div>
            <StatusBadge
              status={recordingActive ? 'warning' : playbackActive ? 'active' : 'healthy'}
              label={recordingActive
                ? `RECORDING ${recordingSteps}/${recordingCapacity}`
                : playbackActive
                  ? `PLAY ${playbackStep}/${recordingSteps}`
                  : recordingSteps > 0 ? `${recordingSteps} LANGKAH` : 'KOSONG'}
            />
          </div>

          <div className="teach-button-grid">
            <button type="button" className="button button-water" disabled={!canStartRecording} onClick={() => { void ctrl.sendCommand('REC_START', 'MULAI RECORD') }}>
              <Video size={14} /> Mulai Record
            </button>
            <button type="button" className="button button-water-outline" disabled={!ctrl.deviceReady || !recordingActive} onClick={() => { void ctrl.sendCommand('REC_STOP', 'STOP RECORD') }}>
              <Square size={14} /> Stop Record
            </button>
            <button type="button" className="button button-leaf" disabled={!ctrl.deviceReady || recordingActive || playbackActive || recordingSteps === 0} onClick={() => { void ctrl.sendCommand('SAVE_RECORD', 'SIMPAN RECORD') }}>
              <Save size={14} /> Simpan
            </button>
            <button type="button" className="button button-glass" disabled={!ctrl.deviceReady || recordingActive || playbackActive || recordingSteps === 0} onClick={() => { void ctrl.sendCommand('DELETE_RECORD', 'HAPUS RECORD') }}>
              <Trash2 size={14} /> Hapus
            </button>
          </div>

          <div className="teach-button-grid">
            <button
              type="button"
              className="button button-leaf"
              disabled={!canStartPlayback}
              onClick={() => {
                if (window.confirm('Putar sekali akan menggerakkan servo dan carriage sesuai rekaman. Pastikan area gerak kosong dan tombol STOP siap digunakan. Lanjutkan?')) {
                  void ctrl.sendCommand('PLAY_RECORD', 'PUTAR SEKALI')
                }
              }}
            >
              <Play size={14} /> Putar Sekali
            </button>
            <button type="button" className="button button-water-outline" disabled={mqttStatus !== 'connected' || !playbackActive} onClick={() => { void ctrl.sendCommand('STOP_PLAYBACK', 'STOP PLAYBACK') }}>
              <Square size={14} /> Stop Playback
            </button>
          </div>
          <small className="robot-note">
            Maks. {recordingCapacity} langkah. Rekaman hanya menyimpan servo dan carriage, bukan relay pompa. Limit switch menghentikan motor; gerakan dibatasi 15 detik dan playback 2 menit total. Homing, playback berulang, dan siram otomatis tetap nonaktif.
          </small>
        </GlassCard>

        {/* 4. Kamera ESP32-CAM & Pompa + 5-Channel Flame */}
        <GlassCard className="robot-card">
          <div className="card-heading">
            <div>
              <span className="section-eyebrow">CAMERA, PUMP &amp; FIRE MONITOR</span>
              <h3>ESP32-CAM, Relay Pompa &amp; Flame 5 Arah</h3>
            </div>
            <StatusBadge
              status={ctrl.isFireEmergency ? 'alert' : flameStatusKnown ? 'healthy' : 'unavailable'}
              label={ctrl.isFireEmergency ? `API: ${fireDirection}` : flameStatusKnown ? 'Flame Clear' : 'Menunggu data flame'}
            />
          </div>

          <div className="servo-control-row">
            <button type="button" className="manual-capture-button" disabled={!canSendSafeCmd || recordingActive || playbackActive} onClick={() => { void ctrl.sendCommand('CAPTURE', 'CAPTURE PHOTO') }}>
              <Camera size={15} /> Capture Photo
            </button>
            <button type="button" className="button button-water" disabled={!canTestPump} onClick={() => { void ctrl.sendCommand('PUMP_ON', 'UJI POMPA') }}>
              <Power size={14} /> Uji Pompa (5 dtk)
            </button>
            <button type="button" className="button button-water-outline" disabled={mqttStatus !== 'connected'} onClick={() => { void ctrl.sendCommand('PUMP_OFF', 'PUMP OFF') }}>
              <Power size={14} /> Stop Pump
            </button>
          </div>

          <div className="flame-channel-strip" aria-label="Status 5 sensor api">
            {flameChannelNames.map((name, idx) => (
              <div className={`flame-pill ${flameChannels?.[idx] === true ? 'is-alert' : ''} ${!flameChannels ? 'is-unknown' : ''}`} key={name}>
                <Flame size={13} />
                <span>{name}</span>
                <strong>{!flameChannels ? '—' : flameChannels[idx] ? 'API' : 'AMAN'}</strong>
              </div>
            ))}
          </div>

          <div className="camera-mini-status">
            <span><Radio size={13} /> Camera: <strong>{t.capture_status || 'IDLE'}</strong>{visionData?.vision_prediction ? ` · Hasil: ${visionData.vision_prediction} (${Number(visionData.vision_confidence || 0).toFixed(1)}%)` : ''}</span>
            <span><Droplets size={13} /> Pump: <strong>{pumpActive ? 'ON' : 'OFF'}</strong>{alertData?.alert ? ` · Alert terakhir: ${alertData.alert}` : ''}</span>
          </div>
        </GlassCard>

        {/* 5. Koordinat & Kelembapan Per Tanaman */}
        <GlassCard className="robot-card">
          <div className="card-heading">
            <div>
              <span className="section-eyebrow">MULTI-PLANT TARGETS</span>
              <h3>Koordinat Virtual Tanaman</h3>
              <p>Gerakkan carriage secara manual ke posisi pot lalu simpan perkiraan koordinatnya.</p>
            </div>
          </div>

          <div className="plant-slot-list">
            {(plants.length ? plants : [{ id: 0 }, { id: 1 }, { id: 2 }]).map((plant, idx) => {
              const id = Number.isFinite(Number(plant.id)) ? Number(plant.id) : idx
              const hasMoisture = Number.isFinite(Number(plant.soil_moisture))
              return (
                <div className="plant-slot-row" key={id}>
                  <div className="plant-slot-info">
                    <strong>Tanaman #{id + 1}</strong>
                    <small>
                      X: {plant.virtual_x_ms ?? '—'} ms ({plant.virtual_x_pct ?? '0'}%) · Soil: {hasMoisture ? `${Number(plant.soil_moisture).toFixed(1)}%` : 'Belum dibaca'}
                    </small>
                  </div>
                  <div className="plant-slot-actions">
                    <button
                      type="button"
                      className="button button-glass"
                      disabled={!canSendSafeCmd}
                      onClick={() => { void ctrl.sendCommand(`SAVE_PLANT ${id}`, `SAVE_PLANT ${id + 1}`) }}
                    >
                      <BookmarkPlus size={14} /> Simpan Pos
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </GlassCard>
      </div>
    </div>
  )
}
