/**
 * Whether a script was started directly (`node script.js`, or a command npm links to it) rather than imported.
 * npm starts a package's command through a link on Linux and macOS (node_modules/.bin/sieve), so the path Node was
 * started with is the link's while the module's own URL is the real file's: compare real paths. Found live in the
 * Docker test runs (2026-11-21), where `npx sieve install` exited without doing anything.
 */
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

function real(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

export function startedDirectly(moduleUrl: string, argv1: string | undefined): boolean {
  if (!argv1) return false;
  const started = real(argv1);
  return started !== null && started === real(fileURLToPath(moduleUrl));
}
