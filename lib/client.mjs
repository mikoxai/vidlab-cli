// A small client for the VidLab API's /v1 routes: the key as a Bearer token, our error envelope read into ApiError
// (with its code), and retries of 429 / 5xx / network failures that honor Retry-After. POST /v1/generations always
// carries an Idempotency-Key, the same one on each retry, so a retry never starts or pays twice.

import { randomUUID } from "node:crypto";
import { VERSION } from "./version.mjs";

export class ApiError extends Error {
  constructor(message, { status = null, code = "error", body = undefined, retryAfter = null } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.body = body;
    this.retryAfter = retryAfter;
  }
}

const RETRY = new Set([408, 429, 500, 502, 503, 504]);
// A spend limit resets on the hour or at midnight UTC: waiting a minute and retrying never helps.
const NO_RETRY_CODES = new Set(["api_wallet_exhausted", "api_key_budget_exhausted", "key_spend_limit_reached"]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createClient({ baseUrl, apiKey, fetch: f = globalThis.fetch, maxRetries = 2, timeoutMs = 60_000, sleepFn = sleep }) {
  async function request(method, path, { body, rawBody, contentType, headers: more, query, auth = false, idempotencyKey } = {}) {
    if (auth === true && !apiKey) throw new ApiError("No API key. Run `vidlab login`, or set VIDLAB_API_KEY.", { code: "missing_api_key" });
    const url = new URL(baseUrl + path);
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    const headers = { accept: "application/json", "user-agent": `vidlab-cli/${VERSION}` };
    // `auth: "optional"` (the catalogue, the estimate): the key goes along when there is one, so a key limited to some
    // models lists and prices only those.
    if (auth && apiKey) headers.authorization = `Bearer ${apiKey}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    if (rawBody !== undefined) headers["content-type"] = contentType || "application/octet-stream";
    Object.assign(headers, more ?? {});
    if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await f(url, { method, headers, body: rawBody !== undefined ? rawBody : body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(rawBody !== undefined ? 10 * 60_000 : timeoutMs) });
      } catch (err) {
        if (attempt < maxRetries) {
          await sleepFn(500 * 2 ** attempt);
          continue;
        }
        throw new ApiError(`Could not reach ${baseUrl} (${err?.name === "TimeoutError" ? "timed out" : (err?.cause?.code ?? err?.message ?? "network error")}).`, { code: "connection_error" });
      }
      const text = await res.text();
      let data;
      try {
        data = text ? JSON.parse(text) : undefined;
      } catch {
        data = undefined;
      }
      if (res.ok) {
        if (data === undefined) throw new ApiError(`Unexpected answer from ${path} (HTTP ${res.status}, not JSON).`, { status: res.status, code: "bad_response" });
        return data;
      }
      const env = data?.error ?? {};
      const raHeader = res.headers.get("retry-after");
      const retryAfter = raHeader !== null && Number.isFinite(Number(raHeader)) ? Number(raHeader) : null;
      const err = new ApiError(typeof env.message === "string" ? env.message : `HTTP ${res.status}`, { status: res.status, code: typeof env.code === "string" ? env.code : `http_${res.status}`, body: data, retryAfter });
      if (attempt < maxRetries && RETRY.has(res.status) && !NO_RETRY_CODES.has(err.code)) {
        await sleepFn(retryAfter !== null ? Math.min(retryAfter * 1000, 60_000) : 500 * 2 ** attempt);
        continue;
      }
      throw err;
    }
  }

  return {
    baseUrl,
    listModels: async (q = {}) => (await request("GET", "/v1/models", { query: q, auth: "optional" })).data,
    getModel: async (id) => (await request("GET", `/v1/models/${encodeURIComponent(id)}`, { auth: "optional" })).data,
    estimate: async (model, input) => (await request("POST", "/v1/estimate", { body: { model, input }, auth: "optional" })).data,
    createGeneration: async (body, idempotencyKey = `cli-${randomUUID()}`) => (await request("POST", "/v1/generations", { body, auth: true, idempotencyKey })).data,
    getGeneration: async (id) => (await request("GET", `/v1/generations/${encodeURIComponent(id)}`, { auth: true })).data,
    balance: async () => (await request("GET", "/v1/balance", { auth: true })).data,
    /** Uploads one local file (raw body) and returns { url, mime, bytes, kind, expires_at }: the url goes in an input field. */
    upload: async (bytes, { contentType, fileName }) => (await request("POST", "/v1/uploads", { rawBody: bytes, contentType, headers: { "x-file-name": String(fileName ?? "file").replace(/[^A-Za-z0-9._ -]/g, "_").slice(0, 120) }, auth: true })).data,
    listFormats: async () => (await request("GET", "/v1/formats")).data,
    getFormat: async (id) => request("GET", `/v1/formats/${encodeURIComponent(id)}`),
    startFormatRun: async (id, body, idempotencyKey = `cli-${randomUUID()}`) => request("POST", `/v1/formats/${encodeURIComponent(id)}/runs`, { body, auth: true, idempotencyKey }),
    answerFormatRun: async (runId, answers) => request("POST", `/v1/formats/runs/${encodeURIComponent(runId)}/answers`, { body: { answers }, auth: true }),
    getFormatRun: async (runId) => request("GET", `/v1/formats/runs/${encodeURIComponent(runId)}`, { auth: true }),
    cancelFormatRun: async (runId) => request("POST", `/v1/formats/runs/${encodeURIComponent(runId)}/cancel`, { auth: true, body: {} }),
    // Systems: a whole video made for you (/v1/system-runs). The catalog is public; every run call takes the key.
    listSystems: async () => request("GET", "/v1/system-runs/catalog"),
    startSystemRun: async (body, idempotencyKey = `cli-${randomUUID()}`) => request("POST", "/v1/system-runs", { body, auth: true, idempotencyKey }),
    listSystemRuns: async (limit) => (await request("GET", "/v1/system-runs", { query: { limit }, auth: true })).data,
    getSystemRun: async (runId) => request("GET", `/v1/system-runs/${encodeURIComponent(runId)}`, { auth: true }),
    replySystemRun: async (runId, text, inputs) => request("POST", `/v1/system-runs/${encodeURIComponent(runId)}/messages`, { body: inputs && Object.keys(inputs).length ? { text, inputs } : { text }, auth: true }),
    /** `rest` = { maxPriceUsd? }: yes to this stop and to everything after it (the API's run_rest); the limit on media is optional. */
    approveSystemRun: async (runId, checkpointId, rest) =>
      request("POST", `/v1/system-runs/${encodeURIComponent(runId)}/approve`, { body: { ...(checkpointId ? { checkpoint_id: checkpointId } : {}), ...(rest ? { run_rest: true, ...(rest.maxPriceUsd !== undefined ? { max_price_usd: rest.maxPriceUsd } : {}) } : {}) }, auth: true }),
    cancelSystemRun: async (runId) => request("POST", `/v1/system-runs/${encodeURIComponent(runId)}/cancel`, { body: {}, auth: true }),
    /** Downloads one output to a file (a relative link is read against the base URL). */
    async download(url, dest, { writeFile }) {
      const res = await f(new URL(url, baseUrl), { signal: AbortSignal.timeout(10 * 60_000) });
      if (!res.ok) throw new ApiError(`Could not download the output (HTTP ${res.status}). Read the generation again for a fresh link: vidlab get <id>.`, { status: res.status, code: "download_failed" });
      const bytes = Buffer.from(await res.arrayBuffer());
      await writeFile(dest, bytes);
      return bytes.length;
    },
  };
}
