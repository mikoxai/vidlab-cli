import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { main } from "../lib/main.mjs";
import { tomlWithServer } from "../lib/setup.mjs";

const KEY = "vidlab_sk_setup_test_00000000000";
const BASE = "http://localhost:5999";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = "---\nname: vidlab\ndescription: test\n---\n# VidLab API\nBase: http://localhost:5999/v1\n";

const sink = () => {
  let text = "";
  return { write: (s) => ((text += s), true), get text() { return text; } };
};
const tmp = (p) => mkdtempSync(path.join(tmpdir(), `vidlab-${p}-`));

/** A computer: a home, a folder of "installed" programs, and a spawn that records instead of running. */
function machine({ programs = [], dirs = [], env = {} } = {}) {
  const home = tmp("home");
  const bin = tmp("bin");
  for (const p of programs) writeFileSync(path.join(bin, p), "");
  for (const d of dirs) mkdirSync(path.join(home, d), { recursive: true });
  const spawned = [];
  const run = (cmd, args, opts = {}) => (spawned.push({ cmd, args, env: opts.env }), { status: 0, stdout: "", stderr: "" });
  return { home, bin, spawned, run, env: { PATH: bin, XDG_CONFIG_HOME: tmp("cfg"), VIDLAB_NO_KEYCHAIN: "1", ...env } };
}

/** Routes by "METHOD path"; bodies are kept as text so raw uploads work too. */
function fakeFetch(routes) {
  const calls = [];
  const f = async (url, init = {}) => {
    const u = new URL(url);
    const body = init.body === undefined ? undefined : Buffer.isBuffer(init.body) || init.body instanceof Uint8Array ? Buffer.from(init.body) : String(init.body);
    calls.push({ method: init.method ?? "GET", path: u.pathname, headers: init.headers ?? {}, body });
    const r = routes[`${init.method ?? "GET"} ${u.pathname}`];
    const out = typeof r === "function" ? r(calls.length) : r;
    if (!out) return new Response(JSON.stringify({ error: { message: "nope", code: "not_found" } }), { status: 404 });
    if (out.text !== undefined) return new Response(out.text, { status: 200 });
    if (out.bytes) return new Response(out.bytes, { status: 200 });
    return new Response(JSON.stringify(out.body), { status: out.status ?? 200, headers: { "content-type": "application/json" } });
  };
  return { f, calls };
}

async function cli(argv, m, { routes = {}, cwd = tmp("cwd"), io = {} } = {}) {
  const stdout = sink();
  const stderr = sink();
  const { f, calls } = fakeFetch(routes);
  const files = {};
  const code = await main([...argv, "--base-url", BASE], { stdout, stderr, env: m.env, home: m.home, run: m.run, fetch: f, cwd, sleep: async () => {}, writeFile: async (p, b) => (files[p] = b), stdinIsTTY: false, ...io });
  return { code, out: stdout.text, err: stderr.text, calls, files, cwd };
}

// Claude desktop's folder where each platform keeps it: macOS under Library, Linux under $XDG_CONFIG_HOME (a temp folder
// here, so ~/.config/Claude alone is not found on Linux; CI runs on Linux), Windows under %APPDATA%.
const everyone = () => {
  const m = machine({ programs: ["claude", "codex"], dirs: [".claude", ".codex", ".cursor", "Library/Application Support/Claude", ".config/Claude"], env: { CODEX_HOME: undefined } });
  mkdirSync(path.join(m.env.XDG_CONFIG_HOME, "Claude"), { recursive: true });
  return m;
};
// The server says its MCP is open by answering its MCP docs page (served only while VIDLAB_API_MCP_PUBLIC is on).
const MCP_OPEN = { "GET /vidlab-api/docs/mcp.md": { text: "# MCP" } };
const SKILL_ROUTE = { "GET /vidlab-api/SKILL.md": { text: SKILL }, "GET /v1/balance": { body: { data: { available_usd: 5 } } }, ...MCP_OPEN };

