// Removes build output. A Node script so `npm run build` works the same on Windows.
import { rmSync } from "node:fs";

rmSync("dist", { recursive: true, force: true });
