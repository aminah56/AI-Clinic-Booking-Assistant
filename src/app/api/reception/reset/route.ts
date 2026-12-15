import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/auth/session";
import { verifyOrigin } from "@/auth/originCheck";
import { getConfig } from "@/config/env";
import { resetAppointments } from "@/db/seedCore";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  if (!verifyOrigin(req)) {
    return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  }

  const auth = await requireRole(["RECEPTION"]);
  if ("error" in auth) {
    return NextResponse.json(
      { error: auth.error },
      { status: auth.error === "UNAUTHORIZED" ? 401 : 403 }
    );
  }

  const cfg = getConfig();
  if (!cfg.ALLOW_DEMO) {
    return NextResponse.json(
      { error: "Demo reset is disabled when ALLOW_DEMO is false." },
      { status: 403 }
    );
  }

  await resetAppointments();
  return NextResponse.json({
    ok: true,
    message: "Demo data reset to the 3 initial appointments.",
  });
}
