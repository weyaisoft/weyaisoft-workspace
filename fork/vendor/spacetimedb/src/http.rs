//! Types and utilities for performing HTTP requests in [procedures](crate::procedure).
//!
//! Perform an HTTP request using methods on [`crate::ProcedureContext::http`],
//! which is of type [`HttpClient`].
//! The [`get`](HttpClient::get) helper can be used for simple `GET` requests,
//! while [`send`](HttpClient::send) allows more complex requests with headers, bodies and other methods.

use crate::rt::{read_bytes_source_as, read_bytes_source_into};
use crate::IterBuf;
// Imports used only by the (still-unstable) HTTP handler machinery.
#[cfg(all(feature = "unstable", feature = "rand08"))]
use crate::StdbRng;
#[cfg(feature = "unstable")]
use crate::{try_with_read_tx, try_with_tx, with_read_tx, with_tx, Timestamp, TxContext};
use bytes::Bytes;
#[cfg(all(feature = "rand", feature = "unstable"))]
use rand08::RngCore;
#[cfg(feature = "unstable")]
use spacetimedb_lib::db::raw_def::v10::MethodOrAny;
use spacetimedb_lib::http as st_http;
#[cfg(feature = "unstable")]
use spacetimedb_lib::http::{character_is_acceptable_for_route_path, ACCEPTABLE_ROUTE_PATH_CHARS_HUMAN_DESCRIPTION};
#[cfg(feature = "unstable")]
use spacetimedb_lib::Identity;
#[cfg(all(feature = "unstable", feature = "rand"))]
use spacetimedb_lib::Uuid;
use spacetimedb_lib::{bsatn, TimeDuration};
#[cfg(all(feature = "unstable", feature = "rand"))]
use std::cell::Cell;
#[cfg(all(feature = "unstable", feature = "rand08"))]
use std::cell::OnceCell;
#[cfg(feature = "unstable")]
use std::str::FromStr;

pub type Request<T = Body> = http::Request<T>;

pub type Response<T = Body> = http::Response<T>;

/// Build a streaming HTTP response (`WEB-013`, SPEC §3 / §5) with the given
/// `status` and a streaming-body `producer`.
///
/// The `producer` writes already-framed chunks to the [`BodySink`] it is handed.
/// The returned [`Response`] carries a streaming [`Body`]; when a handler returns
/// it, the guest dispatch commits the head (`http_response_begin`), drives the
/// producer (`http_body_write_streaming` per chunk), and finishes
/// (`http_body_finish`).
///
/// This is the low-level seam the `spacetimedb-web` `Sse`/`Stream` builders lower
/// into; application handlers normally use those higher-level helpers.
#[cfg(feature = "unstable")]
pub fn streaming_response<F>(status: http::StatusCode, producer: F) -> Response
where
    F: FnOnce(&mut BodySink) -> Result<(), StreamError> + 'static,
{
    let mut resp = Response::new(Body::from_stream(producer));
    *resp.status_mut() = status;
    resp
}

/// Define an HTTP handler, a special database function which handles HTTP requests.
///
/// HTTP handlers must be functions of two arguments, [`&mut HandlerContext`](HandlerContext) and [`Request`],
/// and must return [`Response`].
///
/// ```no_run
/// # use spacetimedb::http::{handler, Request, Response, Body, HandlerContext};
/// #[handler]
/// fn hello_world(_ctx: &mut HandlerContext, _req: Request) -> Response {
///     Response::new(Body::from_bytes("Hello, world!"))
/// }
/// ```
///
/// In order to be reachable, a handler must be registered in the database's [macro@router].
///
/// This macro will shadow the original function definition, making it no longer callable by name.
///
/// ```compile_fail
/// # use spacetimedb::http::{handler, Request, Response, Body, HandlerContext};
/// # #[handler]
/// # fn hello_world(_ctx: &mut HandlerContext, _req: Request) -> Response {
/// #     Response::new(Body::from_bytes("Hello, world!"))
/// # }
/// # fn foo(ctx: &mut HandlerContext, req: Request) {
/// hello_world(ctx, req); // Won't compile, as our handler `hello_world`'s function was shadowed.
/// # }
/// ```
#[cfg(feature = "unstable")]
#[doc(inline)]
pub use spacetimedb_bindings_macro::http_handler as handler;

/// Register a [`Router`](struct@Router) to route HTTP requests to handlers.
///
/// This should annotate a function of no arguments which returns a [`Router`](struct@router).
///
/// ```no_run
/// # use spacetimedb::http::{handler, router, Request, Response, Body, HandlerContext, Router};
/// # #[handler]
/// # fn hello_world(_ctx: &mut HandlerContext, _req: Request) -> Response {
/// #     Response::new(Body::from_bytes("Hello, world!"))
/// # }
/// #[router]
/// fn my_router() -> Router {
///     Router::new().get("/hello-world", hello_world)
/// }
/// ```
#[cfg(feature = "unstable")]
#[doc(inline)]
pub use spacetimedb_bindings_macro::http_router as router;

/// The context that any HTTP handler is provided with.
///
/// Each HTTP handler must accept `&mut spacetimedb::http::HandlerContext` as its first argument.
///
/// Includes the time of invocation and exposes methods for running transactions
/// and performing side-effecting operations.
#[cfg(feature = "unstable")]
#[non_exhaustive]
pub struct HandlerContext {
    /// The time at which the handler was started.
    pub timestamp: Timestamp,

    /// Methods for performing HTTP requests.
    pub http: HttpClient,

    #[cfg(feature = "rand08")]
    pub(crate) rng: OnceCell<StdbRng>,

