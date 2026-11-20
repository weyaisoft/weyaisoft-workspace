/** Sieve Core's public interface: the configuration, its checks, and the hook entry point. */
export { CORE_CONFIG, FILES, layers, loadConfig, type Bucket, type Config, type Layer, type Pattern, type ReadOnlyList } from "./config.js";
export { runExamples, type ExampleResult } from "./examples.js";
export { checkConfig, explainConfig, type CheckResult, type ExplainLine } from "./check.js";
export { handle, type HookInput, type HookOutput } from "./hook.js";
export { DEFAULT_HOOK_COMMAND, installHooks, plannedHooks, SIEVE_MARK, type InstallResult } from "./install.js";
