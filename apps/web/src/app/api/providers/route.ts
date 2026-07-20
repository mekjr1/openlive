import { NextResponse } from "next/server";
import { listProviders, ProviderEndpointKeyError, upsertProviderByKind } from "@openlive/db";
import { BUILTIN_PROVIDERS, normalizeNanobotBaseURL } from "@openlive/harness";
import type { ProviderKind } from "@openlive/shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Configured providers (DB rows with key status). The UI merges this with the
// full BUILTIN_PROVIDERS list to show every available provider.
export function GET() {
  return NextResponse.json(listProviders());
}

// Upsert a key for a provider by its registry id (kind). Creates the DB row on
// first use (atomically — no dup rows under concurrent first-time POSTs); the
// first provider configured becomes the default.
export async function POST(req: Request) {
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return NextResponse.json({ error: "Content-Type must be application/json." }, { status: 415 });
  }
  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return NextResponse.json({ error: "Cross-origin provider updates are not allowed." }, { status: 403 });
  }
  let body: { kind?: string; apiKey?: string; baseURL?: string };
  try {
    body = (await req.json()) as { kind?: string; apiKey?: string; baseURL?: string };
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const { kind, apiKey } = body ?? {};
  const info = BUILTIN_PROVIDERS.find((p) => p.id === kind);
  if (!kind || !info) return NextResponse.json({ error: "Unknown provider." }, { status: 400 });
  let baseURL: string | undefined;
  try {
    baseURL = info.agentApi === "nanobot" && body.baseURL?.trim()
      ? normalizeNanobotBaseURL(body.baseURL)
      : undefined;
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
  const envURL = info.baseURLEnv ? process.env[info.baseURLEnv]?.trim() : "";
  const envKey = info.envKeys?.map((name) => process.env[name]?.trim()).find(Boolean);
  try {
    const row = await upsertProviderByKind(kind as ProviderKind, info.name, apiKey, baseURL, {
      defaultBaseURL: info.baseURL,
      environmentBaseURL: envURL,
      externalKeyPresent: !!envKey,
    });
    return NextResponse.json(row);
  } catch (error) {
    if (error instanceof ProviderEndpointKeyError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }
}
