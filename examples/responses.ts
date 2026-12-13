import { defineApp, type Json } from "@critcap/tracelight";

// Calls the Responses API. The only function executes locally through ctx.tool().
export default defineApp<string>({
  cases: [{ id: "shipping-date", input: "When will my order A-42 arrive?" }],
  async run(question, ctx) {
    const input: Json[] = [{ role: "user", content: question }];
    for (let turn = 0; turn < 4; turn++) {
      const reply = await ctx.responses({
        model: "gpt-5",
        instructions: "Use lookup_order for the delivery date. Answer in one sentence.",
        input,
        tools: [
          {
            type: "function",
            name: "lookup_order",
            description: "Get the expected delivery date.",
            parameters: {
              type: "object",
              properties: { id: { type: "string" } },
              required: ["id"],
              additionalProperties: false,
            },
            strict: true,
          },
        ],
      });
      if (!reply.calls.length) return reply.text;
      input.push(...reply.output);
      for (const call of reply.calls) {
        if (call.name !== "lookup_order") throw new Error("Unexpected function");
        const args = JSON.parse(call.arguments);
        const result = await ctx.tool(call.name, args, () =>
          args.id === "A-42" ? { eta: "Friday" } : { eta: "Unknown" },
        );
        input.push({
          type: "function_call_output",
          call_id: call.call_id,
          output: JSON.stringify(result),
        });
      }
    }
    throw new Error("Exceeded four model turns");
  },
});
