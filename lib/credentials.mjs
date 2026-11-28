// Where `vidlab login` keeps the API key, and how every command finds it again.
//
// Order when a command needs the key: VIDLAB_API_KEY, then the OS keychain (macOS Keychain through `security`, Linux
// Secret Service through `secret-tool`), then a 0600 file in a 0700 folder under ~/.config/vidlab (or
// $XDG_CONFIG_HOME/vidlab). The key never goes on a command line: `security -i` and `secret-tool store` read it from
// stdin. VIDLAB_NO_KEYCHAIN=1 skips the keychain (CI, tests).

import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import path from "node:path";

export const SERVICE = "vidlab-cli";
export const DEFAULT_BASE_URL = "https://vidlab.ai";
export const KEY_PATTERN = /^vidlab_sk_[A-Za-z0-9_-]{10,200}$/;

export function configDir(env = process.env) {
  const base = env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.join(homedir(), ".config");
  return path.join(base, "vidlab");
}
const configFile = (env) => path.join(configDir(env), "config.json");
const keyFile = (env) => path.join(configDir(env), "credentials.json");

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** Writes a private file atomically: 0600 inside a 0700 folder. */
function writePrivate(env, file, value) {
  const dir = configDir(env);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {}
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
  try {
    chmodSync(file, 0o600);
  } catch {}
}

/** The saved settings (base URL, where the key lives); never the key itself. */
export const readConfig = (env = process.env) => readJson(configFile(env)) ?? {};

const origin = (baseUrl) => new URL(baseUrl).origin;

/** Which keychain this machine offers, or null. */
export function keychainKind(env = process.env, run = spawnSync) {
  if (env.VIDLAB_NO_KEYCHAIN === "1") return null;
  if (platform() === "darwin") return run("security", ["help"], { stdio: "ignore" }).error ? null : "macos";
  if (platform() === "linux") return run("secret-tool", ["--version"], { stdio: "ignore" }).status === 0 ? "secret-service" : null;
  return null;
}

function keychainSet(kind, account, key, run) {
  if (kind === "macos") {
    // Interactive mode reads the command from stdin, so the key is not in any process's arguments.
    const r = run("security", ["-i"], { input: `add-generic-password -U -s ${SERVICE} -a ${account} -l "VidLab API key" -w ${key}\n`, stdio: ["pipe", "ignore", "pipe"] });
    return r.status === 0 && !String(r.stderr ?? "").trim();
  }
  const r = run("secret-tool", ["store", "--label=VidLab API key", "service", SERVICE, "account", account], { input: key, stdio: ["pipe", "ignore", "ignore"] });
  return r.status === 0;
}

function keychainGet(kind, account, run) {
  const r = kind === "macos" ? run("security", ["find-generic-password", "-s", SERVICE, "-a", account, "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }) : run("secret-tool", ["lookup", "service", SERVICE, "account", account], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const v = r.status === 0 ? String(r.stdout ?? "").trim() : "";
  return v || null;
}

function keychainDelete(kind, account, run) {
  if (kind === "macos") run("security", ["delete-generic-password", "-s", SERVICE, "-a", account], { stdio: "ignore" });
  else run("secret-tool", ["clear", "service", SERVICE, "account", account], { stdio: "ignore" });
}

/** Saves the key for this base URL: the keychain when there is one, else the private file. Returns where it went. */
export function saveKey(key, baseUrl, { env = process.env, run = spawnSync } = {}) {
  const account = origin(baseUrl);
  const kind = keychainKind(env, run);
  let store = "file";
  if (kind && keychainSet(kind, account, key, run)) store = kind;
  else {
    const all = readJson(keyFile(env)) ?? { version: 1, keys: {} };
    all.keys = { ...(all.keys ?? {}), [account]: key };
    writePrivate(env, keyFile(env), all);
  }
  writePrivate(env, configFile(env), { version: 1, base_url: baseUrl, key_store: store });
  return store;
}

/** The key for this base URL, and where it came from; null when there is none. */
export function loadKey(baseUrl, { env = process.env, run = spawnSync } = {}) {
  if (env.VIDLAB_API_KEY?.trim()) return { key: env.VIDLAB_API_KEY.trim(), source: "VIDLAB_API_KEY" };
  const account = origin(baseUrl);
  const cfg = readConfig(env);
  if (cfg.key_store === "macos" || cfg.key_store === "secret-service") {
    const kind = keychainKind(env, run);
    const key = kind ? keychainGet(kind, account, run) : null;
    if (key) return { key, source: kind === "macos" ? "macOS Keychain" : "Secret Service" };
  }
  const file = keyFile(env);
  if (existsSync(file)) {
    const key = readJson(file)?.keys?.[account];
    if (typeof key === "string" && key) return { key, source: file };
  }
  return null;
}

/** Forgets the key for this base URL everywhere it may be. */
export function deleteKey(baseUrl, { env = process.env, run = spawnSync } = {}) {
  const account = origin(baseUrl);
  const kind = keychainKind(env, run);
  if (kind) keychainDelete(kind, account, run);
  const file = keyFile(env);
  const all = readJson(file);
  if (all?.keys?.[account]) {
    delete all.keys[account];
    if (Object.keys(all.keys).length) writePrivate(env, file, all);
    else rmSync(file, { force: true });
  }
}

/** The base URL: --base-url, then VIDLAB_BASE_URL, then the one saved at login, then https://vidlab.ai. */
export function baseUrlOf(flag, env = process.env) {
  const raw = flag || env.VIDLAB_BASE_URL || readConfig(env).base_url || DEFAULT_BASE_URL;
  const u = new URL(raw);
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("--base-url must be an http(s) URL.");
  // The key travels in the clear over http: only to this machine.
  if (u.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) throw new Error("--base-url must be https (http is allowed for localhost only).");
  return u.origin + u.pathname.replace(/\/+$/, "");
}
