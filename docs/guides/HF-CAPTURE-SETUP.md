# Panduan HF Capture & Penggunaan Web to Frame

![Logo resmi HF Studio — digunakan sebagai identitas visual HF Capture](../../public/assets/hf-studio-logo.png)

Panduan ini menjelaskan cara memasang extension **HF Capture** di **Google Chrome** atau **Microsoft Edge** (Windows), cara melakukan capture website (mode **Desktop** dan **Mobile**), serta cara menggunakan **Web to Frame** dan **Import Preview** di **HF Frame**. **HF Capture** tetap menggunakan namanya sebagai extension pendukung Web to Frame, dengan logo resmi **HF Studio**.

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
| **Icons** | Dideklarasikan di `manifest.json` (`icons` & `action.default_icon`) dari logo resmi **HF Studio**: `assets/icon-16.png`, `icon-32.png`, `icon-48.png`, `icon-128.png` |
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
├── assets/
│   ├── icon-16.png
│   ├── icon-32.png
│   ├── icon-48.png
│   └── icon-128.png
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

## 4. Melakukan Capture Website (Desktop & Mobile)

### Langkah Capture & Menghubungkan dengan HF Studio

1. Jalankan server HF Studio Anda (misalnya lokal `http://localhost:3000` atau domain self-hosted Anda).
2. Buka tab halaman web yang ingin di-capture (`http://` atau `https://`).
3. Klik ikon **HF Capture** di toolbar browser. Popup akan menampilkan alamat tab aktif dan **ukuran viewport aktual** browser saat itu (lebar × tinggi dan DPR).
4. Pada bagian **Capture Mode**, pilih **Desktop** atau **Mobile**:
   - **Desktop:** gunakan jendela browser berukuran desktop normal.
   - **Mobile:** HF Capture **tidak melakukan emulasi perangkat**. Perkecil lebar jendela browser atau aktifkan **Device Mode** di DevTools browser terlebih dahulu agar viewport aktual berukuran mobile (misalnya lebar `<= 640px`). Jika Anda memilih **Mobile** saat lebar jendela masih besar, popup akan menampilkan peringatan.
5. Klik **Capture Desktop Viewport** (atau **Capture Mobile Viewport**).
6. Tinjau ringkasan **Capture Review**: jumlah `Nodes`, `SVGs`, `Fonts`, `Images`, `Iframes`, ukuran file, hash `SHA-256`, serta daftar `diagnostics` jika ada ikon, font, atau gambar lintas-origin yang tidak dapat diambil.
7. *(Opsional — Gabung Desktop + Mobile)* Setelah slot pertama terisi, ubah ukuran viewport atau aktifkan Device Mode ke ukuran pasangan (**Mobile** atau **Desktop**), lalu klik tombol capture kembali. Selama Anda masih berada di URL halaman yang sama, HF Capture menyimpan kedua slot tersebut dan menggabungkannya dalam satu file.
8. Klik **Download `.hf-capture.json`**:
   - Satu viewport menghasilkan `<hostname>-desktop.hf-capture.json` atau `<hostname>-mobile.hf-capture.json`.
   - Gabungan **Desktop + Mobile** menghasilkan `<hostname>.hf-capture.json`.
9. Buka **HF Frame** (proyek Anda atau mode Demo).
10. Pada panel kiri, buka **Web to Frame**, lalu seret & lepas (atau pilih) file `.hf-capture.json` ke area **Import Capture Package**.
11. Browser akan memproses dan memvalidasi paket secara lokal sebelum menampilkan pratinjau. Anda dapat menekan **Cancel** selama proses berlangsung jika ingin membatalkannya.

### Catatan tentang Kolom URL Server & Tombol `Check` / `Upload to Demo`

Popup menyediakan kolom URL server (`hfCaptureServerUrl`) untuk pemeriksaan koneksi (**Check**) dan pengiriman langsung ke Demo (**Upload to Demo**).

