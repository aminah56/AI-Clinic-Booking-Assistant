import { NextResponse } from "next/server";
import { clinicNow } from "@/config/env";
import { getSql } from "@/db/client";

export const runtime = "nodejs";

export async function GET() {
  try {
    const sql = getSql();
    await sql`select 1`;
    const refNow = clinicNow();
    return NextResponse.json({
      ok: true,
      clinicDateLabel: `Clinic date: ${refNow.toFormat("ccc d LLL yyyy")}`,
    });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
