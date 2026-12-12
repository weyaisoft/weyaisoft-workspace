async def observe(invocation):
    return {"schema_version": 1, "protocol_version": 1,
            **{key: invocation[key] for key in ("hook_id", "invocation_id", "attempt_id")},
            "status": "completed"}
