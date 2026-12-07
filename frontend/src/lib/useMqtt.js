import { useCallback, useEffect, useRef, useState } from 'react'

export default function useMqtt({ host, port, path, imageTopic = 'florav2/image', visionTopic = 'florav2/vision' }) {
  const clientRef = useRef(null)
  const attemptRef = useRef(0)
  const imageUrlRef = useRef(null)
  const [status, setStatus] = useState('disconnected')
  const [error, setError] = useState('')
  const [messages, setMessages] = useState([])
  const [subscribedTopics, setSubscribedTopics] = useState([])

  const disconnect = useCallback(() => {
    attemptRef.current += 1
    const client = clientRef.current
    clientRef.current = null
    if (client) client.end(true)
    setStatus('disconnected')
    setError('')
    setSubscribedTopics([])
  }, [])

  const connect = useCallback(async ({ username, password, topics }) => {
    attemptRef.current += 1
    const attempt = attemptRef.current
    const previous = clientRef.current
    clientRef.current = null
    if (previous) previous.end(true)
    if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current)
    imageUrlRef.current = null
    setError('')
    setMessages([])
    setStatus('connecting')

    const cleanTopics = [...new Set(topics.map((topic) => topic.trim()).filter(Boolean))]
    const cleanPath = path.startsWith('/') ? path : `/${path}`
    const url = `wss://${host}:${port}${cleanPath}`
    const randomId = globalThis.crypto?.randomUUID?.().replaceAll('-', '').slice(0, 12)
      || Math.random().toString(16).slice(2, 14)
    let client
    try {
      const mqttModule = await import('mqtt')
      if (attemptRef.current !== attempt) return
      const mqtt = mqttModule.default || mqttModule
      client = mqtt.connect(url, {
        clientId: `flora-web-${randomId}`,
        username,
        password,
        clean: true,
        connectTimeout: 10000,
        keepalive: 30,
        reconnectPeriod: 5000,
        resubscribe: true,
      })
      clientRef.current = client
    } catch (connectionError) {
      if (attemptRef.current === attempt) {
        setError(connectionError.message || 'MQTT client could not be loaded.')
        setStatus('error')
      }
      return
    }

    client.on('connect', () => {
      if (clientRef.current !== client) return
      setStatus('connected')
      setError('')
      setSubscribedTopics(cleanTopics)
      if (cleanTopics.length > 0) {
        client.subscribe(cleanTopics, { qos: 0 }, (subscribeError) => {
          if (clientRef.current === client && subscribeError) {
            setError(`Gagal subscribe: ${subscribeError.message}`)
          }
        })
      }
    })

    client.on('reconnect', () => {
      if (clientRef.current === client) setStatus('connecting')
    })
    client.on('offline', () => {
      if (clientRef.current === client) setStatus('offline')
    })
    client.on('close', () => {
      if (clientRef.current === client) setStatus('offline')
    })
    client.on('error', (connectionError) => {
      if (clientRef.current !== client) return
      setError(connectionError.message || 'Koneksi MQTT gagal.')
      if (!client.connected) setStatus('error')
    })
    client.on('message', (topic, payload) => {
      if (clientRef.current !== client) return
      const receivedAt = new Date().toISOString()
      if (topic === imageTopic) {
        const imageUrl = URL.createObjectURL(new Blob([payload], { type: 'image/jpeg' }))
        if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current)
        imageUrlRef.current = imageUrl
        const imageMessage = {
          topic,
          payload: `JPEG diterima (${payload.byteLength ?? payload.length ?? 0} byte)`,
          imageUrl,
          receivedAt,
        }
        setMessages((previous) => [imageMessage, ...previous.filter((message) => message.topic !== imageTopic && message.topic !== visionTopic)].slice(0, 50))
        return
      }
      let text
      try {
        text = new TextDecoder().decode(payload)
      } catch {
        text = String(payload)
      }
      const message = { topic, payload: text, receivedAt }
      setMessages((previous) => [message, ...previous].slice(0, 50))
    })
  }, [host, imageTopic, path, port, visionTopic])

  const publish = useCallback((topic, payload, { qos = 1, retain = false } = {}) => new Promise((resolve, reject) => {
    const client = clientRef.current
    if (!client || !client.connected) {
      reject(new Error('MQTT belum terhubung.'))
      return
    }

    client.publish(topic, String(payload), { qos, retain }, (publishError) => {
      if (clientRef.current !== client) {
        reject(new Error('Koneksi MQTT berubah sebelum perintah dikirim.'))
      } else if (publishError) {
        reject(publishError)
      } else {
        resolve({ delivered: true })
      }
    })
  }), [])

  useEffect(() => () => {
    attemptRef.current += 1
    const client = clientRef.current
    clientRef.current = null
    if (client) client.end(true)
    if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current)
    imageUrlRef.current = null
  }, [])

  return { status, error, messages, subscribedTopics, connect, disconnect, publish }
}
