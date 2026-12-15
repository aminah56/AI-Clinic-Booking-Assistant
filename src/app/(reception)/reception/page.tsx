import { redirect } from "next/navigation";
import { getCurrentSession } from "@/auth/session";
import { ReceptionWorkspace } from "@/components/ReceptionWorkspace";

export const dynamic = "force-dynamic";

export default async function ReceptionPage() {
  const user = await getCurrentSession();
  if (!user) redirect("/login");
  if (user.role === "PATIENT") redirect("/patient");
  if (user.role === "DOCTOR") redirect("/doctor");

  return (
    <ReceptionWorkspace
      user={{
        displayName: user.displayName,
        email: user.email,
        role: user.role,
      }}
    />
  );
}