    /// A counter used for generating UUIDv7 values.
    /// **Note:** must be 0..=u32::MAX
    #[cfg(feature = "rand")]
    pub(crate) counter_uuid: Cell<u32>,
}

#[cfg(feature = "unstable")]
impl HandlerContext {
    pub(crate) fn new(timestamp: Timestamp) -> Self {
        Self {
            timestamp,
            http: HttpClient {},
            #[cfg(feature = "rand08")]
            rng: OnceCell::new(),
            #[cfg(feature = "rand")]
            counter_uuid: Cell::new(0),
        }
    }

    /// Read the current module's [`Identity`].
    #[deprecated(note = "Use `HandlerContext::database_identity` instead.")]
    pub fn identity(&self) -> Identity {
        self.database_identity()
    }

    /// Read the current module's [`Identity`].
    pub fn database_identity(&self) -> Identity {
        Identity::from_byte_array(spacetimedb_bindings_sys::identity())
    }

    /// Acquire a mutable transaction and execute `body` with read-write access.
    pub fn with_tx<T>(&mut self, body: impl Fn(&TxContext) -> T) -> T {
        with_tx(body, Identity::ZERO, None, true)
    }

    /// Acquire a mutable transaction and execute `body` with read-write access.
    pub fn try_with_tx<T, E>(&mut self, body: impl Fn(&TxContext) -> Result<T, E>) -> Result<T, E> {
        try_with_tx(body, Identity::ZERO, None, true)
    }

    /// WEB-016: acquire a **read-only** transaction (SHARED lock) and execute
    /// `body` with committed-read access (SPEC §6 / §8).
    ///
    /// This is the path retrieval and any handler read should take: it takes the
    /// shared read lock (via `procedure_start_read_tx`), so concurrent requests do
    /// not serialize the database the way a read-WRITE [`Self::with_tx`] would.
    /// The closure runs exactly once (a read tx never commits and so never
    /// retries) and should be pure. Durable mutations belong in reducers, not here.
    pub fn with_read_tx<T>(&mut self, body: impl FnOnce(&TxContext) -> T) -> T {
        with_read_tx(body)
    }

    /// WEB-016: the fallible variant of [`Self::with_read_tx`]. The shared read
    /// lock is released whether `body` returns `Ok` or `Err`.
    pub fn try_with_read_tx<T, E>(&mut self, body: impl FnOnce(&TxContext) -> Result<T, E>) -> Result<T, E> {
        try_with_read_tx(body)
    }

    /// Create a new random [`Uuid`] `v4` using the built-in RNG.
    #[cfg(feature = "rand")]
    pub fn new_uuid_v4(&self) -> anyhow::Result<Uuid> {
        let mut bytes = [0u8; 16];
        self.rng().try_fill_bytes(&mut bytes)?;
        Ok(Uuid::from_random_bytes_v4(bytes))
    }

    /// Create a new sortable [`Uuid`] `v7` using the built-in RNG, counter and timestamp.
    #[cfg(feature = "rand")]
    pub fn new_uuid_v7(&self) -> anyhow::Result<Uuid> {
        let mut random_bytes = [0u8; 4];
        self.rng().try_fill_bytes(&mut random_bytes)?;
        Uuid::from_counter_v7(&self.counter_uuid, self.timestamp, &random_bytes)
    }
}

/// Describes an HTTP handler function for use with [`Router`].
///
/// The [`handler`] macro will define a constant of type [`Handler`],
/// which can be used to refer to the handler function when registering it to handle a route.
#[cfg(feature = "unstable")]
#[derive(Clone, Copy)]
pub struct Handler {
    name: &'static str,
}

#[cfg(feature = "unstable")]
impl Handler {
    /// Emitted by the [`handler`] macro.
    ///
    /// User code should not call this method. In order for a `Handler` to be valid,
    /// its `name` must refer to a function registered with the SpacetimeDB host as an HTTP handler.
    /// The only supported way to do this is by annotating a function with the [`handler`] macro.
    #[doc(hidden)]
    pub const fn new(name: &'static str) -> Self {
        Self { name }
    }

    pub(crate) fn name(&self) -> &'static str {
        self.name
    }
}

/// A collection of routes bound to HTTP handlers.
///
/// Define HTTP handlers with the [`handler`] macro.
///
/// Bind handlers to paths with:
/// - [`Self::get`]
/// - [`Self::head`]
/// - [`Self::put`]
/// - [`Self::options`]
/// - [`Self::put`]
/// - [`Self::delete`]
/// - [`Self::post`]
/// - [`Self::patch`]
/// - [`Self::any`]
///
/// ## Paths
///
/// Each route binds a handler to an HTTP method at a path.
///
/// The empty string `""` is a valid path, which refers to the root route.
///
/// All other paths must start with a slash `/`.
///
/// Only characters described by [`spacetimedb_lib::http::ACCEPTABLE_ROUTE_PATH_CHARS_HUMAN_DESCRIPTION`]
/// are valid for use in paths. This set may be expanded in the future.
///
/// SpacetimeDB uses strict routing, meaning that trailing slashes `/` in paths are significant.
/// `/foo` and `/foo/` are distinct paths.
///
/// ## Registering
///
/// Register a `Handler` as the root handler of your database with the [`handler` macro](macro@handler).
#[cfg(feature = "unstable")]
#[derive(Clone, Default)]
pub struct Router {
    routes: Vec<RouteSpec>,
}

#[cfg(feature = "unstable")]
#[derive(Clone)]
pub(crate) struct RouteSpec {
    pub method: MethodOrAny,
    pub path: String,
    pub handler: Handler,
}

#[cfg(feature = "unstable")]
impl Router {
    /// Returns a new, empty `Router`.
    pub fn new() -> Self {
        Self::default()
    }

