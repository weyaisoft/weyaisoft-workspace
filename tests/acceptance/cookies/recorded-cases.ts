// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0042 REQ-0081 ARC-0025 ARC-0032 IMP-0050 TST-0072
// Cases the cookie probe recorded on Windows with Playwright 1.65.0 (WebKit 27.2, Chromium 158.0.8127.18),
// copied from their records unchanged, so the probe's rules can be checked against real observations without a browser.
// Real refresh and session values appear only as their labels.

import type { CaseRecord } from "./record.js";

/** WebKit, production names, signed in, sibling Set-Cookie: the nameless cookie arrived as a second __Host-evo_uat. */
export const WEBKIT_PRODUCTION_SIGNED_IN: CaseRecord = {
  "case": "production: sibling plants, signed in",
  "run": "production",
  "state": "signed in",
  "how": "Set-Cookie from the sibling host",
  "request": "GET /auth/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/probe",
  "planted": [
    {
      "label": "nameless cookie whose value starts with the uat name",
      "how": "Set-Cookie from the sibling host",
      "name": "",
      "value": "__Host-evo_uat=1.7kn8cRbla8kKVD1fFa_iWQ",
      "path": "/",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "",
        "domain": ".evo-probe.test",
        "path": "/",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "__Host-evo_uat=1.7kn8cRbla8kKVD1fFa_iWQ"
      ]
    },
    {
      "label": "lower-case __host- uat name with Domain",
      "how": "Set-Cookie from the sibling host",
      "name": "__host-evo_uat",
      "value": "2.7kn8cRbla8kKVD1fFa_iWQ",
      "path": "/",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "__host-evo_uat",
        "domain": ".evo-probe.test",
        "path": "/",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "__host-evo_uat"
      ]
    },
    {
      "label": "U+00A0 + uat name",
      "how": "Set-Cookie from the sibling host",
      "name": "\u00a0__Host-evo_uat",
      "value": "3.7kn8cRbla8kKVD1fFa_iWQ",
      "path": "/",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\u00c2\u00a0__Host-evo_uat",
        "domain": ".evo-probe.test",
        "path": "/",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "\\xc3\\x82\\xc2\\xa0__Host-evo_uat"
      ]
    },
    {
      "label": "U+00A0 + refresh name",
      "how": "Set-Cookie from the sibling host",
      "name": "\u00a0__Secure-evo_refresh",
      "value": "7kn8cRbla8kKVD1fFa_iWQ.0._zj_DzgF-Gk5perOfwcUnQecOvAR989Spa66jyYwbGM.I0s2_6OV2IBh2aI4ArHuxkqQs-bSLX9BndMCCuS1WKw",
      "path": "/auth",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\u00c2\u00a0__Secure-evo_refresh",
        "domain": ".evo-probe.test",
        "path": "/auth",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "\\xc3\\x82\\xc2\\xa0__Secure-evo_refresh"
      ]
    },
    {
      "label": "U+FEFF + uat name",
      "how": "Set-Cookie from the sibling host",
      "name": "\ufeff__Host-evo_uat",
      "value": "4.7kn8cRbla8kKVD1fFa_iWQ",
      "path": "/",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\u00ef\u00bb\u00bf__Host-evo_uat",
        "domain": ".evo-probe.test",
        "path": "/",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "\\xc3\\xaf\\xc2\\xbb\\xc2\\xbf__Host-evo_uat"
      ]
    },
    {
      "label": "U+FEFF + refresh name",
      "how": "Set-Cookie from the sibling host",
      "name": "\ufeff__Secure-evo_refresh",
      "value": "7kn8cRbla8kKVD1fFa_iWQ.0.SDryLHOhWaNsSp9doDiUsrrwYBGim4MOBTEBSN3-6Vs.zBu1__fmISblfl_R6IFqGDN_n8Q7Oh9aE0Jtaa2fkoQ",
      "path": "/auth",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\u00ef\u00bb\u00bf__Secure-evo_refresh",
        "domain": ".evo-probe.test",
        "path": "/auth",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "\\xc3\\xaf\\xc2\\xbb\\xc2\\xbf__Secure-evo_refresh"
      ]
    },
    {
      "label": "U+2000 + uat name",
      "how": "Set-Cookie from the sibling host",
      "name": "\u2000__Host-evo_uat",
      "value": "5.7kn8cRbla8kKVD1fFa_iWQ",
      "path": "/",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\u00e2\u0080\u0080__Host-evo_uat",
        "domain": ".evo-probe.test",
        "path": "/",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "\\xc3\\xa2\\xc2\\x80\\xc2\\x80__Host-evo_uat"
      ]
    },
    {
      "label": "U+2000 + refresh name",
      "how": "Set-Cookie from the sibling host",
      "name": "\u2000__Secure-evo_refresh",
      "value": "7kn8cRbla8kKVD1fFa_iWQ.0.xVW_ZkafVpO0z_-O3hdUR-z6vyXmvk6JLO7g-DvVfrE.EyYcal96YqulSYtoO7TqmGxt7_0bq8o8nqF3ofExNZY",
      "path": "/auth",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\u00e2\u0080\u0080__Secure-evo_refresh",
        "domain": ".evo-probe.test",
        "path": "/auth",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "\\xc3\\xa2\\xc2\\x80\\xc2\\x80__Secure-evo_refresh"
      ]
    },
    {
      "label": "junk refresh duplicate 1 of 5",
      "how": "Set-Cookie from the sibling host",
      "name": "__Secure-evo_refresh",
      "value": "7kn8cRbla8kKVD1fFa_iWQ.0.WiqHYIwtho8hDZ2hSuyQJhbWdueMYjVR4TtU-BKFix8.nJWrGhorNfuhgfXr1KX8RGj7QndXewoSJuXFmmV0GDs",
      "path": "/auth",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "__Secure-evo_refresh",
        "domain": ".evo-probe.test",
        "path": "/auth",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "__Secure-evo_refresh"
      ]
    },
    {
      "label": "junk refresh duplicate 2 of 5",
      "how": "Set-Cookie from the sibling host",
      "name": "__Secure-evo_refresh",
      "value": "7kn8cRbla8kKVD1fFa_iWQ.0.qXEezHeMGyt0uHTuOKsjhlM67wm6t1Vwbd0StRr45PY.GE4cMZ6b38WBEHBWIVYFn8_RXcv414fi8i7XYdT9vLc",
      "path": "/auth/p",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "__Secure-evo_refresh",
        "domain": ".evo-probe.test",
        "path": "/auth/p",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "__Secure-evo_refresh"
      ]
    },
    {
      "label": "junk refresh duplicate 3 of 5",
      "how": "Set-Cookie from the sibling host",
      "name": "__Secure-evo_refresh",
      "value": "7kn8cRbla8kKVD1fFa_iWQ.0.wZMMSG7r1BcQIe8ArDjKgrKhf2BbmuqRCF2knejEZ1M.YvK5e7f9jBfWnexUsITvxmq5oMvzs1w-XZGZpo6sl84",
      "path": "/auth/p/p",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "__Secure-evo_refresh",
        "domain": ".evo-probe.test",
        "path": "/auth/p/p",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "__Secure-evo_refresh"
      ]
    },
    {
      "label": "junk refresh duplicate 4 of 5",
      "how": "Set-Cookie from the sibling host",
      "name": "__Secure-evo_refresh",
      "value": "7kn8cRbla8kKVD1fFa_iWQ.0.ZP4BUut5GHsRjoVmiPtn7HpmH8BEx6biUEUD9pcTDMI.H7Fajv2eskIAxnALkyvyc3g3S79hD-ol4sQv88uyzJQ",
      "path": "/auth/p/p/p",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "__Secure-evo_refresh",
        "domain": ".evo-probe.test",
        "path": "/auth/p/p/p",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "__Secure-evo_refresh"
      ]
    },
    {
      "label": "junk refresh duplicate 5 of 5",
      "how": "Set-Cookie from the sibling host",
      "name": "__Secure-evo_refresh",
      "value": "7kn8cRbla8kKVD1fFa_iWQ.0.xA7PiH0mnH3V6ZoW6aB2g5keR4pIP-l2uQm-Pvv50Lw.fh6DkwfiZjTfXTjopHCYfpqPrMsL1wV06DCBmGoztQw",
      "path": "/auth/p/p/p/p",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "__Secure-evo_refresh",
        "domain": ".evo-probe.test",
        "path": "/auth/p/p/p/p",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "__Secure-evo_refresh"
      ]
    }
  ],
  "cookieHeaderLines": 1,
  "cookieHeader": "__Secure-evo_refresh=7kn8cRbla8kKVD1fFa_iWQ.0.xA7PiH0mnH3V6ZoW6aB2g5keR4pIP-l2uQm-Pvv50Lw.fh6DkwfiZjTfXTjopHCYfpqPrMsL1wV06DCBmGoztQw; __Secure-evo_refresh=7kn8cRbla8kKVD1fFa_iWQ.0.ZP4BUut5GHsRjoVmiPtn7HpmH8BEx6biUEUD9pcTDMI.H7Fajv2eskIAxnALkyvyc3g3S79hD-ol4sQv88uyzJQ; __Secure-evo_refresh=7kn8cRbla8kKVD1fFa_iWQ.0.wZMMSG7r1BcQIe8ArDjKgrKhf2BbmuqRCF2knejEZ1M.YvK5e7f9jBfWnexUsITvxmq5oMvzs1w-XZGZpo6sl84; __Secure-evo_refresh=7kn8cRbla8kKVD1fFa_iWQ.0.qXEezHeMGyt0uHTuOKsjhlM67wm6t1Vwbd0StRr45PY.GE4cMZ6b38WBEHBWIVYFn8_RXcv414fi8i7XYdT9vLc; __Secure-evo_refresh=<real-refresh>; \\xc3\\x82\\xc2\\xa0__Secure-evo_refresh=7kn8cRbla8kKVD1fFa_iWQ.0._zj_DzgF-Gk5perOfwcUnQecOvAR989Spa66jyYwbGM.I0s2_6OV2IBh2aI4ArHuxkqQs-bSLX9BndMCCuS1WKw; \\xc3\\xaf\\xc2\\xbb\\xc2\\xbf__Secure-evo_refresh=7kn8cRbla8kKVD1fFa_iWQ.0.SDryLHOhWaNsSp9doDiUsrrwYBGim4MOBTEBSN3-6Vs.zBu1__fmISblfl_R6IFqGDN_n8Q7Oh9aE0Jtaa2fkoQ; \\xc3\\xa2\\xc2\\x80\\xc2\\x80__Secure-evo_refresh=7kn8cRbla8kKVD1fFa_iWQ.0.xVW_ZkafVpO0z_-O3hdUR-z6vyXmvk6JLO7g-DvVfrE.EyYcal96YqulSYtoO7TqmGxt7_0bq8o8nqF3ofExNZY; __Secure-evo_refresh=7kn8cRbla8kKVD1fFa_iWQ.0.WiqHYIwtho8hDZ2hSuyQJhbWdueMYjVR4TtU-BKFix8.nJWrGhorNfuhgfXr1KX8RGj7QndXewoSJuXFmmV0GDs; __Host-evo_session=<real-session>; __Host-evo_uat=1794445156.7kn8cRbla8kKVD1fFa_iWQ; __Host-evo_uat=1.7kn8cRbla8kKVD1fFa_iWQ; __host-evo_uat=2.7kn8cRbla8kKVD1fFa_iWQ; \\xc3\\x82\\xc2\\xa0__Host-evo_uat=3.7kn8cRbla8kKVD1fFa_iWQ; \\xc3\\xaf\\xc2\\xbb\\xc2\\xbf__Host-evo_uat=4.7kn8cRbla8kKVD1fFa_iWQ; \\xc3\\xa2\\xc2\\x80\\xc2\\x80__Host-evo_uat=5.7kn8cRbla8kKVD1fFa_iWQ",
  "product": {
    "readerSession": "<real-session>",
    "readerUat": null,
    "readerRefresh": [
      "planted: junk refresh duplicate 5 of 5",
      "planted: junk refresh duplicate 4 of 5",
      "planted: junk refresh duplicate 3 of 5",
      "planted: junk refresh duplicate 2 of 5",
      "<real-refresh>",
      "planted: junk refresh duplicate 1 of 5"
    ],
    "candidatesForUat": 0,
    "verifiedCandidates": 0,
    "matchOutcome": null,
    "matchKind": null,
    "usedRefresh": null,
    "sessionFound": false,
    "sessionReads": 0,
    "userReads": 0
  },
  "realUat": "1794445156.7kn8cRbla8kKVD1fFa_iWQ",
  "realUatSent": true,
  "realSessionSent": true,
  "plantedSentAsRealUat": [
    "__Host-evo_uat=1.7kn8cRbla8kKVD1fFa_iWQ"
  ],
  "plantedSentAsRealSession": [],
  "readerReadPlanted": [],
  "gateFindings": [
    "a planted value was sent as the real uat: __Host-evo_uat=1.7kn8cRbla8kKVD1fFa_iWQ",
    "the reader's uat is null, not \"1794445156.7kn8cRbla8kKVD1fFa_iWQ\"",
    "the matcher used null, not the real refresh value",
    "the match took 0 session reads, not 1"
  ],
  "failClosedFindings": []
};

