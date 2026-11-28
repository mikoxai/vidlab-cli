// Keeps skill/SKILL.md (templated with {ORIGIN} for offline CLI fallback) and skills/vidlab/SKILL.md (rendered for
// https://vidlab.ai, discovered by `npx skills add mikoxai/vidlab-cli` and Claude Code plugins) in sync.
// `node scripts/sync-skill.mjs --check` exits 1 when the two copies drift (the tests run it).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withoutMcp } from "../lib/setup.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const publicSkill = path.resolve(here, "../skills/vidlab/SKILL.md");
const bundledSkill = path.resolve(here, "../skill/SKILL.md");
const ORIGIN = "https://vidlab.ai";

if (!existsSync(publicSkill)) process.exit(0);
const renderedPublic = withoutMcp(readFileSync(publicSkill, "utf8"));
const expectedBundled = renderedPublic.split(ORIGIN).join("{ORIGIN}");

if (process.argv.includes("--check")) {
  const same = existsSync(bundledSkill) && expectedBundled === readFileSync(bundledSkill, "utf8");
  if (!same) console.error("skill/SKILL.md is out of date with skills/vidlab/SKILL.md: run `node scripts/sync-skill.mjs`.");
  process.exit(same ? 0 : 1);
}
mkdirSync(path.dirname(bundledSkill), { recursive: true });
writeFileSync(bundledSkill, expectedBundled);
