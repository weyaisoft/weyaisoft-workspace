#[cfg(feature = "unstable")]
use crate::http::HandlerContext;
use crate::ProcedureContext;
use crate::{rand, sys, ReducerContext};
use core::cell::UnsafeCell;
use core::marker::PhantomData;
use rand::distributions::{Distribution, Standard};
use rand::rngs::StdRng;
use rand::{RngCore, SeedableRng};
use spacetimedb_lib::Timestamp;

impl ReducerContext {
    /// Generates a random value.
    ///
    /// Similar to [`rand::random()`], but using [`StdbRng`] instead.
    ///
    /// See also [`ReducerContext::rng()`].
    pub fn random<T>(&self) -> T
    where
        Standard: Distribution<T>,
    {
        Standard.sample(&mut self.rng())
    }

    /// Retrieve the random number generator for this reducer transaction,
    /// seeded by the timestamp of the reducer call.
    ///
    /// If you only need a single random value, you can use [`ReducerContext::random()`].
    ///
    /// # Examples
    ///
    /// ```no_run
    /// # #[cfg(target_arch = "wasm32")] mod demo {
    /// use spacetimedb::{rand::Rng, reducer, ReducerContext};
    ///
    /// #[spacetimedb::reducer]
    /// fn rng_demo(ctx: &spacetimedb::ReducerContext) {
    ///     // Can be used in method chaining style:
    ///     let digit = ctx.rng().gen_range(0..=9);
    ///
    ///     // Or, cache locally for reuse:
    ///     let mut rng = ctx.rng();
    ///     let floats: Vec<f32> = rng.sample_iter(spacetimedb::rand::distributions::Standard).collect();
    /// }
    /// # }
    /// ```
    ///
    /// For more information, see [`StdbRng`] and [`rand::Rng`].
    pub fn rng(&self) -> &StdbRng {
        self.rng.get_or_init(|| StdbRng::seed_from_ts(self.timestamp))
    }
}

impl ProcedureContext {
    /// Generates a random value.
    ///
    /// Similar to [`rand::random()`], but using [`StdbRng`] instead.
    ///
    /// See also [`ProcedureContext::rng()`].
    pub fn random<T>(&self) -> T
    where
        Standard: Distribution<T>,
    {
        Standard.sample(&mut self.rng())
    }

    /// Retrieve the random number generator for this procedure transaction,
    /// seeded by the timestamp of the procedure call.
    ///
    /// If you only need a single random value, you can use [`ProcedureContext::random()`].
    ///
    /// # Examples
    /// ```no_run
    /// # #[cfg(target_arch = "wasm32")] mod demo {
    /// use spacetimedb::{rand::Rng, procedure, ProcedureContext};
    ///
    /// #[spacetimedb::procedure]
    /// fn rng_demo(ctx: &mut spacetimedb::ProcedureContext) {
    ///     // Can be used in method chaining style:
    ///     let digit = ctx.rng().gen_range(0..=9);
    ///
    ///     // Or, cache locally for reuse:
    ///     let mut rng = ctx.rng();
    ///     let floats: Vec<f32> = rng.sample_iter(spacetimedb::rand::distributions::Standard).collect();
    /// }
    /// # }
    /// ```
    ///
    /// For more information, see [`StdbRng`] and [`rand::Rng`].
    pub fn rng(&self) -> &StdbRng {
        self.rng.get_or_init(|| StdbRng::seed_from_ts(self.timestamp))
    }
}

#[cfg(feature = "unstable")]
impl HandlerContext {
    /// Generates a random value.
    ///
    /// Similar to [`rand::random()`], but using [`StdbRng`] instead.
    ///
    /// See also [`HandlerContext::rng()`].
    #[cfg(feature = "unstable")]
    pub fn random<T>(&self) -> T
    where
        Standard: Distribution<T>,
    {
        Standard.sample(&mut self.rng())
    }

    /// Retrieve the random number generator for this handler invocation,
    /// seeded by the handler timestamp.
    ///
    /// If you only need a single random value, you can use [`HandlerContext::random()`].
    #[cfg(feature = "unstable")]
    pub fn rng(&self) -> &StdbRng {
        self.rng.get_or_init(|| StdbRng::seed_from_ts(self.timestamp))
    }
}

/// A reference to the random number generator for this reducer call.
///
/// An instance can be obtained via [`ReducerContext::rng()`]. Import
/// [`rand::Rng`] in order to access many useful random algorithms.
///
/// `StdbRng` uses the same PRNG as `rand`'s [`StdRng`]. Note, however, that
/// because it is seeded from a publicly-known timestamp, it is not
/// cryptographically secure.
///
/// You may be looking for a level of reproducibility that's finer-grained
/// than "if it happens at the exact same time, you get the same result" --
/// if so, just seed an [`StdRng`] directly, or use another rng like those
/// listed [here](https://rust-random.github.io/book/guide-rngs.html).
/// Just note that you must not store any state, including an rng, in a global
/// variable or any other in-WASM side channel. Any and all state persisted
/// across reducer calls _must_ be stored in the database.
pub struct StdbRng {
    // Comments in the rand crate claim RefCell can have an overhead of up to 15%,
    // and so they use an UnsafeCell instead:
    // <https://docs.rs/rand/0.8.5/src/rand/rngs/thread.rs.html#20-32>
    // This is safe as long as no method on `StdRngCell` is re-entrant.
    rng: UnsafeCell<StdRng>,