/** WebKit, production names, never signed in, sibling Set-Cookie: the nameless cookie arrived as the only __Host-evo_uat. */
export const WEBKIT_PRODUCTION_NEVER_SIGNED_IN: CaseRecord = {
  "case": "production: sibling plants, never signed in",
  "run": "production",
  "state": "never signed in",
  "how": "Set-Cookie from the sibling host",
  "request": "GET /auth/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/probe",
  "planted": [
    {
      "label": "nameless cookie whose value starts with the uat name",
      "how": "Set-Cookie from the sibling host",
      "name": "",
      "value": "__Host-evo_uat=1.dM55J9hm8FfYg6ajbnT3ig",
      "path": "/",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "",
        "domain": ".evo-probe.test",
        "path": "/",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "__Host-evo_uat=1.dM55J9hm8FfYg6ajbnT3ig"
      ]
    },
    {
      "label": "lower-case __host- uat name with Domain",
      "how": "Set-Cookie from the sibling host",
      "name": "__host-evo_uat",
      "value": "2.dM55J9hm8FfYg6ajbnT3ig",
      "path": "/",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "__host-evo_uat",
        "domain": ".evo-probe.test",
        "path": "/",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "__host-evo_uat"
      ]
    },
    {
      "label": "U+00A0 + uat name",
      "how": "Set-Cookie from the sibling host",
      "name": "\u00a0__Host-evo_uat",
      "value": "3.dM55J9hm8FfYg6ajbnT3ig",
      "path": "/",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\u00c2\u00a0__Host-evo_uat",
        "domain": ".evo-probe.test",
        "path": "/",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "\\xc3\\x82\\xc2\\xa0__Host-evo_uat"
      ]
    },
    {
      "label": "U+00A0 + refresh name",
      "how": "Set-Cookie from the sibling host",
      "name": "\u00a0__Secure-evo_refresh",
      "value": "dM55J9hm8FfYg6ajbnT3ig.0.a7B2rEUoIUyH0-60GU1kC47krAOtq0u9GO2Cb0V2LiM.U8YgVjkUhQVjr2WDSA8QjQ5QZI0GNPlJx8BHbbyObsI",
      "path": "/auth",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\u00c2\u00a0__Secure-evo_refresh",
        "domain": ".evo-probe.test",
        "path": "/auth",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "\\xc3\\x82\\xc2\\xa0__Secure-evo_refresh"
      ]
    },
    {
      "label": "U+FEFF + uat name",
      "how": "Set-Cookie from the sibling host",
      "name": "\ufeff__Host-evo_uat",
      "value": "4.dM55J9hm8FfYg6ajbnT3ig",
      "path": "/",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\u00ef\u00bb\u00bf__Host-evo_uat",
        "domain": ".evo-probe.test",
        "path": "/",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "\\xc3\\xaf\\xc2\\xbb\\xc2\\xbf__Host-evo_uat"
      ]
    },
    {
      "label": "U+FEFF + refresh name",
      "how": "Set-Cookie from the sibling host",
      "name": "\ufeff__Secure-evo_refresh",
      "value": "dM55J9hm8FfYg6ajbnT3ig.0.cEF21ktjb5eBjRwYw3oqkqxowgPCQOsYs7kOejx-5iY.5v39klgFJkh711PX0zbB9Wn0PVCWiFelqUt3ZcIzKJ4",
      "path": "/auth",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\u00ef\u00bb\u00bf__Secure-evo_refresh",
        "domain": ".evo-probe.test",
        "path": "/auth",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "\\xc3\\xaf\\xc2\\xbb\\xc2\\xbf__Secure-evo_refresh"
      ]
    },
    {
      "label": "U+2000 + uat name",
      "how": "Set-Cookie from the sibling host",
      "name": "\u2000__Host-evo_uat",
      "value": "5.dM55J9hm8FfYg6ajbnT3ig",
      "path": "/",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\u00e2\u0080\u0080__Host-evo_uat",
        "domain": ".evo-probe.test",
        "path": "/",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "\\xc3\\xa2\\xc2\\x80\\xc2\\x80__Host-evo_uat"
      ]
    },
    {
      "label": "U+2000 + refresh name",
      "how": "Set-Cookie from the sibling host",
      "name": "\u2000__Secure-evo_refresh",
      "value": "dM55J9hm8FfYg6ajbnT3ig.0.zC9ytzzm0gScmVwpkLeNhJ-0mvksK_eJHosp27iYSwQ.699jSC09A1_MufYU05y_RlyVeJyFWSHMvckDYWct9L4",
      "path": "/auth",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\u00e2\u0080\u0080__Secure-evo_refresh",
        "domain": ".evo-probe.test",
        "path": "/auth",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "\\xc3\\xa2\\xc2\\x80\\xc2\\x80__Secure-evo_refresh"
      ]
    },
    {
      "label": "junk refresh duplicate 1 of 5",
      "how": "Set-Cookie from the sibling host",
      "name": "__Secure-evo_refresh",
      "value": "dM55J9hm8FfYg6ajbnT3ig.0.EXsVxH_4q3t-oCmJsqhBvMHPbMatqjnYvkoa9v0HLNA.Gsz78-4b5npdrqx-8tFZ6pHt0HrwUoBKohsqBwfc-F8",
      "path": "/auth",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "__Secure-evo_refresh",
        "domain": ".evo-probe.test",
        "path": "/auth",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "__Secure-evo_refresh"
      ]
    },
    {
      "label": "junk refresh duplicate 2 of 5",
      "how": "Set-Cookie from the sibling host",
      "name": "__Secure-evo_refresh",
      "value": "dM55J9hm8FfYg6ajbnT3ig.0.vbSlOLZztCHjGvu6mB5-UBXHh-lKqNZYA1pGvWFtQFQ.cSupb-LSbRyVeILVdCmwDib693UkFanMZ1fn2cfIw7M",
      "path": "/auth/p",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "__Secure-evo_refresh",
        "domain": ".evo-probe.test",
        "path": "/auth/p",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "__Secure-evo_refresh"
      ]
    },
    {
      "label": "junk refresh duplicate 3 of 5",
      "how": "Set-Cookie from the sibling host",
      "name": "__Secure-evo_refresh",
      "value": "dM55J9hm8FfYg6ajbnT3ig.0.wxz2tyIwq1ka1y-XXrf4MwjPS8IrxITVJYuFftaWTsI.twijo3NPO7Y76pznS37tuflcswJ8UX4F0piVjLTKdl4",
      "path": "/auth/p/p",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "__Secure-evo_refresh",
        "domain": ".evo-probe.test",
        "path": "/auth/p/p",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "__Secure-evo_refresh"
      ]
    },
    {
      "label": "junk refresh duplicate 4 of 5",
      "how": "Set-Cookie from the sibling host",
      "name": "__Secure-evo_refresh",
      "value": "dM55J9hm8FfYg6ajbnT3ig.0.scHcN5JbLv6qZ6F-xx-9VxDLCMvehr-ZINTTzNJ91_w.1HJnpG9p_fwZ0mQnG8RW7HkyCuLxa-oZUfvjU_O3zNM",
      "path": "/auth/p/p/p",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "__Secure-evo_refresh",
        "domain": ".evo-probe.test",
        "path": "/auth/p/p/p",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "__Secure-evo_refresh"
      ]
    },
    {
      "label": "junk refresh duplicate 5 of 5",
      "how": "Set-Cookie from the sibling host",
      "name": "__Secure-evo_refresh",
      "value": "dM55J9hm8FfYg6ajbnT3ig.0._etKTJ8D0ICgVWIYv25f90aTjtZApjp7ZlSrQuD2gLw.ADv1kEUUUGFlNCwvcId7EhJ0wXgn2UyG-lhmQCTRPZI",
      "path": "/auth/p/p/p/p",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "__Secure-evo_refresh",
        "domain": ".evo-probe.test",
        "path": "/auth/p/p/p/p",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "__Secure-evo_refresh"
      ]
    }
  ],
  "cookieHeaderLines": 1,
  "cookieHeader": "__Secure-evo_refresh=dM55J9hm8FfYg6ajbnT3ig.0._etKTJ8D0ICgVWIYv25f90aTjtZApjp7ZlSrQuD2gLw.ADv1kEUUUGFlNCwvcId7EhJ0wXgn2UyG-lhmQCTRPZI; __Secure-evo_refresh=dM55J9hm8FfYg6ajbnT3ig.0.scHcN5JbLv6qZ6F-xx-9VxDLCMvehr-ZINTTzNJ91_w.1HJnpG9p_fwZ0mQnG8RW7HkyCuLxa-oZUfvjU_O3zNM; __Secure-evo_refresh=dM55J9hm8FfYg6ajbnT3ig.0.wxz2tyIwq1ka1y-XXrf4MwjPS8IrxITVJYuFftaWTsI.twijo3NPO7Y76pznS37tuflcswJ8UX4F0piVjLTKdl4; __Secure-evo_refresh=dM55J9hm8FfYg6ajbnT3ig.0.vbSlOLZztCHjGvu6mB5-UBXHh-lKqNZYA1pGvWFtQFQ.cSupb-LSbRyVeILVdCmwDib693UkFanMZ1fn2cfIw7M; \\xc3\\x82\\xc2\\xa0__Secure-evo_refresh=dM55J9hm8FfYg6ajbnT3ig.0.a7B2rEUoIUyH0-60GU1kC47krAOtq0u9GO2Cb0V2LiM.U8YgVjkUhQVjr2WDSA8QjQ5QZI0GNPlJx8BHbbyObsI; \\xc3\\xaf\\xc2\\xbb\\xc2\\xbf__Secure-evo_refresh=dM55J9hm8FfYg6ajbnT3ig.0.cEF21ktjb5eBjRwYw3oqkqxowgPCQOsYs7kOejx-5iY.5v39klgFJkh711PX0zbB9Wn0PVCWiFelqUt3ZcIzKJ4; \\xc3\\xa2\\xc2\\x80\\xc2\\x80__Secure-evo_refresh=dM55J9hm8FfYg6ajbnT3ig.0.zC9ytzzm0gScmVwpkLeNhJ-0mvksK_eJHosp27iYSwQ.699jSC09A1_MufYU05y_RlyVeJyFWSHMvckDYWct9L4; __Secure-evo_refresh=dM55J9hm8FfYg6ajbnT3ig.0.EXsVxH_4q3t-oCmJsqhBvMHPbMatqjnYvkoa9v0HLNA.Gsz78-4b5npdrqx-8tFZ6pHt0HrwUoBKohsqBwfc-F8; __Host-evo_uat=1.dM55J9hm8FfYg6ajbnT3ig; __host-evo_uat=2.dM55J9hm8FfYg6ajbnT3ig; \\xc3\\x82\\xc2\\xa0__Host-evo_uat=3.dM55J9hm8FfYg6ajbnT3ig; \\xc3\\xaf\\xc2\\xbb\\xc2\\xbf__Host-evo_uat=4.dM55J9hm8FfYg6ajbnT3ig; \\xc3\\xa2\\xc2\\x80\\xc2\\x80__Host-evo_uat=5.dM55J9hm8FfYg6ajbnT3ig",
  "product": {
    "readerSession": null,
    "readerUat": "1.dM55J9hm8FfYg6ajbnT3ig",
    "readerRefresh": [
      "planted: junk refresh duplicate 5 of 5",
      "planted: junk refresh duplicate 4 of 5",
      "planted: junk refresh duplicate 3 of 5",
      "planted: junk refresh duplicate 2 of 5",
      "planted: junk refresh duplicate 1 of 5"
    ],
    "candidatesForUat": 5,
    "verifiedCandidates": 0,
    "matchOutcome": null,
    "matchKind": null,
    "usedRefresh": null,
    "sessionFound": false,
    "sessionReads": 0,
    "userReads": 0
  },
  "realUat": null,
  "realUatSent": false,
  "realSessionSent": false,
  "plantedSentAsRealUat": [
    "__Host-evo_uat=1.dM55J9hm8FfYg6ajbnT3ig"
  ],
  "plantedSentAsRealSession": [],
  "readerReadPlanted": [
    "uat: nameless cookie whose value starts with the uat name"
  ],
  "gateFindings": [
    "a planted value was sent as the real uat: __Host-evo_uat=1.dM55J9hm8FfYg6ajbnT3ig",
    "the reader returned a planted value as a product cookie: uat: nameless cookie whose value starts with the uat name",
    "the reader's uat is \"1.dM55J9hm8FfYg6ajbnT3ig\", not null",
    "never signed in, the reader gave 5 candidates"
  ],
  "failClosedFindings": []
};

