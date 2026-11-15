// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0004 REQ-0005 REQ-0006 REQ-0020 REQ-0048 REQ-0058 REQ-0063 REQ-0068 REQ-0073 ARC-0002 ARC-0005 ARC-0028 IMP-0005 IMP-0008
// The entry point @evo-auth/core/testing: the in-memory storage adapter, the storage contract suite (ARC-0005, TST-0039) and githubForTesting (ARC-0009).

export {
  DEFAULT_CLOCK_START,
  createMemoryAdapter,
  createMemoryClock,
  defaultStorageSettings,
  type MemoryAdapter,
  type MemoryAdapterOptions,
  type MemoryClock,
  type MemoryJobRunners,
  type MemoryJobs,
  type PendingJob,
} from "./memory-adapter.js";
export { githubForTesting, type GithubTestingOrigins } from "./github.js";
export { memorySender, type MemorySender } from "./email.js";
export {
  runStorageContract,
  type ContractTestApi,
  type StorageContractAdapter,
  type StorageContractOptions,
  type StorageContractReport,
} from "./contract.js";
