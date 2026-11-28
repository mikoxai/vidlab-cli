import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { main } from "../lib/main.mjs";

// `vidlab systems` and `vidlab system ...` against a fake /v1/system-runs.

const KEY = "vidlab_sk_test_cli_systems_0000000";
const BASE = "http://localhost:5999";
const RUN = "srun_0123456789abcdef0123456789abcdef";

function sink() {
  let text = "";
  return { write: (s) => ((text += s), true), get text() { return text; } };
}

/** Routes by "METHOD path"; an answer is {status, body} or a function of the call number. Records every call. */
function fakeFetch(routes) {
  const calls = [];
  const f = async (url, init = {}) => {
    const u = new URL(url);
    calls.push({ method: init.method ?? "GET", path: u.pathname, search: u.search, headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined });
    const r = routes[`${init.method ?? "GET"} ${u.pathname}`];
    const out = typeof r === "function" ? r(calls.length) : r;
    if (!out) return new Response(JSON.stringify({ error: { message: "nope", code: "not_found" } }), { status: 404 });
    if (out.bytes) return new Response(out.bytes, { status: 200 });
    return new Response(JSON.stringify(out.body), { status: out.status ?? 200, headers: { "content-type": "application/json" } });
  };
  return { f, calls };
}

const env = (extra = {}) => ({ XDG_CONFIG_HOME: mkdtempSync(path.join(tmpdir(), "vidlab-cli-")), VIDLAB_NO_KEYCHAIN: "1", ...extra });

async function run(argv, { routes = {}, e = env({ VIDLAB_API_KEY: KEY }) } = {}) {
  const stdout = sink();
  const stderr = sink();
  const { f, calls } = fakeFetch(routes);
  const files = {};
  const cwd = mkdtempSync(path.join(tmpdir(), "vidlab-out-"));
  const code = await main([...argv, "--base-url", BASE], { stdout, stderr, env: e, fetch: f, cwd, sleep: async () => {}, writeFile: async (p, b) => (files[p] = b) });
  // The key goes only in the Authorization header: never on stdout or stderr.
  assert.ok(!stdout.text.includes(KEY) && !stderr.text.includes(KEY), "the key was printed");
  return { code, out: stdout.text, err: stderr.text, calls, files, cwd };
}

const srun = (over = {}) => ({ object: "system_run", run_id: RUN, status: "running", waiting_for: null, request: { system: "drama-ad", prompt: "x" }, message: "On it.", questions: [], quote_usd: null, checkpoints: [], output: null, price: { run_usd: null, media_usd: null, held_usd: null }, error: null, next_action: "Read the run again in about 10 seconds.", created_at: "2026-11-06T10:00:00Z", ...over });

test("systems: the catalog, with no key at all", async () => {
  const r = await run(["systems"], { e: env(), routes: { "GET /v1/system-runs/catalog": { body: { object: "list", available: true, data: [{ object: "system", id: "drama-ad", name: "Drama Ad", description: "An acted family drama.", kind: "video", thumbnail_url: null }] } } } });
  assert.equal(r.code, 0);
  assert.equal(r.calls[0].headers.authorization, undefined);
  assert.match(r.out, /drama-ad\s+Drama Ad\s+An acted family drama\./);
  assert.match(r.out, /vidlab system run <id>/);
});

test("system run: system, prompt and brief go in one start with an Idempotency-Key; --wait stops at the checkpoint (exit 5), and no price is printed", async () => {
  const r = await run(["system", "run", "drama-ad", "A Drama Ad for my coffee", "--brief", "warm kitchen", "--image", "https://x.test/bag.png", "--aspect-ratio", "9:16", "--wait"], {
    routes: {
      "POST /v1/system-runs": { status: 202, body: srun() },
      [`GET /v1/system-runs/${RUN}`]: (n) => ({ body: n < 3 ? srun() : srun({ status: "needs_approval", waiting_for: "checkpoint", quote_usd: 4.1, price: { run_usd: 0.4, media_usd: 4.1, held_usd: 0.5 }, checkpoints: [{ id: "cp_1", kind: "script", title: "The script", text: "A mother wakes.", media: [], status: "waiting" }] }) }),
    },
  });
  assert.equal(r.code, 5);
  const start = r.calls[0];
  assert.equal(start.headers.authorization, `Bearer ${KEY}`);
  assert.match(start.headers["idempotency-key"], /^cli-/);
  assert.deepEqual(start.body, { system: "drama-ad", prompt: "A Drama Ad for my coffee", inputs: { brief: "warm kitchen", aspect_ratio: "9:16", images: ["https://x.test/bag.png"] } });
  assert.match(r.out, /needs_approval \(drama-ad\), waiting for checkpoint/);
  // Owner 2026-11-14: a run shows no price, even one an older server still sends.
  assert.doesNotMatch(r.out, /\$|Quote|Price/);
  assert.match(r.out, new RegExp(`Next: vidlab system approve ${RUN} --checkpoint cp_1 --wait   \\(add --all to run the rest`));
});

test("system run --json: the run as the API sent it; --max-price is an optional limit; no prompt is a usage error", async () => {
  const r = await run(["system", "run", "drama-ad", "--prompt", "A Drama Ad", "--approval", "auto", "--max-price", "20", "--checkpoints", "none", "--json"], { routes: { "POST /v1/system-runs": { status: 202, body: srun() } } });
  assert.equal(r.code, 0);
  assert.deepEqual(r.calls[0].body, { system: "drama-ad", prompt: "A Drama Ad", approval: "auto", checkpoints: "none", max_price_usd: 20 });
  assert.equal(JSON.parse(r.out).run_id, RUN);
  const plain = await run(["system", "run", "drama-ad", "x y z", "--checkpoints", "none", "--json"], { routes: { "POST /v1/system-runs": { status: 202, body: srun() } } });
  assert.deepEqual(plain.calls[0].body, { system: "drama-ad", prompt: "x y z", checkpoints: "none" });
  assert.equal((await run(["system", "run", "drama-ad"])).code, 2);
  assert.equal((await run(["system", "run"])).code, 2);
});

