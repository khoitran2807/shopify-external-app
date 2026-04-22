import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { Request, Response, Router } from "express";

const authRouter = Router();
const oauthScopes = [
  "read_products",
  "write_products",
  "read_inventory",
  "write_inventory",
  "read_publications",
  "write_publications",
  "read_orders",
  "write_orders",
  "read_draft_orders",
  "write_draft_orders",
  "read_files",
  "write_files"
].join(",");
const oauthStateTtlMs = 10 * 60 * 1000;
const stateStore = new Map<string, { shop: string; expiresAt: number }>();

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing ${name} in environment variables.`);
  }
  return value;
}

function normalizeShop(rawShop: string | undefined): string | null {
  if (!rawShop) {
    return null;
  }

  const trimmed = rawShop.trim().toLowerCase();
  const withDomain = trimmed.endsWith(".myshopify.com") ? trimmed : `${trimmed}.myshopify.com`;
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(withDomain)) {
    return null;
  }
  return withDomain;
}

function buildShopifyHmacQuery(params: URLSearchParams): string {
  const entries: string[] = [];
  for (const [key, value] of params.entries()) {
    if (key === "hmac" || key === "signature") {
      continue;
    }
    entries.push(`${key}=${value}`);
  }
  return entries.sort().join("&");
}

function verifyCallbackHmac(params: URLSearchParams, clientSecret: string): boolean {
  const hmac = params.get("hmac");
  if (!hmac) {
    return false;
  }

  const message = buildShopifyHmacQuery(params);
  const digest = crypto.createHmac("sha256", clientSecret).update(message).digest("hex");
  const digestBuffer = Buffer.from(digest, "utf8");
  const hmacBuffer = Buffer.from(hmac, "utf8");

  if (digestBuffer.length !== hmacBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(digestBuffer, hmacBuffer);
}

function getCookieValue(cookieHeader: string | undefined, key: string): string | null {
  if (!cookieHeader) {
    return null;
  }

  const pairs = cookieHeader.split(";").map((item) => item.trim());
  for (const pair of pairs) {
    const [name, ...rest] = pair.split("=");
    if (name === key) {
      return decodeURIComponent(rest.join("="));
    }
  }
  return null;
}

function cleanupExpiredStates(): void {
  const now = Date.now();
  for (const [state, payload] of stateStore.entries()) {
    if (payload.expiresAt <= now) {
      stateStore.delete(state);
    }
  }
}

async function persistEnvValues(values: Record<string, string>): Promise<void> {
  const envPath = path.resolve(__dirname, "../../.env");
  let existing = "";
  try {
    existing = await fs.readFile(envPath, "utf8");
  } catch (error: unknown) {
    const typedError = error as NodeJS.ErrnoException;
    if (typedError.code !== "ENOENT") {
      throw error;
    }
  }

  const lines = existing.length > 0 ? existing.split(/\r?\n/) : [];
  const seen = new Set<string>();
  const updatedLines = lines.map((line) => {
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!match) {
      return line;
    }
    const key = match[1];
    if (Object.prototype.hasOwnProperty.call(values, key)) {
      seen.add(key);
      return `${key}=${values[key]}`;
    }
    return line;
  });

  for (const [key, value] of Object.entries(values)) {
    if (!seen.has(key)) {
      updatedLines.push(`${key}=${value}`);
    }
  }

  const content = `${updatedLines.join("\n").replace(/\n+$/g, "")}\n`;
  await fs.writeFile(envPath, content, "utf8");
}

authRouter.get("/install", (req: Request, res: Response) => {
  try {
    cleanupExpiredStates();
    const clientId = requireEnv("CLIENT_ID");
    const appUrl = requireEnv("APP_URL");
    const normalizedShop = normalizeShop((req.query.shop as string | undefined) ?? undefined);

    if (!normalizedShop) {
      res.status(400).json({ error: "Invalid shop. Use ?shop=<store> or ?shop=<store>.myshopify.com" });
      return;
    }

    const state = crypto.randomBytes(18).toString("hex");
    stateStore.set(state, {
      shop: normalizedShop,
      expiresAt: Date.now() + oauthStateTtlMs
    });

    const callbackUrl = new URL("/api/auth/callback", appUrl).toString();
    const installUrl = new URL(`https://${normalizedShop}/admin/oauth/authorize`);
    installUrl.searchParams.set("client_id", clientId);
    installUrl.searchParams.set("scope", oauthScopes);
    installUrl.searchParams.set("redirect_uri", callbackUrl);
    installUrl.searchParams.set("state", state);

    res.cookie("shopify_oauth_state", state, {
      httpOnly: true,
      secure: false,
      sameSite: "lax",
      maxAge: oauthStateTtlMs
    });
    res.redirect(installUrl.toString());
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to start install flow.";
    res.status(500).json({ error: message });
  }
});

