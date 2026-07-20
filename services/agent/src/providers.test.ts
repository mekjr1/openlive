import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let dir: string;

async function freshModules() {
  vi.resetModules();
  const db = await import("@openlive/db");
  const providers = await import("./providers");
  return { db, providers };
}

describe("provider endpoint/key source binding", () => {
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "openlive-providers-"));
    process.env.OPENLIVE_DATA_DIR = dir;
    process.env.NANOBOT_API_URL = "https://env-nanobot.example/v1";
    process.env.NANOBOT_API_KEY = "env-secret";
  });

  afterEach(() => {
    delete process.env.OPENLIVE_DATA_DIR;
    delete process.env.NANOBOT_API_URL;
    delete process.env.NANOBOT_API_KEY;
    rmSync(dir, { recursive: true, force: true });
  });

  it("uses the environment endpoint and key together when no stored row exists", async () => {
    const { providers } = await freshModules();
    expect(providers.providerInfo("nanobot")?.baseURL).toBe("https://env-nanobot.example/v1");
    expect(providers.getProviderKey("nanobot")).toBe("env-secret");
  });

  it("does not combine a stored key with a later environment endpoint", async () => {
    const { db, providers } = await freshModules();
    await db.createProvider({ name: "Nanobot", kind: "nanobot", apiKey: "stored-secret" });

    expect(providers.providerInfo("nanobot")?.baseURL).toBe("http://127.0.0.1:8900/v1");
    expect(providers.getProviderKey("nanobot")).toBe("stored-secret");
  });

  it("does not combine a stored endpoint with an environment key", async () => {
    const { db, providers } = await freshModules();
    await db.createProvider({
      name: "Nanobot",
      kind: "nanobot",
      baseURL: "https://stored-nanobot.example/v1",
    });

    expect(providers.providerInfo("nanobot")?.baseURL).toBe("https://stored-nanobot.example/v1");
    expect(providers.getProviderKey("nanobot")).toBeNull();
  });
});