    /// Registers `handler` to handle `GET` requests at `path`.
    ///
    /// Panics if `self` already has a handler on this method at this path,
    /// including one registered with [`Self::any`],
    /// or if this path overlaps with a nested router registered by [`Self::nest`].
    ///
    /// Panics if the `path` is [invalid](Self#paths).
    pub fn get(self, path: impl Into<String>, handler: Handler) -> Self {
        self.add_route(MethodOrAny::Method(st_http::Method::Get), path, handler)
    }

    /// Registers `handler` to handle `HEAD` requests at `path`.
    ///
    /// Panics if `self` already has a handler on this method at this path,
    /// including one registered with [`Self::any`],
    /// or if this path overlaps with a nested router registered by [`Self::nest`].
    ///
    /// Panics if the `path` is [invalid](Self#paths).
    pub fn head(self, path: impl Into<String>, handler: Handler) -> Self {
        self.add_route(MethodOrAny::Method(st_http::Method::Head), path, handler)
    }

    /// Registers `handler` to handle `OPTIONS` requests at `path`.
    ///
    /// Panics if `self` already has a handler on this method at this path,
    /// including one registered with [`Self::any`],
    /// or if this path overlaps with a nested router registered by [`Self::nest`].
    ///
    /// Panics if the `path` is [invalid](Self#paths).
    pub fn options(self, path: impl Into<String>, handler: Handler) -> Self {
        self.add_route(MethodOrAny::Method(st_http::Method::Options), path, handler)
    }

    /// Registers `handler` to handle `PUT` requests at `path`.
    ///
    /// Panics if `self` already has a handler on this method at this path,
    /// including one registered with [`Self::any`],
    /// or if this path overlaps with a nested router registered by [`Self::nest`].
    ///
    /// Panics if the `path` is [invalid](Self#paths).
    pub fn put(self, path: impl Into<String>, handler: Handler) -> Self {
        self.add_route(MethodOrAny::Method(st_http::Method::Put), path, handler)
    }

    /// Registers `handler` to handle `DELETE` requests at `path`.
    ///
    /// Panics if `self` already has a handler on this method at this path,
    /// including one registered with [`Self::any`],
    /// or if this path overlaps with a nested router registered by [`Self::nest`].
    ///
    /// Panics if the `path` is [invalid](Self#paths).
    pub fn delete(self, path: impl Into<String>, handler: Handler) -> Self {
        self.add_route(MethodOrAny::Method(st_http::Method::Delete), path, handler)
    }

    /// Registers `handler` to handle `POST` requests at `path`.
    ///
    /// Panics if `self` already has a handler on this method at this path,
    /// including one registered with [`Self::any`],
    /// or if this path overlaps with a nested router registered by [`Self::nest`].
    ///
    /// Panics if the `path` is [invalid](Self#paths).
    pub fn post(self, path: impl Into<String>, handler: Handler) -> Self {
        self.add_route(MethodOrAny::Method(st_http::Method::Post), path, handler)
    }

    /// Registers `handler` to handle `PATCH` requests at `path`.
    ///
    /// Panics if `self` already has a handler on this method at this path,
    /// including one registered with [`Self::any`],
    /// or if this path overlaps with a nested router registered by [`Self::nest`].
    ///
    /// Panics if the `path` is [invalid](Self#paths).
    pub fn patch(self, path: impl Into<String>, handler: Handler) -> Self {
        self.add_route(MethodOrAny::Method(st_http::Method::Patch), path, handler)
    }

    /// Registers `handler` to handle requests of any HTTP method at `path`.
    ///
    /// Panics if `self` already has a handler on at least one method at this path,
    /// or if this path overlaps with a nested router registered by [`Self::nest`].
    ///
    /// Panics if the `path` is [invalid](Self#paths).
    pub fn any(self, path: impl Into<String>, handler: Handler) -> Self {
        self.add_route(MethodOrAny::Any, path, handler)
    }

    /// Causes requests which start with `path` to be processed by `sub_router`.
    ///
    /// `sub_router` will be used by stripping the leading `path` from the path of the request.
    ///
    /// Panics if `self` already has any handlers registered on paths which start with `path`.
    ///
    /// Panics if the `path` is [invalid](Self#paths).
    pub fn nest(self, path: impl Into<String>, sub_router: Self) -> Self {
        let path = path.into();
        assert_valid_path(&path);

        // FIXME: either this check is too restrictive, or the checks in the other methods are too lenient.
        // Do we want it to be the case that the `sub_router` effectively takes ownership of the whole route below `path`,
        // or just the routes it actually contains?
        if self.routes.iter().any(|route| route.path.starts_with(&path)) {
            panic!("Cannot nest router at `{path}`; existing routes overlap with nested path");
        }

        let mut merged = self;
        for route in sub_router.routes {
            let nested_path = join_paths(&path, &route.path);
            merged = merged.add_route(route.method, nested_path, route.handler);
        }
        merged
    }

    /// Combines all of the routes in `self` and `other_router` into a single [`Router`].
    ///
    /// Panics if any of the routes in `self` conflict with any of the routes in `other_router`.
    pub fn merge(self, other_router: Self) -> Self {
        let mut merged = self;
        for route in other_router.routes {
            merged = merged.add_route(route.method, route.path, route.handler);
        }
        merged
    }

    pub(crate) fn into_routes(self) -> Vec<RouteSpec> {
        self.routes
    }

