import { getSql } from "../src/db/client";
import { resetAppointments, seedStatic } from "../src/db/seedCore";

export { seedStatic, resetAppointments };

async function main() {
  await seedStatic();
  await resetAppointments();
  console.log("Database seeded successfully.");
  await getSql().end();
}

main().catch((err) => {
  console.error("Seed failed:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
