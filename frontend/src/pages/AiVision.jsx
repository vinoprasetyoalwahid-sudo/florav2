import { useEffect, useState } from 'react'
import { ArrowRight, Camera, CheckCircle2, ImageUp, Leaf, LoaderCircle, ScanSearch, Sparkles } from 'lucide-react'
import GlassCard from '../components/GlassCard.jsx'
import StatusBadge from '../components/StatusBadge.jsx'
import { classifyPlantImage } from '../lib/floraApi.js'
import { findLatestVision, parseMqttObject } from '../lib/floraMqtt.js'
import { saveVisionHistory } from '../lib/visionHistory.js'

const categoryStyles = {
  Healthy: 'healthy',
  Powdery: 'powdery',
  Rust: 'rust',
}

function formatPrediction(value) {
  if (!value) return '—'
  return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase()
}

function clampPercent(value) {
  const number = Number(value)
  return Number.isFinite(number) ? Math.max(0, Math.min(100, number)) : 0
}

export default function AiVision({
  apiUrl,
  apiStatus,
  mqttStatus = 'disconnected',
  mqttMessages = [],
  mqttImageTopic = 'florav2/image',
  mqttVisionTopic = 'florav2/vision',
}) {
  const [file, setFile] = useState(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const [historyNotice, setHistoryNotice] = useState('')

  useEffect(() => {
    if (!file) { setPreviewUrl(''); return undefined }
    const url = URL.createObjectURL(file)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  function setImage(selected) {
    setResult(null)
    setError('')
    setHistoryNotice('')
    if (selected && !selected.type.startsWith('image/')) {
      setFile(null)
      setError('Pilih file gambar yang didukung.')
      return
    }
    setFile(selected || null)
  }

  function onDrop(event) {
    event.preventDefault()
    setDragActive(false)
    setImage(event.dataTransfer.files?.[0])
  }

  async function runPrediction(event) {
    event.preventDefault()
    if (!file) return
    setLoading(true)
    setError('')
    setHistoryNotice('')
    setResult(null)
    try {
      const response = await classifyPlantImage(file, apiUrl)
      setResult(response)
      const rawProbabilities = response.probabilities || {
        Healthy: response.healthy,
        Powdery: response.powdery,
        Rust: response.rust,
      }
      const probabilities = Object.fromEntries(
        Object.entries(rawProbabilities).filter(([, value]) => Number.isFinite(Number(value))),
      )
      const confidence = Number(response.confidence)
      try {
        saveVisionHistory({
          fileName: file.name,
          prediction: formatPrediction(response.prediction),
          confidence: Number.isFinite(confidence) ? confidence : null,
          probabilities,
        })
      } catch {
        setHistoryNotice('Hasil berhasil dianalisis, tetapi penyimpanan riwayat lokal tidak tersedia di browser ini.')
      }
    } catch (requestError) {
      setError(requestError.message || 'Inferensi gambar gagal.')
    } finally {
      setLoading(false)
    }
  }

  const probabilities = result?.probabilities || (result ? {
    Healthy: result.healthy,
    Powdery: result.powdery,
    Rust: result.rust,
  } : null)
  const predictionTone = categoryStyles[result?.prediction] || 'healthy'
  const cameraImage = mqttMessages.find((message) => message.topic === mqttImageTopic && message.imageUrl)
  const cameraVisionEntry = findLatestVision(mqttMessages, mqttVisionTopic)
  const cameraVision = cameraVisionEntry ? parseMqttObject(cameraVisionEntry) : null
  const cameraPrediction = cameraVision?.prediction || cameraVision?.vision_prediction
  const cameraConfidenceValue = cameraVision?.confidence ?? cameraVision?.vision_confidence
  const cameraConfidence = cameraConfidenceValue === undefined || cameraConfidenceValue === null
    ? null
    : Number(cameraConfidenceValue)
  const cameraScan = cameraVision?.scan ?? cameraVision?.vision_scan

  return (
    <div className="page-content page-vision">
      <section className="vision-hero">
        <div className="vision-hero__copy"><span className="section-eyebrow"><Sparkles size={13} /> MODEL-ASSISTED ANALYSIS</span><h2>Look closer.<br /><em>Grow wiser.</em></h2><p>Analyze a leaf image using the FLORA vision model and view its confidence breakdown.</p></div>
        <div className="vision-hero__status"><span className="vision-hero__leaf"><Leaf size={23} /></span><StatusBadge status={apiStatus} label={apiStatus === 'online' ? 'AI model available' : apiStatus === 'loading' ? 'Checking model' : 'Model offline'} /><span>Leaf-condition classifier</span></div>
      </section>

      <GlassCard className="camera-stream-card">
        <div className="card-heading">
          <div><span className="section-eyebrow">LIVE ESP32-CAM</span><h3>Foto terbaru dari kamera</h3><p>Foto dan hasil AI muncul otomatis setelah ESP32 mengirimkannya lewat MQTT.</p></div>
          <StatusBadge
            status={mqttStatus === 'connected' ? (cameraImage ? 'online' : 'connected') : mqttStatus}
            label={cameraImage ? 'Foto diterima' : mqttStatus === 'connected' ? 'Menunggu foto' : 'MQTT terputus'}
          />
        </div>
        <div className="camera-stream-layout">
          <div className="camera-stream-frame">
            {cameraImage
              ? <img src={cameraImage.imageUrl} alt="Foto terbaru dari ESP32-CAM" />
              : <div className="camera-stream-empty"><Camera size={25} /><span>Belum ada foto kamera pada sesi ini</span><small>Buka Robot Control dan tekan Capture Photo.</small></div>}
          </div>
          <div className="camera-stream-details">
            <span className="section-eyebrow">HASIL PEMINDAIAN TERAKHIR</span>
            <strong>{cameraPrediction || 'Menunggu hasil AI'}</strong>
            <span>{cameraConfidence !== null && Number.isFinite(cameraConfidence) ? `Confidence ${cameraConfidence.toFixed(2)}%` : 'Confidence belum tersedia'}</span>
            {cameraScan !== undefined && cameraScan !== null && <small>Scan #{cameraScan}</small>}
            {cameraImage?.receivedAt && <small>Foto diterima {new Date(cameraImage.receivedAt).toLocaleString('id-ID')}</small>}
            {!cameraPrediction && cameraImage && <small>Foto sudah diterima. Hasil AI bisa menyusul atau tidak tersedia jika Railway gagal diakses.</small>}
          </div>
        </div>
      </GlassCard>

      <div className="vision-layout">
        <GlassCard className="image-analysis-card">
          <div className="card-heading"><div><span className="section-eyebrow">01 / SELECT IMAGE</span><h3>Upload a leaf photo</h3><p>Choose a clear image of the leaf to analyze.</p></div><span className="card-heading__icon"><Camera size={19} /></span></div>
          <form onSubmit={runPrediction}>
            <label
              className={`drop-zone ${dragActive ? 'drop-zone--active' : ''} ${previewUrl ? 'drop-zone--with-image' : ''}`}
              htmlFor="plant-image"
              onDragOver={(event) => { event.preventDefault(); setDragActive(true) }}
              onDragLeave={() => setDragActive(false)}
              onDrop={onDrop}
            >
              {previewUrl ? <>
                <img src={previewUrl} alt="Pratinjau gambar daun yang dipilih" />
                <span className="drop-zone__change">Choose a different image</span>
              </> : <>
                <span className="drop-zone__icon"><ImageUp size={24} /></span>
                <strong>Drop your image here</strong>
                <span>or <u>browse files</u> · JPG, PNG, WEBP</span>
              </>}
            </label>
            <input id="plant-image" className="visually-hidden" type="file" accept="image/*" onChange={(event) => setImage(event.target.files?.[0])} />
            {file && <div className="selected-file"><span><Leaf size={15} /> {file.name}</span><small>{(file.size / 1024).toFixed(0)} KB</small></div>}
            <button className="button button-analyze" type="submit" disabled={!file || loading || apiStatus !== 'online'}>
              {loading ? <LoaderCircle size={17} className="spin" /> : <ScanSearch size={17} />}
              {loading ? 'Analyzing image…' : 'Analyze leaf'}
              {!loading && <ArrowRight size={16} className="button-analyze__arrow" />}
            </button>
            {apiStatus !== 'online' && <p className="inline-hint">Backend needs to be online before analysis can run.</p>}
            {error && <div className="inline-error" role="alert">{error}</div>}
            {historyNotice && <p className="inline-hint" role="status">{historyNotice}</p>}
          </form>
          <div className="image-privacy-note"><CheckCircle2 size={14} /><span>Image is sent to the configured FLORA API for prediction. Only its result details are saved in this browser's local history.</span></div>
        </GlassCard>

        <GlassCard className={`analysis-result-card ${result ? `analysis-result-card--${predictionTone}` : ''}`} aria-live="polite">
          <div className="card-heading"><div><span className="section-eyebrow">02 / ANALYSIS RESULT</span><h3>Leaf condition</h3><p>Prediction returned by the connected API.</p></div><span className="card-heading__icon"><Sparkles size={18} /></span></div>
          {result ? <div className="analysis-result">
            <div className={`prediction-mark prediction-mark--${predictionTone}`}><Leaf size={24} /></div>
            <span className="result-kicker">PREDICTED CLASS</span>
            <strong className={`prediction-name prediction-name--${predictionTone}`}>{formatPrediction(result.prediction)}</strong>
            <div className="confidence-display"><span>Confidence score</span><strong>{Number(result.confidence).toFixed(2)}<small>%</small></strong></div>
            <div className="probability-heading"><span>Probability distribution</span><span>MODEL OUTPUT</span></div>
            <div className="probability-list">
              {Object.entries(probabilities || {}).map(([label, value]) => <div className="probability-item" key={label}>
                <div className="probability-item__label"><span>{label}</span><strong>{Number(value).toFixed(2)}%</strong></div>
                <div className="probability-track"><span className={`probability-track__fill probability-track__fill--${categoryStyles[label] || 'healthy'}`} style={{ width: `${clampPercent(value)}%` }} /></div>
              </div>)}
            </div>
          </div> : <div className="analysis-result-empty">
            <span className="result-orbit"><Leaf size={29} /><i /><i /><i /></span>
            <strong>{loading ? 'Reading leaf details…' : 'Your result will appear here'}</strong>
            <span>{loading ? 'The model is analyzing the image.' : 'Upload an image, then run the analysis.'}</span>
          </div>}
        </GlassCard>
      </div>

      <div className="supported-classes"><span>Supported classes</span><div><span className="class-pill class-pill--healthy">Healthy</span><span className="class-pill class-pill--powdery">Powdery</span><span className="class-pill class-pill--rust">Rust</span></div><small>This model classifies leaf conditions; it does not detect fire or smoke.</small></div>
    </div>
  )
}
