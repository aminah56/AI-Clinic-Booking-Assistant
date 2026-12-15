import { getConfig } from "@/config/env";
import { interpreterOutputSchema, type InterpreterOutput } from "./schema";

function extractJsonObject(rawContent: string): unknown {
  const cleaned = rawContent
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    }
    throw new Error("Invalid JSON in model output");
  }
}

/**
 * OpenAI-compatible HTTP adapter (configured for xAI Grok by default)
 * with timeout, single retry, response_format fallback, and backup key rotation.
 * Never touches the database or exposes secrets.
 */
export async function callInterpreterModel(params: {
  systemPrompt: string;
  userMessage: string;
}): Promise<InterpreterOutput | null> {
  const cfg = getConfig();
  const keys = [cfg.AI_API_KEY, cfg.AI_API_KEY_BACKUP]
    .map((k) => k.trim())
    .filter((k) => k.length > 0 && !k.startsWith("TODO_USER_"));

  if (keys.length === 0) {
    return null;
  }

  for (const apiKey of keys) {
    let useResponseFormat = true;

    for (let attempt = 0; attempt < 2; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), cfg.AI_TIMEOUT_MS);

      try {
        const payload: Record<string, unknown> = {
          model: cfg.AI_MODEL,
          temperature: 0,
          messages: [
            { role: "system", content: params.systemPrompt },
            { role: "user", content: params.userMessage },
          ],
        };
        if (useResponseFormat) {
          payload.response_format = { type: "json_object" };
        }

        const res = await fetch(cfg.AI_API_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });

        clearTimeout(timer);

        if (res.status === 401 || res.status === 403 || res.status === 429) {
          // Rotate to backup key
          break;
        }
        if (res.status === 400 && useResponseFormat) {
          // Some OpenAI-compatible / Grok model variants reject response_format; retry once without it
          useResponseFormat = false;
          continue;
        }
        if (!res.ok) {
          continue;
        }

        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const rawContent = data.choices?.[0]?.message?.content;
        if (!rawContent) continue;

        const jsonParsed = extractJsonObject(rawContent);
        const validated = interpreterOutputSchema.safeParse(jsonParsed);
        if (validated.success) {
          return validated.data;
        }
      } catch {
        clearTimeout(timer);
        // Retry once on transient failure / timeout
      }
    }
  }

  return null;
}
