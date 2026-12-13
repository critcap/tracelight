<img src="assets/icon.svg" width="64" height="64" alt="">

# Tracelight

**Snapshot testing for LLM apps and tool-using agents.** Record a known-good run, change a prompt or model, then replay the same inputs in CI. See which answers, tool calls, costs and timings changed.

[![CI](https://github.com/critcap/tracelight/actions/workflows/ci.yml/badge.svg)](https://github.com/critcap/tracelight/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT-126449)](LICENSE)

```diff
  FAIL  in-transit
        Cost (USD) 0.008 exceeds 0.005
        Output changed
-       Your order is shipped. Expect it on Friday.
+       Your order is shipped. Expect it on Sunday.
  PASS  processing
  PASS  delivery-confirmation

  2 passed · 1 failed
```

## Try it in a minute

Use Node.js 22.18+ or 24 LTS and npm. The demo uses synthetic orders, simulated costs and a local model fixture. It needs no API key.

```sh
git clone https://github.com/critcap/tracelight.git
cd tracelight
npm ci
npm run demo
npm run demo:regression
```

The first run records and passes three cases. The last command deliberately returns **exit code 1**. Open `.tracelight/regression.html` in a browser to compare the answers side by side, filter failures and expand the captured steps. The report works offline.

## Use it in your app

Install the scoped package from this Git repository in an ESM project. Pin a reviewed commit in your lockfile. The unscoped npm package named `tracelight` belongs to a different project.

```sh
npm install --save-dev git+https://github.com/critcap/tracelight.git
```

Create `agent.ts` with a stable ID and JSON input for each case. This example uses the OpenAI Responses API and requires `OPENAI_API_KEY` in your environment. Live model calls can incur charges.

```ts
import { defineApp } from "@critcap/tracelight";

export default defineApp<string>({
  cases: [{ id: "delivery", input: "When will order A-42 arrive?" }],
  async run(question, ctx) {
    const order = await ctx.tool("lookup_order", { id: "A-42" }, () => ({
      eta: "Friday",
    }));
    const answer = await ctx.responses({
      model: "gpt-5",
      instructions: "Answer in one sentence using only the supplied order.",
      input: JSON.stringify({ question, order }),
    });
    return answer.text;
  },
});
```

```sh
npx --no-install tracelight record --app ./agent.ts
# Edit the prompt or choose another model for replay.
npx --no-install tracelight test --model gpt-5 --baseline main --html .tracelight/report.html
```

`main` is a named snapshot stored in `.tracelight/baselines/main.json`. To share a reviewed fixture in Git, pass a path such as `--baseline evals/orders.json` to both commands. Recording refuses to overwrite a snapshot unless you pass `--force`.

- **Record** runs your cases and saves prompts, outputs, tool calls, timing and available cost data. Instrumentation is explicit. Wrap model calls with `ctx.responses` or `ctx.generate`, and tool operations with `ctx.tool` or `ctx.mcp`.
- **Replay** calls the current application with each stored input. Model calls run again. Wrapped tools receive recorded results only when their type, name, order and arguments match. Code outside these wrappers still runs normally.
- **Compare** uses exact output by default. Enable embedding similarity, rubric grading or both for answers that can be phrased several ways. Tool changes are checked independently.
- **Gate** returns `0` for success, `1` for a failed case and `2` for a configuration, snapshot or evaluation error. Add `--json path` or `--html path` to save a report on either pass or regression.

## Choose a quality bar

Save settings as `tracelight.json` or pass `--config file.json`. This example uses remote embeddings and a grader, so use only data approved for the selected provider.

```json
{
  "embeddingModel": "text-embedding-3-small",
  "minSimilarity": 0.85,
  "graderModel": "gpt-5",
  "rubrics": ["support"],
  "maxLatencyMs": 8000
}
```

Choose from [support](rubrics/support.json), [retrieval](rubrics/rag.json) and [coding](rubrics/coding.json), or supply custom criteria. [The evaluation guide](docs/evaluation.md) covers price tables, relative budgets, rubric score drops, provider settings and privacy.

## Run in CI

Commit a sanitized baseline and use the [composite action](action.yml) after checking out your project and installing its dependencies. This example assumes a local model fixture. Pin the action to a reviewed commit for production use.

```yaml
name: Agent evaluations
on: [pull_request]
permissions:
  contents: read
jobs:
  evals:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
        with:
          persist-credentials: false
      - uses: actions/setup-node@v6
        with:
          node-version: '24'
      - run: npm ci
      - uses: critcap/tracelight@main
        with:
          app: ./agent.ts
          baseline: evals/orders.json
          report: .tracelight/report.html
```

The action fails the job when a gate fails. Make the job a required status check to block merges. To evaluate snapshots produced by Python or another process, pass `candidate` in place of `app`. Keep secrets out of workflows that execute untrusted code.

## More ways to use Tracelight

- [TypeScript, custom providers, Responses function calls and MCP](docs/integrations.md)
- [Python recorder and replay SDK](docs/integrations.md#python)
- [Offline example](examples/support.ts) · [Multi-turn Responses example](examples/responses.ts) · [CI workflow](.github/workflows/ci.yml)
- [Roadmap](ROADMAP.md) · [Contributing and public RFCs](CONTRIBUTING.md) · [MIT license](LICENSE)

Snapshots, reports and CI logs can contain private data. Keep `.tracelight/` out of version control and review every fixture you share.
