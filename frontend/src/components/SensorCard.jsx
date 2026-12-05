import { useEffect, useRef, useState } from 'react'
import { Droplets, Flame, Sprout, Sun, Thermometer, Wind } from 'lucide-react'
import StatusBadge from './StatusBadge.jsx'

const iconByKind = {
  temperature: Thermometer,
  humidity: Droplets,
  soil: Sprout,
  fire: Flame,
  wind: Wind,
}

const artByKind = {
  temperature: Sun,
  humidity: Droplets,
  soil: Sprout,
  fire: Flame,
  wind: Wind,
}

function SensorArtwork({ kind, detected }) {
  const Icon = artByKind[kind] || Sprout
  return (
    <div className={`sensor-art sensor-art--${kind} ${detected && kind === 'fire' ? 'sensor-art--alert' : ''}`} aria-hidden="true">
      <span className="sensor-art__halo" />
      <Icon size={35} strokeWidth={1.55} />
      {kind === 'soil' && <span className="sensor-art__ground" />}
      <i className="sensor-art__spark sensor-art__spark--one" />
      <i className="sensor-art__spark sensor-art__spark--two" />
      <i className="sensor-art__spark sensor-art__spark--three" />
    </div>
  )
}

function SensorVisual({ kind, value, detected }) {
  const previous = useRef(value)
  const [trend, setTrend] = useState('steady')
  const isLive = typeof value === 'number' && Number.isFinite(value)
  const Icon = iconByKind[kind] || Sprout

  useEffect(() => {
    if (isLive && typeof previous.current === 'number' && value !== previous.current) {
      setTrend(value > previous.current ? 'rising' : 'falling')
      const timer = window.setTimeout(() => setTrend('steady'), 850)
      previous.current = value
      return () => window.clearTimeout(timer)
    }
    previous.current = value
    return undefined
  }, [isLive, value])

  const rawLevel = kind === 'temperature' ? (value + 5) / 50 : value / 100
  const level = isLive ? Math.max(0, Math.min(1, rawLevel)) : 0
  const classes = [
    'sensor-visual',
    `sensor-visual--${kind}`,
    isLive ? 'sensor-visual--live' : '',
    trend !== 'steady' && kind === 'temperature' ? `sensor-visual--${trend}` : '',
    detected && kind === 'fire' ? 'sensor-visual--alert' : '',
  ].filter(Boolean).join(' ')

  return (
    <div className={classes} style={{ '--sensor-level': level, '--sprout-scale': isLive ? Math.max(.88, Math.min(1.12, .88 + level * .24)) : 1 }} aria-hidden="true">
      <span className="sensor-visual__halo" />
      <Icon size={26} strokeWidth={1.8} />
      {kind === 'humidity' && isLive && <span className="sensor-visual__sparkle">✦</span>}
      {kind === 'soil' && isLive && <span className="sensor-visual__growth" />}
      {kind === 'temperature' && isLive && <span className="sensor-visual__temperature-fill" />}
    </div>
  )
}

export default function SensorCard({
  kind, title, sensor, value = null, unit = '', condition = 'Belum tersedia', status = 'unavailable',
  updatedAt = '', detail = '', detected = false,
}) {
  const available = value !== null && value !== undefined && value !== ''
  const formattedValue = typeof value === 'number' ? Number(value).toLocaleString('id-ID', { maximumFractionDigits: 1 }) : value

  return (
    <article className={`sensor-card sensor-card--${kind}`}>
      <SensorArtwork kind={kind} detected={detected} />
      <div className="sensor-card__top">
        <SensorVisual kind={kind} value={typeof value === 'number' ? value : null} detected={detected} />
        <span className="sensor-card__sensor">{sensor}</span>
      </div>
      <p className="sensor-card__title">{title}</p>
      <div className={`sensor-card__value ${available ? '' : 'is-empty'}`}>
        {available ? <>{formattedValue}<span>{unit}</span></> : <span className="sensor-card__dash">—</span>}
      </div>
      <div className="sensor-card__bottom">
        <StatusBadge status={status} label={condition} />
        <span className="sensor-card__updated">{updatedAt || 'Belum ada pembaruan'}</span>
      </div>
      {detail && <p className="sensor-card__detail">{detail}</p>}
    </article>
  )
}
