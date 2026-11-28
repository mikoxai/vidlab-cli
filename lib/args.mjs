// A small, strict command-line reader: `--name value`, `--name=value`, switches, repeatable flags. A flag nobody
// declared is a usage error, never a guess.

export class UsageError extends Error {}

/** spec: { name: "switch" | "one" | "many" }. Returns { words, flags }. `-h` is --help, `-v` is --version. */
export function parseArgs(argv, spec) {
  const words = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i];
    if (a === "--") {
      words.push(...argv.slice(i + 1));
      break;
    }
    if (a === "-h") a = "--help";
    if (a === "-v") a = "--version";
    if (!a.startsWith("--") || a === "-") {
      words.push(a);
      continue;
    }
    const eq = a.indexOf("=");
    const name = a.slice(2, eq < 0 ? undefined : eq);
    const neg = name.startsWith("no-") && spec[name.slice(3)] === "switch";
    const key = neg ? name.slice(3) : name;
    const kind = spec[key];
    if (!kind) throw new UsageError(`Unknown flag --${name}. See: vidlab help`);
    if (kind === "switch") {
      if (eq >= 0) throw new UsageError(`--${name} takes no value.`);
      flags[key] = !neg;
      continue;
    }
    let value;
    if (eq >= 0) value = a.slice(eq + 1);
    else {
      if (i + 1 >= argv.length) throw new UsageError(`--${name} needs a value.`);
      value = argv[++i];
    }
    if (kind === "many") (flags[key] ??= []).push(value);
    else flags[key] = value;
  }
  return { words, flags };
}

/** "720p" -> "720p", "5" -> 5, "true" -> true, '["a"]' -> ["a"]. */
export function coerce(v) {
  if (v === "true") return true;
  if (v === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if (/^[[{]/.test(v)) {
    try {
      return JSON.parse(v);
    } catch {}
  }
  return v;
}