Karena kebijakan keamanan default (tanpa `host_permissions`, tanpa header CORS untuk extension, dan proteksi CSRF same-origin), panggilan langsung dari popup ke server akan ditolak oleh browser atau mengembalikan `403 CSRF_INVALID`. **Ini adalah perilaku yang disengaja untuk menjaga keamanan** — gunakan alur **Download `.hf-capture.json` → Import di HF Frame** untuk penggunaan sehari-hari.

---

## 5. Menggunakan Import Preview di Web to Frame

Setelah file `.hf-capture.json` selesai diproses, jendela **Web to Frame — Import Preview** akan terbuka dan menampilkan ruang kerja penuh untuk **Reconstructed HF Frame**.

### Pemilih Viewport & `Add Viewport`
- Gunakan tombol **Desktop** / **Mobile** di toolbar atas pratinjau untuk berpindah antara hasil rekonstruksi desktop dan mobile (jika keduanya tersedia di dalam paket).
- Klik **Add Viewport (.hf-capture.json)** jika awalnya Anda hanya mengimpor satu ukuran layar (misalnya Desktop) dan ingin menambahkan pasangan viewport lainnya (misalnya Mobile) dari file terpisah sebelum melakukan impor.

### Kontrol Zoom Pratinjau
Di pojok kanan atas area **Reconstructed HF Frame** tersedia kontrol zoom:
- **`−`** — memperkecil tampilan pratinjau.
- **`Fit`** — menyesuaikan seluruh lebar/tinggi frame agar pas di layar pratinjau.
- **`100%`** — menampilkan hasil rekonstruksi pada skala asli.
- **`+`** — memperbesar tampilan pratinjau untuk memeriksa detail teks, batas garis, dan ikon.

### Membaca Panel `Layers`, `Diagnostics`, dan `Responsive`
Di sisi kanan pratinjau terdapat tiga tab informasi:
- **`Layers`:** menampilkan struktur hirarki layer yang akan dibuat (teks, gambar, ikon SVG, garis batas, dan frame).
- **`Diagnostics`:** merangkum catatan jujur dari proses ekstraksi — misalnya font yang tidak tersedia, ikon SVG yang gagal diambil, aset lintas-origin yang diblokir, atau efek CSS yang diaproksimasi.
- **`Responsive`:** menampilkan perbandingan struktural antara tampilan Desktop dan Mobile (seperti perubahan tinggi halaman, elemen yang tersembunyi/muncul, perubahan arah flex/grid, ukuran tipografi, dan breakpoint yang terdeteksi).

### Menyimpan Hasil Impor
Isi kolom **Document Title** jika ingin memberi nama khusus, lalu pilih salah satu tindakan di bagian bawah:
- **`Insert into Current Page`:** memasukkan hasil rekonstruksi ke halaman yang sedang terbuka saat ini (tersedia di proyek normal dan mode **Demo** dalam memori sesi).
- **`Create New HF Frame Document`:** membuat dokumen HF Frame baru secara terpisah dari hasil capture (tersedia pada akun yang sudah login; tidak tersedia pada mode Demo sementara).
- **`Cancel`:** menutup pratinjau dan membatalkan impor tanpa mengubah dokumen Anda.

> **Catatan Mode Demo:** Di mode Demo, seluruh perubahan bersifat sementara di sesi browser saat ini dan tidak disimpan permanen.

---

## 6. Memahami Ikon SVG, Font & Keterbatasan Rekonstruksi

