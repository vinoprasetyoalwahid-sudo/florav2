import { useState } from 'react'
import { ArrowLeft, ArrowRight, Camera, Clock3, Droplets, Home, MapPin, Power, Radio, Sprout, Square, Waves } from 'lucide-react'
import GlassCard from '../components/GlassCard.jsx'
import StatusBadge from '../components/StatusBadge.jsx'
import { EmptyState } from '../components/Notice.jsx'
import { useMqttCommandCenter } from '../lib/floraMqtt.js'

const unavailablePublisher = () => Promise.reject(new Error('MQTT publisher tidak tersedia.'))

export default function Irrigation({
  mqttStatus = 'disconnected',
  mqttMessages = [],
  mqttPublish = unavailablePublisher,
  mqttControlTopic = 'florav2/control',
  mqttDataTopic = 'florav2/telemetry',
  mqttStatusTopic = 'florav2/status',
}) {
  const [wateringPlantSelection, setWateringPlantSelection] = useState(null)
  const ctrl = useMqttCommandCenter({
    mqttStatus,
    mqttMessages,
    mqttPublish,
    mqttControlTopic,
    mqttDataTopic,
    mqttStatusTopic,
  })

  const t = ctrl.telemetry || {}
  const soilRawValue = Number(t.soil_moisture)
  const soilValid = ctrl.telemetryFresh && Number.isFinite(soilRawValue)
  const soilPercent = soilValid ? Math.max(0, Math.min(100, soilRawValue)) : null
  const soilStatus = ctrl.telemetryFresh && t.soil_status ? String(t.soil_status) : 'UNKNOWN'
  const pumpActive = ctrl.telemetryFresh && t.pump_active === true
  const wateringStatus = ctrl.telemetryFresh && t.watering_status ? String(t.watering_status).replaceAll('_', ' ') : 'STANDBY'
  const autoEnabled = ctrl.telemetryFresh ? t.auto_watering_enabled !== false : false
  const activePlantIndex = Number.isInteger(Number(t.active_plant_index)) ? Number(t.active_plant_index) : 0
  const plants = Array.isArray(t.plants) && t.plants.length > 0 ? t.plants : [{ id: activePlantIndex }]
  const defaultWateringPlant = plants.some((plant) => Number(plant.id) === activePlantIndex)
    ? activePlantIndex
    : Number(plants[0].id)
  const selectedPlantIndex = wateringPlantSelection !== null && plants.some((plant) => Number(plant.id) === wateringPlantSelection)
    ? wateringPlantSelection
    : defaultWateringPlant
  const activePlant = `Tanaman #${activePlantIndex + 1}`
  const selectedPlant = `Tanaman #${selectedPlantIndex + 1}`
  const wateringCycleActive = ctrl.telemetryFresh && t.fsm_state === 'STATE_WATERING'
  const wateringRequestAllowed = ['STATE_IDLE', 'STATE_MANUAL'].includes(t.fsm_state)
  const wateringCalibrated = Number.isFinite(Number(t.max_travel_ms)) && Number(t.max_travel_ms) > 0
  const virtualPosPct = Number.isFinite(Number(t.virtual_pos_pct)) ? `${Number(t.virtual_pos_pct).toFixed(1)}% (${t.virtual_pos_ms ?? 0} ms)` : 'Belum homed'
  const canOperatePump = ctrl.deviceReady && !ctrl.isFireEmergency && !ctrl.isErrorState
  const canStartWateringCycle = canOperatePump && wateringCalibrated && wateringRequestAllowed && !wateringCycleActive && !pumpActive
  const canStartManualPump = canOperatePump && ['STATE_IDLE', 'STATE_MANUAL'].includes(t.fsm_state) &&
    t.motor_state === 'STOPPED' && t.servo_state === 'STOPPED' && !wateringCycleActive && !pumpActive

  const detailItems = [
    { label: 'Soil condition', value: soilValid ? `${soilStatus} (${soilPercent.toFixed(1)}%)` : 'Awaiting sensor data', icon: Sprout },
    { label: 'Irrigation mode', value: ctrl.telemetryFresh ? (autoEnabled ? 'Automatic + Manual' : 'Manual only') : 'Not configured', icon: Waves },
    { label: 'Target plant', value: ctrl.telemetryFresh ? selectedPlant : 'Not assigned', icon: Sprout },
    { label: 'Watering point', value: ctrl.telemetryFresh ? virtualPosPct : 'Not assigned', icon: MapPin },
  ]

  let controllerLabel = 'CONTROLLER READY · MOTOR FEEDBACK UNKNOWN'
  let controllerTone = 'connected'
  if (mqttStatus !== 'connected') {
    controllerLabel = mqttStatus === 'connecting' ? 'MQTT CONNECTING' : 'MQTT DISCONNECTED'
    controllerTone = mqttStatus === 'connecting' ? 'connecting' : 'offline'
  } else if (ctrl.deviceOnline === false) {
    controllerLabel = 'CONTROLLER OFFLINE'
    controllerTone = 'offline'
  } else if (ctrl.deviceOnline === null || !ctrl.telemetryFresh) {
    controllerLabel = 'WAITING FOR CONTROLLER TELEMETRY'
    controllerTone = 'unknown'
  } else if (ctrl.isFireEmergency) {
    controllerLabel = `FIRE EMERGENCY · ${t.fire_direction || 'ALERT'}`
    controllerTone = 'alert'
  } else if (ctrl.motorCommandLocked) {
    controllerLabel = 'MOTOR COMMAND LOCKED · SEND STOP'
    controllerTone = 'warning'
  } else if (!ctrl.motorFeedbackAvailable) {
    controllerLabel = 'FIRMWARE FEEDBACK REQUIRED'
    controllerTone = 'warning'
  } else if (!ctrl.limitsKnown) {
    controllerLabel = 'WAITING FOR LIMIT SWITCHES'
    controllerTone = 'unknown'
  } else if (ctrl.dispatchState === 'sending') {
    controllerLabel = 'COMMAND PENDING'
    controllerTone = 'connecting'
  } else if (ctrl.limitLeft === true || ctrl.limitRight === true) {
    controllerLabel = 'LIMIT SWITCH ACTIVE'
    controllerTone = 'warning'
  } else if (t.motor_command_result === 'BLOCKED_LIMIT') {
    controllerLabel = 'LAST MOVE BLOCKED BY LIMIT'
    controllerTone = 'warning'
  } else if (ctrl.reportedMotorState.startsWith('MOVING')) {
    controllerLabel = `MOTOR ${ctrl.reportedMotorState}`
    controllerTone = 'active'
  } else if (ctrl.reportedMotorState === 'STOPPED') {
    controllerLabel = 'MOTOR STOPPED'
    controllerTone = 'healthy'
  }

  const dispatchLabel = ({ idle: 'Idle', sending: 'Sending', delivered: 'Delivered', failed: 'Failed' })[ctrl.dispatchState]
  const limitLabel = (value) => (value === null ? 'UNKNOWN' : value ? 'ACTIVE' : 'INACTIVE')
  const displayedLastCommand = ctrl.lastCommand !== 'NONE' ? ctrl.lastCommand : String(t.motor_last_command || 'NONE').toUpperCase()
  const controlHint = mqttStatus !== 'connected'
    ? 'Hubungkan MQTT untuk mengirim perintah ke perangkat.'
    : ctrl.isFireEmergency
      ? 'Sensor api aktif! Gerakan normal & pompa dikunci demi keselamatan.'
      : ctrl.deviceOnline === false
        ? 'ESP32 sedang offline; STOP masih dapat dikirim ke broker, tetapi gerak tidak dapat dikonfirmasi.'
        : ctrl.deviceOnline === null || !ctrl.telemetryFresh
          ? 'Menunggu status online dan telemetri terbaru dari ESP32.'
          : ctrl.motorCommandLocked
            ? 'ESP32 mengunci gerak setelah timeout/batas waktu. Tekan STOP untuk menghapus penguncian.'
            : !ctrl.motorFeedbackAvailable || !ctrl.motorLockStateKnown || !ctrl.limitsKnown
              ? 'Menunggu telemetri motor dan limit switch dari ESP32.'
              : 'Kontrol carriage terhubung ke FLORA v2. Gunakan tab Robot Control untuk kontrol servo & Teach/Playback.'

  const activeBars = soilPercent === null ? 0 : Math.ceil((soilPercent / 100) * 5)

  const directionButton = (direction, label, Icon, blocked) => (
    <button
      type="button"
      className={`manual-direction-button ${ctrl.heldDirection === direction ? 'is-held' : ''}`}
      disabled={!ctrl.controllerReady || !ctrl.limitsKnown || blocked}
      onPointerDown={(event) => {
        event.preventDefault()
        try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* Pointer capture fallback */ }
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
      aria-label={`Hold to move ${label.toLowerCase()}`}
    >
      <Icon size={17} /><span>Move {label}</span>
    </button>
  )

  return (
    <div className="page-content page-irrigation">
      <section className="irrigation-hero">
        <div className="irrigation-hero__copy">
          <span className="section-eyebrow"><Droplets size={13} /> WATER MANAGEMENT</span>
          <h2>Water with<br /><em>intention.</em></h2>
          <p>Pantau kelembapan tanah, status pompa relay, koordinat penyiraman, dan kendalikan carriage secara langsung.</p>
          <StatusBadge
            status={ctrl.isFireEmergency ? 'alert' : ctrl.deviceReady ? (pumpActive ? 'watering' : 'healthy') : 'unavailable'}
            label={ctrl.isFireEmergency ? 'Emergency lock active' : ctrl.deviceReady ? (pumpActive ? 'Pump active' : 'Controller ready') : 'Controller waiting'}
          />
        </div>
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
          <div className="soil-reading">
            <strong>{soilPercent !== null ? soilPercent.toFixed(1) : '—'}<small>%</small></strong>
            <StatusBadge
              status={soilValid ? soilStatus.toLowerCase() : 'unavailable'}
              label={soilValid ? soilStatus : 'No reading received'}
            />
          </div>
          <div className="soil-scale" aria-label="Moisture scale">
            {[1, 2, 3, 4, 5].map((bar) => (
              <span key={bar} className={bar <= activeBars ? 'is-filled' : ''} />
            ))}
          </div>
          <div className="soil-scale-labels"><span>Dry</span><span>Balanced</span><span>Wet</span></div>
          <div className="soil-source"><span>Source</span><strong>Soil Moisture Sensor ({activePlant})</strong><small>{soilValid ? `RAW ADC: ${t.soil_raw ?? '—'}` : 'Waiting for a mapped MQTT value'}</small></div>
        </GlassCard>

        <GlassCard className="pump-card">
          <div className="card-heading"><div><span className="section-eyebrow">ACTUATOR</span><h3>Pump status</h3><p>Command and state from the irrigation controller.</p></div><span className="card-heading__icon card-heading__icon--blue"><Power size={19} /></span></div>
          <div className="pump-visual">
            <div className={`pump-visual__ring ${pumpActive ? 'is-active' : ''}`}><Power size={30} /></div>
            <StatusBadge status={ctrl.deviceReady ? (pumpActive ? 'watering' : 'healthy') : 'unavailable'} label={ctrl.deviceReady ? (pumpActive ? 'PUMP ON' : 'STANDBY') : 'Not connected'} />
            <span>Status: {wateringStatus}</span>
          </div>
          <div className="pump-card__footer"><Clock3 size={15} /><span>FSM State</span><strong>{ctrl.telemetryFresh ? (t.fsm_state || 'STATE_IDLE') : '—'}</strong></div>
        </GlassCard>

        <GlassCard className="watering-details-card">
          <div className="card-heading"><div><span className="section-eyebrow">FIELD CONFIGURATION</span><h3>Watering details</h3></div><span className="card-heading__icon"><MapPin size={18} /></span></div>
          <div className="watering-detail-list">{detailItems.map(({ label, value, icon: Icon }) => <div className="watering-detail" key={label}><span className="watering-detail__icon"><Icon size={16} /></span><span><small>{label}</small><strong>{value}</strong></span></div>)}</div>
        </GlassCard>

        <GlassCard className="irrigation-control-card">
          <div className="card-heading"><div><span className="section-eyebrow">CONTROL PANEL</span><h3>Watering controls</h3></div><span className="card-heading__icon"><Power size={17} /></span></div>
          <div className="disabled-control-note"><span>{!ctrl.telemetryFresh ? 'Menunggu telemetri ESP32.' : autoEnabled ? 'Mode otomatis aktif.' : 'Mode manual aktif. Gunakan tombol di bawah untuk menguji pompa atau menyiram tanaman.'}</span></div>
          <div className="manual-watering-cycle">
            <label className="field-label" htmlFor="watering-target">Pilih tanaman untuk siklus manual</label>
            <select
              id="watering-target"
              className="text-input"
              value={selectedPlantIndex}
              disabled={!ctrl.telemetryFresh || wateringCycleActive}
              onChange={(event) => setWateringPlantSelection(Number(event.target.value))}
            >
              {plants.map((plant) => <option key={plant.id} value={plant.id}>Tanaman #{Number(plant.id) + 1}</option>)}
            </select>
            <button
              type="button"
              className="button button-water"
              disabled={!canStartWateringCycle}
              onClick={() => { void ctrl.sendCommand(`WATER_PLANT ${selectedPlantIndex}`, `SIKLUS SIRAM ${selectedPlantIndex + 1}`) }}
            >
              <Droplets size={16} /> Siram tanaman terpilih
            </button>
            <small className="manual-watering-help">{!wateringCalibrated ? 'Kalibrasikan carriage dulu di Robot Control sebelum menjalankan siklus tanaman.' : 'ESP32 mengatur carriage dan pompa, lalu berhenti saat sensor pulih atau batas 5 detik tercapai.'}</small>
          </div>
          <div className="pump-actions">
            <button type="button" className="button button-water" disabled={!canStartManualPump} onClick={() => { void ctrl.sendCommand('PUMP_ON', 'UJI POMPA') }}><Power size={16} /> Uji pompa (5 detik)</button>
            <button type="button" className="button button-water-outline" disabled={mqttStatus !== 'connected'} onClick={() => { void ctrl.sendCommand('PUMP_OFF', 'MATIKAN POMPA') }}><Power size={16} /> Matikan pompa</button>
          </div>
          <div className="disabled-control-note"><span>{canOperatePump ? 'Tombol uji menyalakan relay secara langsung maksimal 5 detik. Status ON/OFF dikonfirmasi lewat telemetri ESP32.' : 'Hubungkan MQTT & pastikan ESP32 online (tanpa darurat api) untuk mengendalikan pompa.'}</span></div>
        </GlassCard>

        <GlassCard className="manual-motor-card">
          <div className="manual-motor-heading">
            <div><span className="section-eyebrow">ACTUATOR SUBSYSTEM</span><h3>Scanner carriage manual control</h3></div>
            <StatusBadge status={controllerTone} label={controllerLabel} />
          </div>
          <p className="manual-motor-description">Tahan tombol arah untuk menggerakkan carriage; lepaskan untuk mengirim STOP. ESP32 menghentikan gerak otomatis bila heartbeat perintah terputus.</p>

          <div className="manual-control-buttons" role="group" aria-label="Scanner carriage motor controls">
            {directionButton('L', 'Left', ArrowLeft, ctrl.limitLeft !== false)}
            <button type="button" className="manual-stop-button" onClick={ctrl.stopMotorNow}>
              <Square size={16} fill="currentColor" /> <span>STOP MOTOR</span>
            </button>
            {directionButton('R', 'Right', ArrowRight, ctrl.limitRight !== false)}
          </div>
          <p className="manual-control-hint">{controlHint}</p>

          <div className="manual-secondary-actions">
            <button type="button" className="manual-capture-button" disabled={!canOperatePump} onClick={() => { void ctrl.sendCommand('CAPTURE', 'CAPTURE PHOTO') }}>
              <Camera size={15} /> Capture Photo
            </button>
            <button type="button" className="button button-glass" disabled={!canOperatePump} onClick={() => { void ctrl.sendCommand('HOME', 'HOME X=0') }}>
              <Home size={15} /> Home (X = 0)
            </button>
            <span><Radio size={13} /> Posisi virtual: <strong>{virtualPosPct}</strong></span>
          </div>

          <div className="manual-motor-readouts">
            <div className="manual-readout"><span>COMMAND DISPATCH</span><strong className={`manual-dispatch manual-dispatch--${ctrl.dispatchState}`}>{dispatchLabel}</strong></div>
            <div className="manual-readout"><span>LAST COMMAND SENT</span><strong>{displayedLastCommand}</strong></div>
            <div className="manual-readout manual-readout--limits"><span>LIMIT SWITCHES</span><strong><i className={`limit-state limit-state--${ctrl.limitLeft === null ? 'unknown' : ctrl.limitLeft ? 'active' : 'inactive'}`}>L: {limitLabel(ctrl.limitLeft)}</i><b>|</b><i className={`limit-state limit-state--${ctrl.limitRight === null ? 'unknown' : ctrl.limitRight ? 'active' : 'inactive'}`}>R: {limitLabel(ctrl.limitRight)}</i></strong></div>
          </div>

          <div className="manual-motor-footnote">
            <span>Motor output: <strong>{ctrl.reportedMotorState}</strong>{t.motor_command_result ? ` · ESP32: ${String(t.motor_command_result).replaceAll('_', ' ')}` : ''}</span>
            <span>{ctrl.dispatchNote}</span>
            <small>Delivered berarti broker menerima perintah, bukan konfirmasi posisi fisik motor. Posisi virtual dihitung dari durasi jalan motor tanpa encoder.</small>
          </div>
        </GlassCard>

        <GlassCard className="watering-history-card">
          <div className="card-heading"><div><span className="section-eyebrow">ACTIVITY LOG</span><h3>Watering history</h3></div><span className="card-heading__icon card-heading__icon--blue"><Waves size={18} /></span></div>
          <EmptyState title="No watering events yet">Riwayat historis permanen membutuhkan layanan database backend; status penyiraman terkini tampil di kartu Pump Status.</EmptyState>
        </GlassCard>
      </div>
    </div>
  )
}
