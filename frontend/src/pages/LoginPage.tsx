import { useEffect, useState } from "react";
import { Eye, EyeOff, Lock, Sprout, User, Wifi } from "lucide-react";
import { api, HOTSPOT_DIRECT_URL, isDirectLocalHost, NetworkOfflineError } from "../api";

interface Props {
  onSuccess: (username: string) => void;
  onBack: () => void;
}

export function LoginPage({ onSuccess, onBack }: Props) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isNetworkErr, setIsNetworkErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ready3d, setReady3d] = useState(false);
  const directLocal = isDirectLocalHost();

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.data && e.data.type === "alat3d:ready") setReady3d(true);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsNetworkErr(false);
    setBusy(true);
    try {
      const res = await api.login(username.trim(), password);
      onSuccess(res.username);
    } catch (err) {
      const netErr =
        err instanceof NetworkOfflineError ||
        /failed to fetch|load failed|network/i.test((err as Error)?.message || "");
      setIsNetworkErr(netErr);
      setError(
        netErr
          ? "Gagal menghubungi server di alamat ini (cache DNS/HTTPS browser saat offline)."
          : (err as Error).message || "Username atau password salah."
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-screen bg-white lg:grid-cols-2">
      <aside className="relative hidden flex-col overflow-hidden bg-pine p-10 text-white lg:flex">
        <span aria-hidden className="absolute -bottom-28 -right-28 h-80 w-80 rounded-full border border-lime/25" />
        <span aria-hidden className="absolute -bottom-14 -right-14 h-52 w-52 rounded-full border border-lime/25" />
        <div className="naik flex items-center gap-2 font-bold">
          <span className="rounded-full bg-lime p-2 text-pine"><Sprout className="h-4 w-4" /></span>
          Smart Green House
        </div>
        <div className="relative min-h-[320px] flex-1 touch-none select-none">
          <div
            aria-hidden={ready3d}
            className={`pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 transition-opacity duration-500 ${
              ready3d ? "opacity-0" : "opacity-100"
            }`}
          >
            <div className="relative flex h-20 w-20 items-center justify-center">
              <span className="h-12 w-12 animate-spin rounded-full border-2 border-lime/25 border-t-lime" />
              <Sprout className="absolute h-5 w-5 text-lime" />
            </div>
            <span className="text-xs font-medium text-white/65">Menyiapkan model 3D...</span>
          </div>
          <iframe
            src="/alat3d/index.html"
            title="Model 3D box alat"
            onLoad={() => window.setTimeout(() => setReady3d(true), 1200)}
            className={`absolute inset-0 h-full w-full touch-none border-0 transition-opacity duration-700 ${
              ready3d ? "opacity-100" : "opacity-0"
            }`}
            style={{ colorScheme: "normal" }}
          />
        </div>
        <p className="naik relative max-w-sm text-2xl font-bold leading-snug">Pantau air, nutrisi, dan listrik greenhouse dari satu tempat.</p>
      </aside>

      <main className="flex flex-col justify-center px-6 py-10">
        <div className="naik mx-auto w-full max-w-sm" style={{ animationDelay: ".15s" }}>
          <span className="inline-block rounded-2xl rounded-tr-none bg-lime p-3 text-pine"><Sprout className="h-6 w-6" /></span>
          <h1 className="mt-5 text-3xl font-extrabold tracking-tight text-pine">Selamat datang</h1>
          <p className="mb-6 mt-1 text-sm text-slate-500">Masuk ke dashboard Smart Green House</p>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="space-y-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-xs font-medium text-red-700">
              <p>{error}</p>
              {isNetworkErr && !directLocal && (
                <div className="space-y-2 rounded-lg border border-amber-200 bg-white p-2.5 text-slate-700">
                  <p className="text-[11px] leading-relaxed">
                    Sedang tersambung ke <strong>Hotspot SmartGreenhouse</strong> tanpa internet? Buka
                    alamat lokal langsung agar bebas dari cache DNS/HTTPS browser:
                  </p>
                  <a
                    href={HOTSPOT_DIRECT_URL}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-800"
                  >
                    <Wifi className="h-3.5 w-3.5" /> Buka Mode Lokal Hotspot (10.42.0.1:8000)
                  </a>
                </div>
              )}
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Username
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                required
                autoFocus
                autoComplete="username"
                placeholder="Masukkan username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-3 pl-10 pr-3.5 text-sm text-slate-900 outline-none transition focus:border-teal-600 focus:bg-white focus:ring-2 focus:ring-teal-100"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Password
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type={showPass ? "text" : "password"}
                required
                autoComplete="current-password"
                placeholder="Masukkan password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-3 pl-10 pr-10 text-sm text-slate-900 outline-none transition focus:border-teal-600 focus:bg-white focus:ring-2 focus:ring-teal-100"
              />
              <button
                type="button"
                tabIndex={-1}
                onClick={() => setShowPass(!showPass)}
                aria-label={showPass ? "Sembunyikan password" : "Lihat password"}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="mt-2 w-full rounded-xl bg-pine py-3 text-sm font-semibold text-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg active:scale-[0.99] disabled:opacity-50"
          >
            {busy ? "Memeriksa..." : "Masuk"}
          </button>
          <button type="button" onClick={onBack} className="w-full text-xs font-semibold text-slate-500 hover:text-pine">
            Kembali ke beranda
          </button>
          {!directLocal && (
            <div className="pt-2 text-center">
              <a
                href={HOTSPOT_DIRECT_URL}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 hover:underline"
              >
                <Wifi className="h-3 w-3" /> Pakai Hotspot offline? Buka langsung 10.42.0.1:8000
              </a>
            </div>
          )}
        </form>
        </div>
      </main>
    </div>
  );
}
