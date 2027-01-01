/**
 * Smart Greenhouse — Cloudflare Worker Custom Offline Page (GRATIS di Cloudflare Free)
 *
 * Cara Pasang (2 menit):
 * 1. Buka Cloudflare Dashboard -> Workers & Pages -> Create -> Create Worker
 * 2. Beri nama mis. "smartgh-offline-guard" -> Deploy -> Edit code
 * 3. Hapus semua isi default, paste seluruh file ini -> klik Deploy
 * 4. Buka domain "smartgh.web.id" -> Workers Routes -> Add route:
 *      Route  : smartgh.web.id/*
 *      Worker : smartgh-offline-guard
 *      Klik Save!
 *
 * Cara Kerja:
 * - Saat Raspberry Pi online normal: request langsung diteruskan tanpa hambatan.
 * - Saat Raspberry Pi mati / di luar Wi-Fi / 502 / 503 / 52x / 1033:
 *   pengunjung melihat halaman ramah bertema Smart Greenhouse dengan panduan akses lokal Hotspot.
 */

const OFFLINE_STATUSES = new Set([502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 530]);

const OFFLINE_HTML = `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Smart Green House — Server Sedang Offline</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      background: radial-gradient(circle at top right, #163d31 0%, #0f2a22 55%, #091a15 100%);
      color: #f8fafc;
      font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
    }
    .card {
      width: 100%;
      max-width: 480px;
      background: rgba(255,255,255,0.06);
      border: 1px solid rgba(200,238,90,0.25);
      border-radius: 24px;
      padding: 28px 24px;
      backdrop-filter: blur(12px);
      box-shadow: 0 20px 50px rgba(0,0,0,0.35);
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      margin-bottom: 18px;
    }
    .logo {
      width: 42px;
      height: 42px;
      border-radius: 14px;
      background: #c8ee5a;
      color: #0f2a22;
      display: grid;
      place-items: center;
      font-weight: 900;
      font-size: 20px;
    }
    .brand-title { font-weight: 800; font-size: 16px; }
    .brand-sub { font-size: 12px; color: rgba(255,255,255,0.65); }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 6px 12px;
      border-radius: 999px;
      background: rgba(251,191,36,0.16);
      border: 1px solid rgba(251,191,36,0.35);
      color: #fde68a;
      font-size: 12px;
      font-weight: 700;
      margin-bottom: 14px;
    }
    .dot {
      width: 8px; height: 8px; border-radius: 50%;
      background: #fbbf24;
      animation: pulse 1.6s infinite;
    }
    @keyframes pulse {
      0%,100% { opacity: 1; transform: scale(1); }
      50% { opacity: .45; transform: scale(.85); }
    }
    h1 { font-size: 22px; line-height: 1.3; margin-bottom: 8px; }
    p.desc { font-size: 13.5px; line-height: 1.55; color: rgba(255,255,255,0.75); margin-bottom: 18px; }
    .box {
      background: rgba(15,42,34,0.85);
      border: 1px solid rgba(255,255,255,0.12);
      border-radius: 16px;
      padding: 15px 16px;
      margin-bottom: 18px;
    }
    .box-title {
      font-size: 12px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.6px;
      color: #c8ee5a;
      margin-bottom: 10px;
    }
    ol { padding-left: 18px; font-size: 13px; line-height: 1.65; color: #e2e8f0; }
    code {
      background: rgba(200,238,90,0.16);
      color: #d9f99d;
      padding: 2px 7px;
      border-radius: 6px;
      font-weight: 700;
      font-size: 12.5px;
    }
    .actions { display: flex; gap: 10px; align-items: center; justify-content: space-between; flex-wrap: wrap; }
    button {
      border: 0;
      border-radius: 999px;
      background: #c8ee5a;
      color: #0f2a22;
      font-weight: 800;
      font-size: 13px;
      padding: 10px 20px;
      cursor: pointer;
    }
    button:hover { filter: brightness(0.95); }
    .timer { font-size: 12px; color: rgba(255,255,255,0.6); }
  </style>
</head>
<body>
  <main class="card">
    <div class="brand">
      <div class="logo">🌱</div>
      <div>
        <div class="brand-title">Smart Green House</div>
        <div class="brand-sub">LCA Decision Support System</div>
      </div>
    </div>

    <div class="pill"><span class="dot"></span> Server Sedang Offline</div>
    <h1>Perangkat sedang mati atau di luar jangkauan internet</h1>
    <p class="desc">
      Server lokal Raspberry Pi belum terhubung ke internet (sedang dimatikan, Wi-Fi terputus, atau sedang pembaruan).
    </p>

    <div class="box">
      <div class="box-title">Cara Akses Lokal (Mode Offline)</div>
      <ol>
        <li>Di lokasi greenhouse, sambungkan Wi-Fi HP/laptop ke <code>SmartGreenhouse</code> (password: <code>smartgh423</code>).</li>
        <li>Buka kembali <code>https://smartgh.web.id</code> atau <code>http://10.42.0.1:8000</code>.</li>
      </ol>
    </div>

    <div class="actions">
      <button onclick="location.reload()">Coba Muat Ulang</button>
      <span class="timer" id="t">Mengecek otomatis dalam 12 dtk...</span>
    </div>
  </main>
  <script>
    let s = 12;
    setInterval(() => {
      s -= 1;
      if (s <= 0) { location.reload(); return; }
      const el = document.getElementById('t');
      if (el) el.textContent = 'Mengecek otomatis dalam ' + s + ' dtk...';
    }, 1000);
  </script>
</body>
</html>`;

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const isApi = url.pathname.startsWith("/api/") || url.pathname.startsWith("/ws");

    try {
      const response = await fetch(request);
      if (!OFFLINE_STATUSES.has(response.status)) {
        return response;
      }
      return buildOfflineResponse(isApi);
    } catch (_err) {
      return buildOfflineResponse(isApi);
    }
  },
};

function buildOfflineResponse(isApi) {
  if (isApi) {
    return new Response(
      JSON.stringify({
        detail:
          "Server Smart Greenhouse sedang offline. Sambungkan Wi-Fi ke Hotspot 'SmartGreenhouse' untuk akses lokal.",
      }),
      {
        status: 503,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        },
      }
    );
  }
  return new Response(OFFLINE_HTML, {
    status: 503,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
