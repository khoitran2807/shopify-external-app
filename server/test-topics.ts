import { requestShopify } from "./src/services/shopify";

async function run() {
  const query = `
    query {
      __type(name: "WebhookSubscriptionTopic") {
        enumValues {
          name
        }
      }
    }
  `;
  try {
    const data = await requestShopify<any>(query, {});
    const topics = data.__type.enumValues.map((e: any) => e.name);
    console.log("Topics related to fulfillment:");
    console.log(topics.filter((t: string) => t.includes("FULFILL")));
  } catch (err) {
    console.error(err);
  }
}

run();
