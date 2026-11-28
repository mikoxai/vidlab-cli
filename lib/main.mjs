// `vidlab`: the VidLab API from a shell. Every command takes --json (one JSON document on stdout, errors included) for
// agents and scripts, and --base-url (default https://vidlab.ai). Exit codes: 0 done, 1 API or network error,
// 2 usage error, 3 the generation failed (nothing charged), 4 still running when --wait ran out of time, 5 a format run
// is waiting for answers, or a system run waits for you (a reply, or a yes to a quote or a checkpoint).

import { spawnSync } from "node:child_process";
import { writeFile as fsWriteFile } from "node:fs/promises";
import { homedir, platform } from "node:os";
import path from "node:path";
import { coerce, parseArgs, UsageError } from "./args.mjs";
import { ApiError, createClient } from "./client.mjs";
import { cmdFormat, cmdFormats, cmdSetup, cmdSkill, cmdUpload, resolveFiles } from "./commands.mjs";
import { cmdSystem, cmdSystems } from "./systems.mjs";
import { baseUrlOf, deleteKey, KEY_PATTERN, loadKey, saveKey } from "./credentials.mjs";
import { VERSION } from "./version.mjs";

const EXIT = { ok: 0, error: 1, usage: 2, failed: 3, timeout: 4 };

const HELP = `vidlab ${VERSION}: one key for every top image, video and audio model. Pay only for successful runs.

Usage: vidlab <command> [options]

Commands
  setup [--client c] [--dry-run]  Load the VidLab skill into Claude Code and Codex and check your key
  login                         Save your API key (VIDLAB_API_KEY if set, else the keys page opens and you paste it, hidden)
  logout                        Forget the saved key
  models [--kind k] [--maker m] [--search words]
                                List models (kind: video, image, audio, lipsync, upscale)
  model <id>                    One model: its params and every price
  estimate <model> [input]      The exact price before you start (free)
  run <model> [input] [--wait] [--out file] [--max-price usd] [--idempotency-key k]
                                Start a generation (also: generate); --wait polls and downloads the result
  get <id> [--wait] [--out file]
                                Read a generation (and download its outputs when done)
  upload <file> [file ...]      Upload a local file and print its link (--image ./a.png does this by itself)
  formats                       Our ad formats (a finished video from a brief)
  format <id>                   One format: its inputs
  format run <id> [--input name=value ...] [--max-price usd] [--wait] [--out file]
                                Start a format run; it asks questions (the price last) at a terminal
  format answer <run> name=value ...   Answer a run's questions (confirm_price=approve starts it)
  format get <run> [--wait] [--out file] | format cancel <run>
  systems                       The systems: a whole video made for you (Creator UGC, Drama Ad ...)
  system run <system> "what to make" [--brief text] [--image url-or-file ...] [--input name=value ...]
             [--checkpoints key|all|none] [--max-price usd] [--wait] [--out file]
                                Start a system run; --wait polls until it needs you (a reply or a yes) or is done
  system wait <run> [--out file]  Poll until the run needs you or is done (downloads the video when done)
  system reply <run> "text" [--wait]               Answer its questions, or ask for a change
  system approve <run> [--checkpoint id] [--wait]  Yes past a checkpoint, or go on after a pause
                 [--all]                          Yes, and run the rest without stopping
  system get <run> | system list [--limit n] | system cancel <run>
  skill install [--client claude-code|codex|all] [--dir folder] | skill print
                                Load the VidLab skill so your agent knows how to use it
  balance                       Your API wallet's spendable balance

Input options (estimate, run)
  --prompt text                 What to make
  --image url-or-file           An image link or a local file (repeat for several; the first is the first frame or reference)
  --param key=value             Any input field, e.g. --param resolution=720p --param duration=5
  --duration s  --resolution r  --aspect-ratio a  --video url-or-file  --audio url-or-file  --text t  --voice v  --seed n  --n n

Options
  --json                        Print JSON (errors too) for agents and scripts
  --base-url url                API address (default https://vidlab.ai, or VIDLAB_BASE_URL)
  --timeout s                   With --wait: give up after this many seconds (default 900; system runs 1800)
  --interval s                  With --wait: seconds between polls (default 3; system runs 10)
  --no-download                 With --wait: do not download outputs
  -h, --help    -v, --version

Exit codes: 0 done, 1 error, 2 usage, 3 generation or run failed, 4 still running after --timeout,
5 a format run needs answers, or a system run waits for you (a reply or a yes).
Docs: https://vidlab.ai/vidlab-api/docs`;

