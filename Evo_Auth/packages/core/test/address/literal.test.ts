// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0045 TST-0028
// TST-0028, the address literals: the strict parser accepts IPv4 and the RFC 4291 IPv6 text forms and refuses the
// look-alikes, and the normalised HMAC input is one byte string per address, never shared by IPv4 and an IPv6 prefix.
import { describe, expect, it } from "vitest";
import { IPV4_TAG, IPV6_PREFIX_TAG, addressHashInput, parseIpLiteral } from "../../src/address/literal.js";

const hex = (bytes: Uint8Array | null): string | null => (bytes === null ? null : Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(""));

describe("parseIpLiteral accepts", () => {
  it.each([
    ["0.0.0.0", "00000000"],
    ["1.2.3.4", "01020304"],
    ["10.0.0.1", "0a000001"],
    ["192.168.100.200", "c0a864c8"],
    ["255.255.255.255", "ffffffff"],
    ["::", "00000000000000000000000000000000"],
    ["::1", "00000000000000000000000000000001"],
    ["1::", "00010000000000000000000000000000"],
    ["2001:db8::1", "20010db8000000000000000000000001"],
    ["2001:DB8:0:0:0:0:0:1", "20010db8000000000000000000000001"],
    ["2001:0db8:0000:0000:0000:0000:0000:0001", "20010db8000000000000000000000001"],
    ["1:2:3:4:5:6:7::", "00010002000300040005000600070000"],
    ["::2:3:4:5:6:7:8", "00000002000300040005000600070008"],
    ["1:2:3:4:5:6:7:8", "00010002000300040005000600070008"],
    ["::ffff:1.2.3.4", "00000000000000000000ffff01020304"],
    ["::FFFF:102:304", "00000000000000000000ffff01020304"],
    ["0:0:0:0:0:ffff:1.2.3.4", "00000000000000000000ffff01020304"],
    ["::1.2.3.4", "00000000000000000000000001020304"],
    ["1:2:3:4:5:6:255.255.255.0", "000100020003000400050006ffffff00"],
    ["ffff:ffff:ffff:ffff:ffff:ffff:255.255.255.255", "ffffffffffffffffffffffffffffffff"],
  ])("%s", (text, bytes) => {
    expect(hex(parseIpLiteral(text))).toBe(bytes);
  });
});

describe("parseIpLiteral refuses", () => {
  it.each([
    // Look-alikes of a dotted-quad address that are not one.
    "1.2.3",
    "01.2.3.4",
    "0x1.2.3.4",
    "1.2.3.4.",
    "1::2::3",
    "1:2:3:4:5:6:7:8:9",
    "1:2:3:4:5:6:7:8::",
    "1:2:3:4::5:6:7:8",
    "12345::1",
    "[::1]",
    "::1%eth0",
    "fe80::1%25eth0",
    "1.2.3.4:80",
    "[::1]:80",
    "1.2.3.4, 5.6.7.8",
    "1.2.3.4,5.6.7.8",
    // Octal, hex, short and out-of-range IPv4.
    "001.2.3.4",
    "1.2.3.04",
    "0177.0.0.1",
    "0x7f.0.0.1",
    "127.1",
    "2130706433",
    "256.1.1.1",
    "1.2.3.256",
    "1.2.3.-1",
    "1..3.4",
    ".1.2.3.4",
    "1.2.3.4/32",
    "+1.2.3.4",
    // IPv6 shapes.
    ":::",
    ":1::",
    "1::2:",
    ":1:2:3:4:5:6:7",
    "1:2:3:4:5:6:7:",
    "1:2:3:4:5:6:7",
    "::g",
    "2001:db8::/64",
    "1.2.3.4::",
    "::1.2.3.4:5",
    "::ffff:1.2.3",
    "::ffff:01.2.3.4",
    "1:2:3:4:5:6:7:1.2.3.4",
    "::1.2.3.4.5",
    // Space, case-folded or non-ASCII digits, control characters, other text.
    " 1.2.3.4",
    "1.2.3.4 ",
    "1.2.3.4\n",
    "::1\t",
    "1.2.3.٤",
    "１.2.3.4",
    "1.2.3.4\u0000",
    "",
    "localhost",
    "__proto__",
    "constructor",
    "a".repeat(46),
    "1".repeat(1_000_000),
  ])("%j", (text) => {
    expect(parseIpLiteral(text)).toBeNull();
  });

  it.each([null, undefined, 16909060, ["1.2.3.4"], { toString: () => "1.2.3.4" }])("a non-string %j", (value) => {
    expect(parseIpLiteral(value)).toBeNull();
  });
});

describe("addressHashInput", () => {
  const input = (text: string) => hex(addressHashInput(parseIpLiteral(text)!));

  it("is 0x04 and the four bytes for IPv4", () => {
    expect(IPV4_TAG).toBe(0x04);
    expect(input("1.2.3.4")).toBe("0401020304");
  });

  it("is the IPv4 input for an IPv4-mapped IPv6 address in any spelling", () => {
    for (const text of ["::ffff:1.2.3.4", "::FFFF:102:304", "0:0:0:0:0:ffff:0102:0304", "0000:0000:0000:0000:0000:ffff:1.2.3.4"]) {
      expect(input(text)).toBe("0401020304");
    }
  });

  it("is 0x06 and the first eight bytes for any other IPv6 address", () => {
    expect(IPV6_PREFIX_TAG).toBe(0x06);
    expect(input("2001:db8:1:2:3:4:5:6")).toBe("0620010db800010002");
    expect(input("2001:db8:1:2::")).toBe("0620010db800010002");
    // IPv4-compatible (not mapped) and the ffff in another position stay IPv6.
    expect(input("::1.2.3.4")).toBe("060000000000000000");
    expect(input("::ffff:0:1.2.3.4")).toBe("060000000000000000");
    expect(input("1::ffff:1.2.3.4")).toBe("060001000000000000");
  });

  it("never gives an IPv4 address and an IPv6 prefix the same input", () => {
    expect(input("1.2.3.4")).not.toBe(input("102:304::"));
    expect(input("1.2.3.4")).not.toBe(input("401:203:400::"));
    expect(input("0.0.0.0")).not.toBe(input("::"));
  });

  it("throws on bytes that are not an address", () => {
    expect(() => addressHashInput(new Uint8Array(5))).toThrow(TypeError);
  });
});
