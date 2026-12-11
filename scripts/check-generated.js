/**
 * Drift gate for the generated artifacts (custom-elements.json and dist).
 *
 * Guarantee: the artifacts on disk are exactly what the current sources
 * build. The gate fingerprints them, runs `bun run sync`, and fingerprints
 * them again; any added, removed or changed file means they were stale.
 * It never reads Git, so its result does not depend on what is committed.
 *
 * In CI the working tree is the commit, so the same gate also proves that
 * the committed artifacts match the committed sources.
 *
 * A failure leaves the regenerated artifacts in place: review them and
 * commit them with the source change that produced them.
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = join(import.meta.dirname, "..");
const artifacts = ["custom-elements.json", "dist"];

/** @param {string} path @param {Map<string, string>} into */
function fingerprint(path, into) {
  if (!existsSync(path)) return into;
  if (statSync(path).isDirectory()) {
    for (const entry of readdirSync(path)) fingerprint(join(path, entry), into);
  } else {
    const hash = createHash("sha256").update(readFileSync(path)).digest("hex");
    into.set(relative(root, path).replaceAll("\\", "/"), hash);
  }
  return into;
}

const snapshot = () => {
  const files = new Map();
  for (const artifact of artifacts) fingerprint(join(root, artifact), files);
  return files;
};

const before = snapshot();
execFileSync("bun", ["run", "sync"], { cwd: root, stdio: "inherit" });
const after = snapshot();

const drift = [];
for (const [file, hash] of after) {
  if (!before.has(file)) drift.push(`added    ${file}`);
  else if (before.get(file) !== hash) drift.push(`changed  ${file}`);
}
for (const file of before.keys()) if (!after.has(file)) drift.push(`removed  ${file}`);

if (drift.length) {
  console.error("Generated artifacts did not match the current sources. They are now regenerated:");
  for (const line of drift.sort()) console.error(`  ${line}`);
  console.error("Review them and commit them with the source change.");
  process.exit(1);
}

console.log(`generated artifacts match the current sources (${after.size} files)`);
