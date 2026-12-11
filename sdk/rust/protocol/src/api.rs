use std::{
    cmp::Ordering,
    fmt::Display,
    ops::{Deref, DerefMut},
};

use derive_more::From;
use itertools::Itertools as _;
use serde::{de::Error, Deserialize, Serialize};
use serde_with::{hex::Hex, serde_as};

use crate::{
    payload::{packed_evm::PackedEvmPayloadData, AggregatedPriceFeedData},
    time::{DurationUs, FixedRate, TimestampUs},
    ChannelId, Price, PriceFeedId, PriceFeedProperty, Rate,
};

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
#[cfg_attr(feature = "utoipa", schema(examples(LatestPriceRequestRepr::example1)))]
pub struct LatestPriceRequestRepr {
    /// List of feed IDs.
    /// Either feed ids or symbols must be specified.
    pub price_feed_ids: Option<Vec<PriceFeedId>>,
    /// List of feed symbols.
    /// Either feed ids or symbols must be specified.
    pub symbols: Option<Vec<String>>,
    /// List of feed properties the sender is interested in.
    /// Required unless `formats` is `["packedEvmEcdsa"]`, which fixes the properties
    /// itself and accepts none here.
    #[serde(default)]
    pub properties: Vec<PriceFeedProperty>,
    // "chains" was renamed to "formats". "chains" is still supported for compatibility.
    /// Requested formats of the payload.
    #[serde(alias = "chains")]
    pub formats: Vec<Format>,
    #[serde(default)]
    pub json_binary_encoding: JsonBinaryEncoding,
    /// If `true`, the response will contain a JSON object containing
    /// all data of the update.
    #[serde(default = "default_parsed")]
    pub parsed: bool,
    /// Channel determines frequency of updates.
    pub channel: Channel,
    /// If true, feeds that are unknown, not entitled, or that do not support
    /// `channel` are left out of the response, and the request fails only when
    /// no feed is left. Otherwise, any such feed fails the request. Feeds that
    /// are not stable are left out either way.
    #[serde(default, alias = "ignoreInvalidFeedIds")]
    pub ignore_invalid_feeds: bool,
}

