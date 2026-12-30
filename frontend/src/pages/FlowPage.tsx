import { useEffect, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AlertTriangle, CheckCircle2, Waves } from "lucide-react";
import { api, formatTimeShort } from "../api";
import type { SensorHistoryRow, SystemSnapshot } from "../types";

export function FlowPage({ snapshot }: { snapshot: SystemSnapshot }) {
  const [history, setHistory] = useState<SensorHistoryRow[]>([]);

  useEffect(() => {
    api
      .getSensorHistory(80)
      .then((res) => setHistory(res.items))
      .catch(console.error);
  }, [snapshot.flow?.timestamp]);

  const f = snapshot.flow;
  const sim = snapshot.simulation_enabled;
  const noFlow = f != null && (f.flow_l_min ?? 0) < snapshot.settings.min_flow_l_min;

  const chartData = history.map((r) => ({
    time: formatTimeShort(r.timestamp),
    flow: r.flow_l_min ?? 0,
  }));

  return (
    <div className="space-y-6">
      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-slate-500">
            {sim ? "Debit Sirkulasi (YF-S201)" : "Debit Sirkulasi"}
            <Waves className="h-4 w-4 text-teal-600" />
          </div>
          <div className="mt-2 text-3xl font-bold text-slate-900">
            {f?.flow_l_min != null ? f.flow_l_min.toFixed(2) : "—"}
            <span className="ml-1 text-base font-medium text-slate-500">L/menit</span>
          </div>
          {sim && <div className="mt-1 text-xs text-slate-500">Pin ESP32 #1: GPIO14 (pull-up 3,3 V)</div>}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="text-xs font-semibold uppercase text-slate-500">Volume Total</div>
          <div className="mt-2 text-3xl font-bold text-slate-900">
            {f?.volume_l != null ? f.volume_l.toFixed(2) : "—"}
            <span className="ml-1 text-base font-medium text-slate-500">Liter</span>
          </div>
          {sim && (
            <div className="mt-1 text-xs text-slate-500">
              Jalur sirkulasi utama (bukan pengukur volume dosis pompa)
            </div>
          )}
        </div>

        <div
          className={`rounded-2xl border p-5 shadow-sm ${
            noFlow ? "border-red-300 bg-red-50" : "border-emerald-200 bg-emerald-50"
          }`}
        >
          <div className="text-xs font-semibold uppercase text-slate-600">
            {sim ? "Status Interlock Aliran" : "Status Aliran"}
          </div>
          <div className="mt-2 flex items-center gap-2 text-lg font-bold">
            {noFlow ? (
              <>
                <AlertTriangle className="h-5 w-5 text-red-600" />
                <span className="text-red-700">Tidak Ada Aliran</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                <span className="text-emerald-800">Normal</span>
              </>
            )}
          </div>
          <div className="mt-1 text-xs text-slate-600">
            Minimum: {snapshot.settings.min_flow_l_min} L/menit
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="mb-3 text-sm font-bold text-slate-800">Grafik Debit Aliran (L/menit)</h3>
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="time" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <Tooltip />
              <Area
                type="monotone"
                dataKey="flow"
                name="Debit (L/menit)"
                stroke="#0284c7"
                fill="#bae6fd"
                strokeWidth={2}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
