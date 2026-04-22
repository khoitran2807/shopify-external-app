export type ProductStatus = "ACTIVE" | "DRAFT";

export interface ProductRecord {
  id: number;
  shopify_id: string | null;
  title: string;
  description: string;
  status: ProductStatus;
  price: number;
  compare_at_price: number | null;
  cost: number;
  sku: string | null;
  barcode: string | null;
  inventory_quantity: number;
  image_url: string | null;
  last_webhook_sync: string | null;
}

export interface ProductInput {
  title: string;
  description: string;
  status: ProductStatus;
  price: number;
  compareAtPrice: number | null;
  cost: number;
  sku: string | null;
  barcode: string | null;
  inventoryQuantity: number;
  imageUrl: string | null;
}

export interface CreateProductInput extends ProductInput {}

export interface UpdateProductInput extends ProductInput {}

export interface SyncProductInput extends ProductInput {
  shopifyId: string;
  syncedAt: string;
}

