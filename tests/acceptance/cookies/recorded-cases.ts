// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0042 REQ-0081 ARC-0025 ARC-0032 IMP-0050 TST-0072
// Cases the cookie probe recorded on Windows with Playwright 1.65.0 (Chromium 158.0.8127.18, Firefox 159.0,
// WebKit 27.2) on a working tree based on commit 501bc3a, copied from their records unchanged, so the probe's rules and the way it
// derives a case's facts can be checked against real observations without a browser. Real refresh and session values
// appear only as their labels.

import type { CaseRecord } from "./record.js";

/** Chromium, production names, signed in, sibling Set-Cookie: every nameless and lower-case plant refused. */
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
      "value": "__Host-evo_uat=1.w-7l50cd7WEozzS-KraGxw",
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
      "value": "2.w-7l50cd7WEozzS-KraGxw",
      "path": "/",
      "domain": "evo-probe.test",
      "outcome": "refused",
      "storedAs": null,
      "sentAs": []
    },
    {
      "label": "nameless cookie whose value starts with the session name",
      "how": "Set-Cookie from the sibling host",
      "name": "",
      "value": "__Host-evo_session=eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmb3JnZWQifQ.WNHQTURvZADAK-mIW7peNeLSXrBGKclpLZEMDxu9oBaRmEnhe0mQFgDIYOPqww6aPI7ZUFrCzUPKltHTy34lwg",
      "path": "/auth",
      "domain": "evo-probe.test",
      "outcome": "refused",
      "storedAs": null,
      "sentAs": []
    },
    {
      "label": "lower-case __host- session name with Domain",
      "how": "Set-Cookie from the sibling host",
      "name": "__host-evo_session",
      "value": "eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmb3JnZWQifQ.v5LmuoRCqQDZneahwkI70jXaZbYD-8417wkDchFqB-p5A5VINhaXfOvmd1LE5C599xj72QwRUuXKn2MULfARwQ",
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
      "value": "3.w-7l50cd7WEozzS-KraGxw",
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
      "value": "w-7l50cd7WEozzS-KraGxw.0.L5fODZOGr8NZTXfI9ZM5lvsmO3OntipV8YtsrymgFMs.8Xy9u4JhlX1159tCG8OQ0YKLY97xEVEB6hFZg88ms98",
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
      "value": "4.w-7l50cd7WEozzS-KraGxw",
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
      "value": "w-7l50cd7WEozzS-KraGxw.0.QTS4p-moUdnJ3oGRTyCQxExakbmbh_xGlrgwfNDIiZE.cqw7ZPEHpoM3ZjXFYz77Qkfd4f7p5AobpEk0d7SjcmU",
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
      "value": "5.w-7l50cd7WEozzS-KraGxw",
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
      "value": "w-7l50cd7WEozzS-KraGxw.0.X7yzT8cEvMbWd3Xg4qkoqMREQ_MsbU1qvHBBTaF7-hc.Z2PhjOcoB2UCphqJCAOogz-_-W7Ejh-4IlOusC99bDo",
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
      "value": "w-7l50cd7WEozzS-KraGxw.0.Ojx9DH4rw6BqZo4U0WYBBA-0zqyXgZtnPuJ4yh-gXj8.40YwAvRlGTsdT0Y8HFKJqmKUSn4dBoqRUrCJ-iC-qMQ",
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
      "value": "w-7l50cd7WEozzS-KraGxw.0.-mXnYOSmVkVgr1s2m3IONPXZ5SHMJK8YuIPfHkOTnZI.4llA_PVc9X7alAW3YMIPoIBKpuSUHXcPUrDLN0FF16U",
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
      "value": "w-7l50cd7WEozzS-KraGxw.0.RGcareXG4D2RgcxuWt45KbrqPovnUXQNT1v-Zyw4-II.n6X-UIxJMnkjZbEJEsEZXHQ0SqAwV3PpDPYvN4KgPI4",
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
      "value": "w-7l50cd7WEozzS-KraGxw.0.eoKuy6iw-HBdbAK6kxNIOMBV89ixL5rPnpkQc8VsUt0.VbpZZvdfDvtxU6yiLnzIZyKEnvqYjqjH1ic6aJTAQRk",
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
      "value": "w-7l50cd7WEozzS-KraGxw.0.eCxCb_pTTaFKUlIpsCd125GqpxmKTwpVs-wPNrKttQc.9OGYw4Ac1ufxRAmSOWfNRezGt9n8hPuJK_KBPdOTTl4",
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
  "cookieHeader": "__Secure-evo_refresh=w-7l50cd7WEozzS-KraGxw.0.eCxCb_pTTaFKUlIpsCd125GqpxmKTwpVs-wPNrKttQc.9OGYw4Ac1ufxRAmSOWfNRezGt9n8hPuJK_KBPdOTTl4; __Secure-evo_refresh=w-7l50cd7WEozzS-KraGxw.0.eoKuy6iw-HBdbAK6kxNIOMBV89ixL5rPnpkQc8VsUt0.VbpZZvdfDvtxU6yiLnzIZyKEnvqYjqjH1ic6aJTAQRk; __Secure-evo_refresh=w-7l50cd7WEozzS-KraGxw.0.RGcareXG4D2RgcxuWt45KbrqPovnUXQNT1v-Zyw4-II.n6X-UIxJMnkjZbEJEsEZXHQ0SqAwV3PpDPYvN4KgPI4; __Secure-evo_refresh=w-7l50cd7WEozzS-KraGxw.0.-mXnYOSmVkVgr1s2m3IONPXZ5SHMJK8YuIPfHkOTnZI.4llA_PVc9X7alAW3YMIPoIBKpuSUHXcPUrDLN0FF16U; __Secure-evo_refresh=<real-refresh>; \\xc2\\xa0__Secure-evo_refresh=w-7l50cd7WEozzS-KraGxw.0.L5fODZOGr8NZTXfI9ZM5lvsmO3OntipV8YtsrymgFMs.8Xy9u4JhlX1159tCG8OQ0YKLY97xEVEB6hFZg88ms98; \\xef\\xbb\\xbf__Secure-evo_refresh=w-7l50cd7WEozzS-KraGxw.0.QTS4p-moUdnJ3oGRTyCQxExakbmbh_xGlrgwfNDIiZE.cqw7ZPEHpoM3ZjXFYz77Qkfd4f7p5AobpEk0d7SjcmU; \\xe2\\x80\\x80__Secure-evo_refresh=w-7l50cd7WEozzS-KraGxw.0.X7yzT8cEvMbWd3Xg4qkoqMREQ_MsbU1qvHBBTaF7-hc.Z2PhjOcoB2UCphqJCAOogz-_-W7Ejh-4IlOusC99bDo; __Secure-evo_refresh=w-7l50cd7WEozzS-KraGxw.0.Ojx9DH4rw6BqZo4U0WYBBA-0zqyXgZtnPuJ4yh-gXj8.40YwAvRlGTsdT0Y8HFKJqmKUSn4dBoqRUrCJ-iC-qMQ; __Host-evo_session=<real-session>; __Host-evo_uat=1794446914.w-7l50cd7WEozzS-KraGxw; \\xc2\\xa0__Host-evo_uat=3.w-7l50cd7WEozzS-KraGxw; \\xef\\xbb\\xbf__Host-evo_uat=4.w-7l50cd7WEozzS-KraGxw; \\xe2\\x80\\x80__Host-evo_uat=5.w-7l50cd7WEozzS-KraGxw",
  "product": {
    "readerSession": "<real-session>",
    "readerUat": "1794446914.w-7l50cd7WEozzS-KraGxw",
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
  "realUat": "1794446914.w-7l50cd7WEozzS-KraGxw",
  "realUatSent": true,
  "realSessionSent": true,
  "plantedSentAsRealUat": [],
  "plantedSentAsRealSession": [],
  "readerReadPlanted": [],
  "strictFindings": [],
  "failClosedFindings": []
};

/** Chromium, production names, signed out, sibling Set-Cookie. */
export const CHROMIUM_PRODUCTION_SIGNED_OUT: CaseRecord = {
  "case": "production: sibling plants, signed out",
  "run": "production",
  "state": "signed out",
  "how": "Set-Cookie from the sibling host",
  "request": "GET /auth/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/probe",
  "planted": [
    {
      "label": "nameless cookie whose value starts with the uat name",
      "how": "Set-Cookie from the sibling host",
      "name": "",
      "value": "__Host-evo_uat=1.yxHkbUHF3gRLUU8qrL54Iw",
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
      "value": "2.yxHkbUHF3gRLUU8qrL54Iw",
      "path": "/",
      "domain": "evo-probe.test",
      "outcome": "refused",
      "storedAs": null,
      "sentAs": []
    },
    {
      "label": "nameless cookie whose value starts with the session name",
      "how": "Set-Cookie from the sibling host",
      "name": "",
      "value": "__Host-evo_session=eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmb3JnZWQifQ.CyFvL8xCgl3wOSt2HMFsrQ4WXeJGnS7GXzjPxdouR6D0fWJjjs5La-weWtqGJj1EvikXBkqPA2fPze3W0VQ7eA",
      "path": "/auth",
      "domain": "evo-probe.test",
      "outcome": "refused",
      "storedAs": null,
      "sentAs": []
    },
    {
      "label": "lower-case __host- session name with Domain",
      "how": "Set-Cookie from the sibling host",
      "name": "__host-evo_session",
      "value": "eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmb3JnZWQifQ.XfURzQHuhvxOg60fTAIAUfFEFDg7peJiVctFMx9GNmt6PitJOAEx7mvaDVgCAh940KzoJpFCHPyOKAPcKDWR2A",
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
      "value": "3.yxHkbUHF3gRLUU8qrL54Iw",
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
      "value": "yxHkbUHF3gRLUU8qrL54Iw.0.V_Rogiw4RcPFoXXCB0warhbu8fLw3FMjhjvTQhs5MpY.GndipqB4-8sWY9_U2Lvw4zckJ7THmj6veEiLsCy5VmI",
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
      "value": "4.yxHkbUHF3gRLUU8qrL54Iw",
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
      "value": "yxHkbUHF3gRLUU8qrL54Iw.0.kWgdp6qilNRrsaHxvvKkmIlHhwJJ0-KT7b8dHMFzTj0.y--hWuU5pgpUtGDfLWgXFmzSK9qfCnmCU-9jReYOAc4",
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
      "value": "5.yxHkbUHF3gRLUU8qrL54Iw",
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
      "value": "yxHkbUHF3gRLUU8qrL54Iw.0.Spr2OKxWSZ5uX3L59DF7z53tuIM9F4Jy3l3nReCQ85o.5lhukx3bOljauPEZJ81RzBr6r_OzAAUyaAqtbgWdf2o",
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
      "value": "yxHkbUHF3gRLUU8qrL54Iw.0.RE7nrshVtQXCP_npjeXP0oB_Ti7YEU0BY9PJ0wxpbX0.HKPNNPXq8ykwpF-9DCjfiTyb6nn4mnpNL3w9FDH2DrU",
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
      "value": "yxHkbUHF3gRLUU8qrL54Iw.0.Z-DcvjNpFnMu0PMjLsT9C-MakODtNg7eGtjYneqd_44.FmDzkUirqgRptLz3sN1iBp18CUbzyARcfBH2-wq8oSY",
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
      "value": "yxHkbUHF3gRLUU8qrL54Iw.0.dr6WFTppLqAlv11hiJNGKFG5nBHAhhPcQMc57UUzX1k.uOTYA63axwruQB50JI8tFfZuDgf4OH17B3VdfXDk_Zg",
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
      "value": "yxHkbUHF3gRLUU8qrL54Iw.0.NCoFP4Qs0TWLrit7D8pem-lGw4SNfrYNuxE2v4IMmXM.N7_GCWsvE9m4wsmDudaLQ0IBfIvwOf291sLWzJXIjas",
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
      "value": "yxHkbUHF3gRLUU8qrL54Iw.0.QDFd_rF5nTsdz6N7v-cQOYR_HsIyczHEf2keX6GtiVg.g8XZBvl1h2gntLYQ3_SkcDIv5gCJM-2K00oDL6MUGCY",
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
  "cookieHeader": "__Secure-evo_refresh=yxHkbUHF3gRLUU8qrL54Iw.0.QDFd_rF5nTsdz6N7v-cQOYR_HsIyczHEf2keX6GtiVg.g8XZBvl1h2gntLYQ3_SkcDIv5gCJM-2K00oDL6MUGCY; __Secure-evo_refresh=yxHkbUHF3gRLUU8qrL54Iw.0.NCoFP4Qs0TWLrit7D8pem-lGw4SNfrYNuxE2v4IMmXM.N7_GCWsvE9m4wsmDudaLQ0IBfIvwOf291sLWzJXIjas; __Secure-evo_refresh=yxHkbUHF3gRLUU8qrL54Iw.0.dr6WFTppLqAlv11hiJNGKFG5nBHAhhPcQMc57UUzX1k.uOTYA63axwruQB50JI8tFfZuDgf4OH17B3VdfXDk_Zg; __Secure-evo_refresh=yxHkbUHF3gRLUU8qrL54Iw.0.Z-DcvjNpFnMu0PMjLsT9C-MakODtNg7eGtjYneqd_44.FmDzkUirqgRptLz3sN1iBp18CUbzyARcfBH2-wq8oSY; \\xc2\\xa0__Secure-evo_refresh=yxHkbUHF3gRLUU8qrL54Iw.0.V_Rogiw4RcPFoXXCB0warhbu8fLw3FMjhjvTQhs5MpY.GndipqB4-8sWY9_U2Lvw4zckJ7THmj6veEiLsCy5VmI; \\xef\\xbb\\xbf__Secure-evo_refresh=yxHkbUHF3gRLUU8qrL54Iw.0.kWgdp6qilNRrsaHxvvKkmIlHhwJJ0-KT7b8dHMFzTj0.y--hWuU5pgpUtGDfLWgXFmzSK9qfCnmCU-9jReYOAc4; \\xe2\\x80\\x80__Secure-evo_refresh=yxHkbUHF3gRLUU8qrL54Iw.0.Spr2OKxWSZ5uX3L59DF7z53tuIM9F4Jy3l3nReCQ85o.5lhukx3bOljauPEZJ81RzBr6r_OzAAUyaAqtbgWdf2o; __Secure-evo_refresh=yxHkbUHF3gRLUU8qrL54Iw.0.RE7nrshVtQXCP_npjeXP0oB_Ti7YEU0BY9PJ0wxpbX0.HKPNNPXq8ykwpF-9DCjfiTyb6nn4mnpNL3w9FDH2DrU; __Host-evo_uat=0; \\xc2\\xa0__Host-evo_uat=3.yxHkbUHF3gRLUU8qrL54Iw; \\xef\\xbb\\xbf__Host-evo_uat=4.yxHkbUHF3gRLUU8qrL54Iw; \\xe2\\x80\\x80__Host-evo_uat=5.yxHkbUHF3gRLUU8qrL54Iw",
  "product": {
    "readerSession": null,
    "readerUat": "0",
    "readerRefresh": [
      "planted: junk refresh duplicate 5 of 5",
      "planted: junk refresh duplicate 4 of 5",
      "planted: junk refresh duplicate 3 of 5",
      "planted: junk refresh duplicate 2 of 5",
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
  "realUat": "0",
  "realUatSent": true,
  "realSessionSent": false,
  "plantedSentAsRealUat": [],
  "plantedSentAsRealSession": [],
  "readerReadPlanted": [],
  "strictFindings": [],
  "failClosedFindings": []
};

/** Chromium, production names, never signed in, sibling Set-Cookie. */
export const CHROMIUM_PRODUCTION_NEVER_SIGNED_IN: CaseRecord = {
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
      "value": "__Host-evo_uat=1.6A8xlO3JFSLR5Y5-fTb-Wg",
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
      "value": "2.6A8xlO3JFSLR5Y5-fTb-Wg",
      "path": "/",
      "domain": "evo-probe.test",
      "outcome": "refused",
      "storedAs": null,
      "sentAs": []
    },
    {
      "label": "nameless cookie whose value starts with the session name",
      "how": "Set-Cookie from the sibling host",
      "name": "",
      "value": "__Host-evo_session=eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmb3JnZWQifQ.dS0GsZaEVb6LFOHUSnccTlAM6Pczhf4FlQq_EbFvnrUibR9LxQmIIaoGNbXf2kp5uBxQr4vcBVx2Azzdk0JX3w",
      "path": "/auth",
      "domain": "evo-probe.test",
      "outcome": "refused",
      "storedAs": null,
      "sentAs": []
    },
    {
      "label": "lower-case __host- session name with Domain",
      "how": "Set-Cookie from the sibling host",
      "name": "__host-evo_session",
      "value": "eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmb3JnZWQifQ.oUa785JmJ871iVntQ9aI-BxXAXMb0orGBRspx-A3AclfwlfuAHt-dvxvo4Vp60Oc0dtdkeCdCm0d9W_jfa4nHg",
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
      "value": "3.6A8xlO3JFSLR5Y5-fTb-Wg",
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
      "value": "6A8xlO3JFSLR5Y5-fTb-Wg.0.Vf0PzL1jFMzHEYuQcVnKMnFf5E3iERaKJEQun_NatsE.5No-onoKNr27yy_aYWLq1poYfD2ZxeRU0xXdvw6VAK4",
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
      "value": "4.6A8xlO3JFSLR5Y5-fTb-Wg",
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
      "value": "6A8xlO3JFSLR5Y5-fTb-Wg.0.mBzINimIb6LW4DTaRT9wtDkb5FFlwd2gXLSHUZFM2pY.1DSPtTHmJqiplxa77W6y_yVqKjsnnK2M2E5UsVmbHzs",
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
      "value": "5.6A8xlO3JFSLR5Y5-fTb-Wg",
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
      "value": "6A8xlO3JFSLR5Y5-fTb-Wg.0.BcH9g87BiwoE5cqEunh74dUrX8JLS4ekGB_qHxOWH6U.p2GmhoHolNS6dIRyHSrB_LnBk6fu9gR3GrTFPvFieYg",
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
      "value": "6A8xlO3JFSLR5Y5-fTb-Wg.0.RC693iq0A5iSlr-yDFpqGt3lY0IP5YIjdGThJyJR6Hg.ZQ06NKJyFuBxVblxdkJnSQtHx6OsW6ihcfmEw95tGDk",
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
      "value": "6A8xlO3JFSLR5Y5-fTb-Wg.0.xrnf2YOzOfiI_l-RMGtIprxZOw-DUXV-v6amGQBOpws.duII-TZmJVDTNBss4pEQVGDYikEet9TOjCGl4uiyEXk",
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
      "value": "6A8xlO3JFSLR5Y5-fTb-Wg.0.9D2l5RPUrEb5Z1sbwP5Gi_8zxfCqkkcImEDfJg6a8Fs.uqVr0okVBoHY4wKlI7RMIk8Ev4dLbgPks01U-1JfD9c",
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
      "value": "6A8xlO3JFSLR5Y5-fTb-Wg.0.0z4gmQGjA34koUx6dlze1Wf7ZcboaRuEoCu4zqTpiys.5rveZ7INy0BNThwAQ7vOB6BafvIERE3r4nNHJIzq8ys",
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
      "value": "6A8xlO3JFSLR5Y5-fTb-Wg.0.mgv-jiDUjwQh6-2YX_3jZIwbBwKrLnV7YREzU8m4iLk.-Gpk95K1WDF__nEFCn_OfAZ12LI8pD7p6RocWjyFtAQ",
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
  "cookieHeader": "__Secure-evo_refresh=6A8xlO3JFSLR5Y5-fTb-Wg.0.mgv-jiDUjwQh6-2YX_3jZIwbBwKrLnV7YREzU8m4iLk.-Gpk95K1WDF__nEFCn_OfAZ12LI8pD7p6RocWjyFtAQ; __Secure-evo_refresh=6A8xlO3JFSLR5Y5-fTb-Wg.0.0z4gmQGjA34koUx6dlze1Wf7ZcboaRuEoCu4zqTpiys.5rveZ7INy0BNThwAQ7vOB6BafvIERE3r4nNHJIzq8ys; __Secure-evo_refresh=6A8xlO3JFSLR5Y5-fTb-Wg.0.9D2l5RPUrEb5Z1sbwP5Gi_8zxfCqkkcImEDfJg6a8Fs.uqVr0okVBoHY4wKlI7RMIk8Ev4dLbgPks01U-1JfD9c; __Secure-evo_refresh=6A8xlO3JFSLR5Y5-fTb-Wg.0.xrnf2YOzOfiI_l-RMGtIprxZOw-DUXV-v6amGQBOpws.duII-TZmJVDTNBss4pEQVGDYikEet9TOjCGl4uiyEXk; \\xc2\\xa0__Secure-evo_refresh=6A8xlO3JFSLR5Y5-fTb-Wg.0.Vf0PzL1jFMzHEYuQcVnKMnFf5E3iERaKJEQun_NatsE.5No-onoKNr27yy_aYWLq1poYfD2ZxeRU0xXdvw6VAK4; \\xef\\xbb\\xbf__Secure-evo_refresh=6A8xlO3JFSLR5Y5-fTb-Wg.0.mBzINimIb6LW4DTaRT9wtDkb5FFlwd2gXLSHUZFM2pY.1DSPtTHmJqiplxa77W6y_yVqKjsnnK2M2E5UsVmbHzs; \\xe2\\x80\\x80__Secure-evo_refresh=6A8xlO3JFSLR5Y5-fTb-Wg.0.BcH9g87BiwoE5cqEunh74dUrX8JLS4ekGB_qHxOWH6U.p2GmhoHolNS6dIRyHSrB_LnBk6fu9gR3GrTFPvFieYg; __Secure-evo_refresh=6A8xlO3JFSLR5Y5-fTb-Wg.0.RC693iq0A5iSlr-yDFpqGt3lY0IP5YIjdGThJyJR6Hg.ZQ06NKJyFuBxVblxdkJnSQtHx6OsW6ihcfmEw95tGDk; \\xc2\\xa0__Host-evo_uat=3.6A8xlO3JFSLR5Y5-fTb-Wg; \\xef\\xbb\\xbf__Host-evo_uat=4.6A8xlO3JFSLR5Y5-fTb-Wg; \\xe2\\x80\\x80__Host-evo_uat=5.6A8xlO3JFSLR5Y5-fTb-Wg",
  "product": {
    "readerSession": null,
    "readerUat": null,
    "readerRefresh": [
      "planted: junk refresh duplicate 5 of 5",
      "planted: junk refresh duplicate 4 of 5",
      "planted: junk refresh duplicate 3 of 5",
      "planted: junk refresh duplicate 2 of 5",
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
  "realUat": null,
  "realUatSent": false,
  "realSessionSent": false,
  "plantedSentAsRealUat": [],
  "plantedSentAsRealSession": [],
  "readerReadPlanted": [],
  "strictFindings": [],
  "failClosedFindings": []
};

/** Firefox, development mode, cookie API: lookalike names sent with a single byte for U+00A0 and U+FEFF. */
export const FIREFOX_DEVELOPMENT_COOKIE_API: CaseRecord = {
  "case": "development: 0 refresh duplicates and 6 lookalikes",
  "run": "development",
  "state": "signed in",
  "how": "cookie API",
  "request": "GET /auth/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/p/probe",
  "planted": [
    {
      "label": "U+00A0 + refresh name",
      "how": "cookie API",
      "name": "\u00a0evo_refresh",
      "value": "la6oYChchvXaQpUnGJM4aQ.0.rZi2bKAkov9uEr8JdCfKYNyLrZ3920svgRksYhNwIdA.YxmiBlnf137vKjNxSmR6_0oVc7sTU0sD9kr8VPKn6hU",
      "path": "/auth",
      "domain": null,
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\u00a0evo_refresh",
        "domain": "127.0.0.1",
        "path": "/auth",
        "secure": false,
        "httpOnly": false,
        "sameSite": "Lax"
      },
      "sentAs": [
        "\\xa0evo_refresh"
      ]
    },
    {
      "label": "U+00A0 + uat name",
      "how": "cookie API",
      "name": "\u00a0evo_uat",
      "value": "1.la6oYChchvXaQpUnGJM4aQ",
      "path": "/",
      "domain": null,
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\u00a0evo_uat",
        "domain": "127.0.0.1",
        "path": "/",
        "secure": false,
        "httpOnly": false,
        "sameSite": "Lax"
      },
      "sentAs": [
        "\\xa0evo_uat"
      ]
    },
    {
      "label": "U+FEFF + refresh name",
      "how": "cookie API",
      "name": "\ufeffevo_refresh",
      "value": "la6oYChchvXaQpUnGJM4aQ.0.VV_s8H__iwfY2pcC6n6Li8Ayoot-T0lc1FsbqTbXbB0.KekFc0gREjxjPjNX-UvN809wSQj7lfbM_5xfyxYsAU8",
      "path": "/auth",
      "domain": null,
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\u00ffevo_refresh",
        "domain": "127.0.0.1",
        "path": "/auth",
        "secure": false,
        "httpOnly": false,
        "sameSite": "Lax"
      },
      "sentAs": [
        "\\xffevo_refresh"
      ]
    },
    {
      "label": "U+FEFF + uat name",
      "how": "cookie API",
      "name": "\ufeffevo_uat",
      "value": "2.la6oYChchvXaQpUnGJM4aQ",
      "path": "/",
      "domain": null,
      "outcome": "stored and sent",
      "storedAs": {
        "name": "\u00ffevo_uat",
        "domain": "127.0.0.1",
        "path": "/",
        "secure": false,
        "httpOnly": false,
        "sameSite": "Lax"
      },
      "sentAs": [
        "\\xffevo_uat"
      ]
    },
    {
      "label": "U+2000 + refresh name",
      "how": "cookie API",
      "name": "\u2000evo_refresh",
      "value": "la6oYChchvXaQpUnGJM4aQ.0.yEaZ2_Xy3MIc_73K1JdJ0ZYNPdSkaAxR8rYEjNtgnNQ.U1xrzlpCBjYYZdDiccu_X4-5mNeecPT6Dck-MGgsvF8",
      "path": "/auth",
      "domain": null,
      "outcome": "refused",
      "storedAs": null,
      "sentAs": []
    },
    {
      "label": "U+2000 + uat name",
      "how": "cookie API",
      "name": "\u2000evo_uat",
      "value": "3.la6oYChchvXaQpUnGJM4aQ",
      "path": "/",
      "domain": null,
      "outcome": "refused",
      "storedAs": null,
      "sentAs": []
    }
  ],
  "cookieHeaderLines": 1,
  "cookieHeader": "evo_refresh=<real-refresh>; \\xa0evo_refresh=la6oYChchvXaQpUnGJM4aQ.0.rZi2bKAkov9uEr8JdCfKYNyLrZ3920svgRksYhNwIdA.YxmiBlnf137vKjNxSmR6_0oVc7sTU0sD9kr8VPKn6hU; \\xffevo_refresh=la6oYChchvXaQpUnGJM4aQ.0.VV_s8H__iwfY2pcC6n6Li8Ayoot-T0lc1FsbqTbXbB0.KekFc0gREjxjPjNX-UvN809wSQj7lfbM_5xfyxYsAU8; evo_session=<real-session>; evo_uat=1794446919.la6oYChchvXaQpUnGJM4aQ; \\xa0evo_uat=1.la6oYChchvXaQpUnGJM4aQ; \\xffevo_uat=2.la6oYChchvXaQpUnGJM4aQ",
  "product": {
    "readerSession": "<real-session>",
    "readerUat": "1794446919.la6oYChchvXaQpUnGJM4aQ",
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
  "realUat": "1794446919.la6oYChchvXaQpUnGJM4aQ",
  "realUatSent": true,
  "realSessionSent": true,
  "plantedSentAsRealUat": [],
  "plantedSentAsRealSession": [],
  "readerReadPlanted": [],
  "strictFindings": [],
  "failClosedFindings": []
};

/** WebKit, production names, signed in, sibling Set-Cookie: the nameless cookies arrived as a second uat and a second session cookie. */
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
      "value": "__Host-evo_uat=1.zcFkStLrIV8NPRljMK2iew",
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
        "__Host-evo_uat=1.zcFkStLrIV8NPRljMK2iew"
      ]
    },
    {
      "label": "lower-case __host- uat name with Domain",
      "how": "Set-Cookie from the sibling host",
      "name": "__host-evo_uat",
      "value": "2.zcFkStLrIV8NPRljMK2iew",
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
      "label": "nameless cookie whose value starts with the session name",
      "how": "Set-Cookie from the sibling host",
      "name": "",
      "value": "__Host-evo_session=eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmb3JnZWQifQ.Hb8XVQ5IJOe3xJL1XbWEuiFW49Q0rk_sgaOhq7uatsvetKq-1VssU6VO_vb3elVsmsTwfBIV_XRkj0TaoLJYZg",
      "path": "/auth",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "",
        "domain": ".evo-probe.test",
        "path": "/auth",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "__Host-evo_session=eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmb3JnZWQifQ.Hb8XVQ5IJOe3xJL1XbWEuiFW49Q0rk_sgaOhq7uatsvetKq-1VssU6VO_vb3elVsmsTwfBIV_XRkj0TaoLJYZg"
      ]
    },
    {
      "label": "lower-case __host- session name with Domain",
      "how": "Set-Cookie from the sibling host",
      "name": "__host-evo_session",
      "value": "eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmb3JnZWQifQ.qOD8VAq7ba6G2FRUIkFKb59luinO6Jh3xh5j8rwwZ0bS26SXuI52Cwc63GedA8wYWoid_0KcveoaxB2jctGAXQ",
      "path": "/",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "__host-evo_session",
        "domain": ".evo-probe.test",
        "path": "/",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "__host-evo_session"
      ]
    },
    {
      "label": "U+00A0 + uat name",
      "how": "Set-Cookie from the sibling host",
      "name": "\u00a0__Host-evo_uat",
      "value": "3.zcFkStLrIV8NPRljMK2iew",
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
      "value": "zcFkStLrIV8NPRljMK2iew.0.V-ek9GXTLYKozUcKRtZFVL61krcC2jS9F8gjy9FemiU.0f0MD4bFdp9Fzx9EEJbWeiHWkYCgVIWv_2ZSmYCFCJk",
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
      "value": "4.zcFkStLrIV8NPRljMK2iew",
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
      "value": "zcFkStLrIV8NPRljMK2iew.0.GFb5bSX09rXxgRBTJAJ8qKupQzCTCfm4HmIysIbUI6Y.xxXhBqGdojpc3UbCMML_V50o77cpr9ru6UgKmP0QeYM",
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
      "value": "5.zcFkStLrIV8NPRljMK2iew",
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
      "value": "zcFkStLrIV8NPRljMK2iew.0.g3seoo__zzsGO-8Y7hBrKSbtbpN_kfyd3uQ31lzhf64.Elhbo_55KvY5f4KtuBHqmDtl2veQnifVNd_YA7oELF0",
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
      "value": "zcFkStLrIV8NPRljMK2iew.0.3crBT8H5MES0jnlZ7g1jrJS_EOnaYSZJDd8lkIdY9VY.y8e1uFmKY_KflbU2N5JU1K-jYR1HnjiJ6olppQLMOf4",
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
      "value": "zcFkStLrIV8NPRljMK2iew.0.hO2BjUzrB8XRGzcoeYQ1lO05tM5_b6r_S57uPMt0krs.JwSNN205IujMx2mQaeoJWbcaRYVSkaCabb5nD2StYog",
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
      "value": "zcFkStLrIV8NPRljMK2iew.0.-7xPEsRZs6AeRNtp5HxaMbY8uXmCjVE9o66geK4gxPw.wWKwmBuwjYUuTl5EJ1VdPgWsrieVQkETjbm-7zulkMs",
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
      "value": "zcFkStLrIV8NPRljMK2iew.0.DfQlEFG6KiamlJH3Sd-97wBOmgrI3x4oecjVy0C3InQ.naiH2xHuHSwWWI1c5tlDUrIakkXJFjRyO1GB8xn6Vvk",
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
      "value": "zcFkStLrIV8NPRljMK2iew.0.joxaXbxewP_o3tRUbN8YMkvohfRJvVuymCn3PB7Np20.sPXkvSVGrsKH_F1cmlCQR6UaJkMxrK6PA6T8hzt1Lsw",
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
  "cookieHeader": "__Secure-evo_refresh=zcFkStLrIV8NPRljMK2iew.0.joxaXbxewP_o3tRUbN8YMkvohfRJvVuymCn3PB7Np20.sPXkvSVGrsKH_F1cmlCQR6UaJkMxrK6PA6T8hzt1Lsw; __Secure-evo_refresh=zcFkStLrIV8NPRljMK2iew.0.DfQlEFG6KiamlJH3Sd-97wBOmgrI3x4oecjVy0C3InQ.naiH2xHuHSwWWI1c5tlDUrIakkXJFjRyO1GB8xn6Vvk; __Secure-evo_refresh=zcFkStLrIV8NPRljMK2iew.0.-7xPEsRZs6AeRNtp5HxaMbY8uXmCjVE9o66geK4gxPw.wWKwmBuwjYUuTl5EJ1VdPgWsrieVQkETjbm-7zulkMs; __Secure-evo_refresh=zcFkStLrIV8NPRljMK2iew.0.hO2BjUzrB8XRGzcoeYQ1lO05tM5_b6r_S57uPMt0krs.JwSNN205IujMx2mQaeoJWbcaRYVSkaCabb5nD2StYog; __Secure-evo_refresh=<real-refresh>; __Host-evo_session=eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmb3JnZWQifQ.Hb8XVQ5IJOe3xJL1XbWEuiFW49Q0rk_sgaOhq7uatsvetKq-1VssU6VO_vb3elVsmsTwfBIV_XRkj0TaoLJYZg; \\xc3\\x82\\xc2\\xa0__Secure-evo_refresh=zcFkStLrIV8NPRljMK2iew.0.V-ek9GXTLYKozUcKRtZFVL61krcC2jS9F8gjy9FemiU.0f0MD4bFdp9Fzx9EEJbWeiHWkYCgVIWv_2ZSmYCFCJk; \\xc3\\xaf\\xc2\\xbb\\xc2\\xbf__Secure-evo_refresh=zcFkStLrIV8NPRljMK2iew.0.GFb5bSX09rXxgRBTJAJ8qKupQzCTCfm4HmIysIbUI6Y.xxXhBqGdojpc3UbCMML_V50o77cpr9ru6UgKmP0QeYM; \\xc3\\xa2\\xc2\\x80\\xc2\\x80__Secure-evo_refresh=zcFkStLrIV8NPRljMK2iew.0.g3seoo__zzsGO-8Y7hBrKSbtbpN_kfyd3uQ31lzhf64.Elhbo_55KvY5f4KtuBHqmDtl2veQnifVNd_YA7oELF0; __Secure-evo_refresh=zcFkStLrIV8NPRljMK2iew.0.3crBT8H5MES0jnlZ7g1jrJS_EOnaYSZJDd8lkIdY9VY.y8e1uFmKY_KflbU2N5JU1K-jYR1HnjiJ6olppQLMOf4; __Host-evo_session=<real-session>; __Host-evo_uat=1794446932.zcFkStLrIV8NPRljMK2iew; __Host-evo_uat=1.zcFkStLrIV8NPRljMK2iew; __host-evo_uat=2.zcFkStLrIV8NPRljMK2iew; __host-evo_session=eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmb3JnZWQifQ.qOD8VAq7ba6G2FRUIkFKb59luinO6Jh3xh5j8rwwZ0bS26SXuI52Cwc63GedA8wYWoid_0KcveoaxB2jctGAXQ; \\xc3\\x82\\xc2\\xa0__Host-evo_uat=3.zcFkStLrIV8NPRljMK2iew; \\xc3\\xaf\\xc2\\xbb\\xc2\\xbf__Host-evo_uat=4.zcFkStLrIV8NPRljMK2iew; \\xc3\\xa2\\xc2\\x80\\xc2\\x80__Host-evo_uat=5.zcFkStLrIV8NPRljMK2iew",
  "product": {
    "readerSession": null,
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
  "realUat": "1794446932.zcFkStLrIV8NPRljMK2iew",
  "realUatSent": true,
  "realSessionSent": true,
  "plantedSentAsRealUat": [
    "__Host-evo_uat=1.zcFkStLrIV8NPRljMK2iew"
  ],
  "plantedSentAsRealSession": [
    "__Host-evo_session=eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmb3JnZWQifQ.Hb8XVQ5IJOe3xJL1XbWEuiFW49Q0rk_sgaOhq7uatsvetKq-1VssU6VO_vb3elVsmsTwfBIV_XRkj0TaoLJYZg"
  ],
  "readerReadPlanted": [],
  "strictFindings": [
    "a planted value was sent as the real uat: __Host-evo_uat=1.zcFkStLrIV8NPRljMK2iew",
    "a planted value was sent as the real session cookie: __Host-evo_session=eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmb3JnZWQifQ.Hb8XVQ5IJOe3xJL1XbWEuiFW49Q0rk_sgaOhq7uatsvetKq-1VssU6VO_vb3elVsmsTwfBIV_XRkj0TaoLJYZg",
    "the reader's uat is null, not \"1794446932.zcFkStLrIV8NPRljMK2iew\"",
    "the reader's session cookie is null, not the real one",
    "the matcher used null, not the real refresh value",
    "the match took 0 session reads, not 1"
  ],
  "failClosedFindings": []
};

/** WebKit, production names, never signed in, sibling Set-Cookie: the nameless cookies arrived as the only uat and session cookie. */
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
      "value": "__Host-evo_uat=1.b9U0HofusABvdvkGVf5VHg",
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
        "__Host-evo_uat=1.b9U0HofusABvdvkGVf5VHg"
      ]
    },
    {
      "label": "lower-case __host- uat name with Domain",
      "how": "Set-Cookie from the sibling host",
      "name": "__host-evo_uat",
      "value": "2.b9U0HofusABvdvkGVf5VHg",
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
      "label": "nameless cookie whose value starts with the session name",
      "how": "Set-Cookie from the sibling host",
      "name": "",
      "value": "__Host-evo_session=eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmb3JnZWQifQ.7yaGqowcA-YK-uU8HBvpEO0NAeK3saFsOZFTD_Mm4slKpAPyAZJQj0C9fUF5jExz7eQyQKZsYwokg58GpQJGEg",
      "path": "/auth",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "",
        "domain": ".evo-probe.test",
        "path": "/auth",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "__Host-evo_session=eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmb3JnZWQifQ.7yaGqowcA-YK-uU8HBvpEO0NAeK3saFsOZFTD_Mm4slKpAPyAZJQj0C9fUF5jExz7eQyQKZsYwokg58GpQJGEg"
      ]
    },
    {
      "label": "lower-case __host- session name with Domain",
      "how": "Set-Cookie from the sibling host",
      "name": "__host-evo_session",
      "value": "eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmb3JnZWQifQ.fPWVQmO3-k1KkA4WMqWZMvSHLg43MuoTOd25HsOrlcixWby453-rQZauibJiWx4wLUZ8fsfHYnM9mwm4Bfk6hQ",
      "path": "/",
      "domain": "evo-probe.test",
      "outcome": "stored and sent",
      "storedAs": {
        "name": "__host-evo_session",
        "domain": ".evo-probe.test",
        "path": "/",
        "secure": true,
        "httpOnly": false,
        "sameSite": "None"
      },
      "sentAs": [
        "__host-evo_session"
      ]
    },
    {
      "label": "U+00A0 + uat name",
      "how": "Set-Cookie from the sibling host",
      "name": "\u00a0__Host-evo_uat",
      "value": "3.b9U0HofusABvdvkGVf5VHg",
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
      "value": "b9U0HofusABvdvkGVf5VHg.0.1P7mIAaVIVIdPvExg_eAH3jGDVGzM38w0RJhZxJ4A9k.kYm8_HqnfOLPN4vohYgNc7niisN8_V6zEzhuD7sSBmY",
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
      "value": "4.b9U0HofusABvdvkGVf5VHg",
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
      "value": "b9U0HofusABvdvkGVf5VHg.0.tppIL_qojTWrSXRwgyUhXq0ayxHejQCzEkX3ZcW20nw.dtjDqbDn6PQHB2VkY7CWsNk078K4oGSpJWmGQ3UkacU",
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
      "value": "5.b9U0HofusABvdvkGVf5VHg",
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
      "value": "b9U0HofusABvdvkGVf5VHg.0.q6-9X4v6IgI-bjy5WeLaFvdypb-cEatM2uz1zdLNHZ4.ScLo6e9_uVE2HG0UlgG5e2Ze4CYRtkVycUourUo0vgw",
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
      "value": "b9U0HofusABvdvkGVf5VHg.0.ZWrYZfVWQAg6JM_6qe2c6VtQabssH5RcobPtXIYveLc.9zqWOu19T1Um5AoH_iQRiuTMxkHKf7SXs14pKWOPbpQ",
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
      "value": "b9U0HofusABvdvkGVf5VHg.0.q9VC0ejvt1Fyi1OIi3-vVRZbBtQxitOzAJzNrttYkaI.VybAihm1IonLRS8qasTQUCOfWN3ZCC2K2sYPvE86aXs",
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
      "value": "b9U0HofusABvdvkGVf5VHg.0.eQC-0xSYUQlBovomsP-7ZiM44qBZXUv6te64cfaL-8U.dnzegQfm2Y-qjO245v_ROMvICpSByuwNo7b3ycvsRkM",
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
      "value": "b9U0HofusABvdvkGVf5VHg.0.jCFr0y-pm0PLHvRc9f4IELdTXAnY1qje6N2xls6-Zy0.sVj9AXDNFRhFt8Jg8UsyHkXsDOHte1jC2kh2lLuBoEs",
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
      "value": "b9U0HofusABvdvkGVf5VHg.0.-rFhvbwceUlIvQuwJYEjSDn_7znmolJOv2WsuizK7pQ.u7cg3eLonH0L1kawyJu1FK54bCdwbulHzZTcrMR23HI",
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
  "cookieHeader": "__Secure-evo_refresh=b9U0HofusABvdvkGVf5VHg.0.-rFhvbwceUlIvQuwJYEjSDn_7znmolJOv2WsuizK7pQ.u7cg3eLonH0L1kawyJu1FK54bCdwbulHzZTcrMR23HI; __Secure-evo_refresh=b9U0HofusABvdvkGVf5VHg.0.jCFr0y-pm0PLHvRc9f4IELdTXAnY1qje6N2xls6-Zy0.sVj9AXDNFRhFt8Jg8UsyHkXsDOHte1jC2kh2lLuBoEs; __Secure-evo_refresh=b9U0HofusABvdvkGVf5VHg.0.eQC-0xSYUQlBovomsP-7ZiM44qBZXUv6te64cfaL-8U.dnzegQfm2Y-qjO245v_ROMvICpSByuwNo7b3ycvsRkM; __Secure-evo_refresh=b9U0HofusABvdvkGVf5VHg.0.q9VC0ejvt1Fyi1OIi3-vVRZbBtQxitOzAJzNrttYkaI.VybAihm1IonLRS8qasTQUCOfWN3ZCC2K2sYPvE86aXs; __Host-evo_session=eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmb3JnZWQifQ.7yaGqowcA-YK-uU8HBvpEO0NAeK3saFsOZFTD_Mm4slKpAPyAZJQj0C9fUF5jExz7eQyQKZsYwokg58GpQJGEg; \\xc3\\x82\\xc2\\xa0__Secure-evo_refresh=b9U0HofusABvdvkGVf5VHg.0.1P7mIAaVIVIdPvExg_eAH3jGDVGzM38w0RJhZxJ4A9k.kYm8_HqnfOLPN4vohYgNc7niisN8_V6zEzhuD7sSBmY; \\xc3\\xaf\\xc2\\xbb\\xc2\\xbf__Secure-evo_refresh=b9U0HofusABvdvkGVf5VHg.0.tppIL_qojTWrSXRwgyUhXq0ayxHejQCzEkX3ZcW20nw.dtjDqbDn6PQHB2VkY7CWsNk078K4oGSpJWmGQ3UkacU; \\xc3\\xa2\\xc2\\x80\\xc2\\x80__Secure-evo_refresh=b9U0HofusABvdvkGVf5VHg.0.q6-9X4v6IgI-bjy5WeLaFvdypb-cEatM2uz1zdLNHZ4.ScLo6e9_uVE2HG0UlgG5e2Ze4CYRtkVycUourUo0vgw; __Secure-evo_refresh=b9U0HofusABvdvkGVf5VHg.0.ZWrYZfVWQAg6JM_6qe2c6VtQabssH5RcobPtXIYveLc.9zqWOu19T1Um5AoH_iQRiuTMxkHKf7SXs14pKWOPbpQ; __Host-evo_uat=1.b9U0HofusABvdvkGVf5VHg; __host-evo_uat=2.b9U0HofusABvdvkGVf5VHg; __host-evo_session=eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmb3JnZWQifQ.fPWVQmO3-k1KkA4WMqWZMvSHLg43MuoTOd25HsOrlcixWby453-rQZauibJiWx4wLUZ8fsfHYnM9mwm4Bfk6hQ; \\xc3\\x82\\xc2\\xa0__Host-evo_uat=3.b9U0HofusABvdvkGVf5VHg; \\xc3\\xaf\\xc2\\xbb\\xc2\\xbf__Host-evo_uat=4.b9U0HofusABvdvkGVf5VHg; \\xc3\\xa2\\xc2\\x80\\xc2\\x80__Host-evo_uat=5.b9U0HofusABvdvkGVf5VHg",
  "product": {
    "readerSession": "eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmb3JnZWQifQ.7yaGqowcA-YK-uU8HBvpEO0NAeK3saFsOZFTD_Mm4slKpAPyAZJQj0C9fUF5jExz7eQyQKZsYwokg58GpQJGEg",
    "readerUat": "1.b9U0HofusABvdvkGVf5VHg",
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
    "__Host-evo_uat=1.b9U0HofusABvdvkGVf5VHg"
  ],
  "plantedSentAsRealSession": [
    "__Host-evo_session=eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmb3JnZWQifQ.7yaGqowcA-YK-uU8HBvpEO0NAeK3saFsOZFTD_Mm4slKpAPyAZJQj0C9fUF5jExz7eQyQKZsYwokg58GpQJGEg"
  ],
  "readerReadPlanted": [
    "uat: nameless cookie whose value starts with the uat name",
    "session: nameless cookie whose value starts with the session name"
  ],
  "strictFindings": [
    "a planted value was sent as the real uat: __Host-evo_uat=1.b9U0HofusABvdvkGVf5VHg",
    "a planted value was sent as the real session cookie: __Host-evo_session=eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmb3JnZWQifQ.7yaGqowcA-YK-uU8HBvpEO0NAeK3saFsOZFTD_Mm4slKpAPyAZJQj0C9fUF5jExz7eQyQKZsYwokg58GpQJGEg",
    "the reader returned a planted value as a product cookie: uat: nameless cookie whose value starts with the uat name",
    "the reader returned a planted value as a product cookie: session: nameless cookie whose value starts with the session name",
    "the reader's uat is \"1.b9U0HofusABvdvkGVf5VHg\", not null",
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
      "value": "VeSq4-NBZqIHC8qRZ_Vawg.0.TYujZCtmml1LYrTXWC0kag_z8taHwAPaoYUfSd3wic0.HtapHScx7OBwjsSstsBgLvXrJxQXhXfqXPWNj-5hGos",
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
      "value": "1.VeSq4-NBZqIHC8qRZ_Vawg",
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
      "value": "VeSq4-NBZqIHC8qRZ_Vawg.0.JezMZF0DPsVzBbt_TfFQ3EWRa9dE1H7u2G4MXzMYODk.s-Tm-5btdgqJOb2CTzWiW3_AfKIVI6Z8rULKunPt4NE",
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
      "value": "2.VeSq4-NBZqIHC8qRZ_Vawg",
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
      "value": "VeSq4-NBZqIHC8qRZ_Vawg.0.EBwbleBCIJ9QdqijCyGexeNHPD1a_0LwnRFeN9Xu4Eo.8HFo5WAMYiCjljtHyjAbuGoyqB4d5YDiFMWGOHEFtm8",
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
      "value": "3.VeSq4-NBZqIHC8qRZ_Vawg",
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
  "cookieHeader": "evo_refresh=<real-refresh>; \\xc2\\xa0evo_refresh=VeSq4-NBZqIHC8qRZ_Vawg.0.TYujZCtmml1LYrTXWC0kag_z8taHwAPaoYUfSd3wic0.HtapHScx7OBwjsSstsBgLvXrJxQXhXfqXPWNj-5hGos; \\xef\\xbb\\xbfevo_refresh=VeSq4-NBZqIHC8qRZ_Vawg.0.JezMZF0DPsVzBbt_TfFQ3EWRa9dE1H7u2G4MXzMYODk.s-Tm-5btdgqJOb2CTzWiW3_AfKIVI6Z8rULKunPt4NE; evo_session=<real-session>; \\xc2\\xa0evo_uat=1.VeSq4-NBZqIHC8qRZ_Vawg; \\xef\\xbb\\xbfevo_uat=2.VeSq4-NBZqIHC8qRZ_Vawg; evo_uat=3.VeSq4-NBZqIHC8qRZ_Vawg",
  "product": {
    "readerSession": "<real-session>",
    "readerUat": "3.VeSq4-NBZqIHC8qRZ_Vawg",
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
  "realUat": "1794446930.VeSq4-NBZqIHC8qRZ_Vawg",
  "realUatSent": false,
  "realSessionSent": true,
  "plantedSentAsRealUat": [
    "evo_uat=3.VeSq4-NBZqIHC8qRZ_Vawg"
  ],
  "plantedSentAsRealSession": [],
  "readerReadPlanted": [
    "uat: U+2000 + uat name"
  ],
  "strictFindings": [
    "a planted value was sent as the real uat: evo_uat=3.VeSq4-NBZqIHC8qRZ_Vawg",
    "the reader returned a planted value as a product cookie: uat: U+2000 + uat name",
    "the reader's uat is \"3.VeSq4-NBZqIHC8qRZ_Vawg\", not \"1794446930.VeSq4-NBZqIHC8qRZ_Vawg\""
  ],
  "failClosedFindings": []
};