    fn add_route(mut self, method: MethodOrAny, path: impl Into<String>, handler: Handler) -> Self {
        let path = path.into();
        assert_valid_path(&path);

        let candidate = RouteSpec {
            method: method.clone(),
            path: path.clone(),
            handler,
        };

        // Performance note: adding a route is O(n), which means that building a router is O(n^2).
        if self.routes.iter().any(|route| routes_overlap(route, &candidate)) {
            panic!("Route conflict for `{path}`");
        }

        self.routes.push(candidate);
        self
    }
}

#[cfg(feature = "unstable")]
fn join_paths(prefix: &str, suffix: &str) -> String {
    if prefix == "/" {
        return suffix.to_string();
    }
    if suffix == "/" {
        return prefix.to_string();
    }
    let prefix = prefix.trim_end_matches('/');
    let suffix = suffix.trim_start_matches('/');
    format!("{prefix}/{suffix}")
}

#[cfg(feature = "unstable")]
fn assert_valid_path(path: &str) {
    if !path.is_empty() && !path.starts_with('/') {
        panic!("Route paths must start with `/`: {path}");
    }
    if !path.chars().all(character_is_acceptable_for_route_path) {
        panic!(
            "Route paths may contain only {}: {path}",
            ACCEPTABLE_ROUTE_PATH_CHARS_HUMAN_DESCRIPTION
        );
    }
    // `*` is the trailing-wildcard marker. It is only meaningful — and only
    // safe to match host-side (see `match_http_route`) — as the *entire* final
    // path segment: the path is exactly `/*`, or it ends with `/*`. Anything
    // else (a `*` mid-path like `/a/*/b`, or a partial-segment `*` like `/a*b`)
    // is rejected here, at the registration site, so a malformed wildcard can
    // never reach the host matcher.
    if path.contains('*') {
        let is_trailing_wildcard = path == "/*" || path.ends_with("/*");
        // `ends_with("/*")` already excludes a partial-segment trailing `*`
        // like `/a*` (no `/` immediately before the `*`), but we must also
        // reject any *additional* `*` earlier in the path.
        let only_one_star = path.matches('*').count() == 1;
        if !is_trailing_wildcard || !only_one_star {
            panic!(
                "Route paths may use `*` only as the entire final path segment \
                 (a trailing wildcard such as `/*` or `/assets/*`): {path}"
            );
        }
    }
}

#[cfg(feature = "unstable")]
fn routes_overlap(a: &RouteSpec, b: &RouteSpec) -> bool {
    if a.path != b.path {
        return false;
    }
    matches!(a.method, MethodOrAny::Any) || matches!(b.method, MethodOrAny::Any) || a.method == b.method
}

/// Allows performing HTTP requests via [`HttpClient::send`] and [`HttpClient::get`].
///
/// Access an `HttpClient` from within [procedures](crate::procedure)
/// via [the `http` field of the `ProcedureContext`](crate::ProcedureContext::http).
#[non_exhaustive]
pub struct HttpClient {}

impl HttpClient {
    /// Send the HTTP request `request` and wait for its response.
    ///
    /// For simple `GET` requests with no headers, use [`HttpClient::get`] instead.
    ///
    /// Include a [`Timeout`] in the [`Request::extensions`] via [`http::request::Builder::extension`]
    /// to impose a timeout on the request.
    /// When no [`Timeout`] is set, the host applies a default of 30 seconds.
    /// All HTTP requests in SpacetimeDB are clamped to a maximum timeout of 180 seconds;
    /// a requested timeout longer than that is reduced to 180 seconds.
    /// All other extensions in `request` are ignored.
    ///
    /// The returned [`Response`] may have a status code other than 200 OK.
    /// Callers should inspect [`Response::status`] to handle errors returned from the remote server.
    /// This method returns `Err(err)` only when a connection could not be initiated or was dropped,
    /// e.g. due to DNS resolution failure or an unresponsive server.
    ///
    /// # Example
    ///
    /// Send a `POST` request with the header `Content-Type: text/plain`, a string body,
    /// and a timeout of 100 milliseconds, then treat the response as a string and log it:
    ///
    /// ```no_run
    /// # use spacetimedb::{procedure, ProcedureContext, TimeDuration, http::{Timeout, Request}};
    /// # use std::time::Duration;
    /// # #[procedure]
    /// # fn post_somewhere(ctx: &mut ProcedureContext) {
    /// let request = Request::builder()
    ///     .uri("https://some-remote-host.invalid/upload")
    ///     .method("POST")
    ///     .header("Content-Type", "text/plain")
    ///     // Set a timeout of 100 ms, further restricting the default timeout.
    ///     .extension(Timeout::from(TimeDuration::from(Duration::from_millis(100))))
    ///     .body("This is the body of the HTTP request")
    ///     .expect("Building `Request` object failed");
    ///
    /// match ctx.http.send(request) {
    ///     Err(err) => {
    ///         log::error!("HTTP request failed: {err}");
    ///     },
    ///     Ok(response) => {
    ///         let (parts, body) = response.into_parts();
    ///         log::info!(
    ///             "Got response with status {}, body {}",
    ///             parts.status,
    ///             body.into_string_lossy(),
    ///         );
    ///     }
    /// }
    /// # }
    ///
    /// ```
    pub fn send<B: Into<Body>>(&self, request: http::Request<B>) -> Result<Response, Error> {
        let (request, body) = request.map(Into::into).into_parts();
        let request = convert_request(request);
        let request = bsatn::to_vec(&request).expect("Failed to BSATN-serialize `spacetimedb_lib::http::Request`");

        match spacetimedb_bindings_sys::procedure::http_request(&request, &body.into_bytes()) {
            Ok((response_source, body_source)) => {
                let response = read_bytes_source_as::<st_http::Response>(response_source);
                let response = convert_response(response).expect("Invalid http response returned from host");
                let body = if body_source == spacetimedb_bindings_sys::raw::BytesSource::INVALID {
                    // Empty response body — host returns INVALID source for empty bytes
                    Body::from_bytes(Vec::<u8>::new())
                } else {
                    let mut buf = IterBuf::take();
                    read_bytes_source_into(body_source, &mut buf);
                    Body::from_bytes(buf.clone())
                };

                Ok(http::Response::from_parts(response, body))
            }
            Err(err_source) => {
                let message = read_bytes_source_as::<String>(err_source);
                Err(Error { message })
            }
        }
    }

