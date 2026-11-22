package com.acme.auth;

/** Raised for authentication failures; the message is a stable error code returned to clients. */
public class AuthException extends RuntimeException {
    public AuthException(String code) {
        super(code);
    }

    public String code() {
        return getMessage();
    }
}
