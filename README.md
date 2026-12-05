# FLORA Dashboard

Repo ini berisi frontend dashboard FLORA berbasis React dan Vite.

## Deploy

Untuk Vercel, impor repo `vinoprasetyoalwahid-sudo/florav2` dengan pengaturan:

- Root Directory: `frontend`
- Build Command: `npm run build`
- Output Directory: `dist`

Atur `VITE_FLORA_API_URL` ke URL publik backend yang menyediakan `/health` dan `/predict`. Pengaturan MQTT tersedia di `frontend/.env.example`.

Petunjuk lokal dan detail konfigurasi ada di [`frontend/README.md`](frontend/README.md).
