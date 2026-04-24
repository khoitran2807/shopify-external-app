import { CreateDraftOrderInput, FinancialStatus, FulfillmentStatus } from "../types/order";
import { ProductInput, ProductStatus } from "../types/product";

const apiVersion = "2024-01";

function requireRuntimeEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing ${name} in environment variables.`);
  }
  return value;
}

export function getCurrentShopDomain(): string {
  return requireRuntimeEnv("SHOPIFY_STORE_DOMAIN");
}

let cachedShopDomainForMetadata: string | null = null;

interface GraphqlResponse<T> {
  data?: T;
  errors?: Array<{ message: string }>;
}

interface ShopifyUserError {
  field: string[] | null;
  message: string;
}

interface ProductVariantDetails {
  id: string;
  inventoryItem: {
    id: string;
  } | null;
}

interface ProductMutationResult {
  product: {
    id: string;
    variants: {
      edges: Array<{ node: ProductVariantDetails }>;
    };
  } | null;
  userErrors: ShopifyUserError[];
}

interface ImageUploadInput {
  dataUrl: string;
  filename: string;
  mimeType: string;
}

interface ProductCreateResult {
  productId: string;
  imageUrl: string | null;
}

let cachedLocationId: string | null = null;

async function requestShopify<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const shopDomain = requireRuntimeEnv("SHOPIFY_STORE_DOMAIN");
  const accessToken = requireRuntimeEnv("SHOPIFY_ACCESS_TOKEN");
  const endpoint = `https://${shopDomain}/admin/api/${apiVersion}/graphql.json`;

  if (cachedShopDomainForMetadata !== shopDomain) {
    cachedLocationId = null;
    cachedPublicationIds = null;
    cachedShopDomainForMetadata = shopDomain;
  }

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Shopify-Access-Token": accessToken
    },
    body: JSON.stringify({ query, variables })
  });

  const body = (await response.json()) as GraphqlResponse<T>;

  if (!response.ok || body.errors?.length) {
    const message = body.errors?.map((error) => error.message).join("; ") ?? response.statusText;
    throw new Error(`Shopify GraphQL request failed: ${message}`);
  }

  if (!body.data) {
    throw new Error("Shopify GraphQL request returned no data.");
  }

  return body.data;
}

function throwOnUserErrors(prefix: string, errors: ShopifyUserError[]): void {
  if (errors.length === 0) {
    return;
  }
  const message = errors.map((item) => item.message).join("; ");
  throw new Error(`${prefix}: ${message}`);
}

async function getPrimaryLocationId(): Promise<string> {
  if (cachedLocationId) {
    return cachedLocationId;
  }

  const query = `
    query getPrimaryLocation {
      locations(first: 1) {
        edges {
          node {
            id
          }
        }
      }
    }
  `;

  type DataShape = {
    locations: {
      edges: Array<{ node: { id: string } }>;
    };
  };

  const data = await requestShopify<DataShape>(query, {});
  const locationId = data.locations.edges[0]?.node.id;
  if (!locationId) {
    throw new Error("No Shopify location found for inventory.");
  }

  cachedLocationId = locationId;
  return locationId;
}

let cachedPublicationIds: string[] | null = null;

async function fetchAllPublications(): Promise<string[]> {
  if (cachedPublicationIds) {
    return cachedPublicationIds;
  }

  const query = `
    query getPublications {
      publications(first: 10) {
        edges {
          node {
            id
          }
        }
      }
    }
  `;

  type DataShape = {
    publications: {
      edges: Array<{ node: { id: string } }>;
    };
  };

  const data = await requestShopify<DataShape>(query, {});
  cachedPublicationIds = data.publications.edges.map((edge) => edge.node.id);
  return cachedPublicationIds;
}