    /// Send a `GET` request to `uri` with no headers and wait for the response.
    ///
    /// # Example
    ///
    /// Send a `GET` request, then treat the response as a string and log it:
    ///
    /// ```no_run
    /// # use spacetimedb::{procedure, ProcedureContext};
    /// # #[procedure]
    /// # fn get_from_somewhere(ctx: &mut ProcedureContext) {
    /// match ctx.http.get("https://some-remote-host.invalid/download") {
    ///     Err(err) => {
    ///         log::error!("HTTP request failed: {err}");
    ///     }
    ///     Ok(response) => {
    ///         let (parts, body) = response.into_parts();
    ///         log::info!(
    ///             "Got response with status {}, body {}",
    ///             parts.status,
    ///             body.into_string_lossy(),
    ///         );
    ///     }
    /// }
    /// # }
    /// ```
    pub fn get(&self, uri: impl TryInto<http::Uri, Error: Into<http::Error>>) -> Result<Response, Error> {
        self.send(
            http::Request::builder()
                .method(http::Method::GET)
                .uri(uri)
                .body(Body::empty())?,
        )
    }
}

fn convert_request(parts: http::request::Parts) -> st_http::Request {
    let http::request::Parts {
        method,
        uri,
        version,
        headers,
        mut extensions,
        ..
    } = parts;

    let timeout = extensions.remove::<Timeout>();
    if !extensions.is_empty() {
        log::warn!("Converting HTTP `Request` with unrecognized extensions");
    }
    st_http::Request {
        method: match method {
            http::Method::GET => st_http::Method::Get,
            http::Method::HEAD => st_http::Method::Head,
            http::Method::POST => st_http::Method::Post,
            http::Method::PUT => st_http::Method::Put,
            http::Method::DELETE => st_http::Method::Delete,
            http::Method::CONNECT => st_http::Method::Connect,
            http::Method::OPTIONS => st_http::Method::Options,
            http::Method::TRACE => st_http::Method::Trace,
            http::Method::PATCH => st_http::Method::Patch,
            _ => st_http::Method::Extension(method.to_string()),
        },
        headers: headers
            .into_iter()
            .map(|(k, v)| (k.map(|k| k.as_str().into()), v.as_bytes().into()))
            .collect(),
        timeout: timeout.map(Into::into),
        uri: uri.to_string(),
        version: match version {
            http::Version::HTTP_09 => st_http::Version::Http09,
            http::Version::HTTP_10 => st_http::Version::Http10,
            http::Version::HTTP_11 => st_http::Version::Http11,
            http::Version::HTTP_2 => st_http::Version::Http2,
            http::Version::HTTP_3 => st_http::Version::Http3,
            _ => unreachable!("Unknown HTTP version: {version:?}"),
        },
    }
}

fn convert_response(response: st_http::Response) -> http::Result<http::response::Parts> {
    let st_http::Response { headers, version, code } = response;

    let (mut response, ()) = http::Response::new(()).into_parts();
    response.version = match version {
        st_http::Version::Http09 => http::Version::HTTP_09,
        st_http::Version::Http10 => http::Version::HTTP_10,
        st_http::Version::Http11 => http::Version::HTTP_11,
        st_http::Version::Http2 => http::Version::HTTP_2,
        st_http::Version::Http3 => http::Version::HTTP_3,
    };
    response.status = http::StatusCode::from_u16(code)?;
    response.headers = headers
        .into_iter()
        .map(|(k, v)| Ok((k.into_string().try_into()?, v.into_vec().try_into()?)))
        .collect::<http::Result<_>>()?;
    Ok(response)
}

#[cfg(feature = "unstable")]
pub(crate) fn request_from_wire(request: st_http::Request, body: Bytes) -> http::Request<Body> {
    let st_http::Request {
        method,
        headers,
        timeout: _,
        uri,
        version,
    } = request;

    let method = match method {
        st_http::Method::Get => http::Method::GET,
        st_http::Method::Head => http::Method::HEAD,
        st_http::Method::Post => http::Method::POST,
        st_http::Method::Put => http::Method::PUT,
        st_http::Method::Delete => http::Method::DELETE,
        st_http::Method::Connect => http::Method::CONNECT,
        st_http::Method::Options => http::Method::OPTIONS,
        st_http::Method::Trace => http::Method::TRACE,
        st_http::Method::Patch => http::Method::PATCH,
        st_http::Method::Extension(ext) => {
            http::Method::from_bytes(ext.as_bytes()).expect("Invalid HTTP method from host")
        }
    };

    let request = http::Request::builder()
        .method(method)
        .uri(http::Uri::from_str(&uri).expect("Invalid URI from host"))
        .body(Body::from_bytes(body))
        .expect("Failed to build request");

    let (mut parts, body) = request.into_parts();
    parts.version = match version {
        st_http::Version::Http09 => http::Version::HTTP_09,
        st_http::Version::Http10 => http::Version::HTTP_10,
        st_http::Version::Http11 => http::Version::HTTP_11,
        st_http::Version::Http2 => http::Version::HTTP_2,
        st_http::Version::Http3 => http::Version::HTTP_3,
    };
    parts.headers = headers
        .into_iter()
        .map(|(k, v)| {
            let name = http::HeaderName::from_bytes(k.as_bytes()).expect("Invalid header name from host");
            let value = http::HeaderValue::from_bytes(v.as_ref()).expect("Invalid header value from host");
            (name, value)
        })
        .collect();

    http::Request::from_parts(parts, body)
}