#[cfg(feature = "utoipa")]
impl LatestPriceRequestRepr {
    fn example1() -> Self {
        Self {
            price_feed_ids: None,
            symbols: Some(vec!["Crypto.BTC/USD".into()]),
            properties: vec![PriceFeedProperty::Price, PriceFeedProperty::Confidence],
            formats: vec![Format::Evm],
            json_binary_encoding: JsonBinaryEncoding::Hex,
            parsed: true,
            channel: Channel::RealTime,
            ignore_invalid_feeds: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub struct LatestPriceRequest(LatestPriceRequestRepr);

impl<'de> Deserialize<'de> for LatestPriceRequest {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        let value = LatestPriceRequestRepr::deserialize(deserializer)?;
        Self::new(value).map_err(Error::custom)
    }
}

impl LatestPriceRequest {
    pub fn new(value: LatestPriceRequestRepr) -> Result<Self, &'static str> {
        validate_price_request(
            &value.price_feed_ids,
            &value.symbols,
            &value.properties,
            &value.formats,
        )?;
        Ok(Self(value))
    }
}

impl Deref for LatestPriceRequest {
    type Target = LatestPriceRequestRepr;

    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl DerefMut for LatestPriceRequest {
    fn deref_mut(&mut self) -> &mut Self::Target {
        &mut self.0
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub struct PriceRequestRepr {
    /// Requested timestamp of the update.
    pub timestamp: TimestampUs,
    /// List of feed IDs.
    /// Either feed ids or symbols must be specified.
    pub price_feed_ids: Option<Vec<PriceFeedId>>,
    /// List of feed symbols.
    /// Either feed ids or symbols must be specified.
    #[cfg_attr(feature = "utoipa", schema(default))]
    pub symbols: Option<Vec<String>>,
    /// List of feed properties the sender is interested in.
    /// Required unless `formats` is `["packedEvmEcdsa"]`, which fixes the properties
    /// itself and accepts none here.
    #[serde(default)]
    pub properties: Vec<PriceFeedProperty>,
    /// Requested formats of the payload.
    pub formats: Vec<Format>,
    #[serde(default)]
    pub json_binary_encoding: JsonBinaryEncoding,
    /// If `true`, the stream update will contain a JSON object containing
    /// all data of the update.
    #[serde(default = "default_parsed")]
    pub parsed: bool,
    /// Channel determines frequency of updates.
    pub channel: Channel,
    /// If true, feeds that are unknown, not entitled, not ready, or that do
    /// not support `channel` are left out of the response, and the request
    /// fails only when no feed is left. Otherwise, any such feed fails the
    /// request.
    #[serde(default, alias = "ignoreInvalidFeedIds")]
    pub ignore_invalid_feeds: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub struct PriceRequest(PriceRequestRepr);

impl<'de> Deserialize<'de> for PriceRequest {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        let value = PriceRequestRepr::deserialize(deserializer)?;
        Self::new(value).map_err(Error::custom)
    }
}

impl PriceRequest {
    pub fn new(value: PriceRequestRepr) -> Result<Self, &'static str> {
        validate_price_request(
            &value.price_feed_ids,
            &value.symbols,
            &value.properties,
            &value.formats,
        )?;
        Ok(Self(value))
    }
}

impl Deref for PriceRequest {
    type Target = PriceRequestRepr;

    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl DerefMut for PriceRequest {
    fn deref_mut(&mut self) -> &mut Self::Target {
        &mut self.0
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub struct ReducePriceRequest {
    /// Feed update previously received from WebSocket or from "Fetch price"
    /// or "Fetch latest price" endpoints.
    pub payload: JsonUpdate,
    /// List of feeds that should be preserved in the output update.
    pub price_feed_ids: Vec<PriceFeedId>,
}

/// Response of "Fetch latest price" and "Fetch price": the update, and the
/// feeds that `ignoreInvalidFeeds` left out of it.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub struct PriceUpdateResponse {
    #[serde(flatten)]
    pub update: JsonUpdate,
    /// Feeds left out of the update, by reason. Present only when the request
    /// set `ignoreInvalidFeeds` and at least one feed was left out.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ignored_invalid_feed_ids: Option<InvalidFeedSubscriptionDetails>,
}

impl From<JsonUpdate> for PriceUpdateResponse {
    fn from(update: JsonUpdate) -> Self {
        Self {
            update,
            ignored_invalid_feed_ids: None,
        }
    }
}

impl Deref for PriceUpdateResponse {
    type Target = JsonUpdate;

    fn deref(&self) -> &Self::Target {
        &self.update
    }
}

impl DerefMut for PriceUpdateResponse {
    fn deref_mut(&mut self) -> &mut Self::Target {
        &mut self.update
    }
}

pub type ReducePriceResponse = JsonUpdate;
pub type LatestPriceResponse = PriceUpdateResponse;
pub type PriceResponse = PriceUpdateResponse;

pub fn default_parsed() -> bool {
    true
}

pub fn schema_default_symbols() -> Option<Vec<String>> {
    None
}
pub fn schema_default_price_feed_ids() -> Option<Vec<PriceFeedId>> {
    Some(vec![PriceFeedId(1)])
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub enum DeliveryFormat {
    /// Deliver stream updates as JSON text messages.
    #[default]
    Json,
    /// Deliver stream updates as binary messages.
    Binary,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub enum Format {
    Evm,
    Solana,
    LeEcdsa,
    LeUnsigned,
    PackedEvmEcdsa,
}

impl Format {
    pub fn requires_signing(&self) -> bool {
        match self {
            Format::Evm | Format::Solana | Format::LeEcdsa | Format::PackedEvmEcdsa => true,
            Format::LeUnsigned => false,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub enum JsonBinaryEncoding {
    #[default]
    Base64,
    Hex,
}

#[derive(Serialize, Deserialize)]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub enum ChannelSchemaRepr {
    #[serde(rename = "real_time")]
    RealTime,
    #[serde(rename = "fixed_rate@50ms")]
    FixedRate50ms,
    #[serde(rename = "fixed_rate@200ms")]
    FixedRate200ms,
    #[serde(rename = "fixed_rate@1000ms")]
    FixedRate1000ms,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, From)]
pub enum Channel {
    FixedRate(FixedRate),
    RealTime,
}

#[cfg(feature = "utoipa")]
impl utoipa::PartialSchema for Channel {
    fn schema() -> utoipa::openapi::RefOr<utoipa::openapi::schema::Schema> {
        ChannelSchemaRepr::schema()
    }
}

#[cfg(feature = "utoipa")]
impl utoipa::ToSchema for Channel {
    fn name() -> std::borrow::Cow<'static, str> {
        ChannelSchemaRepr::name()
    }

    fn schemas(
        schemas: &mut Vec<(
            String,
            utoipa::openapi::RefOr<utoipa::openapi::schema::Schema>,
        )>,
    ) {
        ChannelSchemaRepr::schemas(schemas)
    }
}

impl PartialOrd for Channel {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        let rate_left = match self {
            Channel::FixedRate(rate) => rate.duration().as_micros(),
            Channel::RealTime => FixedRate::MIN.duration().as_micros(),
        };
        let rate_right = match other {
            Channel::FixedRate(rate) => rate.duration().as_micros(),
            Channel::RealTime => FixedRate::MIN.duration().as_micros(),
        };
        Some(rate_left.cmp(&rate_right))
    }
}

impl Serialize for Channel {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        match self {
            Channel::FixedRate(fixed_rate) => serializer.serialize_str(&format!(
                "fixed_rate@{}ms",
                fixed_rate.duration().as_millis()
            )),
            Channel::RealTime => serializer.serialize_str("real_time"),
        }
    }
}

impl Display for Channel {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Channel::FixedRate(fixed_rate) => {
                write!(f, "fixed_rate@{}ms", fixed_rate.duration().as_millis())
            }
            Channel::RealTime => write!(f, "real_time"),
        }
    }
}

impl Channel {
    pub fn id(&self) -> ChannelId {
        match self {
            Channel::FixedRate(fixed_rate) => match fixed_rate.duration().as_millis() {
                50 => ChannelId::FIXED_RATE_50,
                200 => ChannelId::FIXED_RATE_200,
                1000 => ChannelId::FIXED_RATE_1000,
                _ => panic!("unknown channel: {self:?}"),
            },
            Channel::RealTime => ChannelId::REAL_TIME,
        }
    }
}

impl TryFrom<ChannelId> for Channel {
    type Error = ChannelId;

    fn try_from(id: ChannelId) -> Result<Self, Self::Error> {
        match id {
            ChannelId::REAL_TIME => Ok(Channel::RealTime),
            ChannelId::FIXED_RATE_50 => Ok(Channel::FixedRate(FixedRate::RATE_50_MS)),
            ChannelId::FIXED_RATE_200 => Ok(Channel::FixedRate(FixedRate::RATE_200_MS)),
            ChannelId::FIXED_RATE_1000 => Ok(Channel::FixedRate(FixedRate::RATE_1000_MS)),
            _ => Err(id),
        }
    }
}

#[test]
fn id_supports_all_fixed_rates() {
    for rate in FixedRate::ALL {
        Channel::FixedRate(rate).id();
    }
}

#[test]
fn from_id_round_trips_with_id() {
    let all_channels = [
        Channel::RealTime,
        Channel::FixedRate(FixedRate::RATE_50_MS),
        Channel::FixedRate(FixedRate::RATE_200_MS),
        Channel::FixedRate(FixedRate::RATE_1000_MS),
    ];
    for channel in all_channels {
        assert_eq!(Channel::try_from(channel.id()), Ok(channel));
    }
}

#[test]
fn from_id_returns_none_for_unknown_ids() {
    assert!(Channel::try_from(ChannelId(0)).is_err());
    assert!(Channel::try_from(ChannelId(5)).is_err());
    assert!(Channel::try_from(ChannelId(255)).is_err());
}

#[test]
fn parse_channel_accepts_numeric_ids() {
    assert_eq!(parse_channel("1"), Some(Channel::RealTime));
    assert_eq!(
        parse_channel("2"),
        Some(Channel::FixedRate(FixedRate::RATE_50_MS))
    );
    assert_eq!(
        parse_channel("3"),
        Some(Channel::FixedRate(FixedRate::RATE_200_MS))
    );
    assert_eq!(
        parse_channel("4"),
        Some(Channel::FixedRate(FixedRate::RATE_1000_MS))
    );
}

#[test]
fn parse_channel_rejects_invalid_numeric_ids() {
    assert_eq!(parse_channel("0"), None);
    assert_eq!(parse_channel("5"), None); // Unsupported channel ID for now. Remove this test when we add support for it.
    assert_eq!(parse_channel("99"), None);
}

#[test]
fn channel_deserializes_from_json_string() {
    let channel: Channel = serde_json::from_str(r#""3""#).unwrap();
    assert_eq!(channel, Channel::FixedRate(FixedRate::RATE_200_MS));

    let channel: Channel = serde_json::from_str(r#""fixed_rate@200ms""#).unwrap();
    assert_eq!(channel, Channel::FixedRate(FixedRate::RATE_200_MS));
}

#[test]
fn channel_deserializes_from_json_number() {
    let channel: Channel = serde_json::from_str("3").unwrap();
    assert_eq!(channel, Channel::FixedRate(FixedRate::RATE_200_MS));

    let channel: Channel = serde_json::from_str("1").unwrap();
    assert_eq!(channel, Channel::RealTime);
}

#[test]
fn channel_rejects_invalid_json_number() {
    assert!(serde_json::from_str::<Channel>("0").is_err());
    assert!(serde_json::from_str::<Channel>("5").is_err());
    assert!(serde_json::from_str::<Channel>("999").is_err());
}

fn parse_channel(value: &str) -> Option<Channel> {
    if value == "real_time" {
        Some(Channel::RealTime)
    } else if let Some(rest) = value.strip_prefix("fixed_rate@") {
        let ms_value = rest.strip_suffix("ms")?;
        Some(Channel::FixedRate(FixedRate::from_millis(
            ms_value.parse().ok()?,
        )?))
    } else if let Ok(id) = value.parse::<u8>() {
        Channel::try_from(ChannelId(id)).ok()
    } else {
        None
    }
}

impl<'de> Deserialize<'de> for Channel {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        struct ChannelVisitor;

        impl<'de> serde::de::Visitor<'de> for ChannelVisitor {
            type Value = Channel;

            fn expecting(&self, formatter: &mut std::fmt::Formatter) -> std::fmt::Result {
                formatter.write_str("a channel name string or numeric channel ID")
            }

            fn visit_str<E: serde::de::Error>(self, value: &str) -> Result<Channel, E> {
                parse_channel(value).ok_or_else(|| E::custom("unknown channel"))
            }

            fn visit_u64<E: serde::de::Error>(self, value: u64) -> Result<Channel, E> {
                let id = u8::try_from(value).map_err(|_| E::custom("channel ID out of range"))?;
                Channel::try_from(ChannelId(id)).map_err(|_| E::custom("unknown channel ID"))
            }
        }

        deserializer.deserialize_any(ChannelVisitor)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub struct SubscriptionParamsRepr {
    /// List of feed IDs.
    /// Either feed ids or symbols must be specified.
    pub price_feed_ids: Option<Vec<PriceFeedId>>,
    /// List of feed symbols.
    /// Either feed ids or symbols must be specified.
    #[cfg_attr(feature = "utoipa", schema(default))]
    pub symbols: Option<Vec<String>>,
    /// List of feed properties the sender is interested in.
    /// Required unless `formats` is `["packedEvmEcdsa"]`, which fixes the properties
    /// itself and accepts none here.
    #[serde(default)]
    pub properties: Vec<PriceFeedProperty>,
    /// Requested formats of the payload.
    /// As part of each feed update, the server will send on-chain payloads required
    /// to validate these price updates on the specified chains.
    #[serde(alias = "chains")]
    pub formats: Vec<Format>,
    /// If `json` is selected, the server will send price updates as JSON objects
    /// (the on-chain payload will be encoded according to the `jsonBinaryEncoding` property).
    /// If `binary` is selected, the server will send price updates as binary messages.
    #[serde(default)]
    pub delivery_format: DeliveryFormat,
    /// For `deliveryFormat == "json"`, the on-chain payload will be encoded using the specified encoding.
    /// This option has no effect for  `deliveryFormat == "binary"`.
    #[serde(default)]
    pub json_binary_encoding: JsonBinaryEncoding,
    /// If `true`, the stream update will contain a `parsed` JSON field containing
    /// all data of the update.
    #[serde(default = "default_parsed")]
    pub parsed: bool,
    /// Channel determines frequency of updates.
    pub channel: Channel,
    /// If true, the subscription will ignore invalid feed IDs and subscribe to any valid feeds.
    /// Otherwise, the entire subscription will fail if any feed is invalid.
    #[serde(default, alias = "ignoreInvalidFeedIds")]
    pub ignore_invalid_feeds: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub struct SubscriptionParams(SubscriptionParamsRepr);

impl<'de> Deserialize<'de> for SubscriptionParams {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        let value = SubscriptionParamsRepr::deserialize(deserializer)?;
        Self::new(value).map_err(Error::custom)
    }
}

impl SubscriptionParams {
    pub fn new(value: SubscriptionParamsRepr) -> Result<Self, &'static str> {
        validate_price_request(
            &value.price_feed_ids,
            &value.symbols,
            &value.properties,
            &value.formats,
        )?;
        Ok(Self(value))
    }
}

impl Deref for SubscriptionParams {
    type Target = SubscriptionParamsRepr;

    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl DerefMut for SubscriptionParams {
    fn deref_mut(&mut self) -> &mut Self::Target {
        &mut self.0
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub struct JsonBinaryData {
    /// Encoding of the data. It will be the same as `jsonBinaryEncoding` specified in the `SubscriptionRequest`.
    pub encoding: JsonBinaryEncoding,
    /// Binary data encoded in base64 or hex, depending on the requested encoding.
    pub data: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub struct JsonUpdate {
    /// Parsed representation of the price update.
    /// Present unless `parsed = false` is specified in subscription params.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parsed: Option<ParsedPayload>,
    /// Signed on-chain payload for EVM. Only present if `Evm` is present in `formats` in subscription params.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub evm: Option<JsonBinaryData>,
    /// Signed on-chain payload for Solana. Only present if `Solana` is present in `formats` in subscription params.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub solana: Option<JsonBinaryData>,
    /// Signed binary payload for off-chain verification. Only present if `LeEcdsa` is present in `formats` in subscription params.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub le_ecdsa: Option<JsonBinaryData>,
    /// Unsigned binary payload. Only present if `LeUnsigned` is present in `formats` in subscription params.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub le_unsigned: Option<JsonBinaryData>,
    /// Signed on-chain payload for EVM designed to fit price data for up to 4 feeds in a single storage slot. Only present if `PackedEvmEcdsa` is present in `formats` in subscription params.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub packed_evm_ecdsa: Option<JsonBinaryData>,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub struct ParsedPayload {
    /// Unix timestamp associated with the update (with microsecond precision).
    #[serde(with = "crate::serde_str::timestamp")]
    #[cfg_attr(feature = "utoipa", schema(value_type = String))]
    pub timestamp_us: TimestampUs,
    /// Values of the update for each feed.
    pub price_feeds: Vec<ParsedFeedPayload>,
}

/// Parsed representation of a feed update.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub struct ParsedFeedPayload {
    /// Feed ID.
    pub price_feed_id: PriceFeedId,
    /// For price feeds: main price. For funding rate feeds: funding price.
    /// Only present if the `price` property was specified
    /// in the `SubscriptionRequest` and the value is currently available for this price feed.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(with = "crate::serde_str::option_price")]
    #[serde(default)]
    #[cfg_attr(feature = "utoipa", schema(value_type = Option<String>))]
    pub price: Option<Price>,
    /// Best bid price for this price feed. Only present if the `bestBidPrice` property
    /// was specified in the `SubscriptionRequest` and this is a price feed and
    /// the value is currently available for this price feed.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(with = "crate::serde_str::option_price")]
    #[serde(default)]
    #[cfg_attr(feature = "utoipa", schema(value_type = Option<String>))]
    pub best_bid_price: Option<Price>,
    /// Best ask price for this price feed. Only present if the `bestAskPrice` property was
    /// specified in the `SubscriptionRequest` and this is a price feed and
    /// the value is currently available for this price feed.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(with = "crate::serde_str::option_price")]
    #[serde(default)]
    #[cfg_attr(feature = "utoipa", schema(value_type = Option<String>))]
    pub best_ask_price: Option<Price>,
    /// Number of publishers contributing to this feed update. Only present if the `publisherCount`
    /// property was specified in the `SubscriptionRequest`.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    pub publisher_count: Option<u16>,
    /// Exponent for this feed. Only present if the `exponent` property was specified
    /// in the `SubscriptionRequest`. Each decimal field provided by the feed (price, fundingRate, etc)
    /// returns the mantissa of the value. The actual value can be calculated as
    /// `mantissa * 10^exponent`.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    pub exponent: Option<i16>,
    /// Confidence for this price feed. Only present if the `confidence` property was
    /// specified in the `SubscriptionRequest` and this is a price feed and
    /// the value is currently available for this price feed.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    pub confidence: Option<Price>,
    /// Perpetual future funding rate for this feed.
    /// Only present if the `fundingRate` property was specified in the `SubscriptionRequest`
    /// and this is a funding rate feed
    /// and the value is currently available for this price feed.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    pub funding_rate: Option<Rate>,
    /// Most recent perpetual future funding rate timestamp for this feed.
    /// Only present if the `fundingTimestamp` property was specified in the `SubscriptionRequest`
    /// and this is a funding rate feed
    /// and the value is currently available for this price feed.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    pub funding_timestamp: Option<TimestampUs>,
    /// Duration, in microseconds, between consecutive funding rate updates for this price feed.
    /// Only present if the `fundingRateInterval` property was requested in the `SubscriptionRequest`
    /// and this is a funding rate feed and the value is defined for that feed.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    pub funding_rate_interval: Option<DurationUs>,
    /// Market session for this price feed. Only present if the `marketSession` property was specified
    /// in the `SubscriptionRequest`.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    pub market_session: Option<MarketSession>,
    /// Exponential moving average of the main price for this price feeds.
    /// Only present if the `emaPrice` property was specified
    /// in the `SubscriptionRequest`  and this is a price feed
    /// and the value is currently available for this price feed.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(with = "crate::serde_str::option_price")]
    #[serde(default)]
    #[cfg_attr(feature = "utoipa", schema(value_type = Option<String>))]
    pub ema_price: Option<Price>,
    /// Exponential moving average of the confidence for this price feeds.
    /// Only present if the `emaConfidence` property was specified
    /// in the `SubscriptionRequest`  and this is a price feed
    /// and the value is currently available for this price feed.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    pub ema_confidence: Option<Price>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    pub feed_update_timestamp: Option<TimestampUs>,
    /// Market session at `feed_update_timestamp`. Differs from `market_session` while a price is
    /// carried forward. Only present if the `updateMarketSession` property was specified in the
    /// `SubscriptionRequest` and the value is available for this price feed.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    pub update_market_session: Option<MarketSession>,
    // More fields may be added later.
}

impl ParsedFeedPayload {
    pub fn new(
        price_feed_id: PriceFeedId,
        data: &AggregatedPriceFeedData,
        properties: &[PriceFeedProperty],
    ) -> Self {
        let mut output = Self {
            price_feed_id,
            price: None,
            best_bid_price: None,
            best_ask_price: None,
            publisher_count: None,
            exponent: None,
            confidence: None,
            funding_rate: None,
            funding_timestamp: None,
            funding_rate_interval: None,
            market_session: None,
            ema_price: None,
            ema_confidence: None,
            feed_update_timestamp: None,
            update_market_session: None,
        };
        for &property in properties {
            match property {
                PriceFeedProperty::Price => {
                    output.price = data.price;
                }
                PriceFeedProperty::BestBidPrice => {
                    output.best_bid_price = data.best_bid_price;
                }
                PriceFeedProperty::BestAskPrice => {
                    output.best_ask_price = data.best_ask_price;
                }
                PriceFeedProperty::PublisherCount => {
                    output.publisher_count = Some(data.publisher_count);
                }
                PriceFeedProperty::Exponent => {
                    output.exponent = Some(data.exponent);
                }
                PriceFeedProperty::Confidence => {
                    output.confidence = data.confidence;
                }
                PriceFeedProperty::FundingRate => {
                    output.funding_rate = data.funding_rate;
                }
                PriceFeedProperty::FundingTimestamp => {
                    output.funding_timestamp = data.funding_timestamp;
                }
                PriceFeedProperty::FundingRateInterval => {
                    output.funding_rate_interval = data.funding_rate_interval;
                }
                PriceFeedProperty::MarketSession => {
                    output.market_session = Some(data.market_session);
                }
                PriceFeedProperty::EmaPrice => {
                    output.ema_price = data.ema_price;
                }
                PriceFeedProperty::EmaConfidence => {
                    output.ema_confidence = data.ema_confidence;
                }
                PriceFeedProperty::FeedUpdateTimestamp => {
                    output.feed_update_timestamp = data.feed_update_timestamp;
                }
                PriceFeedProperty::UpdateMarketSession => {
                    output.update_market_session = data.update_market_session;
                }
            }
        }
        output
    }

    pub fn new_full(
        price_feed_id: PriceFeedId,
        exponent: Option<i16>,
        data: &AggregatedPriceFeedData,
    ) -> Self {
        Self {
            price_feed_id,
            price: data.price,
            best_bid_price: data.best_bid_price,
            best_ask_price: data.best_ask_price,
            publisher_count: Some(data.publisher_count),
            exponent,
            confidence: data.confidence,
            funding_rate: data.funding_rate,
            funding_timestamp: data.funding_timestamp,
            funding_rate_interval: data.funding_rate_interval,
            market_session: Some(data.market_session),
            ema_price: data.ema_price,
            ema_confidence: data.ema_confidence,
            feed_update_timestamp: data.feed_update_timestamp,
            update_market_session: data.update_market_session,
        }
    }
}

/// A WebSocket JSON message sent from the client to the server.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "type")]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub enum WsRequest {
    Subscribe(SubscribeRequest),
    Unsubscribe(UnsubscribeRequest),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub struct SubscriptionId(pub u64);

/// A subscription request.
///
/// After a successful subscription, the server will respond with a `SubscribedResponse`
/// or `SubscribedWithInvalidFeedIdsIgnoredResponse` message,
/// followed by `StreamUpdatedResponse` messages.
/// If a subscription cannot be made, the server will respond with a `SubscriptionError`
/// message containing the error message.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub struct SubscribeRequest {
    /// A number chosen by the client to identify the new subscription.
    /// This identifier will be sent back in any responses related to this subscription.
    pub subscription_id: SubscriptionId,
    /// Properties of the new subscription.
    #[serde(flatten)]
    pub params: SubscriptionParams,
}

/// An unsubscription request.
///
/// After a successful unsubscription, the server will respond with a `UnsubscribedResponse` message
/// and stop sending `SubscriptionErrorResponse` messages for that subscription.
/// If the unsubscription cannot be made, the server will respond with a `SubscriptionError` message
/// containing the error text.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub struct UnsubscribeRequest {
    /// ID of the subscription that should be canceled.
    pub subscription_id: SubscriptionId,
}

/// A WebSocket JSON message sent from the server to the client.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, From)]
#[serde(tag = "type")]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub enum WsResponse {
    Error(ErrorResponse),
    Subscribed(SubscribedResponse),
    SubscribedWithInvalidFeedIdsIgnored(SubscribedWithInvalidFeedIdsIgnoredResponse),
    Unsubscribed(UnsubscribedResponse),
    SubscriptionError(SubscriptionErrorResponse),
    StreamUpdated(StreamUpdatedResponse),
}

/// Sent from the server when a subscription succeeded and all specified feeds were valid.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub struct SubscribedResponse {
    pub subscription_id: SubscriptionId,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub struct InvalidFeedSubscriptionDetails {
    /// List of price feed IDs that could not be found.
    pub unknown_ids: Vec<PriceFeedId>,
    /// List of price feed symbols that could not be found.
    pub unknown_symbols: Vec<String>,
    /// List of price feed IDs that do not support the requested channel.
    pub unsupported_channels: Vec<PriceFeedId>,
    /// List of unstable price feed IDs. Unstable feeds are not available for subscription.
    pub unstable: Vec<PriceFeedId>,
    /// List of price feed IDs that the API key is not entitled to access.
    #[serde(default)]
    pub not_entitled: Vec<PriceFeedId>,
}

/// Sent from the server when a subscription succeeded, but
/// some of the  specified feeds were invalid.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub struct SubscribedWithInvalidFeedIdsIgnoredResponse {
    /// The value specified in the corresponding `SubscribeRequest`.
    pub subscription_id: SubscriptionId,
    /// IDs of valid feeds included in the established subscription.
    pub subscribed_feed_ids: Vec<PriceFeedId>,
    /// Map of failed feed IDs categorized by failure reason.
    pub ignored_invalid_feed_ids: InvalidFeedSubscriptionDetails,
}

/// Notification of a successful unsubscription.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub struct UnsubscribedResponse {
    /// The value specified in the corresponding `SubscribeRequest`.
    pub subscription_id: SubscriptionId,
}

/// Sent from the server if the requested subscription or unsubscription request
/// could not be fulfilled.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub struct SubscriptionErrorResponse {
    /// The value specified in the corresponding `SubscribeRequest`.
    pub subscription_id: SubscriptionId,
    /// Text of the error.
    pub error: String,
}

/// Sent from the server if an internal error occured while serving data for an existing subscription,
/// or a client request sent a bad request.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub struct ErrorResponse {
    /// Text of the error.
    pub error: String,
}

/// Sent from the server when new data is available for an existing subscription
/// (only if `delivery_format == Json`).
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub struct StreamUpdatedResponse {
    /// The value specified in the corresponding `SubscribeRequest`.
    pub subscription_id: SubscriptionId,
    /// Content of the update.
    #[serde(flatten)]
    pub payload: JsonUpdate,
}

fn validate_price_request(
    price_feed_ids: &Option<Vec<PriceFeedId>>,
    symbols: &Option<Vec<String>>,
    properties: &[PriceFeedProperty],
    formats: &[Format],
) -> Result<(), &'static str> {
    let num_feeds = validate_price_feed_ids_or_symbols_and_get_num_feeds(price_feed_ids, symbols)?;
    validate_optional_nonempty_vec_has_unique_elements(
        price_feed_ids,
        "no price feed ids specified",
        "duplicate price feed ids specified",
    )?;
    validate_optional_nonempty_vec_has_unique_elements(
        symbols,
        "no symbols specified",
        "duplicate symbols specified",
    )?;
    validate_requested_payload(properties, formats, num_feeds)?;
    Ok(())
}

