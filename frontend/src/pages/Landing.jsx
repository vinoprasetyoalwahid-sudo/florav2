import { lazy, Suspense } from 'react'
import { ArrowRight, Camera, Droplets, Leaf, Radio, RotateCcw, Sprout, Thermometer } from 'lucide-react'

const FloraModel = lazy(() => import('../components/FloraModel.jsx'))

const capabilities = [
  { icon: Thermometer, label: 'SUHU & UDARA', detail: 'DHT22' },
  { icon: Droplets, label: 'KELEMBAPAN TANAH', detail: 'PENYIRAMAN' },
  { icon: Camera, label: 'PEMANTAUAN DAUN', detail: 'ESP32-CAM' },
]

export default function Landing({ onEnter }) {
  return (
    <div className="flora-welcome">
      <div className="welcome-glow welcome-glow--one" aria-hidden="true" />
      <div className="welcome-glow welcome-glow--two" aria-hidden="true" />
      <div className="welcome-grain" aria-hidden="true" />

      <header className="welcome-header">
        <a className="welcome-brand" href="#beranda" aria-label="FLORA — beranda" onClick={(event) => event.preventDefault()}>
          <img src="/flora-landing-logo.png" alt="FLORA — Smart Plant System" />
        </a>

        <nav className="welcome-nav" aria-label="Ringkasan sistem">
          <span>MONITORING TANAMAN</span><i>✳</i>
          <span>OTOMASI AIR</span><i>✳</i>
          <span>ANALISIS VISUAL</span>
        </nav>

        <div className="welcome-version"><span /> PROTOTIPE IoT</div>
      </header>

      <main className="welcome-main" id="beranda">
        <section className="welcome-copy">
          <div className="welcome-eyebrow"><span /> SISTEM TANAMAN CERDAS • BERBASIS IoT</div>
          <h1>Rawat tanaman<br />dengan <em>lebih paham.</em></h1>
          <p className="welcome-description">
            Selamat datang di FLORA. Sensor membaca suhu udara dan kelembapan tanah, sementara kamera membantu memantau kondisi daun. Informasi penyiraman dan kesehatan tanaman hadir dalam satu dashboard agar perawatan terasa lebih terarah.
          </p>

          <div className="welcome-tags" aria-label="Fitur utama FLORA">
            <span><Thermometer size={15} /> Sensor lingkungan</span>
            <span><Droplets size={15} /> Penyiraman otomatis</span>
            <span><Camera size={15} /> Kamera tanaman</span>
          </div>

          <div className="welcome-actions">
            <button type="button" className="welcome-enter" onClick={onEnter}>
              <span>Masuk Dashboard</span><ArrowRight size={19} strokeWidth={1.8} />
            </button>
            <span className="welcome-enter-hint"><Radio size={14} /> Buka ringkasan dan data perangkat</span>
          </div>

          <div className="welcome-caption"><span>01</span><span className="welcome-caption__line" /><span>PERAWATAN TANAMAN, TERHUBUNG</span></div>
        </section>

        <section className="welcome-visual" aria-label="Model interaktif perangkat FLORA">
          <div className="welcome-visual__orbit welcome-visual__orbit--outer" aria-hidden="true" />
          <div className="welcome-visual__orbit welcome-visual__orbit--inner" aria-hidden="true" />
          <div className="welcome-visual__heading"><Sprout size={15} /><span>UNIT PEMANTAU TANAMAN</span></div>
          <div className="welcome-model-shadow" aria-hidden="true" />
          <Suspense fallback={<div className="model-loading" aria-label="Memuat model 3D"><span /></div>}>
            <FloraModel />
          </Suspense>

          <div className="welcome-model-note welcome-model-note--camera"><span className="welcome-model-note__pin" /><span><strong>Kamera pada rel</strong><small>Bergerak di empat zona tanam</small></span></div>
          <div className="welcome-model-note welcome-model-note--sensor"><span className="welcome-model-note__pin" /><span><strong>Sensor dan kendali</strong><small>Suhu • tanah • penyiraman</small></span></div>
          <div className="welcome-model-controls"><RotateCcw size={13} /><span>Geser untuk memutar model</span><span className="welcome-model-controls__keys">↔</span></div>
          <div className="welcome-visual__foot"><span>ESP32</span><b>•</b><span>SENSOR</span><b>•</b><span>KAMERA</span></div>
        </section>
      </main>

      <footer className="welcome-footer">
        <div className="welcome-capabilities">
          {capabilities.map(({ icon: Icon, label, detail }) => (
            <div className="welcome-capability" key={label}>
              <span className="welcome-capability__icon"><Icon size={16} strokeWidth={1.7} /></span>
              <span><small>{label}</small><strong>{detail}</strong></span>
            </div>
          ))}
        </div>
        <div className="welcome-footer-note"><span className="welcome-footer-note__leaf"><Leaf size={16} /></span><span>Kenali kondisi tanaman, susun langkah perawatan berikutnya.</span></div>
        <span className="welcome-footer-index">FLORA <i>·</i> 2026</span>
      </footer>
    </div>
  )
}
