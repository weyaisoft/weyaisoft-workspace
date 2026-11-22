# Serialize bundle publication per depot route

The dispatcher shares a worker across delivery goroutines. Keep the stage and commit for one depot/route pair together while allowing different routes to publish in parallel. A canceled delivery should be able to leave the queue, and idle routes should release their bookkeeping.
