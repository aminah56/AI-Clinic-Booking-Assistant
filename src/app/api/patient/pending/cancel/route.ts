import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/auth/session";
import { verifyOrigin } from "@/auth/originCheck";
import { cancelPendingAction } from "@/domain/rules";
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

  const cancelled = await cancelPendingAction({
    patientId: auth.user.userId,
    pendingActionId: parsed.data.pendingActionId,
  });

  if (!cancelled) {
    return NextResponse.json(
      { error: "No matching active pending action found." },
      { status: 404 }
    );
  }

  const sql = getSql();
  const msg = "Cancelled proposal. No changes were made to your appointment.";
  await sql`
    insert into chat_messages (patient_id, role, text, meta)
    values (${auth.user.userId}, 'assistant', ${msg}, ${JSON.stringify({ kind: "info", checks: ["pending_cancelled"] })}::jsonb)
  `;

  return NextResponse.json({ ok: true, message: msg });
}
