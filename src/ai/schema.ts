import { z } from "zod";

export const interpreterIntentSchema = z.enum([
  "BOOK",
  "RESCHEDULE",
  "CANCEL",
  "CHECK_SLOTS",
  "LIST_MY_APPOINTMENTS",
  "CLARIFY",
]);

export const interpreterOutputSchema = z.object({
  intent: interpreterIntentSchema,
  specialityKey: z
    .enum(["gp", "dentist", "paediatrician"])
    .nullable()
    .optional(),
  doctorName: z.string().max(100).nullable().optional(),
  datePhrase: z.string().max(60).nullable().optional(),
  resolvedDateIso: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  timeHHmm: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .nullable()
    .optional(),
  appointmentId: z.string().uuid().nullable().optional(),
  clarificationQuestion: z.string().max(300).nullable().optional(),
});

export type InterpreterOutput = z.infer<typeof interpreterOutputSchema>;
