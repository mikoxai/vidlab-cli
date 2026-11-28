import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { main, inputFromFlags, outputPaths } from "../lib/main.mjs";
import { parseArgs, UsageError } from "../lib/args.mjs";
import { loadKey, saveKey, deleteKey, baseUrlOf } from "../lib/credentials.mjs";

const KEY = "vidlab_sk_test_cli_00000000000000";
const BASE = "http://localhost:5999";

function sink() {
  let text = "";
  return { write: (s) => ((text += s), true), get text() { return text; } };
}

/** A fake API: routes by "METHOD path" (no query); each answer {status, body}. Records calls. */
function fakeFetch(routes) {
  const calls = [];
  const f = async (url, init = {}) => {
    const u = new URL(url);
    calls.push({ method: init.method ?? "GET", path: u.pathname, search: u.search, headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined });
    const r = routes[`${init.method ?? "GET"} ${u.pathname}`];
    const out = typeof r === "function" ? r(calls.length) : r;
    if (!out) return new Response(JSON.stringify({ error: { message: "nope", code: "not_found" } }), { status: 404 });
    if (out.bytes) return new Response(out.bytes, { status: 200 });
    return new Response(JSON.stringify(out.body), { status: out.status ?? 200, headers: { "content-type": "application/json", ...(out.headers ?? {}) } });
  };
  return { f, calls };
}

function env(extra = {}) {
  return { XDG_CONFIG_HOME: mkdtempSync(path.join(tmpdir(), "vidlab-cli-")), VIDLAB_NO_KEYCHAIN: "1", ...extra };
}

async function run(argv, { routes = {}, e = env({ VIDLAB_API_KEY: KEY }), cwd = mkdtempSync(path.join(tmpdir(), "vidlab-out-")) } = {}) {
  const stdout = sink();
  const stderr = sink();
  const { f, calls } = fakeFetch(routes);
  const files = {};
  const code = await main([...argv, "--base-url", BASE], { stdout, stderr, env: e, fetch: f, cwd, sleep: async () => {}, writeFile: async (p, b) => (files[p] = b) });
  return { code, out: stdout.text, err: stderr.text, calls, files, cwd };
}

const gen = (over = {}) => ({ id: "gen_cli12345", object: "generation", status: "queued", model: "nano-banana-pro", variant: "2k", units: 1, price_usd: 0.04, outputs: [], created_at: "2026-11-01T00:00:00Z", ...over });

test("parseArgs: values, switches, repeats; an unknown flag is a usage error", () => {
  const p = parseArgs(["generate", "m", "--prompt", "a b", "--image=u1", "--image", "u2", "--wait", "--no-download"], { prompt: "one", image: "many", wait: "switch", download: "switch" });
  assert.deepEqual(p.words, ["generate", "m"]);
  assert.deepEqual(p.flags, { prompt: "a b", image: ["u1", "u2"], wait: true, download: false });
  assert.throws(() => parseArgs(["--nope"], {}), UsageError);
});

test("inputFromFlags: typed fields, images, and unknown params into extra", () => {
  const input = inputFromFlags({ prompt: "fox", duration: "5", image: ["https://x/a.png"], param: ["resolution=720p", "generate_audio=true", "voice=123", "camera_move=dolly", "steps=30"] });
  assert.deepEqual(input, { prompt: "fox", duration: 5, images: ["https://x/a.png"], resolution: "720p", generate_audio: true, voice: "123", extra: { camera_move: "dolly", steps: 30 } });
  assert.throws(() => inputFromFlags({ param: ["novalue"] }), UsageError);
  assert.throws(() => inputFromFlags({ duration: "five" }), UsageError);
});

test("outputPaths: --out as given, numbered for several outputs, else <id>.<ext>", () => {
  const one = gen({ outputs: [{ url: "https://h/x.webp", mime: "image/webp" }] });
  assert.deepEqual(outputPaths(one, "a.webp", "/w"), ["/w/a.webp"]);
  assert.deepEqual(outputPaths(one, undefined, "/w"), ["/w/gen_cli12345.webp"]);
  const two = gen({ outputs: [{ url: "https://h/1.png", mime: "image/png" }, { url: "https://h/2.png" }] });
  assert.deepEqual(outputPaths(two, "pics/apple.png", "/w"), ["/w/pics/apple-1.png", "/w/pics/apple-2.png"]);
});

test("the key file is 0600 in a 0700 folder; VIDLAB_API_KEY wins; logout forgets it", () => {
  const e = env();
  assert.equal(saveKey(KEY, BASE, { env: e }), "file");
  const dir = path.join(e.XDG_CONFIG_HOME, "vidlab");
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(statSync(path.join(dir, "credentials.json")).mode & 0o777, 0o600);
  assert.ok(!readFileSync(path.join(dir, "config.json"), "utf8").includes(KEY));
  assert.deepEqual(loadKey(BASE, { env: e })?.key, KEY);
  assert.equal(loadKey(BASE, { env: { ...e, VIDLAB_API_KEY: "vidlab_sk_from_env_000000" } }).source, "VIDLAB_API_KEY");
  assert.equal(loadKey("https://other.example", { env: e }), null);
  deleteKey(BASE, { env: e });
  assert.equal(loadKey(BASE, { env: e }), null);
});

