import type { ChatRequest, Message, ProviderEvent } from "./types"
import { fetchWithRetry } from "./retry"
import { sseLines } from "./sse"

function latestUser(messages: Message[]) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message?.role === "user") return message
  }
  return undefined
}

function userContent(message: Extract<Message, { role: "user" }>): unknown {
  if (!message.images?.length) return message.text
  return [
    ...(message.text ? [{ type: "text", text: message.text }] : []),
    ...message.images.map((image) => ({
      type: "image_url",
      image_url: { url: `data:${image.mime};base64,${image.data}` },
    })),
  ]
}

/**
 * Nanobot exposes an OpenAI-shaped agent API, but intentionally owns its own
 * history and tool loop. Send only the latest user turn and correlate OpenLive's
 * conversation with Nanobot through session_id.
 */
export async function* streamNanobot(opts: {
  baseURL: string
  apiKey?: string
  req: ChatRequest
  signal: AbortSignal
}): AsyncGenerator<ProviderEvent> {
  const { baseURL, apiKey, req, signal } = opts
  const user = latestUser(req.messages)
  if (!user) throw new Error("Nanobot requests require a user message")

  const body: Record<string, unknown> = {
    messages: [{ role: "user", content: userContent(user) }],
    stream: true,
    stream_options: { include_usage: true },
  }
  // The stable fallback name is intentionally omitted so stock Nanobot builds
  // can use their configured model without needing the companion alias support.
  if (req.model && req.model !== "nanobot") body.model = req.model
  if (req.sessionId) body.session_id = req.sessionId

  // Agent turns can execute side effects. Do not automatically replay a request
  // after a transport failure because the first attempt may already be running.
  const res = await fetchWithRetry(
    `${baseURL.replace(/\/$/, "")}/chat/completions`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(apiKey ? { authorization: ["Bearer", apiKey].join(" ") } : {}),
      },
      body: JSON.stringify(body),
      signal,
      redirect: "error",
    },
    signal,
    { retries: 0 },
  )
  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => "")
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 400) || res.statusText}`)
  }
  const responseSession = res.headers.get("x-nanobot-session-id")
  if (responseSession && req.sessionId && responseSession !== req.sessionId)
    throw new Error(`Nanobot replied for session "${responseSession}", expected "${req.sessionId}"`)
  const contentType = res.headers.get("content-type") ?? ""
  if (!contentType.toLowerCase().includes("text/event-stream"))
    throw new Error(`Nanobot returned ${contentType || "an unknown content type"}, expected text/event-stream`)

  let stopReason = "stop"
  let completed = false
  for await (const line of sseLines(res.body)) {
    if (!line.startsWith("data:")) continue
    const payload = line.slice(5).trim()
    if (!payload) continue
    if (payload === "[DONE]") { completed = true; break }

    let event: any
    try { event = JSON.parse(payload) } catch { continue }
    if (event.usage) {
      yield {
        type: "usage",
        input: event.usage.prompt_tokens ?? 0,
        output: event.usage.completion_tokens ?? 0,
      }
    }
    const choice = event.choices?.[0]
    if (!choice) continue
    if (choice.delta?.content) yield { type: "text", delta: choice.delta.content }
    if (choice.finish_reason) {
      stopReason = choice.finish_reason
      completed = true
    }
  }
  if (!completed) throw new Error("Nanobot stream ended before a completion marker")
  yield { type: "done", stopReason }
}
