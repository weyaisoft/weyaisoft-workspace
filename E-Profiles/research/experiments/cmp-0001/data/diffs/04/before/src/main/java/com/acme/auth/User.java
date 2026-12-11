package com.acme.auth;

public record User(long id, String email, String passwordHash, boolean active) {}