### Ikon SVG & Font Ikon
- Ikon vektor SVG yang dapat dibaca (SVG inline, sprite/`<use>` satu domain, dan ikon CSS `mask-image`) direkonstruksi sebagai aset vektor asli yang dapat diskalakan.
- Jika sebuah SVG tidak dapat diambil (misalnya berasal dari domain lain tanpa izin akses atau referensi sprite rusak), HF Frame menampilkannya secara jujur sebagai **kotak garis putus-putus** berlabel **`Unavailable SVG · ...`** beserta catatan pada tab **Diagnostics**.
- Ikon yang memakai *icon font* (seperti Font Awesome, Bootstrap Icons, atau Material Icons) direkonstruksi sebagai layer teks glyph disertai informasi kode karakter. Jika file font ikon tidak ikut terekam atau diblokir oleh domain asal, tampilan glyph bisa berubah dan peringatan font akan muncul di **Diagnostics**.

### Font Kustom
- HF Capture berusaha menyematkan font kustom yang dapat diakses oleh browser (`WOFF2`, `WOFF`, `TTF`, atau `OTF`) sebelum pengukuran teks.
- Font yang diblokir oleh kebijakan keamanan lintas-origin tidak akan disematkan secara diam-diam; nama font tetap dicatat agar **Diagnostics** dapat memberi tahu font mana yang hilang dan perlu ditambahkan manual atau diganti di HF Frame.

### Keterbatasan yang Perlu Diketahui
Hasil rekonstruksi Web to Frame bersifat deterministik dan **tidak menjamin kemiripan 100% (*pixel-perfect*)** dengan website asli. Perbedaan wajar dapat terjadi pada:
- **Desktop & Mobile disimpan sebagai halaman terpisah:** saat mengimpor gabungan Desktop dan Mobile, keduanya disimpan sebagai halaman berbeda dalam satu dokumen HF Frame (bukan aturan breakpoint responsif otomatis yang berubah ukuran sendiri).
- **Aset lintas-origin:** gambar, sprite SVG, dan font dari domain lain tanpa izin CORS tidak dapat diambil dan akan tercatat di **Diagnostics**.
- **Efek CSS lanjutan:** warna modern tertentu (`oklch`/`oklab`), gradien radial, pengulangan latar (`background-repeat`), rotasi 2D, garis putus-putus/titik-titik, sudut berbeda tiap sisi, dan garis tepi satu sisi sudah didukung. Namun gradien seperti `conic-gradient`, animasi berjalan, atau efek shader/canvas kompleks tidak dapat direproduksi penuh.
- **Konten tersemat:** elemen `iframe` ditampilkan sebagai placeholder aman tanpa memuat konten pihak ketiga.
- **Ukuran viewport:** karena tidak ada emulasi perangkat otomatis, hasil capture Mobile bergantung pada ukuran viewport aktual browser saat Anda menekan tombol capture.

---

## 7. Cara Menguji Apakah Extension Berhasil Berjalan

1. Buka halaman web sederhana seperti `https://example.com` (atau server lokal Anda sendiri).
2. Klik ikon **HF Capture** → periksa bahwa URL tab aktif dan ukuran viewport aktual tampil di popup, serta tombol capture tidak nonaktif.
3. Klik **Capture Desktop Viewport** (atau **Capture Mobile Viewport**).
   - **Berhasil jika:** muncul bagian **Capture Review** dengan angka `Nodes > 0`, `SHA-256: ...`, dan status capture siap diunduh.
4. Klik **Download `.hf-capture.json`** dan pastikan file JSON terunduh di folder `Downloads`.
5. Buka editor **HF Frame** → tab **Web to Frame** → pilih file `.hf-capture.json` tersebut.
   - **Berhasil jika:** pratinjau **Reconstructed HF Frame** terbuka, tab **Layers** / **Diagnostics** / **Responsive** dapat dibuka, dan hasil impor muncul di canvas HF Frame.

### Batasan Paket Capture

