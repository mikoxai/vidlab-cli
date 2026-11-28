// The commands beyond the models API's own: upload, the formats (our ad formats, with their question loop), setup and
// skill. Each takes one context object from main.mjs: { rest, flags, api, io, json, emit, note, baseUrl, creds }.

import { readFile as fsReadFile, stat as fsStat } from "node:fs/promises";
import path from "node:path";
import { UsageError } from "./args.mjs";
import { ApiError } from "./client.mjs";
import { CLIENT_IDS, connectClient, detectClients, installSkill, mcpUrlOf, skillDirOf } from "./setup.mjs";

export const EXIT_NEEDS_INPUT = 5;
const MIME = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".ogg": "audio/ogg" };
const MAX_UPLOAD = 200 * 1024 * 1024;
const FILE_FIELDS = ["end_image", "video", "audio"];

export const isUrl = (v) => /^https?:\/\//i.test(String(v));
const money = (usd) => (usd < 0.01 && usd > 0 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(usd < 1 ? 3 : 2).replace(/(\.\d\d)0$/, "$1")}`);

/** Uploads one local file; returns the upload ({ url, mime, bytes, kind, expires_at }). */
export async function uploadFile(file, { api, io, note }) {
  const abs = path.resolve(io.cwd, file);
  let st;
  try {
    st = await (io.stat ?? fsStat)(abs);
  } catch {
    throw new UsageError(`"${file}" is not a link (https://...) and no such file exists.`);
  }
  if (!st.isFile()) throw new UsageError(`"${file}" is not a file.`);
  if (st.size > MAX_UPLOAD) throw new UsageError(`"${file}" is over 200 MB. Send a smaller file, or its public link.`);
  const bytes = await (io.readFile ?? fsReadFile)(abs);
  let up;
  try {
    up = await api.upload(bytes, { contentType: MIME[path.extname(abs).toLowerCase()] ?? "application/octet-stream", fileName: path.basename(abs) });
  } catch (err) {
    if (err?.status === 404 || err?.status === 405) throw new UsageError(`This server does not take uploads yet. Send "${file}" as a public https link instead.`);
    throw err;
  }
  note?.(`Uploaded ${path.basename(abs)} (${bytes.length.toLocaleString("en-US")} bytes).`);
  return up;
}

/** A value that is a link stays; a local file path is uploaded and becomes its link. */
export async function linkOf(value, ctx) {
  return isUrl(value) ? value : (await uploadFile(value, ctx)).url;
}

/** The input with every local file replaced by an uploaded link (images, end_image, video, audio). */
export async function resolveFiles(input, ctx) {
  const out = { ...input };
  if (out.images) out.images = await Promise.all(out.images.map((v) => linkOf(v, ctx)));
  for (const k of FILE_FIELDS) if (out[k] !== undefined) out[k] = await linkOf(out[k], ctx);
  return out;
}

export async function cmdUpload({ rest, api, io, emit, note }) {
  if (!rest.length) throw new UsageError("Usage: vidlab upload <file> [file ...]");
  const ups = [];
  for (const f of rest) ups.push({ file: f, ...(await uploadFile(f, { api, io, note })) });
  emit(ups.length === 1 ? ups[0] : ups, () => ups.map((u) => u.url).join("\n"));
  return 0;
}

/* ------------------------------------------------------------------------------------------------ formats */

async function askLine(io, prompt) {
  if (io.ask) return io.ask(prompt);
  const { createInterface } = await import("node:readline/promises");
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return (await rl.question(prompt)).trim();
  } finally {
    rl.close();
  }
}

const pairs = (list, what) =>
  Object.fromEntries(
    (list ?? []).map((p) => {
      const eq = p.indexOf("=");
      if (eq <= 0) throw new UsageError(`${what} takes name=value (got "${p}").`);
      return [p.slice(0, eq).trim(), p.slice(eq + 1)];
    }),
  );

