import { NextResponse } from "next/server";
import { getCurrentSession } from "@/auth/session";
import { clinicNow } from "@/config/env";

export const runtime = "nodejs";

export async function GET() {
  const user = await getCurrentSession();
  const refNow = clinicNow();
  if (!user) {
    return NextResponse.json(
      {
        user: null,
        clinicDateLabel: `Clinic date: ${refNow.toFormat("ccc d LLL yyyy")}`,
      },
      { status: 401 }
    );
  }
  return NextResponse.json({
    user: {
      id: user.userId,
      email: user.email,
      role: user.role,
      displayName: user.displayName,
    },
    clinicDateLabel: `Clinic date: ${refNow.toFormat("ccc d LLL yyyy")}`,
  });
}