test("setup (no key in the environment): every client signs in with OAuth, no key anywhere, the skill is loaded", async () => {
  const m = everyone();
  const r = await cli(["setup", "--mcp", "--json"], m, { routes: SKILL_ROUTE });
  assert.equal(r.code, 0, r.out + r.err);
  const doc = JSON.parse(r.out);
  assert.equal(doc.auth, "oauth");
  assert.equal(doc.mcp_url, `${BASE}/api/developers/v1/mcp?profile=api`);
  assert.deepEqual(doc.clients.map((c) => [c.client, c.status]), [["claude-code", "configured"], ["claude-desktop", "configured"], ["cursor", "configured"], ["codex", "configured"]]);
  const add = m.spawned.find((s) => s.cmd === "claude" && s.args[1] === "add");
  assert.deepEqual(add.args, ["mcp", "add", "--transport", "http", "--scope", "user", "vidlab", doc.mcp_url]);
  // Codex's own `mcp add --url` would open the browser and wait; sign-in mode writes the config for `codex mcp login vidlab`.
  assert.equal(m.spawned.find((s) => s.cmd === "codex" && s.args[1] === "add"), undefined);
  assert.equal(readFileSync(path.join(m.home, ".codex", "config.toml"), "utf8"), `[mcp_servers.vidlab]\nurl = ${JSON.stringify(doc.mcp_url)}\n`);
  assert.equal(doc.clients.find((c) => c.client === "codex").next, "Run: codex mcp login vidlab");
  const cursor = JSON.parse(readFileSync(path.join(m.home, ".cursor", "mcp.json"), "utf8"));
  assert.deepEqual(cursor.mcpServers.vidlab, { url: doc.mcp_url });
  const desktopFile = [path.join(m.home, "Library", "Application Support", "Claude"), path.join(m.env.XDG_CONFIG_HOME, "Claude"), path.join(m.home, ".config", "Claude")].map((d) => path.join(d, "claude_desktop_config.json")).find(existsSync);
  assert.deepEqual(JSON.parse(readFileSync(desktopFile, "utf8")).mcpServers.vidlab, { command: "npx", args: ["-y", "mcp-remote", doc.mcp_url] });
  assert.equal(readFileSync(path.join(m.home, ".claude", "skills", "vidlab", "SKILL.md"), "utf8"), SKILL);
  assert.equal(readFileSync(path.join(m.home, ".agents", "skills", "vidlab", "SKILL.md"), "utf8"), SKILL);
});

test("setup with VIDLAB_API_KEY set: configs hold a reference to the variable, never the key", async () => {
  const m = everyone();
  m.env.VIDLAB_API_KEY = KEY;
  const r = await cli(["setup", "--mcp"], m, { routes: SKILL_ROUTE });
  assert.equal(r.code, 0, r.out + r.err);
  const add = m.spawned.find((s) => s.cmd === "claude" && s.args[1] === "add");
  assert.deepEqual(add.args.slice(-2), ["--header", "Authorization: Bearer ${VIDLAB_API_KEY}"]);
  assert.deepEqual(m.spawned.find((s) => s.cmd === "codex" && s.args[1] === "add").args.slice(-2), ["--bearer-token-env-var", "VIDLAB_API_KEY"]);
  assert.deepEqual(JSON.parse(readFileSync(path.join(m.home, ".cursor", "mcp.json"), "utf8")).mcpServers.vidlab.headers, { Authorization: "Bearer ${env:VIDLAB_API_KEY}" });
  // The key's value is in no argument, no file, no output, no request.
  assert.ok(!JSON.stringify(m.spawned.map((s) => s.args)).includes(KEY));
  assert.ok(!r.out.includes(KEY) && !r.err.includes(KEY));
  // The key goes out once, as the Authorization header of the free check against our own /v1/balance, and nowhere else.
  assert.ok(!JSON.stringify(r.calls.filter((c) => c.path !== "/v1/balance")).includes(KEY));
  assert.deepEqual(r.calls.filter((c) => JSON.stringify(c).includes(KEY)).map((c) => [c.method, c.path, c.headers.authorization]), [["GET", "/v1/balance", `Bearer ${KEY}`]]);
  for (const f of [path.join(m.home, ".cursor", "mcp.json"), path.join(m.home, ".claude", "skills", "vidlab", "SKILL.md")]) assert.ok(!readFileSync(f, "utf8").includes(KEY));
});

