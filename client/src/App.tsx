import { ChangeEvent, FormEvent, useEffect, useState } from "react";

type ProductStatus = "ACTIVE" | "DRAFT";
type TabKey = "products" | "orders";

type Product = {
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
};

type Order = {
  id: number;
  shop_domain: string;
  shopify_id: string;
  name: string;
  email: string | null;
  total_price: number;
  currency: string;
  financial_status: string;
  fulfillment_status: string;
  created_at: string | null;
  updated_at: string | null;
  cancelled_at: string | null;
  last_webhook_sync: string | null;
};

type ProductFormState = {
  title: string;
  description: string;
  status: ProductStatus;
  price: string;
  compareAtPrice: string;
  cost: string;
  sku: string;
  barcode: string;
  inventoryQuantity: string;
};

type DraftOrderFormState = {
  email: string;
  lineItemTitle: string;
  lineItemPrice: string;
  quantity: string;
};

const initialProductForm: ProductFormState = {
  title: "",
  description: "",
  status: "ACTIVE",
  price: "",
  compareAtPrice: "",
  cost: "0",
  sku: "",
  barcode: "",
  inventoryQuantity: "0"
};

const initialDraftOrderForm: DraftOrderFormState = {
  email: "",
  lineItemTitle: "",
  lineItemPrice: "",
  quantity: "1"
};