#[cfg(feature = "unstable")]
pub(crate) fn response_into_wire(response: http::Response<Body>) -> (st_http::Response, Bytes) {
    let (parts, body) = response.into_parts();
    let st_response = st_http::Response {
        headers: parts
            .headers
            .into_iter()
            .map(|(k, v)| (k.map(|k| k.as_str().into()), v.as_bytes().into()))
            .collect(),
        version: match parts.version {
            http::Version::HTTP_09 => st_http::Version::Http09,
            http::Version::HTTP_10 => st_http::Version::Http10,
            http::Version::HTTP_11 => st_http::Version::Http11,
            http::Version::HTTP_2 => st_http::Version::Http2,
            http::Version::HTTP_3 => st_http::Version::Http3,
            _ => unreachable!("Unknown HTTP version: {:?}", parts.version),
        },
        code: parts.status.as_u16(),
    };

    // Streaming follow-up: stop collecting the whole response body here once
    // handler responses can write incrementally to a body sink.
    (st_response, body.into_bytes())
}

/// Split a streaming `Response` into its wire head (`st_http::Response`) and the
/// streaming-body producer (`WEB-013`).
///
/// The caller (`__call_http_handler__`) commits the head via `http_response_begin`
/// and then drives the producer; this function only deconstructs the response. It
/// must only be called when [`Body::is_stream`] is true.
#[cfg(feature = "unstable")]
pub(crate) fn stream_response_into_wire(response: http::Response<Body>) -> (st_http::Response, StreamProducer) {
    let (parts, body) = response.into_parts();
    let st_response = st_http::Response {
        headers: parts
            .headers
            .into_iter()
            .map(|(k, v)| (k.map(|k| k.as_str().into()), v.as_bytes().into()))
            .collect(),
        version: match parts.version {
            http::Version::HTTP_09 => st_http::Version::Http09,
            http::Version::HTTP_10 => st_http::Version::Http10,
            http::Version::HTTP_11 => st_http::Version::Http11,
            http::Version::HTTP_2 => st_http::Version::Http2,
            http::Version::HTTP_3 => st_http::Version::Http3,
            _ => unreachable!("Unknown HTTP version: {:?}", parts.version),
        },
        code: parts.status.as_u16(),
    };
    let producer = match body.inner {
        BodyInner::Stream(producer) => producer,
        BodyInner::Bytes(_) => unreachable!("stream_response_into_wire called on a buffered body"),
    };
    (st_response, producer)
}

/// Represents the body of an HTTP request or response.
pub struct Body {
    inner: BodyInner,
}

impl Body {
    /// Treat the body as a sequence of bytes.
    ///
    /// A streaming body (`WEB-013`, constructed via [`Response::stream`]) has no
    /// materialized bytes; calling `into_bytes` on one returns an empty `Bytes`.
    /// The streaming producer is consumed by the host streaming ABI in
    /// [`crate::rt`], never by this accessor.
    pub fn into_bytes(self) -> Bytes {
        match self.inner {
            BodyInner::Bytes(bytes) => bytes,
            #[cfg(feature = "unstable")]
            BodyInner::Stream(_) => Bytes::new(),
        }
    }

    /// Convert the body into a [`String`], erroring if it is not valid UTF-8.
    pub fn into_string(self) -> Result<String, std::string::FromUtf8Error> {
        String::from_utf8(self.into_bytes().into())
    }

    /// Convert the body into a [`String`], replacing invalid UTF-8 with
    /// `U+FFFD REPLACEMENT CHARACTER`, which looks like this: �.
    ///
    /// See [`String::from_utf8_lossy`] for more details on the conversion.
    pub fn into_string_lossy(self) -> String {
        self.into_string()
            .unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned())
    }

    /// Construct a `Body` consisting of `bytes`.
    pub fn from_bytes(bytes: impl Into<Bytes>) -> Body {
        Body {
            inner: BodyInner::Bytes(bytes.into()),
        }
    }

    /// An empty body, suitable for a `GET` request.
    pub fn empty() -> Body {
        ().into()
    }

    /// Is `self` exactly zero bytes?
    ///
    /// A streaming body is never considered empty (its length is not known until
    /// it is produced), so this returns `false` for the streaming variant.
    pub fn is_empty(&self) -> bool {
        match &self.inner {
            BodyInner::Bytes(bytes) => bytes.is_empty(),
            #[cfg(feature = "unstable")]
            BodyInner::Stream(_) => false,
        }
    }

    /// Whether this body is a streaming producer (`WEB-013`) rather than buffered
    /// bytes. The guest dispatch (`__call_http_handler__`) uses this to choose the
    /// streaming pump (begin/write/finish) over the buffered drain.
    #[cfg(feature = "unstable")]
    pub(crate) fn is_stream(&self) -> bool {
        matches!(self.inner, BodyInner::Stream(_))
    }

    /// Construct a streaming response body from a `producer` closure (`WEB-013`,
    /// SPEC §3 / §5).
    ///
    /// The `producer` is handed a [`BodySink`] and writes already-framed chunks
    /// (SSE events or raw chunked bytes — the framework frames them) to it. Each
    /// [`BodySink::write`] applies backpressure on the host's bounded channel; a
    /// [`StreamError::Closed`] means the client disconnected (treat as
    /// cancellation and stop producing).
    ///
    /// The producer runs *after* the host has committed the response head (via
    /// `http_response_begin`), so all fallible setup (retrieval, auth) must happen
    /// **before** building the streaming `Body` — once the head flushes the status
    /// cannot change (SPEC §3.5). The higher-level `spacetimedb-web` `Sse`/`Stream`
    /// builders enforce that ordering.
    #[cfg(feature = "unstable")]
    pub fn from_stream<F>(producer: F) -> Body
    where
        F: FnOnce(&mut BodySink) -> Result<(), StreamError> + 'static,
    {
        Body {
            inner: BodyInner::Stream(Box::new(producer)),
        }
    }
}