// Common validation functions
fn validate_price_feed_ids_or_symbols_and_get_num_feeds(
    price_feed_ids: &Option<Vec<PriceFeedId>>,
    symbols: &Option<Vec<String>>,
) -> Result<usize, &'static str> {
    match (price_feed_ids, symbols) {
        (Some(price_feed_ids), None) => Ok(price_feed_ids.len()),
        (None, Some(symbols)) => Ok(symbols.len()),
        (Some(_), Some(_)) => Err("either price feed ids or symbols must be specified, not both"),
        (None, None) => Err("either price feed ids or symbols must be specified"),
    }
}

fn validate_optional_nonempty_vec_has_unique_elements<T>(
    vec: &Option<Vec<T>>,
    empty_msg: &'static str,
    duplicate_msg: &'static str,
) -> Result<(), &'static str>
where
    T: Eq + std::hash::Hash,
{
    if let Some(items) = vec {
        if items.is_empty() {
            return Err(empty_msg);
        }
        if !items.iter().all_unique() {
            return Err(duplicate_msg);
        }
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum PayloadLayout {
    Standard {
        properties: Vec<PriceFeedProperty>,
        formats: Vec<Format>,
    },
    PackedEvm,
}

impl PayloadLayout {
    /// The layout of `properties` in `formats` for `num_feeds` feeds, or why
    /// a request may not combine them. These are the payload rules of a
    /// price request; which feeds it selects is not checked here.
    pub fn new(
        properties: Vec<PriceFeedProperty>,
        formats: Vec<Format>,
        num_feeds: usize,
    ) -> Result<Self, &'static str> {
        validate_requested_payload(&properties, &formats, num_feeds)?;
        Ok(if formats.contains(&Format::PackedEvmEcdsa) {
            Self::PackedEvm
        } else {
            Self::Standard {
                properties,
                formats,
            }
        })
    }

    pub fn properties(&self) -> &[PriceFeedProperty] {
        match self {
            PayloadLayout::Standard { properties, .. } => properties,
            PayloadLayout::PackedEvm => &PackedEvmPayloadData::PROPERTIES,
        }
    }
}

impl PayloadLayout {
    pub fn formats(&self) -> &[Format] {
        match self {
            PayloadLayout::Standard { formats, .. } => formats,
            PayloadLayout::PackedEvm => &[Format::PackedEvmEcdsa],
        }
    }
}
pub trait RequestWithPayloadLayout {
    fn payload_layout(&self) -> PayloadLayout;
}
impl RequestWithPayloadLayout for SubscriptionParams {
    fn payload_layout(&self) -> PayloadLayout {
        if self.formats.contains(&Format::PackedEvmEcdsa) {
            PayloadLayout::PackedEvm
        } else {
            PayloadLayout::Standard {
                properties: self.properties.clone(),
                formats: self.formats.clone(),
            }
        }
    }
}

impl RequestWithPayloadLayout for LatestPriceRequest {
    fn payload_layout(&self) -> PayloadLayout {
        if self.formats.contains(&Format::PackedEvmEcdsa) {
            PayloadLayout::PackedEvm
        } else {
            PayloadLayout::Standard {
                properties: self.properties.clone(),
                formats: self.formats.clone(),
            }
        }
    }
}

impl RequestWithPayloadLayout for PriceRequest {
    fn payload_layout(&self) -> PayloadLayout {
        if self.formats.contains(&Format::PackedEvmEcdsa) {
            PayloadLayout::PackedEvm
        } else {
            PayloadLayout::Standard {
                properties: self.properties.clone(),
                formats: self.formats.clone(),
            }
        }
    }
}

fn validate_requested_payload(
    properties: &[PriceFeedProperty],
    formats: &[Format],
    num_feeds: usize,
) -> Result<(), &'static str> {
    if !formats.iter().all_unique() {
        return Err("duplicate formats or chains specified");
    }
    if formats.contains(&Format::PackedEvmEcdsa) {
        if formats.len() != 1 {
            return Err("packedEvmEcdsa cannot be combined with other formats");
        }
        if !properties.is_empty() {
            return Err("packedEvmEcdsa fixes the properties it carries; do not specify any");
        }
        if num_feeds > PackedEvmPayloadData::MAX_FEEDS {
            return Err("packedEvmEcdsa supports at most 255 feeds");
        }
    } else {
        if properties.is_empty() {
            return Err("no properties specified");
        }
        if !properties.iter().all_unique() {
            return Err("duplicate properties specified");
        }
    }

    Ok(())
}

