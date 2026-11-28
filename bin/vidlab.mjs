#!/usr/bin/env node
import { main } from "../lib/main.mjs";

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    process.stderr.write(`Error: ${err?.message ?? err}\n`);
    process.exitCode = 1;
  },
);
