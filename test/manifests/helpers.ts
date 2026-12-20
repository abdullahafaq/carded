import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Absolute path to a file under `test/fixtures/manifests`. */
export function fixturePath(relativePath: string): string {
  return fileURLToPath(new URL(`../fixtures/manifests/${relativePath}`, import.meta.url));
}

/** Reads a file under `test/fixtures/manifests`. */
export function readFixture(relativePath: string): string {
  return readFileSync(fixturePath(relativePath), "utf8");
}