#[cfg(test)]
mod requested_payload_tests {
    use super::*;

    fn ids(count: u32) -> Vec<PriceFeedId> {
        (1..=count).map(PriceFeedId).collect()
    }

    fn subscription(
        price_feed_ids: Option<Vec<PriceFeedId>>,
        symbols: Option<Vec<String>>,
        properties: Vec<PriceFeedProperty>,
        formats: Vec<Format>,
    ) -> Result<SubscriptionParams, &'static str> {
        SubscriptionParams::new(SubscriptionParamsRepr {
            price_feed_ids,
            symbols,
            properties,
            formats,
            delivery_format: DeliveryFormat::Json,
            json_binary_encoding: JsonBinaryEncoding::Base64,
            parsed: true,
            channel: Channel::RealTime,
            ignore_invalid_feeds: false,
        })
    }

    #[test]
    fn packed_evm_fixes_its_properties_and_stands_alone() {
        let params =
            subscription(Some(ids(4)), None, vec![], vec![Format::PackedEvmEcdsa]).unwrap();
        assert_eq!(params.payload_layout(), PayloadLayout::PackedEvm);
    }

    #[test]
    fn packed_evm_rejects_properties_and_other_formats() {
        assert_eq!(
            subscription(
                Some(ids(1)),
                None,
                vec![PriceFeedProperty::Price],
                vec![Format::PackedEvmEcdsa]
            )
            .unwrap_err(),
            "packedEvmEcdsa fixes the properties it carries; do not specify any"
        );
        assert_eq!(
            subscription(
                Some(ids(1)),
                None,
                vec![],
                vec![Format::Evm, Format::PackedEvmEcdsa]
            )
            .unwrap_err(),
            "packedEvmEcdsa cannot be combined with other formats"
        );
    }

    #[test]
    fn packed_evm_takes_at_most_max_feeds() {
        let max = u32::try_from(PackedEvmPayloadData::MAX_FEEDS).unwrap();
        subscription(Some(ids(max)), None, vec![], vec![Format::PackedEvmEcdsa]).unwrap();
        assert_eq!(
            subscription(
                Some(ids(max + 1)),
                None,
                vec![],
                vec![Format::PackedEvmEcdsa]
            )
            .unwrap_err(),
            "packedEvmEcdsa supports at most 255 feeds"
        );
        let symbols = (0..=max).map(|i| format!("Crypto.S{i}/USD")).collect();
        assert_eq!(
            subscription(None, Some(symbols), vec![], vec![Format::PackedEvmEcdsa]).unwrap_err(),
            "packedEvmEcdsa supports at most 255 feeds"
        );

        let latest = LatestPriceRequest::new(LatestPriceRequestRepr {
            price_feed_ids: Some(ids(max + 1)),
            symbols: None,
            properties: vec![],
            formats: vec![Format::PackedEvmEcdsa],
            json_binary_encoding: JsonBinaryEncoding::Hex,
            parsed: true,
            channel: Channel::RealTime,
            ignore_invalid_feeds: false,
        });
        assert_eq!(
            latest.unwrap_err(),
            "packedEvmEcdsa supports at most 255 feeds"
        );
        let price = PriceRequest::new(PriceRequestRepr {
            timestamp: TimestampUs::from_micros(1),
            price_feed_ids: Some(ids(max + 1)),
            symbols: None,
            properties: vec![],
            formats: vec![Format::PackedEvmEcdsa],
            json_binary_encoding: JsonBinaryEncoding::Hex,
            parsed: true,
            channel: Channel::RealTime,
            ignore_invalid_feeds: false,
        });
        assert_eq!(
            price.unwrap_err(),
            "packedEvmEcdsa supports at most 255 feeds"
        );
    }

    #[test]
    fn standard_formats_still_require_properties_and_take_any_feed_count() {
        assert_eq!(
            subscription(Some(ids(1)), None, vec![], vec![Format::Evm]).unwrap_err(),
            "no properties specified"
        );
        let params = subscription(
            Some(ids(300)),
            None,
            vec![PriceFeedProperty::Price],
            vec![Format::Evm, Format::LeUnsigned],
        )
        .unwrap();
        assert_eq!(
            params.payload_layout(),
            PayloadLayout::Standard {
                properties: vec![PriceFeedProperty::Price],
                formats: vec![Format::Evm, Format::LeUnsigned],
            }
        );
    }

    #[test]
    fn properties_may_be_omitted_on_the_wire_only_for_packed_evm() {
        let params: SubscriptionParams = serde_json::from_str(
            r#"{"priceFeedIds":[1,2],"formats":["packedEvmEcdsa"],"channel":"real_time"}"#,
        )
        .unwrap();
        assert_eq!(params.payload_layout(), PayloadLayout::PackedEvm);

        let error = serde_json::from_str::<SubscriptionParams>(
            r#"{"priceFeedIds":[1,2],"formats":["evm"],"channel":"real_time"}"#,
        )
        .unwrap_err()
        .to_string();
        assert!(error.contains("no properties specified"), "{error}");
    }

    #[test]
    fn the_http_requests_follow_the_same_rules() {
        let latest = LatestPriceRequest::new(LatestPriceRequestRepr {
            price_feed_ids: Some(ids(2)),
            symbols: None,
            properties: vec![PriceFeedProperty::Price],
            formats: vec![Format::PackedEvmEcdsa],
            json_binary_encoding: JsonBinaryEncoding::Hex,
            parsed: true,
            channel: Channel::RealTime,
            ignore_invalid_feeds: false,
        });
        assert_eq!(
            latest.unwrap_err(),
            "packedEvmEcdsa fixes the properties it carries; do not specify any"
        );

        let price = PriceRequest::new(PriceRequestRepr {
            timestamp: TimestampUs::from_micros(1),
            price_feed_ids: Some(ids(2)),
            symbols: None,
            properties: vec![],
            formats: vec![Format::PackedEvmEcdsa],
            json_binary_encoding: JsonBinaryEncoding::Hex,
            parsed: true,
            channel: Channel::RealTime,
            ignore_invalid_feeds: false,
        })
        .unwrap();
        assert_eq!(price.payload_layout(), PayloadLayout::PackedEvm);
    }
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, Hash, From, Default)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
#[cfg_attr(feature = "utoipa", schema(example = "regular"))]
pub enum MarketSession {
    #[default]
    Regular,
    PreMarket,
    PostMarket,
    OverNight,
    Closed,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, Hash, From, Default)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
