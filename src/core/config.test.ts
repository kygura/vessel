import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Evidence, acceptEvidence, ageDays, evidenceUpdates, loadConfig, loadEvidence, reviewAfterDays } from "./config.ts";
import { routerPaths } from "./paths.ts";

let home: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), "vessel-")); process.env.VESSEL_HOME = home; });
afterEach(() => { rmSync(home, { recursive: true, force: true }); delete process.env.VESSEL_HOME; });

test("paths live under VESSEL_HOME and sessions dir is created", () => {
  const p = routerPaths();
  expect(p.config).toBe(join(home, "config.json"));
  expect(existsSync(p.sessions)).toBe(true);
});

test("missing config.json yields empty providers", () => {
  expect(loadConfig()).toEqual({ providers: {}, reviewAfter: "30d" });
});

test("config.json is validated", () => {
  writeFileSync(join(home, "config.json"), JSON.stringify({ providers: { x: { kind: "openai", baseUrl: "http://h/v1", apiKeyEnv: "K", models: ["m"] } } }));
  expect(loadConfig().providers.x?.kind).toBe("openai");
  writeFileSync(join(home, "config.json"), JSON.stringify({ providers: { x: { kind: "bad" } } }));
  expect(() => loadConfig()).toThrow();
});

test("evidence is seeded from evidence.default.json on first load", () => {
  const ev = loadEvidence();
  expect(existsSync(join(home, "evidence.json"))).toBe(true);
  expect(ev.models["claude-opus-5-5"]?.provider).toBe("anthropic");
  expect(ev.aliases.opus).toBe("claude-opus-5-5");
});

test("reviewAfter takes days or weeks and nothing else", () => {
  expect(reviewAfterDays("30d")).toBe(30);
  expect(reviewAfterDays("6w")).toBe(42);
  writeFileSync(join(home, "config.json"), JSON.stringify({ reviewAfter: "soon" }));
  expect(() => loadConfig()).toThrow();
});

test("a review date ages with the clock, and text that is no date has no age", () => {
  expect(ageDays("2026-11-07", Date.parse("2026-12-27T15:00:00Z"))).toBe(50);
  expect(ageDays("2026-11-07", Date.parse("2027-12-27"))).toBe(415);
  expect(ageDays("last week", Date.now())).toBeUndefined();
});

const entry = (score: number, reviewed: string) => ({ provider: "p", score, source: "s", reviewed });

test("only missing or later-reviewed entries are suggested", () => {
  const mine: Evidence = { aliases: {}, models: { a: entry(0.9, "2026-11-07"), b: entry(0.4, "2026-11-07"), mineOnly: entry(1, "2026-01-01") } };
  const shipped: Evidence = { aliases: {}, models: { a: entry(0.5, "2026-11-07"), b: entry(0.6, "2026-12-20"), c: entry(0.7, "2026-12-20") } };
  expect(evidenceUpdates(mine, shipped).map((u) => u.model)).toEqual(["b", "c"]);
});

test("loading never changes your file; accepting changes only the models you name", () => {
  const file = join(home, "evidence.json");
  const text = JSON.stringify({ note: "mine", aliases: {}, models: { a: entry(0.9, "2026-11-07"), b: entry(0.4, "2026-11-07") } });
  writeFileSync(file, text);
  const updates = evidenceUpdates(loadEvidence(), { aliases: {}, models: { a: entry(0.1, "2026-12-20"), b: entry(0.6, "2026-12-20") } });
  expect(readFileSync(file, "utf8")).toBe(text);
  acceptEvidence(updates.filter((u) => u.model === "b"));
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ note: "mine", aliases: {}, models: { a: entry(0.9, "2026-11-07"), b: entry(0.6, "2026-12-20") } });
});
