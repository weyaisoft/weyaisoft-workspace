// trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007
// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014
//! Types for every Capsuleer world document, generated from `capsuleer-schemas/schemas` by `generate.mjs`.
//!
//! Each schema in `schemas/index.json` is a module (`capsule`, `app_image`, `value_types`, ...) holding a type for
//! the schema's root and each of its `$defs`. [`Document`] reads any document that names its schema. The types carry
//! structure only: patterns, lengths, ranges and every meaning rule stay with the validator.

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
        if value == expected {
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