#[cfg_attr(feature = "utoipa", schema(example = "open"))]
pub enum TradingStatus {
    #[default]
    Open,
    Closed,
    Halted,
    CorpAction,
}

impl From<MarketSession> for i16 {
    fn from(s: MarketSession) -> i16 {
        match s {
            MarketSession::Regular => 0,
            MarketSession::PreMarket => 1,
            MarketSession::PostMarket => 2,
            MarketSession::OverNight => 3,
            MarketSession::Closed => 4,
        }
    }
}

impl TryFrom<i16> for MarketSession {
    type Error = anyhow::Error;

    fn try_from(value: i16) -> Result<MarketSession, Self::Error> {
        match value {
            0 => Ok(MarketSession::Regular),
            1 => Ok(MarketSession::PreMarket),
            2 => Ok(MarketSession::PostMarket),
            3 => Ok(MarketSession::OverNight),
            4 => Ok(MarketSession::Closed),
            _ => Err(anyhow::anyhow!("invalid MarketSession value: {}", value)),
        }
    }
}

pub type GuardianIndex = u8;
pub type Slot = u64;
pub type MerkleTimestamp = u32;
pub type RawMerkleRoot = [u8; 20];
pub type RawMerkleSignature = [u8; 65];
pub type MerklePriceFeedId = [u8; 32];
pub type RawMerkleMessage = Vec<u8>;

