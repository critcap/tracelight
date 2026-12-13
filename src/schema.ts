import { z } from "zod";

export const json = z.json();
export type Json = z.infer<typeof json>;
const name = z.string().trim().min(1);
const metric = z.number().nonnegative();
const unit = metric.max(1);
const usage = z.strictObject({ input: z.int().nonnegative(), output: z.int().nonnegative() });
const modelStep = z.strictObject({
  type: z.literal("model"),
  model: name,
  prompt: json,
  output: json,
  latencyMs: metric,
  costUsd: metric.optional(),
  tokens: usage.optional(),
});
const toolStep = z.strictObject({
  type: z.enum(["tool", "mcp"]),
  name,
  args: json,
  output: json,
  latencyMs: metric,
  replayed: z.boolean().optional(),
});
export const stepSchema = z.union([modelStep, toolStep]);
export type Step = z.infer<typeof stepSchema>;
export type ToolStep = z.infer<typeof toolStep>;

export const caseSchema = z.strictObject({ id: name, input: json });
export const traceSchema = caseSchema.extend({
  output: z.string(),
  steps: z.array(stepSchema),
  latencyMs: metric,
  costUsd: metric.optional(),
  error: name.optional(),
});
export type Trace = z.infer<typeof traceSchema>;

function uniqueIds(cases: { id: string }[], ctx: z.RefinementCtx) {
  const ids = new Set<string>();
  for (const { id } of cases) {
    if (ids.has(id)) ctx.addIssue({ code: "custom", message: `Duplicate case ID: ${id}` });
    ids.add(id);
  }
}
export const casesSchema = z.array(caseSchema).min(1).superRefine(uniqueIds);
export const snapshotSchema = z.strictObject({
  version: z.literal(1),
  traces: z.array(traceSchema).min(1).superRefine(uniqueIds),
});
export type Snapshot = z.infer<typeof snapshotSchema>;

export const priceSchema = z.strictObject({
  inputPerMillion: metric,
  outputPerMillion: metric,
});
export const rubricSchema = z.strictObject({
  name,
  criteria: name,
  minScore: unit,
  maxScoreDrop: unit.optional(),
});
export const configSchema = z
  .strictObject({
    embeddingModel: name.optional(),
    minSimilarity: unit.optional(),
    graderModel: name.optional(),
    rubrics: z.array(rubricSchema).optional(),
    prices: z.record(name, priceSchema).optional(),
    maxLatencyMs: metric.optional(),
    maxLatencyIncreasePct: metric.optional(),
    maxCostUsd: metric.optional(),
    maxCostIncreasePct: metric.optional(),
  })
  .superRefine((config, ctx) => {
    if (config.minSimilarity !== undefined && !config.embeddingModel)
      ctx.addIssue({ code: "custom", message: "minSimilarity requires embeddingModel" });
    if (config.rubrics?.length && !config.graderModel)
      ctx.addIssue({ code: "custom", message: "Rubrics require graderModel" });
    if (config.graderModel && !config.rubrics?.length)
      ctx.addIssue({ code: "custom", message: "graderModel requires at least one rubric" });
  });
export type Config = z.infer<typeof configSchema>;
export type Rubric = z.infer<typeof rubricSchema>;

export function validateBaseline(value: unknown): Snapshot {
  const snapshot = snapshotSchema.parse(value);
  if (snapshot.traces.some((trace) => trace.error))
    throw new Error("Baseline contains an unsuccessful trace");
  return snapshot;
}
