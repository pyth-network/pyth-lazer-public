#![allow(clippy::unwrap_used, clippy::disallowed_methods, reason = "test")]

//! Asserts that a connection attempt to a server that never completes the
//! WebSocket handshake times out and is retried, instead of blocking the
//! connection task forever.
//!
//! Probe: a mock TCP server accepts connections, holds them open and never
//! answers the HTTP upgrade. Each accept is one connection attempt, so the
//! accept count shows whether the client gave up on the stuck attempt and
//! retried.

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use pyth_lazer_client::backoff::{PythLazerExponentialBackoff, PythLazerExponentialBackoffBuilder};
use pyth_lazer_client::hermes_client::PythLazerHermesClientBuilder;
use pyth_lazer_client::stream_client::PythLazerStreamClientBuilder;

struct UnresponsiveServer {
    addr: std::net::SocketAddr,
    accept_count: Arc<AtomicUsize>,
}

/// Accepts TCP connections and never writes a byte back.
async fn start_unresponsive_server() -> UnresponsiveServer {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let accept_count = Arc::new(AtomicUsize::new(0));
    let cc = accept_count.clone();
    tokio::spawn(async move {
        let mut held = Vec::new();
        loop {
            let Ok((socket, _)) = listener.accept().await else {
                return;
            };
            cc.fetch_add(1, Ordering::Relaxed);
            held.push(socket);
        }
    });
    UnresponsiveServer { addr, accept_count }
}

fn fast_backoff() -> PythLazerExponentialBackoff {
    PythLazerExponentialBackoffBuilder::new()
        .with_initial_interval(Duration::from_millis(10))
        .with_max_interval(Duration::from_millis(50))
        .build()
}

async fn stream_client_attempts(connect_timeout: Duration, wait: Duration) -> usize {
    let server = start_unresponsive_server().await;
    let url = format!("ws://{}/v1/stream", server.addr).parse().unwrap();
    let mut client = PythLazerStreamClientBuilder::new("test_token".to_string())
        .with_endpoints(vec![url])
        .with_num_connections(1)
        .with_backoff(fast_backoff())
        .with_connect_timeout(connect_timeout)
        .build()
        .unwrap();
    let _receiver = client.start().await.unwrap();
    tokio::time::sleep(wait).await;
    server.accept_count.load(Ordering::Relaxed)
}

async fn hermes_client_attempts(connect_timeout: Duration, wait: Duration) -> usize {
    let server = start_unresponsive_server().await;
    let url = format!("ws://{}", server.addr).parse().unwrap();
    let mut client = PythLazerHermesClientBuilder::new("test_token".to_string())
        .with_endpoints(vec![url])
        .with_num_connections(1)
        .with_backoff(fast_backoff())
        .with_connect_timeout(connect_timeout)
        .build()
        .unwrap();
    let _receiver = client.start().await.unwrap();
    tokio::time::sleep(wait).await;
    server.accept_count.load(Ordering::Relaxed)
}

#[tokio::test]
async fn stream_client_retries_a_stuck_handshake() {
    let attempts = stream_client_attempts(Duration::from_millis(100), Duration::from_secs(1)).await;
    assert!(
        attempts >= 3,
        "expected the stuck handshake to time out and retry, got {attempts} attempts"
    );
}

#[tokio::test]
async fn stream_client_waits_for_the_connect_timeout() {
    // Control: with a long connect timeout, the single stuck attempt is still
    // pending after the wait, so the retries above come from the timeout.
    let attempts =
        stream_client_attempts(Duration::from_secs(30), Duration::from_millis(500)).await;
    assert_eq!(attempts, 1);
}

#[tokio::test]
async fn hermes_client_retries_a_stuck_handshake() {
    let attempts = hermes_client_attempts(Duration::from_millis(100), Duration::from_secs(1)).await;
    assert!(
        attempts >= 3,
        "expected the stuck handshake to time out and retry, got {attempts} attempts"
    );
}