async function parseErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const payload = (await response.json()) as { error?: string };
    return payload?.error ?? fallback;
  } catch (_error) {
    return fallback;
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>("products");

  const [products, setProducts] = useState<Product[]>([]);
  const [productForm, setProductForm] = useState<ProductFormState>(initialProductForm);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [productLoading, setProductLoading] = useState(false);
  const [productSyncing, setProductSyncing] = useState(false);
  const [deletingProductId, setDeletingProductId] = useState<number | null>(null);
  const [imageFileName, setImageFileName] = useState<string>("");
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [imageMimeType, setImageMimeType] = useState<string | null>(null);
  const [productError, setProductError] = useState<string | null>(null);
  const [productNotice, setProductNotice] = useState<string | null>(null);

  const [orders, setOrders] = useState<Order[]>([]);
  const [orderLoading, setOrderLoading] = useState(false);
  const [orderSyncing, setOrderSyncing] = useState(false);
  const [draftOrderForm, setDraftOrderForm] = useState<DraftOrderFormState>(initialDraftOrderForm);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [orderNotice, setOrderNotice] = useState<string | null>(null);

  async function fetchProducts(): Promise<void> {
    const response = await fetch("/api/products");
    if (!response.ok) {
      throw new Error("Failed to load products.");
    }
    const data = (await response.json()) as Product[];
    setProducts(data);
  }

  async function fetchOrders(): Promise<void> {
    const response = await fetch("/api/orders");
    if (!response.ok) {
      throw new Error("Failed to load orders.");
    }
    const data = (await response.json()) as Order[];
    setOrders(data);
  }

  useEffect(() => {
    fetchProducts().catch((err: Error) => setProductError(err.message));
    fetchOrders().catch((err: Error) => setOrderError(err.message));
  }, []);

  function setProductField<Key extends keyof ProductFormState>(key: Key, value: ProductFormState[Key]): void {
    setProductForm((prev) => ({ ...prev, [key]: value }));
  }

  function setOrderField<Key extends keyof DraftOrderFormState>(key: Key, value: DraftOrderFormState[Key]): void {
    setDraftOrderForm((prev) => ({ ...prev, [key]: value }));
  }

  function handleEditProduct(product: Product): void {
    setEditingProduct(product);
    setProductForm({
      title: product.title,
      description: product.description,
      status: product.status,
      price: String(product.price),
      compareAtPrice: product.compare_at_price === null ? "" : String(product.compare_at_price),
      cost: String(product.cost),
      sku: product.sku ?? "",
      barcode: product.barcode ?? "",
      inventoryQuantity: String(product.inventory_quantity)
    });
    setImageFileName("");
    setImagePreviewUrl(product.image_url);
    setImageDataUrl(null);
    setImageMimeType(null);
    setProductError(null);
    setProductNotice(null);
  }

  function resetProductForm(): void {
    setEditingProduct(null);
    setProductForm(initialProductForm);
    setImageFileName("");
    setImagePreviewUrl(null);
    setImageDataUrl(null);
    setImageMimeType(null);
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0] ?? null;
    setImageFileName(file ? file.name : "");
    if (!file) {
      setImagePreviewUrl(editingProduct?.image_url ?? null);
      setImageDataUrl(null);
      setImageMimeType(null);
      return;
    }
    setImageMimeType(file.type || "image/jpeg");

    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : null;
      setImagePreviewUrl(result);
      setImageDataUrl(result);
    };
    reader.readAsDataURL(file);
  }

  async function handleProductSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setProductError(null);
    setProductNotice(null);
    setProductLoading(true);

    try {
      const isEditing = Boolean(editingProduct);
      const endpoint = isEditing ? `/api/products/${editingProduct?.id}` : "/api/products";
      const method = isEditing ? "PUT" : "POST";
      const response = await fetch(endpoint, {
        method,
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          title: productForm.title,
          description: productForm.description,
          status: productForm.status,
          imageUrl: editingProduct?.image_url ?? null,
          imageDataUrl,
          imageFilename: imageFileName || null,
          imageMimeType,
          price: Number(productForm.price),
          compareAtPrice: productForm.compareAtPrice.trim() === "" ? null : Number(productForm.compareAtPrice),
          cost: Number(productForm.cost),
          sku: productForm.sku,
          barcode: productForm.barcode,
          inventoryQuantity: Number(productForm.inventoryQuantity)
        })
      });

      if (!response.ok) {
        throw new Error(
          await parseErrorMessage(response, isEditing ? "Unable to update product." : "Unable to create product.")
        );
      }

      await fetchProducts();
      setProductNotice(isEditing ? "Product updated." : "Product created.");
      resetProductForm();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unexpected error";
      setProductError(message);
    } finally {
      setProductLoading(false);
    }
  }

  async function handleDeleteProduct(product: Product): Promise<void> {
    if (!window.confirm(`Delete "${product.title}"? This will remove it from Shopify and local SQLite.`)) {
      return;
    }

    setProductError(null);
    setProductNotice(null);
    setDeletingProductId(product.id);
    try {
      const response = await fetch(`/api/products/${product.id}`, {
        method: "DELETE"
      });
      if (!response.ok) {
        throw new Error(await parseErrorMessage(response, "Unable to delete product."));
      }

      await fetchProducts();
      if (editingProduct?.id === product.id) {
        resetProductForm();
      }
      setProductNotice("Product deleted.");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unexpected error";
      setProductError(message);
    } finally {
      setDeletingProductId(null);
    }
  }

  async function handleSyncProducts(): Promise<void> {
    setProductError(null);
    setProductNotice(null);
    setProductSyncing(true);

    try {
      const response = await fetch("/api/products/sync", {
        method: "POST"
      });
      if (!response.ok) {
        throw new Error(await parseErrorMessage(response, "Unable to sync products."));
      }
      const payload = (await response.json()) as { syncedCount?: number; deletedCount?: number };
      await fetchProducts();
      setProductNotice(
        `Sync completed. ${payload.syncedCount ?? 0} products updated, ${payload.deletedCount ?? 0} removed.`
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unexpected error";
      setProductError(message);
    } finally {
      setProductSyncing(false);
    }
  }

  async function handleSyncOrders(): Promise<void> {
    setOrderError(null);
    setOrderNotice(null);
    setOrderSyncing(true);
    try {
      const response = await fetch("/api/orders/sync", { method: "POST" });
      if (!response.ok) {
        throw new Error(await parseErrorMessage(response, "Unable to sync orders."));
      }
      const payload = (await response.json()) as { syncedCount?: number; deletedCount?: number };
      await fetchOrders();
      setOrderNotice(`Sync completed. ${payload.syncedCount ?? 0} orders updated, ${payload.deletedCount ?? 0} removed.`);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unexpected error";
      setOrderError(message);
    } finally {
      setOrderSyncing(false);
    }
  }

  async function handleCreateDraftOrder(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setOrderError(null);
    setOrderNotice(null);
    setOrderLoading(true);
    try {
      const response = await fetch("/api/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          email: draftOrderForm.email.trim() === "" ? null : draftOrderForm.email.trim(),
          lineItemTitle: draftOrderForm.lineItemTitle,
          lineItemPrice: Number(draftOrderForm.lineItemPrice),
          quantity: Number(draftOrderForm.quantity)
        })
      });
      if (!response.ok) {
        throw new Error(await parseErrorMessage(response, "Unable to create draft order."));
      }

      await fetchOrders();
      setOrderNotice("Draft order created and synced.");
      setDraftOrderForm(initialDraftOrderForm);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unexpected error";
      setOrderError(message);
    } finally {
      setOrderLoading(false);
    }
  }

  return (
    <div className="page">
      <header className="page-header">
        <h1>Shopify Manager</h1>
        <p>Unified dashboard for product and order synchronization.</p>
      </header>

      <div className="tabs">
        <button
          type="button"
          className={`tab-btn ${activeTab === "products" ? "tab-active" : ""}`}
          onClick={() => setActiveTab("products")}
        >
          Products Manager
        </button>
        <button
          type="button"
          className={`tab-btn ${activeTab === "orders" ? "tab-active" : ""}`}
          onClick={() => setActiveTab("orders")}
        >
          Orders Manager
        </button>
      </div>

      {activeTab === "products" ? (
        <main className="grid">
          <section className="card">
            <div className="card-head">
              <h2>Local Products (SQLite)</h2>
              <button
                type="button"
                className="btn-secondary"
                onClick={handleSyncProducts}
                disabled={productSyncing || productLoading}
              >
                {productSyncing ? "Syncing..." : "Sync from Shopify"}
              </button>
            </div>
            {productError ? <p className="error">{productError}</p> : null}
            {productNotice ? <p className="notice">{productNotice}</p> : null}
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Title</th>
                    <th>Status</th>
                    <th>Price</th>
                    <th>Compare</th>
                    <th>SKU</th>
                    <th>Qty</th>
                    <th>Shopify ID</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {products.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="empty">
                        No local products yet.
                      </td>
                    </tr>
                  ) : (
                    products.map((product) => (
                      <tr key={product.id}>
                        <td>{product.id}</td>
                        <td>{product.title}</td>
                        <td>{product.status}</td>
                        <td>${Number(product.price).toFixed(2)}</td>
                        <td>{product.compare_at_price === null ? "-" : `$${Number(product.compare_at_price).toFixed(2)}`}</td>
                        <td>{product.sku ?? "-"}</td>
                        <td>{product.inventory_quantity}</td>
                        <td className="mono">{product.shopify_id ?? "-"}</td>
                        <td>
                          <div className="row-actions">
                            <button type="button" className="btn-secondary" onClick={() => handleEditProduct(product)}>
                              Edit
                            </button>
                            <button
                              type="button"
                              className="btn-danger"
                              onClick={() => handleDeleteProduct(product)}
                              disabled={deletingProductId === product.id}
                            >
                              {deletingProductId === product.id ? "Deleting..." : "Delete"}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card">
            <h2>{editingProduct ? `Edit Product #${editingProduct.id}` : "Create Product"}</h2>
            <form onSubmit={handleProductSubmit} className="form shopify-form">
              <div className="form-section">
                <h3>Title & Description</h3>
                <label>
                  Title
                  <input value={productForm.title} onChange={(e) => setProductField("title", e.target.value)} required />
                </label>
                <label>
                  Description
                  <textarea
                    value={productForm.description}
                    onChange={(e) => setProductField("description", e.target.value)}
                    rows={5}
                  />
                </label>
              </div>

              <div className="form-section">
                <h3>Media</h3>
                <div className="media-row">
                  <div className="media-input">
                    <label>
                      Upload Image
                      <input type="file" accept="image/*" onChange={handleFileChange} />
                    </label>
                    {imageFileName ? <small className="hint">Selected file: {imageFileName}</small> : null}
                  </div>
                  <div className="media-preview">
                    {imagePreviewUrl ? <img src={imagePreviewUrl} alt="Product preview" /> : <span>No image selected</span>}
                  </div>
                </div>
              </div>

              <div className="form-section">
                <h3>Pricing</h3>
                <label>
                  Price
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={productForm.price}
                    onChange={(e) => setProductField("price", e.target.value)}
                    required
                  />
                </label>
                <label>
                  Compare-at price
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={productForm.compareAtPrice}
                    onChange={(e) => setProductField("compareAtPrice", e.target.value)}
                  />
                </label>
              </div>

              <div className="form-section">
                <h3>Inventory</h3>
                <label>
                  SKU
                  <input value={productForm.sku} onChange={(e) => setProductField("sku", e.target.value)} />
                </label>
                <label>
                  Quantity
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={productForm.inventoryQuantity}
                    onChange={(e) => setProductField("inventoryQuantity", e.target.value)}
                  />
                </label>
              </div>

              <div className="form-section">
                <h3>Status</h3>
                <label>
                  Product Status
                  <select value={productForm.status} onChange={(e) => setProductField("status", e.target.value as ProductStatus)}>
                    <option value="ACTIVE">Active</option>
                    <option value="DRAFT">Draft</option>
                  </select>
                </label>
              </div>

              <div className="form-actions">
                <button type="submit" disabled={productLoading || productSyncing}>
                  {productLoading ? "Submitting..." : editingProduct ? "Update Product" : "Create in Shopify"}
                </button>
                {editingProduct ? (
                  <button type="button" className="btn-secondary" onClick={resetProductForm} disabled={productLoading || productSyncing}>
                    Cancel Edit
                  </button>
                ) : null}
              </div>
            </form>
          </section>
        </main>
      ) : (
        <main className="grid">
          <section className="card">
            <div className="card-head">
              <h2>Local Orders (SQLite)</h2>
              <button type="button" className="btn-secondary" onClick={handleSyncOrders} disabled={orderSyncing || orderLoading}>
                {orderSyncing ? "Syncing..." : "Sync Orders"}
              </button>
            </div>
            {orderError ? <p className="error">{orderError}</p> : null}
            {orderNotice ? <p className="notice">{orderNotice}</p> : null}
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Name</th>
                    <th>Email</th>
                    <th>Total</th>
                    <th>Financial</th>
                    <th>Fulfillment</th>
                    <th>Created</th>
                    <th>Shopify ID</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="empty">
                        No local orders yet.
                      </td>
                    </tr>
                  ) : (
                    orders.map((order) => (
                      <tr key={order.id}>
                        <td>{order.id}</td>
                        <td>{order.name}</td>
                        <td>{order.email ?? "-"}</td>
                        <td>
                          {Number(order.total_price).toFixed(2)} {order.currency}
                        </td>
                        <td>{order.financial_status}</td>
                        <td>{order.fulfillment_status}</td>
                        <td>{order.created_at ?? "-"}</td>
                        <td className="mono">{order.shopify_id}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card">
            <h2>Create Draft Order</h2>
            <form onSubmit={handleCreateDraftOrder} className="form">
              <label>
                Customer Email
                <input value={draftOrderForm.email} onChange={(e) => setOrderField("email", e.target.value)} />
              </label>
              <label>
                Item Title
                <input
                  value={draftOrderForm.lineItemTitle}
                  onChange={(e) => setOrderField("lineItemTitle", e.target.value)}
                  required
                />
              </label>
              <label>
                Item Price
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={draftOrderForm.lineItemPrice}
                  onChange={(e) => setOrderField("lineItemPrice", e.target.value)}
                  required
                />
              </label>
              <label>
                Quantity
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={draftOrderForm.quantity}
                  onChange={(e) => setOrderField("quantity", e.target.value)}
                  required
                />
              </label>
              <button type="submit" disabled={orderLoading || orderSyncing}>
                {orderLoading ? "Submitting..." : "Create Draft Order"}
              </button>
            </form>
          </section>
        </main>
      )}
    </div>
  );
}

