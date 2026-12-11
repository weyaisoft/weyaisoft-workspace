package com.acme.auth;

import java.util.Optional;

public interface UserRepository {
    Optional<User> findById(long id);

    Optional<User> findByEmail(String normalisedEmail);

    void updatePasswordHash(long userId, String passwordHash);
}
