# Panduan Setup & Audit Extension HF Capture (Windows — Chrome & Edge)

Dokumentasi ini merangkum hasil audit teknis **HF Capture** serta langkah konkret untuk memuat, menghubungkan, menguji, dan mendiagnosis extension pada **Windows** dengan **Google Chrome** atau **Microsoft Edge**.

---

## Ringkasan Audit Teknis

| Komponen | Hasil Audit |
| --- | --- |
| **Folder extension** | `extensions/hf-capture` |
| **Manifest** | `extensions/hf-capture/manifest.json` — **Manifest V3** (`manifest_version: 3`, `name: "HF Capture"`, `version: "1.0.0"`) |
| **Background Service Worker** | `background/service-worker.js` (`"type": "module"`) |
| **Popup UI** | `popup/popup.html`, `popup/popup.js`, `popup/popup.css` |
| **Library builder paket** | `lib/packageBuilder.js` (pure JS ES Module tanpa dependensi Chrome API; menghasilkan format `hf-frame-capture-package` v`1.0.0` dengan hash integritas SHA-256) |
| **Content script** | `content/captureExtractor.js` — **tidak** dideklarasikan statis di `manifest.json`; diinjeksi *on-demand* via `chrome.scripting.executeScript` hanya saat pengguna menekan **Capture Active Page** |
| **Permissions** | `activeTab`, `scripting`, `storage` saja (tanpa `host_permissions`, tanpa `<all_urls>`, tanpa `cookies`, `tabs`, atau `webRequest`) |
| **Icons** | Belum dideklarasikan di `manifest.json` (Chrome/Edge menampilkan ikon default — tidak menghalangi fungsi) |
| **Proses build** | **Tidak diperlukan** (tanpa `package.json`, tanpa bundler, murni ES Modules) |
| **Konfigurasi URL/port** | Tidak di-hardcode. URL server diisi pengguna pada popup dan disimpan di `chrome.storage.local` dengan kunci `hfCaptureServerUrl` |

### Status Kesiapan Saat Ini

- **Distribusi ZIP dari panel `Web to Frame` (`Download HF Capture` → `/api/web-to-frame/hf-capture.zip`)**: **Siap digunakan** (dibangun dinamis & reproducible dari `extensions/hf-capture`, versi otomatis mengikuti `manifest.json`, tidak tersedia di Chrome Web Store maupun Edge Add-ons).
- **Capture → Download `.hf-capture.json` → Import manual di HF Frame (`Web to Frame`)**: **Siap digunakan** tanpa proses build dan tanpa perubahan server.
- **Tombol `Check` dan `Upload to Demo` langsung dari popup extension**: **Belum siap bekerja end-to-end pada Chrome/Edge** terhadap server HF Studio saat ini (keterbatasan Stage 23 masih berlaku) karena:
  1. `manifest.json` sengaja tidak meminta `host_permissions` (`<all_urls>` atau origin server tertentu).
  2. Server HF Studio (`apps/server/src/app.js`) tidak mengirim header CORS (`Access-Control-Allow-Origin`) untuk origin `chrome-extension://`.
  3. Endpoint `POST` (`/api/demo/web-to-frame/package-upload` dan `/api/web-to-frame/package`) memberlakukan verifikasi same-origin + CSRF token (`403 CSRF_INVALID`).
  4. Endpoint terautentikasi `/api/web-to-frame/package` ada di `service-worker.js` namun belum dihubungkan ke tombol UI popup.
  5. Meskipun `Upload to Demo` berhasil mengembalikan `previewId`, UI popup saat ini hanya menampilkan teks `Uploaded! Preview ID: ...` dan editor HF Frame belum memiliki alur UI untuk membuka preview berdasarkan `previewId`.

---

## 1. Mendapatkan Extension & Folder yang Harus Dipilih saat *Load unpacked*

### Opsi A (Direkomendasikan): Download ZIP langsung dari panel *Web to Frame*

1. Buka **HF Frame** (proyek terautentikasi atau `/demo/frame`).
2. Buka tab **Web to Frame** di panel kiri.
3. Klik tombol **Download HF Capture**.
4. Browser mengunduh file `hf-capture-v<versi>.zip` (versi dibaca langsung dari `manifest.json`, tanpa login khusus).
5. **Ekstrak** file ZIP tersebut menggunakan Windows File Explorer (*Extract All...*).

Struktur isi ZIP (hanya file runtime, tanpa `node_modules`, `.git`, file test, atau file development):

