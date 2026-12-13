# Integrations

## TypeScript

An app default-exports `{ cases, run }`. Cases contain a unique string `id` and a JSON `input`. The runner receives one input and a fresh `Context`, and returns a string or a promise of one. Use native, erasable TypeScript syntax in `.ts` apps or supply compiled ESM. The CLI uses Node's own module loader.

Use the SDK directly to integrate with a test runner.

```ts
import { evaluate, readSnapshot, renderText, replay } from "@critcap/tracelight";
import app from "./agent.ts";

const baseline = await readSnapshot("evals/orders.json");
const candidate = await replay(baseline, app.run, { model: "gpt-5" });
const report = await evaluate(baseline, candidate, { maxLatencyMs: 8000 });
console.log(renderText(report));
if (!report.passed) process.exitCode = 1;
```

For a single request, `await capture({ id, input }, app.run)` returns a trace including the answer in `trace.output`. This executes the request once. In development or production, decide which sanitized traces to retain before persisting a snapshot with `await writeSnapshot(path, { version: 1, traces })`. For a known test suite, use `await record(app)`.

## Custom providers

Wrap any text-producing callback with `ctx.generate`. Pass the provided model name to the client so that `--model` takes effect. Return text plus optional tokens or a direct cost in USD.

```ts
const answer = await ctx.generate({ model: "local-model", prompt }, async (model) => {
  const result = await myClient.complete({ model, prompt });
  return {
    text: result.text,
    tokens: { input: result.inputTokens, output: result.outputTokens },
  };
});
```

When using the SDK directly, pass an explicit `prices` map to `record`, `capture` or `replay`. The CLI loads these rates from the configuration file. A model override fails the case if the runner never calls an instrumented model.

## Responses and function calls

The [multi-turn example](../examples/responses.ts) runs a bounded loop. Each `ctx.responses` call returns `text`, `calls`, raw `output` items and token counts when supplied. Append the returned items to the next turn, validate each function request and wrap the local function with `ctx.tool`. Pair its result with the original call ID.

```sh
node dist/cli.js record --app examples/responses.ts --baseline live
node dist/cli.js test --app examples/responses.ts --baseline live --config examples/semantic.json
```

These commands make billable requests. Set `OPENAI_API_KEY` in your environment to use the default provider. The built-in adapter supports non-streaming text responses and local function tools. It requests `store: false`. Provider-hosted tools are rejected because local replay cannot intercept their execution.

See the OpenAI guides for [function calling](https://developers.openai.com/api/docs/guides/function-calling), [embeddings](https://developers.openai.com/api/docs/guides/embeddings) and [structured grader output](https://developers.openai.com/api/docs/guides/structured-outputs).

## MCP

Pass an already connected MCP client that implements `callTool({ name, arguments })`. The wrapper records its JSON result and identifies the step as MCP. Connect lazily if you need to avoid opening a connection on replay.

```ts
const result = await ctx.mcp(client, "lookup_order", { id: "A-42" });
```

Only accept tool names and arguments your application authorizes. Call handlers in a consistent order. During replay, changing the requested tool or its arguments fails the case without contacting the tool. A tool omitted by the candidate is detected during evaluation.

## Python

Use Python 3.9+ with the synchronous SDK. Run the included example from the repository root after `npm ci`.

```sh
python3 python/example.py
```

The example writes two snapshots under a fresh `.tracelight/python-*` directory and prints the exact `diff` command to run. To import the SDK from another project, install the local package with `python3 -m pip install ./python` inside a virtual environment.

```python
from tracelight import record, replay, save

def run(question, ctx):
    eta = ctx.tool("lookup_order", {"id": "A-42"}, lambda: "Friday")
    return ctx.generate("local", {"question": question, "eta": eta},
                        lambda model: {"text": f"Expect delivery on {eta}."})

base = record([{"id": "delivery", "input": "When will it arrive?"}], run)
save("baseline.json", base)
save("candidate.json", replay(base, run, model="updated"))
```

```sh
node dist/cli.js diff --baseline baseline.json --candidate candidate.json --html report.html
```

The Python SDK also exposes `capture(sample, run)` for a single trace and `ctx.mcp(name, args, callback)` for synchronous MCP calls. Return JSON-serializable values from tools. Supply `costUsd` in each generation result to enable cost gates. For grading and reports, use the common CLI. Python's `save` refuses to overwrite an existing file.
