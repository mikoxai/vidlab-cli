import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXPECTED_SKILLS = ["vidlab", "vidlab-animation-frames", "vidlab-realistic-images", "vidlab-ugc-video"];

test("all skills under skills/*/SKILL.md have valid frontmatter, no placeholders, and core skill stays synced", () => {
  const dirs = readdirSync(path.join(ROOT, "skills"), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  assert.deepEqual(dirs, EXPECTED_SKILLS);

  for (const name of dirs) {
    const text = readFileSync(path.join(ROOT, "skills", name, "SKILL.md"), "utf8");
    assert.match(text, new RegExp(`^---\\nname: ${name}\\ndescription: .+`), `${name}: frontmatter name must match folder`);
    const descMatch = text.match(/^---\nname: [^\n]+\ndescription: ([^\n]+)\n---/);
    assert.ok(descMatch, `${name}: frontmatter must be valid 2-line YAML`);
    const descVal = descMatch[1];
    if (!descVal.startsWith('"') && !descVal.startsWith("'")) {
      assert.ok(!descVal.includes(": "), `${name}: unquoted YAML description must not contain ': '`);
    }
    assert.ok(!text.includes("{ORIGIN}"), `${name}: must not contain {ORIGIN}`);
    assert.ok(!/<!--|\bMCP\b|api\/developers\/v1\/mcp/.test(text), `${name}: must not contain MCP markers`);
  }

  const pub = readFileSync(path.join(ROOT, "skills/vidlab/SKILL.md"), "utf8");
  const bundled = readFileSync(path.join(ROOT, "skill/SKILL.md"), "utf8");
  assert.equal(bundled.split("{ORIGIN}").join("https://vidlab.ai"), pub);
});

test(".claude-plugin manifests are valid JSON pointing to mikoxai/vidlab-cli", () => {
  const plugin = JSON.parse(readFileSync(path.join(ROOT, ".claude-plugin/plugin.json"), "utf8"));
  const market = JSON.parse(readFileSync(path.join(ROOT, ".claude-plugin/marketplace.json"), "utf8"));
  assert.equal(plugin.name, "vidlab");
  assert.equal(plugin.repository, "https://github.com/mikoxai/vidlab-cli");
  assert.equal(market.plugins[0].name, "vidlab");
});

test("pricing comparison doc, animation playbook, and all 4 realistic example photos exist", () => {
  const pricing = readFileSync(path.join(ROOT, "docs/pricing-comparison.md"), "utf8");
  assert.match(pricing, /Seedance 2\.5/);
  assert.match(pricing, /100 free videos on VidLab 1\.5/i);
  const anim = readFileSync(path.join(ROOT, "skills/vidlab-animation-frames/SKILL.md"), "utf8");
  assert.match(anim, /seedream-5\.5/);
  assert.match(anim, /3-panel/i);
  assert.match(anim, /480p/);
  assert.match(anim, /720p/);
  for (const img of [
    "start-frame-1-east-asian.jpg",
    "start-frame-2-caucasian.jpg",
    "start-frame-3-south-asian.jpg",
    "start-frame-4-latina.jpg",
  ]) {
    assert.ok(existsSync(path.join(ROOT, "examples/realistic-images", img)), `missing ${img}`);
  }
});

test("scripts/install.sh installs all skills cleanly in --dry-run and --skills-only --dir modes", () => {
  const script = path.join(ROOT, "scripts/install.sh");
  const syntax = spawnSync("bash", ["-n", script], { encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr);

  const dry = spawnSync("bash", [script, "--dry-run"], { encoding: "utf8" });
  assert.equal(dry.status, 0, dry.stderr);
  for (const name of EXPECTED_SKILLS) {
    assert.match(dry.stdout, new RegExp(`\\[dry-run\\] install ${name} ->`));
  }

  const dir = mkdtempSync(path.join(tmpdir(), "vidlab-install-test-"));
  const real = spawnSync("bash", [script, "--skills-only", "--dir", dir], { encoding: "utf8" });
  assert.equal(real.status, 0, real.stderr);
  for (const name of EXPECTED_SKILLS) {
    const installed = path.join(dir, name, "SKILL.md");
    assert.ok(existsSync(installed), `expected ${installed}`);
    assert.equal(readFileSync(installed, "utf8"), readFileSync(path.join(ROOT, "skills", name, "SKILL.md"), "utf8"));
  }
});
