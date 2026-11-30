import { FeatureError, OperatorError, operatorFeatureRepo, type ResendKeyChange } from "@rebirth-wd/db";
import { FEATURE_KEYS, FEATURE_LABELS, FEATURE_SUMMARIES, FeatureKey, FeatureToggle, TenantSettingsUpdate, type TenantFeatures } from "@rebirth-wd/shared";
import type { Context } from "hono";
import { defaultAiModel } from "../../lib/ai";
import { featureAvailability } from "../../lib/features";
import { readBody, UUID } from "../../lib/http";
import { canStoreSecrets, encryptSecret } from "../../lib/secrets";
import type { AppEnv, PulseModule } from "../../types";

type Repo = ReturnType<typeof operatorFeatureRepo>;
const repo = async (c: Context<AppEnv>): Promise<Repo> => operatorFeatureRepo(await c.var.db(), c.var.operator.userId);

/** The Resend key is never part of this: only whether one is saved and when. */
async function view(c: Context<AppEnv>, r: Repo, tenantId: string): Promise<Response> {
  const s = await r.settings(tenantId);
  if (!s) return c.json({ error: "tenant_not_found" }, 404);
  return c.json<TenantFeatures>({
    features: FEATURE_KEYS.map((key) => {
      const a = featureAvailability(c.env, key);
      return { key, label: FEATURE_LABELS[key], summary: FEATURE_SUMMARIES[key], enabled: s.features.includes(key), available: a.available, note: a.available ? null : a.note };
    }),
    settings: {
      fromEmail: s.fromEmail,
      aiModel: s.aiModel,
      aiModelDefault: defaultAiModel(c.env),
      resendKeySet: s.resendKeySet,
      resendKeyUpdatedAt: s.resendKeyUpdatedAt ? s.resendKeyUpdatedAt.toISOString() : null,
      canStoreKeys: await canStoreSecrets(c.env.SETTINGS_ENCRYPTION_KEY),
    },
  });
}

async function act(c: Context<AppEnv>, r: Repo, tenantId: string, fn: () => Promise<void>): Promise<Response> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof OperatorError && e.code === "tenant_not_found") return c.json({ error: e.code }, 404);
    if (e instanceof FeatureError) return c.json({ error: e.code }, 422);
    throw e;
  }
  return view(c, r, tenantId);
}

/**
 * Operator console: per-client feature toggles and settings (Phase 1 prototype). Auth is mounted once on
 * /v1/operator/* by createApp. Every change goes through an audited SECURITY DEFINER function (D29).
 * A feature is off for every business until it is switched on here.
 */
export const tenantFeaturesModule: PulseModule = {
  name: "tenant-features",
  routes(app) {
    app.get("/operator/tenants/:id/features", async (c) => {
      const id = c.req.param("id");
      if (!UUID.test(id)) return c.json({ error: "tenant_not_found" }, 404);
      return view(c, await repo(c), id);
    });

    app.put("/operator/tenants/:id/features/:key", async (c) => {
      const id = c.req.param("id");
      if (!UUID.test(id)) return c.json({ error: "tenant_not_found" }, 404);
      const key = FeatureKey.safeParse(c.req.param("key"));
      if (!key.success) return c.json({ error: "unknown_feature" }, 404);
      const b = await readBody(c, FeatureToggle);
      if (!b.ok) return b.res;
      if (b.data.enabled) {
        // A feature that cannot work yet (SMS without a provider) is refused, not silently enabled.
        const a = featureAvailability(c.env, key.data);
        if (!a.available) return c.json({ error: "not_configured", feature: key.data, note: a.note }, 409);
      }
      const r = await repo(c);
      return act(c, r, id, () => r.setFeature(id, key.data, b.data.enabled));
    });

    app.put("/operator/tenants/:id/settings", async (c) => {
      const id = c.req.param("id");
      if (!UUID.test(id)) return c.json({ error: "tenant_not_found" }, 404);
      const b = await readBody(c, TenantSettingsUpdate);
      if (!b.ok) return b.res;
      const { fromEmail, aiModel, resendApiKey } = b.data;
      let resendKey: ResendKeyChange = { action: "keep" };
      if (resendApiKey === null) resendKey = { action: "clear" };
      else if (typeof resendApiKey === "string") {
        if (!(await canStoreSecrets(c.env.SETTINGS_ENCRYPTION_KEY))) return c.json({ error: "encryption_not_configured" }, 409);
        // Encrypted here, bound to this tenant. The plaintext goes no further: not to the database, logs or the response.
        resendKey = { action: "set", ciphertext: await encryptSecret(c.env.SETTINGS_ENCRYPTION_KEY, id, resendApiKey) };
      }
      const r = await repo(c);
      return act(c, r, id, () => r.saveSettings(id, { fromEmail, aiModel, resendKey }));
    });
  },
};
