"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { DateTime } from "luxon";
import {
  AlertTriangle,
  ArrowUp,
  Calendar,
  Check,
  Loader2,
  Stethoscope,
  X,
} from "lucide-react";
import { ClinicHeader } from "./ClinicHeader";

interface OfferedSlotItem {
  utcIso: string;
  dateLabel: string;
  timeLabel: string;
  timeRangeLabel: string;
}

interface PendingActionDTO {
  id: string;
  type: "BOOK" | "RESCHEDULE" | "CANCEL";
  appointmentId: string | null;
  doctorId: string | null;
  doctorName: string;
  speciality: string;
  oldStartAt: string | null;
  newStartAt: string | null;
  status: string;
  expiresAt: string;
}

interface ChatMessageDTO {
  id: string;
  role: "user" | "assistant";
  text: string;
  createdAt: string;
  meta: {
    kind?: string;
    slotItems?: OfferedSlotItem[];
  };
}

interface AppointmentDTO {
  id: string;
  doctorId: string;
  doctorName: string;
  speciality: string;
  specialityKey: string;
  startAtUtc: string;
  dateLabel: string;
  timeRangeLabel: string;
  status: string;
  reason: string | null;
}

interface DoctorDTO {
  id: string;
  name: string;
  speciality: string;
  specialityKey: string;
  schedules: Array<{ weekday: number; startTime: string; endTime: string }>;
}

interface PatientStateDTO {
  user: { id: string; email: string; displayName: string; role: string };
  clinicDateLabel: string;
  timezone: string;
  doctors: DoctorDTO[];
  appointments: AppointmentDTO[];
  messages: ChatMessageDTO[];
  pendingAction: PendingActionDTO | null;
}

const WEEKDAY_SHORT: Record<number, string> = {
  1: "Mon",
  2: "Tue",
  3: "Wed",
  4: "Thu",
  5: "Fri",
  6: "Sat",
  7: "Sun",
};

function formatDoctorScheduleSummary(doc: DoctorDTO): string {
  const days = doc.schedules.map((s) => WEEKDAY_SHORT[s.weekday] ?? "").join(", ");
  const first = doc.schedules[0];
  if (!first) return days;
  return `${days} · ${first.startTime}–${first.endTime}`;
}

function formatSlotParts(utcIso: string | null, tz: string) {
  if (!utcIso) return { date: "", timeRange: "" };
  const local = DateTime.fromISO(utcIso, { zone: "utc" }).setZone(tz);
  const end = local.plus({ minutes: 30 });
  return {
    date: local.toFormat("ccc d LLL yyyy"),
    timeRange: `${local.toFormat("HH:mm")}–${end.toFormat("HH:mm")}`,
  };
}

const SUGGESTIONS = [
  "Book a dentist appointment on Wednesday at 4 PM",
  "Move my appointment to Friday",
  "What slots are open with Dr. Amna on Thursday?",
  "Show my appointments",
];