test("setup keeps what the config already has, and refuses to touch a file that is not JSON", async () => {
  const m = machine({ dirs: [".cursor"] });
  writeFileSync(path.join(m.home, ".cursor", "mcp.json"), JSON.stringify({ mcpServers: { other: { url: "https://o.example/mcp" } }, theme: "dark" }));
  const r = await cli(["setup", "--mcp", "--client", "cursor", "--no-skill", "--json"], m, { routes: MCP_OPEN });
  assert.equal(r.code, 0, r.out);
  const cfg = JSON.parse(readFileSync(path.join(m.home, ".cursor", "mcp.json"), "utf8"));
  assert.equal(cfg.theme, "dark");
  assert.equal(cfg.mcpServers.other.url, "https://o.example/mcp");
  assert.ok(cfg.mcpServers.vidlab.url);
  const again = JSON.parse((await cli(["setup", "--mcp", "--client", "cursor", "--no-skill", "--json"], m, { routes: MCP_OPEN })).out);
  assert.equal(again.clients[0].status, "unchanged");
  writeFileSync(path.join(m.home, ".cursor", "mcp.json"), "{ not json");
  const bad = await cli(["setup", "--mcp", "--client", "cursor", "--no-skill", "--json"], m, { routes: MCP_OPEN });
  assert.equal(bad.code, 1);
  assert.match(JSON.parse(bad.out).clients[0].how, /not valid JSON/);
  assert.equal(readFileSync(path.join(m.home, ".cursor", "mcp.json"), "utf8"), "{ not json");
});

test("setup --dry-run writes and runs nothing; a client that is not there is left out; none found says so", async () => {
  const m = everyone();
  const r = await cli(["setup", "--mcp", "--dry-run", "--json"], m, { routes: SKILL_ROUTE });
  assert.equal(r.code, 0);
  assert.deepEqual(m.spawned, []);
  assert.ok(!existsSync(path.join(m.home, ".cursor", "mcp.json")));
  assert.ok(!existsSync(path.join(m.home, ".claude", "skills")));
  const lonely = machine();
  const none = await cli(["setup", "--mcp", "--json"], lonely, { routes: SKILL_ROUTE });
  assert.equal(none.code, 0);
  assert.deepEqual(JSON.parse(none.out).clients, []);
  assert.match(JSON.parse(none.out).note, /No supported client/);
  const bad = await cli(["setup", "--client", "vscode", "--json"], lonely);
  assert.equal(bad.code, 2);
});

test("codex without its command: config.toml gets the block, once", () => {
  const first = tomlWithServer('model = "x"\n', "https://h/mcp?profile=api", false);
  assert.equal(first, 'model = "x"\n\n[mcp_servers.vidlab]\nurl = "https://h/mcp?profile=api"\n');
  const keyed = tomlWithServer(first, "https://h/mcp?profile=api", true);
  assert.equal(keyed.match(/\[mcp_servers\.vidlab\]/g).length, 1);
  assert.match(keyed, /bearer_token_env_var = "VIDLAB_API_KEY"/);
  const withOther = tomlWithServer('[mcp_servers.vidlab]\nurl = "old"\n\n[mcp_servers.other]\nurl = "keep"\n', "https://h/mcp", false);
  assert.match(withOther, /url = "https:\/\/h\/mcp"/);
  assert.match(withOther, /\[mcp_servers\.other\]\nurl = "keep"/);
});

test("skill install: from the site, else the copy in the package; --dir; print", async () => {
  const m = machine({ dirs: [".claude"] });
  const site = await cli(["skill", "install", "--client", "claude-code", "--json"], m, { routes: SKILL_ROUTE });
  assert.equal(site.code, 0, site.out);
  assert.equal(readFileSync(path.join(m.home, ".claude", "skills", "vidlab", "SKILL.md"), "utf8"), SKILL);
  const dir = tmp("skills");
  const offline = await cli(["skill", "install", "--dir", dir, "--json"], m);
  assert.equal(offline.code, 0, offline.out);
  const text = readFileSync(path.join(dir, "SKILL.md"), "utf8");
  assert.match(text, /^---\nname: vidlab/);
  assert.ok(text.includes(`${BASE}/v1`) && !text.includes("{ORIGIN}"));
  const printed = await cli(["skill", "print"], m, { routes: SKILL_ROUTE });
  assert.equal(printed.out.trim(), SKILL.trim());
});

