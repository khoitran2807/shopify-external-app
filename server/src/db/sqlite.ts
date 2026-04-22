import path from "path";
import sqlite3 from "sqlite3";
import { OrderRecord, SyncOrderInput } from "../types/order";
import { CreateProductInput, ProductRecord, SyncProductInput, UpdateProductInput } from "../types/product";

sqlite3.verbose();

const dbFile = path.resolve(__dirname, "../../data.sqlite");
const db = new sqlite3.Database(dbFile);

function run(sql: string, params: unknown[] = []): Promise<{ lastID: number; changes: number }> {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function onRun(err) {
      if (err) {
        reject(err);
        return;
      }
      resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

function get<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(row as T | undefined);
    });
  });
}

function all<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(rows as T[]);
    });
  });
}

const productColumns = [
  "id",
  "shopify_id",
  "title",
  "description",
  "status",
  "price",
  "compare_at_price",
  "cost",
  "sku",
  "barcode",
  "inventory_quantity",
  "image_url",
  "last_webhook_sync"
];

async function createProductsTable(): Promise<void> {
  await run(`
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shopify_id TEXT UNIQUE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      price REAL NOT NULL DEFAULT 0,
      compare_at_price REAL,
      cost REAL NOT NULL DEFAULT 0,
      sku TEXT,
      barcode TEXT,
      inventory_quantity INTEGER NOT NULL DEFAULT 0,
      image_url TEXT,
      last_webhook_sync TEXT
    )
  `);
}

async function createOrdersTable(): Promise<void> {
  await run(`
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shop_domain TEXT NOT NULL,
      shopify_id TEXT NOT NULL,
      name TEXT NOT NULL,
      email TEXT,
      total_price REAL NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'USD',
      financial_status TEXT NOT NULL DEFAULT 'unknown',
      fulfillment_status TEXT NOT NULL DEFAULT 'unknown',
      created_at TEXT,
      updated_at TEXT,
      cancelled_at TEXT,
      last_webhook_sync TEXT,
      UNIQUE(shop_domain, shopify_id)
    )
  `);
}

async function migrateProductsTableIfNeeded(): Promise<void> {
  const existingColumns = await all<{ name: string }>("PRAGMA table_info(products)");
  if (existingColumns.length === 0) {
    await createProductsTable();
    return;
  }

  const existingColumnNames = new Set(existingColumns.map((col) => col.name));
  const isSchemaCurrent = productColumns.every((column) => existingColumnNames.has(column));
  if (isSchemaCurrent) {
    return;
  }

  await run("BEGIN TRANSACTION");
  try {
    await run("ALTER TABLE products RENAME TO products_legacy");
    await createProductsTable();
    await run(
      `
      INSERT INTO products (
        id, shopify_id, title, description, status, price, compare_at_price,
        cost, sku, barcode, inventory_quantity, image_url, last_webhook_sync
      )
      SELECT
        id,
        shopify_id,
        title,
        '' AS description,
        'ACTIVE' AS status,
        COALESCE(price, 0) AS price,
        NULL AS compare_at_price,
        0 AS cost,
        NULL AS sku,
        NULL AS barcode,
        0 AS inventory_quantity,
        NULL AS image_url,
        last_webhook_sync
      FROM products_legacy
    `
    );
    await run("DROP TABLE products_legacy");
    await run("COMMIT");
  } catch (error) {
    await run("ROLLBACK");
    throw error;
  }
}

export async function initDatabase(): Promise<void> {
  await migrateProductsTableIfNeeded();
  await createOrdersTable();
}

export async function listProducts(): Promise<ProductRecord[]> {
  return all<ProductRecord>(
    `SELECT id, shopify_id, title, description, status, price, compare_at_price,
            cost, sku, barcode, inventory_quantity, image_url, last_webhook_sync
     FROM products
     ORDER BY id DESC`
  );
}

