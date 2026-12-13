import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { configSchema, snapshotSchema, type Config, type Snapshot } from "./schema.js";

export function baselinePath(value: string) {
  if (value.endsWith(".json")) return value;
  if (!/^[\w-][\w.-]*$/.test(value)) throw new Error("Use a baseline name or a .json file path");
  return join(".tracelight", "baselines", value + ".json");
}

export async function readSnapshot(path: string): Promise<Snapshot> {
  return snapshotSchema.parse(JSON.parse(await readFile(path, "utf8")));
}

export async function readConfig(path?: string): Promise<Config> {
  let data: string;
  try {
    data = await readFile(path ?? "tracelight.json", "utf8");
  } catch (error) {
    if (!path && (error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
  const value = JSON.parse(data);
  if (Array.isArray(value?.rubrics)) {
    value.rubrics = await Promise.all(
      value.rubrics.map(async (rubric: unknown) => {
        if (typeof rubric !== "string") return rubric;
        if (!["support", "rag", "coding"].includes(rubric))
          throw new Error("Unknown built-in rubric: " + rubric);
        return JSON.parse(
          await readFile(new URL(`../rubrics/${rubric}.json`, import.meta.url), "utf8"),
        );
      }),
    );
  }
  return configSchema.parse(value);
}

export async function writeArtifact(path: string, data: string, overwrite = true) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  if (!overwrite) {
    await writeFile(path, data, { flag: "wx", mode: 0o600 });
    return;
  }
  const temp = path + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temp, data, { flag: "wx", mode: 0o600 });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

export function writeSnapshot(path: string, value: Snapshot, overwrite = false) {
  return writeArtifact(
    path,
    JSON.stringify(snapshotSchema.parse(value), null, 2) + "\n",
    overwrite,
  );
}
