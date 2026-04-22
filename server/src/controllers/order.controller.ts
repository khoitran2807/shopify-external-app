import { Request, Response } from "express";
import {
  deleteOrdersMissingFromShopify,
  listOrders,
  upsertOrderByWebhook,
  upsertOrders
} from "../db/sqlite";
import { createShopifyDraftOrder, getAllShopifyOrders, getCurrentShopDomain } from "../services/shopify";
import { CreateDraftOrderInput } from "../types/order";

function parseDraftOrderBody(body: unknown): CreateDraftOrderInput | { error: string } {
  const raw = body as {
    email?: string;
    lineItemTitle?: string;
    lineItemPrice?: number | string;
    quantity?: number | string;
  };

  const lineItemTitle = raw.lineItemTitle?.trim() ?? "";
  const quantity = Number(raw.quantity ?? 1);
  const lineItemPrice = Number(raw.lineItemPrice);
  const email = typeof raw.email === "string" && raw.email.trim().length > 0 ? raw.email.trim() : null;

  if (!lineItemTitle) {
    return { error: "lineItemTitle is required." };
  }
  if (!Number.isFinite(lineItemPrice) || lineItemPrice <= 0) {
    return { error: "lineItemPrice must be a positive number." };
  }
  if (!Number.isInteger(quantity) || quantity <= 0) {
    return { error: "quantity must be a positive integer." };
  }

  return {
    email,
    lineItemTitle,
    lineItemPrice,
    quantity
  };
}

export async function getOrdersHandler(_req: Request, res: Response): Promise<void> {
  try {
    const shopDomain = getCurrentShopDomain();
    const orders = await listOrders(shopDomain);
    res.json(orders);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to load orders.";
    res.status(500).json({ error: message });
  }
}

export async function syncOrdersHandler(_req: Request, res: Response): Promise<void> {
  try {
    const shopDomain = getCurrentShopDomain();
    const shopifyOrders = await getAllShopifyOrders();
    const syncedAt = new Date().toISOString();

    await upsertOrders(
      shopifyOrders.map((order) => ({
        shopDomain,
        shopifyId: order.id,
        name: order.name,
        email: order.email,
        totalPrice: order.totalPrice,
        currency: order.currency,
        financialStatus: order.financialStatus,
        fulfillmentStatus: order.fulfillmentStatus,
        createdAt: order.createdAt,
        updatedAt: order.updatedAt,
        cancelledAt: order.cancelledAt,
        syncedAt
      }))
    );

    const deletedCount = await deleteOrdersMissingFromShopify(
      shopDomain,
      shopifyOrders.map((order) => order.id)
    );

    res.json({
      ok: true,
      syncedCount: shopifyOrders.length,
      deletedCount,
      syncedAt
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to sync orders.";
    res.status(500).json({ error: message });
  }
}

export async function createDraftOrderHandler(req: Request, res: Response): Promise<void> {
  try {
    const parsed = parseDraftOrderBody(req.body);
    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    const shopDomain = getCurrentShopDomain();
    const created = await createShopifyDraftOrder(parsed);
    const syncedAt = new Date().toISOString();

    await upsertOrderByWebhook({
      shopDomain,
      shopifyId: created.id,
      name: created.name,
      email: created.email,
      totalPrice: created.totalPrice,
      currency: created.currency,
      financialStatus: created.financialStatus,
      fulfillmentStatus: created.fulfillmentStatus,
      createdAt: created.createdAt,
      updatedAt: created.updatedAt,
      cancelledAt: created.cancelledAt,
      syncedAt
    });

    const orders = await listOrders(shopDomain);
    const newest = orders.find((order) => order.shopify_id === created.id);
    res.status(201).json(newest ?? created);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to create draft order.";
    res.status(500).json({ error: message });
  }
}