async function publishProduct(productId: string, publicationIds: string[]): Promise<void> {
  const mutation = `
    mutation publishablePublish($id: ID!, $input: [PublicationInput!]!) {
      publishablePublish(id: $id, input: $input) {
        userErrors {
          field
          message
        }
      }
    }
  `;

  type DataShape = {
    publishablePublish: {
      userErrors: ShopifyUserError[];
    };
  };

  const input = publicationIds.map((id) => ({ publicationId: id }));
  const data = await requestShopify<DataShape>(mutation, { id: productId, input });
  throwOnUserErrors("Shopify publishablePublish userErrors", data.publishablePublish.userErrors);
}

async function updateVariantDetails(productId: string, variantId: string, input: ProductInput): Promise<void> {
  const mutation = `
    mutation productVariantsBulkUpdate($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
      productVariantsBulkUpdate(productId: $productId, variants: $variants) {
        userErrors {
          field
          message
        }
      }
    }
  `;

  type DataShape = {
    productVariantsBulkUpdate: {
      userErrors: ShopifyUserError[];
    };
  };

  const data = await requestShopify<DataShape>(mutation, {
    productId,
    variants: [
      {
        id: variantId,
        price: input.price.toFixed(2),
        compareAtPrice: input.compareAtPrice === null ? null : input.compareAtPrice.toFixed(2),
        barcode: input.barcode,
        inventoryItem: {
          sku: input.sku,
          cost: input.cost.toFixed(2),
          tracked: true
        }
      }
    ]
  });

  throwOnUserErrors("Shopify productVariantsBulkUpdate userErrors", data.productVariantsBulkUpdate.userErrors);
}

async function setInventoryQuantity(inventoryItemId: string, quantity: number): Promise<void> {
  const locationId = await getPrimaryLocationId();
  const mutation = `
    mutation inventorySetOnHandQuantities($input: InventorySetOnHandQuantitiesInput!) {
      inventorySetOnHandQuantities(input: $input) {
        userErrors {
          field
          message
        }
      }
    }
  `;

  type DataShape = {
    inventorySetOnHandQuantities: {
      userErrors: ShopifyUserError[];
    };
  };

  const data = await requestShopify<DataShape>(mutation, {
    input: {
      reason: "correction",
      setQuantities: [
        {
          inventoryItemId,
          locationId,
          quantity
        }
      ]
    }
  });

  throwOnUserErrors("Shopify inventorySetOnHandQuantities userErrors", data.inventorySetOnHandQuantities.userErrors);
}

async function attachImageFromUrl(productId: string, imageUrl: string): Promise<void> {
  const mutation = `
    mutation productCreateMedia($productId: ID!, $media: [CreateMediaInput!]!) {
      productCreateMedia(productId: $productId, media: $media) {
        media {
          mediaContentType
        }
        mediaUserErrors {
          field
          message
        }
      }
    }
  `;

  type DataShape = {
    productCreateMedia: {
      media: Array<{ mediaContentType: string }>;
      mediaUserErrors: ShopifyUserError[];
    };
  };

  const data = await requestShopify<DataShape>(mutation, {
    productId,
    media: [
      {
        mediaContentType: "IMAGE",
        originalSource: imageUrl
      }
    ]
  });

  throwOnUserErrors("Shopify productCreateMedia userErrors", data.productCreateMedia.mediaUserErrors);
}

function parseDataUrlImage(upload: ImageUploadInput): { mimeType: string; base64Payload: string; buffer: Buffer } {
  const match = upload.dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) {
    throw new Error("Invalid image data URL format.");
  }

  const mimeType = match[1];
  const base64Payload = match[2];
  if (!mimeType.startsWith("image/")) {
    throw new Error("Only image uploads are supported.");
  }

  return {
    mimeType,
    base64Payload,
    buffer: Buffer.from(base64Payload, "base64")
  };
}

function parseNumericIdFromGid(gid: string): string {
  const numericId = gid.split("/").pop() ?? "";
  if (!/^\d+$/.test(numericId)) {
    throw new Error(`Invalid Shopify GID: ${gid}`);
  }
  return numericId;
}