export async function cmdFormats({ api, emit }) {
  const list = await api.listFormats();
  emit(list, () => {
    // No set or "from" price: each run is quoted for its own inputs before anything is spent.
    const rows = list.map((f) => [f.id, f.name, `${f.minutes ?? "?"} min`, "quoted per run"]);
    const w = [0, 1, 2].map((i) => Math.max(...rows.map((r) => String(r[i]).length)));
    return `${rows.map((r) => `${String(r[0]).padEnd(w[0])}  ${String(r[1]).padEnd(w[1])}  ${String(r[2]).padEnd(w[2])}  ${r[3]}`).join("\n")}\n\nDetails: vidlab format <id>. Start one: vidlab format run <id> --input brief="..."`;
  });
  return 0;
}

function showRun(run) {
  const lines = [`${run.run_id}: ${run.status} (${run.format?.name ?? run.format?.id ?? ""})`];
  const p = run.price ?? {};
  if (p.quoted_usd != null) lines.push(`Price: ${money(p.quoted_usd)} quoted${p.charged_usd != null ? `, ${money(p.charged_usd)} charged` : ""}.`);
  if (run.progress?.stage) lines.push(`Stage: ${run.progress.stage} (${run.progress.done}/${run.progress.total})`);
  for (const q of run.questions ?? []) lines.push(`Question ${q.id}: ${q.text}${q.options ? ` [${q.options.join(" | ")}]` : ""}`);
  if (run.error) lines.push(`Error: ${typeof run.error === "string" ? run.error : (run.error.message ?? JSON.stringify(run.error))}`);
  return lines.join("\n");
}

const ENDED = new Set(["succeeded", "failed", "cancelled"]);

async function follow(run, { api, io, flags, json }) {
  const timeoutS = flags.timeout === undefined ? 1800 : Number(flags.timeout);
  const end = Date.now() + timeoutS * 1000;
  const intervalMs = Math.max(250, Number(flags.interval ?? 10) * 1000);
  while (!ENDED.has(run.status) && run.status !== "needs_input" && Date.now() < end) {
    if (!json) io.stderr.write(".");
    await io.sleep(intervalMs);
    run = await api.getFormatRun(run.run_id);
  }
  if (!json) io.stderr.write("\n");
  return run;
}

async function finish(run, ctx, { asked } = {}) {
  const { api, io, flags, emit } = ctx;
  const files = [];
  const videos = run.output?.videos ?? [];
  if (run.status === "succeeded" && flags.download !== false && (flags.wait || flags.out)) {
    const stem = flags.out ? path.resolve(io.cwd, flags.out) : path.join(io.cwd, run.run_id);
    for (let i = 0; i < videos.length; i++) {
      const parsed = path.parse(stem);
      const dest = videos.length === 1 && flags.out ? stem : path.join(parsed.dir, `${parsed.name}${videos.length > 1 ? `-${i + 1}` : ""}${flags.out && parsed.ext ? parsed.ext : ".mp4"}`);
      files.push({ path: dest, bytes: await api.download(videos[i].url, dest, { writeFile: io.writeFile }) });
    }
  }
  emit({ ...run, ...(files.length ? { files } : {}) }, () => {
    const lines = [showRun(run)];
    for (const f of files) lines.push(`Saved ${f.path} (${f.bytes.toLocaleString("en-US")} bytes)`);
    if (run.status === "succeeded" && !files.length) for (const v of videos) lines.push(v.url);
    if (run.status === "queued" || run.status === "running") lines.push(`Check again: vidlab format get ${run.run_id} --wait`);
    return lines.join("\n");
  });
  // A run the caller stopped (format cancel) ended as asked: 0. One that failed or was closed on its own: 3.
  if (run.status === "cancelled" && asked === "cancel") return 0;
  if (run.status === "failed" || run.status === "cancelled") return 3;
  if (run.status === "needs_input") return EXIT_NEEDS_INPUT;
  if (!ENDED.has(run.status) && flags.wait) return 4;
  return 0;
}