const FLAGS = {
  help: "switch",
  version: "switch",
  json: "switch",
  "base-url": "one",
  kind: "one",
  maker: "one",
  search: "one",
  prompt: "one",
  "negative-prompt": "one",
  image: "many",
  param: "many",
  duration: "one",
  resolution: "one",
  "aspect-ratio": "one",
  video: "one",
  audio: "one",
  "end-image": "one",
  text: "one",
  voice: "one",
  seed: "one",
  n: "one",
  wait: "switch",
  all: "switch",
  out: "one",
  "max-price": "one",
  "idempotency-key": "one",
  timeout: "one",
  download: "switch",
  interval: "one",
  input: "many",
  client: "one",
  dir: "one",
  auth: "one",
  "dry-run": "switch",
  skill: "switch",
  mcp: "switch",
  browser: "switch",
  brief: "one",
  approval: "one",
  checkpoints: "one",
  checkpoint: "one",
  effort: "one",
  media: "one",
  brand: "one",
  limit: "one",
};

const STRING_FIELDS = new Set(["prompt", "negative_prompt", "end_image", "video", "audio", "resolution", "aspect_ratio", "quality", "text", "voice"]);
const NUMBER_FIELDS = new Set(["duration", "seed", "n"]);
const SHORTCUTS = { "negative-prompt": "negative_prompt", duration: "duration", resolution: "resolution", "aspect-ratio": "aspect_ratio", video: "video", audio: "audio", "end-image": "end_image", text: "text", voice: "voice", seed: "seed", n: "n" };

const HINTS = {
  unauthorized: "Run `vidlab login`, or set VIDLAB_API_KEY to a vidlab_sk_ key.",
  developer_access_forbidden: "This account does not have API access yet.",
  api_wallet_exhausted: "Add credit to your API wallet on the billing page, then try again.",
  api_key_budget_exhausted: "This key reached its monthly budget: raise it under API keys, or use another key.",
  max_price_exceeded: "Raise --max-price, or lower the resolution or duration.",
  model_not_found: "List the models with `vidlab models`.",
  model_retired: "That model was retired. Use the one the message names, or list the models with `vidlab models`.",
  variant_unavailable: "Check the priced options with `vidlab model <id>`.",
  invalid_request: "Check the input fields with `vidlab model <id>`.",
  invalid_input: "Check the input fields with `vidlab model <id>`.",
  generation_not_found: "Use an id that `vidlab run` printed, with the same key.",
  api_key_required: "Generations need a vidlab_sk_ API key: set VIDLAB_API_KEY or run `vidlab login`.",
  // A failed generation's public codes (the older names stay: a server that still sends them reads the same).
  input_unreachable: "A file link did not open. Send a public https link, or a local file (it is uploaded for you).",
  content_policy: "A content policy blocked the prompt or a file. Change them and run again; nothing was charged.",
  content_blocked: "A content policy blocked the prompt or a file. Change them and run again; nothing was charged.",
  model_declined: "The model is not offered with these options right now. Try another resolution or length (`vidlab model <id>`).",
  reference_changed: "The reference clip is longer than the call was priced for. Run again with --param video_seconds=<its length in whole seconds>.",
  max_cost_exceeded: "The price is over your cap. Raise --max-price, or lower the resolution or duration.",
  max_wait_exceeded: "No route could finish inside your wait. Raise it, or run without it.",
  model_busy: "No route can take this model right now. Try again in a few minutes, or use another model.",
  no_capacity: "No route can take this model right now. Try again in a few minutes, or use another model.",
  model_unavailable: "The model is switched off for the moment. Try again later, or use another model.",
  all_routes_failed: "Every route turned the call away. Try again in a few minutes.",
  timeout: "A route did not answer in time. Try again.",
  upstream_timeout: "A route did not answer in time. Try again.",
  processing_failed: "The route could not make it. Try again, or change the prompt.",
  generation_failed: "The route could not make it. Try again, or change the prompt.",
  key_expired: "This key has expired: create a new one under API keys, then run `vidlab login`.",
  ip_not_allowed: "This key may not be used from this address: add it to the key's IP list, or use another key.",
  model_not_allowed: "This key may not run this model: allow it on the key, or use another key.",
  key_quota_exceeded: "This key reached its spend quota: raise it under API keys, or use another key.",
  connection_error: "Check your network, or --base-url.",
  system_run_busy: "The run is working on a step: wait for it (vidlab system wait <run>), then reply or approve.",
  system_run_conflict: "Nothing waits for that right now: read the run again (vidlab system get <run>).",
  system_run_ended: 'The run is over: start a new one (vidlab system run <system> "...").',
  system_run_not_found: "Use a run id that `vidlab system run` or `vidlab system list` printed, with the same account.",
  system_runs_rate_limited: "Too many new runs and replies for now: wait a little, then try again.",
  run_rate_limited: "Too many requests on this run today; try again later.",
  system_runs_unavailable: "Running systems is not available right now. Try again later.",
  not_available: "Running systems is not switched on on this server yet (vidlab systems lists them).",
  brand_not_found: "--brand must be one of your active brands.",
  invalid_limit: "--limit takes 1 to 100.",
  api_key_scope_forbidden: "This key lacks the scope this needs (system runs need `runs`): use a full-access key, or add the scope.",
};

