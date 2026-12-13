import { defineApp } from "@critcap/tracelight";

// Three synthetic cases. No network or API keys required.
const orders = {
  "A-42": { status: "shipped", eta: "Friday" },
  "A-07": { status: "processing", eta: "Monday" },
  "A-18": { status: "delivered", eta: "Tuesday" },
};

export default defineApp<keyof typeof orders>({
  cases: [
    { id: "in-transit", input: "A-42" },
    { id: "processing", input: "A-07" },
    { id: "delivery-confirmation", input: "A-18" },
  ],
  async run(id, ctx) {
    const order = await ctx.tool("lookup_order", { id }, () => orders[id]);
    const prompt = { question: "Where is my order?", order };
    return ctx.generate({ model: "fixture", prompt }, (model) => {
      const wrong = model === "buggy" && order.status === "shipped";
      const text =
        order.status === "delivered"
          ? `Your order arrived on ${order.eta}.`
          : `Your order is ${order.status}. Expect it on ${wrong ? "Sunday" : order.eta}.`;
      return { text, costUsd: wrong ? 0.008 : 0.002 };
    });
  },
});
