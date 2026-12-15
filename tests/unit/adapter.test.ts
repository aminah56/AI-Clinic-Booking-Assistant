import { afterEach, describe, expect, it, vi } from "vitest";
import { resetConfigCacheForTests } from "@/config/env";
import { callInterpreterModel } from "@/ai/adapter";

describe("AI adapter (Grok / OpenAI-compatible)", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    resetConfigCacheForTests();
    vi.restoreAllMocks();
  });

  it("reads GROK_API_KEY and calls xAI Grok endpoint by default", async () => {
    process.env.GROK_API_KEY = "xai-test-key";
    resetConfigCacheForTests();

    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  intent: "BOOK",
                  specialityKey: "dentist",
                  resolvedDateIso: "2026-12-16",
                  timeHHmm: "16:00",
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const out = await callInterpreterModel({
      systemPrompt: "sys",
      userMessage: "Book dentist tomorrow at 4",
    });

    expect(out?.intent).toBe("BOOK");
    expect(out?.specialityKey).toBe("dentist");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.x.ai/v1/chat/completions");
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer xai-test-key");
  });

  it("retries without response_format if endpoint returns 400", async () => {
    process.env.GROK_API_KEY = "xai-test-key";
    resetConfigCacheForTests();

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("bad response_format", { status: 400 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: '```json\n{"intent":"CANCEL"}\n```',
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

    const out = await callInterpreterModel({
      systemPrompt: "sys",
      userMessage: "Cancel my appointment",
    });

    expect(out?.intent).toBe("CANCEL");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondBody = JSON.parse(String(fetchMock.mock.calls[1]![1]?.body));
    expect(secondBody.response_format).toBeUndefined();
  });

  it("rotates to AI_API_KEY_BACKUP on 401", async () => {
    process.env.GROK_API_KEY = "xai-bad-key";
    process.env.AI_API_KEY_BACKUP = "xai-backup-key";
    resetConfigCacheForTests();

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("unauthorized", { status: 401 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"intent":"LIST_MY_APPOINTMENTS"}' } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

    const out = await callInterpreterModel({
      systemPrompt: "sys",
      userMessage: "Show my appointments",
    });

    expect(out?.intent).toBe("LIST_MY_APPOINTMENTS");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondHeaders = fetchMock.mock.calls[1]![1]?.headers as Record<string, string>;
    expect(secondHeaders.Authorization).toBe("Bearer xai-backup-key");
  });
});