export function PatientWorkspace() {
  const [state, setState] = useState<PatientStateDTO | null>(null);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [acting, setActing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);

  const loadState = useCallback(async () => {
    const res = await fetch("/api/patient/state", { cache: "no-store" });
    if (res.status === 401) {
      window.location.href = "/login";
      return;
    }
    if (!res.ok) {
      setError("Failed to load clinic schedule.");
      return;
    }
    const data = (await res.json()) as PatientStateDTO;
    setState(data);
  }, []);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [state?.messages.length, state?.pendingAction?.id]);

  async function sendChat(text: string, selectedSlotUtc?: string) {
    if (!text.trim() || sending) return;
    setError(null);
    setSending(true);
    try {
      const res = await fetch("/api/patient/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: text.trim(),
          selectedSlotUtc: selectedSlotUtc ?? null,
        }),
      });
      if (!res.ok) {
        const errData = (await res.json()) as { error?: string };
        setError(errData.error ?? "Unable to process your request.");
      }
      await loadState();
    } catch {
      setError("Network error sending message.");
    } finally {
      setSending(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const val = input.trim();
    if (!val) return;
    setInput("");
    void sendChat(val);
  }

  async function handleConfirmPending() {
    if (!state?.pendingAction || acting) return;
    setError(null);
    setActing(true);
    try {
      const res = await fetch("/api/patient/pending/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pendingActionId: state.pendingAction.id }),
      });
      if (!res.ok) {
        const errData = (await res.json()) as { message?: string; error?: string };
        setError(errData.message ?? errData.error ?? "Could not confirm action.");
      }
      await loadState();
    } finally {
      setActing(false);
    }
  }

  async function handleCancelPending() {
    if (!state?.pendingAction || acting) return;
    setError(null);
    setActing(true);
    try {
      await fetch("/api/patient/pending/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pendingActionId: state.pendingAction.id }),
      });
      await loadState();
    } finally {
      setActing(false);
    }
  }

  if (!state) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-light-surface">
        <div className="flex items-center gap-2 text-sm text-light-on-surface-variant">
          <Loader2 className="w-4 h-4 animate-spin text-light-primary" />
          <span>Loading your ShifaCare portal...</span>
        </div>
      </div>
    );
  }

  const tz = state.timezone;
  const pending = state.pendingAction;
  const oldParts = pending ? formatSlotParts(pending.oldStartAt, tz) : null;
  const newParts = pending ? formatSlotParts(pending.newStartAt, tz) : null;

  return (
    <div className="min-h-screen flex flex-col bg-light-surface">
      <ClinicHeader
        clinicDateLabel={state.clinicDateLabel}
        user={state.user}
        subtitle="Patient Portal"
      />

      <main className="flex-1 max-w-[1360px] w-full mx-auto px-6 py-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Pane: Appointment Desk */}
          <section
            aria-label="Scheduling Assistant"
            className="lg:col-span-7 flex flex-col rounded-2xl bg-light-surface-bright border border-light-outline-variant overflow-hidden shadow-xs"
          >
            <div className="px-6 py-4 border-b border-light-outline-variant flex items-center justify-between gap-4">
              <div>
                <h1 className="font-headline text-[22px] font-medium text-light-on-surface">
                  Appointment Desk
                </h1>
                <p className="text-xs text-light-on-surface-variant">
                  Book, reschedule, or cancel in English or Roman Urdu. Nothing
                  is finalized until you confirm.
                </p>
              </div>
              <span
                role="status"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-light-success-container text-light-on-success-container shrink-0"
              >
                <span
                  className="w-1.5 h-1.5 rounded-full bg-light-success"
                  aria-hidden="true"
                />
                <span className="text-xs font-bold">Open</span>
              </span>
            </div>

            {/* Thread */}
            <div className="p-6 flex flex-col gap-5 min-h-[480px] max-h-[620px] overflow-y-auto">
              {state.messages.length === 0 ? (
                <div className="rounded-xl bg-light-surface-container-low border border-light-outline-variant p-5 flex flex-col gap-2">
                  <p className="text-sm font-bold text-light-on-surface">
                    Welcome, {state.user.displayName}
                  </p>
                  <p className="text-sm text-light-on-surface-variant leading-relaxed">
                    Tell us which doctor you would like to see and your preferred
                    day or time. You can also ask to move or cancel an existing
                    visit.
                  </p>
                </div>
              ) : null}

              {state.messages.map((msg) => {
                if (msg.role === "user") {
                  return (
                    <div
                      key={msg.id}
                      className="flex flex-col gap-1 items-end"
                    >
                      <span className="text-[11px] font-bold text-light-on-surface-variant">
                        {state.user.displayName}
                      </span>
                      <div className="max-w-prose rounded-2xl rounded-tr-sm bg-light-primary text-light-on-primary px-4 py-2.5 text-[15px]">
                        {msg.text}
                      </div>
                    </div>
                  );
                }

                const slotItems = msg.meta?.slotItems ?? [];

                return (
                  <div
                    key={msg.id}
                    className="flex flex-col gap-2.5 items-start"
                  >
                    <div className="flex items-center gap-2">
                      <span className="w-5 h-5 rounded-full bg-light-surface-variant text-light-primary inline-flex items-center justify-center shrink-0">
                        <Stethoscope className="w-3 h-3" aria-hidden="true" />
                      </span>
                      <span className="text-xs font-bold text-light-on-surface">
                        ShifaCare Desk
                      </span>
                    </div>

                    <div className="max-w-prose rounded-2xl rounded-tl-sm bg-light-surface-container-low border border-light-outline-variant px-4 py-3 text-[15px] leading-relaxed text-light-on-surface whitespace-pre-line">
                      {msg.text}
                    </div>

                    {slotItems.length > 0 ? (
                      <div className="flex flex-wrap gap-2 pt-0.5">
                        {slotItems.map((slot) => (
                          <button
                            key={slot.utcIso}
                            type="button"
                            disabled={sending}
                            onClick={() =>
                              void sendChat(
                                `${slot.dateLabel} ${slot.timeLabel}`,
                                slot.utcIso
                              )
                            }
                            className="rounded-lg bg-light-surface-bright border border-light-outline-variant px-3 py-1.5 text-left transition-colors hover:border-light-primary hover:bg-light-surface-variant cursor-pointer"
                          >
                            <div className="text-[11px] font-bold text-light-on-surface-variant">
                              {slot.dateLabel}
                            </div>
                            <div className="font-mono text-xs font-medium text-light-primary tabular-nums">
                              {slot.timeRangeLabel}
                            </div>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}

              {/* Active Pending Confirmation Card */}
              {pending ? (
                <article
                  aria-label="Confirmation required"
                  className="w-full rounded-xl bg-light-surface-bright border-2 border-light-primary p-5 flex flex-col gap-4 shadow-sm"
                >
                  <header className="flex items-start justify-between gap-4">
                    <div>
                      <h3 className="text-base font-bold text-light-on-surface">
                        {pending.type === "BOOK"
                          ? "Confirm new appointment"
                          : pending.type === "RESCHEDULE"
                            ? "Confirm appointment reschedule"
                            : "Confirm appointment cancellation"}
                      </h3>
                      <p className="text-xs text-light-on-surface-variant">
                        Review the details below before saving
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-light-warning-container text-light-on-warning-container shrink-0">
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-light-warning"
                        aria-hidden="true"
                      />
                      <span className="text-xs font-bold">
                        Pending confirmation
                      </span>
                    </span>
                  </header>

                  {pending.type === "RESCHEDULE" && oldParts && newParts ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="rounded-lg bg-light-surface-container-low p-3 border border-light-outline-variant">
                        <span className="text-[11px] font-bold uppercase text-light-on-surface-variant">
                          Current slot
                        </span>
                        <p className="text-sm font-bold text-light-on-surface-variant line-through mt-0.5">
                          {oldParts.date}
                        </p>
                        <p className="font-mono text-xs text-light-on-surface-variant tabular-nums">
                          {oldParts.timeRange}
                        </p>
                      </div>
                      <div className="rounded-lg bg-light-surface-variant p-3 border border-light-primary">
                        <span className="text-[11px] font-bold uppercase text-light-primary">
                          New slot
                        </span>
                        <p className="text-sm font-bold text-light-on-surface mt-0.5">
                          {newParts.date}
                        </p>
                        <p className="font-mono text-xs text-light-primary tabular-nums">
                          {newParts.timeRange}
                        </p>
                      </div>
                    </div>
                  ) : pending.type === "BOOK" && newParts ? (
                    <div className="rounded-lg bg-light-surface-variant p-3 border border-light-primary">
                      <span className="text-[11px] font-bold uppercase text-light-primary">
                        Appointment slot
                      </span>
                      <p className="text-sm font-bold text-light-on-surface mt-0.5">
                        {newParts.date}
                      </p>
                      <p className="font-mono text-xs text-light-primary tabular-nums">
                        {newParts.timeRange}
                      </p>
                    </div>
                  ) : oldParts ? (
                    <div className="rounded-lg bg-light-error-container p-3 border border-light-error">
                      <span className="text-[11px] font-bold uppercase text-light-on-error-container">
                        Appointment to cancel
                      </span>
                      <p className="text-sm font-bold text-light-on-error-container mt-0.5">
                        {oldParts.date}
                      </p>
                      <p className="font-mono text-xs text-light-on-error-container tabular-nums">
                        {oldParts.timeRange}
                      </p>
                    </div>
                  ) : null}

                  <div className="text-xs text-light-on-surface-variant pt-1 border-t border-light-outline-variant">
                    {pending.doctorName} · {pending.speciality}
                  </div>

                  <footer className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={acting}
                      onClick={() => void handleConfirmPending()}
                      className="inline-flex items-center gap-1.5 rounded-full bg-light-primary text-light-on-primary px-5 py-2 text-sm font-bold transition-colors hover:bg-light-primary-container disabled:opacity-60 cursor-pointer"
                    >
                      <Check className="w-4 h-4" aria-hidden="true" />
                      <span>
                        {acting
                          ? "Saving..."
                          : pending.type === "BOOK"
                            ? "Confirm booking"
                            : pending.type === "RESCHEDULE"
                              ? "Confirm reschedule"
                              : "Confirm cancellation"}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={acting}
                      onClick={() => void handleCancelPending()}
                      className="inline-flex items-center gap-1.5 rounded-full bg-light-surface-bright text-light-on-surface border border-light-outline-variant px-5 py-2 text-sm font-bold transition-colors hover:bg-light-surface-container-low disabled:opacity-60 cursor-pointer"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                      <span>
                        {pending.type === "BOOK"
                          ? "Cancel"
                          : "Keep current slot"}
                      </span>
                    </button>
                  </footer>
                </article>
              ) : null}

              {sending ? (
                <div className="flex items-center gap-2 rounded-lg bg-light-surface-container-low px-3.5 py-2 border border-light-outline-variant self-start text-xs text-light-on-surface-variant">
                  <Loader2 className="w-4 h-4 animate-spin text-light-primary" />
                  <span>Checking doctor availability...</span>
                </div>
              ) : null}

              {error ? (
                <div
                  role="alert"
                  className="rounded-lg bg-light-error-container px-3.5 py-2 text-xs font-bold text-light-on-error-container"
                >
                  {error}
                </div>
              ) : null}

              <div ref={threadEndRef} />
            </div>

            {/* Composer */}
            <div className="p-4 bg-light-surface-container-low border-t border-light-outline-variant flex flex-col gap-2.5">
              {state.messages.length === 0 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {SUGGESTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => setInput(q)}
                      className="rounded-full bg-light-surface-bright border border-light-outline-variant px-3 py-1 text-xs text-light-on-surface hover:border-light-primary transition-colors cursor-pointer"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              ) : null}

              <form
                onSubmit={handleSubmit}
                className="flex items-center gap-2 rounded-xl bg-light-surface-bright border border-light-outline-variant px-3.5 py-1.5 focus-within:border-light-primary focus-within:ring-1 focus-within:ring-light-primary"
              >
                <label htmlFor="chat-input" className="sr-only">
                  Ask to book, reschedule, or cancel
                </label>
                <input
                  id="chat-input"
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Type a request in English or Roman Urdu..."
                  className="flex-1 bg-transparent text-sm text-light-on-surface placeholder:text-light-on-surface-variant focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={sending || !input.trim()}
                  aria-label="Send message"
                  className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-light-primary text-light-on-primary hover:bg-light-primary-container disabled:opacity-50 shrink-0 cursor-pointer"
                >
                  <ArrowUp className="w-4 h-4" aria-hidden="true" />
                </button>
              </form>
            </div>
          </section>

          {/* Right Pane: My Appointments & Clinic Doctors */}
          <aside className="lg:col-span-5 flex flex-col gap-6">
            <section
              aria-label="My appointments"
              className="rounded-2xl bg-light-surface-bright border border-light-outline-variant p-6 flex flex-col gap-4"
            >
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-2">
                  <h2 className="font-headline text-[22px] font-medium text-light-on-surface">
                    My appointments
                  </h2>
                  <span className="inline-flex items-center justify-center min-w-[24px] h-6 px-2 rounded-full bg-light-surface-container-high text-xs font-bold tabular-nums">
                    {state.appointments.length}
                  </span>
                </div>
              </div>

              {state.appointments.length === 0 ? (
                <div className="rounded-xl bg-light-surface-container-low border border-light-outline-variant p-4 text-sm text-light-on-surface-variant">
                  You have no upcoming appointments. Type a request on the left
                  to book a visit.
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  {state.appointments.map((appt) => (
                    <article
                      key={appt.id}
                      className="rounded-xl bg-light-surface-container-low border border-light-outline-variant p-4 flex flex-col gap-2.5"
                    >
                      <header className="flex items-start justify-between gap-3">
                        <div>
                          <h3 className="text-base font-bold text-light-on-surface">
                            {appt.doctorName}
                          </h3>
                          <p className="text-xs text-light-on-surface-variant">
                            {appt.speciality}
                            {appt.reason ? ` · Note: ${appt.reason}` : ""}
                          </p>
                        </div>
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-light-success-container text-light-on-success-container shrink-0">
                          <span
                            className="w-1.5 h-1.5 rounded-full bg-light-success"
                            aria-hidden="true"
                          />
                          <span className="text-xs font-bold">Confirmed</span>
                        </span>
                      </header>

                      <div className="flex items-center justify-between gap-3 pt-2 border-t border-light-outline-variant">
                        <div className="flex items-center gap-1.5">
                          <Calendar
                            className="w-4 h-4 text-light-primary"
                            aria-hidden="true"
                          />
                          <span className="text-sm font-bold text-light-on-surface">
                            {appt.dateLabel}
                          </span>
                        </div>
                        <span className="font-mono text-xs font-medium text-light-on-surface tabular-nums">
                          {appt.timeRangeLabel}
                        </span>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>

            <section
              aria-label="Clinic doctors and hours"
              className="rounded-2xl bg-light-surface-bright border border-light-outline-variant p-6 flex flex-col gap-4"
            >
              <div>
                <h2 className="text-lg font-bold text-light-on-surface">
                  Clinic doctors &amp; hours
                </h2>
                <p className="text-xs text-light-on-surface-variant">
                  30-minute appointments · Closed Saturday &amp; Sunday
                </p>
              </div>

              <div className="flex flex-col divide-y divide-light-outline-variant">
                {state.doctors.map((doc) => (
                  <div
                    key={doc.id}
                    className="py-2.5 flex items-center justify-between gap-3"
                  >
                    <div>
                      <p className="text-sm font-bold text-light-on-surface">
                        {doc.name}
                      </p>
                      <p className="text-xs text-light-on-surface-variant">
                        {doc.speciality}
                      </p>
                    </div>
                    <span className="font-mono text-[11px] font-medium text-light-on-surface tabular-nums text-right">
                      {formatDoctorScheduleSummary(doc)}
                    </span>
                  </div>
                ))}
              </div>

              <div className="rounded-lg bg-light-error-container px-3.5 py-2.5 flex items-center gap-2.5">
                <AlertTriangle
                  className="w-4 h-4 text-light-on-error-container shrink-0"
                  aria-hidden="true"
                />
                <span className="text-xs text-light-on-error-container">
                  Medical emergency? Do not wait for an appointment — call{" "}
                  <strong>1122</strong> or go to the nearest emergency
                  department.
                </span>
              </div>
            </section>
          </aside>
        </div>
      </main>
    </div>
  );
}
