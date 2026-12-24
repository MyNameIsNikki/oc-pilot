import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [pkg] = JSON.parse(readFileSync(0, "utf8"));
const paths = pkg.files.map(({ path }) => path);
for (const required of ["dist/cli.js", "dist/mcp.js", "server.json", "llms.txt", "schemas/preflight.schema.json", "schemas/explain.schema.json", "schemas/prove.schema.json"]) {
  assert.ok(paths.includes(required), `Missing from npm package: ${required}`);
}
for (const prefix of ["prompts/", "docs/", "skills/"]) {
  assert.ok(paths.some((path) => path.startsWith(prefix)), `Missing from npm package: ${prefix}`);
}
const tests = paths.filter((path) => /\.test\.(?:ts|js)(?:\.map)?$/.test(path));
assert.deepEqual(tests, [], "Test artifacts must not ship in the npm package");

const pkgJson = JSON.parse(readFileSync("package.json", "utf8"));
const server = JSON.parse(readFileSync("server.json", "utf8"));
const glama = JSON.parse(readFileSync("glama.json", "utf8"));
assert.equal(server.version, pkgJson.version, "server.json version must match package.json");
assert.equal(server.description, pkgJson.description, "server.json description must match package.json");
assert.equal(server.packages?.[0]?.version, pkgJson.version, "server.json package version must match package.json");
assert.equal(server.packages?.[0]?.identifier, pkgJson.name, "server.json package identifier must match package.json");
const normalizeRepo = (url) => String(url ?? "").replace(/^git\+/, "").replace(/\.git$/, "").replace(/\/$/, "");
assert.equal(normalizeRepo(server.repository?.url), normalizeRepo(pkgJson.repository?.url), "server.json repository must match package.json");
assert.ok(Array.isArray(glama.maintainers) && glama.maintainers.length > 0, "glama.json needs a maintainer");
const publishConfig = pkgJson.publishConfig ?? {};
assert.ok(glama.maintainers.includes(pkgJson.author), "glama.json maintainer should include the package author");
const action = readFileSync("action.yml", "utf8");
for (const command of ["scan", "preflight", "prove", "review"]) {
  assert.ok(action.includes(command), `action.yml should document the ${command} command`);
}
if (publishConfig.access) assert.ok(["public", "restricted"].includes(publishConfig.access), "publishConfig.access is invalid");
console.log(`Verified ${paths.length} npm package files`);
