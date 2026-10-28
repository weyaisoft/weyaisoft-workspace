//! Error numbers for the wasm abi.

use core::num::NonZeroU16;

/// Takes a macro that expects `$($err_name:ident($errno:literal, $errmsg:literal),)*` and invokes
/// it with the errnos defined in this module.
#[macro_export]
macro_rules! errnos {
    ($mac:ident) => {
        $mac!(
            HOST_CALL_FAILURE(1, "ABI called by host returned an error"),
            NOT_IN_TRANSACTION(2, "ABI call can only be made while in a transaction"),
            BSATN_DECODE_ERROR(3, "Couldn't decode the BSATN to the expected type"),
            NO_SUCH_TABLE(4, "No such table"),
            NO_SUCH_INDEX(5, "No such index"),
            NO_SUCH_ITER(6, "The provided row iterator is not valid"),
            NO_SUCH_CONSOLE_TIMER(7, "The provided console timer does not exist"),
            NO_SUCH_BYTES(8, "The provided bytes source or sink is not valid"),
            NO_SPACE(9, "The provided sink has no more space left"),
            WRONG_INDEX_ALGO(10, "The Index does not support range scans"),
            BUFFER_TOO_SMALL(11, "The provided buffer is not large enough to store the data"),
            UNIQUE_ALREADY_EXISTS(12, "Value with given unique identifier already exists"),
            SCHEDULE_AT_DELAY_TOO_LONG(13, "Specified delay in scheduling row was too long"),
            INDEX_NOT_UNIQUE(14, "The index was not unique"),
            NO_SUCH_ROW(15, "The row was not found, e.g., in an update call"),
            AUTO_INC_OVERFLOW(16, "The auto-increment sequence overflowed"),
            WOULD_BLOCK_TRANSACTION(
                17,
                "Attempted async or blocking op while holding open a transaction"
            ),
            TRANSACTION_NOT_ANONYMOUS(18, "Not in an anonymous transaction. Called by a reducer?"),
            TRANSACTION_IS_READ_ONLY(19, "ABI call can only be made while within a mutable transaction"),
            TRANSACTION_IS_MUT(
                20,
                "ABI call can only be made while within a read-only transaction"
            ),
            HTTP_ERROR(21, "The HTTP request failed"),
            // WEB-011 streaming response ABI (`spacetime_10.7`):
            NO_SUCH_STREAM(22, "The provided streaming body sink handle is not valid"),
            STREAM_ALREADY_BEGUN(
                23,
                "`http_response_begin` was already called for this handler invocation"
            ),
            NOT_IN_HANDLER(24, "Streaming response ABI can only be used inside an HTTP handler"),
            WOULD_BLOCK_BACKPRESSURE(
                25,
                "The streaming body channel is full; the caller should await a send permit or retry"
            ),
            STREAM_CLOSED(
                26,
                "The streaming body receiver was dropped (client disconnected); treat as cancellation"
            ),
            // WEB-016 read-only anonymous tx:
            TX_AFTER_BEGIN_FORBIDDEN(
                27,
                "Opening a transaction is forbidden after `http_response_begin` during an active stream"
            ),
            // Native Worldline guest ABI (`spacetime_10.14`).
            NO_WORLDLINE_CONTEXT(28, "ABI call requires an active native Worldline execution"),
            WORLDLINE_CAPABILITY_DENIED(29, "The active Worldline capability grant denies this ABI call"),
            WORLDLINE_CONTEXT_CONFLICT(
                30,
                "ABI call is invalid in the current Worldline transaction context"
            ),
        );
    };
}
pub use errnos;

const fn nz(n: u16) -> NonZeroU16 {
    match NonZeroU16::new(n) {
        Some(n) => n,
        None => panic!(),
    }
}

macro_rules! def_errnos {
    ($($err_name:ident($errno:literal, $errmsg:literal),)*) => {
        $(#[doc = $errmsg] pub const $err_name: NonZeroU16 = nz($errno);)*

        /// Get the error message for an error number, if it exists.
        pub const fn strerror(num: NonZeroU16) -> Option<&'static str> {
            match num.get() {
                $($errno => Some($errmsg),)*
                _ => None,
            }
        }
    };
}
errnos!(def_errnos);
