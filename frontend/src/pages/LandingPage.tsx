import { useEffect, useState } from "react";
import { Bell, Cpu, Droplets, FlaskConical, Leaf, LogIn, Monitor, Sprout, Waves, Zap } from "lucide-react";

const NAMA = "Smart Green House";

const KOMPONEN = [
  ["Raspberry Pi 5", "Komputer pusat yang menerima data dari kedua ESP32."],
  ["ESP32 #1", "Membaca sensor air dan udara, mengatur pompa dosing dan lampu."],
  ["ESP32 #2", "Khusus memantau pemakaian listrik."],
  ["Modul pH PH-4502C", "Mengukur keasaman larutan nutrisi."],
  ["Dua modul TDS", "Mengukur kepekatan nutrisi di air."],
  ["AM2301 / DHT21", "Mengukur suhu dan kelembapan udara."],
  ["Flow sensor YF-S201", "Mengukur debit air yang mengalir."],
  ["PZEM-004T", "Mengukur tegangan, arus, daya, dan energi."],
  ["Tiga pompa dosing", "Menambahkan nutrisi A, nutrisi B, dan pH down."],
  ["LCD, buzzer, pilot lamp", "Menampilkan status langsung di alat."],
];

const FITUR = [
  { icon: Droplets, judul: "Kualitas air", isi: "Grafik pH, TDS, suhu, dan kelembapan, lengkap dengan kalibrasi." },
  { icon: FlaskConical, judul: "Dosing nutrisi", isi: "Kontrol pompa nutrisi dengan pengaman." },
  { icon: Zap, judul: "Pemantauan listrik", isi: "Tegangan, arus, daya, dan energi terpakai." },
  { icon: Waves, judul: "Aliran air", isi: "Debit dan volume sirkulasi." },
  { icon: Sprout, judul: "Profil tanaman", isi: "Target pH dan TDS untuk tiap fase tanam." },
  { icon: Leaf, judul: "Analisis LCA", isi: "Perhitungan emisi karbon, biaya, dan efisiensi." },
  { icon: Bell, judul: "Alarm", isi: "Peringatan dan riwayat kejadian sistem." },
  { icon: Monitor, judul: "Mode simulasi", isi: "Coba dashboard memakai data contoh." },
];

const ALUR = [
  { icon: Droplets, judul: "Sensor membaca", isi: "pH, TDS, suhu, aliran, dan listrik diukur terus-menerus." },
  { icon: Cpu, judul: "Data diolah", isi: "ESP32 mengirim hasilnya lewat USB ke Raspberry Pi." },
  { icon: Monitor, judul: "Tampil di dashboard", isi: "Kondisi terbaru bisa dipantau dari HP atau laptop." },
  { icon: FlaskConical, judul: "Tindakan", isi: "Nutrisi diatur lewat pompa dosing sesuai target tanaman." },
];

const MENU = [["tentang", "Tentang"], ["komponen", "Komponen"], ["fitur", "Fitur"], ["cara-kerja", "Cara kerja"]];

const wadah = "mx-auto max-w-6xl px-5";
const judul = "text-2xl font-extrabold tracking-tight text-pine sm:text-3xl";

