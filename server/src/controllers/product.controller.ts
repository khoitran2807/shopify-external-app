import { Request, Response } from "express";
import {
  deleteProductsMissingFromShopify,
  deleteProductById,
  getProductById,
  getProductByShopifyId,
  listProducts,
  updateProduct,
  upsertProducts
} from "../db/sqlite";
import { createShopifyProduct, deleteShopifyProduct, getAllShopifyProducts, updateShopifyProduct } from "../services/shopify";
import { ProductInput, ProductStatus } from "../types/product";

function parseLocalId(rawId: string): number | null {
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) {
    return null;
  }
  return id;
}

function parseStatus(rawStatus: unknown): ProductStatus | null {
  return rawStatus === "DRAFT" ? "DRAFT" : rawStatus === "ACTIVE" ? "ACTIVE" : null;
}

function parseNonNegativeNumber(value: unknown): number | null {
  const parsed = Number(value);
  if (Number.isNaN(parsed) || parsed < 0) {
    return null;
  }
  return parsed;
}

function parseOptionalNonNegativeNumber(value: unknown): number | null {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  return parseNonNegativeNumber(value);
}

function parseNonNegativeInteger(value: unknown): number | null {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    return null;
  }
  return parsed;
}

function normalizeOptionalText(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isShopifyIdUniqueConstraint(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return error.message.includes("SQLITE_CONSTRAINT") && error.message.includes("products.shopify_id");
}

function parseProductBody(body: unknown): ProductInput | { error: string } {
  const raw = body as {
    title?: string;
    description?: string;
    status?: string;
    price?: string | number;
    compareAtPrice?: string | number | null;
    cost?: string | number;
    sku?: string;
    barcode?: string;
    inventoryQuantity?: number | string;
    imageUrl?: string;
  };

  const title = raw.title?.trim() ?? "";
  const description = raw.description?.trim() ?? "";
  const status = parseStatus(raw.status);
  const price = parseNonNegativeNumber(raw.price);
  const compareAtPrice = parseOptionalNonNegativeNumber(raw.compareAtPrice);
  const cost = parseNonNegativeNumber(raw.cost ?? 0);
  const inventoryQuantity = parseNonNegativeInteger(raw.inventoryQuantity ?? 0);

  if (!title) {
    return { error: "title is required." };
  }
  if (!status) {
    return { error: "status must be ACTIVE or DRAFT." };
  }
  if (price === null) {
    return { error: "price must be a valid positive number." };
  }
  if (compareAtPrice === null && raw.compareAtPrice !== undefined && raw.compareAtPrice !== null && raw.compareAtPrice !== "") {
    return { error: "compareAtPrice must be empty or a valid positive number." };
  }
  if (cost === null) {
    return { error: "cost must be a valid positive number." };
  }
  if (inventoryQuantity === null) {
    return { error: "inventoryQuantity must be a valid non-negative integer." };
  }
  if (compareAtPrice !== null && compareAtPrice < price) {
    return { error: "compareAtPrice must be greater than or equal to price." };
  }

  return {
    title,
    description,
    status,
    price,
    compareAtPrice,
    cost,
    sku: normalizeOptionalText(raw.sku),
    barcode: normalizeOptionalText(raw.barcode),
    inventoryQuantity,
    imageUrl: normalizeOptionalText(raw.imageUrl)
  };
}

function parseImageUpload(body: unknown): { dataUrl: string; filename: string; mimeType: string } | null | { error: string } {
  const raw = body as {
    imageDataUrl?: string;
    imageFilename?: string;
    imageMimeType?: string;
  };

  const hasAny = Boolean(raw.imageDataUrl || raw.imageFilename || raw.imageMimeType);
  if (!hasAny) {
    return null;
  }

  const dataUrl = raw.imageDataUrl?.trim() ?? "";
  const filename = raw.imageFilename?.trim() ?? "";
  const mimeType = raw.imageMimeType?.trim() ?? "";

  if (!dataUrl || !filename || !mimeType) {
    return { error: "imageDataUrl, imageFilename, imageMimeType are required when uploading image." };
  }

  if (!mimeType.startsWith("image/")) {
    return { error: "imageMimeType must be an image mime type." };
  }

  if (!dataUrl.startsWith("data:image/")) {
    return { error: "imageDataUrl must be a valid image data URL." };
  }

  return { dataUrl, filename, mimeType };
}

export async function getProductsHandler(_req: Request, res: Response): Promise<void> {
  try {
    const products = await listProducts();
    res.json(products);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to load products.";
    res.status(500).json({ error: message });
  }
}

export async function createProductHandler(req: Request, res: Response): Promise<void> {
  let createdShopifyId: string | null = null;
  try {
    const parsed = parseProductBody(req.body);
    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const imageUpload = parseImageUpload(req.body);
    if (imageUpload && "error" in imageUpload) {
      res.status(400).json({ error: imageUpload.error });
      return;
    }

    const createResult = await createShopifyProduct(parsed, imageUpload);
    createdShopifyId = createResult.productId;
    const syncedAt = new Date().toISOString();
    await upsertProducts([
      {
        shopifyId: createResult.productId,
        title: parsed.title,
        description: parsed.description,
        status: parsed.status,
        price: parsed.price,
        compareAtPrice: parsed.compareAtPrice,
        cost: parsed.cost,
        sku: parsed.sku,
        barcode: parsed.barcode,
        inventoryQuantity: parsed.inventoryQuantity,
        imageUrl: createResult.imageUrl ?? parsed.imageUrl,
        syncedAt
      }
    ]);

    const created = await getProductByShopifyId(createResult.productId);
    if (!created) {
      throw new Error("Created product was not found in local database.");
    }

    res.status(201).json(created);
  } catch (error) {
    if (createdShopifyId && isShopifyIdUniqueConstraint(error)) {
      const existing = await getProductByShopifyId(createdShopifyId);
      if (existing) {
        res.status(200).json(existing);
        return;
      }
    }
    const message = error instanceof Error ? error.message : "Unable to create product.";
    res.status(500).json({ error: message });
  }
}

export async function updateProductHandler(req: Request, res: Response): Promise<void> {
  try {
    const localId = parseLocalId(req.params.id);
    if (!localId) {
      res.status(400).json({ error: "Invalid product id." });
      return;
    }

    const parsed = parseProductBody(req.body);
    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const imageUpload = parseImageUpload(req.body);
    if (imageUpload && "error" in imageUpload) {
      res.status(400).json({ error: imageUpload.error });
      return;
    }

    const existing = await getProductById(localId);
    if (!existing) {
      res.status(404).json({ error: "Product not found." });
      return;
    }

    if (!existing.shopify_id) {
      res.status(409).json({ error: "Cannot update product without Shopify ID." });
      return;
    }

    const uploadedImageUrl = await updateShopifyProduct({
      id: existing.shopify_id,
      ...parsed
    }, imageUpload);

    const updated = await updateProduct(localId, {
      ...parsed,
      imageUrl: uploadedImageUrl ?? parsed.imageUrl ?? existing.image_url
    });
    res.json(updated);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to update product.";
    res.status(500).json({ error: message });
  }
}

export async function deleteProductHandler(req: Request, res: Response): Promise<void> {
  try {
    const localId = parseLocalId(req.params.id);
    if (!localId) {
      res.status(400).json({ error: "Invalid product id." });
      return;
    }

    const existing = await getProductById(localId);
    if (!existing) {
      res.status(404).json({ error: "Product not found." });
      return;
    }

    if (!existing.shopify_id) {
      res.status(409).json({ error: "Cannot delete product without Shopify ID." });
      return;
    }

    await deleteShopifyProduct(existing.shopify_id);
    await deleteProductById(localId);

    res.json({ ok: true, deletedId: localId });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to delete product.";
    res.status(500).json({ error: message });
  }
}

export async function syncProductsHandler(_req: Request, res: Response): Promise<void> {
  try {
    const shopifyProducts = await getAllShopifyProducts();
    const syncedAt = new Date().toISOString();
    await upsertProducts(
      shopifyProducts.map((product) => ({
        shopifyId: product.id,
        title: product.title,
        description: product.description,
        status: product.status,
        price: product.price,
        compareAtPrice: product.compareAtPrice,
        cost: product.cost,
        sku: product.sku,
        barcode: product.barcode,
        inventoryQuantity: product.inventoryQuantity,
        imageUrl: product.imageUrl,
        syncedAt
      }))
    );
    const deletedCount = await deleteProductsMissingFromShopify(shopifyProducts.map((product) => product.id));

    res.json({
      ok: true,
      syncedCount: shopifyProducts.length,
      deletedCount,
      syncedAt
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to sync products.";
    res.status(500).json({ error: message });
  }
}