#[serde_as]
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub struct SignedMerkleRoot {
    /// Hex-encoded 20-byte Keccak160 merkle root
    #[serde_as(as = "Hex")]
    #[cfg_attr(feature = "utoipa", schema(value_type = String, example = "0x1a2b3c..."))]
    pub root: Vec<u8>,

    pub slot: Slot,
    pub timestamp: u32,
    pub channel: Channel,

    /// Hex-encoded 65-byte ECDSA signature (r || s || v)
    #[serde_as(as = "Hex")]
    #[cfg_attr(feature = "utoipa", schema(value_type = String, example = "0x1a2b3c..."))]
    pub signature: Vec<u8>,

    #[serde_as(as = "Vec<Hex>")]
    #[cfg_attr(feature = "utoipa", schema(value_type = Vec<String>, example = json!(["00abcdef...", "00123456..."])))]
    pub messages: Vec<RawMerkleMessage>,
}

#[serde_as]
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub struct SignedGuardianSetUpgrade {
    /// Current guardian set index (the signing set)
    pub current_guardian_set_index: u32,
    /// New guardian set index
    pub new_guardian_set_index: u32,
    /// Hex-encoded new guardian keys (20 bytes each)
    #[serde_as(as = "Vec<Hex>")]
    pub new_guardian_keys: Vec<Vec<u8>>,
    /// Hex-encoded serialized VAA body bytes (for downstream VAA assembly)
    #[serde_as(as = "Hex")]
    #[cfg_attr(feature = "utoipa", schema(value_type = String, example = "0x1a2b3c..."))]
    pub body: Vec<u8>,
    /// Hex-encoded 65-byte ECDSA signature (r || s || v) over the body digest
    #[serde_as(as = "Hex")]
    #[cfg_attr(feature = "utoipa", schema(value_type = String, example = "0x1a2b3c..."))]
    pub signature: Vec<u8>,
}

