"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { History, Loader2, RotateCcw, Search } from "lucide-react";
import { ClinicHeader } from "./ClinicHeader";

interface HistoryEntry {
  id: string;
  action: "BOOKED" | "RESCHEDULED" | "CANCELLED";
  oldLabel: string | null;
  newLabel: string | null;
  actorName: string;
  actorRole: string;
  createdAtLabel: string;
}

interface ReceptionAppointment {
  id: string;
  doctorId: string;
  doctorName: string;
  speciality: string;
  patientName: string;
  patientEmail: string;
  dateLabel: string;
  dateIso: string;
  timeRangeLabel: string;
  status: "BOOKED" | "CANCELLED";
  reason: string | null;
  history: HistoryEntry[];
}

interface DoctorOption {
  id: string;
  name: string;
  speciality: string;
}

interface ReceptionResponse {
  clinicDateLabel: string;
  allowDemo: boolean;
  doctors: DoctorOption[];
  appointments: ReceptionAppointment[];
}

export function ReceptionWorkspace({
  user,
}: {
  user: { displayName: string; email: string; role: string };
}) {
  const [data, setData] = useState<ReceptionResponse | null>(null);
  const [statusFilter, setStatusFilter] = useState<"ALL" | "BOOKED" | "CANCELLED">("ALL");
  const [doctorFilter, setDoctorFilter] = useState("");
  const [dateFilter, setDateFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [resetting, setResetting] = useState(false);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);

  const loadAppointments = useCallback(async () => {
    const params = new URLSearchParams();
    params.set("status", statusFilter);
    if (doctorFilter) params.set("doctorId", doctorFilter);
    if (dateFilter) params.set("date", dateFilter);

    const res = await fetch(`/api/reception/appointments?${params.toString()}`, {
      cache: "no-store",
    });
    if (res.status === 401) {
      window.location.href = "/login";
      return;
    }
    if (res.ok) {
      setData((await res.json()) as ReceptionResponse);
    }
  }, [statusFilter, doctorFilter, dateFilter]);

  useEffect(() => {
    void loadAppointments();
  }, [loadAppointments]);

  async function handleResetDemo() {
    if (resetting) return;
    setResetting(true);
    setBannerMsg(null);
    try {
      const res = await fetch("/api/reception/reset", { method: "POST" });
      const body = (await res.json()) as { message?: string; error?: string };
      setBannerMsg(body.message ?? body.error ?? null);
      await loadAppointments();
    } finally {
      setResetting(false);
    }
  }

  const filteredAppointments = useMemo(() => {
    const list = data?.appointments ?? [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (a) =>
        a.patientName.toLowerCase().includes(q) ||
        a.patientEmail.toLowerCase().includes(q) ||
        a.doctorName.toLowerCase().includes(q)
    );
  }, [data?.appointments, searchQuery]);

  const bookedCount = useMemo(
    () => filteredAppointments.filter((a) => a.status === "BOOKED").length,
    [filteredAppointments]
  );
  const cancelledCount = useMemo(
    () => filteredAppointments.filter((a) => a.status === "CANCELLED").length,
    [filteredAppointments]
  );

  return (
    <div className="min-h-screen flex flex-col bg-light-surface">
      <ClinicHeader
        clinicDateLabel={data?.clinicDateLabel ?? "Clinic date"}
        user={user}
        subtitle="Reception Desk"
      />

      <main className="flex-1 max-w-[1360px] w-full mx-auto px-6 py-6 flex flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-headline text-2xl font-medium text-light-on-surface">
              Clinic Appointments &amp; Audit Trail
            </h1>
            <p className="text-xs text-light-on-surface-variant">
              Real-time schedule across all doctors and patients.
            </p>
          </div>

          {data?.allowDemo ? (
            <button
              type="button"
              disabled={resetting}
              onClick={() => void handleResetDemo()}
              className="inline-flex items-center gap-2 rounded-full bg-light-surface-bright border border-light-outline-variant px-4 py-2 text-xs font-bold text-light-on-surface hover:border-light-primary disabled:opacity-60 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{resetting ? "Resetting..." : "Reset demo data"}</span>
            </button>
          ) : null}
        </div>

        {/* Summary Cards */}
        {data ? (
          <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="rounded-xl bg-light-surface-bright border border-light-outline-variant p-4">
              <span className="text-[11px] font-bold uppercase text-light-on-surface-variant">
                Confirmed visits
              </span>
              <p className="font-headline text-2xl font-medium text-light-primary mt-1 tabular-nums">
                {bookedCount}
              </p>
            </div>
            <div className="rounded-xl bg-light-surface-bright border border-light-outline-variant p-4">
              <span className="text-[11px] font-bold uppercase text-light-on-surface-variant">
                Cancelled visits
              </span>
              <p className="font-headline text-2xl font-medium text-light-on-surface mt-1 tabular-nums">
                {cancelledCount}
              </p>
            </div>
            <div className="rounded-xl bg-light-surface-bright border border-light-outline-variant p-4">
              <span className="text-[11px] font-bold uppercase text-light-on-surface-variant">
                Clinic doctors
              </span>
              <p className="font-headline text-2xl font-medium text-light-on-surface mt-1 tabular-nums">
                {data.doctors.length}
              </p>
            </div>
          </section>
        ) : null}

        {bannerMsg ? (
          <div className="rounded-lg bg-light-success-container px-4 py-2.5 text-xs font-bold text-light-on-success-container">
            {bannerMsg}
          </div>
        ) : null}

        {/* Filters */}
        <section className="rounded-xl bg-light-surface-bright border border-light-outline-variant p-4 flex flex-wrap items-end gap-4">
          <div className="flex flex-col gap-1 flex-1 min-w-[200px]">
            <label
              htmlFor="patient-search"
              className="text-[11px] font-bold uppercase text-light-on-surface-variant"
            >
              Search patient or doctor
            </label>
            <div className="flex items-center gap-2 rounded-lg border border-light-outline-variant bg-light-surface-container-low px-3 py-1.5">
              <Search
                className="w-3.5 h-3.5 text-light-on-surface-variant shrink-0"
                aria-hidden="true"
              />
              <input
                id="patient-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Name or email..."
                className="w-full bg-transparent text-sm text-light-on-surface placeholder:text-light-on-surface-variant focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor="status-filter"
              className="text-[11px] font-bold uppercase text-light-on-surface-variant"
            >
              Status
            </label>
            <select
              id="status-filter"
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as "ALL" | "BOOKED" | "CANCELLED")
              }
              className="rounded-lg border border-light-outline-variant bg-light-surface-container-low px-3 py-1.5 text-sm text-light-on-surface"
            >
              <option value="ALL">All statuses</option>
              <option value="BOOKED">Booked only</option>
              <option value="CANCELLED">Cancelled only</option>
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor="doctor-filter"
              className="text-[11px] font-bold uppercase text-light-on-surface-variant"
            >
              Doctor
            </label>
            <select
              id="doctor-filter"
              value={doctorFilter}
              onChange={(e) => setDoctorFilter(e.target.value)}
              className="rounded-lg border border-light-outline-variant bg-light-surface-container-low px-3 py-1.5 text-sm text-light-on-surface"
            >
              <option value="">All doctors</option>
              {(data?.doctors ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.speciality})
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor="date-filter"
              className="text-[11px] font-bold uppercase text-light-on-surface-variant"
            >
              Date
            </label>
            <input
              id="date-filter"
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="rounded-lg border border-light-outline-variant bg-light-surface-container-low px-3 py-1.5 text-sm text-light-on-surface"
            />
          </div>

          {(statusFilter !== "ALL" || doctorFilter || dateFilter || searchQuery) ? (
            <button
              type="button"
              onClick={() => {
                setStatusFilter("ALL");
                setDoctorFilter("");
                setDateFilter("");
                setSearchQuery("");
              }}
              className="rounded-full bg-light-surface-container-low border border-light-outline-variant px-3.5 py-1.5 text-xs font-bold text-light-on-surface hover:border-light-primary cursor-pointer"
            >
              Clear filters
            </button>
          ) : null}
        </section>

        {/* Appointments List */}
        {!data ? (
          <div className="flex items-center gap-2 text-sm text-light-on-surface-variant">
            <Loader2 className="w-4 h-4 animate-spin text-light-primary" />
            <span>Loading clinic appointments...</span>
          </div>
        ) : filteredAppointments.length === 0 ? (
          <div className="rounded-xl bg-light-surface-bright border border-light-outline-variant p-6 text-sm text-light-on-surface-variant">
            No appointments match the selected filters.
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {filteredAppointments.map((appt) => (
              <article
                key={appt.id}
                className="rounded-xl bg-light-surface-bright border border-light-outline-variant p-5 flex flex-col gap-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex flex-col gap-0.5">
                    <div className="flex items-center gap-2.5">
                      <h2 className="text-base font-bold text-light-on-surface">
                        {appt.patientName}
                      </h2>
                      <span className="text-xs text-light-on-surface-variant">
                        ({appt.patientEmail})
                      </span>
                    </div>
                    <p className="text-sm text-light-on-surface">
                      {appt.doctorName} ·{" "}
                      <span className="text-light-on-surface-variant">
                        {appt.speciality}
                      </span>
                      {appt.reason ? ` · Note: ${appt.reason}` : ""}
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="text-right">
                      <p className="text-sm font-bold text-light-on-surface">
                        {appt.dateLabel}
                      </p>
                      <p className="font-mono text-xs text-light-on-surface-variant tabular-nums">
                        {appt.timeRangeLabel}
                      </p>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold ${
                        appt.status === "BOOKED"
                          ? "bg-light-success-container text-light-on-success-container"
                          : "bg-light-surface-container-high text-light-on-surface-variant"
                      }`}
                    >
                      {appt.status}
                    </span>
                  </div>
                </div>

                {appt.history.length > 0 ? (
                  <div className="pt-3 border-t border-light-outline-variant flex flex-col gap-1.5">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-light-on-surface-variant">
                      <History className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Change history</span>
                    </div>
                    <ul className="flex flex-col gap-1 pl-5 list-disc text-xs text-light-on-surface-variant">
                      {appt.history.map((h) => (
                        <li key={h.id}>
                          <span className="font-bold text-light-on-surface">
                            {h.action}
                          </span>
                          {h.oldLabel ? ` from ${h.oldLabel}` : ""}
                          {h.newLabel ? ` to ${h.newLabel}` : ""} · by{" "}
                          {h.actorName} ({h.createdAtLabel})
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
