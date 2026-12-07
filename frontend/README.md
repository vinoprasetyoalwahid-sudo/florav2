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

Atur `VITE_FLORA_API_URL` di pengaturan environment hosting ke URL publik backend (tanpa garis miring di akhir). Variabel `VITE_MQTT_HOST`, `VITE_MQTT_WS_PORT`, `VITE_MQTT_WS_PATH`, `VITE_MQTT_IMAGE_TOPIC`, `VITE_MQTT_USERNAME`, dan `VITE_MQTT_PASSWORD` dapat dipakai untuk mengganti broker, topik foto kamera, atau akun. Dashboard berlangganan `florav2/image` dan `florav2/vision` untuk menampilkan foto serta prediksi ESP32-CAM pada halaman AI Vision.

> Semua nilai `VITE_*`, termasuk username dan password, masuk ke kode frontend yang dikirim ke browser dan dapat dilihat pengunjung. Kredensial default hanya untuk demo. Sebelum memakai broker/perangkat sungguhan di website publik, ganti kredensial demo dan gunakan akun MQTT dengan izin topik terbatas; untuk menjaga password tetap rahasia, hubungkan melalui backend yang dilindungi.

Dashboard meminta `GET /health` dan `POST /predict` dari URL API yang dikonfigurasi. Pastikan backend yang dipakai menyediakan kedua endpoint tersebut.

## Aset lanskap

`public/flora-hills.jpg` adalah crop lokal dari [foto Aldrin Brosas](https://unsplash.com/photos/green-trees-and-mountain-under-blue-sky-and-white-clouds-during-daytime-cq-BRra72Io), digunakan berdasarkan [Unsplash License](https://unsplash.com/license). `public/flora-background.jpeg` disediakan untuk latar dashboard.
