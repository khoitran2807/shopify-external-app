import "dotenv/config";

const NGROK_URL = process.argv[2];
const SHOP_DOMAIN = process.env.SHOPIFY_STORE_DOMAIN;
const ACCESS_TOKEN = process.env.SHOPIFY_ACCESS_TOKEN;

if (!NGROK_URL || !NGROK_URL.includes("ngrok")) {
  console.error("❌ ERROR: Please provide a valid APP_URL from ngrok.");
  process.exit(1);
}

if (!SHOP_DOMAIN || !ACCESS_TOKEN) {
  console.error("❌ ERROR: Missing SHOPIFY_STORE_DOMAIN or SHOPIFY_ACCESS_TOKEN in .env");
  process.exit(1);
}

const ENDPOINT = `https://${SHOP_DOMAIN}/admin/api/2024-01/graphql.json`;
const WEBHOOK_PATH = `${NGROK_URL}/api/webhooks/shopify`;
const TOPICS = [
  "PRODUCTS_CREATE",
  "PRODUCTS_UPDATE",
  "PRODUCTS_DELETE",
  "ORDERS_CREATE",
  "ORDERS_UPDATED",
  "ORDERS_CANCELLED",
  "ORDERS_PAID",
  "ORDERS_FULFILLED",
  "ORDERS_PARTIALLY_FULFILLED"
];

async function runGraphQL(query: string, variables: object) {
  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Shopify-Access-Token": ACCESS_TOKEN as string,
    },
    body: JSON.stringify({ query, variables }),
  });
  const data = await response.json();
  if (data.errors) {
    throw new Error(JSON.stringify(data.errors, null, 2));
  }
  return data.data;
}

async function getExistingWebhooks(): Promise<string[]> {
  const query = `
    query {
      webhookSubscriptions(first: 50) {
        edges {
          node {
            id
          }
        }
      }
    }
  `;
  const result = await runGraphQL(query, {});
  return result.webhookSubscriptions.edges.map((edge: any) => edge.node.id);
}

async function deleteWebhook(id: string) {
  const mutation = `
    mutation webhookSubscriptionDelete($id: ID!) {
      webhookSubscriptionDelete(id: $id) {
        userErrors { field message }
      }
    }
  `;
  await runGraphQL(mutation, { id });
}

async function createWebhook(topic: string) {
  const mutation = `
    mutation webhookSubscriptionCreate($topic: WebhookSubscriptionTopic!, $webhookSubscription: WebhookSubscriptionInput!) {
      webhookSubscriptionCreate(topic: $topic, webhookSubscription: $webhookSubscription) {
        userErrors { field message }
      }
    }
  `;
  const variables = {
    topic,
    webhookSubscription: {
      callbackUrl: WEBHOOK_PATH,
      format: "JSON"
    }
  };
  const result = await runGraphQL(mutation, variables);
  const errors = result.webhookSubscriptionCreate?.userErrors;
  if (errors && errors.length > 0) {
    throw new Error(JSON.stringify(errors));
  }
}

async function bootstrap() {
  console.log(`🚀 Bắt đầu cấu hình tự động Webhook...`);
  console.log(`🌐 Target: ${WEBHOOK_PATH}\n`);

  try {
    const existingIds = await getExistingWebhooks();
    for (const id of existingIds) {
      console.log(`🗑️ Đang xóa Webhook cũ: ${id}`);
      await deleteWebhook(id);
    }

    for (const topic of TOPICS) {
      console.log(`✅ Đang đăng ký: ${topic} => ${WEBHOOK_PATH}`);
      await createWebhook(topic);
    }

    console.log(`\n🎉 HOÀN TẤT TẤT CẢ TỰ ĐỘNG HÓA! App đã sẵn sàng nhận Real-time Webhooks.`);
  } catch (error) {
    console.error("❌ Failed:", error);
    process.exit(1);
  }
}

bootstrap();