impl Default for Body {
    fn default() -> Self {
        Self::empty()
    }
}

macro_rules! impl_body_from_bytes {
    ($bytes:ident : $t:ty => $conv:expr) => {
        impl From<$t> for Body {
            fn from($bytes: $t) -> Body {
                Body::from_bytes($conv)
            }
        }
    };
    ($t:ty) => {
        impl_body_from_bytes!(bytes : $t => bytes);
    };
}

impl_body_from_bytes!(String);
impl_body_from_bytes!(Vec<u8>);
impl_body_from_bytes!(Box<[u8]>);
impl_body_from_bytes!(&'static [u8]);
impl_body_from_bytes!(&'static str);
impl_body_from_bytes!(_unit: () => Bytes::new());

enum BodyInner {
    Bytes(Bytes),
    /// A streaming producer (`WEB-013`). The boxed closure is invoked once, by
    /// the guest dispatch, with a [`BodySink`] over the host streaming sink. Not
    /// `Send`/`Sync`: the guest runs single-threaded, and the producer is driven
    /// inline by `__call_http_handler__`.
    #[cfg(feature = "unstable")]
    Stream(StreamProducer),
}

/// The boxed streaming-body producer behind [`Body::from_stream`].
#[cfg(feature = "unstable")]
type StreamProducer = Box<dyn FnOnce(&mut BodySink) -> Result<(), StreamError>>;

/// An error raised while producing a streaming response body (`WEB-013`).
///
/// The dominant case is [`StreamError::Closed`]: the host returned `STREAM_CLOSED`
/// from a chunk write because the client disconnected (or the downstream is gone).
/// A producer that observes `Closed` should stop immediately — there is nobody
/// left to receive further chunks. The `spacetimedb-web` framework converts this
/// into a graceful early-stop, not an error frame (the connection is already
/// gone).
#[cfg(feature = "unstable")]
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub enum StreamError {
    /// The streaming body receiver was dropped — the client disconnected. Treat as
    /// cancellation: stop producing.
    Closed,
    /// The bounded streaming channel was full and a non-blocking write was
    /// requested. The default [`BodySink::write`] awaits a permit on the host side
    /// and never surfaces this; it is reserved for a future try-write variant.
    WouldBlock,
    /// The provided sink handle was not valid (e.g. used after finish). Indicates a
    /// framework bug rather than a client condition.
    NoSuchStream,
    /// Any other host errno returned from a streaming syscall, preserved as its raw
    /// code for diagnostics.
    Host(u16),
}

#[cfg(feature = "unstable")]
impl StreamError {
    fn from_errno(errno: spacetimedb_bindings_sys::Errno) -> Self {
        use spacetimedb_bindings_sys::Errno;
        // Compared with `==` (not const-pattern matching) to mirror the rest of the
        // bindings' errno handling.
        if errno == Errno::STREAM_CLOSED {
            StreamError::Closed
        } else if errno == Errno::WOULD_BLOCK_BACKPRESSURE {
            StreamError::WouldBlock
        } else if errno == Errno::NO_SUCH_STREAM {
            StreamError::NoSuchStream
        } else {
            StreamError::Host(errno.code())
        }
    }
}

#[cfg(feature = "unstable")]
impl std::fmt::Display for StreamError {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        match self {
            StreamError::Closed => f.write_str("streaming body closed (client disconnected)"),
            StreamError::WouldBlock => f.write_str("streaming body channel full (would block)"),
            StreamError::NoSuchStream => f.write_str("invalid streaming body sink handle"),
            StreamError::Host(code) => write!(f, "streaming body host error (errno {code})"),
        }
    }
}

#[cfg(feature = "unstable")]
impl std::error::Error for StreamError {}

/// A guest handle to the host's streaming response body sink (`WEB-013`).
///
/// Obtained inside a [`Body::from_stream`] producer after the host has begun the
/// response (`http_response_begin`). Each [`Self::write`] sends one already-framed
/// chunk through the host's bounded `mpsc`, awaiting a send permit on the host side
/// — so the write *is* the backpressure point, and a slow client transparently
/// suspends the (single-threaded) guest handler rather than buffering unboundedly.
///
/// The sink is finished automatically (`http_body_finish`) by the dispatch when the
/// producer returns; the producer does not call finish itself.
#[cfg(feature = "unstable")]
pub struct BodySink {
    handle: u32,
}

#[cfg(feature = "unstable")]
impl BodySink {
    /// Wrap a raw host sink handle. Crate-internal: only the dispatch
    /// (`__call_http_handler__`) constructs one, from the handle returned by
    /// `http_response_begin`.
    pub(crate) fn from_handle(handle: u32) -> Self {
        BodySink { handle }
    }

    /// The underlying host sink handle.
    pub(crate) fn handle(&self) -> u32 {
        self.handle
    }

    /// Write one already-framed `chunk` to the streaming body, awaiting a send
    /// permit (backpressure) on the host side.
    ///
    /// Returns [`StreamError::Closed`] if the client disconnected — the producer
    /// should stop. An empty `chunk` is a no-op (it would otherwise emit a
    /// zero-length frame).
    pub fn write(&mut self, chunk: &[u8]) -> Result<(), StreamError> {
        if chunk.is_empty() {
            return Ok(());
        }
        spacetimedb_bindings_sys::http_stream::body_write(self.handle, chunk).map_err(StreamError::from_errno)
    }
}

/// An HTTP extension to specify a timeout for requests made by a procedure running in a SpacetimeDB database.
///
/// Pass an instance of this type to [`http::request::Builder::extension`] to set a timeout on a request.
///
/// This timeout applies to the entire request,
/// from when the headers are first sent to when the response body is fully downloaded.
/// This is sometimes called a total timeout, the sum of the connect timeout and the read timeout.
#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Timeout(pub TimeDuration);

impl From<TimeDuration> for Timeout {
    fn from(timeout: TimeDuration) -> Timeout {
        Timeout(timeout)
    }
}

impl From<Timeout> for TimeDuration {
    fn from(Timeout(timeout): Timeout) -> TimeDuration {
        timeout
    }
}

/// An error that may arise from an HTTP call.
#[derive(Clone, Debug)]
pub struct Error {
    /// A string message describing the error.
    ///
    /// It would be nice if we could store a more interesting object here,
    /// ideally a type-erased `dyn Trait` cause,
    /// rather than just a string, similar to how `anyhow` does.
    /// This is not possible because we need to serialize `Error` for transport to WASM,
    /// meaning it must have a concrete static type.
    /// `reqwest::Error`, which is the source for these,
    /// is type-erased enough that the best we can do (at least, the best we can do easily)
    /// is to eagerly string-ify the error.
    message: String,
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        let Error { message } = self;
        f.write_str(message)
    }
}