/** Walks the questions at a terminal: the answers a person types, the price as a yes or no. */
async function askThrough(run, { api, io, note }) {
  while (run.status === "needs_input" && (run.questions ?? []).length) {
    const answers = {};
    for (const q of run.questions) {
      if (q.id === "confirm_price") {
        const yes = (await askLine(io, `${q.text} [y/N] `)).toLowerCase();
        answers.confirm_price = yes === "y" || yes === "yes" ? "approve" : "cancel";
      } else {
        const hint = q.options ? ` (${q.options.join(" / ")})` : "";
        answers[q.id] = await askLine(io, `${q.text}${hint} `);
      }
    }
    run = await api.answerFormatRun(run.run_id, answers);
    note(`Sent ${Object.keys(answers).length} answer${Object.keys(answers).length === 1 ? "" : "s"}.`);
  }
  return run;
}

export async function cmdFormat(ctx) {
  const { rest, flags, api, io, json, note } = ctx;
  const [sub, ...args] = rest;
  if (!sub) throw new UsageError("Usage: vidlab format <id> | run <id> | answer <run> | get <run> | cancel <run>");
  if (sub === "run") {
    if (!args[0]) throw new UsageError('Usage: vidlab format run <format id> [--input name=value ...] [--max-price usd] [--wait] [--out file]');
    const def = await api.getFormat(args[0]);
    const types = Object.fromEntries((def.inputs ?? []).map((i) => [i.name, i.type]));
    const inputs = pairs(flags.input, "--input");
    for (const [k, v] of Object.entries(inputs)) if (["image", "video", "audio"].includes(types[k])) inputs[k] = await linkOf(v, { api, io, note });
    const body = { inputs };
    if (flags["max-price"] !== undefined) {
      const max = Number(flags["max-price"]);
      if (!Number.isFinite(max) || max < 0) throw new UsageError("--max-price takes US dollars, e.g. --max-price 8");
      body.max_price_usd = max;
    }
    let run = await api.startFormatRun(args[0], body, flags["idempotency-key"]);
    if (!json) note(`Started ${run.run_id} (${run.format?.name ?? args[0]}).`);
    if (run.status === "needs_input" && !json && io.interactive !== false && (io.stdinIsTTY ?? process.stdin.isTTY)) run = await askThrough(run, ctx);
    if (flags.wait && !ENDED.has(run.status) && run.status !== "needs_input") run = await follow(run, ctx);
    if (run.status === "needs_input" && !json) note(`It needs answers. Answer: vidlab format answer ${run.run_id} ${(run.questions ?? []).map((q) => (q.id === "confirm_price" ? "confirm_price=approve" : `${q.id}="..."`)).join(" ")}${flags.wait ? " --wait" : ""}`);
    return finish(run, ctx);
  }
  if (sub === "answer") {
    if (!args[0] || args.length < 2) throw new UsageError('Usage: vidlab format answer <run id> name=value [name=value ...] [--wait] [--out file]');
    let run = await api.answerFormatRun(args[0], pairs(args.slice(1), "an answer"));
    if (flags.wait && !ENDED.has(run.status) && run.status !== "needs_input") run = await follow(run, ctx);
    return finish(run, ctx);
  }
  if (sub === "get" || sub === "cancel") {
    if (!args[0]) throw new UsageError(`Usage: vidlab format ${sub} <run id>${sub === "get" ? " [--wait] [--out file]" : ""}`);
    let run = sub === "get" ? await api.getFormatRun(args[0]) : await api.cancelFormatRun(args[0]);
    if (sub === "get" && flags.wait && !ENDED.has(run.status) && run.status !== "needs_input") run = await follow(run, ctx);
    return finish(run, ctx, { asked: sub });
  }
  // vidlab format <id>: one format, its inputs.
  const f = await api.getFormat(sub);
  ctx.emit(f, () =>
    [
      `${f.name} (${f.id}): ${f.description ?? ""}`,
      f.price?.note ? f.price.note : null,
      "",
      "Inputs:",
      ...(f.inputs ?? []).map((i) => `  ${i.name.padEnd(20)} ${i.type}${i.required ? ", required" : ""}${i.options ? `: ${i.options.join(" | ")}` : ""}${i.description ? `  ${i.description}` : ""}`),
      "",
      `Start: vidlab format run ${f.id} --input name=value`,
    ]
      .filter((l) => l !== null)
      .join("\n"),
  );
  return 0;
}

