// Systems: a whole video made for you, start to finish (/v1/system-runs). `vidlab systems` lists them (no key);
// `vidlab system run|list|get|wait|reply|approve|cancel` drives a run. A run stops and waits for you at its
// checkpoints (exit 5): reply or approve, then wait again. It never shows a price (what it cost is in Credits and the
// logs) and stops for money only when there is not enough credit. Nothing here prompts, and the key
// (VIDLAB_API_KEY or the saved login) is only ever sent as the Authorization header, never printed.

import path from "node:path";
import { UsageError } from "./args.mjs";
import { EXIT_NEEDS_INPUT, linkOf } from "./commands.mjs";

const ENDED = new Set(["succeeded", "failed", "cancelled"]);
const WAITS = new Set(["needs_input", "needs_approval"]);

const SYSTEM_USAGE = `Usage:
  vidlab system run <system> [prompt] [--prompt text] [--brief text] [--image url-or-file ...] [--input name=value ...]
                    [--checkpoints key|all|none] [--max-price usd] [--wait] [--out file]
  vidlab system list [--limit n]
  vidlab system get <run> [--wait] [--out file]
  vidlab system wait <run> [--timeout s] [--interval s] [--out file]
  vidlab system reply <run> <text> [--input name=value ...] [--wait]
  vidlab system approve <run> [--checkpoint id] [--all] [--wait]
  vidlab system cancel <run>`;

/** `vidlab systems`: the catalog (public, no key). */
export async function cmdSystems({ api, emit }) {
  const list = await api.listSystems();
  const data = list.data ?? [];
  emit(list, () => {
    const w0 = Math.max(2, ...data.map((s) => s.id.length));
    const w1 = Math.max(4, ...data.map((s) => s.name.length));
    const rows = data.map((s) => `${s.id.padEnd(w0)}  ${s.name.padEnd(w1)}  ${s.description ?? ""}`.trimEnd());
    const off = list.available === false ? "\n\nRunning systems is not switched on on this server yet." : "";
    return `${rows.join("\n")}\n\n${data.length} system${data.length === 1 ? "" : "s"}. Start one: vidlab system run <id> "what to make" --wait${off}`;
  });
  return 0;
}

/** --input name=value pairs, --brief, --image, --video, --audio and --aspect-ratio into the run's inputs (local files uploaded). */
async function inputsOf(flags, ctx) {
  const inputs = {};
  for (const p of flags.input ?? []) {
    const eq = p.indexOf("=");
    if (eq <= 0) throw new UsageError(`--input takes name=value (got "${p}").`);
    const k = p.slice(0, eq).trim();
    const v = p.slice(eq + 1);
    if (k === "images") (inputs.images ??= []).push(v);
    else inputs[k] = v;
  }
  if (flags.brief !== undefined) inputs.brief = flags.brief;
  if (flags["aspect-ratio"] !== undefined) inputs.aspect_ratio = flags["aspect-ratio"];
  if (flags.image?.length) inputs.images = [...(inputs.images ?? []), ...flags.image];
  if (flags.video !== undefined) inputs.video = flags.video;
  if (flags.audio !== undefined) inputs.audio = flags.audio;
  if (inputs.images) inputs.images = await Promise.all(inputs.images.map((v) => linkOf(v, ctx)));
  for (const k of ["video", "audio"]) if (inputs[k] !== undefined) inputs[k] = await linkOf(inputs[k], ctx);
  return inputs;
}

/** The exact command for what the run waits for (the API's next_action names its own URLs). */
function nextCommand(run) {
  const id = run.run_id;
  if (run.status === "succeeded" || run.status === "failed" || run.status === "cancelled") return null;
  // Paused with nothing asked (not enough credit, a step that could not run): going on picks up where it stopped.
  if (run.waiting_for === "answers" && !(run.questions ?? []).length && run.error) return `vidlab system approve ${id} --wait   (${run.error.code === "insufficient_credit" ? "after adding credit" : "to try again"})`;
  if (run.waiting_for === "answers") return `vidlab system reply ${id} "<your answers>" --wait`;
  if (run.waiting_for === "quote") return `vidlab system approve ${id} --wait   (the run reached its --max-price limit; this lets it go on)`;
  if (run.waiting_for === "checkpoint") {
    const cp = (run.checkpoints ?? []).filter((c) => c.status === "waiting").at(-1);
    return `vidlab system approve ${id}${cp ? ` --checkpoint ${cp.id}` : ""} --wait   (add --all to run the rest without stopping; or: vidlab system reply ${id} "<a change>" --wait)`;
  }
  return `vidlab system wait ${id}`;
}