async function uploadProductImageViaRest(productGid: string, upload: ImageUploadInput): Promise<string | null> {
  const shopDomain = requireRuntimeEnv("SHOPIFY_STORE_DOMAIN");
  const accessToken = requireRuntimeEnv("SHOPIFY_ACCESS_TOKEN");
  const productId = parseNumericIdFromGid(productGid);
  const safeFilename = upload.filename.replace(/[^\w.\-]/g, "_");
  const { mimeType, base64Payload, buffer } = parseDataUrlImage(upload);

  const response = await fetch(`https://${shopDomain}/admin/api/${apiVersion}/products/${productId}/images.json`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Shopify-Access-Token": accessToken
    },
    body: JSON.stringify({
      image: {
        filename: safeFilename,
        attachment: base64Payload,
        alt: safeFilename,
        mime_type: mimeType
      }
    })
  });

  if (!response.ok) {
    const responseText = await response.text();
    throw new Error(`Shopify REST image upload failed: ${response.status} ${responseText}`);
  }

  if (buffer.length === 0) {
    return null;
  }

  const payload = (await response.json()) as { image?: { src?: string | null } };
  return payload.image?.src ?? null;
}

function getProductStatus(status: ProductStatus): "ACTIVE" | "DRAFT" {
  return status === "DRAFT" ? "DRAFT" : "ACTIVE";
}

function getFirstVariant(result: ProductMutationResult): ProductVariantDetails {
  const variant = result.product?.variants.edges[0]?.node;
  if (!variant?.id) {
    throw new Error("Shopify mutation did not return a primary variant.");
  }
  return variant;
}

export async function createShopifyProduct(
  input: ProductInput,
  imageUpload?: ImageUploadInput | null
): Promise<ProductCreateResult> {
  const mutation = `
    mutation productCreate($input: ProductInput!) {
      productCreate(input: $input) {
        product {
          id
          variants(first: 1) {
            edges {
              node {
                id
                inventoryItem {
                  id
                }
              }
            }
          }
        }
        userErrors {
          field
          message
        }
      }
    }
  `;

  type DataShape = {
    productCreate: ProductMutationResult;
  };

  const data = await requestShopify<DataShape>(mutation, {
    input: {
      title: input.title,
      descriptionHtml: input.description,
      status: getProductStatus(input.status)
    }
  });

  throwOnUserErrors("Shopify productCreate userErrors", data.productCreate.userErrors);

  const productId = data.productCreate.product?.id;
  if (!productId) {
    throw new Error("Shopify productCreate did not return a product id.");
  }

  const variant = getFirstVariant(data.productCreate);
  await updateVariantDetails(productId, variant.id, input);
  if (variant.inventoryItem?.id) {
    await setInventoryQuantity(variant.inventoryItem.id, input.inventoryQuantity);
  }
  let uploadedImageUrl: string | null = null;
  if (imageUpload) {
    uploadedImageUrl = await uploadProductImageViaRest(productId, imageUpload);
  } else if (input.imageUrl) {
    await attachImageFromUrl(productId, input.imageUrl);
    uploadedImageUrl = input.imageUrl;
  }

  if (input.status === "ACTIVE") {
    const publicationIds = await fetchAllPublications();
    if (publicationIds.length > 0) {
      await publishProduct(productId, publicationIds);
    }
  }

  return {
    productId,
    imageUrl: uploadedImageUrl
  };
}