test("system wait: polls to the end and downloads the finished video; a failed run is exit 3", async () => {
  const done = srun({ status: "succeeded", output: { videos: [{ url: "https://cdn.test/out/final.mp4" }], text: null, media_cost_usd: 1.07 }, price: { run_usd: 0.4, media_usd: 1.07, held_usd: 0 } });
  const r = await run(["system", "wait", RUN], { routes: { [`GET /v1/system-runs/${RUN}`]: (n) => ({ body: n < 2 ? srun() : done }), "GET /out/final.mp4": { bytes: new Uint8Array([1, 2, 3]) } } });
  assert.equal(r.code, 0);
  assert.deepEqual(Object.keys(r.files), [path.join(r.cwd, `${RUN}.mp4`)]);
  assert.match(r.out, /Saved .*\.mp4 \(3 bytes\)/);
  const f = await run(["system", "get", RUN], { routes: { [`GET /v1/system-runs/${RUN}`]: { body: srun({ status: "failed", error: { code: "run_failed", message: "It could not be finished." } }) } } });
  assert.equal(f.code, 3);
  assert.match(f.out, /Error \[run_failed\]/);
});

test("a run short of credit: the calm line, no amounts, and the command that goes on", async () => {
  const waits = srun({ status: "needs_input", waiting_for: "answers", message: "You don't have enough credit to make this video. Add credit and continue.", error: { code: "insufficient_credit", message: "You don't have enough credit to make this video. Add credit and continue." } });
  const r = await run(["system", "get", RUN], { routes: { [`GET /v1/system-runs/${RUN}`]: { body: waits } } });
  assert.equal(r.code, 5);
  assert.match(r.out, /You don't have enough credit to make this video\. Add credit and continue\./);
  assert.doesNotMatch(r.out, /\$\d/);
  assert.match(r.out, new RegExp(`Next: vidlab system approve ${RUN} --wait   \\(after adding credit\\)`));
});

test("system reply, approve (with a checkpoint), cancel and list send what the API takes", async () => {
  const routes = {
    [`POST /v1/system-runs/${RUN}/messages`]: { body: srun() },
    [`POST /v1/system-runs/${RUN}/approve`]: { body: srun() },
    [`POST /v1/system-runs/${RUN}/cancel`]: { body: srun({ status: "cancelled", ended_at: "2026-11-06T10:05:00Z" }) },
    "GET /v1/system-runs": { body: { object: "list", data: [srun()] } },
  };
  const reply = await run(["system", "reply", RUN, "Warmer", "light,", "please."], { routes });
  assert.equal(reply.code, 0);
  assert.deepEqual(reply.calls[0].body, { text: "Warmer light, please." });
  const approve = await run(["system", "approve", RUN, "--checkpoint", "cp_1"], { routes });
  assert.deepEqual(approve.calls[0].body, { checkpoint_id: "cp_1" });
  assert.deepEqual((await run(["system", "approve", RUN], { routes })).calls[0].body, {});
  // Yes, and run the rest: one approval for the whole run; a limit on its media is optional.
  assert.deepEqual((await run(["system", "approve", RUN, "--all", "--max-price", "20"], { routes })).calls[0].body, { run_rest: true, max_price_usd: 20 });
  assert.deepEqual((await run(["system", "approve", RUN, "--checkpoint", "cp_2", "--all", "--max-price=7.5"], { routes })).calls[0].body, { checkpoint_id: "cp_2", run_rest: true, max_price_usd: 7.5 });
  assert.deepEqual((await run(["system", "approve", RUN, "--all"], { routes })).calls[0].body, { run_rest: true });
  assert.notEqual((await run(["system", "approve", RUN, "--all", "--max-price", "0"], { routes })).code, 0);
  assert.notEqual((await run(["system", "approve", RUN, "--max-price", "5"], { routes })).code, 0);
  const cancel = await run(["system", "cancel", RUN], { routes });
  assert.equal(cancel.code, 0);
  assert.equal(cancel.calls[0].path, `/v1/system-runs/${RUN}/cancel`);
  const list = await run(["system", "list", "--limit", "2"], { routes });
  assert.equal(list.calls[0].search, "?limit=2");
  assert.match(list.out, new RegExp(`${RUN}\\s+running`));
  assert.equal((await run(["system", "list", "--limit", "0"], { routes })).code, 2);
  assert.equal((await run(["system", "reply", RUN], { routes })).code, 2);
});

test("a busy run: our 409 and a hint, not retried; no key: the fix, before any call", async () => {
  const busy = await run(["system", "reply", RUN, "hi"], { routes: { [`POST /v1/system-runs/${RUN}/messages`]: { status: 409, body: { error: { code: "system_run_busy", message: "The run is busy with a step; try again in a moment." } } } } });
  assert.equal(busy.code, 1);
  assert.equal(busy.calls.length, 1);
  assert.match(busy.err, /Error \[system_run_busy\]: The run is busy with a step/);
  assert.match(busy.err, /vidlab system wait <run>/);
  const none = await run(["system", "get", RUN], { e: env() });
  assert.equal(none.code, 1);
  assert.equal(none.calls.length, 0);
  assert.match(none.err, /missing_api_key/);
});
