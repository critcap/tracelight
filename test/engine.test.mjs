import test from "node:test";
import assert from "node:assert/strict";
import {
  capture,
  record,
  replay,
  evaluate,
  renderText,
  renderHtml,
  snapshotSchema,
  configSchema,
  cosine,
} from "@critcap/tracelight";

const sample = { id: "customer", input: { user: "Nina" } };
const simple = { cases: [sample], run: () => "Friday" };
const one = (options = {}) => ({
  version: 1,
  traces: [{ ...sample, steps: [], output: "Friday", latencyMs: 100, costUsd: 1, ...options }],
});

test("capture snapshots the prompt, original input and model costs", async () => {
  const values = structuredClone(sample);
  const trace = await capture(
    values,
    async (input, ctx) => {
      const text = await ctx.generate({ model: "custom", prompt: input }, () => ({
        text: "hello",
        tokens: { input: 100, output: 25 },
      }));
      input.user = "updated";
      await ctx.generate({ model: "other", prompt: text }, () => ({ text: "world", costUsd: 0.1 }));
      return text;
    },
    { prices: { custom: { inputPerMillion: 2, outputPerMillion: 4 } } },
  );
  assert.equal(trace.steps[0].prompt.user, "Nina");
  assert.equal(trace.input.user, "Nina");
  assert.equal(trace.costUsd, 0.1 + 0.0003);
  assert.equal(trace.output, "hello");
  assert.equal(values.input.user, "Nina");
});

test("replay uses stored input and ordered fixtures for tools and MCP without invoking handlers", async () => {
  let effects = 0;
  const run = async (input, ctx) => {
    const data = await ctx.tool("lookup", { user: input.user }, () => {
      effects++;
      return { id: 123 };
    });
    const details = await ctx.mcp(
      {
        async callTool({ name, arguments: args }) {
          effects++;
          return { name, ...args };
        },
      },
      "get_order",
      data,
    );
    return ctx.generate({ model: "original", prompt: details }, (model) => ({ text: model }));
  };
  const base = await record({ ...simple, run });
  const result = await replay(base, run, { model: "new" });
  assert.equal(effects, 2);
  assert.equal(result.traces[0].output, "new");
  assert.deepEqual(
    result.traces[0].steps.map((s) => s.replayed),
    [true, true, undefined],
  );
  assert.equal(base.traces[0].steps[0].replayed, undefined);
  assert.deepEqual((await evaluate(base, result)).results[0].failures, ["Output changed"]);
});

test("a tool mismatch fails even if the app catches the error, skipping calls fails too", async () => {
  const base = await record({
    ...simple,
    run: (_, ctx) => ctx.tool("refund", { usd: 2 }, () => "Friday"),
  });
  const changed = await replay(base, async (_, ctx) => {
    try {
      await ctx.tool("refund", { usd: 3 }, () => assert.fail("live execution"));
    } catch {}
    return "Friday";
  });
  assert.match(changed.traces[0].error, /does not match/);
  const skipped = await replay(base, simple.run);
  assert.match((await evaluate(base, skipped)).results[0].failures[0], /Tool sequence/);
});

test("a candidate error cannot be hidden by identical text or a skipped model override", async () => {
  const base = await record(simple);
  const candidate = await replay(base, () => {
    throw new Error("offline");
  });
  assert.match((await evaluate(base, candidate)).results[0].failures[0], /offline/);
  await assert.rejects(record(simple, { model: "ignored" }), /Model override/);
});

test("a suite cannot silently pass when cases, inputs or IDs change", async () => {
  const extra = one({ id: "unexpected" });
  const result = await evaluate(one(), extra);
  assert.equal(result.failed, 2);
  assert.equal((await evaluate(one(), one({ input: "changed" }))).passed, false);
  assert.throws(() => snapshotSchema.parse({ version: 1, traces: [] }));
  assert.throws(
    () => snapshotSchema.parse({ version: 1, traces: [...one().traces, ...one().traces] }),
    /Duplicate/,
  );
  assert.throws(() => configSchema.parse({ maxCost: 1 }));
  assert.throws(() => configSchema.parse({ minSimilarity: 0.7 }), /requires/);
  assert.throws(() => configSchema.parse({ maxLatencyMs: -5 }));
  assert.throws(() =>
    configSchema.parse({ rubrics: [{ name: "x", criteria: "y", minScore: 0.7 }] }),
  );
});

test("budget gates include boundaries, missing measurements and zero baselines", async () => {
  const gates = {
    maxLatencyMs: 120,
    maxLatencyIncreasePct: 20,
    maxCostUsd: 1.5,
    maxCostIncreasePct: 50,
  };
  assert.equal((await evaluate(one(), one({ latencyMs: 120, costUsd: 1.5 }), gates)).passed, true);
  assert.equal(
    (await evaluate(one(), one({ latencyMs: 121, costUsd: 1.51 }), gates)).results[0].failures
      .length,
    4,
  );
  assert.equal((await evaluate(one({ costUsd: 0 }), one(), gates)).failed, 1);
  assert.match(
    (await evaluate(one(), one({ costUsd: undefined }), gates)).results[0].failures[0],
    /unavailable/,
  );
  assert.equal(
    (await evaluate(one({ costUsd: undefined }), one(), { maxCostUsd: 1 })).passed,
    true,
  );
});

test("cosine rejects invalid vectors", () => {
  assert.equal(cosine([1, 0], [1, 0]), 1);
  assert.equal(cosine([1, 0], [0, 2]), 0);
  assert.throws(() => cosine([0], [1]));
  assert.throws(() => cosine([1, 2], [1]));
});

test("reports escape untrusted output and show word-level changes", async () => {
  const before = one({ output: "Arrives Friday" });
  const after = one({ output: "Arrives Sunday </script><script>bad()</script>\x1b[31m" });
  const report = await evaluate(before, after);
  const html = renderHtml(report);
  assert.match(html, /<mark>Friday<\/mark>/);
  assert.doesNotMatch(html, /<script>bad/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(renderText(report), /0 passed · 1 failed/);
  assert.doesNotMatch(renderText(report), /\x1b/);
});

test("failed tool executions cannot become successful null fixtures", async () => {
  await assert.rejects(
    capture(sample, async (_, ctx) => {
      try {
        await ctx.tool("lookup", {}, () => {
          throw new Error("unavailable");
        });
      } catch {
        return "fallback";
      }
    }),
    /unsuccessful tool/,
  );
});

test("cost gates tolerate floating-point noise while still catching small increases", async () => {
  const config = { maxCostUsd: 0.3 };
  assert.equal((await evaluate(one(), one({ costUsd: 0.1 + 0.2 }), config)).passed, true);
  assert.equal((await evaluate(one(), one({ costUsd: 0.300001 }), config)).passed, false);
});
