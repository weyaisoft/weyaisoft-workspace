<!-- trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0062 REQ-0054 ARC-0038 REQ-0082 REQ-0084 REQ-0087 REQ-0089 ARC-0015 REQ-0005 IMP-0048 TST-0032 TST-0056 -->
# Security policy

## Reporting a vulnerability

Report a vulnerability privately through GitHub security advisories: open the repository's Security tab and choose "Report a vulnerability". Do not open a public issue or pull request for it, and do not post it anywhere public before a fix is out.

Private reporting needs the project's repository to be published on GitHub. Until it is, there is no public place to report to, and no announcement of the project has been made.

## Versions that get fixes

Before 1.0.0, only the latest release gets security fixes. If you run an older release, upgrade to the latest one to get a fix.

## What happens to a report

1. The report is acknowledged.
2. The fix is made and shipped in a new release.
3. Once the fix is out, the vulnerability is disclosed in a security advisory.

No response time is promised for any step.

## What to include

Say which package and version you ran, what you did, what happened and what you expected. Never include a real secret, key or token in a report; describe where it sits instead.

`docs/security-model.md` lists the limits of the design that are already known and are not treated as vulnerabilities.