    // !Send + !Sync
    _marker: PhantomData<*mut ()>,
}

impl StdbRng {
    /// Seeds a [`StdbRng`] from a timestamp.
    fn seed_from_ts(timestamp: Timestamp) -> Self {
        Self {
            rng: StdRng::seed_from_u64(timestamp.to_micros_since_unix_epoch() as u64).into(),
            _marker: PhantomData,
        }
    }
}

impl RngCore for StdbRng {
    fn next_u32(&mut self) -> u32 {
        (&*self).next_u32()
    }

    fn next_u64(&mut self) -> u64 {
        (&*self).next_u64()
    }

    fn fill_bytes(&mut self, dest: &mut [u8]) {
        (&*self).fill_bytes(dest)
    }

    fn try_fill_bytes(&mut self, dest: &mut [u8]) -> Result<(), rand08::Error> {
        (&*self).try_fill_bytes(dest)
    }
}

impl RngCore for &StdbRng {
    #[inline(always)]
    fn next_u32(&mut self) -> u32 {
        // SAFETY: We must make sure to stop using `rng` before anyone else
        // creates another mutable reference
        let rng = unsafe { &mut *self.rng.get() };
        rng.next_u32()
    }

    #[inline(always)]
    fn next_u64(&mut self) -> u64 {
        // SAFETY: We must make sure to stop using `rng` before anyone else
        // creates another mutable reference
        let rng = unsafe { &mut *self.rng.get() };
        rng.next_u64()
    }

    fn fill_bytes(&mut self, dest: &mut [u8]) {
        // SAFETY: We must make sure to stop using `rng` before anyone else
        // creates another mutable reference
        let rng = unsafe { &mut *self.rng.get() };
        rng.fill_bytes(dest)
    }

    fn try_fill_bytes(&mut self, dest: &mut [u8]) -> Result<(), rand08::Error> {
        // SAFETY: We must make sure to stop using `rng` before anyone else
        // creates another mutable reference
        let rng = unsafe { &mut *self.rng.get() };
        rng.try_fill_bytes(dest)
    }
}

// ── CSPRNG guest API ─────────────────────────────────────────────────────────────────────────
//
// WEB-CSPRNG: `csprng_fill` / `csprng_array` — cryptographically-secure random bytes via the
// `spacetime_10.9` host syscall.  Available on `ProcedureContext` and (under `feature="unstable"`)
// `HandlerContext`.  NOT on `ReducerContext` — deterministic reducers must not receive
// non-deterministic data; the host gate will return `TRANSACTION_NOT_ANONYMOUS` if called from
// reducer context anyway, but we reinforce that by simply not exposing the API there.

impl ProcedureContext {
    /// Fill `buf` with cryptographically-secure random bytes from the host OS entropy source.
    ///
    /// The fill is all-or-nothing: on success every byte of `buf` is overwritten.  At most
    /// 4096 bytes may be requested per call; larger slices return `Err(Errno::BUFFER_TOO_SMALL)`.
    ///
    /// # Errors
    ///
    /// - `Errno::BUFFER_TOO_SMALL` — `buf.len() > 4096`.
    /// - Any OS-level entropy failure propagated from the host (rare).
    pub fn csprng_fill(&self, buf: &mut [u8]) -> Result<(), sys::Errno> {
        sys::csprng_fill(buf)
    }

    /// Fill a fixed-size byte array with cryptographically-secure random bytes.
    ///
    /// Convenience wrapper over [`Self::csprng_fill`] for the common case of generating
    /// a session token, CSRF nonce, or random ID.  `N` must be ≤ 4096.
    ///
    /// # Errors
    ///
    /// - `Errno::BUFFER_TOO_SMALL` — `N > 4096`.
    pub fn csprng_array<const N: usize>(&self) -> Result<[u8; N], sys::Errno> {
        let mut buf = [0u8; N];
        sys::csprng_fill(&mut buf)?;
        Ok(buf)
    }
}

#[cfg(feature = "unstable")]
impl HandlerContext {
    /// Fill `buf` with cryptographically-secure random bytes from the host OS entropy source.
    ///
    /// The fill is all-or-nothing: on success every byte of `buf` is overwritten.  At most
    /// 4096 bytes may be requested per call; larger slices return `Err(Errno::BUFFER_TOO_SMALL)`.
    ///
    /// # Errors
    ///
    /// - `Errno::BUFFER_TOO_SMALL` — `buf.len() > 4096`.
    /// - Any OS-level entropy failure propagated from the host (rare).
    pub fn csprng_fill(&self, buf: &mut [u8]) -> Result<(), sys::Errno> {
        sys::csprng_fill(buf)
    }

    /// Fill a fixed-size byte array with cryptographically-secure random bytes.
    ///
    /// Convenience wrapper over [`Self::csprng_fill`] for the common case of generating
    /// a session token, CSRF nonce, or random ID.  `N` must be ≤ 4096.
    ///
    /// # Errors
    ///
    /// - `Errno::BUFFER_TOO_SMALL` — `N > 4096`.
    pub fn csprng_array<const N: usize>(&self) -> Result<[u8; N], sys::Errno> {
        let mut buf = [0u8; N];
        sys::csprng_fill(&mut buf)?;
        Ok(buf)
    }
}
