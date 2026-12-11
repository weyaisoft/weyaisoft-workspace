// trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007
// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014
//! Types for every Capsuleer world document, generated from `capsuleer-schemas/schemas` by `generate.mjs`.
//!
//! Each schema in `schemas/index.json` is a module (`capsule`, `app_image`, `value_types`, ...) holding a type for
//! the schema's root and each of its `$defs`. [`Document`] reads any document that names its schema. The types carry
//! structure only: patterns, lengths, ranges and every meaning rule stay with the validator.

/// A schema integer: plain literals use i64; decimal/exponent spellings must be safe integers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default)]
pub struct Integer(pub i64);

impl<'de> serde::Deserialize<'de> for Integer {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let number = <serde_json::Number as serde::Deserialize>::deserialize(deserializer)?;
        if let Some(value) = number.as_i64() {
            return Ok(Self(value));
        }
        let value = number.as_f64().ok_or_else(||
            <D::Error as serde::de::Error>::custom("expected a finite integer"))?;
        // A float may already have rounded an out-of-range integer into the i64 range.
        // Only JavaScript safe integers are accepted on this path; plain literals retain all i64 bits.
        const MAX_SAFE_INTEGER: f64 = 9_007_199_254_740_991.0;
        if value.is_finite() && value.fract() == 0.0
            && value.abs() <= MAX_SAFE_INTEGER
        {
            Ok(Self(value as i64))
        } else {
            Err(<D::Error as serde::de::Error>::custom("expected an integral decimal/exponent value in the JavaScript safe-integer range"))
        }
    }
}

// Match JavaScript's numeric equality for schema const and enum values, including nested numbers.
fn same(a: &serde_json::Value, b: &serde_json::Value) -> bool {
    use serde_json::Value;
    match (a, b) {
        (Value::Number(a), Value::Number(b)) => a.as_f64() == b.as_f64(),
        (Value::Array(a), Value::Array(b)) => a.len() == b.len() && a.iter().zip(b).all(|(a, b)| same(a, b)),
        (Value::Object(a), Value::Object(b)) => a.len() == b.len()
            && a.iter().all(|(key, a)| b.get(key).is_some_and(|b| same(a, b))),
        _ => a == b,
    }
}

/// A type that holds exactly one JSON value: a schema `const`.
macro_rules! json_const {
    ($(#[$meta:meta])* $name:ident = $json:literal) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default)]
        pub struct $name;

        impl $name {
            /// The value, as JSON.
            pub const JSON: &'static str = $json;
        }

        impl<'de> serde::Deserialize<'de> for $name {
            fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> ::core::result::Result<Self, D::Error> {
                $crate::one_of(deserializer, &[$json]).map(|_| $name)
            }
        }
    };
}

/// A type that holds one of a list of JSON values that aren't all strings: a schema `enum` of numbers, say.
macro_rules! json_enum {
    ($(#[$meta:meta])* $name:ident = [$($json:literal),+ $(,)?]) => {
        $(#[$meta])*
        #[derive(Debug, Clone, PartialEq)]
        pub struct $name(pub serde_json::Value);

        impl $name {
            /// The allowed values, as JSON.
            pub const JSON: &'static [&'static str] = &[$($json),+];
        }

        impl<'de> serde::Deserialize<'de> for $name {
            fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> ::core::result::Result<Self, D::Error> {
                $crate::one_of(deserializer, Self::JSON).map($name)
            }
        }
    };
}

/// Reads a JSON value and accepts it only if it equals one of `allowed` (each written as JSON).
fn one_of<'de, D: serde::Deserializer<'de>>(deserializer: D, allowed: &[&str]) -> Result<serde_json::Value, D::Error> {
    let value: serde_json::Value = serde::Deserialize::deserialize(deserializer)?;
    for json in allowed {
        let expected: serde_json::Value = serde_json::from_str(json).map_err(<D::Error as serde::de::Error>::custom)?;
        if same(&value, &expected) {
            return Ok(value);
        }
    }
    Err(<D::Error as serde::de::Error>::custom(format!("expected {}, got {value}", allowed.join(" or "))))
}

/// An optional field that is present: Some of its value, which is null only where the field's type allows null.
/// With `#[serde(default)]`, an absent field stays None, so absence and an explicit null are told apart.
fn present<'de, D: serde::Deserializer<'de>, T: serde::Deserialize<'de>>(deserializer: D) -> Result<Option<T>, D::Error> {
    <T as serde::Deserialize>::deserialize(deserializer).map(Some)
}

/// A required field whose type allows null: None for null, and (with no default) an error when it is absent.
fn nullable<'de, D: serde::Deserializer<'de>, T: serde::Deserialize<'de>>(deserializer: D) -> Result<Option<T>, D::Error> {
    <Option<T> as serde::Deserialize>::deserialize(deserializer)
}

mod generated;
pub use generated::*;