/** Input from the flags: --prompt, --image (repeatable), the shortcuts, and --param key=value (unknown keys go to extra). */
export function inputFromFlags(flags) {
  const input = {};
  const put = (key, raw) => {
    if (STRING_FIELDS.has(key)) input[key] = String(raw);
    else if (NUMBER_FIELDS.has(key)) {
      const n = Number(raw);
      if (!Number.isFinite(n)) throw new UsageError(`${key} must be a number (got "${raw}").`);
      input[key] = n;
    } else if (key === "generate_audio") input[key] = raw === true || raw === "true";
    else if (key === "images") input.images = [...(input.images ?? []), ...(Array.isArray(raw) ? raw : [raw])];
    else (input.extra ??= {})[key.replace(/^extra\./, "")] = typeof raw === "string" ? coerce(raw) : raw;
  };
  if (flags.prompt !== undefined) put("prompt", flags.prompt);
  for (const [flag, key] of Object.entries(SHORTCUTS)) if (flags[flag] !== undefined) put(key, flags[flag]);
  for (const url of flags.image ?? []) put("images", url);
  for (const p of flags.param ?? []) {
    const eq = p.indexOf("=");
    if (eq <= 0) throw new UsageError(`--param takes key=value (got "${p}").`);
    put(p.slice(0, eq).trim().replace(/-/g, "_"), p.slice(eq + 1));
  }
  return input;
}