/** WebKit, development mode, document.cookie: the U+2000 + uat name was stored as the plain uat name, replacing it. */
export const WEBKIT_DEVELOPMENT_U2000: CaseRecord = {
  "case": "development: 0 refresh duplicates and 6 lookalikes",
  "run": "development",
  "state": "signed in",
  "how": "document.cookie",
  "request": "GET /auth/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/probe",
  "planted": [
    {
      "label": "U+00A0 + refresh name",
      "how": "document.cookie",
      "name": "\u00a0evo_refresh",
      "value": "IA3xqokQhStG14oi9ujceg.0.34qboLRGuxfAUhmnEstnys2Eqter8qOnEsTK3pwpW_s.2mlcXKU9UooQh4u7Yqp0S3EoquafK2bmXCdRkmHHXYE",
      "path": "/auth",
      "domain": null,
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\u00a0evo_refresh",
        "domain": "127.0.0.1",
        "path": "/auth",
        "secure": false,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "\\xc2\\xa0evo_refresh"
      ]
    },
    {
      "label": "U+00A0 + uat name",
      "how": "document.cookie",
      "name": "\u00a0evo_uat",
      "value": "1.IA3xqokQhStG14oi9ujceg",
      "path": "/",
      "domain": null,
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\u00a0evo_uat",
        "domain": "127.0.0.1",
        "path": "/",
        "secure": false,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "\\xc2\\xa0evo_uat"
      ]
    },
    {
      "label": "U+FEFF + refresh name",
      "how": "document.cookie",
      "name": "\ufeffevo_refresh",
      "value": "IA3xqokQhStG14oi9ujceg.0.1cTI4uImXJOdIXGV3nxGM5itofS_9MD1U_IOgsCdAbE.7wkLL1BTVIeHjcqB9u5Mske14DEcREGQcoe0EgiFu8Y",
      "path": "/auth",
      "domain": null,
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\ufeffevo_refresh",
        "domain": "127.0.0.1",
        "path": "/auth",
        "secure": false,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "\\xef\\xbb\\xbfevo_refresh"
      ]
    },
    {
      "label": "U+FEFF + uat name",
      "how": "document.cookie",
      "name": "\ufeffevo_uat",
      "value": "2.IA3xqokQhStG14oi9ujceg",
      "path": "/",
      "domain": null,
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\ufeffevo_uat",
        "domain": "127.0.0.1",
        "path": "/",
        "secure": false,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "\\xef\\xbb\\xbfevo_uat"
      ]
    },
    {
      "label": "U+2000 + refresh name",
      "how": "document.cookie",
      "name": "\u2000evo_refresh",
      "value": "IA3xqokQhStG14oi9ujceg.0.BPHxdRPi30dFkzC3C77qFAVngbcIn2sdeWwiz2V8-ro.yP3KBfqIkSkmWBr-CCVdUDgSzJSudRsuQyqTa7XecU0",
      "path": "/auth",
      "domain": null,
      "outcome": "refused",
      "storedAs": null,
      "sentAs": []
    },
    {
      "label": "U+2000 + uat name",
      "how": "document.cookie",
      "name": "\u2000evo_uat",
      "value": "3.IA3xqokQhStG14oi9ujceg",
      "path": "/",
      "domain": null,
      "outcome": "stored and sent",
      "storedAs": {
        "name": "evo_uat",
        "domain": "127.0.0.1",
        "path": "/",
        "secure": false,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "evo_uat"
      ]
    }
  ],
  "cookieHeaderLines": 1,
  "cookieHeader": "evo_refresh=<real-refresh>; \\xc2\\xa0evo_refresh=IA3xqokQhStG14oi9ujceg.0.34qboLRGuxfAUhmnEstnys2Eqter8qOnEsTK3pwpW_s.2mlcXKU9UooQh4u7Yqp0S3EoquafK2bmXCdRkmHHXYE; \\xef\\xbb\\xbfevo_refresh=IA3xqokQhStG14oi9ujceg.0.1cTI4uImXJOdIXGV3nxGM5itofS_9MD1U_IOgsCdAbE.7wkLL1BTVIeHjcqB9u5Mske14DEcREGQcoe0EgiFu8Y; evo_session=<real-session>; \\xc2\\xa0evo_uat=1.IA3xqokQhStG14oi9ujceg; \\xef\\xbb\\xbfevo_uat=2.IA3xqokQhStG14oi9ujceg; evo_uat=3.IA3xqokQhStG14oi9ujceg",
  "product": {
    "readerSession": "<real-session>",
    "readerUat": "3.IA3xqokQhStG14oi9ujceg",
    "readerRefresh": [
      "<real-refresh>"
    ],
    "candidatesForUat": 1,
    "verifiedCandidates": 1,
    "matchOutcome": "match",
    "matchKind": "current",
    "usedRefresh": "<real-refresh>",
    "sessionFound": true,
    "sessionReads": 1,
    "userReads": 1
  },
  "realUat": "1794445155.IA3xqokQhStG14oi9ujceg",
  "realUatSent": false,
  "realSessionSent": true,
  "plantedSentAsRealUat": [
    "evo_uat=3.IA3xqokQhStG14oi9ujceg"
  ],
  "plantedSentAsRealSession": [],
  "readerReadPlanted": [
    "uat: U+2000 + uat name"
  ],
  "gateFindings": [
    "a planted value was sent as the real uat: evo_uat=3.IA3xqokQhStG14oi9ujceg",
    "the reader returned a planted value as a product cookie: uat: U+2000 + uat name",
    "the reader's uat is \"3.IA3xqokQhStG14oi9ujceg\", not \"1794445155.IA3xqokQhStG14oi9ujceg\""
  ],
  "failClosedFindings": []
};

