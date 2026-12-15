import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/auth/session";
import { verifyOrigin } from "@/auth/originCheck";
import { checkRateLimit } from "@/auth/rateLimit";
import { runChatMessage } from "@/chat/pipeline";

export const runtime = "nodejs";

const chatBodySchema = z.object({
  text: z.string().trim().min(1, "Message cannot be empty").max(2000),
  selectedSlotUtc: z.string().datetime().optional().nullable(),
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

  const rl = await checkRateLimit(`chat:${auth.user.userId}`, 30, 60);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many messages. Please wait a moment." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = chatBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Please enter a valid message (max 2000 characters)." },
      { status: 400 }
    );
  }

  const result = await runChatMessage({
    patientId: auth.user.userId,
    patientName: auth.user.displayName,
    text: parsed.data.text,
    selectedSlotUtc: parsed.data.selectedSlotUtc ?? null,
  });

  return NextResponse.json(result);
}