const money = (usd) => (usd < 0.01 && usd > 0 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(usd < 1 ? 3 : 2).replace(/(\.\d\d)0$/, "$1")}`);
const UNIT = { per_second: "per second", per_image: "per image", per_job: "per run", per_1k_chars: "per 1k chars", per_minute: "per minute" };
const UNITS = { per_second: ["second", "seconds"], per_image: ["image", "images"], per_job: ["run", "runs"], per_1k_chars: ["x 1k chars", "x 1k chars"], per_minute: ["minute", "minutes"] };
const unitWord = (unit, n) => (UNITS[unit] ? UNITS[unit][n === 1 ? 0 : 1] : unit);

function table(rows, headers) {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)));
  const line = (r) => r.map((c, i) => String(c).padEnd(widths[i])).join("  ").trimEnd();
  return [line(headers), ...rows.map(line)].join("\n");
}

const EXT = { "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov", "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "audio/mpeg": "mp3", "audio/wav": "wav", "audio/x-wav": "wav", "audio/ogg": "ogg" };
function extOf(output) {
  if (output.mime && EXT[output.mime]) return EXT[output.mime];
  const m = /\.([a-z0-9]{2,5})(?:[?#]|$)/i.exec(output.url);
  return m ? m[1].toLowerCase() : "bin";
}

/** Where each output goes: --out as given (numbered when there are several), else <id>[-n].<ext> in the current folder. */
export function outputPaths(gen, out, cwd) {
  return gen.outputs.map((o, i) => {
    const ext = extOf(o);
    if (!out) return path.join(cwd, `${gen.id}${gen.outputs.length > 1 ? `-${i + 1}` : ""}.${ext}`);
    const abs = path.resolve(cwd, out);
    if (gen.outputs.length === 1) return abs;
    const parsed = path.parse(abs);
    return path.join(parsed.dir, `${parsed.name}-${i + 1}${parsed.ext || `.${ext}`}`);
  });
}

async function readHidden(io, prompt) {
  if (io.readSecret) return io.readSecret(prompt);
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    let data = "";
    for await (const chunk of stdin) data += chunk;
    return data.trim();
  }
  io.stderr.write(prompt);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  return new Promise((resolve, reject) => {
    let value = "";
    const onData = (s) => {
      for (const ch of s) {
        if (ch === "\r" || ch === "\n") {
          done();
          return resolve(value.trim());
        }
        if (ch === "\u0003") {
          done();
          return reject(new UsageError("Cancelled."));
        }
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else value += ch;
      }
    };
    const done = () => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      io.stderr.write("\n");
    };
    stdin.on("data", onData);
  });
}

/** Opens a page in the default browser (a list of arguments, no shell). Never fails the command. */
function openBrowser(url, io) {
  if (io.open) return io.open(url);
  const [cmd, args] = platform() === "darwin" ? ["open", [url]] : platform() === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  try {
    io.run(cmd, args, { stdio: "ignore" });
  } catch {}
}

/** Runs one command line. Returns the exit code; never calls process.exit (the bin does). */
export async function main(argv, io = {}) {
  io = { stdout: process.stdout, stderr: process.stderr, env: process.env, fetch: globalThis.fetch, cwd: process.cwd(), writeFile: fsWriteFile, run: spawnSync, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), home: homedir(), ...io };
  const out = (s) => io.stdout.write(`${s}\n`);
  const note = (s) => io.stderr.write(`${s}\n`);
  let json = argv.includes("--json");
  // The keys page of the address this command talks to (a local or staging copy names its own), for the missing-key hint.
  let keysPage = "https://vidlab.ai/vidlab-api/api-keys";
  try {
    const { words, flags } = parseArgs(argv, FLAGS);
    json = !!flags.json;
    const emit = (value, human) => out(json ? JSON.stringify(value, null, 2) : human());
    const [cmd, ...rest] = words;
    if (flags.version) return out(json ? JSON.stringify({ version: VERSION }) : VERSION), EXIT.ok;
    if (!cmd || cmd === "help" || flags.help) return out(HELP), EXIT.ok;

    const baseUrl = baseUrlOf(flags["base-url"], io.env);
    keysPage = `${baseUrl}/vidlab-api/api-keys`;
    const noKey = ["login", "logout", "setup", "skill", "formats", "systems"].includes(cmd) || (cmd === "format" && !["run", "answer", "get", "cancel"].includes(rest[0]));
    const creds = noKey ? null : loadKey(baseUrl, { env: io.env, run: io.run });
    const api = createClient({ baseUrl, apiKey: creds?.key, fetch: io.fetch, sleepFn: io.sleep });
    const need = (n, what) => {
      if (rest.length < n) throw new UsageError(`Usage: vidlab ${cmd} ${what}`);
    };

    const ctx = { rest, flags, api, io, json, emit, note, baseUrl, creds };

    switch (cmd) {
      case "setup":
        return await cmdSetup(ctx);
      case "skill":
        return await cmdSkill(ctx);
      case "upload":
        return await cmdUpload(ctx);
      case "formats":
        return await cmdFormats(ctx);
      case "format":
        return await cmdFormat(ctx);
      case "systems":
        return await cmdSystems(ctx);
      case "system":
        return await cmdSystem(ctx);
      case "login": {
        const fromEnv = io.env.VIDLAB_API_KEY?.trim();
        if (!fromEnv && flags.browser !== false && (io.stdinIsTTY ?? process.stdin.isTTY)) {
          // The key is made in the browser and pasted here, hidden: it is never in a URL or a command.
          note(`Opening ${baseUrl}/vidlab-api/api-keys to make a key. Paste it here when you have it.`);
          openBrowser(`${baseUrl}/vidlab-api/api-keys`, io);
        }
        const key = fromEnv || (await readHidden(io, "Paste your VidLab API key (vidlab_sk_..., input hidden): "));
        if (!KEY_PATTERN.test(key ?? "")) throw new UsageError("That is not a VidLab API key (they start with vidlab_sk_). Create one at https://vidlab.ai under API keys.");
        const checked = createClient({ baseUrl, apiKey: key, fetch: io.fetch, sleepFn: io.sleep });
        const bal = await checked.balance();
        const store = saveKey(key, baseUrl, { env: io.env, run: io.run });
        const where = store === "macos" ? "the macOS Keychain" : store === "secret-service" ? "the Secret Service keyring" : "a private file (0600) under ~/.config/vidlab";
        emit({ ok: true, base_url: baseUrl, stored_in: store, from_env: !!fromEnv, available_usd: bal.available_usd }, () => `Logged in to ${baseUrl}. Key saved in ${where}${fromEnv ? " (read from VIDLAB_API_KEY)" : ""}. Balance: ${money(bal.available_usd)}.`);
        return EXIT.ok;
      }
      case "logout": {
        deleteKey(baseUrl, { env: io.env, run: io.run });
        emit({ ok: true, base_url: baseUrl }, () => `Forgot the saved key for ${baseUrl}.${io.env.VIDLAB_API_KEY ? " VIDLAB_API_KEY is still set in this shell." : ""}`);
        return EXIT.ok;
      }
      case "models": {
        const models = await api.listModels({ kind: flags.kind, maker: flags.maker, search: flags.search });
        emit(models, () =>
          models.length
            ? table(
                models.map((m) => [m.id, m.kind, m.maker, `${money(Math.min(...Object.values(m.prices)))} ${UNIT[m.unit] ?? m.unit}`, m.status]),
                ["ID", "KIND", "MAKER", "FROM", "STATUS"],
              ) + `\n\n${models.length} model${models.length === 1 ? "" : "s"}. Details: vidlab model <id>`
            : "No models match.",
        );
        return EXIT.ok;
      }
      case "model": {
        need(1, "<id>");
        const m = await api.getModel(rest[0]);
        emit(m, () => {
          const params = Object.entries(m.params).map(([k, p]) => {
            const bits = [p?.required ? "required" : "optional"];
            if (p?.values?.length) bits.push(p.values.join(" | "));
            else if (p?.min !== undefined && p?.max !== undefined) bits.push(`${p.min} to ${p.max}`);
            else if (p?.max !== undefined) bits.push(`up to ${p.max}`);
            else if (p?.min !== undefined) bits.push(`from ${p.min}`);
            return `  ${k.padEnd(16)} ${bits.join(", ")}`;
          });
          const prices = Object.entries(m.prices).map(([v, usd]) => `  ${v.padEnd(22)} ${money(usd)} ${UNIT[m.unit] ?? m.unit}`);
          // Combinations the model does not take (the API refuses them before anything is held).
          const limits = Array.isArray(m.limits) && m.limits.length ? ["", "Limits:", ...m.limits.map((l) => `  ${l.message}`)] : [];
          return [`${m.name} (${m.id}) by ${m.maker}: ${m.kind}, ${m.status}`, m.description ? m.description : null, "", "Prices (charged only on success):", ...prices, "", "Input:", ...params, ...limits].filter((l) => l !== null).join("\n");
        });
        return EXIT.ok;
      }
      case "estimate": {
        need(1, "<model> --prompt ... [--param k=v]");
        const e = await api.estimate(rest[0], await resolveFiles(inputFromFlags(flags), { api, io, note }));
        emit(e, () => `${e.model} (${e.variant}): ${e.units} ${unitWord(e.unit, e.units)} = ${money(e.price_usd)}. Charged only if it succeeds.${e.note ? `\n${e.note}` : ""}`);
        return EXIT.ok;
      }
      case "run":
      case "generate":
      case "get": {
        need(1, cmd !== "get" ? "<model> --prompt ... [--param k=v] [--wait] [--out file]" : "<generation id> [--wait] [--out file]");
        let gen;
        if (cmd !== "get") {
          const body = { model: rest[0], input: await resolveFiles(inputFromFlags(flags), { api, io, note }) };
          if (flags["max-price"] !== undefined) {
            const max = Number(flags["max-price"]);
            if (!Number.isFinite(max) || max < 0) throw new UsageError("--max-price takes US dollars, e.g. --max-price 2.50");
            // The API's cap, max_cost_usd: a route dearer than this is skipped; none cheaper answers 422 max_cost_exceeded.
            body.max_cost_usd = max;
          }
          gen = await api.createGeneration(body, flags["idempotency-key"]);
          if (!json) note(`Started ${gen.id} on ${gen.model} (${gen.variant}): ${money(gen.price_usd)} if it succeeds.`);
        } else gen = await api.getGeneration(rest[0]);

        if (flags.wait && gen.status !== "succeeded" && gen.status !== "failed") {
          const timeoutS = flags.timeout === undefined ? 900 : Number(flags.timeout);
          const intervalMs = Math.max(250, Number(flags.interval ?? 3) * 1000);
          const end = Date.now() + timeoutS * 1000;
          while (gen.status !== "succeeded" && gen.status !== "failed" && Date.now() < end) {
            if (!json) io.stderr.write(".");
            await io.sleep(intervalMs);
            gen = await api.getGeneration(gen.id);
          }
          if (!json) io.stderr.write("\n");
        }
        const files = [];
        if (gen.status === "succeeded" && (flags.wait || flags.out) && flags.download !== false) {
          const dests = outputPaths(gen, flags.out, io.cwd);
          for (let i = 0; i < gen.outputs.length; i++) {
            const bytes = await api.download(gen.outputs[i].url, dests[i], { writeFile: io.writeFile });
            files.push({ path: dests[i], bytes });
          }
        }
        emit({ ...gen, ...(files.length ? { files } : {}) }, () => {
          const lines = [`${gen.id}: ${gen.status} (${gen.model}, ${gen.variant}, ${money(gen.price_usd)}${gen.status === "succeeded" ? " charged" : gen.status === "failed" ? ", not charged" : " if it succeeds"})`];
          if (gen.error) lines.push(`Error [${gen.error.code}]: ${gen.error.message}${gen.error.retryable ? " You can run it again; nothing was charged." : ""}`);
          for (const f of files) lines.push(`Saved ${f.path} (${f.bytes.toLocaleString("en-US")} bytes)`);
          if (gen.status === "succeeded" && !files.length) for (const o of gen.outputs) lines.push(o.url);
          if (gen.status === "queued" || gen.status === "running") lines.push(`Check again: vidlab get ${gen.id} --wait`);
          return lines.join("\n");
        });
        if (gen.status === "failed") return EXIT.failed;
        if (gen.status !== "succeeded" && flags.wait) return EXIT.timeout;
        return EXIT.ok;
      }
      case "balance": {
        const b = await api.balance();
        emit(b, () => `Available: ${money(b.available_usd)} (balance ${money(b.balance_cents / 100)}, monthly credit left ${money(b.monthly_credit_remaining_cents / 100)}, held for running jobs ${money(b.held_cents / 100)}). Monthly credit resets ${b.resets_at.slice(0, 10)}.${creds ? ` Key from ${creds.source === "VIDLAB_API_KEY" ? "VIDLAB_API_KEY" : creds.source}.` : ""}`);
        return EXIT.ok;
      }
      default:
        throw new UsageError(`Unknown command "${cmd}". See: vidlab help`);
    }
  } catch (err) {
    if (err instanceof UsageError || err?.message?.startsWith("--base-url")) {
      if (json) out(JSON.stringify({ error: { code: "usage", message: err.message } }, null, 2));
      else note(`Error: ${err.message}`);
      return EXIT.usage;
    }
    if (err instanceof ApiError) {
      const hint = err.code === "missing_api_key" ? `Create a key at ${keysPage}, then run \`vidlab login\`.` : HINTS[err.code];
      if (json) out(JSON.stringify({ error: { code: err.code, message: err.message, status: err.status, ...(hint ? { hint } : {}) } }, null, 2));
      else note(`Error [${err.code}]: ${err.message}${hint ? `\n${hint}` : ""}`);
      return EXIT.error;
    }
    if (json) out(JSON.stringify({ error: { code: "internal", message: String(err?.message ?? err) } }, null, 2));
    else note(`Error: ${err?.message ?? err}`);
    return EXIT.error;
  }
}