/// One router's share of the publisher stake caps VAA.
#[serde_as]
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "utoipa", derive(utoipa::ToSchema))]
pub struct SignedPublisherStakeCaps {
    /// Hex-encoded serialized VAA body bytes (for downstream VAA assembly)
    #[serde_as(as = "Hex")]
    #[cfg_attr(feature = "utoipa", schema(value_type = String, example = "0x1a2b3c..."))]
    pub body: Vec<u8>,
    /// Hex-encoded 65-byte ECDSA signature (r || s || v) over the body digest
    #[serde_as(as = "Hex")]
    #[cfg_attr(feature = "utoipa", schema(value_type = String, example = "0x1a2b3c..."))]
    pub signature: Vec<u8>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn signed_merkle_root_json_serialization() {
        let root = SignedMerkleRoot {
            root: vec![
                0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e,
                0x0f, 0x10, 0x11, 0x12, 0x13, 0x14,
            ],
            slot: 34567890123,
            timestamp: 1700000000,
            channel: Channel::FixedRate(FixedRate::RATE_200_MS),
            signature: vec![0xaa; 65],
            messages: vec![vec![0x00, 0xab, 0xcd, 0xef], vec![0x00, 0x12, 0x34, 0x56]],
        };

        let json = serde_json::to_value(&root).unwrap();

        // root and signature are hex-encoded strings (no 0x prefix, lowercase)
        assert_eq!(json["root"], "0102030405060708090a0b0c0d0e0f1011121314");
        assert_eq!(json["slot"], 34567890123u64);
        assert_eq!(json["timestamp"], 1700000000u32);
        assert_eq!(
            json["channel"],
            Channel::FixedRate(FixedRate::RATE_200_MS).to_string()
        );
        assert_eq!(json["signature"], "aa".repeat(65));
        assert_eq!(json["messages"], json!(["00abcdef", "00123456"]));

        // round-trip
        let deserialized: SignedMerkleRoot = serde_json::from_value(json).unwrap();
        assert_eq!(deserialized, root);
    }

