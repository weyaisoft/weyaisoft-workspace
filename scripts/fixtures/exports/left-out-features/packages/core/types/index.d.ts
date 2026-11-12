// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0006 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0036 REQ-0038 REQ-0039 REQ-0040 REQ-0070 REQ-0071 ARC-0024 ARC-0025 IMP-0024 TST-0063
export declare function createAuth(): void;
export declare function createGetAuth(config: string): () => void;
export declare const createAuthProxy: () => void;
export interface Auth {
  readonly handler: () => void;
  readonly allowedOrigins: RegExp[];
}
export declare function createDashboard(): void;
export declare const webhookSigner: () => void;
export interface Organisation {
  readonly id: string;
}
export declare function passkeyLogin(): void;
