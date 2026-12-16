use {
    std::time::Duration,
    tracing::{Instrument, info_span},
};

use backoff::{ExponentialBackoff, backoff::Backoff};
use futures_util::StreamExt;
use pyth_lazer_protocol::api::{SubscribeRequest, SubscriptionId, UnsubscribeRequest, WsRequest};
use tokio::{pin, select, sync::mpsc, time::Instant};
use tracing::{error, info, warn};
use url::Url;

use crate::{
    CHANNEL_CAPACITY,
    ws_connection::{AnyResponse, PythLazerWSConnection},
};
use anyhow::{Context, Result, bail};

const BACKOFF_RESET_DURATION: Duration = Duration::from_secs(10);

/// Settings shared by the resilient WebSocket connections.
#[derive(Debug, Clone)]
pub struct ResilientWSConnectionConfig {
    /// The WebSocket URL of the Lazer service.
    pub endpoint: Url,
    /// Access token for authentication.
    pub access_token: String,
    /// Backoff policy for reconnect attempts.
    pub backoff: ExponentialBackoff,
    /// Time an open connection can go without a message before it is dropped.
    pub timeout: Duration,
    /// Time allowed to open each WebSocket connection (TCP connect, TLS
    /// handshake and HTTP upgrade). An attempt that takes longer fails and is
    /// retried with backoff.
    pub connect_timeout: Duration,
}

pub struct PythLazerResilientWSConnection {
    request_sender: mpsc::Sender<WsRequest>,
}

impl PythLazerResilientWSConnection {
    /// Creates a new resilient WebSocket client instance
    ///
    /// # Arguments
    /// * `config` - Endpoint, access token, backoff and timeouts
    /// * `sender` - A sender to send responses back to the client
    ///
    /// # Returns
    /// Returns a new client instance (not yet connected)
    pub fn new(config: ResilientWSConnectionConfig, sender: mpsc::Sender<AnyResponse>) -> Self {
        let (request_sender, mut request_receiver) = mpsc::channel(CHANNEL_CAPACITY);
        let endpoint = config.endpoint.clone();
        let mut task = PythLazerResilientWSConnectionTask::new(config);

        #[allow(clippy::disallowed_methods, reason = "instrumented")]
        tokio::spawn(
            async move {
                if let Err(e) = task.run(sender, &mut request_receiver).await {
                    error!("Resilient WebSocket connection task failed: {}", e);
                }
            }
            .instrument(info_span!("ws connection task", %endpoint)),
        );

        Self { request_sender }
    }

    pub async fn subscribe(&mut self, request: SubscribeRequest) -> Result<()> {
        self.request_sender
            .send(WsRequest::Subscribe(request))
            .await
            .context("Failed to send subscribe request")?;
        Ok(())
    }

    pub async fn unsubscribe(&mut self, subscription_id: SubscriptionId) -> Result<()> {
        self.request_sender
            .send(WsRequest::Unsubscribe(UnsubscribeRequest {
                subscription_id,
            }))
            .await
            .context("Failed to send unsubscribe request")?;
        Ok(())
    }
}

struct PythLazerResilientWSConnectionTask {
    config: ResilientWSConnectionConfig,
    subscriptions: Vec<SubscribeRequest>,
}

impl PythLazerResilientWSConnectionTask {
    pub fn new(config: ResilientWSConnectionConfig) -> Self {
        Self {
            config,
            subscriptions: Vec::new(),
        }
    }

    pub async fn run(
        &mut self,
        response_sender: mpsc::Sender<AnyResponse>,
        request_receiver: &mut mpsc::Receiver<WsRequest>,
    ) -> Result<()> {
        loop {
            // Downstream forwarder exited (user dropped their receiver)
            // nothing left to deliver to.
            if response_sender.is_closed() {
                return Ok(());
            }

            let start_time = Instant::now();
            if let Err(e) = self.start(response_sender.clone(), request_receiver).await {
                if response_sender.is_closed() {
                    return Ok(());
                }
                // If a connection was working for BACKOFF_RESET_DURATION
                // and connect_timeout + timeout + 1sec, it was considered successful therefore
                // reset the backoff. A failed handshake never lasts that long.
                if start_time.elapsed() > BACKOFF_RESET_DURATION
                    && start_time.elapsed()
                        > self.config.connect_timeout + self.config.timeout + Duration::from_secs(1)
                {
                    self.config.backoff.reset();
                }

                let delay = self.config.backoff.next_backoff();
                match delay {
                    Some(d) => {
                        info!("WebSocket connection failed: {}. Retrying in {:?}", e, d);

                        select! {
                            _ = response_sender.closed() => return Ok(()),
                            _ = tokio::time::sleep(d) => {}
                        }
                    }
                    None => {
                        bail!(
                            "Max retries reached for WebSocket connection to {}, this should never happen, please contact developers",
                            self.config.endpoint
                        );
                    }
                }
            }
        }
    }

    pub async fn start(
        &mut self,
        sender: mpsc::Sender<AnyResponse>,
        request_receiver: &mut mpsc::Receiver<WsRequest>,
    ) -> Result<()> {
        let mut ws_connection = PythLazerWSConnection::new(
            self.config.endpoint.clone(),
            self.config.access_token.clone(),
        )?;
        let stream = tokio::time::timeout(self.config.connect_timeout, ws_connection.start())
            .await
            .with_context(|| {
                format!(
                    "WebSocket connection to {} timed out after {:?}",
                    self.config.endpoint, self.config.connect_timeout
                )
            })??;
        pin!(stream);

        for subscription in self.subscriptions.clone() {
            ws_connection
                .send_request(WsRequest::Subscribe(subscription))
                .await?;
        }
        loop {
            let timeout_response = tokio::time::timeout(self.config.timeout, stream.next());

            select! {
                // Exit promptly when the downstream consumer is gone
                _ = sender.closed() => return Ok(()),
                response = timeout_response => {
                    match response {
                        Ok(Some(response)) => match response {
                            Ok(response) => {
                                sender
                                    .send(response)
                                    .await
                                    .context("Failed to send response")?;
                            }
                            Err(e) => {
                                bail!("WebSocket stream error: {}", e);
                            }
                        },
                        Ok(None) => {
                            bail!("WebSocket stream ended unexpectedly");
                        }
                        Err(_elapsed) => {
                            bail!("WebSocket stream timed out");
                        }
                    }
                }
                Some(request) = request_receiver.recv() => {
                   match request {
                        WsRequest::Subscribe(request) => {
                            self.subscribe(&mut ws_connection, request).await?;
                        }
                        WsRequest::Unsubscribe(request) => {
                            self.unsubscribe(&mut ws_connection, request).await?;
                        }
                   }
                }
            }
        }
    }

    pub async fn subscribe(
        &mut self,
        ws_connection: &mut PythLazerWSConnection,
        request: SubscribeRequest,
    ) -> Result<()> {
        self.subscriptions.push(request.clone());
        ws_connection.subscribe(request).await
    }

    pub async fn unsubscribe(
        &mut self,
        ws_connection: &mut PythLazerWSConnection,
        request: UnsubscribeRequest,
    ) -> Result<()> {
        if let Some(index) = self
            .subscriptions
            .iter()
            .position(|r| r.subscription_id == request.subscription_id)
        {
            self.subscriptions.remove(index);
        } else {
            warn!(
                "Unsubscribe called for non-existent subscription: {:?}",
                request.subscription_id
            );
        }
        ws_connection.unsubscribe(request).await
    }
}
