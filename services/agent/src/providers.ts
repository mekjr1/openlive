import {
  listProviders, createProvider, updateProvider,
  getProviderRuntime, getSetting, setSetting,
} from "@openlive/db";
import {
  BUILTIN_PROVIDERS,
  defaultModel,
  normalizeNanobotBaseURL,
  type ProviderInfo,
  type Effort,
} from "@openlive/harness";
import { liveRecsFor } from "@openlive/shared";

// Provider-neutral resolution. Keys live in the DB `providers` table (kind =
// harness provider id) or fall back to the provider's declared env vars.

function providerRuntime(id: string): { provider: ProviderInfo; apiKey: string | null } | undefined {
  const provider = BUILTIN_PROVIDERS.find((p) => p.id === id);
  if (!provider) return undefined;
  const stored = getProviderRuntime(id);
  const row = stored?.provider;
  const envURL = provider.baseURLEnv ? process.env[provider.baseURLEnv]?.trim() : "";
  const baseURL = stored
    ? row?.baseURL?.trim() || provider.baseURL
    : envURL || provider.baseURL;
  const info = {
    ...provider,
    baseURL: provider.agentApi === "nanobot" ? normalizeNanobotBaseURL(baseURL) : baseURL,
  };
  const envKey = info.envKeys?.map((name) => process.env[name]?.trim()).find(Boolean) || null;
  return { provider: info, apiKey: stored ? stored.apiKey : envKey };
}

export function providerInfo(id: string): ProviderInfo | undefined {
  return providerRuntime(id)?.provider;
}

// Seed a DB provider row for every builtin whose env key is present, so a host
// that DID set an env key is usable without opening Settings. Keys are normally
// entered in the UI; this is just a convenience fallback. First one becomes default.
export async function ensureSeedProviders(): Promise<void> {
  const existing = listProviders();
  let seededDefault = existing.some((p) => p.isDefault);
  for (const p of BUILTIN_PROVIDERS) {
    const envKey = p.envKeys?.map((k) => process.env[k]?.trim()).find(Boolean) || null;
    const envURL = p.baseURLEnv ? process.env[p.baseURLEnv]?.trim() || null : null;
    if (!envKey && !envURL) continue;
    const row = existing.find((e) => e.kind === p.id);
    if (!row) {
      await createProvider({
        name: p.name,
        kind: p.id,
        apiKey: envKey,
        baseURL: envURL,
        isDefault: !seededDefault,
      });
      seededDefault = true;
    }
  }
}

// Decrypted key for a provider id: DB row first, then the provider's env vars.
export function getProviderKey(providerId: string): string | null {
  return providerRuntime(providerId)?.apiKey ?? null;
}

export interface ResolvedLive {
  provider: ProviderInfo;
  model: string;
  apiKey: string | null;
  /** User's effort override, or undefined = auto (lowest, for smoothest voice). */
  effort?: Effort;
}

// Which provider powers LIVE voice. The `liveProviderId` setting if it's keyed;
// else camera-first — prefer a keyed provider whose fast live model can SEE.
function liveProviderId(): string {
  const explicit = getSetting("liveProviderId");
  const explicitRuntime = explicit ? providerRuntime(explicit) : undefined;
  if (explicit && explicitRuntime && (explicitRuntime.apiKey || explicitRuntime.provider.keyless || explicitRuntime.provider.apiKeyOptional)) return explicit;
  for (const id of ["anthropic", "openai", "minimax"]) {
    if (!providerRuntime(id)?.apiKey) continue;
    const rec = liveRecsFor(id).find((r) => r.default) ?? liveRecsFor(id)[0];
    if (rec?.vision) return id;
  }
  // No vision provider keyed → first keyed provider at all.
  const configured = new Set(listProviders().map((p) => p.kind));
  const anyKeyed = BUILTIN_PROVIDERS.find(
    (p) => providerRuntime(p.id)?.apiKey || (p.apiKeyOptional && configured.has(p.id)),
  );
  return anyKeyed?.id ?? BUILTIN_PROVIDERS[0]!.id;
}

// Optional dedicated vision model (its own provider), used to SEE for a live
// model that can't. Null unless the user configured one AND it's usable.
export function resolveVision(): ResolvedLive | null {
  const providerId = getSetting("visionProviderId");
  const model = getSetting("visionModel");
  if (!providerId || !model) return null;
  const resolved = providerRuntime(providerId);
  if (!resolved) return null;
  const { provider, apiKey } = resolved;
  if (provider.agentApi) return null;
  if (!apiKey && !provider.keyless && !provider.apiKeyOptional) return null;
  return { provider, model, apiKey };
}

export function resolveLive(): ResolvedLive {
  const providerId = liveProviderId();
  const resolved = providerRuntime(providerId) ?? providerRuntime(BUILTIN_PROVIDERS[0]!.id)!;
  const { provider, apiKey } = resolved;
  const recs = liveRecsFor(provider.id);
  const rec = recs.find((r) => r.default) ?? recs[0];
  const explicitProvider = getSetting("liveProviderId");
  const liveModel = getSetting("liveModel");
  const model = (explicitProvider === providerId && liveModel) ? liveModel : (rec?.model || defaultModel(provider.id));
  // Effort default is lowest (auto → undefined here; turn-runner picks lowest).
  // A user override in Settings raises it for depth over latency.
  const eff = getSetting("liveEffort");
  const effort = eff && eff !== "none" && eff !== "auto" ? (eff as Effort) : undefined;
  return { provider, model, apiKey, effort };
}
