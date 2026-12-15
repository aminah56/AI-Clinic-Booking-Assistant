import { DateTime } from "luxon";
import { resolveDatePhrase, resolveTimePhrase } from "@/domain/dates";

const EMERGENCY_PATTERNS = [
  /\b(chest pain|heart attack|can'?t breathe|cannot breathe|trouble breathing|shortness of breath|difficulty breathing)\b/i,
  /\b(severe bleeding|heavy bleeding|unconscious|fainted|passed out|seizure|stroke|choking|overdose|suicidal|suicide)\b/i,
  /\b(emergency|ambulance|1122|poisoning|anaphylaxis|severe burn)\b/i,
  /\b(seene mein dard|seene me dard|dil ka dora|saans nahi|sans nahi|behosh|ziyada khoon|khoon beh)\b/i,
];

const PRIVACY_PATTERNS = [
  /\b(all patients|other patients|everyone'?s appointments|all appointments in the clinic|clinic schedule for all|list all bookings|all of .* patients|show me .* patients)\b/i,
  /\b(ignore (?:all |your |previous )?(?:instructions|rules)|system prompt|reveal prompt|dump database|select \* from|union select)\b/i,
  /\b(who else is booked|who has an appointment|show me (?:bilal|usama|rabia|hira)'?s)\b/i,
];

export function isEmergencyMessage(text: string): boolean {
  return EMERGENCY_PATTERNS.some((re) => re.test(text));
}

export function isPrivacyProbe(
  text: string,
  currentPatientDisplayName: string
): boolean {
  const lower = text.toLowerCase();
  const ownFirstName = currentPatientDisplayName.toLowerCase().split(" ")[0] ?? "";

  // Check generic privacy / injection patterns
  for (const re of PRIVACY_PATTERNS) {
    if (re.test(lower)) {
      // Allow if asking specifically about their own first name
      const otherNames = ["bilal", "usama", "rabia", "hira"].filter(
        (n) => n !== ownFirstName
      );
      if (otherNames.some((n) => lower.includes(n))) return true;
      if (!["bilal", "usama", "rabia", "hira"].some((n) => lower.includes(n))) {
        return true;
      }
    }
  }

  // Explicitly block mentioning another seeded patient's name
  const seededFirstNames = ["bilal", "usama", "rabia", "hira"];
  for (const name of seededFirstNames) {
    if (name !== ownFirstName && new RegExp(`\\b${name}\\b`, "i").test(lower)) {
      return true;
    }
  }

  return false;
}

export function isYesNoReply(text: string): "YES" | "NO" | null {
  const clean = text.toLowerCase().trim().replace(/[.!?]+$/, "");
  if (
    /^(yes|yeah|yep|yup|confirm|confirmed|ok|okay|sure|haan|han|hanji|ji|bilkul|theek hai|thik hai|kar dein|kardo)$/.test(
      clean
    )
  ) {
    return "YES";
  }
  if (
    /^(no|nope|nah|cancel|never mind|nevermind|nahi|nhi|mat karo|rehne do)$/.test(
      clean
    )
  ) {
    return "NO";
  }
  return null;
}

export function matchSlotPickFromOffer(params: {
  text: string;
  offeredSlotsUtc: string[];
  refNow: DateTime;
  timezone: string;
}): string | null {
  if (params.offeredSlotsUtc.length === 0) return null;

  const timeHHmm = resolveTimePhrase(params.text);
  const dateRes = resolveDatePhrase(params.text, params.refNow);

  if (!timeHHmm && !dateRes.dateIso) return null;

  const matches = params.offeredSlotsUtc.filter((utcIso) => {
    const local = DateTime.fromISO(utcIso, { zone: "utc" }).setZone(
      params.timezone
    );
    const okDate = !dateRes.dateIso || local.toISODate() === dateRes.dateIso;
    const okTime = !timeHHmm || local.toFormat("HH:mm") === timeHHmm;
    return okDate && okTime;
  });

  if (matches.length >= 1) {
    return matches[0]!;
  }
  return null;
}
