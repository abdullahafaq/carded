/**
 * carded as a library. The CLI is a thin layer over these.
 *
 * @example
 * import { inspect, parseInstallCommand } from "carded";
 * const report = await inspect(parseInstallCommand("npm install expresss"));
 * if (report.summary.block > 0) throw new Error("nope");
 */
export { DEFAULT_CONFIG, isIgnored, loadConfig } from "./core/config.js";
export { type InspectOptions, inspect } from "./core/inspect.js";
export { RULES } from "./core/rules.js";
export type * from "./core/types.js";
export { shouldFail, verdictFor } from "./core/verdict.js";
export { parseInstallCommand } from "./install-commands/parse.js";
export { findManifests, parseManifest } from "./manifests/index.js";
export { createClients, normalizeName } from "./registries/index.js";
export { createNpmClient } from "./registries/npm.js";
export { createPypiClient } from "./registries/pypi.js";
export { formatJson } from "./report/json.js";
export { formatMarkdown } from "./report/markdown.js";
export { findLookalike, isPopular } from "./similarity/lookalike.js";
export { VERSION } from "./version.js";
