import crypto from "crypto";
import { Request, Response, Router } from "express";
import { deleteOrderByShopifyId, deleteProductByShopifyId, upsertOrderByWebhook, upsertProductByWebhook } from "../db/sqlite";
import { getShopifyOrder } from "../services/shopify";
import { FinancialStatus, FulfillmentStatus } from "../types/order";
import { ProductStatus } from "../types/product";

const webhookRouter = Router();
const webhookSecret = process.env.CLIENT_SECRET ?? process.env.SHOP_WEBHOOK_SECRET ?? "";

function parseMoney(value: unknown, defaultValue = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : defaultValue;
}

function parseProductStatus(value: unknown): ProductStatus {
  return value === "draft" || value === "DRAFT" ? "DRAFT" : "ACTIVE";
}

function normalizeFinancialStatus(value: unknown): FinancialStatus {
  const normalized = String(value ?? "").toLowerCase();
  if (
    normalized === "paid" ||
    normalized === "pending" ||
    normalized === "authorized" ||
    normalized === "partially_paid" ||
    normalized === "partially_refunded" ||
    normalized === "refunded" ||
    normalized === "voided" ||
    normalized === "unpaid"
  ) {
    return normalized;
  }
  return "unknown";
}

function normalizeFulfillmentStatus(value: unknown): FulfillmentStatus {
  if (value === null || value === undefined || value === "") {
    // Shopify omits fulfillment_status or sends null when an order is completely unfulfilled
    return "unfulfilled";
  }
  const normalized = String(value).toLowerCase();
  if (
    normalized === "fulfilled" ||
    normalized === "partial" ||
    normalized === "unfulfilled" ||
    normalized === "restocked" ||
    normalized === "in_progress" ||
    normalized === "on_hold" ||
    normalized === "scheduled" ||
    normalized === "open" ||
    normalized === "cancelled"
  ) {
    return normalized;
  }
  return "unknown";
}

function verifyWebhookHmac(rawBody: Buffer, hmacHeader: string): boolean {
  if (!webhookSecret || !hmacHeader) {
    return false;
  }

  const digest = crypto.createHmac("sha256", webhookSecret).update(rawBody).digest("base64");
  const digestBuffer = Buffer.from(digest);
  const headerBuffer = Buffer.from(hmacHeader);

  if (digestBuffer.length !== headerBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(digestBuffer, headerBuffer);
}

function toProductGid(payload: any, topic: string): string | null {
  if (typeof payload?.admin_graphql_api_id === "string") {
    return payload.admin_graphql_api_id;
  }
  if (topic === "products/delete" && payload?.id) {
    return `gid://shopify/Product/${payload.id}`;
  }
  return null;
}

function toOrderGid(payload: any): string | null {
  if (typeof payload?.admin_graphql_api_id === "string") {
    return payload.admin_graphql_api_id;
  }
  if (payload?.id) {
    return `gid://shopify/Order/${payload.id}`;
  }
  return null;
}

webhookRouter.post("/shopify", async (req: Request, res: Response) => {
  try {
    const rawBody = req.body as Buffer;
    const hmacHeader = req.header("x-shopify-hmac-sha256") ?? "";
    const topic = req.header("x-shopify-topic") ?? "";
    const shopDomain = (req.header("x-shopify-shop-domain") ?? "").toLowerCase();

    console.log(`\n[Webhook received] Topic: ${topic} | Shop: ${shopDomain}`);

    if (!Buffer.isBuffer(rawBody)) {
      res.status(400).json({ error: "Webhook expects raw request body." });
      return;
    }

    if (!verifyWebhookHmac(rawBody, hmacHeader)) {
      res.status(401).json({ error: "Invalid webhook signature." });
      return;
    }

    let payload: any;
    try {
      payload = JSON.parse(rawBody.toString("utf8"));
    } catch (_error) {
      res.status(400).json({ error: "Invalid JSON payload." });
      return;
    }

    if (!shopDomain) {
      res.status(400).json({ error: "Missing x-shopify-shop-domain header." });
      return;
    }

    if (topic.startsWith("products/")) {
      const productGid = toProductGid(payload, topic);
      if (!productGid) {
        res.status(200).json({ ok: true, action: "ignored" });
        return;
      }

      if (topic === "products/delete") {
        await deleteProductByShopifyId(productGid);
        res.status(200).json({ ok: true, action: "deleted_product" });
        return;
      }

      const firstVariant = payload?.variants?.[0] ?? {};
      await upsertProductByWebhook({
        shopifyId: productGid,
        title: payload?.title ?? "Untitled Product",
        description: payload?.body_html ?? "",
        status: parseProductStatus(payload?.status),
        price: parseMoney(firstVariant?.price, 0),
        compareAtPrice: firstVariant?.compare_at_price ? parseMoney(firstVariant.compare_at_price) : null,
        cost: 0,
        sku: typeof firstVariant?.sku === "string" && firstVariant.sku.trim().length > 0 ? firstVariant.sku : null,
        barcode:
          typeof firstVariant?.barcode === "string" && firstVariant.barcode.trim().length > 0 ? firstVariant.barcode : null,
        inventoryQuantity: Number.isInteger(firstVariant?.inventory_quantity) ? firstVariant.inventory_quantity : 0,
        imageUrl: payload?.image?.src ?? null,
        syncedAt: new Date().toISOString()
      });

      res.status(200).json({ ok: true, action: "upserted_product" });
      return;
    }

    if (topic.startsWith("orders/")) {
      const orderGid = toOrderGid(payload);
      if (!orderGid) {
        res.status(200).json({ ok: true, action: "ignored" });
        return;
      }

      if (topic === "orders/delete") {
        await deleteOrderByShopifyId(shopDomain, orderGid);
        res.status(200).json({ ok: true, action: "deleted_order" });
        return;
      }

      // Fetch fresh order to get accurate GraphQL display statuses (e.g. "on_hold", "in_progress")
      // which are not cleanly provided in standard Webhook JSON payloads.
      const freshOrder = await getShopifyOrder(orderGid);

      if (freshOrder) {
        await upsertOrderByWebhook({
          shopDomain,
          shopifyId: freshOrder.id,
          name: freshOrder.name,
          email: freshOrder.email,
          totalPrice: freshOrder.totalPrice,
          currency: freshOrder.currency,
          financialStatus: freshOrder.financialStatus,
          fulfillmentStatus: freshOrder.fulfillmentStatus,
          createdAt: freshOrder.createdAt,
          updatedAt: freshOrder.updatedAt,
          cancelledAt: freshOrder.cancelledAt,
          syncedAt: new Date().toISOString()
        });
      } else {
        await upsertOrderByWebhook({
          shopDomain,
          shopifyId: orderGid,
          name: payload?.name ?? `#${payload?.order_number ?? "unknown"}`,
          email: typeof payload?.email === "string" ? payload.email : null,
          totalPrice: parseMoney(payload?.total_price, 0),
          currency: typeof payload?.currency === "string" ? payload.currency : "USD",
          financialStatus: normalizeFinancialStatus(payload?.financial_status),
          fulfillmentStatus: normalizeFulfillmentStatus(payload?.fulfillment_status),
          createdAt: payload?.created_at ?? null,
          updatedAt: payload?.updated_at ?? null,
          cancelledAt: payload?.cancelled_at ?? null,
          syncedAt: new Date().toISOString()
        });
      }

      res.status(200).json({ ok: true, action: "upserted_order" });
      return;
    }

    res.status(200).json({ ok: true, action: "ignored" });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Webhook processing failed.";
    res.status(500).json({ error: message });
  }
});

export default webhookRouter;

