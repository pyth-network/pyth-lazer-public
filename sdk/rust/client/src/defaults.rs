//! Default settings shared by the clients in this crate.

use std::time::Duration;

/// Timeout of an individual HTTP request.
pub(crate) const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);

/// Interval between periodic queries to HTTP services.
pub(crate) const UPDATE_INTERVAL: Duration = Duration::from_secs(30);

/// Capacity of communication channels created by the clients.
pub(crate) const CHANNEL_CAPACITY: usize = 1000;

/// Number of entries kept in the cache that deduplicates updates from redundant connections.
pub(crate) const DEDUP_CACHE_SIZE: usize = 100_000;

/// How long an update stays in the deduplication cache.
pub(crate) const DEDUP_TTL: Duration = Duration::from_secs(10);

/// Timeout of a WebSocket connection.
pub(crate) const WS_TIMEOUT: Duration = Duration::from_secs(5);

/// Time allowed to open a WebSocket connection (TCP connect, TLS handshake and HTTP upgrade).
pub(crate) const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);

/// A connection that stays up this long resets its reconnect backoff.
pub(crate) const BACKOFF_RESET_DURATION: Duration = Duration::from_secs(10);

/// Serde default for `request_timeout` settings.
pub(crate) fn default_request_timeout() -> Duration {
    REQUEST_TIMEOUT
}

/// Serde default for `update_interval` settings.
pub(crate) fn default_update_interval() -> Duration {
    UPDATE_INTERVAL
}

/// Serde default for `channel_capacity` settings.
pub(crate) fn default_channel_capacity() -> usize {
    CHANNEL_CAPACITY
}