test("the macOS keychain gets the key on stdin, never in a process's arguments", { skip: process.platform !== "darwin" }, () => {
  const e = { XDG_CONFIG_HOME: mkdtempSync(path.join(tmpdir(), "vidlab-kc-")) };
  const calls = [];
  const fakeRun = (cmd, args, opts = {}) => {
    calls.push({ cmd, args, input: opts.input });
    if (args[0] === "find-generic-password") return { status: 0, stdout: `${KEY}\n` };
    return { status: 0, stderr: "" };
  };
  assert.equal(saveKey(KEY, BASE, { env: e, run: fakeRun }), "macos");
  assert.ok(calls.every((c) => !c.args.join(" ").includes(KEY)));
  assert.match(calls.find((c) => c.args[0] === "-i").input, /add-generic-password -U -s vidlab-cli -a http:\/\/localhost:5999/);
  assert.equal(loadKey(BASE, { env: e, run: fakeRun }).source, "macOS Keychain");
});

test("base URL: https anywhere, http only for localhost", () => {
  assert.equal(baseUrlOf("https://vidlab.ai/", {}), "https://vidlab.ai");
  assert.equal(baseUrlOf(undefined, { XDG_CONFIG_HOME: mkdtempSync(path.join(tmpdir(), "v-")) }), "https://vidlab.ai");
  assert.throws(() => baseUrlOf("http://vidlab.ai", {}));
});

test("login reads VIDLAB_API_KEY, checks it, stores it, and never prints it", async () => {
  const e = env({ VIDLAB_API_KEY: KEY });
  const r = await run(["login"], { e, routes: { "GET /v1/balance": { body: { data: { available_usd: 20, available_cents: 2000 } } } } });
  assert.equal(r.code, 0);
  assert.ok(!r.out.includes(KEY) && !r.err.includes(KEY));
  assert.match(r.out, /Logged in to http:\/\/localhost:5999/);
  assert.equal(r.calls[0].headers.authorization, `Bearer ${KEY}`);
  const bad = await run(["login"], { e: env({ VIDLAB_API_KEY: "sk-not-ours" }) });
  assert.equal(bad.code, 2);
});

test("generate --wait polls, downloads and exits 0; --json prints one document", async () => {
  let polls = 0;
  const routes = {
    "POST /v1/generations": { status: 202, body: { data: gen() } },
    "GET /v1/generations/gen_cli12345": () => ({ body: { data: ++polls < 2 ? gen({ status: "running" }) : gen({ status: "succeeded", outputs: [{ url: "/api/disk-storage/x.webp?sig=1", mime: "image/webp" }] }) } }),
    "GET /api/disk-storage/x.webp": { bytes: new Uint8Array([1, 2, 3]) },
  };
  const r = await run(["generate", "nano-banana-pro", "--prompt", "an apple", "--param", "resolution=2k", "--max-price", "0.1", "--wait", "--out", "apple.webp", "--json"], { routes });
  assert.equal(r.code, 0, r.out + r.err);
  const doc = JSON.parse(r.out);
  assert.equal(doc.status, "succeeded");
  assert.equal(doc.files[0].path, path.join(r.cwd, "apple.webp"));
  assert.deepEqual([...r.files[path.join(r.cwd, "apple.webp")]], [1, 2, 3]);
  const post = r.calls.find((c) => c.method === "POST");
  assert.deepEqual(post.body, { model: "nano-banana-pro", input: { prompt: "an apple", resolution: "2k" }, max_cost_usd: 0.1 });
  assert.match(post.headers["idempotency-key"], /^cli-/);
});

test("a failed generation exits 3; an API error exits 1 with its code and a hint; usage exits 2", async () => {
  const failed = await run(["get", "gen_cli12345"], { routes: { "GET /v1/generations/gen_cli12345": { body: { data: gen({ status: "failed", error: { code: "invalid_input", message: "Bad prompt." } }) } } } });
  assert.equal(failed.code, 3);
  assert.match(failed.out, /not charged/);
  const refused = await run(["generate", "m", "--prompt", "x", "--json"], { routes: { "POST /v1/generations": { status: 400, body: { error: { message: "This generation costs $3.0000, over max_price_usd.", code: "max_price_exceeded" } } } } });
  assert.equal(refused.code, 1);
  assert.deepEqual(JSON.parse(refused.out).error.code, "max_price_exceeded");
  assert.match(JSON.parse(refused.out).error.hint, /--max-price/);
  const usage = await run(["model"]);
  assert.equal(usage.code, 2);
  const unknown = await run(["frobnicate", "--json"]);
  assert.equal(JSON.parse(unknown.out).error.code, "usage");
});

test("models prints a table with from prices; the key goes along when there is one (a key limited to some models lists only those)", async () => {
  const routes = { "GET /v1/models": { body: { data: [{ id: "nano-banana-pro", kind: "image", maker: "Google", unit: "per_image", prices: { "1k": 0.04, "4k": 0.08 }, status: "operational" }] } } };
  const r = await run(["models", "--kind", "image"], { routes });
  assert.equal(r.code, 0);
  assert.match(r.out, /nano-banana-pro\s+image\s+Google\s+\$0\.04 per image\s+operational/);
  assert.equal(r.calls[0].search, "?kind=image");
  assert.equal(r.calls[0].headers.authorization, `Bearer ${KEY}`);
  // Without a key the catalogue is still public: nothing is refused, no key is sent.
  const anon = await run(["models"], { routes, e: env() });
  assert.equal(anon.code, 0);
  assert.equal(anon.calls[0].headers.authorization, undefined);
});
