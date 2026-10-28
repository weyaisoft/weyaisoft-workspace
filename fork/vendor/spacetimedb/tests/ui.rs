#[test]
fn ui() {
    let t = trybuild::TestCases::new();

    t.compile_fail("tests/ui/memory-backend.rs");
    t.compile_fail("tests/ui/reducers.rs");
    t.compile_fail("tests/ui/tables.rs");
    t.compile_fail("tests/ui/vector-index.rs");
    t.compile_fail("tests/ui/fabric-aging-interval.rs");
    t.compile_fail("tests/ui/views-more.rs");
    t.compile_fail("tests/ui/views.rs");

    #[cfg(feature = "unstable")]
    {
        t.compile_fail("tests/ui/http_handlers.rs");
    }

    #[cfg(all(feature = "unstable", not(windows)))]
    {
        t.pass("tests/pass/http_handler_no_style_warnings.rs");
        t.pass("tests/pass/table_index_name_conflict.rs");
        t.pass("tests/pass/table_name_name_conflict.rs");
    }

    // Positive smoke test for memory_engine(…): verifies the attribute parses
    // and expands without error on the native host target (MEM-001, Fix 5).
    // Does NOT reference spacetimedb_memory types (not a dev-dep here); the
    // wasm32 gate is modules/memory-macro-smoke built with --target wasm32.
    t.pass("tests/pass/memory_engine_smoke.rs");

    // BUG-001 regression: fabric_payload(…) must compile with claim_token as a
    // plain Option<String> column (no #[unique]). Two Pending rows with
    // claim_token=None must coexist without a type-level or compile-time conflict.
    // If #[unique] is re-added, a second Pending insert would panic at runtime
    // with errno 12; this test catches the macro regression at compile time.
    t.pass("tests/pass/fabric_payload_smoke.rs");

    // EVAL-035 / Context Engine Phase B: context_frame(…) must compile and
    // inject all 22 envelope fields + emit ContextItem/ContextTransition sidecars
    // + generate the FrameCell impl and the ContextExt ext-trait.
    t.pass("tests/pass/context_frame_smoke.rs");

    t.pass("tests/pass/worldline_operation_smoke.rs");
}
