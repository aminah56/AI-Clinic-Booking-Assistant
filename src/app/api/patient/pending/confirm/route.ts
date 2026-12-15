import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/auth/session";
import { verifyOrigin } from "@/auth/originCheck";
import { confirmPendingAction } from "@/domain/rules";
import { getSql } from "@/db/client";

export const runtime = "nodejs";

const bodySchema = z.object({
  pendingActionId: z.string().uuid(),
});

export async function POST(req: NextRequest) {
  if (!verifyOrigin(req)) {
    return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  }

  const auth = await requireRole(["PATIENT"]);
  if ("error" in auth) {
    return NextResponse.json(
      { error: auth.error },
      { status: auth.error === "UNAUTHORIZED" ? 401 : 403 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid pendingActionId" }, { status: 400 });
  }

  const result = await confirmPendingAction({
    patientId: auth.user.userId,
    pendingActionId: parsed.data.pendingActionId,
  });

  const sql = getSql();
  if (!result.ok) {
    await sql`
      insert into chat_messages (patient_id, role, text, meta)
      values (${auth.user.userId}, 'assistant', ${result.message}, ${JSON.stringify({ kind: "info", checks: ["confirm_failed"] })}::jsonb)
    `;
    const status =
      result.code === "NOT_FOUND"
        ? 404
        : result.code === "SLOT_TAKEN" || result.code === "STALE_APPOINTMENT"
          ? 409
          : 400;
    return NextResponse.json(result, { status });
  }

  const msg =
    result.action === "BOOK"
      ? "Your appointment has been confirmed and saved to the clinic schedule."
      : result.action === "RESCHEDULE"
        ? "Your appointment has been rescheduled and synced with reception."
        : "Your appointment has been cancelled and the slot has been released.";

  await sql`
    insert into chat_messages (patient_id, role, text, meta)
    values (${auth.user.userId}, 'assistant', ${msg}, ${JSON.stringify({ kind: "info", checks: ["confirmed_in_db"] })}::jsonb)
  `;

  return NextResponse.json({ ok: true, action: result.action, appointmentId: result.appointmentId, message: msg });
}