```text
hf-capture/
├── manifest.json
├── background/
│   └── service-worker.js
├── content/
│   └── captureExtractor.js
├── lib/
│   └── packageBuilder.js
└── popup/
    ├── popup.css
    ├── popup.html
    └── popup.js
```

> **Catatan:** File `README.md` internal repository sengaja tidak disertakan di dalam ZIP agar paket hanya berisi file runtime extension. Anda juga dapat memverifikasi integritas unduhan melalui header HTTP `X-HF-Capture-SHA256` dan `X-HF-Capture-Version`.

Pilih folder hasil ekstraksi yang langsung berisi `manifest.json`:

```text
<lokasi-ekstraksi>\hf-capture
```

### Opsi B: Memuat langsung dari repository (untuk developer)

```text
<lokasi-repo-anda>\extensions\hf-capture
```

Contoh pada Windows:

```text
C:\Users\NamaAnda\Projects\hf-studio\extensions\hf-capture
```

> **Penting:** Pastikan yang dipilih adalah folder `hf-capture` yang langsung berisi file `manifest.json` — **bukan** root repository, **bukan** folder `extensions`, dan **bukan** folder pembungkus luar hasil *Extract All...* jika Windows membuat subfolder ganda.

> **Ketersediaan Toko Extension:** HF Capture **tidak** dipublikasikan di **Chrome Web Store** maupun **Microsoft Edge Add-ons**. Instalasi resmi dilakukan melalui *Load unpacked* di Developer mode.

---

## 2. Mengaktifkan Developer Mode (Windows)

### Google Chrome
1. Buka Google Chrome.
2. Ketik `chrome://extensions` pada bilah alamat, lalu tekan **Enter**.
3. Di pojok kanan atas, aktifkan toggle **Developer mode**.

### Microsoft Edge
1. Buka Microsoft Edge.
2. Ketik `edge://extensions` pada bilah alamat, lalu tekan **Enter**.
3. Di panel kiri (atau kanan atas pada layar sempit), aktifkan toggle **Developer mode**.

---

## 3. Memuat dan Menyematkan (Pin) Extension

1. Setelah Developer mode aktif, klik tombol **Load unpacked**.
2. Pada dialog Windows Explorer, arahkan ke folder `hf-capture` hasil ekstraksi ZIP (Opsi A) atau `...\extensions\hf-capture` (Opsi B), lalu klik **Select Folder**.
3. Pastikan kartu **HF Capture** (versi `1.0.0`, sesuai `manifest.json`) muncul tanpa badge error merah.
4. Klik ikon puzzle **Extensions** di toolbar kanan atas browser.
5. Klik ikon pin di sebelah **HF Capture** agar mudah diakses dari tab mana pun.

---

## 4. Menghubungkan HF Capture dengan HF Studio

### Jalur yang Direkomendasikan (Berfungsi Penuh)

1. Jalankan server HF Studio Anda (misalnya lokal `http://localhost:3000` atau domain self-hosted Anda).
2. Buka tab halaman web yang ingin di-capture (`http://` atau `https://`).
3. Klik ikon **HF Capture** di toolbar browser.
4. Klik **Capture Active Page**.
5. Tinjau ringkasan capture: jumlah `Nodes`, `Assets`, `Iframes`, ukuran JSON, hash `SHA-256`, serta daftar `diagnostics` jika ada aset lintas-origin yang tidak dapat disematkan.
6. Klik **Download `.hf-capture.json`**. File akan disimpan sebagai `<hostname>.hf-capture.json`.
7. Buka **HF Frame** (editor proyek atau mode demo di HF Studio).
8. Pada panel kiri (ikon globe / **Web to Frame** di rail kiri, atau lewat menu **HF Frame → Web to Frame...**), unggah atau jatuhkan file `.hf-capture.json` ke dropzone **Import Capture Package**.
9. Tunggu proses rekonstruksi deterministik menjadi layer HF Frame yang dapat diedit.

### Catatan tentang Kolom URL Server & Tombol `Check` / `Upload to Demo`

Popup menyediakan kolom URL server (`hfCaptureServerUrl`), misalnya `http://localhost:3000`, untuk dua endpoint:

- `GET <serverUrl>/api/web-to-frame/compatibility` (tombol **Check**)
- `POST <serverUrl>/api/demo/web-to-frame/package-upload` (tombol **Upload to Demo**, mengirim `credentials: 'include'` tanpa `X-CSRF-Token`)

