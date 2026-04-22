export type FinancialStatus =
  | "paid"
  | "pending"
  | "authorized"
  | "partially_paid"
  | "partially_refunded"
  | "refunded"
  | "voided"
  | "unpaid"
  | "unknown";

export type FulfillmentStatus =
  | "fulfilled"
  | "partial"
  | "unfulfilled"
  | "restocked"
  | "in_progress"
  | "on_hold"
  | "scheduled"
  | "open"
  | "cancelled"
  | "unknown";

export interface OrderRecord {
  id: number;
  shop_domain: string;
  shopify_id: string;
  name: string;
  email: string | null;
  total_price: number;
  currency: string;
  financial_status: FinancialStatus;
  fulfillment_status: FulfillmentStatus;
  created_at: string | null;
  updated_at: string | null;
  cancelled_at: string | null;
  last_webhook_sync: string | null;
}

export interface SyncOrderInput {
  shopDomain: string;
  shopifyId: string;
  name: string;
  email: string | null;
  totalPrice: number;
  currency: string;
  financialStatus: FinancialStatus;
  fulfillmentStatus: FulfillmentStatus;
  createdAt: string | null;
  updatedAt: string | null;
  cancelledAt: string | null;
  syncedAt: string;
}

export interface CreateDraftOrderInput {
  email: string | null;
  lineItemTitle: string;
  lineItemPrice: number;
  quantity: number;
}

