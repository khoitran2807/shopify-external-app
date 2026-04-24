import { ChangeEvent, FormEvent, useEffect, useMemo, useState } from "react";

type ProductStatus = "ACTIVE" | "DRAFT";
type TabKey = "products" | "orders";
type PaymentFilter = "all" | "paid" | "pending" | "refunded";
type FulfillmentFilter = "all" | "fulfilled" | "unfulfilled" | "in_progress" | "on_hold";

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
  sku: string;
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
  sku: "",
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

function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat("vi-VN", {
      style: "currency",
      currency: currency || "VND",
      maximumFractionDigits: 2
    }).format(amount);
  } catch (_error) {
    return `${Number(amount).toFixed(2)} ${currency}`;
  }
}

function formatOrderDate(value: string | null): string {
  if (!value) {
    return "-";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true
  }).format(date);
}

function isSameCalendarDay(date: Date, other: Date): boolean {
  return (
    date.getFullYear() === other.getFullYear() &&
    date.getMonth() === other.getMonth() &&
    date.getDate() === other.getDate()
  );
}

function getOrderAdminUrl(order: Order): string | null {
  const numericId = order.shopify_id.split("/").pop();
  if (!numericId) {
    return null;
  }
  return `https://${order.shop_domain}/admin/orders/${numericId}`;
}

function getPaymentBadgeClass(status: string): string {
  const normalized = status.toLowerCase();
  if (normalized === "paid" || normalized === "partially_paid") {
    return "badge badge-success";
  }
  if (normalized === "pending" || normalized === "authorized" || normalized === "unpaid") {
    return "badge badge-warn";
  }
  if (normalized === "refunded" || normalized === "partially_refunded" || normalized === "voided") {
    return "badge badge-neutral";
  }
  return "badge";
}

