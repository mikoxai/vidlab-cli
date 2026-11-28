// `vidlab setup` and `vidlab skill install`: load the VidLab skill into Claude Code and Codex, and with `setup --mcp`
// connect Claude Code, Claude desktop, Cursor and Codex to VidLab's MCP (where it is open to the account), in one command.
//
// The key is never written anywhere here. Two ways in, chosen by what is in the environment:
//   - oauth (default): the client's config holds the URL only; the client signs in in your browser.
//   - key (VIDLAB_API_KEY is set, or --auth key): the config holds a reference the client fills in from its own
//     environment (`${VIDLAB_API_KEY}`, `${env:VIDLAB_API_KEY}`, bearer_token_env_var), never the value.
// Clients that have a command for it (claude, codex) are configured through their own command, with the arguments passed
// as a list (no shell, so nothing is expanded or logged); the others have their config file merged.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SERVER_NAME = "vidlab";
export const MCP_PATH = "/api/developers/v1/mcp?profile=api";
export const CLIENT_IDS = ["claude-code", "claude-desktop", "cursor", "codex"];
const LABEL = { "claude-code": "Claude Code", "claude-desktop": "Claude desktop", cursor: "Cursor", codex: "Codex" };
const KEY_REF = { claude: "Bearer ${VIDLAB_API_KEY}", cursor: "Bearer ${env:VIDLAB_API_KEY}" };

export const mcpUrlOf = (baseUrl) => `${baseUrl}${MCP_PATH}`;

function onPath(bin, env) {
  const dirs = String(env.PATH ?? "").split(path.delimiter).filter(Boolean);
  const exts = platform() === "win32" ? ["", ".exe", ".cmd", ".bat"] : [""];
  return dirs.some((d) => exts.some((e) => existsSync(path.join(d, bin + e))));
}

const codexHome = (home, env) => env.CODEX_HOME || path.join(home, ".codex");
const desktopConfig = (home, env) =>
  platform() === "darwin"
    ? path.join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json")
    : platform() === "win32"
      ? path.join(env.APPDATA || path.join(home, "AppData", "Roaming"), "Claude", "claude_desktop_config.json")
      : path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "Claude", "claude_desktop_config.json");

/** Which of the four clients this computer has. */
export function detectClients({ home = homedir(), env = process.env } = {}) {
  const has = {
    "claude-code": onPath("claude", env) || existsSync(path.join(home, ".claude")) || existsSync(path.join(home, ".claude.json")),
    "claude-desktop": existsSync(path.dirname(desktopConfig(home, env))),
    cursor: onPath("cursor", env) || existsSync(path.join(home, ".cursor")),
    codex: onPath("codex", env) || existsSync(codexHome(home, env)),
  };
  return CLIENT_IDS.filter((id) => has[id]);
}

/** The folder each skill-reading client keeps skills in. */
export const skillDirOf = (client, { home = homedir() } = {}) => (client === "claude-code" ? path.join(home, ".claude", "skills", SERVER_NAME) : client === "codex" ? path.join(home, ".agents", "skills", SERVER_NAME) : null); // Codex reads user skills from ~/.agents/skills (its docs, 2026-11)

function readJsonFile(file) {
  if (!existsSync(file)) return {};
  try {
    const v = JSON.parse(readFileSync(file, "utf8"));
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

function writeAtomic(file, text, mode = 0o600) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode });
  renameSync(tmp, file);
}

/** Puts `entry` under mcpServers.vidlab in a JSON config, leaving everything else as it was. */
function mergeJsonServer(file, entry, dry) {
  const cfg = readJsonFile(file);
  if (cfg === null) return { ok: false, reason: `${file} is not valid JSON; fix or remove it, then run setup again.` };
  const before = JSON.stringify(cfg.mcpServers?.[SERVER_NAME] ?? null);
  cfg.mcpServers = { ...(cfg.mcpServers ?? {}), [SERVER_NAME]: entry };
  if (!dry) writeAtomic(file, `${JSON.stringify(cfg, null, 2)}\n`);
  return { ok: true, changed: before !== JSON.stringify(entry) };
}

