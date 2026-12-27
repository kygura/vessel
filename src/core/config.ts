import { copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { routerPaths } from "./paths.ts";

export const ProviderConfig = z.object({
  kind: z.enum(["anthropic", "openai"]),
  baseUrl: z.string(),
  apiKeyEnv: z.string(),
  models: z.array(z.string()),
});
export type ProviderConfig = z.infer<typeof ProviderConfig>;

export const Config = z.object({
  providers: z.record(z.string(), ProviderConfig).default({}),
  /** How long a model score counts as current after its review date: days or weeks ("30d", "6w"). */
  reviewAfter: z.string().regex(/^[1-9]\d*[dw]$/, 'use days or weeks, like "30d" or "6w"').default("30d"),
});
export type Config = z.infer<typeof Config>;

export const EvidenceEntry = z.object({
  provider: z.string(),
  score: z.number().min(0).max(1),
  costPerTask: z.number().optional(),
  source: z.string(),
  reviewed: z.string(),
});
export type EvidenceEntry = z.infer<typeof EvidenceEntry>;

export const Evidence = z.object({
  aliases: z.record(z.string(), z.string()).default({}),
  models: z.record(z.string(), EvidenceEntry),
});
export type Evidence = z.infer<typeof Evidence>;

export const DEFAULT_EVIDENCE_PATH = fileURLToPath(new URL("../../evidence.default.json", import.meta.url));

/** Missing config.json = no providers. Invalid file throws (user-edited, fail loudly). */
export function loadConfig(): Config {
  const { config } = routerPaths();
  if (!existsSync(config)) return Config.parse({});
  return Config.parse(JSON.parse(readFileSync(config, "utf8")));
}

/** Seeds evidence.json from evidence.default.json on first load. */
export function loadEvidence(): Evidence {
  const { evidence } = routerPaths();
  if (!existsSync(evidence)) copyFileSync(DEFAULT_EVIDENCE_PATH, evidence);
  return Evidence.parse(JSON.parse(readFileSync(evidence, "utf8")));
}

const DAY_MS = 86_400_000;

/** Whole days since a review date, or undefined when the text is not a date. */
export function ageDays(reviewed: string, now: number): number | undefined {
  const t = Date.parse(reviewed);
  return Number.isNaN(t) ? undefined : Math.max(0, Math.floor((now - t) / DAY_MS));
}

export const reviewAfterDays = (span: string): number => Number.parseInt(span, 10) * (span.endsWith("w") ? 7 : 1);

export interface EvidenceUpdate { model: string; mine?: EvidenceEntry; shipped: EvidenceEntry }

/** Entries the repo's evidence.default.json has that yours lacks, or reviewed later than yours. Suggestions only. */
export function evidenceUpdates(mine: Evidence, shipped: Evidence): EvidenceUpdate[] {
  return Object.entries(shipped.models).flatMap(([model, entry]): EvidenceUpdate[] => {
    const own = mine.models[model];
    if (!own) return [{ model, shipped: entry }];
    return Date.parse(entry.reviewed) > Date.parse(own.reviewed) ? [{ model, mine: own, shipped: entry }] : [];
  });
}

export const loadShippedEvidence = (): Evidence => Evidence.parse(JSON.parse(readFileSync(DEFAULT_EVIDENCE_PATH, "utf8")));

/** Writes the given suggestions into evidence.json. Everything else in the file stays as you left it. */
export function acceptEvidence(updates: EvidenceUpdate[]): void {
  const { evidence } = routerPaths();
  const raw = JSON.parse(readFileSync(evidence, "utf8"));
  for (const u of updates) raw.models[u.model] = u.shipped;
  const tmp = `${evidence}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(raw, null, 2)}\n`);
  renameSync(tmp, evidence);
}