    #[test]
    fn signed_guardian_set_upgrade_json_serialization() {
        let upgrade = SignedGuardianSetUpgrade {
            current_guardian_set_index: 4,
            new_guardian_set_index: 5,
            new_guardian_keys: vec![vec![0x11; 20], vec![0x22; 20]],
            body: vec![0xde, 0xad, 0xbe, 0xef],
            signature: vec![0xaa; 65],
        };

        let json = serde_json::to_value(&upgrade).unwrap();

        assert_eq!(json["current_guardian_set_index"], 4);
        assert_eq!(json["new_guardian_set_index"], 5);
        let keys = json["new_guardian_keys"].as_array().unwrap();
        assert_eq!(keys.len(), 2);
        assert_eq!(keys[0], "11".repeat(20));
        assert_eq!(keys[1], "22".repeat(20));
        assert_eq!(json["body"], "deadbeef");
        assert_eq!(json["signature"], "aa".repeat(65));

        // round-trip
        let deserialized: SignedGuardianSetUpgrade = serde_json::from_value(json).unwrap();
        assert_eq!(deserialized, upgrade);
    }

    #[test]
    fn update_market_session_is_sent_only_when_requested() {
        let data = AggregatedPriceFeedData {
            update_market_session: Some(MarketSession::PreMarket),
            ..AggregatedPriceFeedData::empty(-8, MarketSession::Closed, TimestampUs::from_micros(1))
        };

        let requested = ParsedFeedPayload::new(
            PriceFeedId(1),
            &data,
            &[
                PriceFeedProperty::MarketSession,
                PriceFeedProperty::UpdateMarketSession,
            ],
        );
        assert_eq!(
            serde_json::to_value(&requested).unwrap(),
            json!({
                "priceFeedId": 1,
                "marketSession": "closed",
                "updateMarketSession": "preMarket",
            })
        );

        let not_requested =
            ParsedFeedPayload::new(PriceFeedId(1), &data, &[PriceFeedProperty::MarketSession]);
        assert_eq!(not_requested.update_market_session, None);
        assert_eq!(
            serde_json::from_value::<PriceFeedProperty>(json!("updateMarketSession")).unwrap(),
            PriceFeedProperty::UpdateMarketSession
        );
    }

    fn legacy_price_update_body() -> serde_json::Value {
        json!({
            "parsed": {
                "timestampUs": "1796868136850000",
                "priceFeeds": [{"priceFeedId": 1, "price": "123"}]
            },
            "evm": {"encoding": "base64", "data": "KiKZmmUMusvAkgCL"}
        })
    }

    fn parse<T: serde::de::DeserializeOwned>(body: &serde_json::Value) -> T {
        serde_json::from_str(&body.to_string()).unwrap()
    }

    #[test]
    fn a_price_update_response_with_nothing_ignored_serializes_as_its_json_update() {
        let update: JsonUpdate = parse(&legacy_price_update_body());

        let response = PriceUpdateResponse::from(update.clone());

        assert_eq!(
            serde_json::to_string(&response).unwrap(),
            serde_json::to_string(&update).unwrap()
        );
        assert_eq!(
            serde_json::to_value(&response).unwrap(),
            legacy_price_update_body()
        );
    }

    #[test]
    fn a_price_update_response_reads_a_legacy_price_update_body() {
        let response: PriceUpdateResponse = parse(&legacy_price_update_body());

        assert_eq!(
            response,
            PriceUpdateResponse::from(parse::<JsonUpdate>(&legacy_price_update_body()))
        );
        assert_eq!(response.ignored_invalid_feed_ids, None);
    }

    #[test]
    fn a_json_update_reads_a_body_that_lists_ignored_feeds() {
        let mut body = legacy_price_update_body();
        body["ignoredInvalidFeedIds"] = json!({
            "unknownIds": [999999],
            "unknownSymbols": [],
            "unsupportedChannels": [11],
            "unstable": [],
            "notEntitled": []
        });

        let update: JsonUpdate = parse(&body);
        let response: PriceUpdateResponse = parse(&body);

        assert_eq!(update, parse::<JsonUpdate>(&legacy_price_update_body()));
        assert_eq!(
            response.ignored_invalid_feed_ids,
            Some(InvalidFeedSubscriptionDetails {
                unknown_ids: vec![PriceFeedId(999999)],
                unknown_symbols: vec![],
                unsupported_channels: vec![PriceFeedId(11)],
                unstable: vec![],
                not_entitled: vec![],
            })
        );
        assert_eq!(serde_json::to_value(&response).unwrap(), body);
    }

    #[test]
    fn a_request_without_ignore_invalid_feeds_does_not_ignore_them() {
        let latest: LatestPriceRequest = serde_json::from_value(json!({
            "priceFeedIds": [1],
            "properties": ["price"],
            "formats": [],
            "channel": "fixed_rate@200ms"
        }))
        .unwrap();
        let price: PriceRequest = serde_json::from_value(json!({
            "priceFeedIds": [1],
            "timestamp": 1_000_000,
            "properties": ["price"],
            "formats": [],
            "channel": "fixed_rate@200ms"
        }))
        .unwrap();

        assert!(!latest.ignore_invalid_feeds);
        assert!(!price.ignore_invalid_feeds);
    }
}