export async function createDraftProduct(input: CreateProductInput): Promise<ProductRecord> {
  const { lastID } = await run(
    `INSERT INTO products (
      shopify_id, title, description, status, price, compare_at_price,
      cost, sku, barcode, inventory_quantity, image_url, last_webhook_sync
    ) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
    [
      input.title,
      input.description,
      input.status,
      input.price,
      input.compareAtPrice,
      input.cost,
      input.sku,
      input.barcode,
      input.inventoryQuantity,
      input.imageUrl
    ]
  );

  const row = await getProductById(lastID);
  if (!row) {
    throw new Error("Unable to load created draft product.");
  }
  return row;
}

export async function getProductById(id: number): Promise<ProductRecord | undefined> {
  return get<ProductRecord>(
    `SELECT id, shopify_id, title, description, status, price, compare_at_price,
            cost, sku, barcode, inventory_quantity, image_url, last_webhook_sync
     FROM products
     WHERE id = ?`,
    [id]
  );
}

export async function getProductByShopifyId(shopifyId: string): Promise<ProductRecord | undefined> {
  return get<ProductRecord>(
    `SELECT id, shopify_id, title, description, status, price, compare_at_price,
            cost, sku, barcode, inventory_quantity, image_url, last_webhook_sync
     FROM products
     WHERE shopify_id = ?`,
    [shopifyId]
  );
}

export async function updateProductShopifyId(localId: number, shopifyId: string): Promise<void> {
  await run(
    `UPDATE products
     SET shopify_id = ?
     WHERE id = ?`,
    [shopifyId, localId]
  );
}

export async function updateProduct(localId: number, input: UpdateProductInput): Promise<ProductRecord> {
  const result = await run(
    `UPDATE products
     SET title = ?, description = ?, status = ?, price = ?, compare_at_price = ?,
         cost = ?, sku = ?, barcode = ?, inventory_quantity = ?, image_url = ?
     WHERE id = ?`,
    [
      input.title,
      input.description,
      input.status,
      input.price,
      input.compareAtPrice,
      input.cost,
      input.sku,
      input.barcode,
      input.inventoryQuantity,
      input.imageUrl,
      localId
    ]
  );

  if (result.changes === 0) {
    throw new Error("Product not found.");
  }

  const row = await getProductById(localId);
  if (!row) {
    throw new Error("Unable to load updated product.");
  }
  return row;
}

export async function deleteProductById(localId: number): Promise<boolean> {
  const result = await run(
    `DELETE FROM products
     WHERE id = ?`,
    [localId]
  );
  return result.changes > 0;
}

export async function upsertProductByWebhook(payload: SyncProductInput): Promise<void> {
  await run(
    `INSERT INTO products (
      shopify_id, title, description, status, price, compare_at_price,
      cost, sku, barcode, inventory_quantity, image_url, last_webhook_sync
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(shopify_id) DO UPDATE SET
      title = excluded.title,
      description = excluded.description,
      status = excluded.status,
      price = excluded.price,
      compare_at_price = excluded.compare_at_price,
      cost = excluded.cost,
      sku = excluded.sku,
      barcode = excluded.barcode,
      inventory_quantity = excluded.inventory_quantity,
      image_url = excluded.image_url,
      last_webhook_sync = excluded.last_webhook_sync`,
    [
      payload.shopifyId,
      payload.title,
      payload.description,
      payload.status,
      payload.price,
      payload.compareAtPrice,
      payload.cost,
      payload.sku,
      payload.barcode,
      payload.inventoryQuantity,
      payload.imageUrl,
      payload.syncedAt
    ]
  );
}

export async function deleteProductByShopifyId(shopifyId: string): Promise<void> {
  await run(
    `DELETE FROM products
     WHERE shopify_id = ?`,
    [shopifyId]
  );
}

export async function upsertProducts(products: SyncProductInput[]): Promise<void> {
  if (products.length === 0) {
    return;
  }

  await run("BEGIN TRANSACTION");
  try {
    for (const product of products) {
      await upsertProductByWebhook(product);
    }
    await run("COMMIT");
  } catch (error) {
    await run("ROLLBACK");
    throw error;
  }
}

export async function deleteProductsMissingFromShopify(shopifyIds: string[]): Promise<number> {
  if (shopifyIds.length === 0) {
    const result = await run(
      `DELETE FROM products
       WHERE shopify_id IS NOT NULL`
    );
    return result.changes;
  }

  const placeholders = shopifyIds.map(() => "?").join(", ");
  const result = await run(
    `DELETE FROM products
     WHERE shopify_id IS NOT NULL
       AND shopify_id NOT IN (${placeholders})`,
    shopifyIds
  );
  return result.changes;
}

export async function listOrders(shopDomain: string): Promise<OrderRecord[]> {
  return all<OrderRecord>(
    `SELECT id, shop_domain, shopify_id, name, email, total_price, currency, financial_status,
            fulfillment_status, created_at, updated_at, cancelled_at, last_webhook_sync
     FROM orders
     WHERE shop_domain = ?
     ORDER BY datetime(created_at) DESC, id DESC`,
    [shopDomain]
  );
}

export async function upsertOrderByWebhook(payload: SyncOrderInput): Promise<void> {
  await run(
    `INSERT INTO orders (
      shop_domain, shopify_id, name, email, total_price, currency, financial_status,
      fulfillment_status, created_at, updated_at, cancelled_at, last_webhook_sync
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(shop_domain, shopify_id) DO UPDATE SET
      name = excluded.name,
      email = excluded.email,
      total_price = excluded.total_price,
      currency = excluded.currency,
      financial_status = excluded.financial_status,
      fulfillment_status = excluded.fulfillment_status,
      created_at = excluded.created_at,
      updated_at = excluded.updated_at,
      cancelled_at = excluded.cancelled_at,
      last_webhook_sync = excluded.last_webhook_sync`,
    [
      payload.shopDomain,
      payload.shopifyId,
      payload.name,
      payload.email,
      payload.totalPrice,
      payload.currency,
      payload.financialStatus,
      payload.fulfillmentStatus,
      payload.createdAt,
      payload.updatedAt,
      payload.cancelledAt,
      payload.syncedAt
    ]
  );
}

export async function upsertOrders(orders: SyncOrderInput[]): Promise<void> {
  if (orders.length === 0) {
    return;
  }

  await run("BEGIN TRANSACTION");
  try {
    for (const order of orders) {
      await upsertOrderByWebhook(order);
    }
    await run("COMMIT");
  } catch (error) {
    await run("ROLLBACK");
    throw error;
  }
}

export async function deleteOrderByShopifyId(shopDomain: string, shopifyId: string): Promise<void> {
  await run(
    `DELETE FROM orders
     WHERE shop_domain = ?
       AND shopify_id = ?`,
    [shopDomain, shopifyId]
  );
}

export async function deleteOrdersMissingFromShopify(shopDomain: string, shopifyIds: string[]): Promise<number> {
  if (shopifyIds.length === 0) {
    const result = await run(
      `DELETE FROM orders
       WHERE shop_domain = ?`,
      [shopDomain]
    );
    return result.changes;
  }

  const placeholders = shopifyIds.map(() => "?").join(", ");
  const result = await run(
    `DELETE FROM orders
     WHERE shop_domain = ?
       AND shopify_id NOT IN (${placeholders})`,
    [shopDomain, ...shopifyIds]
  );
  return result.changes;
}
