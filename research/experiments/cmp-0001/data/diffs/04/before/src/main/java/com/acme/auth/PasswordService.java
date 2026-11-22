package com.acme.auth;

import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.spec.KeySpec;
import java.util.Base64;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;

/**
 * Hashes, verifies and changes user passwords.
 *
 * <p>Stored hashes have the form {@code iterations:salt:derivedKey} with Base64 salt and key.
 */
public class PasswordService {
    private static final int ITERATIONS = 210_000;
    private static final int KEY_LENGTH_BITS = 256;
    private static final int SALT_BYTES = 16;
    private static final int MIN_PASSWORD_LENGTH = 12;

    private final UserRepository users;
    private final SecureRandom random = new SecureRandom();

    public PasswordService(UserRepository users) {
        this.users = users;
    }

    public String hash(char[] password) {
        byte[] salt = new byte[SALT_BYTES];
        random.nextBytes(salt);
        byte[] derived = derive(password, salt, ITERATIONS);
        return ITERATIONS + ":" + b64(salt) + ":" + b64(derived);
    }

    public boolean verify(char[] password, String stored) {
        String[] parts = stored.split(":");
        if (parts.length != 3) {
            return false;
        }
        int iterations = Integer.parseInt(parts[0]);
        byte[] salt = Base64.getDecoder().decode(parts[1]);
        byte[] expected = Base64.getDecoder().decode(parts[2]);
        byte[] actual = derive(password, salt, iterations);
        return MessageDigest.isEqual(expected, actual);
    }

    public void changePassword(long userId, char[] currentPassword, char[] newPassword) {
        User user = users.findById(userId).orElseThrow(() -> new AuthException("unknown_user"));
        if (!verify(currentPassword, user.passwordHash())) {
            throw new AuthException("invalid_credentials");
        }
        validateStrength(newPassword);
        users.updatePasswordHash(userId, hash(newPassword));
    }

    void validateStrength(char[] password) {
        if (password.length < MIN_PASSWORD_LENGTH) {
            throw new AuthException("password_too_short");
        }
    }

    private static byte[] derive(char[] password, byte[] salt, int iterations) {
        try {
            KeySpec spec = new PBEKeySpec(password, salt, iterations, KEY_LENGTH_BITS);
            return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded();
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("PBKDF2 unavailable", e);
        }
    }

    private static String b64(byte[] bytes) {
        return Base64.getEncoder().encodeToString(bytes);
    }
}