/* ------------------------------------------------------------------------------------------------ setup, skill */

const chosenClients = (flag, detected) => {
  if (!flag || flag === "all") return flag === "all" ? [...CLIENT_IDS] : detected;
  const list = flag.split(",").map((c) => c.trim());
  const bad = list.filter((c) => !CLIENT_IDS.includes(c));
  if (bad.length) throw new UsageError(`Unknown client "${bad[0]}". Clients: ${CLIENT_IDS.join(", ")}, all.`);
  return list;
};

/**
 * `vidlab setup`. VidLab's MCP is not open to members yet (the server's VIDLAB_API_MCP_PUBLIC, owner 2026-11-03): agents
 * call the API with a key and the VidLab skill. So by default setup loads the skill into the agents found here (Claude
 * Code, Codex) and checks VIDLAB_API_KEY with one free call. `--mcp` (not in the help) also adds VidLab's MCP server to
 * Claude Code, Claude desktop, Cursor and Codex, but only when the server says its MCP is open: its MCP docs page
 * (/vidlab-api/docs/mcp.md) is served only while VIDLAB_API_MCP_PUBLIC is on. Otherwise it stops before writing anything.
 */
export async function cmdSetup({ flags, io, emit, note, baseUrl }) {
  const home = io.home;
  const dry = !!flags["dry-run"];
  const withMcp = flags.mcp === true;
  const envKey = io.env.VIDLAB_API_KEY?.trim() || "";
  const auth = flags.auth ?? (envKey ? "key" : "oauth");
  if (!["key", "oauth"].includes(auth)) throw new UsageError("--auth is key or oauth.");
  if (flags.auth !== undefined && !withMcp) throw new UsageError("--auth is for --mcp: without it, setup only loads the skill and checks VIDLAB_API_KEY.");
  if (withMcp && auth === "key" && !envKey && !dry) note("VIDLAB_API_KEY is not set in this shell. The config will read it when the client starts, so set it in your shell profile first.");
  if (withMcp && !(await mcpOpenAt(baseUrl, io.fetch))) {
    throw new ApiError(`VidLab's MCP is not open on ${baseUrl}. Run \`vidlab setup\` without --mcp: your agent uses the API with your key and the VidLab skill.`, { code: "mcp_not_open" });
  }
  const detected = detectClients({ home, env: io.env });
  const clients = chosenClients(flags.client, detected);
  const results = [];
  if (withMcp) for (const c of clients) results.push(connectClient(c, { baseUrl, keyMode: auth === "key", dry, home, env: io.env, run: io.run }));
  const skills = flags.skill !== false ? await installSkill({ clients, baseUrl, dry, home, env: io.env, fetch: io.fetch }) : [];
  const key = dry ? { status: "skipped" } : await checkKey(envKey, baseUrl, io.fetch);
  const keysPage = `${baseUrl}/vidlab-api/api-keys`;
  const ok = results.every((r) => r.status !== "failed") && skills.every((r) => r.status !== "failed");
  const report = {
    ok,
    base_url: baseUrl,
    mode: withMcp ? "mcp" : "api",
    ...(withMcp ? { mcp_url: mcpUrlOf(baseUrl), auth, clients: results } : {}),
    detected,
    skill: skills,
    key,
    ...(clients.length ? {} : { note: withMcp ? "No supported client found on this computer. Use --client claude-code|claude-desktop|cursor|codex, or see the docs for the URL." : "No Claude Code or Codex found on this computer. Name one with --client, or use: vidlab skill install --dir <folder>" }),
  };
  emit(report, () => {
    const lines = [];
    if (!clients.length) lines.push(withMcp ? `No Claude Code, Claude desktop, Cursor or Codex found here. Name one with --client, or add this URL to your client:\n  ${mcpUrlOf(baseUrl)}` : "No Claude Code or Codex found here. Name one with --client, or save the skill where your agent reads skills: vidlab skill install --dir <folder>");
    for (const r of results) lines.push(`${r.status === "failed" ? "x" : "+"} ${r.label}: ${r.status}${r.how ? ` (${r.how})` : ""}${r.next ? `\n    ${r.next}` : ""}`);
    for (const s of skills) lines.push(`${s.status === "failed" ? "x" : "+"} Skill${s.client ? ` for ${s.client}` : ""}: ${s.status} (${s.how})`);
    if (clients.length && !skills.length && flags.skill !== false) lines.push("Skill: no client here reads skills (Claude Code and Codex do). Use: vidlab skill install --dir <folder>");
    if (key.status === "ok") lines.push(`+ VIDLAB_API_KEY works: ${money(key.available_usd)} available.`);
    else if (key.status === "missing") lines.push(`! VIDLAB_API_KEY is not set. Create a key at ${keysPage}, then add this to your shell profile (~/.zshrc or ~/.bashrc) and open a new terminal:\n    export VIDLAB_API_KEY="vidlab_sk_your_key_here"`);
    else if (key.status === "refused") lines.push(`x VIDLAB_API_KEY was refused (${key.code}). Create a new key at ${keysPage}.`);
    else if (key.status === "unreachable") lines.push(`! Could not reach ${baseUrl} to check VIDLAB_API_KEY.`);
    lines.push("");
    if (withMcp) lines.push(auth === "key" ? "Clients read your key from VIDLAB_API_KEY. It is not written to any config." : "Clients sign in with your browser. No key is stored in any config.");
    else lines.push("Your agent calls the VidLab API with the key in VIDLAB_API_KEY. Start it from a terminal where the variable is set. The key is not written anywhere.");
    lines.push("Check: ask your agent to list three VidLab video models and the price of a 5 second clip.");
    return lines.join("\n");
  });
  return ok && key.status !== "refused" ? 0 : 1;
}