impl std::error::Error for Error {}

impl From<http::Error> for Error {
    fn from(err: http::Error) -> Self {
        Error {
            message: err.to_string(),
        }
    }
}

#[cfg(all(test, feature = "unstable"))]
mod tests {
    use super::*;

    #[test]
    fn request_from_wire_preserves_metadata_and_body() {
        let request = st_http::Request {
            method: st_http::Method::Post,
            headers: vec![
                (
                    Some("content-type".into()),
                    b"application/octet-stream".as_slice().into(),
                ),
                (Some("x-echo".into()), b"value".as_slice().into()),
            ]
            .into_iter()
            .collect(),
            timeout: None,
            uri: "https://example.invalid/upload?x=1".to_string(),
            version: st_http::Version::Http2,
        };

        let request = request_from_wire(request, Bytes::from_static(b"payload"));

        assert_eq!(request.method(), http::Method::POST);
        assert_eq!(request.version(), http::Version::HTTP_2);
        assert_eq!(
            request.uri(),
            &http::Uri::from_static("https://example.invalid/upload?x=1")
        );
        assert_eq!(request.headers()["content-type"], "application/octet-stream");
        assert_eq!(request.headers()["x-echo"], "value");
        assert_eq!(request.into_body().into_bytes(), Bytes::from_static(b"payload"));
    }

    #[test]
    fn response_into_wire_splits_metadata_and_body() {
        let response = http::Response::builder()
            .status(201)
            .version(http::Version::HTTP_11)
            .header("content-type", "text/plain")
            .header("x-result", "ok")
            .body(Body::from_bytes("created"))
            .expect("response builder should not fail");

        let (response_meta, response_body) = response_into_wire(response);

        assert_eq!(response_meta.code, 201);
        assert!(matches!(response_meta.version, st_http::Version::Http11));

        let headers = response_meta.headers.into_iter().collect::<Vec<_>>();
        assert_eq!(headers.len(), 2);
        assert_eq!(headers[0].0.as_ref(), "content-type");
        assert_eq!(&headers[0].1[..], b"text/plain");
        assert_eq!(headers[1].0.as_ref(), "x-result");
        assert_eq!(&headers[1].1[..], b"ok");
        assert_eq!(response_body, Bytes::from_static(b"created"));
    }

    // ----- assert_valid_path: trailing-wildcard registration rules -----------

    #[test]
    fn assert_valid_path_accepts_plain_and_root_paths() {
        // The pre-existing acceptable shapes still pass.
        assert_valid_path("");
        assert_valid_path("/");
        assert_valid_path("/health");
        assert_valid_path("/assets/app");
    }

    #[test]
    fn assert_valid_path_accepts_global_catch_all() {
        // `/*` is the global catch-all the framework mounts as a single host route.
        assert_valid_path("/*");
    }

    #[test]
    fn assert_valid_path_accepts_prefixed_trailing_wildcard() {
        assert_valid_path("/assets/*");
        assert_valid_path("/a/b/c/*");
    }

    #[test]
    #[should_panic(expected = "only as the entire final path segment")]
    fn assert_valid_path_rejects_partial_segment_wildcard() {
        // `*` glued to other chars in a segment is not a trailing wildcard.
        assert_valid_path("/a*b");
    }

    #[test]
    #[should_panic(expected = "only as the entire final path segment")]
    fn assert_valid_path_rejects_mid_path_wildcard() {
        // `*` must be the LAST segment; a wildcard followed by more path is invalid.
        assert_valid_path("/*/x");
    }

    #[test]
    #[should_panic(expected = "only as the entire final path segment")]
    fn assert_valid_path_rejects_trailing_partial_segment_wildcard() {
        // Ends with `*` but not with `/*` — the `*` is not a whole segment.
        assert_valid_path("/assets*");
    }

    #[test]
    #[should_panic(expected = "only as the entire final path segment")]
    fn assert_valid_path_rejects_multiple_wildcards() {
        assert_valid_path("/*/*");
    }
}