export function showSystemRun(run) {
  const lines = [`${run.run_id}: ${run.status}${run.request?.system ? ` (${run.request.system})` : ""}${run.waiting_for ? `, waiting for ${run.waiting_for}` : ""}`];
  if (run.message) lines.push(`Run: ${run.message}`);
  for (const q of run.questions ?? []) lines.push(`Question ${q.id}: ${q.question ?? q.text ?? ""}${q.options?.length ? ` [${q.options.join(" | ")}]` : ""}`);
  const cp = run.waiting_for === "checkpoint" ? (run.checkpoints ?? []).filter((c) => c.status === "waiting").at(-1) : null;
  if (cp) {
    lines.push(`Checkpoint ${cp.id} (${cp.kind}): ${cp.title ?? ""}`);
    if (cp.text) lines.push(...String(cp.text).slice(0, 1200).split("\n").map((l) => `  ${l}`));
    for (const m of cp.media ?? []) lines.push(`  ${m.kind}: ${m.url}`);
  }
  if (run.status === "succeeded" && run.output?.text) lines.push(String(run.output.text));
  if (run.error) lines.push(`Error [${run.error.code}]: ${run.error.message}`);
  const next = nextCommand(run);
  if (next) lines.push(`Next: ${next}`);
  return lines.join("\n");
}

/** Polls until the run waits for the member, ends, or --timeout runs out (default 30 minutes, every 10 s). */
async function follow(run, { api, io, flags, json }) {
  const timeoutS = flags.timeout === undefined ? 1800 : Number(flags.timeout);
  const intervalS = flags.interval === undefined ? 10 : Number(flags.interval);
  if (!Number.isFinite(timeoutS) || timeoutS < 0) throw new UsageError("--timeout takes seconds, e.g. --timeout 600");
  if (!Number.isFinite(intervalS) || intervalS <= 0) throw new UsageError("--interval takes seconds, e.g. --interval 10");
  const end = Date.now() + timeoutS * 1000;
  while (!ENDED.has(run.status) && !WAITS.has(run.status) && Date.now() < end) {
    if (!json) io.stderr.write(".");
    await io.sleep(Math.max(250, intervalS * 1000));
    run = await api.getSystemRun(run.run_id);
  }
  if (!json) io.stderr.write("\n");
  return run;
}