export async function updateShopifyProduct(
  input: ProductInput & { id: string },
  imageUpload?: ImageUploadInput | null
): Promise<string | null> {
  const mutation = `
    mutation productUpdate($input: ProductInput!) {
      productUpdate(input: $input) {
        product {
          id
          variants(first: 1) {
            edges {
              node {
                id
                inventoryItem {
                  id
                }
              }
            }
          }
        }
        userErrors {
          field
          message
        }
      }
    }
  `;

  type DataShape = {
    productUpdate: ProductMutationResult;
  };

  const data = await requestShopify<DataShape>(mutation, {
    input: {
      id: input.id,
      title: input.title,
      descriptionHtml: input.description,
      status: getProductStatus(input.status)
    }
  });

  throwOnUserErrors("Shopify productUpdate userErrors", data.productUpdate.userErrors);

  const product = data.productUpdate.product;
  if (!product?.id) {
    throw new Error("Shopify productUpdate did not return a product id.");
  }

  const variant = getFirstVariant(data.productUpdate);
  await updateVariantDetails(product.id, variant.id, input);
  if (variant.inventoryItem?.id) {
    await setInventoryQuantity(variant.inventoryItem.id, input.inventoryQuantity);
  }
  let uploadedImageUrl: string | null = null;
  if (imageUpload) {
    uploadedImageUrl = await uploadProductImageViaRest(product.id, imageUpload);
  } else if (input.imageUrl) {
    await attachImageFromUrl(product.id, input.imageUrl);
    uploadedImageUrl = input.imageUrl;
  }

  return uploadedImageUrl;
}

export async function deleteShopifyProduct(productId: string): Promise<void> {
  const mutation = `
    mutation productDelete($input: ProductDeleteInput!) {
      productDelete(input: $input) {
        deletedProductId
        userErrors {
          field
          message
        }
      }
    }
  `;

  type DataShape = {
    productDelete: {
      deletedProductId: string | null;
      userErrors: ShopifyUserError[];
    };
  };

  const data = await requestShopify<DataShape>(mutation, {
    input: {
      id: productId
    }
  });

  throwOnUserErrors("Shopify productDelete userErrors", data.productDelete.userErrors);
}

export async function getAllShopifyProducts(pageSize = 100): Promise<
  Array<{
    id: string;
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
  }>
> {
  const query = `
    query getProducts($first: Int!, $after: String) {
      products(first: $first, after: $after) {
        pageInfo {
          hasNextPage
        }
        edges {
          cursor
          node {
            id
            title
            descriptionHtml
            status
            featuredImage {
              url
            }
            variants(first: 1) {
              edges {
                node {
                  price
                  compareAtPrice
                  sku
                  barcode
                  inventoryQuantity
                  inventoryItem {
                    unitCost {
                      amount
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  `;

  type DataShape = {
    products: {
      pageInfo: {
        hasNextPage: boolean;
      };
      edges: Array<{
        cursor: string;
        node: {
          id: string;
          title: string;
          descriptionHtml: string;
          status: ProductStatus;
          featuredImage: { url: string } | null;
          variants: {
            edges: Array<{
              node: {
                price: string;
                compareAtPrice: string | null;
                sku: string | null;
                barcode: string | null;
                inventoryQuantity: number | null;
                inventoryItem: {
                  unitCost: {
                    amount: string;
                  } | null;
                } | null;
              };
            }>;
          };
        };
      }>;
    };
  };

  const products: Array<{
    id: string;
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
  }> = [];
  let cursor: string | null = null;
  let hasNextPage = true;

  while (hasNextPage) {
    const data: DataShape = await requestShopify<DataShape>(query, {
      first: pageSize,
      after: cursor
    });

    for (const edge of data.products.edges) {
      const variant = edge.node.variants.edges[0]?.node;
      products.push({
        id: edge.node.id,
        title: edge.node.title,
        description: edge.node.descriptionHtml ?? "",
        status: edge.node.status === "DRAFT" ? "DRAFT" : "ACTIVE",
        price: Number(variant?.price ?? 0),
        compareAtPrice: variant?.compareAtPrice ? Number(variant.compareAtPrice) : null,
        cost: Number(variant?.inventoryItem?.unitCost?.amount ?? 0),
        sku: variant?.sku ?? null,
        barcode: variant?.barcode ?? null,
        inventoryQuantity: variant?.inventoryQuantity ?? 0,
        imageUrl: edge.node.featuredImage?.url ?? null
      });
    }

    hasNextPage = data.products.pageInfo.hasNextPage;
    cursor = data.products.edges.length > 0 ? data.products.edges[data.products.edges.length - 1].cursor : null;

    if (hasNextPage && !cursor) {
      throw new Error("Shopify pagination failed: missing cursor for next page.");
    }
  }

  return products;
}

