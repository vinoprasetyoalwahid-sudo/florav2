import { lazy, Suspense, useState } from 'react'
import Landing from './pages/Landing.jsx'

const DashboardApp = lazy(() => import('./DashboardApp.jsx'))

export default function App() {
  const [entered, setEntered] = useState(false)

  return entered
    ? (
      <Suspense fallback={<div className="dashboard-loading" role="status">Membuka dashboard FLORA…</div>}>
        <DashboardApp onBackToLanding={() => setEntered(false)} />
      </Suspense>
    )
    : <Landing onEnter={() => setEntered(true)} />
}