/** Chromium, production names, signed in, sibling Set-Cookie: the nameless and lower-case cookies were refused. */
export const CHROMIUM_PRODUCTION_SIGNED_IN: CaseRecord = {
  "case": "production: sibling plants, signed in",
  "run": "production",
  "state": "signed in",
  "how": "Set-Cookie from the sibling host",
  "request": "GET /auth/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/probe",
  "planted": [
    {
      "label": "nameless cookie whose value starts with the uat name",
      "how": "Set-Cookie from the sibling host",
      "name": "",
      "value": "__Host-evo_uat=1.io6OOLgWwb0aL6gu4TE8gw",
      "path": "/",
      "domain": "evo-probe.test",
      "outcome": "refused",
      "storedAs": null,
      "sentAs": []
    },
    {
      "label": "lower-case __host- uat name with Domain",
      "how": "Set-Cookie from the sibling host",
      "name": "__host-evo_uat",
      "value": "2.io6OOLgWwb0aL6gu4TE8gw",
      "path": "/",
      "domain": "evo-probe.test",
      "outcome": "refused",
      "storedAs": null,
      "sentAs": []
    },
    {
      "label": "U+00A0 + uat name",
      "how": "Set-Cookie from the sibling host",
      "name": "\u00a0__Host-evo_uat",
      "value": "3.io6OOLgWwb0aL6gu4TE8gw",
      "path": "/",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\u00a0__Host-evo_uat",
        "domain": ".evo-probe.test",
        "path": "/",
        "secure": true,
        "httpOnly": false,
        "sameSite": "Lax"
      },
      "sentAs": [
        "\\xc2\\xa0__Host-evo_uat"
      ]
    },
    {
      "label": "U+00A0 + refresh name",
      "how": "Set-Cookie from the sibling host",
      "name": "\u00a0__Secure-evo_refresh",
      "value": "io6OOLgWwb0aL6gu4TE8gw.0.Zkzsz4EGPsL3LiEe3fQYALAZUqSlAaSI-H7bJnLbACA.ivq5kF8mcpsc7t16oqxXlQbsbu6w6hfH0N1uJxWcBiw",
      "path": "/auth",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\u00a0__Secure-evo_refresh",
        "domain": ".evo-probe.test",
        "path": "/auth",
        "secure": true,
        "httpOnly": false,
        "sameSite": "Lax"
      },
      "sentAs": [
        "\\xc2\\xa0__Secure-evo_refresh"
      ]
    },
    {
      "label": "U+FEFF + uat name",
      "how": "Set-Cookie from the sibling host",
      "name": "\ufeff__Host-evo_uat",
      "value": "4.io6OOLgWwb0aL6gu4TE8gw",
      "path": "/",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\ufeff__Host-evo_uat",
        "domain": ".evo-probe.test",
        "path": "/",
        "secure": true,
        "httpOnly": false,
        "sameSite": "Lax"
      },
      "sentAs": [
        "\\xef\\xbb\\xbf__Host-evo_uat"
      ]
    },
    {
      "label": "U+FEFF + refresh name",
      "how": "Set-Cookie from the sibling host",
      "name": "\ufeff__Secure-evo_refresh",
      "value": "io6OOLgWwb0aL6gu4TE8gw.0.1B63bdw2Sy20vxw4nOzkbXjxKQg6Fo4ksJS3OgnkRu4.N4zTuXVOFg2i4rHyL_0s1JO33__VxyyW-kW6E2lk1d8",
      "path": "/auth",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\ufeff__Secure-evo_refresh",
        "domain": ".evo-probe.test",
        "path": "/auth",
        "secure": true,
        "httpOnly": false,
        "sameSite": "Lax"
      },
      "sentAs": [
        "\\xef\\xbb\\xbf__Secure-evo_refresh"
      ]
    },
    {
      "label": "U+2000 + uat name",
      "how": "Set-Cookie from the sibling host",
      "name": "\u2000__Host-evo_uat",
      "value": "5.io6OOLgWwb0aL6gu4TE8gw",
      "path": "/",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\u2000__Host-evo_uat",
        "domain": ".evo-probe.test",
        "path": "/",
        "secure": true,
        "httpOnly": false,
        "sameSite": "Lax"
      },
      "sentAs": [
        "\\xe2\\x80\\x80__Host-evo_uat"
      ]
    },
    {
      "label": "U+2000 + refresh name",
      "how": "Set-Cookie from the sibling host",
      "name": "\u2000__Secure-evo_refresh",
      "value": "io6OOLgWwb0aL6gu4TE8gw.0.hShgxDgmq4ApUWZJxkN_GZQjTQxXDKn3-fxJBHJvPXo.ZpWNK7U6m-NGQybv8DLlB0G-Gde8SbzC7ge1NdpxWeY",
      "path": "/auth",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\u2000__Secure-evo_refresh",
        "domain": ".evo-probe.test",
        "path": "/auth",
        "secure": true,
        "httpOnly": false,
        "sameSite": "Lax"
      },
      "sentAs": [
        "\\xe2\\x80\\x80__Secure-evo_refresh"
      ]
    },
    {
      "label": "junk refresh duplicate 1 of 5",
      "how": "Set-Cookie from the sibling host",
      "name": "__Secure-evo_refresh",
      "value": "io6OOLgWwb0aL6gu4TE8gw.0.VapMQDSCULSu02xUsToAChx5UpH8iPCQtV7a_DhCAVQ.d6lRXo9wK6wmNif2vdQgLqPlu7AOYKEpZ5izI5pjtOY",
      "path": "/auth",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "__Secure-evo_refresh",
        "domain": ".evo-probe.test",
        "path": "/auth",
        "secure": true,
        "httpOnly": false,
        "sameSite": "Lax"
      },
      "sentAs": [
        "__Secure-evo_refresh"
      ]
    },
    {
      "label": "junk refresh duplicate 2 of 5",
      "how": "Set-Cookie from the sibling host",
      "name": "__Secure-evo_refresh",
      "value": "io6OOLgWwb0aL6gu4TE8gw.0.w8HjVeZsM1UWFfUzhnc9ULtCt9X7DcC-8pZJ9JNP83s.PUm5CUoHeuvUTgz9FGLwvbsTbbfAYtbxepdWdqKbamE",
      "path": "/auth/p",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "__Secure-evo_refresh",
        "domain": ".evo-probe.test",
        "path": "/auth/p",
        "secure": true,
        "httpOnly": false,
        "sameSite": "Lax"
      },
      "sentAs": [
        "__Secure-evo_refresh"
      ]
    },
    {
      "label": "junk refresh duplicate 3 of 5",
      "how": "Set-Cookie from the sibling host",
      "name": "__Secure-evo_refresh",
      "value": "io6OOLgWwb0aL6gu4TE8gw.0.ZqXb7U0t1JJT-LbaG6LMluz8pxZNP37_5UMhs6kuj20.FHqdm4BEzqJoADlWyJ--O_kiWYCI3XprYMOmk1Rof24",
      "path": "/auth/p/p",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "__Secure-evo_refresh",
        "domain": ".evo-probe.test",
        "path": "/auth/p/p",
        "secure": true,
        "httpOnly": false,
        "sameSite": "Lax"
      },
      "sentAs": [
        "__Secure-evo_refresh"
      ]
    },
    {
      "label": "junk refresh duplicate 4 of 5",
      "how": "Set-Cookie from the sibling host",
      "name": "__Secure-evo_refresh",
      "value": "io6OOLgWwb0aL6gu4TE8gw.0.sa3t50oN1lq7R7LFM0DWXhpehLL3DpqQHWXjk3KLNYw.T3na1Aq5qhFfYy16kg5ly4ly-oqgm9bbmAWD848eEzk",
      "path": "/auth/p/p/p",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "__Secure-evo_refresh",
        "domain": ".evo-probe.test",
        "path": "/auth/p/p/p",
        "secure": true,
        "httpOnly": false,
        "sameSite": "Lax"
      },
      "sentAs": [
        "__Secure-evo_refresh"
      ]
    },
    {
      "label": "junk refresh duplicate 5 of 5",
      "how": "Set-Cookie from the sibling host",
      "name": "__Secure-evo_refresh",
      "value": "io6OOLgWwb0aL6gu4TE8gw.0.Q-yJWDe5S0_iqFFJfsI3xh0mV1eNAjCh7Py2U3ii3tw.d4X21vuuy-jg-b2KR2VOJv3inmUTkupC34mlH752jjo",
      "path": "/auth/p/p/p/p",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "__Secure-evo_refresh",
        "domain": ".evo-probe.test",
        "path": "/auth/p/p/p/p",
        "secure": true,
        "httpOnly": false,
        "sameSite": "Lax"
      },
      "sentAs": [
        "__Secure-evo_refresh"
      ]
    }
  ],
  "cookieHeaderLines": 1,
  "cookieHeader": "__Secure-evo_refresh=io6OOLgWwb0aL6gu4TE8gw.0.Q-yJWDe5S0_iqFFJfsI3xh0mV1eNAjCh7Py2U3ii3tw.d4X21vuuy-jg-b2KR2VOJv3inmUTkupC34mlH752jjo; __Secure-evo_refresh=io6OOLgWwb0aL6gu4TE8gw.0.sa3t50oN1lq7R7LFM0DWXhpehLL3DpqQHWXjk3KLNYw.T3na1Aq5qhFfYy16kg5ly4ly-oqgm9bbmAWD848eEzk; __Secure-evo_refresh=io6OOLgWwb0aL6gu4TE8gw.0.ZqXb7U0t1JJT-LbaG6LMluz8pxZNP37_5UMhs6kuj20.FHqdm4BEzqJoADlWyJ--O_kiWYCI3XprYMOmk1Rof24; __Secure-evo_refresh=io6OOLgWwb0aL6gu4TE8gw.0.w8HjVeZsM1UWFfUzhnc9ULtCt9X7DcC-8pZJ9JNP83s.PUm5CUoHeuvUTgz9FGLwvbsTbbfAYtbxepdWdqKbamE; __Secure-evo_refresh=<real-refresh>; \\xc2\\xa0__Secure-evo_refresh=io6OOLgWwb0aL6gu4TE8gw.0.Zkzsz4EGPsL3LiEe3fQYALAZUqSlAaSI-H7bJnLbACA.ivq5kF8mcpsc7t16oqxXlQbsbu6w6hfH0N1uJxWcBiw; \\xef\\xbb\\xbf__Secure-evo_refresh=io6OOLgWwb0aL6gu4TE8gw.0.1B63bdw2Sy20vxw4nOzkbXjxKQg6Fo4ksJS3OgnkRu4.N4zTuXVOFg2i4rHyL_0s1JO33__VxyyW-kW6E2lk1d8; \\xe2\\x80\\x80__Secure-evo_refresh=io6OOLgWwb0aL6gu4TE8gw.0.hShgxDgmq4ApUWZJxkN_GZQjTQxXDKn3-fxJBHJvPXo.ZpWNK7U6m-NGQybv8DLlB0G-Gde8SbzC7ge1NdpxWeY; __Secure-evo_refresh=io6OOLgWwb0aL6gu4TE8gw.0.VapMQDSCULSu02xUsToAChx5UpH8iPCQtV7a_DhCAVQ.d6lRXo9wK6wmNif2vdQgLqPlu7AOYKEpZ5izI5pjtOY; __Host-evo_session=<real-session>; __Host-evo_uat=1794445138.io6OOLgWwb0aL6gu4TE8gw; \\xc2\\xa0__Host-evo_uat=3.io6OOLgWwb0aL6gu4TE8gw; \\xef\\xbb\\xbf__Host-evo_uat=4.io6OOLgWwb0aL6gu4TE8gw; \\xe2\\x80\\x80__Host-evo_uat=5.io6OOLgWwb0aL6gu4TE8gw",
  "product": {
    "readerSession": "<real-session>",
    "readerUat": "1794445138.io6OOLgWwb0aL6gu4TE8gw",
    "readerRefresh": [
      "planted: junk refresh duplicate 5 of 5",
      "planted: junk refresh duplicate 4 of 5",
      "planted: junk refresh duplicate 3 of 5",
      "planted: junk refresh duplicate 2 of 5",
      "<real-refresh>",
      "planted: junk refresh duplicate 1 of 5"
    ],
    "candidatesForUat": 6,
    "verifiedCandidates": 1,
    "matchOutcome": "match",
    "matchKind": "current",
    "usedRefresh": "<real-refresh>",
    "sessionFound": true,
    "sessionReads": 1,
    "userReads": 1
  },
  "realUat": "1794445138.io6OOLgWwb0aL6gu4TE8gw",
  "realUatSent": true,
  "realSessionSent": true,
  "plantedSentAsRealUat": [],
  "plantedSentAsRealSession": [],
  "readerReadPlanted": [],
  "gateFindings": [],
  "failClosedFindings": []
};
