import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("skills/vidlab/SKILL.md is valid, has no {ORIGIN} placeholders, and stays synced with skill/SKILL.md", () => {
  const pub = readFileSync(path.join(ROOT, "skills/vidlab/SKILL.md"), "utf8");
  const bundled = readFileSync(path.join(ROOT, "skill/SKILL.md"), "utf8");
  assert.match(pub, /^---\nname: vidlab\ndescription: /);
  assert.ok(!pub.includes("{ORIGIN}"), "public skill must not contain {ORIGIN}");
  assert.ok(pub.includes("https://vidlab.ai/v1"));
  assert.ok(!/<!--|\bMCP\b|api\/developers\/v1\/mcp/.test(pub));
  assert.equal(bundled.split("{ORIGIN}").join("https://vidlab.ai"), pub);
});

test(".claude-plugin manifests are valid JSON pointing to mikoxai/vidlab-cli", () => {
  const plugin = JSON.parse(readFileSync(path.join(ROOT, ".claude-plugin/plugin.json"), "utf8"));
  const market = JSON.parse(readFileSync(path.join(ROOT, ".claude-plugin/marketplace.json"), "utf8"));
  assert.equal(plugin.name, "vidlab");
  assert.equal(plugin.repository, "https://github.com/mikoxai/vidlab-cli");
  assert.equal(market.plugins[0].name, "vidlab");
});

test("scripts/install.sh installs SKILL.md cleanly in --dry-run and --skills-only --dir modes", () => {
  const script = path.join(ROOT, "scripts/install.sh");
  const syntax = spawnSync("bash", ["-n", script], { encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr);

  const dry = spawnSync("bash", [script, "--dry-run"], { encoding: "utf8" });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /\[dry-run\] install SKILL\.md/);

  const dir = mkdtempSync(path.join(tmpdir(), "vidlab-install-test-"));
  const real = spawnSync("bash", [script, "--skills-only", "--dir", dir], { encoding: "utf8" });
  assert.equal(real.status, 0, real.stderr);
  const installed = path.join(dir, "SKILL.md");
  assert.ok(existsSync(installed));
  assert.equal(readFileSync(installed, "utf8"), readFileSync(path.join(ROOT, "skills/vidlab/SKILL.md"), "utf8"));
});
