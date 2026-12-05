# FLORA Dashboard

Frontend FLORA berbasis React dan Vite. Dashboard mencakup status API dan MQTT, klasifikasi gambar daun, monitoring, irigasi, histori, dan pengaturan.

## Menjalankan lokal

```bash
npm install
npm run dev
```

Salin `.env.example` ke `.env` bila perlu mengubah URL API atau endpoint MQTT. File `.env` dan `.env.local` diabaikan oleh Git.

## Deploy frontend

Untuk Vercel, impor repo `vinoprasetyoalwahid-sudo/florav2`, lalu atur:

- Root Directory: `frontend`
- Build Command: `npm run build`
- Output Directory: `dist`

Atur `VITE_FLORA_API_URL` di pengaturan environment hosting ke URL publik backend (tanpa garis miring di akhir). Variabel `VITE_MQTT_HOST`, `VITE_MQTT_WS_PORT`, dan `VITE_MQTT_WS_PATH` dapat dipakai untuk mengganti broker. URL API juga bisa diubah dari halaman **System Settings** dan disimpan di browser.

> Nilai `VITE_*` masuk ke kode frontend yang dikirim ke browser. Jangan masukkan password atau credential rahasia ke environment frontend. Jika MQTT memerlukan login, gunakan akun broker dengan izin terbatas dan topik yang sesuai.

Dashboard meminta `GET /health` dan `POST /predict` dari URL API yang dikonfigurasi. Pastikan backend yang dipakai menyediakan kedua endpoint tersebut.

## Aset lanskap

`public/flora-hills.jpg` adalah crop lokal dari [foto Aldrin Brosas](https://unsplash.com/photos/green-trees-and-mountain-under-blue-sky-and-white-clouds-during-daytime-cq-BRra72Io), digunakan berdasarkan [Unsplash License](https://unsplash.com/license). `public/flora-background.jpeg` disediakan untuk latar dashboard.