export function LandingPage({ onLogin }: { onLogin: () => void }) {
  const [langkah, setLangkah] = useState(0);
  const [ready3d, setReady3d] = useState(false);
  const IkonLangkah = ALUR[langkah].icon;
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.data && e.data.type === "alat3d:ready") setReady3d(true);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);
  useEffect(() => {
    const io = new IntersectionObserver((daftar) => daftar.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add("tampil"); io.unobserve(e.target); }
    }), { threshold: 0.15 });
    document.querySelectorAll(".muncul").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
  const tombol = (
    <button onClick={onLogin} className="inline-flex items-center gap-2 rounded-full bg-lime px-5 py-2.5 text-sm font-semibold text-pine hover:brightness-95">
      <LogIn className="h-4 w-4" /> Masuk
    </button>
  );
  const ke = (id: string) => () => document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });

  return (
    <div className="bg-white text-slate-600">
      <header className="sticky top-0 z-20 bg-pine text-white">
        <div className={`${wadah} flex items-center justify-between gap-4 py-3`}>
          <span className="flex items-center gap-2 text-sm font-bold sm:text-base">
            <span className="rounded-full bg-lime p-2 text-pine"><Sprout className="h-4 w-4" /></span>
            {NAMA}
          </span>
          <nav className="hidden gap-6 text-sm text-white/75 md:flex">
            {MENU.map(([id, label]) => (
              <button key={id} onClick={ke(id)} className="hover:text-lime">{label}</button>
            ))}
          </nav>
          {tombol}
        </div>
      </header>

      <section className="relative overflow-hidden bg-pine text-white">
        <span aria-hidden className="absolute -left-24 -top-24 h-64 w-64 rounded-full border border-lime/20" />
        <span aria-hidden className="absolute -left-12 -top-12 h-40 w-40 rounded-full border border-lime/20" />
        <div className={`${wadah} relative grid items-center gap-8 py-12 lg:grid-cols-2 lg:py-20`}>
          <div>
            <h1 className="naik text-4xl font-extrabold leading-tight tracking-tight sm:text-6xl">{NAMA}</h1>
            <h2 style={{ animationDelay: ".05s" }} className="naik mt-3 text-lg font-semibold text-lime sm:text-2xl">LCA Decision Support System</h2>
            <p style={{ animationDelay: ".1s" }} className="naik mt-5 max-w-md text-base text-white/75">
              Alat pemantau dan pengatur nutrisi hidroponik, dengan analisis dampak lingkungan dalam satu dashboard.
            </p>
            <div style={{ animationDelay: ".2s" }} className="naik mt-8 flex flex-wrap gap-3">
              {tombol}
              <button onClick={ke("tentang")} className="rounded-full border border-white/30 px-5 py-2.5 text-sm font-semibold hover:bg-white/10">
                Pelajari alat
              </button>
            </div>
          </div>
          <div className="relative">
            <div className="relative h-[420px] select-none sm:h-[540px]">
              {/* Smooth loading shimmer until first WebGL frame is rendered */}
              <div
                aria-hidden={ready3d}
                className={`pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 transition-opacity duration-500 ${
                  ready3d ? "opacity-0" : "opacity-100"
                }`}
              >
                <div className="relative flex h-24 w-24 items-center justify-center">
                  <span className="absolute inset-0 animate-ping rounded-full bg-lime/15" />
                  <span className="h-14 w-14 animate-spin rounded-full border-2 border-lime/25 border-t-lime" />
                  <Sprout className="absolute h-6 w-6 text-lime" />
                </div>
                <span className="text-xs font-medium tracking-wide text-white/65">
                  Menyiapkan model 3D...
                </span>
              </div>
              <iframe
                src="/alat3d/index.html"
                title="Model 3D box alat"
                onLoad={() => window.setTimeout(() => setReady3d(true), 1200)}
                className={`h-full w-full touch-none border-0 transition-opacity duration-700 ${
                  ready3d ? "opacity-100" : "opacity-0"
                }`}
                style={{ colorScheme: "normal" }}
              />
              {/* Mobile edge scroll gutters: ujung kiri & kanan layar tetap bisa scroll halaman */}
              <div
                aria-hidden
                className="absolute bottom-14 -left-5 top-0 z-10 w-16 touch-pan-y lg:hidden"
              />
              <div
                aria-hidden
                className="absolute bottom-14 -right-5 top-0 z-10 w-16 touch-pan-y lg:hidden"
              />
            </div>
            <p className="relative text-center text-xs text-white/60">Geser model untuk memutarnya, tekan Mesin untuk melihat isinya</p>
          </div>
        </div>
      </section>

      <section id="tentang" className={`${wadah} scroll-mt-20 py-16 text-center`}>
        <div className="muncul">
        <Leaf className="mx-auto mb-4 h-8 w-8 text-teal-600" />
        <h2 className={judul}>Apa itu alat ini?</h2>
        <p className="mx-auto mt-4 max-w-2xl text-base">
          {NAMA} adalah box kontrol untuk greenhouse hidroponik. Alat ini memantau kondisi air, udara, dan listrik,
          mengatur pompa nutrisi, serta membantu pengambilan keputusan dengan Life Cycle Assessment (LCA)
          agar budidaya lebih hemat dan berkelanjutan.
        </p>
        </div>
      </section>

      <section id="komponen" className="scroll-mt-16 bg-[#f1f6ee] py-16">
        <div className={wadah}>
          <h2 className={`muncul ${judul}`}>Komponen alat</h2>
          <ul className="mt-6 grid sm:mt-8 sm:grid-cols-2 sm:gap-x-10">
            {KOMPONEN.map(([nama, isi], i) => (
              <li key={nama} style={{ transitionDelay: `${(i % 2) * 120}ms` }} className="muncul flex gap-3 border-b border-pine/10 py-3 sm:py-4">
                <span aria-hidden className="mt-1.5 h-3 w-3 shrink-0 rounded-bl-full rounded-tr-full bg-teal-600" />
                <div><h3 className="font-bold text-pine">{nama}</h3><p className="text-sm">{isi}</p></div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section id="fitur" className={`${wadah} scroll-mt-20 py-16`}>
        <h2 className={`muncul ${judul}`}>Fitur</h2>
        <div className="mt-6 grid grid-cols-2 gap-3 sm:mt-8 sm:gap-4 lg:grid-cols-4">
          {FITUR.map(({ icon: Icon, judul: j, isi }, i) => (
            <div key={j} className={`muncul ${i === 0 || i === 3 ? "col-span-2 sm:col-span-1" : ""}`} style={{ transitionDelay: `${(i % 4) * 100}ms` }}>
              <div className={`h-full rounded-3xl rounded-tr-none border border-pine/15 p-4 transition duration-300 hover:-translate-y-1.5 hover:border-teal-600 hover:shadow-lg sm:p-5 ${i === 0 ? "max-sm:bg-pine max-sm:text-white/75 max-sm:[&_h3]:text-white" : i === 3 ? "max-sm:flex max-sm:items-center max-sm:gap-4 max-sm:bg-[#f1f6ee] max-sm:[&_h3]:mt-0" : i === 6 ? "max-sm:bg-lime max-sm:text-pine max-sm:[&>span]:bg-white" : ""}`}>
              <span className="inline-block rounded-2xl bg-lime p-2.5 text-pine"><Icon className="h-5 w-5" /></span>
              <div><h3 className="mt-4 font-bold text-pine">{j}</h3>
              <p className="mt-1 text-sm">{isi}</p></div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section id="cara-kerja" className="scroll-mt-16 bg-[#f1f6ee] py-16">
        <div className={wadah}>
          <h2 className={`muncul ${judul}`}>Cara kerja</h2>
          <div className="mt-6 md:hidden">
            <div className="flex items-center justify-between">
              {ALUR.map(({ icon: Icon, judul: j }, i) => (
                <div key={j} className={`flex items-center ${i ? "flex-1" : ""}`}>
                  {i > 0 && <span aria-hidden className={`mx-1 flex-1 border-t-2 border-dashed ${i <= langkah ? "border-teal-600" : "border-teal-600/30"}`} />}
                  <button onClick={() => setLangkah(i)} aria-label={j} aria-pressed={i === langkah} className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full ${i === langkah ? "bg-pine text-lime" : "bg-white text-pine"}`}>
                    <Icon className="h-5 w-5" />
                  </button>
                </div>
              ))}
            </div>
            <div key={langkah} aria-live="polite" className="page mt-4 rounded-3xl rounded-tr-none bg-pine p-5 text-white">
              <IkonLangkah className="h-8 w-8 text-lime" />
              <h3 className="mt-3 text-lg font-bold">{langkah + 1}. {ALUR[langkah].judul}</h3>
              <p className="mt-1 min-h-[3rem] text-sm text-white/75">{ALUR[langkah].isi}</p>
              <button onClick={() => setLangkah((langkah + 1) % ALUR.length)} className="mt-4 rounded-full bg-lime px-4 py-2 text-sm font-semibold text-pine">
                {langkah === ALUR.length - 1 ? "Ulangi dari awal" : "Langkah berikutnya"}
              </button>
            </div>
          </div>
          <ol className="mt-10 hidden gap-8 md:grid md:grid-cols-4">
            {ALUR.map(({ icon: Icon, judul: j, isi }, i) => (
              <li key={j} style={{ transitionDelay: `${i * 150}ms` }} className="muncul relative">
                {i < ALUR.length - 1 && <span aria-hidden className="absolute left-16 right-[-1.5rem] top-7 hidden border-t-2 border-dashed border-teal-600/40 md:block" />}
                <span className="flex h-14 w-14 items-center justify-center rounded-full bg-pine text-lime"><Icon className="h-6 w-6" /></span>
                <h3 className="mt-4 font-bold text-pine">{i + 1}. {j}</h3>
                <p className="mt-1 text-sm">{isi}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <footer className="bg-pine text-sm text-white/70">
        <div className={`${wadah} grid gap-8 py-10 sm:grid-cols-3`}>
          <div>
            <p className="font-bold text-white">{NAMA}</p>
            <p className="mt-2">Decision Support System berbasis Life Cycle Assessment untuk smart greenhouse.</p>
          </div>
          <div className="flex flex-wrap items-start gap-x-5 gap-y-2 sm:flex-col sm:items-center sm:gap-1.5">
            {MENU.map(([id, label]) => (
              <button key={id} onClick={ke(id)} className="hover:text-lime">{label}</button>
            ))}
          </div>
          <div className="sm:text-right">{tombol}</div>
        </div>
        <p className="border-t border-white/10 py-4 text-center text-xs">© {new Date().getFullYear()} {NAMA}</p>
      </footer>
    </div>
  );
}
