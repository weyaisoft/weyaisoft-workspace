/**
 * The app's Extensions page (owner, 2026-11-22: optional parts outside the core, switched on or off per repo). A switch
 * goes through the core's writeExtensionSwitch, which writes the repo layer's settings.json and checks every layer in
 * place, putting the file back on any problem (an extension's path may be relative to the project, so a copy elsewhere
 * would not find it); then the hooks are installed at once, since an extension can add events of its own.
 */
import { checkConfig, findExtensions, installHooks, loadConfig, writeExtensionSwitch } from "sieve-core";
import type { ExtensionsResponse, WriteResult } from "./types.js";

export function getExtensions(project: string, env: NodeJS.ProcessEnv): ExtensionsResponse {
  return {
    extensions: findExtensions(project, env).map((e) => ({
      name: e.name,
      what: e.what,
      enabled: e.enabled,
      source: e.source,
      dir: e.dir,
      switchedBy: e.switchedBy,
      problems: e.problems,
    })),
  };
}

export function setExtensionEnabled(project: string, env: NodeJS.ProcessEnv, name: string, enabled: boolean): WriteResult {
  const result = writeExtensionSwitch(project, env, name, enabled, checkConfig);
  if (result.problems.length) return { saved: false, problems: result.problems, warnings: [], file: result.file, install: false };
  try {
    installHooks(project, loadConfig(project, env));
  } catch (error) {
    return { saved: true, problems: [], warnings: [`the hooks weren't installed: ${(error as Error).message}; run sieve install`], file: result.file, install: true };
  }
  return { saved: true, problems: [], warnings: [], file: result.file, install: false };
}