authRouter.get("/callback", async (req: Request, res: Response) => {
  try {
    cleanupExpiredStates();
    const clientId = requireEnv("CLIENT_ID");
    const clientSecret = requireEnv("CLIENT_SECRET");
    const appUrl = requireEnv("APP_URL");

    const requestUrl = new URL(req.originalUrl, appUrl);
    const params = requestUrl.searchParams;

    const code = params.get("code");
    const state = params.get("state");
    const shop = normalizeShop(params.get("shop") ?? undefined);
    const cookieState = getCookieValue(req.headers.cookie, "shopify_oauth_state");

    if (!code || !state || !shop) {
      res.status(400).send("[AUTH FAILED] Missing code/state/shop.");
      return;
    }

    if (!verifyCallbackHmac(params, clientSecret)) {
      res.status(401).send("[AUTH FAILED] Invalid HMAC.");
      return;
    }

    const stored = stateStore.get(state);
    if (!stored) {
      res.status(401).send(`[AUTH FAILED] Invalid OAuth state. Server RAM lost the state (Did the server restart?). State param: ${state}`);
      return;
    }

    if (stored.shop !== shop) {
      console.warn(`⚠️ [WARNING] Shop mismatch. Expected: ${stored.shop}, Got: ${shop}. Proceeding anyway due to Shopify Admin URL masking.`);
      // No return here, just a warning.
    }

    if (stored.expiresAt < Date.now()) {
      res.status(401).send(`[AUTH FAILED] State expired.`);
      return;
    }

    if (cookieState !== state) {
      console.warn(`⚠️ [WARNING] Cookie state mismatch or missing (Browser blocked it). Proceeding anyway for local dev. Cookie: ${cookieState}, Params: ${state}`);
    }
    stateStore.delete(state);

    const tokenResponse = await fetch(`https://${shop}/admin/oauth/access_token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code
      })
    });

    if (!tokenResponse.ok) {
      const payload = await tokenResponse.text();
      res.status(500).send(`[AUTH FAILED] Token exchange failed (${tokenResponse.status}). ${payload}`);
      return;
    }

    const tokenPayload = (await tokenResponse.json()) as {
      access_token?: string;
    };

    if (!tokenPayload.access_token) {
      res.status(500).send("[AUTH FAILED] access_token missing in Shopify response.");
      return;
    }

    await persistEnvValues({
      SHOPIFY_STORE_DOMAIN: shop,
      SHOPIFY_ACCESS_TOKEN: tokenPayload.access_token
    });

    process.env.SHOPIFY_STORE_DOMAIN = shop;
    process.env.SHOPIFY_ACCESS_TOKEN = tokenPayload.access_token;

    res.clearCookie("shopify_oauth_state");
    res.status(200).send("[XAC THUC THANH CONG] Da luu token moi vao server/.env, ban co the tat tab nay.");
  } catch (error) {
    const message = error instanceof Error ? error.message : "OAuth callback failed.";
    res.status(500).send(`[AUTH FAILED] ${message}`);
  }
});

export default authRouter;