/** The codex config.toml with [mcp_servers.vidlab] set (the block replaced when it is there, else appended). */
export function tomlWithServer(text, url, keyMode) {
  const block = `[mcp_servers.${SERVER_NAME}]\nurl = ${JSON.stringify(url)}\n${keyMode ? 'bearer_token_env_var = "VIDLAB_API_KEY"\n' : ""}`;
  const re = new RegExp(`^\\[mcp_servers\\.${SERVER_NAME}\\][^\\[]*`, "m");
  if (re.test(text)) return text.replace(re, `${block}\n`);
  return `${text}${text && !text.endsWith("\n") ? "\n" : ""}${text ? "\n" : ""}${block}`;
}

/**
 * Connects one client. Returns { client, label, status, how, next }:
 *   status "configured" | "unchanged" | "dry-run" | "failed", `how` says where, `next` what the person does now.
 */
export function connectClient(client, { baseUrl, keyMode, dry, home = homedir(), env = process.env, run = spawnSync }) {
  const url = mcpUrlOf(baseUrl);
  const label = LABEL[client];
  const done = (status, how, next) => ({ client, label, status, how, ...(next ? { next } : {}) });
  const fail = (reason) => ({ client, label, status: "failed", how: reason });
  if (client === "claude-code") {
    const args = ["mcp", "add", "--transport", "http", "--scope", "user", SERVER_NAME, url, ...(keyMode ? ["--header", `Authorization: ${KEY_REF.claude}`] : [])];
    if (!onPath("claude", env)) return { client, label, status: "failed", how: `The claude command was not found. Run this once Claude Code is installed: claude ${args.map((a) => (/[\s$]/.test(a) ? `'${a}'` : a)).join(" ")}` };
    if (dry) return done("dry-run", `claude ${args.join(" ")}`);
    run("claude", ["mcp", "remove", "--scope", "user", SERVER_NAME], { env: { ...env, HOME: home }, stdio: "ignore" });
    const r = run("claude", args, { env: { ...env, HOME: home }, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
    if (r.status !== 0) return fail(`claude mcp add failed: ${String(r.stderr ?? r.stdout ?? "").trim().split("\n")[0] || "no output"}`);
    return done("configured", "claude mcp add (user scope)", keyMode ? "Start Claude Code from a terminal where VIDLAB_API_KEY is set." : "In Claude Code run /mcp, pick vidlab and sign in.");
  }
  if (client === "codex") {
    const args = ["mcp", "add", SERVER_NAME, "--url", url, ...(keyMode ? ["--bearer-token-env-var", "VIDLAB_API_KEY"] : [])];
    // `codex mcp add --url` without a key starts the browser sign-in at once and waits for it, so the sign-in mode writes the
    // config instead (the person runs `codex mcp login vidlab` when ready); with a key its own command is used.
    if (keyMode && onPath("codex", env)) {
      if (dry) return done("dry-run", `codex ${args.join(" ")}`);
      run("codex", ["mcp", "remove", SERVER_NAME], { env: { ...env, HOME: home }, stdio: "ignore" });
      const r = run("codex", args, { env: { ...env, HOME: home }, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
      if (r.status !== 0) return fail(`codex mcp add failed: ${String(r.stderr ?? r.stdout ?? "").trim().split("\n")[0] || "no output"}`);
      return done("configured", "codex mcp add", keyMode ? "Start Codex from a terminal where VIDLAB_API_KEY is set." : "Run: codex mcp login vidlab");
    }
    const file = path.join(codexHome(home, env), "config.toml");
    if (dry) return done("dry-run", `write [mcp_servers.${SERVER_NAME}] in ${file}`);
    const text = existsSync(file) ? readFileSync(file, "utf8") : "";
    writeAtomic(file, tomlWithServer(text, url, keyMode));
    return done("configured", file, keyMode ? "Start Codex from a terminal where VIDLAB_API_KEY is set." : "Run: codex mcp login vidlab");
  }
  if (client === "cursor") {
    const file = path.join(home, ".cursor", "mcp.json");
    const entry = keyMode ? { url, headers: { Authorization: KEY_REF.cursor } } : { url };
    const r = mergeJsonServer(file, entry, dry);
    if (!r.ok) return fail(r.reason);
    return done(dry ? "dry-run" : r.changed ? "configured" : "unchanged", file, keyMode ? "Start Cursor from a terminal where VIDLAB_API_KEY is set." : "In Cursor open Settings, MCP, and connect vidlab (it signs in in your browser).");
  }
  if (client === "claude-desktop") {
    const file = desktopConfig(home, env);
    // Claude desktop starts local programs only: mcp-remote bridges to the remote server and signs in in the browser.
    const r = mergeJsonServer(file, { command: "npx", args: ["-y", "mcp-remote", url] }, dry);
    if (!r.ok) return fail(r.reason);
    return done(dry ? "dry-run" : r.changed ? "configured" : "unchanged", file, "Restart Claude desktop; your browser opens to sign in to VidLab. Or add the URL as a custom connector in Settings.");
  }
  return fail(`Unknown client ${client}.`);
}

/** The skill's text: from the server (it carries the site's own address), else the copy bundled in this package. */
export async function fetchSkill(baseUrl, { fetch: f = globalThis.fetch } = {}) {
  try {
    const res = await f(`${baseUrl}/vidlab-api/SKILL.md`, { signal: AbortSignal.timeout(10_000), headers: { accept: "text/markdown" } });
    const text = res.ok ? await res.text() : "";
    if (/^---\s*\nname: vidlab/.test(text)) return { text, from: `${baseUrl}/vidlab-api/SKILL.md` };
  } catch {}
  const bundled = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "skill", "SKILL.md");
  if (!existsSync(bundled)) return null;
  return { text: withoutMcp(readFileSync(bundled, "utf8")).split("{ORIGIN}").join(baseUrl), from: "the copy in this package" };
}

/**
 * The bundled copy is the site's SKILL.md as written, with its MCP blocks (apps/web-v2/lib/mcp-public.mjs): the site
 * keeps one side while VidLab's MCP is open and the other while it is not. Offline we cannot ask, so the copy takes the
 * API side, which works either way: the MCP blocks go, the API blocks stay, and no marker is left.
 */
export function withoutMcp(text) {
  return text
    .replace(/^[ \t]*<!--[ \t]*mcp[ \t]*-->[ \t]*\n[\s\S]*?^[ \t]*<!--[ \t]*\/mcp[ \t]*-->[ \t]*(?:\n|$)/gm, "")
    .replace(/<!--[ \t]*mcp[ \t]*-->[\s\S]*?<!--[ \t]*\/mcp[ \t]*-->/g, "")
    .replace(/^[ \t]*<!--[ \t]*\/?no-mcp[ \t]*-->[ \t]*\n/gm, "")
    .replace(/<!--[ \t]*\/?no-mcp[ \t]*-->/g, "")
    // The CLI's own lines: whoever reads this copy has the CLI, so they are kept (markers dropped); the "until the CLI
    // is out" lines go.
    .replace(/^[ \t]*<!--[ \t]*no-cli[ \t]*-->[ \t]*\n[\s\S]*?^[ \t]*<!--[ \t]*\/no-cli[ \t]*-->[ \t]*(?:\n|$)/gm, "")
    .replace(/<!--[ \t]*no-cli[ \t]*-->[\s\S]*?<!--[ \t]*\/no-cli[ \t]*-->/g, "")
    .replace(/^[ \t]*<!--[ \t]*\/?cli[ \t]*-->[ \t]*\n/gm, "")
    .replace(/<!--[ \t]*\/?cli[ \t]*-->/g, "")
    // The talking-video sections (the site keeps them while that model is public, its default): kept, markers dropped.
    .replace(/^[ \t]*<!--[ \t]*\/?talking-video[ \t]*-->[ \t]*\n/gm, "")
    .replace(/<!--[ \t]*\/?talking-video[ \t]*-->/g, "");
}

/** Writes the skill for each client that reads skills (or into `dir`). */
export async function installSkill({ clients, dir, baseUrl, dry, home = homedir(), env = process.env, fetch: f }) {
  const skill = await fetchSkill(baseUrl, { fetch: f });
  if (!skill) return [{ status: "failed", how: "The skill could not be fetched, and no copy is bundled." }];
  const targets = dir ? [{ client: "dir", folder: path.resolve(dir) }] : clients.map((c) => ({ client: c, folder: skillDirOf(c, { home, env }) })).filter((t) => t.folder);
  return targets.map((t) => {
    const file = path.join(t.folder, "SKILL.md");
    if (!dry) writeAtomic(file, skill.text, 0o644);
    return { client: t.client, status: dry ? "dry-run" : "installed", how: file, from: skill.from };
  });
}