Karena kebijakan keamanan default (tanpa `host_permissions`, tanpa header CORS `chrome-extension://`, dan proteksi CSRF same-origin pada server), panggilan langsung dari popup ke server akan ditolak oleh browser atau mengembalikan `403 CSRF_INVALID`. **Ini adalah perilaku yang disengaja untuk menjaga keamanan** — gunakan jalur **Download `.hf-capture.json` → Import di HF Frame** untuk alur produksi saat ini.

---

## 5. Cara Menguji Apakah Extension Berhasil Berjalan

1. Buka halaman web sederhana seperti `https://example.com` (atau server lokal Anda sendiri).
2. Klik ikon **HF Capture** → periksa bahwa URL tab aktif tampil di popup dan tombol **Capture Active Page** tidak nonaktif.
3. Klik **Capture Active Page**.
   - **Berhasil jika:** muncul bagian review dengan angka `Nodes > 0`, `SHA-256: ...`, dan status `Capture ready. Download .hf-capture.json or upload.`
4. Klik **Download `.hf-capture.json`** dan pastikan file JSON terunduh di folder `Downloads`.
5. Buka editor **HF Frame** → tab **Web to Frame** → pilih file `<hostname>.hf-capture.json` tersebut.
   - **Berhasil jika:** paket tervalidasi tanpa error integritas/schema dan layer muncul di canvas HF Frame.

### Batasan Teknis Paket Capture

- Maksimum **600** node DOM per viewport, kedalaman maksimum **24**
- Maksimum **40** gambar embedded (maks **2 MiB** per gambar)
- Maksimum **16** font embedded (maks **2 MiB** per font)
- Maksimum **12 MiB** gabungan biner & **15 MiB** total payload JSON
- Gambar lintas-origin tanpa header CORS dicatat di `diagnostics` dan tidak di-embed

---

## 6. Cara Melihat dan Memahami Error

### Melihat Log Error Extension
1. **Error manifest / runtime extension:** buka `chrome://extensions` (atau `edge://extensions`), lalu klik tombol **Errors** pada kartu **HF Capture** jika muncul.
2. **Console Service Worker:** pada kartu **HF Capture**, klik tautan **Inspect views: service worker** (Chrome) atau **service worker** (Edge), lalu buka tab **Console** dan **Network**.
3. **Console Popup:** klik ikon **HF Capture** hingga popup terbuka → klik kanan area kosong di dalam popup → pilih **Inspect** → buka tab **Console**.

### Arti Error Umum & Solusinya

| Pesan / Gejala | Penyebab | Solusi |
| --- | --- | --- |
| Tombol **Capture Active Page** nonaktif / `Unavailable (protected or empty tab)` | Tab aktif adalah halaman terproteksi browser (`chrome://`, `edge://`, `brave://`, `about:`, `file://`, `chrome-extension://`). | Pindah ke halaman `http://` atau `https://` biasa sebelum menekan capture. |
| `Could not reach the HF Studio server...` saat klik **Check** | URL/port server salah, server belum berjalan, atau browser memblokir fetch lintas-origin dari `chrome-extension://` karena tanpa `host_permissions` / header CORS. | Pastikan server berjalan di browser biasa. Untuk mengimpor hasil capture, gunakan **Download `.hf-capture.json`**. |
| `403 CSRF_INVALID` saat klik **Upload to Demo** | Server mewajibkan token CSRF same-origin pada request `POST`. | Gunakan **Download `.hf-capture.json`**, lalu import manual di **HF Frame → Web to Frame**. |
| `401 Unauthorized` saat upload ke endpoint terautentikasi | Belum login ke HF Studio pada sesi browser yang sama. | Login ke HF Studio terlebih dahulu atau gunakan alur download `.hf-capture.json`. |
| Gambar hilang / muncul pesan di `diagnostics` | Gambar berasal dari domain berbeda tanpa header CORS sehingga browser tidak mengizinkan `canvas`/fetch membaca piksel/bita gambar. | Perilaku normal sesuai keamanan browser. Aset dapat diimpor ulang secara manual di HF Frame. |
| `Manifest file is missing or unreadable` saat Load unpacked | Salah memilih folder (misalnya memilih root repo atau `extensions/` alih-alih `extensions/hf-capture/`). | Ulangi **Load unpacked** dan pilih subfolder `extensions\hf-capture`. |
| Perubahan file extension tidak langsung terlihat | Chrome/Edge menyimpan cache service worker & modul extension. | Klik tombol **Reload** (ikon panah melingkar) pada kartu **HF Capture** di `chrome://extensions` atau `edge://extensions`. |
