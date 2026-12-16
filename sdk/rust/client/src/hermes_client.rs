use {
    crate::{
        backoff::{PythLazerExponentialBackoff, PythLazerExponentialBackoffBuilder},
        defaults::{
            CHANNEL_CAPACITY, CONNECT_TIMEOUT, DEDUP_CACHE_SIZE, DEDUP_TTL, REQUEST_TIMEOUT,
            WS_TIMEOUT,
        },
        hermes_ws_connection::HermesServerMessageWrapper,
        resilient_hermes_ws_connection::PythLazerResilientHermesWSConnection,
        resilient_ws_connection::ResilientWSConnectionConfig,
    },
    anyhow::{Result, anyhow, bail},
    backoff::ExponentialBackoff,
    pyth_lazer_protocol::{
        api::Channel,
        hermes::{HermesWsClientMessage, HermesWsServerMessage, PriceFeedMetadata},
        time::FixedRate,
    },
    std::time::Duration,
    tokio::sync::mpsc::{self, error::TrySendError},
    tracing::{Instrument, error, info_span, warn},
    ttl_cache::TtlCache,
    url::Url,
};

const WS_URL: &str = "/hermes/ws";
const METADATA_URL: &str = "/hermes/v2/price_feeds";

const DEFAULT_ENDPOINTS: [&str; 3] = [
    "wss://pyth-0.dourolabs.app",
    "wss://pyth-1.dourolabs.app",
    "wss://pyth-2.dourolabs.app",
];

const DEFAULT_NUM_CONNECTIONS: usize = 6;

pub struct PythLazerHermesClient {
    endpoints: Vec<Url>,
    access_token: String,
    channel: Channel,
    num_connections: usize,
    connections: Vec<PythLazerResilientHermesWSConnection>,
    backoff: ExponentialBackoff,
    timeout: Duration,
    connect_timeout: Duration,
    channel_capacity: usize,
    http_client: reqwest::Client,
}

impl PythLazerHermesClient {
    /// Creates a client. `timeout` applies to the WebSocket connections and
    /// `request_timeout` to each HTTP request made by [`Self::fetch_metadata`].
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        endpoints: Vec<Url>,
        access_token: String,
        channel: Channel,
        num_connections: usize,
        backoff: PythLazerExponentialBackoff,
        timeout: Duration,
        connect_timeout: Duration,
        channel_capacity: usize,
        request_timeout: Duration,
    ) -> Result<Self> {
        if endpoints.is_empty() {
            bail!("At least one endpoint must be provided");
        }
        Ok(Self {
            endpoints,
            access_token,
            channel,
            num_connections,
            connections: Vec::new(),
            backoff: backoff.into(),
            timeout,
            connect_timeout,
            channel_capacity,
            http_client: reqwest::Client::builder()
                .timeout(request_timeout)
                .build()?,
        })
    }

    pub async fn start(&mut self) -> Result<mpsc::Receiver<HermesWsServerMessage>> {
        let (output_sender, output_receiver) =
            mpsc::channel::<HermesWsServerMessage>(self.channel_capacity);
        let (ws_sender, mut ws_receiver) =
            mpsc::channel::<HermesServerMessageWrapper>(CHANNEL_CAPACITY);

        for i in 0..self.num_connections {
            let mut endpoint = self.endpoints[i % self.endpoints.len()].clone();
            endpoint.set_path(WS_URL);

            let connection = PythLazerResilientHermesWSConnection::new(
                ResilientWSConnectionConfig {
                    endpoint,
                    access_token: self.access_token.clone(),
                    backoff: self.backoff.clone(),
                    timeout: self.timeout,
                    connect_timeout: self.connect_timeout,
                },
                self.channel,
                ws_sender.clone(),
            );
            self.connections.push(connection);
        }

        let mut seen_updates = TtlCache::new(DEDUP_CACHE_SIZE);

        #[allow(clippy::disallowed_methods, reason = "instrumented")]
        tokio::spawn(
            async move {
                while let Some(msg) = ws_receiver.recv().await {
                    let cache_key = msg.cache_key();
                    if seen_updates.contains_key(&cache_key) {
                        continue;
                    }
                    seen_updates.insert(cache_key, true, DEDUP_TTL);

                    match output_sender.try_send(msg.0) {
                        Ok(_) => (),
                        Err(TrySendError::Full(r)) => {
                            warn!("Sender channel is full, responses will be delayed");
                            if output_sender.send(r).await.is_err() {
                                error!("Sender channel is closed, stopping client");
                            }
                        }
                        Err(TrySendError::Closed(_)) => {
                            error!("Sender channel is closed, stopping client");
                            break;
                        }
                    }
                }
            }
            .instrument(info_span!("hermes client task", endpoints = ?self.endpoints)),
        );

        Ok(output_receiver)
    }

    pub async fn send_message(&mut self, message: HermesWsClientMessage) -> Result<()> {
        for connection in &mut self.connections {
            connection.send_message(message.clone()).await?;
        }

        Ok(())
    }

    pub async fn fetch_metadata(&self) -> Result<Vec<PriceFeedMetadata>> {
        for endpoint in &self.endpoints {
            let mut metadata_url = endpoint.clone();
            metadata_url.set_path(METADATA_URL);

            if metadata_url.scheme() == "ws" {
                metadata_url
                    .set_scheme("http")
                    .map_err(|_| anyhow!("Unable to set metadata URL scheme to http"))?;
            } else if metadata_url.scheme() == "wss" {
                metadata_url
                    .set_scheme("https")
                    .map_err(|_| anyhow!("Unable to set metadata URL scheme to https"))?;
            };

            let response = match self
                .http_client
                .get(metadata_url.as_str())
                .header("Authorization", format!("Bearer {}", self.access_token))
                .send()
                .await
            {
                Ok(resp) => resp,
                Err(error) => {
                    warn!(
                        ?error,
                        "Failed to fetch metadata from endpoint: {}", metadata_url
                    );
                    continue;
                }
            };

            let feeds: Vec<PriceFeedMetadata> = match response.json().await {
                Ok(feeds) => feeds,
                Err(error) => {
                    warn!(
                        ?error,
                        "Failed to parse metadata from endpoint: {}", metadata_url
                    );
                    continue;
                }
            };

            return Ok(feeds);
        }
        bail!("Failed to fetch metadata from any endpoint");
    }
}

