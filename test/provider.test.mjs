import { test } from "node:test";
import assert from "node:assert/strict";
import { record, replay, evaluate, Context } from "@critcap/tracelight";
import { readConfig } from "../dist/files.js";
import app from "../examples/responses.ts";

function mockProvider(t, handler) {
  const previous = { ...process.env };
  process.env.OPENAI_BASE_URL = "http://localhost:9000/v1/";
  process.env.OPENAI_API_KEY = "test-key";
  t.after(() => {
    for (const key of ["OPENAI_BASE_URL", "OPENAI_API_KEY"]) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(opts.headers.Authorization, "Bearer test-key");
    const body = JSON.parse(opts.body);
    calls.push({ url, body });
    return Response.json(handler(url, body, calls.length));
  });
  return calls;
}

const message = (text) => ({
  status: "completed",
  output: [{ type: "message", content: [{ type: "output_text", text }] }],
  usage: { input_tokens: 25, output_tokens: 5 },
});
const base = {
  version: 1,
  traces: [{ id: "support", input: "ETA?", output: "Friday", latencyMs: 4, steps: [] }],
};
const candidate = { version: 1, traces: [{ ...base.traces[0], output: "It arrives on Friday." }] };

test("multi-turn Responses function call runs through the app and replays with a new model", async (t) => {
  const calls = mockProvider(t, (url, body, n) => {
    assert.equal(url, "http://localhost:9000/v1/responses");
    assert.equal(body.store, false);
    if (n % 2)
      return {
        status: "completed",
        output: [
          {
            type: "function_call",
            name: "lookup_order",
            call_id: "c1",
            arguments: '{"id":"A-42"}',
          },
        ],
        usage: { input_tokens: 10, output_tokens: 5 },
      };
    assert.deepEqual(body.input.at(-1), {
      type: "function_call_output",
      call_id: "c1",
      output: '{"eta":"Friday"}',
    });
    return message("Friday");
  });
  const baseline = await record(app);
  const next = await replay(baseline, app.run, {
    model: "another",
    prices: { another: { inputPerMillion: 1, outputPerMillion: 2 } },
  });
  assert.deepEqual(
    calls.map((c) => c.body.model),
    ["gpt-5", "gpt-5", "another", "another"],
  );
  assert.equal(next.traces[0].steps[1].replayed, true);
  assert.equal(next.traces[0].costUsd, 0.000055);
  assert.equal((await evaluate(baseline, next)).passed, true);
  assert.ok(!JSON.stringify(next).includes("test-key"));
});

test("hosted tools are rejected before the request", async (t) => {
  const calls = mockProvider(t, () => assert.fail());
  await assert.rejects(
    new Context().responses({ model: "x", input: "y", tools: [{ type: "mcp" }] }),
    /Only function/,
  );
  assert.equal(calls.length, 0);
});

test("similar paraphrases can pass embeddings and the bundled support rubric", async (t) => {
  const calls = mockProvider(t, (url, body) => {
    if (url.endsWith("/embeddings")) {
      assert.deepEqual(body.input, ["Friday", "It arrives on Friday."]);
      return { data: [{ embedding: [1, 0] }, { embedding: [1, 0.1] }] };
    }
    assert.equal(body.text.format.type, "json_schema");
    assert.match(body.instructions, /courteous/);
    return message('{"score":0.95,"reason":"Accurate."}');
  });
  const report = await evaluate(base, candidate, await readConfig("examples/semantic.json"));
  assert.equal(report.passed, true);
  assert.ok(report.results[0].similarity > 0.99);
  assert.equal(report.results[0].grades[0].score, 0.95);
  assert.equal(calls.length, 2);
});

test("low cosine, absolute rubric scores and relative score drops all fail", async (t) => {
  mockProvider(t, (url, body, n) =>
    n === 1
      ? { data: [{ embedding: [1, 0] }, { embedding: [0, 1] }] }
      : message(JSON.stringify({ score: n === 2 ? 0.4 : 0.9, reason: "evidence" })),
  );
  const report = await evaluate(base, candidate, {
    embeddingModel: "embed",
    graderModel: "judge",
    rubrics: [{ name: "Quality", criteria: "Correct", minScore: 0.7, maxScoreDrop: 0.2 }],
  });
  assert.equal(report.results[0].failures.length, 3);
  assert.equal(report.results[0].grades[0].baselineScore, 0.9);
});

test("malformed scores abort evaluation instead of silently passing", async (t) => {
  mockProvider(t, () => message('{"score":10,"reason":"invalid"}'));
  await assert.rejects(
    evaluate(base, candidate, {
      graderModel: "judge",
      rubrics: [{ name: "A", criteria: "B", minScore: 0.6 }],
    }),
  );
});
