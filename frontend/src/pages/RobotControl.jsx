import { useEffect, useState } from 'react'
import {
  ArrowLeft, ArrowRight, BookmarkPlus, Camera, Compass, Droplets, Flame,
  Home, Play, Power, Radio, Repeat, RotateCcw, Save, ShieldAlert,
  SlidersHorizontal, Square, Trash2, Video,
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

  const t = ctrl.telemetry || {}
  const fsmState = ctrl.telemetryFresh ? String(t.fsm_state || 'STATE_IDLE') : 'UNKNOWN'
  const virtualPosMs = Number.isFinite(Number(t.virtual_pos_ms)) ? Number(t.virtual_pos_ms) : 0
  const virtualPosPct = Number.isFinite(Number(t.virtual_pos_pct)) ? Math.max(0, Math.min(100, Number(t.virtual_pos_pct))) : 0
  const maxTravelMs = Number.isFinite(Number(t.max_travel_ms)) ? Number(t.max_travel_ms) : 0
  const isHomed = t.is_homed === true
  const positionValid = t.position_valid === true

  const servoState = ctrl.telemetryFresh ? String(t.servo_state || 'STOPPED') : 'UNKNOWN'
  const reportedServoSpeed = Number.isFinite(Number(t.servo_speed)) ? Number(t.servo_speed) : 50
  const servoOffsetMs = Number.isFinite(Number(t.servo_offset_ms)) ? Number(t.servo_offset_ms) : 0
  const servoCalibrated = t.servo_calibrated === true

  const recordingActive = t.recording_active === true
  const recordingSteps = Number.isFinite(Number(t.recording_steps)) ? Number(t.recording_steps) : 0
  const recordingCapacity = Number.isFinite(Number(t.recording_capacity)) ? Number(t.recording_capacity) : 100
  const playbackActive = t.playback_active === true
  const playbackStep = Number.isFinite(Number(t.playback_step)) ? Number(t.playback_step) : 0
  const autoMode = t.auto_mode === true
  const autoLoop = t.auto_loop === true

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
  const canTestPump = canSendSafeCmd && ['STATE_IDLE', 'STATE_MANUAL'].includes(fsmState) &&
    t.motor_state === 'STOPPED' && servoState === 'STOPPED' && !pumpActive
  const fsmTone = ctrl.isFireEmergency || ctrl.isErrorState
    ? 'alert'
    : fsmState === 'STATE_RECORDING'
      ? 'warning'
      : fsmState === 'STATE_PLAYBACK' || fsmState === 'STATE_AUTO' || fsmState === 'STATE_WATERING' || fsmState === 'STATE_HOMING'
        ? 'active'
        : ctrl.deviceReady ? 'healthy' : 'unavailable'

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
          <h2>Precision motion,<br /><em>manual &amp; taught.</em></h2>
          <p>Kendalikan linear carriage, servo 360°, Teach &amp; Playback, kalibrasi koordinat tanaman, pompa, dan kamera melalui MQTT.</p>
          <div className="hero-status-row">
            <StatusBadge status={fsmTone} label={`FSM · ${fsmState}`} />
            <StatusBadge status={ctrl.deviceReady ? 'connected' : 'offline'} label={ctrl.deviceReady ? 'ESP32 Online' : 'ESP32 Offline / Menunggu'} />
            {recordingActive && <StatusBadge status="warning" label={`RECORDING (${recordingSteps}/${recordingCapacity})`} />}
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
            <StatusBadge status={isHomed && positionValid ? 'healthy' : 'warning'} label={isHomed && positionValid ? `Homed · ${t.homing_status || 'HOMED'}` : (t.homing_status || 'Needs Homing')} />
          </div>

          <div className="manual-control-buttons" role="group" aria-label="Kontrol manual carriage">
            {directionButton('L', 'Left', ArrowLeft, ctrl.limitLeft !== false)}
            <button type="button" className="manual-stop-button" disabled={mqttStatus !== 'connected'} onClick={ctrl.stopMotorNow}>
              <Square size={16} fill="currentColor" /> <span>STOP MOTOR</span>
            </button>
            {directionButton('R', 'Right', ArrowRight, ctrl.limitRight !== false)}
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
              <button type="button" className="button button-leaf" disabled={!canSendSafeCmd} onClick={() => { void ctrl.sendCommand('HOME', 'HOME X=0') }}>
                <Home size={15} /> Home (X = 0)
              </button>
              <button type="button" className="button button-glass" disabled={!canSendSafeCmd} onClick={() => { void ctrl.sendCommand('AUTO_CALIBRATE', 'AUTO CALIBRATE') }}>
                <Compass size={15} /> Auto Calibrate Span
              </button>
              <span className="limit-pill-group">
                <i className={`limit-state limit-state--${ctrl.limitLeft === null ? 'unknown' : ctrl.limitLeft ? 'active' : 'inactive'}`}>L: {ctrl.limitLeft === null ? 'UNKNOWN' : ctrl.limitLeft ? 'ACTIVE' : 'FREE'}</i>
                <i className={`limit-state limit-state--${ctrl.limitRight === null ? 'unknown' : ctrl.limitRight ? 'active' : 'inactive'}`}>R: {ctrl.limitRight === null ? 'UNKNOWN' : ctrl.limitRight ? 'ACTIVE' : 'FREE'}</i>
              </span>
            </div>
            <small className="robot-note">Posisi virtual dihitung dari durasi jalan motor (millis) tanpa encoder fisik; lakukan Homing bila posisi bergeser.</small>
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
            <StatusBadge status={servoState === 'STOPPED' ? 'healthy' : 'active'} label={servoState} />
          </div>

          <div className="servo-control-row">
            <button type="button" className="button button-glass" disabled={!canSendSafeCmd} onClick={() => { void ctrl.sendCommand('SERVO_LEFT', 'SERVO LEFT') }}>
              <ArrowLeft size={15} /> Servo Left
            </button>
            <button type="button" className="button button-leaf" disabled={mqttStatus !== 'connected'} onClick={() => { void ctrl.sendCommand('SERVO_STOP', 'SERVO STOP') }}>
              <Square size={14} /> Stop Servo
            </button>
            <button type="button" className="button button-glass" disabled={!canSendSafeCmd} onClick={() => { void ctrl.sendCommand('SERVO_RIGHT', 'SERVO RIGHT') }}>
              Servo Right <ArrowRight size={15} />
            </button>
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
                disabled={!canSendSafeCmd}
                onClick={() => { void ctrl.sendCommand(`SERVO_SPEED ${servoSpeedInput}`, `SERVO_SPEED ${servoSpeedInput}`) }}
              >
                Set Speed
              </button>
            </div>
          </div>

          <div className="servo-ref-row">
            <button type="button" className="button button-glass" disabled={!canSendSafeCmd} onClick={() => { void ctrl.sendCommand('SERVO_HOME', 'SERVO HOME') }}>
              <Home size={14} /> Servo Home
            </button>
            <button type="button" className="button button-glass" disabled={!canSendSafeCmd} onClick={() => { void ctrl.sendCommand('SAVE_CENTER', 'SAVE CENTER') }}>
              <Save size={14} /> Save Center
            </button>
          </div>
          <small className="robot-note">
            Referensi: {servoCalibrated ? `Terkalibrasi (estimasi offset ${servoOffsetMs} ms)` : 'Belum dikalibrasi — posisikan manual lalu klik Save Center'}.
          </small>
        </GlassCard>

        {/* 3. Teach & Playback + Auto Mode */}
        <GlassCard className="robot-card">
          <div className="card-heading">
            <div>
              <span className="section-eyebrow">TEACH &amp; PLAYBACK</span>
              <h3>Rekam &amp; Jalankan Gerakan</h3>
              <p>Rekam aksi manual motor/servo (tersimpan di NVS Preferences.h, maks. {recordingCapacity} langkah).</p>
            </div>
            <StatusBadge
              status={recordingActive ? 'warning' : playbackActive || autoMode ? 'active' : 'healthy'}
              label={recordingActive ? 'RECORDING' : playbackActive ? `STEP ${playbackStep}/${recordingSteps}` : `${recordingSteps} STEPS`}
            />
          </div>

          <div className="teach-button-grid">
            <button type="button" className="button button-water" disabled={!canSendSafeCmd || recordingActive} onClick={() => { void ctrl.sendCommand('REC_START', 'REC_START') }}>
              <Video size={14} /> Rec Start
            </button>
            <button type="button" className="button button-water-outline" disabled={!ctrl.deviceReady || !recordingActive} onClick={() => { void ctrl.sendCommand('REC_STOP', 'REC_STOP') }}>
              <Square size={14} /> Rec Stop
            </button>
            <button type="button" className="button button-leaf" disabled={!canSendSafeCmd || recordingActive || recordingSteps === 0} onClick={() => { void ctrl.sendCommand('SAVE_RECORD', 'SAVE_RECORD') }}>
              <Save size={14} /> Save Record
            </button>
            <button type="button" className="button button-glass" disabled={!canSendSafeCmd || recordingActive || recordingSteps === 0} onClick={() => { void ctrl.sendCommand('DELETE_RECORD', 'DELETE_RECORD') }}>
              <Trash2 size={14} /> Delete Record
            </button>
          </div>

          <div className="teach-button-grid">
            <button type="button" className="button button-leaf" disabled={!canSendSafeCmd || recordingActive || recordingSteps === 0} onClick={() => { void ctrl.sendCommand('PLAY_RECORD', 'PLAY_RECORD') }}>
              <Play size={14} /> Play Once
            </button>
            <button type="button" className="button button-glass" disabled={!canSendSafeCmd || recordingActive || recordingSteps === 0} onClick={() => { void ctrl.sendCommand('MODE_AUTO_LOOP', 'MODE_AUTO_LOOP') }}>
              <Repeat size={14} /> Auto Loop
            </button>
            <button type="button" className="button button-water-outline" disabled={!ctrl.deviceReady || (!playbackActive && !autoMode)} onClick={() => { void ctrl.sendCommand('STOP_AUTO', 'STOP_AUTO') }}>
              <Square size={14} /> Stop Auto / Play
            </button>
          </div>
          <small className="robot-note">
            Mode Otomatis: {autoMode ? (autoLoop ? 'Looping aktif' : 'Jalan sekali') : 'Standby'}. Limit switch tetap mengawal keamanan saat playback.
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
            <button type="button" className="manual-capture-button" disabled={!canSendSafeCmd} onClick={() => { void ctrl.sendCommand('CAPTURE', 'CAPTURE PHOTO') }}>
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
              <h3>Koordinat Virtual &amp; Penyiraman Tanaman</h3>
              <p>Gerakkan carriage ke posisi pot lalu simpan koordinatnya untuk penyiraman presisi.</p>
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
                    <button
                      type="button"
                      className="button button-water"
                      disabled={!canSendSafeCmd}
                      onClick={() => { void ctrl.sendCommand(`WATER_PLANT ${id}`, `WATER_PLANT ${id + 1}`) }}
                    >
                      <Droplets size={14} /> Siram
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