function getFulfillmentBadgeClass(status: string): string {
  const normalized = status.toLowerCase();
  if (normalized === "fulfilled") {
    return "badge badge-success";
  }
  if (normalized === "unfulfilled" || normalized === "open" || normalized === "in_progress" || normalized === "scheduled") {
    return "badge badge-warn";
  }
  if (normalized === "cancelled" || normalized === "on_hold") {
    return "badge badge-danger";
  }
  return "badge";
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
  const [draftOrderModalOpen, setDraftOrderModalOpen] = useState(false);
  const [orderDetails, setOrderDetails] = useState<Order | null>(null);
  const [orderSearch, setOrderSearch] = useState("");
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>("all");
  const [fulfillmentFilter, setFulfillmentFilter] = useState<FulfillmentFilter>("all");
  const [orderPageSize, setOrderPageSize] = useState(25);
  const [orderPage, setOrderPage] = useState(1);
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

  useEffect(() => {
    setOrderPage(1);
  }, [orderSearch, paymentFilter, fulfillmentFilter, orderPageSize]);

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
      sku: product.sku ?? "",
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
          cost: 0,
          sku: productForm.sku,
          barcode: null,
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
      setProductNotice(`Sync completed. ${payload.syncedCount ?? 0} products updated, ${payload.deletedCount ?? 0} removed.`);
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
      setDraftOrderModalOpen(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unexpected error";
      setOrderError(message);
    } finally {
      setOrderLoading(false);
    }
  }

  const orderKpis = useMemo(() => {
    const now = new Date();
    const todayRevenue = orders
      .filter((order) => order.created_at && isSameCalendarDay(new Date(order.created_at), now))
      .reduce((sum, order) => sum + Number(order.total_price), 0);
    const pendingCount = orders.filter((order) => {
      const status = order.financial_status.toLowerCase();
      return status === "pending" || status === "authorized" || status === "unpaid";
    }).length;
    const unfulfilledCount = orders.filter((order) => {
      const status = order.fulfillment_status.toLowerCase();
      return status === "unfulfilled" || status === "open" || status === "in_progress" || status === "scheduled";
    }).length;

    return {
      todayRevenue,
      pendingCount,
      unfulfilledCount
    };
  }, [orders]);

  const filteredOrders = useMemo(() => {
    const query = orderSearch.trim().toLowerCase();
    return orders.filter((order) => {
      const payment = order.financial_status.toLowerCase();
      const fulfillment = order.fulfillment_status.toLowerCase();

      if (paymentFilter === "paid" && !(payment === "paid" || payment === "partially_paid")) {
        return false;
      }
      if (paymentFilter === "pending" && !(payment === "pending" || payment === "authorized" || payment === "unpaid")) {
        return false;
      }
      if (
        paymentFilter === "refunded" &&
        !(payment === "refunded" || payment === "partially_refunded" || payment === "voided")
      ) {
        return false;
      }

      if (fulfillmentFilter === "fulfilled" && fulfillment !== "fulfilled") {
        return false;
      }
      if (fulfillmentFilter === "unfulfilled" && fulfillment !== "unfulfilled") {
        return false;
      }
      if (fulfillmentFilter === "in_progress" && fulfillment !== "in_progress") {
        return false;
      }
      if (fulfillmentFilter === "on_hold" && fulfillment !== "on_hold") {
        return false;
      }

      if (!query) {
        return true;
      }

      const haystack = `${order.name} ${order.email ?? ""} ${order.shopify_id}`.toLowerCase();
      return haystack.includes(query);
    });
  }, [orders, orderSearch, paymentFilter, fulfillmentFilter]);

  const totalOrderPages = Math.max(1, Math.ceil(filteredOrders.length / orderPageSize));
  const safeOrderPage = Math.min(orderPage, totalOrderPages);
  const paginatedOrders = filteredOrders.slice((safeOrderPage - 1) * orderPageSize, safeOrderPage * orderPageSize);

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
              <button type="button" className="btn-secondary" onClick={handleSyncProducts} disabled={productSyncing || productLoading}>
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
                  <textarea value={productForm.description} onChange={(e) => setProductField("description", e.target.value)} rows={5} />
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
        <main className="orders-layout">
          <section className="card">
            <div className="kpi-grid">
              <article className="kpi-card">
                <h3>Today Revenue</h3>
                <p>{formatMoney(orderKpis.todayRevenue, "VND")}</p>
              </article>
              <article className="kpi-card">
                <h3>Pending Payment</h3>
                <p>{orderKpis.pendingCount}</p>
              </article>
              <article className="kpi-card">
                <h3>Unfulfilled</h3>
                <p>{orderKpis.unfulfilledCount}</p>
              </article>
            </div>

            <div className="card-head">
              <h2>Orders Manager</h2>
              <div className="order-head-actions">
                <button type="button" className="btn-secondary" onClick={handleSyncOrders} disabled={orderSyncing || orderLoading}>
                  {orderSyncing ? "Syncing..." : "Sync Orders"}
                </button>
                <button type="button" onClick={() => setDraftOrderModalOpen(true)} disabled={orderLoading || orderSyncing}>
                  Create Draft Order
                </button>
              </div>
            </div>

            <div className="action-bar">
              <input
                placeholder="Search by order name / email / shopify id"
                value={orderSearch}
                onChange={(e) => setOrderSearch(e.target.value)}
              />
              <select value={paymentFilter} onChange={(e) => setPaymentFilter(e.target.value as PaymentFilter)}>
                <option value="all">Payment: All</option>
                <option value="paid">Payment: Paid</option>
                <option value="pending">Payment: Pending</option>
                <option value="refunded">Payment: Refunded/Voided</option>
              </select>
              <select value={fulfillmentFilter} onChange={(e) => setFulfillmentFilter(e.target.value as FulfillmentFilter)}>
                <option value="all">Fulfillment: All</option>
                <option value="fulfilled">Fulfillment: Fulfilled</option>
                <option value="unfulfilled">Fulfillment: Unfulfilled</option>
                <option value="in_progress">Fulfillment: In progress</option>
                <option value="on_hold">Fulfillment: On hold</option>
              </select>
              <select value={orderPageSize} onChange={(e) => setOrderPageSize(Number(e.target.value))}>
                <option value={25}>25 / page</option>
                <option value={50}>50 / page</option>
                <option value={100}>100 / page</option>
              </select>
            </div>

            {orderError ? <p className="error">{orderError}</p> : null}
            {orderNotice ? <p className="notice">{orderNotice}</p> : null}

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>Customer</th>
                    <th>Total</th>
                    <th>Payment</th>
                    <th>Fulfillment</th>
                    <th>Created</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedOrders.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="empty">
                        No orders matched your filters.
                      </td>
                    </tr>
                  ) : (
                    paginatedOrders.map((order) => (
                      <tr key={order.id}>
                        <td>{order.name}</td>
                        <td>{order.email ?? "-"}</td>
                        <td>{formatMoney(order.total_price, order.currency)}</td>
                        <td>
                          <span className={getPaymentBadgeClass(order.financial_status)}>{order.financial_status}</span>
                        </td>
                        <td>
                          <span className={getFulfillmentBadgeClass(order.fulfillment_status)}>{order.fulfillment_status}</span>
                        </td>
                        <td>{formatOrderDate(order.created_at)}</td>
                        <td>
                          <div className="row-actions">
                            <button type="button" className="btn-secondary" onClick={() => setOrderDetails(order)}>
                              View Details
                            </button>
                            {getOrderAdminUrl(order) ? (
                              <a className="btn-link" href={getOrderAdminUrl(order) ?? "#"} target="_blank" rel="noreferrer">
                                Open in Shopify
                              </a>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="pagination">
              <button type="button" className="btn-secondary" onClick={() => setOrderPage((p) => Math.max(1, p - 1))} disabled={safeOrderPage <= 1}>
                Previous
              </button>
              <span>
                Page {safeOrderPage} / {totalOrderPages}
              </span>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setOrderPage((p) => Math.min(totalOrderPages, p + 1))}
                disabled={safeOrderPage >= totalOrderPages}
              >
                Next
              </button>
            </div>
          </section>
        </main>
      )}

      {draftOrderModalOpen ? (
        <div className="modal-backdrop" onClick={() => setDraftOrderModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>Create Draft Order</h3>
              <button type="button" className="btn-secondary" onClick={() => setDraftOrderModalOpen(false)}>
                Close
              </button>
            </div>
            <form onSubmit={handleCreateDraftOrder} className="form">
              <label>
                Customer Email
                <input value={draftOrderForm.email} onChange={(e) => setOrderField("email", e.target.value)} />
              </label>
              <label>
                Item Title
                <input value={draftOrderForm.lineItemTitle} onChange={(e) => setOrderField("lineItemTitle", e.target.value)} required />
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
          </div>
        </div>
      ) : null}

      {orderDetails ? (
        <div className="modal-backdrop" onClick={() => setOrderDetails(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>{orderDetails.name}</h3>
              <button type="button" className="btn-secondary" onClick={() => setOrderDetails(null)}>
                Close
              </button>
            </div>
            <div className="details-grid">
              <p>
                <strong>Customer:</strong> {orderDetails.email ?? "-"}
              </p>
              <p>
                <strong>Total:</strong> {formatMoney(orderDetails.total_price, orderDetails.currency)}
              </p>
              <p>
                <strong>Payment:</strong> <span className={getPaymentBadgeClass(orderDetails.financial_status)}>{orderDetails.financial_status}</span>
              </p>
              <p>
                <strong>Fulfillment:</strong>{" "}
                <span className={getFulfillmentBadgeClass(orderDetails.fulfillment_status)}>{orderDetails.fulfillment_status}</span>
              </p>
              <p>
                <strong>Created:</strong> {formatOrderDate(orderDetails.created_at)}
              </p>
              <p>
                <strong>Updated:</strong> {formatOrderDate(orderDetails.updated_at)}
              </p>
            </div>
            {getOrderAdminUrl(orderDetails) ? (
              <a className="btn-link" href={getOrderAdminUrl(orderDetails) ?? "#"} target="_blank" rel="noreferrer">
                Open in Shopify
              </a>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