const EXT = { video: "mp4", image: "png", audio: "mp3" };
function extOf(url, kind) {
  const m = /\.([a-z0-9]{2,5})(?:[?#]|$)/i.exec(new URL(url, "http://x").pathname);
  return m ? m[1].toLowerCase() : EXT[kind];
}

/** The finished files: --out as given (numbered when there are several), else <run id>[-n].<ext> here. */
export function systemOutputPaths(run, out, cwd) {
  const items = [...(run.output?.videos ?? []).map((o) => ["video", o]), ...(run.output?.images ?? []).map((o) => ["image", o]), ...(run.output?.audio ?? []).map((o) => ["audio", o])].filter(([, o]) => o?.url);
  return items.map(([kind, o], i) => {
    const ext = extOf(o.url, kind);
    const many = items.length > 1;
    if (!out) return { url: o.url, path: path.join(cwd, `${run.run_id}${many ? `-${i + 1}` : ""}.${ext}`) };
    const abs = path.resolve(cwd, out);
    if (!many) return { url: o.url, path: abs };
    const parsed = path.parse(abs);
    return { url: o.url, path: path.join(parsed.dir, `${parsed.name}-${i + 1}${parsed.ext || `.${ext}`}`) };
  });
}

async function finish(run, ctx, { asked, waited } = {}) {
  const { api, io, flags, emit } = ctx;
  const files = [];
  if (run.status === "succeeded" && flags.download !== false && (waited || flags.out)) {
    for (const d of systemOutputPaths(run, flags.out, io.cwd)) files.push({ path: d.path, bytes: await api.download(d.url, d.path, { writeFile: io.writeFile }) });
  }
  emit({ ...run, ...(files.length ? { files } : {}) }, () => {
    const lines = [showSystemRun(run)];
    for (const f of files) lines.push(`Saved ${f.path} (${f.bytes.toLocaleString("en-US")} bytes)`);
    if (run.status === "succeeded" && !files.length) for (const d of systemOutputPaths(run, null, io.cwd)) lines.push(d.url);
    return lines.join("\n");
  });
  // Cancelled on request: done (0). Failed, or closed on its own: 3. Waiting for you: 5. Still working after a wait: 4.
  if (run.status === "cancelled" && asked === "cancel") return 0;
  if (run.status === "failed" || run.status === "cancelled") return 3;
  if (WAITS.has(run.status)) return EXIT_NEEDS_INPUT;
  if (!ENDED.has(run.status) && waited) return 4;
  return 0;
}

/** `vidlab system <sub>`. */
export async function cmdSystem(ctx) {
  const { rest, flags, api, json, note } = ctx;
  const [sub, ...args] = rest;
  const runId = () => {
    if (!args[0]) throw new UsageError(SYSTEM_USAGE);
    return args[0];
  };
  switch (sub) {
    case "run":
    case "start": {
      const system = args[0];
      const prompt = (flags.prompt ?? args.slice(1).join(" ")).trim();
      if (!system || !prompt) throw new UsageError(`Name a system and say what to make, e.g. vidlab system run drama-ad "A Drama Ad for my coffee brand" --wait (systems: vidlab systems)\n${SYSTEM_USAGE}`);
      const body = { system, prompt };
      for (const [flag, field] of [["approval", "approval"], ["checkpoints", "checkpoints"], ["effort", "effort"], ["media", "media"], ["brand", "brand_id"]]) if (flags[flag] !== undefined) body[field] = flags[flag];
      if (flags["max-price"] !== undefined) {
        const max = Number(flags["max-price"]);
        if (!Number.isFinite(max) || max < 0) throw new UsageError("--max-price takes US dollars, e.g. --max-price 20");
        body.max_price_usd = max;
      }
      const inputs = await inputsOf(flags, ctx);
      if (Object.keys(inputs).length) body.inputs = inputs;
      let run = await api.startSystemRun(body, flags["idempotency-key"]);
      if (!json) note(`Started ${run.run_id} (${system}).`);
      if (flags.wait) run = await follow(run, ctx);
      return finish(run, ctx, { waited: !!flags.wait });
    }
    case "list": {
      const limit = flags.limit === undefined ? undefined : Number(flags.limit);
      if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 100)) throw new UsageError("--limit takes 1 to 100.");
      const runs = await api.listSystemRuns(limit);
      ctx.emit({ object: "list", data: runs }, () =>
        runs.length ? runs.map((r) => `${r.run_id}  ${r.status.padEnd(14)}  ${(r.request?.system ?? "").padEnd(20)}  ${r.created_at?.slice(0, 16).replace("T", " ") ?? ""}`).join("\n") : "No system runs yet. Start one: vidlab system run <system> \"what to make\"",
      );
      return 0;
    }
    case "get":
    case "wait": {
      let run = await api.getSystemRun(runId());
      const waited = sub === "wait" || !!flags.wait;
      if (waited) run = await follow(run, ctx);
      return finish(run, ctx, { waited });
    }
    case "reply": {
      const id = runId();
      const text = (flags.text ?? args.slice(1).join(" ")).trim();
      if (!text) throw new UsageError('Say what to reply, e.g. vidlab system reply <run> "The bag is blue; keep it 9:16."');
      const inputs = await inputsOf(flags, ctx);
      let run = await api.replySystemRun(id, text, inputs);
      if (flags.wait) run = await follow(run, ctx);
      return finish(run, ctx, { waited: !!flags.wait });
    }
    case "approve": {
      // --all: yes to this stop and to every one after it (the API's "Approve and run all"). --max-price with it is an
      // optional limit on the run's media; the balance is the limit without it.
      let rest;
      if (flags.all) {
        const max = flags["max-price"] === undefined ? undefined : Number(flags["max-price"]);
        if (max !== undefined && (!Number.isFinite(max) || max <= 0)) throw new UsageError("--max-price takes US dollars, e.g. --all --max-price 20 (or leave it out)");
        rest = max === undefined ? {} : { maxPriceUsd: max };
      } else if (flags["max-price"] !== undefined) throw new UsageError("--max-price goes with --all here: vidlab system approve <run> --all [--max-price 20]");
      let run = await api.approveSystemRun(runId(), flags.checkpoint, rest);
      if (flags.wait) run = await follow(run, ctx);
      return finish(run, ctx, { waited: !!flags.wait });
    }
    case "cancel":
      return finish(await api.cancelSystemRun(runId()), ctx, { asked: "cancel" });
    default:
      throw new UsageError(sub ? `Unknown: vidlab system ${sub}.\n${SYSTEM_USAGE}` : SYSTEM_USAGE);
  }
}
