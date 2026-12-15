import { redirect } from "next/navigation";
import { getCurrentSession } from "@/auth/session";
import { PatientWorkspace } from "@/components/PatientWorkspace";

export const dynamic = "force-dynamic";

export default async function PatientPage() {
  const user = await getCurrentSession();
  if (!user) redirect("/login");
  if (user.role === "RECEPTION") redirect("/reception");
  if (user.role === "DOCTOR") redirect("/doctor");

  return <PatientWorkspace />;
}
