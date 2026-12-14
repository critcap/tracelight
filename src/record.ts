import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { responses, type ResponsesRequest } from "./provider.js";
import {
  caseSchema,
  casesSchema,
  json,
  traceSchema,
  validateBaseline,
  type Config,
  type Json,
  type Snapshot,
  type Step,
  type ToolStep,
  type Trace,
} from "./schema.js";

type Awaitable<T> = T | Promise<T>;
export interface Sample<Input extends Json = Json> {
  id: string;
  input: Input;
}
export type Runner<Input extends Json = Json> = (input: Input, ctx: Context) => Awaitable<string>;
export interface App<Input extends Json = Json> {
  cases: Sample<Input>[];
  run: Runner<Input>;
}
export function defineApp<Input extends Json>(app: App<Input>) {
  return app;
}

export interface CaptureOptions {
  model?: string;
  prices?: Config["prices"];
}
export interface Generation {
  text: string;
  costUsd?: number;
  tokens?: { input: number; output: number };
}

function elapsed(start: number) {
  return Math.round((performance.now() - start) * 1000) / 1000;
}

export class Context {
  readonly #options: CaptureOptions;
  readonly #fixtures?: ToolStep[];
  readonly #steps: Step[] = [];
  #toolIndex = 0;
  #mismatch?: string;

  constructor(options: CaptureOptions = {}, baseline?: Trace) {
    this.#options = options;
    this.#fixtures = baseline?.steps.filter((s): s is ToolStep => s.type !== "model");
  }

  async #model<T extends Generation>(
    requested: string,
    prompt: Json,
    execute: (model: string) => Awaitable<T>,
    output: (result: T) => Json,
  ): Promise<T> {
    const model = this.#options.model ?? requested;
    const savedPrompt = json.parse(prompt);
    const start = performance.now();
    const result = await execute(model);
    const tokens = result.tokens;
    const price = this.#options.prices?.[model];
    const costUsd =
      result.costUsd ??
      (price && tokens
        ? (tokens.input * price.inputPerMillion + tokens.output * price.outputPerMillion) / 1e6
        : undefined);
    this.#steps.push({
      type: "model",
      model,
      prompt: savedPrompt,
      output: json.parse(output(result)),
      latencyMs: elapsed(start),
      tokens,
      costUsd,
    });
    return result;
  }

  /** The callback receives the effective model, including any CLI override. */
  async generate(
    request: { model: string; prompt: Json },
    execute: (model: string) => Awaitable<Generation>,
  ) {
    return (await this.#model(request.model, request.prompt, execute, (result) => result.text))
      .text;
  }

  async responses(request: ResponsesRequest) {
    const { model, ...prompt } = request;
    // Hosted tools execute outside the replay boundary. Use local functions via tool() or mcp().
    if (
      request.tools?.some(
        (tool) => !z.object({ type: z.literal("function") }).safeParse(tool).success,
      )
    )
      throw new Error("Only function tools can be replayed. Wrap MCP clients with ctx.mcp()");
    return this.#model(
      model,
      prompt,
      (effective) => responses({ ...prompt, model: effective }),
      (r) => r.output,
    );
  }

  async #call<T extends Json>(
    type: ToolStep["type"],
    name: string,
    args: Json,
    execute: () => Awaitable<T>,
  ): Promise<T> {
    const savedArgs = json.parse(args);
    const start = performance.now();
    const index = this.#toolIndex++;
    const step: ToolStep = { type, name, args: savedArgs, output: null, latencyMs: 0 };
    this.#steps.push(step);
    if (this.#fixtures) {
      const fixture = this.#fixtures[index];
      if (
        !fixture ||
        fixture.type !== type ||
        fixture.name !== name ||
        !isDeepStrictEqual(fixture.args, savedArgs)
      ) {
        this.#mismatch = `Tool #${index + 1} (${name}) does not match the recorded call`;
        throw new Error(this.#mismatch);
      }
      step.output = structuredClone(fixture.output);
      step.replayed = true;
      return structuredClone(step.output) as T;
    }
    try {
      const result = await execute();
      step.output = json.parse(result);
      step.latencyMs = elapsed(start);
      return result;
    } catch (error) {
      this.#mismatch = `Cannot record unsuccessful tool call: ${name}`;
      throw error;
    }
  }

  tool<T extends Json>(name: string, args: Json, execute: () => Awaitable<T>): Promise<T> {
    return this.#call("tool", name, args, execute);
  }

  mcp(
    client: {
      callTool(request: { name: string; arguments: Record<string, Json> }): Promise<unknown>;
    },
    name: string,
    args: Record<string, Json>,
  ) {
    return this.#call("mcp", name, args, async () =>
      json.parse(await client.callTool({ name, arguments: args })),
    );
  }

  finish(sample: Sample, output: string, latencyMs: number, error?: string): Trace {
    const models = this.#steps.filter((s) => s.type === "model");
    if (this.#options.model && !models.length && !error)
      error = "Model override requires ctx.generate() or ctx.responses()";
    const costUsd =
      models.length && models.every((m) => m.costUsd !== undefined)
        ? Number(models.reduce((sum, m) => sum + m.costUsd!, 0).toPrecision(15))
        : undefined;
    return traceSchema.parse({
      ...sample,
      output,
      steps: this.#steps,
      latencyMs,
      costUsd,
      error: error ?? this.#mismatch,
    });
  }
}

/** Record one real invocation. Persist the returned trace only after a privacy review. */
export async function capture<Input extends Json>(
  sample: Sample<Input>,
  run: Runner<Input>,
  options: CaptureOptions = {},
): Promise<Trace> {
  const saved = caseSchema.parse(sample);
  const ctx = new Context(options);
  const start = performance.now();
  const output = await run(structuredClone(saved.input) as Input, ctx);
  const trace = ctx.finish(saved, output, elapsed(start));
  if (trace.error) throw new Error(trace.error);
  return trace;
}

export async function record<I extends Json>(
  app: App<I>,
  options: CaptureOptions = {},
): Promise<Snapshot> {
  casesSchema.parse(app.cases);
  const traces: Trace[] = [];
  for (const sample of app.cases) {
    traces.push(await capture(structuredClone(sample), app.run, options));
  }
  return { version: 1, traces };
}

/** Run the new app on the original inputs. Tool implementations are never invoked here. */
export async function replay<I extends Json>(
  baseline: Snapshot,
  run: Runner<I>,
  options: CaptureOptions = {},
): Promise<Snapshot> {
  const traces: Trace[] = [];
  for (const previous of validateBaseline(baseline).traces) {
    const sample = { id: previous.id, input: previous.input };
    const ctx = new Context(options, previous);
    const start = performance.now();
    try {
      const output = await run(structuredClone(sample.input) as I, ctx);
      traces.push(ctx.finish(sample, output, elapsed(start)));
    } catch (error) {
      const message =
        error instanceof Error && error.message.trim() ? error.message : "App execution failed";
      traces.push(ctx.finish(sample, "", elapsed(start), message));
    }
  }
  return { version: 1, traces };
}
