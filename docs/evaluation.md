# Evaluation guide

## What counts as a regression?

Each baseline case must have one matching candidate ID and the same JSON input. Missing, extra or duplicate IDs cannot silently pass. A candidate exception fails its case. A different tool type, name, order or argument fails even when the answer is unchanged. For imported snapshots, the tool comparison checks the call plan. The report also shows returned values for inspection.

With the default settings, even a whitespace change fails the output check. Enabling semantic checks replaces exact matching. All enabled checks must pass on every case.

| Setting | Meaning |
| --- | --- |
| `embeddingModel` | Compare outputs using cosine similarity via the embeddings endpoint. Identical texts score 1 locally. A changed answer with a blank side scores 0. |
| `minSimilarity` | Minimum accepted similarity from 0 to 1. Defaults to 0.9 when embeddings are enabled. |
| `graderModel` | Use a Responses-compatible model supporting structured JSON output. Requires at least one rubric. |
| `rubrics` | Array of built-in names or custom objects. Each rubric is scored independently. |
| `maxLatencyMs` | Maximum candidate runtime per case in milliseconds. |
| `maxLatencyIncreasePct` | Allowed runtime increase over the same baseline case, in percent. |
| `maxCostUsd` | Maximum estimated model cost per candidate case in USD. |
| `maxCostIncreasePct` | Allowed increase in model cost over the same baseline case, in percent. |
| `prices` | Model IDs mapped to USD rates per million input and output tokens. |

For a custom rubric, give the judge observable criteria and examples of partial credit. For instance, a change from 0.95 to 0.82 fails the following relative gate even though 0.82 clears the absolute floor.

```json
{
  "graderModel": "gpt-5",
  "rubrics": [
    {
      "name": "Delivery dates",
      "criteria": "Score 1 if the promised date matches the order evidence, 0.5 for a vague but correct estimate, and 0 for an invented date.",
      "minScore": 0.8,
      "maxScoreDrop": 0.1
    }
  ]
}
```

A judge sees the application input, recorded tools and final answer. It returns a score between 0 and 1 and a reason. Each rubric makes one grader request per candidate. Setting `maxScoreDrop` adds a second request to grade the baseline with the same criteria. Malformed scores abort evaluation. Graders can vary between runs, and cosine similarity can miss a changed date or number. Calibrate with known good and bad outputs before enforcing a threshold.

## Cost and latency

These **illustrative rates** are for a fictional model. Replace them with your provider's rates and use the same pricing assumptions for recording and replay.

```json
{
  "prices": {
    "my-model": { "inputPerMillion": 2, "outputPerMillion": 8 }
  },
  "maxCostUsd": 0.01,
  "maxCostIncreasePct": 20,
  "maxLatencyMs": 5000,
  "maxLatencyIncreasePct": 30
}
```

Tracelight sums per-call `costUsd` values. If a call supplies tokens instead, it uses the configured input and output rates. With any missing price or usage the case cost remains unknown. A cost gate fails when a required value is unavailable. Budgets cover model calls inside the app. They exclude grading, embeddings and external tool fees. Apply a direct `costUsd` value in the custom callback for pricing such as cache discounts.

Timing measures wall time inside the runner. A recording includes live tool latency. Replay returns saved tool results immediately, so tool-heavy recordings may make relative latency gates too permissive. Use an absolute limit when testing against a slow external tool.

## Storage and privacy

- Named baselines live under `.tracelight/baselines/`. A path ending in `.json` is used directly. A baseline never supplies an executable app path.
- `record` executes the app, including wrapped tool handlers. Use test accounts, read-only tools or a staging environment for side effects. `test` executes the current app with stored inputs. Only wrapped tool callbacks are stubbed.
- `diff` reads two files without importing app code. Semantic settings still contact the configured provider. Use the default exact mode with no semantic configuration for offline evaluation.
- `OPENAI_BASE_URL` selects a compatible API root, including the version path, for Responses, embeddings and grading. The default is `https://api.openai.com/v1`. If set, `OPENAI_API_KEY` is sent to that endpoint. Choose a trusted endpoint. A custom root can run without a key.
- Treat all snapshots, reports, error messages and CI logs as sensitive. The SDK records JSON values supplied to wrappers without automatic redaction. Minimize data before capture and remove secrets, identifiers and private documents before sharing. Only enable remote evaluation for approved data.
- The HTML report embeds both traces and runs entirely in the browser. Anyone with the file can read its contents. Generated report paths can be overwritten on the next run.
