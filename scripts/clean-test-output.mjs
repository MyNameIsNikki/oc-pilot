import { lstatSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const output = process.argv[2];
if (output !== "dist" && output !== ".test-dist") {
  throw new Error("Expected dist or .test-dist");
}

const root = fileURLToPath(new URL(`../${output}`, import.meta.url));

function clean(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) clean(path);
    else if (entry.isFile() && /\.test\.js(?:\.map)?$/.test(entry.name)) unlinkSync(path);
  }
}

// TypeScript does not remove output left by older builds or moved tests.
const info = lstatSync(root, { throwIfNoEntry: false });
if (info) {
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`Not an output directory: ${output}`);
  clean(root);
}
