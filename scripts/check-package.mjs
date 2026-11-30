import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [pkg] = JSON.parse(readFileSync(0, "utf8"));
const paths = pkg.files.map(({ path }) => path);
for (const required of ["dist/cli.js", "dist/mcp.js", "server.json"]) {
  assert.ok(paths.includes(required), `Missing from npm package: ${required}`);
}
for (const prefix of ["prompts/", "docs/", "skills/"]) {
  assert.ok(paths.some((path) => path.startsWith(prefix)), `Missing from npm package: ${prefix}`);
}
const tests = paths.filter((path) => /\.test\.(?:ts|js)(?:\.map)?$/.test(path));
assert.deepEqual(tests, [], "Test artifacts must not ship in the npm package");
console.log(`Verified ${paths.length} npm package files`);
