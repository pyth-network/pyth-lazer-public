const CHANNEL_CAPACITY: usize = 1000;
const DEFAULT_CONNECT_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(5);

pub mod api_client;
pub mod arc_swap;
pub mod backoff;
pub mod hermes_client;
pub mod hermes_ws_connection;
pub mod resilient_hermes_ws_connection;
mod resilient_http_client;
pub mod resilient_ws_connection;
pub mod router_client;
pub mod state_client;
pub mod stream_client;
pub mod ws_connection;
