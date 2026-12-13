import { isDeepStrictEqual } from "node:util";
import {
  configSchema,
  snapshotSchema,
  validateBaseline,
  type Config,
  type Snapshot,
  type Trace,
} from "./schema.js";
import { grade, similarity } from "./provider.js";

interface Grade {
  name: string;
  score: number;
  reason: string;
  baselineScore?: number;
}
export interface CaseResult {
  id: string;
  baseline?: Trace;
  candidate?: Trace;
  similarity?: number;
  grades: Grade[];
  failures: string[];
}
export interface Report {
  passed: boolean;
  total: number;
  failed: number;
  results: CaseResult[];
}

function toolPlan(trace: Trace) {
  return trace.steps
    .filter((step) => step.type !== "model")
    .map(({ type, name, args }) => ({ type, name, args }));
}

// Avoid false failures at decimal boundaries such as 0.1 + 0.2 versus 0.3.
function exceeds(actual: number, limit: number) {
  return actual - limit > Math.max(Math.abs(actual), Math.abs(limit)) * Number.EPSILON * 8;
}

function checkBudget(
  failures: string[],
  label: string,
  before: number | undefined,
  after: number | undefined,
  limit: number | undefined,
  increase: number | undefined,
) {
  if (limit === undefined && increase === undefined) return;
  if (after === undefined || (increase !== undefined && before === undefined)) {
    failures.push(`${label} is unavailable for budget check`);
    return;
  }
  if (limit !== undefined && exceeds(after, limit))
    failures.push(`${label} ${after} exceeds ${limit}`);
  if (
    increase !== undefined &&
    before !== undefined &&
    exceeds(after, before * (1 + increase / 100))
  )
    failures.push(`${label} increased from ${before} to ${after} (limit +${increase}%)`);
}

async function compare(before: Trace, after: Trace, result: CaseResult, config: Config) {
  const { failures } = result;
  if (!isDeepStrictEqual(before.input, after.input)) {
    failures.push("Input changed for the same case ID");
    return;
  }
  if (after.error) {
    failures.push(`Replay failed: ${after.error}`);
    return;
  }
  if (!isDeepStrictEqual(toolPlan(before), toolPlan(after)))
    failures.push("Tool sequence or arguments changed");
  checkBudget(
    failures,
    "Latency (ms)",
    before.latencyMs,
    after.latencyMs,
    config.maxLatencyMs,
    config.maxLatencyIncreasePct,
  );
  checkBudget(
    failures,
    "Cost (USD)",
    before.costUsd,
    after.costUsd,
    config.maxCostUsd,
    config.maxCostIncreasePct,
  );

  if (config.embeddingModel) {
    result.similarity = await similarity(config.embeddingModel, before.output, after.output);
    const min = config.minSimilarity ?? 0.9;
    if (result.similarity < min)
      failures.push(`Similarity ${result.similarity.toFixed(3)} below ${min}`);
  } else if (!config.rubrics?.length && before.output !== after.output) {
    failures.push("Output changed");
  }
  for (const rubric of config.rubrics ?? []) {
    const score = await grade(config.graderModel!, rubric, after);
    const entry: Grade = { name: rubric.name, ...score };
    result.grades.push(entry);
    if (score.score < rubric.minScore)
      failures.push(`${rubric.name}: ${score.score} below ${rubric.minScore}`);
    if (rubric.maxScoreDrop !== undefined) {
      entry.baselineScore = (await grade(config.graderModel!, rubric, before)).score;
      if (exceeds(entry.baselineScore, score.score + rubric.maxScoreDrop))
        failures.push(
          `${rubric.name}: dropped from ${entry.baselineScore} to ${score.score} (limit ${rubric.maxScoreDrop})`,
        );
    }
  }
}

export async function evaluate(
  baseline: Snapshot,
  candidate: Snapshot,
  options: Config = {},
): Promise<Report> {
  const config = configSchema.parse(options);
  const old = new Map(validateBaseline(baseline).traces.map((t) => [t.id, t]));
  const next = new Map(snapshotSchema.parse(candidate).traces.map((t) => [t.id, t]));
  const results: CaseResult[] = [];
  for (const id of new Set([...old.keys(), ...next.keys()])) {
    const before = old.get(id),
      after = next.get(id);
    const result: CaseResult = { id, baseline: before, candidate: after, grades: [], failures: [] };
    if (!before) result.failures.push("No baseline for this case");
    else if (!after) result.failures.push("Missing candidate");
    else await compare(before, after, result, config);
    results.push(result);
  }
  const failed = results.filter((r) => r.failures.length > 0).length;
  return { passed: failed === 0, total: results.length, failed, results };
}