function normalizeFinancialStatus(value: string | null | undefined): FinancialStatus {
  const normalized = (value ?? "").toLowerCase();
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

function normalizeFulfillmentStatus(value: string | null | undefined): FulfillmentStatus {
  const normalized = (value ?? "").toLowerCase();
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

export async function getAllShopifyOrders(pageSize = 100): Promise<
  Array<{
    id: string;
    name: string;
    email: string | null;
    totalPrice: number;
    currency: string;
    financialStatus: FinancialStatus;
    fulfillmentStatus: FulfillmentStatus;
    createdAt: string | null;
    updatedAt: string | null;
    cancelledAt: string | null;
  }>
> {
  const query = `
    query getOrders($first: Int!, $after: String) {
      orders(first: $first, after: $after, reverse: true) {
        pageInfo {
          hasNextPage
        }
        edges {
          cursor
          node {
            id
            name
            email
            createdAt
            updatedAt
            cancelledAt
            displayFinancialStatus
            displayFulfillmentStatus
            totalPriceSet {
              shopMoney {
                amount
                currencyCode
              }
            }
          }
        }
      }
    }
  `;

  type DataShape = {
    orders: {
      pageInfo: {
        hasNextPage: boolean;
      };
      edges: Array<{
        cursor: string;
        node: {
          id: string;
          name: string;
          email: string | null;
          createdAt: string | null;
          updatedAt: string | null;
          cancelledAt: string | null;
          displayFinancialStatus: string | null;
          displayFulfillmentStatus: string | null;
          totalPriceSet: {
            shopMoney: {
              amount: string;
              currencyCode: string;
            };
          };
        };
      }>;
    };
  };

  const orders: Array<{
    id: string;
    name: string;
    email: string | null;
    totalPrice: number;
    currency: string;
    financialStatus: FinancialStatus;
    fulfillmentStatus: FulfillmentStatus;
    createdAt: string | null;
    updatedAt: string | null;
    cancelledAt: string | null;
  }> = [];

  let cursor: string | null = null;
  let hasNextPage = true;

  while (hasNextPage) {
    const data: DataShape = await requestShopify<DataShape>(query, {
      first: pageSize,
      after: cursor
    });

    for (const edge of data.orders.edges) {
      const money = edge.node.totalPriceSet.shopMoney;
      orders.push({
        id: edge.node.id,
        name: edge.node.name,
        email: edge.node.email,
        totalPrice: Number(money.amount),
        currency: money.currencyCode,
        financialStatus: normalizeFinancialStatus(edge.node.displayFinancialStatus),
        fulfillmentStatus: normalizeFulfillmentStatus(edge.node.displayFulfillmentStatus),
        createdAt: edge.node.createdAt,
        updatedAt: edge.node.updatedAt,
        cancelledAt: edge.node.cancelledAt
      });
    }

    hasNextPage = data.orders.pageInfo.hasNextPage;
    cursor = data.orders.edges.length > 0 ? data.orders.edges[data.orders.edges.length - 1].cursor : null;
    if (hasNextPage && !cursor) {
      throw new Error("Shopify order pagination failed: missing cursor for next page.");
    }
  }

  return orders;
}

export async function getShopifyOrder(shopifyGid: string): Promise<{
  id: string;
  name: string;
  email: string | null;
  totalPrice: number;
  currency: string;
  financialStatus: FinancialStatus;
  fulfillmentStatus: FulfillmentStatus;
  createdAt: string | null;
  updatedAt: string | null;
  cancelledAt: string | null;
} | null> {
  const query = `
    query getOrder($id: ID!) {
      order(id: $id) {
        id
        name
        email
        createdAt
        updatedAt
        cancelledAt
        displayFinancialStatus
        displayFulfillmentStatus
        totalPriceSet {
          shopMoney {
            amount
            currencyCode
          }
        }
      }
    }
  `;

  type DataShape = {
    order: {
      id: string;
      name: string;
      email: string | null;
      createdAt: string | null;
      updatedAt: string | null;
      cancelledAt: string | null;
      displayFinancialStatus: string | null;
      displayFulfillmentStatus: string | null;
      totalPriceSet: {
        shopMoney: {
          amount: string;
          currencyCode: string;
        };
      };
    } | null;
  };

  const data = await requestShopify<DataShape>(query, { id: shopifyGid });
  const order = data.order;
  if (!order) {
    return null;
  }

  const money = order.totalPriceSet.shopMoney;
  return {
    id: order.id,
    name: order.name,
    email: order.email,
    totalPrice: Number(money.amount),
    currency: money.currencyCode,
    financialStatus: normalizeFinancialStatus(order.displayFinancialStatus),
    fulfillmentStatus: normalizeFulfillmentStatus(order.displayFulfillmentStatus),
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    cancelledAt: order.cancelledAt
  };
}

export async function createShopifyDraftOrder(input: CreateDraftOrderInput): Promise<{
  id: string;
  name: string;
  email: string | null;
  totalPrice: number;
  currency: string;
  financialStatus: FinancialStatus;
  fulfillmentStatus: FulfillmentStatus;
  createdAt: string | null;
  updatedAt: string | null;
  cancelledAt: string | null;
}> {
  const mutation = `
    mutation draftOrderCreate($input: DraftOrderInput!) {
      draftOrderCreate(input: $input) {
        draftOrder {
          id
        }
        userErrors {
          field
          message
        }
      }
    }
  `;

  type DraftCreateData = {
    draftOrderCreate: {
      draftOrder: { id: string } | null;
      userErrors: ShopifyUserError[];
    };
  };

  const created = await requestShopify<DraftCreateData>(mutation, {
    input: {
      email: input.email,
      lineItems: [
        {
          title: input.lineItemTitle,
          quantity: input.quantity,
          originalUnitPrice: input.lineItemPrice.toFixed(2)
        }
      ]
    }
  });
  throwOnUserErrors("Shopify draftOrderCreate userErrors", created.draftOrderCreate.userErrors);

  const draftOrderId = created.draftOrderCreate.draftOrder?.id;
  if (!draftOrderId) {
    throw new Error("Shopify draftOrderCreate did not return draft order id.");
  }

  const completeMutation = `
    mutation draftOrderComplete($id: ID!) {
      draftOrderComplete(id: $id) {
        draftOrder {
          order {
            id
            name
            email
            createdAt
            updatedAt
            cancelledAt
            displayFinancialStatus
            displayFulfillmentStatus
            totalPriceSet {
              shopMoney {
                amount
                currencyCode
              }
            }
          }
        }
        userErrors {
          field
          message
        }
      }
    }
  `;

  type CompleteData = {
    draftOrderComplete: {
      draftOrder: {
        order: {
          id: string;
          name: string;
          email: string | null;
          createdAt: string | null;
          updatedAt: string | null;
          cancelledAt: string | null;
          displayFinancialStatus: string | null;
          displayFulfillmentStatus: string | null;
          totalPriceSet: {
            shopMoney: {
              amount: string;
              currencyCode: string;
            };
          };
        } | null;
      } | null;
      userErrors: ShopifyUserError[];
    };
  };

  const completed = await requestShopify<CompleteData>(completeMutation, {
    id: draftOrderId
  });
  throwOnUserErrors("Shopify draftOrderComplete userErrors", completed.draftOrderComplete.userErrors);

  const order = completed.draftOrderComplete.draftOrder?.order;
  if (!order?.id) {
    throw new Error("Shopify draftOrderComplete did not return order.");
  }

  return {
    id: order.id,
    name: order.name,
    email: order.email,
    totalPrice: Number(order.totalPriceSet.shopMoney.amount),
    currency: order.totalPriceSet.shopMoney.currencyCode,
    financialStatus: normalizeFinancialStatus(order.displayFinancialStatus),
    fulfillmentStatus: normalizeFulfillmentStatus(order.displayFulfillmentStatus),
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    cancelledAt: order.cancelledAt
  };
}
