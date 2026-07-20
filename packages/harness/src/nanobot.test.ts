import { afterEach, describe, expect, it, vi } from "vitest"
import { streamNanobot } from "./nanobot"
import { normalizeNanobotBaseURL } from "./registry"
import type { ChatRequest } from "./types"

const request: ChatRequest = {
  model: "nanobot",
  sessionId: "chat-42",
  messages: [
    { role: "system", text: "OpenLive system prompt" },
    { role: "user", text: "old question" },
    { role: "assistant", text: "old answer" },
    {
      role: "user",
      text: "what is on screen?",
      images: [{ mime: "image/jpeg", data: "aW1hZ2U=" }],
    },
  ],
  tools: [{ name: "look", description: "capture a frame", parameters: { type: "object" } }],
}

afterEach(() => vi.unstubAllGlobals())

describe("Nanobot provider adapter", () => {
  it("allows plaintext only for loopback endpoints", () => {
    expect(normalizeNanobotBaseURL("http://127.0.0.1:8900")).toBe("http://127.0.0.1:8900/v1")
    expect(normalizeNanobotBaseURL("https://nanobot.example/v1")).toBe("https://nanobot.example/v1")
    expect(() => normalizeNanobotBaseURL("http://nanobot.example/v1")).toThrow("must use https")
  })

  it("sends one session-aware user turn and normalizes streamed text and usage", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body))
      expect(body).toEqual({
        messages: [{
          role: "user",
          content: [
            { type: "text", text: "what is on screen?" },
            { type: "image_url", image_url: { url: "data:image/jpeg;base64,aW1hZ2U=" } },
          ],
        }],
        stream: true,
        stream_options: { include_usage: true },
        session_id: "chat-42",
      })
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer secret")
      expect(init?.redirect).toBe("error")
      const sse = [
        'data: {"choices":[{"delta":{"content":"Hello "},"finish_reason":null}]}',
        'data: {"choices":[{"delta":{"content":"there"},"finish_reason":null}]}',
        'data: {"usage":{"prompt_tokens":12,"completion_tokens":3,"total_tokens":15},"choices":[]}',
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}',
        "data: [DONE]",
        "",
      ].join("\n\n")
      return new Response(sse, {
        status: 200,
        headers: {
          "content-type": "text/event-stream",
          "x-nanobot-session-id": "chat-42",
        },
      })
    })
    vi.stubGlobal("fetch", fetchMock)

    const events = []
    for await (const event of streamNanobot({
      baseURL: "https://nanobot.example/v1/",
      apiKey: "secret",
      req: request,
      signal: new AbortController().signal,
    })) events.push(event)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://nanobot.example/v1/chat/completions")
    expect(events).toEqual([
      { type: "text", delta: "Hello " },
      { type: "text", delta: "there" },
      { type: "usage", input: 12, output: 3 },
      { type: "done", stopReason: "stop" },
    ])
  })

  it("does not retry an agent turn after a server failure", async () => {
    const fetchMock = vi.fn(async () => new Response("busy", { status: 503 }))
    vi.stubGlobal("fetch", fetchMock)

    const consume = async () => {
      for await (const _event of streamNanobot({
        baseURL: "http://127.0.0.1:8900/v1",
        req: request,
        signal: new AbortController().signal,
      })) {
        // consume
      }
    }

    await expect(consume()).rejects.toThrow("HTTP 503")
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("rejects an HTTP 200 stream that ends without a completion marker", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(
      'data: {"choices":[{"delta":{"content":"partial"},"finish_reason":null}]}\n\n',
      { status: 200, headers: { "content-type": "text/event-stream" } },
    )))

    const consume = async () => {
      for await (const _event of streamNanobot({
        baseURL: "http://127.0.0.1:8900/v1",
        req: request,
        signal: new AbortController().signal,
      })) {
        // consume
      }
    }

    await expect(consume()).rejects.toThrow("ended before a completion marker")
  })

  it("rejects a response correlated to a different Nanobot session", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(
      "data: [DONE]\n\n",
      {
        status: 200,
        headers: {
          "content-type": "text/event-stream",
          "x-nanobot-session-id": "another-chat",
        },
      },
    )))

    const consume = async () => {
      for await (const _event of streamNanobot({
        baseURL: "http://127.0.0.1:8900/v1",
        req: request,
        signal: new AbortController().signal,
      })) {
        // consume
      }
    }

    await expect(consume()).rejects.toThrow('expected "chat-42"')
  })
})
