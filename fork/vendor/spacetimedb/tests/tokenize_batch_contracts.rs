use spacetimedb::{
    validate_token_count_batch, BatchTokenCountError, TOKENIZER_PROFILE_ID, TOKEN_COUNT_BATCH_MAX_BYTES,
    TOKEN_COUNT_BATCH_MAX_ITEMS,
};

#[test]
fn tokenizer_profile_and_batch_limits_are_stable() {
    assert_eq!(TOKENIZER_PROFILE_ID, "o200k_base/v1");
    assert_eq!(TOKEN_COUNT_BATCH_MAX_ITEMS, 1_024);
    assert_eq!(TOKEN_COUNT_BATCH_MAX_BYTES, 4 * 1024 * 1024);
}

#[test]
fn batch_validation_is_bounded_and_accepts_normal_input() {
    assert_eq!(validate_token_count_batch(&["one", "two"]), Ok(()));
    let too_many = vec!["x"; TOKEN_COUNT_BATCH_MAX_ITEMS + 1];
    assert_eq!(
        validate_token_count_batch(&too_many),
        Err(BatchTokenCountError::TooManyItems)
    );
    let one_mebibyte = "x".repeat(1024 * 1024);
    let aggregate = vec![one_mebibyte.as_str(); 5];
    assert_eq!(
        validate_token_count_batch(&aggregate),
        Err(BatchTokenCountError::AggregateBytesExceeded)
    );
}
