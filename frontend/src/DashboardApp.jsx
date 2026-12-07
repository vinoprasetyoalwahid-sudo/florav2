import { useCallback, useEffect, useState } from 'react'
import Sidebar from './components/Sidebar.jsx'
import TopBar from './components/TopBar.jsx'
import { checkFloraApi, getSavedApiUrl, saveApiUrl } from './lib/floraApi.js'
import Overview from './pages/Overview.jsx'
import PlantMonitoring from './pages/PlantMonitoring.jsx'
import AiVision from './pages/AiVision.jsx'
import Irrigation from './pages/Irrigation.jsx'
import RobotControl from './pages/RobotControl.jsx'
import History from './pages/History.jsx'
import Settings from './pages/Settings.jsx'
import useMqtt from './lib/useMqtt.js'

const mqttDataTopic = import.meta.env.VITE_MQTT_DATA_TOPIC || 'florav2/telemetry'
const mqttStatusTopic = import.meta.env.VITE_MQTT_STATUS_TOPIC || 'florav2/status'
const mqttVisionTopic = import.meta.env.VITE_MQTT_VISION_TOPIC || 'florav2/vision'
const mqttAlertTopic = import.meta.env.VITE_MQTT_ALERT_TOPIC || 'florav2/alert'
const mqttImageTopic = import.meta.env.VITE_MQTT_IMAGE_TOPIC || 'florav2/image'
const mqttControlTopic = import.meta.env.VITE_MQTT_CONTROL_TOPIC || 'florav2/control'
const configuredMqttTopics = import.meta.env.VITE_MQTT_TOPICS || [
  mqttDataTopic,
  mqttStatusTopic,
  mqttVisionTopic,
  mqttAlertTopic,
].join('\n')
const defaultMqttTopics = [...new Set([...configuredMqttTopics.split(/[\n,]+/), mqttImageTopic, mqttVisionTopic]
  .map((topic) => topic.trim())
  .filter(Boolean))].join('\n')

function currentTime() {
  return new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date())
}

export default function DashboardApp({ onBackToLanding }) {
  const [activePage, setActivePage] = useState('overview')
  const [apiUrl, setApiUrl] = useState(getSavedApiUrl)
  const [apiStatus, setApiStatus] = useState('unknown')
  const [modelHealth, setModelHealth] = useState(null)
  const [checkedAt, setCheckedAt] = useState('')
  const [apiError, setApiError] = useState('')
  const [mqttUsername, setMqttUsername] = useState(import.meta.env.VITE_MQTT_USERNAME || 'flora123')
  const [mqttPassword, setMqttPassword] = useState(import.meta.env.VITE_MQTT_PASSWORD || 'flora123')
  const [mqttTopics, setMqttTopics] = useState(defaultMqttTopics)
  const mqttBroker = {
    host: import.meta.env.VITE_MQTT_HOST || 'y5901918.ala.asia-southeast1.emqxsl.com',
    port: import.meta.env.VITE_MQTT_WS_PORT || '8084',
    path: import.meta.env.VITE_MQTT_WS_PATH || '/mqtt',
  }
  const mqtt = useMqtt({ ...mqttBroker, imageTopic: mqttImageTopic, visionTopic: mqttVisionTopic })

  const refreshApi = useCallback(async (url = apiUrl) => {
    setApiStatus('loading')
    setApiError('')
    try {
      const health = await checkFloraApi(url)
      setModelHealth(health)
      setApiStatus('online')
    } catch (error) {
      setModelHealth(null)
      setApiError(error.message)
      setApiStatus('offline')
    } finally {
      setCheckedAt(currentTime())
    }
  }, [apiUrl])

  useEffect(() => { refreshApi() }, [refreshApi])

  useEffect(() => {
    if (!mqttUsername || !mqttPassword) return
    mqtt.connect({ username: mqttUsername, password: mqttPassword, topics: defaultMqttTopics.split(/[\n,]+/) })
  }, [mqtt.connect])

  function handleSaveApiUrl(value) {
    const saved = saveApiUrl(value)
    setApiUrl(saved)
  }

  function handleConnectMqtt() {
    mqtt.connect({
      username: mqttUsername,
      password: mqttPassword,
      topics: [...mqttTopics.split(/[\n,]+/), mqttImageTopic, mqttVisionTopic],
    })
  }

  const pages = {
    overview: <Overview apiStatus={apiStatus} modelHealth={modelHealth} mqttStatus={mqtt.status} messages={mqtt.messages} onNavigate={setActivePage} />,
    plants: <PlantMonitoring messages={mqtt.messages} mqttStatus={mqtt.status} />,
    vision: <AiVision
      apiUrl={apiUrl}
      apiStatus={apiStatus}
      mqttStatus={mqtt.status}
      mqttMessages={mqtt.messages}
      mqttImageTopic={mqttImageTopic}
      mqttVisionTopic={mqttVisionTopic}
    />,
    irrigation: <Irrigation
      mqttStatus={mqtt.status}
      mqttMessages={mqtt.messages}
      mqttPublish={mqtt.publish}
      mqttControlTopic={mqttControlTopic}
      mqttDataTopic={mqttDataTopic}
      mqttStatusTopic={mqttStatusTopic}
    />,
    control: <RobotControl
      mqttStatus={mqtt.status}
      mqttMessages={mqtt.messages}
      mqttPublish={mqtt.publish}
      mqttControlTopic={mqttControlTopic}
      mqttDataTopic={mqttDataTopic}
      mqttStatusTopic={mqttStatusTopic}
      mqttVisionTopic={mqttVisionTopic}
      mqttAlertTopic={mqttAlertTopic}
    />,
    history: <History />,
    settings: <Settings
      apiUrl={apiUrl}
      onSave={handleSaveApiUrl}
      onRefresh={() => refreshApi()}
      apiStatus={apiStatus}
      mqttBroker={mqttBroker}
      mqttStatus={mqtt.status}
      mqttError={mqtt.error}
      mqttUsername={mqttUsername}
      setMqttUsername={setMqttUsername}
      mqttPassword={mqttPassword}
      setMqttPassword={setMqttPassword}
      mqttTopics={mqttTopics}
      setMqttTopics={setMqttTopics}
      mqttSubscribedTopics={mqtt.subscribedTopics}
      onConnectMqtt={handleConnectMqtt}
      onDisconnectMqtt={mqtt.disconnect}
    />,
  }

  return (
    <div className="app-shell min-h-screen bg-flora-canvas">
      <Sidebar
        activePage={activePage}
        onNavigate={setActivePage}
        onBackToLanding={onBackToLanding}
        apiStatus={apiStatus}
        mqttStatus={mqtt.status}
      />
      <main className="main-area">
        <TopBar activePage={activePage} apiStatus={apiStatus} mqttStatus={mqtt.status} checkedAt={checkedAt} onRefresh={() => refreshApi()} />
        {apiError && <div className="global-error" role="status">Pemeriksaan backend gagal: {apiError}</div>}
        <div className="page-transition" key={activePage}>{pages[activePage]}</div>
      </main>
    </div>
  )
}
