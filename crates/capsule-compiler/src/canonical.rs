// trace: BRN-0025 REQ-0024 ARC-0011 IMP-0009 TST-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0024 BRN-0027 BRN-0028 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 REQ-0023
//! Canonical JSON and SHA-256 for the app-image contract; no host tools or locale dependence.
use serde_json::Value;
use std::cmp::Ordering;
use std::io::{self, Write};
pub(crate) fn text_order(a: &str, b: &str) -> Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}
pub(crate) fn json(v: &Value) -> String {
    // Count first so large images never hold the discarded buffers from repeated
    // growth. Use the same encoder for both passes, including JS number spelling.
    let mut size = Size(0);
    write_json(v, &mut size);
    let mut out = Vec::with_capacity(size.0);
    write_json(v, &mut out);
    String::from_utf8(out).expect("JSON is UTF-8")
}
struct Size(usize);
impl Write for Size {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0 += bytes.len();
        Ok(bytes.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}
fn write_json(v: &Value, out: &mut impl Write) {
    match v {
        Value::Array(a) => {
            out.write_all(b"[").unwrap();
            for (i, v) in a.iter().enumerate() {
                if i != 0 {
                    out.write_all(b",").unwrap();
                }
                write_json(v, out);
            }
            out.write_all(b"]").unwrap();
        }
        Value::Object(o) => {
            let mut keys = o.keys().collect::<Vec<_>>();
            keys.sort_by(|a, b| text_order(a, b));
            out.write_all(b"{").unwrap();
            for (i, k) in keys.into_iter().enumerate() {
                if i != 0 {
                    out.write_all(b",").unwrap();
                }
                serde_json::to_writer(&mut *out, k).unwrap();
                out.write_all(b":").unwrap();
                write_json(&o[k], out);
            }
            out.write_all(b"}").unwrap();
        }
        Value::Number(n) => out
            .write_all(number(n.as_f64().expect("JSON numbers are finite doubles")).as_bytes())
            .unwrap(),
        _ => serde_json::to_writer(out, v).unwrap(),
    }
}
fn number(n: f64) -> String {
    if n == 0.0 {
        return "0".into();
    }
    let raw = serde_json::to_string(&n.abs()).unwrap();
    let (mantissa, exponent) = raw
        .split_once('e')
        .map(|(m, e)| (m, e.parse::<i32>().unwrap()))
        .unwrap_or((&raw, 0));
    let point = mantissa.find('.').unwrap_or(mantissa.len()) as i32;
    let mut digits = mantissa.replace('.', "");
    let leading = digits.bytes().take_while(|c| *c == b'0').count();
    digits.drain(..leading);
    let k = point + exponent - leading as i32;
    while digits.ends_with('0') {
        digits.pop();
    }
    let len = digits.len() as i32;
    let out = if k > 0 && k <= 21 {
        if k >= len {
            format!("{digits}{}", "0".repeat((k - len) as usize))
        } else {
            format!("{}.{}", &digits[..k as usize], &digits[k as usize..])
        }
    } else if k <= 0 && k > -6 {
        format!("0.{}{digits}", "0".repeat((-k) as usize))
    } else {
        let m = if digits.len() == 1 {
            digits.clone()
        } else {
            format!("{}.{}", &digits[..1], &digits[1..])
        };
        format!("{m}e{}{e}", if k - 1 >= 0 { "+" } else { "" }, e = k - 1)
    };
    format!("{}{out}", if n < 0.0 { "-" } else { "" })
}
pub(crate) fn sha256(bytes: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];
    let mut h = [
        0x6a09e667u32,
        0xbb67ae85,
        0x3c6ef372,
        0xa54ff53a,
        0x510e527f,
        0x9b05688c,
        0x1f83d9ab,
        0x5be0cd19,
    ];
    // Whole blocks are read in place; only the last one or two, with the padding, are copied, so hashing a large
    // checkpoint never allocates a buffer of its size (state_memory.rs).
    let whole = bytes.len() / 64 * 64;
    let mut tail = bytes[whole..].to_vec();
    tail.push(0x80);
    while tail.len() % 64 != 56 {
        tail.push(0)
    }
    tail.extend_from_slice(&((bytes.len() as u64) * 8).to_be_bytes());
    for chunk in bytes[..whole].chunks_exact(64).chain(tail.chunks_exact(64)) {
        let mut w = [0u32; 64];
        for (i, b) in chunk.chunks_exact(4).enumerate() {
            w[i] = u32::from_be_bytes(b.try_into().unwrap());
        }
        for i in 16..64 {
            let a = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let b = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(a)
                .wrapping_add(w[i - 7])
                .wrapping_add(b);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut z] = h;
        for i in 0..64 {
            let t = z
                .wrapping_add(e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25))
                .wrapping_add((e & f) ^ (!e & g))
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let u = (a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22))
                .wrapping_add((a & b) ^ (a & c) ^ (b & c));
            z = g;
            g = f;
            f = e;
            e = d.wrapping_add(t);
            d = c;
            c = b;
            b = a;
            a = t.wrapping_add(u);
        }
        for (v, x) in h.iter_mut().zip([a, b, c, d, e, f, g, z]) {
            *v = v.wrapping_add(x);
        }
    }
    h.iter().map(|v| format!("{v:08x}")).collect()
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn standard_hash_vectors() {
        assert_eq!(
            sha256(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            sha256(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
    #[test]
    fn hash_vectors_either_side_of_a_block_and_its_padding() {
        // Bytes i % 251 for each length; the digests are Python hashlib's.
        for (n, digest) in [
            (55, "463eb28e72f82e0a96c0a4cc53690c571281131f672aa229e0d45ae59b598b59"),
            (56, "da2ae4d6b36748f2a318f23e7ab1dfdf45acdc9d049bd80e59de82a60895f562"),
            (63, "29af2686fd53374a36b0846694cc342177e428d1647515f078784d69cdb9e488"),
            (64, "fdeab9acf3710362bd2658cdc9a29e8f9c757fcf9811603a8c447cd1d9151108"),
            (65, "4bfd2c8b6f1eec7a2afeb48b934ee4b2694182027e6d0fc075074f2fabb31781"),
            (119, "da18797ed7c3a777f0847f429724a2d8cd5138e6ed2895c3fa1a6d39d18f7ec6"),
            (128, "471fb943aa23c511f6f72f8d1652d9c880cfa392ad80503120547703e56a2be5"),
            (1000, "4e4c294b331f7a2099a379bec34b9f9fc03dc46ab465d998f4d683da53487e6d"),
        ] {
            let bytes: Vec<u8> = (0..n).map(|i| (i % 251) as u8).collect();
            assert_eq!(sha256(&bytes), digest, "{n} bytes");
        }
    }
    #[test]
    fn javascript_numbers_and_utf16_keys() {
        let input =
            r#"{"\ue000":[-0.0,1e-7,1e-6,1e20,1e21,1e23,333333333.33333329,1e-400],"😀":"\n/é"}"#;
        let value: Value = serde_json::from_str(input).unwrap();
        let mut command = std::process::Command::new("node");
        // JavaScript's own spelling: JSON.stringify with keys sorted (UTF-16 order) at every level.
        let script = "const c=v=>Array.isArray(v)?`[${v.map(c).join(',')}]`:v&&typeof v==='object'?`{${Object.keys(v).sort().map(k=>`${JSON.stringify(k)}:${c(v[k])}`).join(',')}}`:JSON.stringify(v);process.stdout.write(c(JSON.parse(process.argv[1])))";
        command.args(["-e", script, input]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let result = command.output().unwrap();
        assert!(result.status.success());
        assert_eq!(json(&value), String::from_utf8(result.stdout).unwrap());
    }
    #[test]
    fn nested_json_preserves_escaping_and_order() {
        let value = serde_json::json!({"z":[{},[],true,false,null,"\"\\\n\t\u{0000}"],
            "a":{"\u{e000}":2,"😀":1}});
        assert_eq!(json(&value), "{\"a\":{\"😀\":1,\"\u{e000}\":2},\"z\":[{},[],true,false,null,\"\\\"\\\\\\n\\t\\u0000\"]}");
        assert_eq!(serde_json::from_str::<Value>(&json(&value)).unwrap(), value);
    }
    #[test]
    fn generated_double_spellings_match_javascript() {
        use std::io::Write;
        use std::process::Stdio;
        let mut bits = 0x243f6a8885a308d3u64;
        let mut values = vec![];
        for _ in 0..10000 {
            bits = bits
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            let n = f64::from_bits(bits);
            if let Some(n) = serde_json::Number::from_f64(n) {
                values.push(Value::Number(n));
            }
        }
        let input = Value::Array(values);
        let mut command = std::process::Command::new("node");
        command.args(["-e","const fs=require('fs');process.stdout.write(JSON.stringify(JSON.parse(fs.readFileSync(0,'utf8'))))"]).stdin(Stdio::piped()).stdout(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let mut child = command.spawn().unwrap();
        child
            .stdin
            .take()
            .unwrap()
            .write_all(serde_json::to_string(&input).unwrap().as_bytes())
            .unwrap();
        let output = child.wait_with_output().unwrap();
        assert!(output.status.success());
        assert_eq!(json(&input), String::from_utf8(output.stdout).unwrap());
    }
}
