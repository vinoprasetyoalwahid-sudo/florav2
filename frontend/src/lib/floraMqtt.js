import { useCallback, useEffect, useRef, useState } from 'react'

export function parseMqttObject(message) {
  try {
    const value = JSON.parse(message?.payload)
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

export function parseSignal(value) {
  if (value === true || value === 1) return true
  if (value === false || value === 0) return false
  const label = String(value ?? '').trim().toLowerCase()
  if (['true', '1', 'active', 'on', 'yes'].includes(label)) return true
  if (['false', '0', 'inactive', 'off', 'no'].includes(label)) return false
  return null
}

export function fireSensorSignal(data) {
  if (!data || typeof data !== 'object') return null
  if (Array.isArray(data.fire_channels) && data.fire_channels.length > 0) {
    const channels = data.fire_channels.map(parseSignal)
    if (channels.every((channel) => channel !== null)) return channels.some(Boolean)
  }
  const parseFireValue = (value) => {
    const parsed = parseSignal(value)
    if (parsed !== null) return parsed
    const label = String(value ?? '').trim().toUpperCase()
    if (['DETECTED', 'FIRE', 'ALERT', 'HIGH'].includes(label)) return true
    if (['CLEAR', 'NORMAL', 'SAFE', 'NONE', 'LOW', 'MEDIUM'].includes(label)) return false
    return null
  }
  for (const key of ['fire_detected', 'flame_detected', 'smoke_detected', 'fire_alarm']) {
    if (Object.prototype.hasOwnProperty.call(data, key)) return parseFireValue(data[key])
  }
  for (const key of ['fire_status', 'flame_status', 'fire', 'flame']) {
    if (!Object.prototype.hasOwnProperty.call(data, key)) continue
    if ((key === 'fire' || key === 'flame') && typeof data[key] === 'number') continue
    return parseFireValue(data[key])
  }
  return null
}

export function isFireEmergencyLatched(data) {
  if (!data || typeof data !== 'object') return null
  const explicit = parseSignal(data.fire_emergency_latched)
  if (explicit !== null) return explicit
  if (typeof data.fsm_state === 'string') return data.fsm_state === 'STATE_FIRE_EMERGENCY'
  const sensorActive = fireSensorSignal(data)
  if (data.fire_detected === true && sensorActive === false) return true
  return null
}

export function deviceOnlineFrom(message) {
  if (!message) return null
  let status = message.payload.trim().toLowerCase()
  try {
    const parsed = JSON.parse(message.payload)
    status = String(parsed?.status ?? parsed?.state ?? status).trim().toLowerCase()
  } catch { /* Firmware publishes plain-text online/offline LWT. */ }
  if (['online', 'connected'].includes(status)) return true
  if (['offline', 'disconnected'].includes(status)) return false
  return null
}

export function formatMotorState(value) {
  const state = String(value || '').trim().toUpperCase()
  if (state === 'LEFT') return 'MOVING LEFT'
  if (state === 'RIGHT') return 'MOVING RIGHT'
  if (state === 'STOPPED') return 'STOPPED'
  return 'UNKNOWN'
}

export function findLatestTelemetry(messages, telemetryTopic = 'florav2/telemetry') {
  return messages.find((message) => {
    const data = parseMqttObject(message)
    return data && (
      message.topic === telemetryTopic ||
      message.topic?.includes('telemetry') ||
      'motor_state' in data ||
      'fsm_state' in data ||
      'limit_left' in data
    )
  }) || null
}

export function findLatestVision(messages, visionTopic = 'florav2/vision') {
  return messages.find((message) => {
    const data = parseMqttObject(message)
    return data && (
      message.topic === visionTopic ||
      message.topic?.includes('vision') ||
      'vision_prediction' in data
    )
  }) || null
}

export function findLatestAlert(messages, alertTopic = 'florav2/alert') {
  return messages.find((message) => {
    const data = parseMqttObject(message)
    return data && (
      message.topic === alertTopic ||
      message.topic?.includes('alert') ||
      'alert' in data
    )
  }) || null
}

export function useMqttCommandCenter({
  mqttStatus,
  mqttMessages,
  mqttPublish,
  mqttControlTopic = 'florav2/control',
  mqttDataTopic = 'florav2/telemetry',
  mqttStatusTopic = 'florav2/status',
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
  const telemetryEntry = findLatestTelemetry(mqttMessages, mqttDataTopic)
  const telemetry = telemetryEntry ? parseMqttObject(telemetryEntry) : null
  const telemetryAge = telemetryEntry?.receivedAt ? now - new Date(telemetryEntry.receivedAt).getTime() : Infinity
  const telemetryFresh = Number.isFinite(telemetryAge) && telemetryAge <= 12000

  const reportedMotorState = telemetryFresh ? formatMotorState(telemetry?.motor_state) : 'UNKNOWN'
  const motorFeedbackAvailable = ['MOVING LEFT', 'MOVING RIGHT', 'STOPPED'].includes(reportedMotorState)
  const limitLeft = telemetryFresh ? parseSignal(telemetry?.limit_left) : null
  const limitRight = telemetryFresh ? parseSignal(telemetry?.limit_right) : null
  const limitsKnown = limitLeft !== null && limitRight !== null && telemetryFresh
  const isFireEmergency = telemetryFresh && (
    telemetry?.fire_detected === true ||
    telemetry?.fsm_state === 'STATE_FIRE_EMERGENCY'
  )
  const isErrorState = telemetryFresh && telemetry?.fsm_state === 'STATE_ERROR'
  const deviceReady = mqttStatus === 'connected' && deviceOnline === true && telemetryFresh
  const motorCommandLocked = telemetry?.motor_command_locked === true
  const motorLockStateKnown = telemetry?.motor_command_locked === false
  const controllerReady = deviceReady && motorFeedbackAvailable && motorLockStateKnown && limitsKnown && !isFireEmergency && !isErrorState

  const sendCommand = useCallback(async (code, label = code, updateDispatch = true) => {
    const sequence = updateDispatch ? ++dispatchSequence.current : dispatchSequence.current
    if (updateDispatch) {
      setDispatchState('sending')
      setDispatchNote(`Mengirim ${label} ke broker MQTT.`)
      if (code !== 'C' && code !== 'CAPTURE') setLastCommand(label)
    }
    try {
      await mqttPublish(mqttControlTopic, code, { qos: 1, retain: false })
      if (updateDispatch && sequence === dispatchSequence.current) {
        setDispatchState('delivered')
        setDispatchNote('Broker menerima perintah; status aktual menunggu telemetri ESP32.')
      }
    } catch (error) {
      if (updateDispatch && sequence === dispatchSequence.current) {
        setDispatchState('failed')
        setDispatchNote(error.message || 'Perintah gagal dikirim.')
      } else if (!updateDispatch && sequence === dispatchSequence.current) {
        setDispatchState('failed')
        setDispatchNote(`Heartbeat aktuator gagal dikirim; ESP32 menghentikan gerak saat lease berakhir. ${error.message || ''}`.trim())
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

  return {
    telemetry,
    telemetryFresh,
    deviceOnline,
    deviceReady,
    controllerReady,
    reportedMotorState,
    motorFeedbackAvailable,
    motorCommandLocked,
    motorLockStateKnown,
    limitLeft,
    limitRight,
    limitsKnown,
    isFireEmergency,
    isErrorState,
    dispatchState,
    dispatchNote,
    lastCommand,
    heldDirection,
    sendCommand,
    startHold,
    stopHold,
    stopMotorNow,
  }
}