test("the skill bundled in the package is the site's SKILL.md", () => {
  const r = spawnSync(process.execPath, [path.join(HERE, "..", "scripts", "sync-skill.mjs"), "--check"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});

test("upload sends the raw file with its type and name; run --image ./file uploads it and sends the link", async () => {
  const m = machine({ env: { VIDLAB_API_KEY: KEY } });
  const cwd = tmp("work");
  writeFileSync(path.join(cwd, "red shoe.png"), Buffer.from([137, 80, 78, 71, 1, 2, 3]));
  const upload = { status: 201, body: { data: { url: "https://files.example/u/shoe.png", mime: "image/png", bytes: 7, kind: "image", expires_at: "2026-11-09T00:00:00Z" } } };
  const routes = { "POST /v1/uploads": upload, "POST /v1/generations": { status: 202, body: { data: { id: "gen_up123456", object: "generation", status: "queued", model: "nano-banana-pro", variant: "1k", units: 1, price_usd: 0.04, outputs: [] } } } };
  const up = await cli(["upload", "red shoe.png", "--json"], m, { routes, cwd });
  assert.equal(up.code, 0, up.out + up.err);
  assert.equal(JSON.parse(up.out).url, "https://files.example/u/shoe.png");
  const post = up.calls.find((c) => c.path === "/v1/uploads");
  assert.equal(post.headers["content-type"], "image/png");
  assert.equal(post.headers["x-file-name"], "red shoe.png");
  assert.equal(post.headers.authorization, `Bearer ${KEY}`);
  assert.deepEqual([...post.body], [137, 80, 78, 71, 1, 2, 3]);
  const gen = await cli(["run", "nano-banana-pro", "--prompt", "edit", "--image", "red shoe.png", "--image", "https://x.example/b.png", "--json"], m, { routes, cwd });
  assert.equal(gen.code, 0, gen.out + gen.err);
  const body = JSON.parse(gen.calls.find((c) => c.path === "/v1/generations").body);
  assert.deepEqual(body.input.images, ["https://files.example/u/shoe.png", "https://x.example/b.png"]);
  const missing = await cli(["run", "nano-banana-pro", "--prompt", "x", "--image", "nope.png", "--json"], m, { routes, cwd });
  assert.equal(missing.code, 2);
  assert.match(JSON.parse(missing.out).error.message, /no such file/);
  const noRoute = await cli(["upload", "red shoe.png", "--json"], m, { cwd });
  assert.equal(noRoute.code, 2);
  assert.match(JSON.parse(noRoute.out).error.message, /does not take uploads yet/);
});

const run = (over = {}) => ({ object: "format_run", run_id: "fmtrun_cli1", format: { id: "drama-ad", name: "Drama ad" }, status: "needs_input", questions: [{ id: "brief", text: "What is the ad about?", type: "text", required: true }], inputs: {}, price: { quoted_usd: null, max_price_usd: null, charged_usd: null }, progress: null, output: null, error: null, ...over });
const formatDef = { object: "format", id: "drama-ad", name: "Drama ad", description: "A drama.", inputs: [{ name: "brief", type: "text", required: false }, { name: "product_image", type: "image", required: false }], price: { rule: "quoted_per_run", note: "Quoted per run." } };

test("formats: list, show, and a run that needs answers exits 5 with the exact next command; answer then wait downloads the video", async () => {
  const m = machine({ env: { VIDLAB_API_KEY: KEY } });
  const routes = {
    "GET /v1/formats": { body: { object: "list", data: [{ id: "drama-ad", name: "Drama ad", minutes: 8, price: { rule: "quoted_per_run" } }] } },
    "GET /v1/formats/drama-ad": { body: formatDef },
    "POST /v1/formats/drama-ad/runs": { status: 202, body: run() },
  };
  const list = await cli(["formats"], m, { routes });
  assert.match(list.out, /drama-ad\s+Drama ad\s+8 min\s+quoted per run/);
  assert.doesNotMatch(list.out, /\$\d/);
  assert.equal(list.calls[0].headers.authorization, undefined);
  const show = await cli(["format", "drama-ad"], m, { routes });
  assert.match(show.out, /product_image\s+image/);
  const started = await cli(["format", "run", "drama-ad", "--max-price", "8", "--json"], m, { routes });
  assert.equal(started.code, 5);
  assert.equal(JSON.parse(started.out).questions[0].id, "brief");
  const post = started.calls.find((c) => c.method === "POST");
  assert.deepEqual(JSON.parse(post.body), { inputs: {}, max_price_usd: 8 });
  assert.match(post.headers["idempotency-key"], /^cli-/);
  const human = await cli(["format", "run", "drama-ad"], m, { routes });
  assert.equal(human.code, 5);
  assert.match(human.err, /vidlab format answer fmtrun_cli1 brief="\.\.\."/);

  let polls = 0;
  const done = {
    "POST /v1/formats/runs/fmtrun_cli1/answers": { body: run({ status: "queued", questions: [], price: { quoted_usd: 7.07, max_price_usd: 7.07, charged_usd: null } }) },
    "GET /v1/formats/runs/fmtrun_cli1": () => ({ body: ++polls < 2 ? run({ status: "running", questions: [], progress: { stage: "Writing", done: 1, total: 4 } }) : run({ status: "succeeded", questions: [], price: { quoted_usd: 7.07, max_price_usd: 7.07, charged_usd: 2.5 }, output: { videos: [{ kind: "video", url: "/api/disk-storage/v.mp4?sig=1", mime_type: "video/mp4" }] } }) }),
    "GET /api/disk-storage/v.mp4": { bytes: new Uint8Array([9, 9]) },
  };
  const r = await cli(["format", "answer", "fmtrun_cli1", "confirm_price=approve", "--wait", "--out", "ad.mp4", "--json"], m, { routes: done });
  assert.equal(r.code, 0, r.out + r.err);
  assert.deepEqual(JSON.parse(r.cwd && r.out).files.map((f) => path.basename(f.path)), ["ad.mp4"]);
  assert.deepEqual(JSON.parse(r.calls[0].body), { answers: { confirm_price: "approve" } });
  const failed = await cli(["format", "get", "fmtrun_cli1"], m, { routes: { "GET /v1/formats/runs/fmtrun_cli1": { body: run({ status: "failed", questions: [] }) } } });
  assert.equal(failed.code, 3);
});

test("format run at a terminal asks the questions, the price as yes or no", async () => {
  const m = machine({ env: { VIDLAB_API_KEY: KEY } });
  const asked = [];
  const answers = ["A tired dad finally sleeps.", "y"];
  const routes = {
    "GET /v1/formats/drama-ad": { body: formatDef },
    "POST /v1/formats/drama-ad/runs": { status: 202, body: run() },
    "POST /v1/formats/runs/fmtrun_cli1/answers": (n) => ({ body: asked.length === 1 ? run({ questions: [{ id: "confirm_price", text: "This video costs $7.07. Start it?", type: "choice", options: ["approve", "cancel"], required: true }] }) : run({ status: "queued", questions: [] }) }),
  };
  const r = await cli(["format", "run", "drama-ad"], m, { routes, io: { stdinIsTTY: true, ask: async (q) => (asked.push(q), answers.shift()) } });
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(asked[0], /What is the ad about/);
  assert.match(asked[1], /This video costs \$7\.07\. Start it\? \[y\/N\]/);
  const bodies = r.calls.filter((c) => c.path.endsWith("/answers")).map((c) => JSON.parse(c.body).answers);
  assert.deepEqual(bodies, [{ brief: "A tired dad finally sleeps." }, { confirm_price: "approve" }]);
});

test("login at a terminal opens the keys page (no key in the address) and reads the key hidden", async () => {
  const m = machine();
  const opened = [];
  const r = await cli(["login", "--json"], m, {
    routes: { "GET /v1/balance": { body: { data: { available_usd: 5, available_cents: 500 } } } },
    io: { stdinIsTTY: true, open: (u) => opened.push(u), readSecret: async () => KEY },
  });
  assert.equal(r.code, 0, r.out + r.err);
  assert.deepEqual(opened, [`${BASE}/vidlab-api/api-keys`]);
  assert.ok(!opened[0].includes("vidlab_sk_"));
  assert.ok(!r.out.includes(KEY) && !r.err.includes(KEY));
  const quiet = await cli(["login", "--no-browser", "--json"], machine(), { routes: { "GET /v1/balance": { body: { data: { available_usd: 5, available_cents: 500 } } } }, io: { stdinIsTTY: true, open: (u) => opened.push(u), readSecret: async () => KEY } });
  assert.equal(quiet.code, 0);
  assert.equal(opened.length, 1);
});

// VidLab's MCP is not open to members yet (the server's VIDLAB_API_MCP_PUBLIC): by default setup is the API path.
test("setup (default): loads the skill, adds no MCP server anywhere, and checks VIDLAB_API_KEY with one free call", async () => {
  const m = everyone();
  m.env.VIDLAB_API_KEY = KEY;
  const r = await cli(["setup", "--json"], m, { routes: SKILL_ROUTE });
  assert.equal(r.code, 0, r.err);
  const doc = JSON.parse(r.out);
  assert.equal(doc.mode, "api");
  assert.equal(doc.mcp_url, undefined);
  assert.equal(doc.clients, undefined);
  assert.deepEqual(m.spawned, []);
  assert.ok(!existsSync(path.join(m.home, ".cursor", "mcp.json")));
  assert.ok(!existsSync(path.join(m.home, ".codex", "config.toml")));
  assert.equal(readFileSync(path.join(m.home, ".claude", "skills", "vidlab", "SKILL.md"), "utf8"), SKILL);
  assert.ok(existsSync(path.join(m.home, ".agents", "skills", "vidlab", "SKILL.md")));
  assert.deepEqual(doc.key, { status: "ok", available_usd: 5 });
  const check = r.calls.find((c) => c.path === "/v1/balance");
  assert.equal(check.headers.authorization, `Bearer ${KEY}`);
  assert.ok(!r.out.includes(KEY) && !r.err.includes(KEY));
  // Without a key: the skill still goes in, and the words say where to make one.
  const bare = everyone();
  const human = await cli(["setup"], bare, { routes: SKILL_ROUTE });
  assert.equal(human.code, 0);
  assert.match(human.out, /VIDLAB_API_KEY is not set\. Create a key at http:\/\/localhost:5999\/vidlab-api\/api-keys/);
  assert.doesNotMatch(human.out, /\bMCP\b|sign in with your browser/i);
  // A refused key fails the setup, and --auth belongs to --mcp.
  const refused = everyone();
  refused.env.VIDLAB_API_KEY = KEY;
  const no = await cli(["setup", "--json"], refused, { routes: { ...SKILL_ROUTE, "GET /v1/balance": { status: 401, body: { error: { code: "unauthorized", message: "no" } } } } });
  assert.equal(no.code, 1);
  assert.equal(JSON.parse(no.out).key.code, "unauthorized");
  assert.equal((await cli(["setup", "--auth", "key"], everyone(), { routes: SKILL_ROUTE })).code, 2);
});

test("offline, the bundled skill is the API side: no MCP block, no marker", async () => {
  const m = everyone();
  const r = await cli(["skill", "print"], m, { routes: {} });
  assert.equal(r.code, 0);
  assert.match(r.out, /^---\nname: vidlab/);
  assert.match(r.out, /POST http:\/\/localhost:5999\/v1\/generations/);
  assert.doesNotMatch(r.out, /<!--|\bMCP\b|api\/developers\/v1\/mcp|list_formats|get_model\b/);
});

test("format cancel ends as asked (0); a run that was closed on its own is a failure (3)", async () => {
  const m = machine({ env: { VIDLAB_API_KEY: KEY } });
  const routes = {
    "POST /v1/formats/runs/fmtrun_cli1/cancel": { body: run({ status: "cancelled", questions: [] }) },
    "GET /v1/formats/runs/fmtrun_cli1": { body: run({ status: "cancelled", questions: [], error: { code: "questions_expired", message: "Closed." } }) },
  };
  assert.equal((await cli(["format", "cancel", "fmtrun_cli1"], m, { routes })).code, 0);
  assert.equal((await cli(["format", "get", "fmtrun_cli1"], m, { routes })).code, 3);
});

test("no key: the hint names the keys page of the address the command talks to", async () => {
  const r = await cli(["balance", "--json"], machine(), {});
  assert.equal(r.code, 1);
  assert.deepEqual(JSON.parse(r.out).error, { code: "missing_api_key", message: "No API key. Run `vidlab login`, or set VIDLAB_API_KEY.", status: null, hint: "Create a key at http://localhost:5999/vidlab-api/api-keys, then run `vidlab login`." });
});

test("setup --mcp only where the server says its MCP is open; the help does not offer it", async () => {
  const m = everyone();
  const closed = await cli(["setup", "--mcp", "--json"], m, { routes: { "GET /vidlab-api/SKILL.md": { text: SKILL } } });
  assert.equal(closed.code, 1);
  assert.equal(JSON.parse(closed.out).error.code, "mcp_not_open");
  assert.match(JSON.parse(closed.out).error.message, /without --mcp/);
  assert.deepEqual(m.spawned, []);
  assert.ok(!existsSync(path.join(m.home, ".cursor", "mcp.json")));
  assert.ok(!existsSync(path.join(m.home, ".claude", "skills")));
  const help = await cli(["--help"], machine());
  assert.doesNotMatch(help.out, /--mcp|\bMCP\b/);
});
