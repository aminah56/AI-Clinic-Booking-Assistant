import { redirect } from "next/navigation";
import { getCurrentSession } from "@/auth/session";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getCurrentSession();
  if (!user) {
    redirect("/login");
  }
  if (user.role === "RECEPTION") {
    redirect("/reception");
  }
  if (user.role === "DOCTOR") {
    redirect("/doctor");
  }
  redirect("/patient");
}