/** Whether the server's MCP is open: its MCP docs page answers only then. A network failure counts as closed. */
async function mcpOpenAt(baseUrl, f = globalThis.fetch) {
  try {
    const res = await f(`${baseUrl}/vidlab-api/docs/mcp.md`, { headers: { accept: "text/markdown" }, signal: AbortSignal.timeout(10_000) });
    return res.ok;
  } catch {
    return false;
  }
}

/** One free call with VIDLAB_API_KEY (GET /v1/balance): does the key work here? The key is never printed or kept. */
async function checkKey(key, baseUrl, f = globalThis.fetch) {
  if (!key) return { status: "missing" };
  try {
    const res = await f(`${baseUrl}/v1/balance`, { headers: { authorization: `Bearer ${key}`, accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
    const body = await res.json().catch(() => ({}));
    if (res.ok) return { status: "ok", available_usd: Number(body?.data?.available_usd ?? 0) };
    return { status: "refused", code: body?.error?.code ?? `http_${res.status}` };
  } catch {
    return { status: "unreachable" };
  }
}

export async function cmdSkill({ rest, flags, io, emit, baseUrl }) {
  const [sub] = rest;
  if (sub !== "install" && sub !== "print") throw new UsageError("Usage: vidlab skill install [--client claude-code|codex|all] [--dir folder] | vidlab skill print");
  if (sub === "print") {
    const { fetchSkill } = await import("./setup.mjs");
    const s = await fetchSkill(baseUrl, { fetch: io.fetch });
    if (!s) throw new Error("The skill could not be fetched.");
    emit({ from: s.from, text: s.text }, () => s.text);
    return 0;
  }
  const clients = flags.dir ? [] : chosenClients(flags.client === undefined ? "claude-code,codex" : flags.client, []);
  const results = await installSkill({ clients, dir: flags.dir, baseUrl, dry: !!flags["dry-run"], home: io.home, env: io.env, fetch: io.fetch });
  emit({ ok: results.every((r) => r.status !== "failed"), skill: results }, () => results.map((s) => `${s.status === "failed" ? "x" : "+"} ${s.client ? `${s.client}: ` : ""}${s.status} (${s.how})`).join("\n"));
  return results.every((r) => r.status !== "failed") ? 0 : 1;
}

export { skillDirOf };
