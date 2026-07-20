import { NextResponse } from "next/server";
import { getProviderRuntime, listProviders } from "@openlive/db";
import { BUILTIN_PROVIDERS, fetchModels, normalizeNanobotBaseURL } from "@openlive/harness";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Live model list for a provider, straight from its own endpoint (enriched with
// models.dev metadata for context/cost). `?provider=<id>` selects which; falls
// back to the default/first configured provider. No hardcoded vendor list.
export async function GET(req: Request) {
  const want = new URL(req.url).searchParams.get("provider");
  const configured = listProviders();
  const providerId =
    (want && BUILTIN_PROVIDERS.some((p) => p.id === want) && want) ||
    configured.find((p) => p.isDefault)?.kind ||
    configured[0]?.kind ||
    BUILTIN_PROVIDERS[0]!.id;

  try {
    const providerDef = BUILTIN_PROVIDERS.find((p) => p.id === providerId)!;
    const runtime = getProviderRuntime(providerId);
    const row = runtime?.provider;
    const envURL = providerDef.baseURLEnv ? process.env[providerDef.baseURLEnv]?.trim() : "";
    const rawBaseURL = runtime
      ? row?.baseURL?.trim() || providerDef.baseURL
      : envURL || providerDef.baseURL;
    const provider = {
      ...providerDef,
      baseURL: providerDef.agentApi === "nanobot"
        ? normalizeNanobotBaseURL(rawBaseURL)
        : rawBaseURL,
    };
    const key = runtime
      ? runtime.apiKey
      : provider.envKeys?.map((k) => process.env[k]?.trim()).find(Boolean);
    const models = await fetchModels(provider, key ?? undefined);
    return NextResponse.json(
      models.map((m) => ({
        id: m.id,
        display_name: m.name,
        contextWindow: m.contextWindow,
        maxOutput: m.maxOutput,
        reasoning: m.reasoning,
        vision: m.vision,
        cost: m.cost,
      })),
    );
  } catch {
    return NextResponse.json([]);
  }
}