/// Builder for [`PythLazerHermesClient`].
pub struct PythLazerHermesClientBuilder {
    endpoints: Vec<Url>,
    access_token: String,
    channel: Channel,
    num_connections: usize,
    backoff: PythLazerExponentialBackoff,
    timeout: Duration,
    connect_timeout: Duration,
    channel_capacity: usize,
    request_timeout: Duration,
}

impl PythLazerHermesClientBuilder {
    pub fn new(access_token: String) -> Self {
        Self {
            endpoints: DEFAULT_ENDPOINTS
                .iter()
                .map(|&s| s.parse().unwrap())
                .collect(),
            access_token,
            channel: Channel::FixedRate(FixedRate::RATE_1000_MS),
            num_connections: DEFAULT_NUM_CONNECTIONS,
            backoff: PythLazerExponentialBackoffBuilder::default().build(),
            timeout: WS_TIMEOUT,
            connect_timeout: CONNECT_TIMEOUT,
            channel_capacity: CHANNEL_CAPACITY,
            request_timeout: REQUEST_TIMEOUT,
        }
    }

    pub fn with_endpoints(mut self, endpoints: Vec<Url>) -> Self {
        self.endpoints = endpoints;
        self
    }

    pub fn with_channel(mut self, channel: Channel) -> Self {
        self.channel = channel;
        self
    }

    pub fn with_num_connections(mut self, num_connections: usize) -> Self {
        self.num_connections = num_connections;
        self
    }

    pub fn with_backoff(mut self, backoff: PythLazerExponentialBackoff) -> Self {
        self.backoff = backoff;
        self
    }

    pub fn with_timeout(mut self, timeout: Duration) -> Self {
        self.timeout = timeout;
        self
    }

    /// Sets the time allowed to open each WebSocket connection.
    ///
    /// This bounds the TCP connect, TLS handshake and HTTP upgrade of every
    /// connection attempt. An attempt that takes longer fails and is retried
    /// with backoff.
    /// Defaults to 5 seconds.
    pub fn with_connect_timeout(mut self, connect_timeout: Duration) -> Self {
        self.connect_timeout = connect_timeout;
        self
    }

    /// Sets the timeout of each HTTP request made by
    /// [`PythLazerHermesClient::fetch_metadata`]. Separate from the WebSocket
    /// timeout set by [`Self::with_timeout`].
    pub fn with_request_timeout(mut self, request_timeout: Duration) -> Self {
        self.request_timeout = request_timeout;
        self
    }

    pub fn with_channel_capacity(mut self, channel_capacity: usize) -> Self {
        self.channel_capacity = channel_capacity;
        self
    }

    pub fn build(self) -> Result<PythLazerHermesClient> {
        PythLazerHermesClient::new(
            self.endpoints,
            self.access_token,
            self.channel,
            self.num_connections,
            self.backoff,
            self.timeout,
            self.connect_timeout,
            self.channel_capacity,
            self.request_timeout,
        )
    }
}

#[cfg(test)]
mod tests {
    use {super::*, tokio::net::TcpListener};

    #[tokio::test]
    async fn fetch_metadata_times_out_when_server_never_responds() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        // Accept connections and hold them open without ever writing a response.
        #[allow(clippy::disallowed_methods, reason = "test helper")]
        let server = tokio::spawn(async move {
            let mut connections = Vec::new();
            loop {
                let (stream, _) = listener.accept().await.unwrap();
                connections.push(stream);
            }
        });

        let client = PythLazerHermesClientBuilder::new("token".to_owned())
            .with_endpoints(vec![format!("ws://{addr}").parse().unwrap()])
            .with_request_timeout(Duration::from_millis(200))
            .build()
            .unwrap();

        let result = tokio::time::timeout(Duration::from_secs(10), client.fetch_metadata())
            .await
            .expect("fetch_metadata must not hang when the server never responds");
        assert!(result.is_err());

        server.abort();
    }
}