- Maksimum **1.200** node DOM per viewport, kedalaman maksimum **30**
- Maksimum **2** viewport (`desktop` dan `mobile`)
- Maksimum **80** gambar embedded (maks **2 MiB** per gambar)
- Maksimum **240** payload SVG (maks **256 KiB** per SVG)
- Maksimum **16** font embedded (maks **2 MiB** per font)
- Maksimum **12 MiB** gabungan data biner & **15 MiB** total ukuran file JSON
- Maksimum **40** placeholder `iframe` dan **200** item diagnostik
- Gambar, sprite SVG, atau font lintas-origin tanpa izin CORS tidak di-embed dan dicatat di **Diagnostics**

---

## 8. Cara Melihat dan Memahami Error

### Melihat Log Error Extension
1. **Error manifest / runtime extension:** buka `chrome://extensions` (atau `edge://extensions`), lalu klik tombol **Errors** pada kartu **HF Capture** jika muncul.
2. **Console Service Worker:** pada kartu **HF Capture**, klik tautan **Inspect views: service worker** (Chrome) atau **service worker** (Edge), lalu buka tab **Console** dan **Network**.
3. **Console Popup:** klik ikon **HF Capture** hingga popup terbuka → klik kanan area kosong di dalam popup → pilih **Inspect** → buka tab **Console**.

### Arti Error Umum & Solusinya

| Pesan / Gejala | Penyebab | Solusi |
| --- | --- | --- |
| Tombol capture nonaktif / `Unavailable (protected or empty tab)` | Tab aktif adalah halaman terproteksi browser (`chrome://`, `edge://`, `brave://`, `about:`, `file://`, `chrome-extension://`). | Pindah ke halaman `http://` atau `https://` biasa sebelum menekan capture. |
| Peringatan saat memilih mode **Mobile** | Lebar viewport browser saat ini masih lebih besar dari `640px`. | Perkecil jendela browser atau aktifkan **Device Mode** di DevTools, lalu ulangi capture Mobile. |
| `Unavailable SVG · ...` (kotak garis putus-putus) di hasil impor | Ikon SVG atau sprite eksternal gagal diambil (misalnya lintas-origin atau referensi rusak). | Periksa catatan di tab **Diagnostics**; ganti atau impor aset SVG tersebut secara manual bila diperlukan. |
| Font berubah / peringatan font hilang di **Diagnostics** | Font kustom atau *icon font* diblokir oleh kebijakan lintas-origin atau belum tersedia di HF Frame. | Tambahkan file font yang kompatibel atau pilih font pengganti secara manual di HF Frame. |
| `Could not reach the HF Studio server...` saat klik **Check** | URL/port server salah, server belum berjalan, atau browser memblokir koneksi langsung dari extension. | Pastikan server berjalan di browser biasa. Gunakan **Download `.hf-capture.json`** untuk mengimpor hasil capture. |
| `403 CSRF_INVALID` saat klik **Upload to Demo** | Server mewajibkan proteksi same-origin pada pengiriman langsung. | Gunakan **Download `.hf-capture.json`**, lalu import manual di **HF Frame → Web to Frame**. |
| `401 Unauthorized` saat upload ke server terautentikasi | Belum login ke HF Studio pada sesi browser yang sama. | Login ke HF Studio terlebih dahulu atau gunakan alur download `.hf-capture.json`. |
| Gambar hilang / muncul pesan di `diagnostics` | Gambar berasal dari domain berbeda tanpa izin CORS sehingga browser tidak mengizinkan pembacaan piksel/data. | Perilaku normal sesuai keamanan browser. Aset dapat diimpor ulang secara manual di HF Frame. |
| `Manifest file is missing or unreadable` saat Load unpacked | Salah memilih folder (misalnya memilih root repo atau `extensions/` alih-alih folder `hf-capture/`). | Ulangi **Load unpacked** dan pilih subfolder `hf-capture` yang langsung berisi `manifest.json`. |
| Perubahan file extension tidak langsung terlihat | Chrome/Edge menyimpan cache service worker & modul extension. | Klik tombol **Reload** (ikon panah melingkar) pada kartu **HF Capture** di `chrome://extensions` atau `edge://extensions`. |
