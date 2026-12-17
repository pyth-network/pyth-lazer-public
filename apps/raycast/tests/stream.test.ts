import { expect, it } from "bun:test";
import { waitFor } from "@testing-library/react";
import type { loadHistory } from "../src/history";
import type { latestPrices } from "../src/latestPrices";
import { openStream, upgradeError } from "../src/openStream";
import { PythHttpError } from "../src/pythFetch";
import { clientFor, lazerServer, refusingRouter, tick } from "./lazerServer";

const feeds = [
  { pyth_lazer_id: 1, symbol: "Crypto.BTC/USD" },
  { pyth_lazer_id: 2, symbol: "Crypto.ETH/USD" },
];

function fixture(
  answer: Parameters<typeof lazerServer>[0],
  history: typeof loadHistory = () => Promise.resolve([]),
) {
  const server = lazerServer(answer);
  const stream = openStream(feeds, "1m", {
    createClient: server.createClient,
    history,
  });
  return {
    ...server,
    stream,
    async [Symbol.asyncDispose]() {
      stream.stop();
      await server.stop();
    },
  };
}

it("streams fast feeds immediately and retries only rejected IDs at slower rates", async () => {
  const now = Date.now();
  await using local = fixture(({ subscriptionId, channel, priceFeedIds }) => {
    const fast = channel === "real_time";
    const [priceFeedId] = priceFeedIds;
    if (channel === "fixed_rate@50ms" || (fast && priceFeedId === 2)) {
      return [
        {
          error: "No valid feeds to subscribe to: Not entitled",
          subscriptionId,
          type: "subscriptionError",
        },
      ];
    }
    const tick = {
      exponent: -2,
      feedUpdateTimestamp: (now - (fast ? 0 : 12_000)) * 1000,
      price: fast ? "7123456" : "-50",
      priceFeedId,
    };
    return [
      fast
        ? {
            subscribedFeedIds: priceFeedIds,
            subscriptionId,
            type: "subscribedWithInvalidFeedIdsIgnored",
          }
        : { subscriptionId, type: "subscribed" },
      {
        parsed: {
          priceFeeds: [tick, { ...tick, price: "oops" }, { priceFeedId: 2 }],
          timestampUs: String(now * 1000),
        },
        subscriptionId,
        type: "streamUpdated",
      },
    ];
  });
  await waitFor(() =>
    expect(local.stream.snapshot(now)).toMatchObject({
      charts: [
        { channel: "real_time", id: 1, price: 71_234.56, stale: false },
        { channel: "fixed_rate@200ms", id: 2, price: -0.5, stale: true },
      ],
    }),
  );
  expect(local.requests.map((r) => [r.channel, r.priceFeedIds])).toEqual([
    ["real_time", [1]],
    ["real_time", [2]],
    ["fixed_rate@50ms", [2]],
    ["fixed_rate@200ms", [2]],
  ]);
  expect(local.requests[0]?.properties).toContain("feedUpdateTimestamp");
  local.stream.stop();
  await waitFor(() => expect(local.connections()).toBe(0));
});

it("follows a market as it closes and reopens", async () => {
  function session(subscriptionId: number, marketSession: string) {
    const { parsed, ...update } = tick(subscriptionId, { 1: "100" });
    const priceFeeds = parsed.priceFeeds.map((feed) => ({
      ...feed,
      marketSession,
    }));
    return { ...update, parsed: { ...parsed, priceFeeds } };
  }
  await using local = fixture(({ subscriptionId }) => [
    { subscriptionId, type: "subscribed" },
    session(subscriptionId, "closed"),
  ]);
  const closed = () => local.stream.snapshot(Date.now()).charts[0]?.closed;
  await waitFor(() => expect(closed()).toBe(true));
  expect(local.requests[0]?.properties).toContain("marketSession");
  const open = local.requests.find(({ priceFeedIds }) =>
    priceFeedIds.includes(1),
  );
  local.send(session(open?.subscriptionId ?? 0, "preMarket"));
  await waitFor(() => expect(closed()).toBe(false));
});

it("stops after the slowest channel and keeps errors free of server text", async () => {
  await using local = fixture(({ subscriptionId }) => [
    {
      error: "No valid feeds to subscribe to: test-key",
      subscriptionId,
      type: "subscriptionError",
    },
  ]);
  await waitFor(() =>
    expect(local.stream.snapshot(Date.now()).error).toContain("access"),
  );
  expect(
    local.requests
      .filter(({ priceFeedIds }) => priceFeedIds.includes(1))
      .map((request) => request.channel),
  ).toEqual([
    "real_time",
    "fixed_rate@50ms",
    "fixed_rate@200ms",
    "fixed_rate@1000ms",
  ]);
  expect(local.stream.snapshot(Date.now()).error).not.toContain("test-key");
});

it("aborts a pending connection when closed and times out before the host deadline", () => {
  let signal: AbortSignal | undefined;
  const stream = openStream(feeds, "1m", {
    createClient(config) {
      signal = config.abortSignal;
      return new Promise(() => undefined);
    },
  });
  expect(stream.snapshot(Date.now()).loading).toBe(true);
  expect(stream.snapshot(Date.now() + 15_000)).toMatchObject({
    error: expect.stringContaining("connect"),
    loading: false,
  });
  stream.stop();
  expect(signal?.aborted).toBe(true);
});

it("does not reveal the key when creating the client fails", async () => {
  const stream = openStream(feeds, "1m", {
    createClient: () => Promise.reject(new Error("test-key")),
  });
  try {
    await waitFor(() =>
      expect(stream.snapshot(Date.now()).error).toContain("connect"),
    );
    expect(stream.snapshot(Date.now()).error).not.toContain("test-key");
  } finally {
    stream.stop();
  }
});

it("reports a feed cap without trying slower channels or echoing the router", async () => {
  await using local = fixture(({ subscriptionId }) => [
    {
      error:
        "subscription requests 1 feeds; exceeds the limit of 0 concurrent subscribed feeds per access token",
      subscriptionId,
      type: "subscriptionError",
    },
  ]);
  await waitFor(() =>
    expect(local.stream.snapshot(Date.now()).error).toContain("limit"),
  );
  expect(local.requests.map((request) => request.channel)).toEqual([
    "real_time",
    "real_time",
  ]);
});

it("keeps accepted feeds when another feed has no supported rate and ignores unrelated updates", async () => {
  const now = Date.now();
  await using local = fixture(({ subscriptionId }) => {
    if (subscriptionId === 1) {
      return [
        {
          subscribedFeedIds: [1],
          subscriptionId,
          type: "subscribedWithInvalidFeedIdsIgnored",
        },
        {
          parsed: {
            priceFeeds: [{ exponent: -2, price: "1500", priceFeedId: 1 }],
            timestampUs: String(now * 1000),
          },
          subscriptionId,
          type: "streamUpdated",
        },
        {
          parsed: {
            priceFeeds: [{ exponent: 0, price: "99", priceFeedId: 2 }],
            timestampUs: String(now * 1000),
          },
          subscriptionId: 999,
          type: "streamUpdated",
        },
      ];
    } else {
      return [
        {
          error: "No valid feeds to subscribe to: Not entitled",
          subscriptionId,
          type: "subscriptionError",
        },
      ];
    }
  });
  await waitFor(() =>
    expect(local.stream.snapshot(now).charts).toMatchObject([
      { channel: "real_time", id: 1, price: 15 },
      { channel: undefined, id: 2, pending: false, price: undefined },
    ]),
  );
  const frame = local.stream.snapshot(now);
  expect(local.stream.snapshot(now + 20)).toBe(frame);
  expect(local.stream.snapshot(now + 6000).charts[0]?.stale).toBe(true);
});

it("seeds accepted feeds and keeps streaming if another channel lacks history", async () => {
  const now = Date.now();
  const requested: number[][] = [];
  await using local = fixture(
    ({ channel, priceFeedIds: [id = 0], subscriptionId }) =>
      id === 2 && channel === "real_time"
        ? [
            {
              error: "No valid feeds to subscribe to: Not entitled",
              subscriptionId,
              type: "subscriptionError",
            },
          ]
        : [
            { subscriptionId, type: "subscribed" },
            {
              parsed: {
                priceFeeds: [{ exponent: 0, price: "110", priceFeedId: id }],
                timestampUs: String(now * 1000),
              },
              subscriptionId,
              type: "streamUpdated",
            },
          ],
    (ids) => {
      requested.push(ids);
      return ids.includes(1)
        ? Promise.resolve([{ id: 1, time: now - 1000, value: 100 }])
        : Promise.reject(new Error("No history"));
    },
  );
  await waitFor(() =>
    expect(local.stream.snapshot(now).charts).toMatchObject([
      { change: "+10.00%", id: 1, price: 110 },
      { id: 2, price: 110 },
    ]),
  );
  expect(requested).toEqual([[1], [2]]);
});

it("streams a mixed-rate watchlist that exactly fills the key’s feed cap", async () => {
  const cap = 2;
  let reserved = 0;
  // Like the router, hold a slot per requested feed until the whole subscription is rejected.
  await using local = fixture(({ channel, priceFeedIds, subscriptionId }) => {
    const accepted = priceFeedIds.filter(
      (id) => id === 1 || channel === "fixed_rate@200ms",
    );
    if (reserved + priceFeedIds.length > cap) {
      return [
        {
          error: `subscription requests ${priceFeedIds.length} feeds; exceeds the limit of ${cap} concurrent subscribed feeds per access token`,
          subscriptionId,
          type: "subscriptionError",
        },
      ];
    } else if (accepted.length === 0) {
      return [
        {
          error: "No valid feeds to subscribe to: Not entitled",
          subscriptionId,
          type: "subscriptionError",
        },
      ];
    } else {
      reserved += priceFeedIds.length;
      return [
        {
          subscribedFeedIds: accepted,
          subscriptionId,
          type: "subscribedWithInvalidFeedIdsIgnored",
        },
        tick(
          subscriptionId,
          Object.fromEntries(accepted.map((id) => [id, String(id * 100)])),
        ),
      ];
    }
  });
  await waitFor(() =>
    expect(local.stream.snapshot(Date.now()).charts).toMatchObject([
      { channel: "real_time", issue: undefined, price: 100 },
      { channel: "fixed_rate@200ms", issue: undefined, price: 200 },
    ]),
  );
});

it("keeps working quotes when fallback exceeds the feed cap", async () => {
  await using local = fixture(({ subscriptionId }) =>
    subscriptionId === 1
      ? [
          {
            subscribedFeedIds: [1],
            subscriptionId,
            type: "subscribedWithInvalidFeedIdsIgnored",
          },
          {
            parsed: {
              priceFeeds: [{ exponent: -2, price: "1500", priceFeedId: 1 }],
              timestampUs: String(Date.now() * 1000),
            },
            subscriptionId,
            type: "streamUpdated",
          },
        ]
      : [
          {
            error: "exceeds the limit of 2 concurrent subscribed feeds",
            subscriptionId,
            type: "subscriptionError",
          },
        ],
  );
  await waitFor(() =>
    expect(local.stream.snapshot(Date.now()).charts).toMatchObject([
      { channel: "real_time", price: 15 },
      { issue: "Feed limit", pending: false },
    ]),
  );
  expect(local.stream.snapshot(Date.now()).error).toBeUndefined();
});

it("accepts a delayed fallback after showing a timeout", async () => {
  await using local = fixture(({ channel, priceFeedIds, subscriptionId }) => {
    if (priceFeedIds.includes(1)) {
      return [{ subscriptionId, type: "subscribed" }];
    } else if (channel === "real_time") {
      return [
        {
          error: "No valid feeds to subscribe to: Not entitled",
          subscriptionId,
          type: "subscriptionError",
        },
      ];
    } else {
      return [];
    }
  });
  await waitFor(() => expect(local.requests).toHaveLength(3));
  const now = Date.now() + 15_000;
  expect(local.stream.snapshot(now).charts[1]?.issue).toBe("Timed out");
  local.send({ subscriptionId: 3, type: "subscribed" });
  await waitFor(() =>
    expect(local.stream.snapshot(now).charts[1]?.channel).toBe(
      "fixed_rate@50ms",
    ),
  );
  expect(local.stream.snapshot(now).charts[1]?.issue).toBeUndefined();
});

it("stays loading while the backfill is pending, then shows the price", async () => {
  const backfill = Promise.withResolvers<[]>();
  let requested = false;
  await using local = fixture(
    ({ subscriptionId }) => [
      { subscriptionId, type: "subscribed" },
      tick(subscriptionId, { 1: "100" }),
    ],
    () => {
      requested = true;
      return backfill.promise;
    },
  );
  await waitFor(() => expect(requested).toBe(true));
  expect(local.stream.snapshot(Date.now() + 5000).loading).toBe(true);
  backfill.resolve([]);
  await waitFor(() =>
    expect(local.stream.snapshot(Date.now()).charts[0]?.price).toBe(100),
  );
});

it("shows a quiet market’s history after a short wait for a price", async () => {
  const now = Date.now();
  let requested = false;
  await using local = fixture(
    ({ subscriptionId }) => [{ subscriptionId, type: "subscribed" }],
    () => {
      requested = true;
      return Promise.resolve([{ id: 1, time: now - 1000, value: 100 }]);
    },
  );
  await waitFor(() => expect(requested).toBe(true));
  // Let the settled backfill reach the stream before reading it.
  await new Promise((resolve) => setTimeout(resolve));
  expect(local.stream.snapshot(now + 2000).loading).toBe(true);
  expect(local.stream.snapshot(now + 4000)).toMatchObject({
    charts: [{ points: [{ value: 100 }], price: undefined }, {}],
    loading: false,
  });
});

it("loads one history batch for feeds accepted on the same channel", async () => {
  const requested: number[][] = [];
  await using local = fixture(
    ({ subscriptionId }) => [{ subscriptionId, type: "subscribed" }],
    (ids) => {
      requested.push(ids);
      return Promise.resolve([]);
    },
  );
  await waitFor(() =>
    expect(local.stream.snapshot(Date.now() + 4000).loading).toBe(false),
  );
  expect(requested).toEqual([[1, 2]]);
});

/** A latest price response that only has feed 1. */
function btcAt(price: number) {
  const { priceFeeds } = tick(0, { 1: String(price) }).parsed;
  return Promise.resolve({
    denied: [2],
    prices: { priceFeeds, timestampUs: Date.now() * 1000 },
  });
}

/** Streams from `urls`, one socket each, polling `latest` every 20 ms if they all refuse. */
function streamFrom(
  urls: string[],
  latest: typeof latestPrices = () => Promise.reject(new PythHttpError(429)),
) {
  return openStream(feeds, "1m", {
    createClient: clientFor(...urls),
    history: () => Promise.resolve([]),
    latest,
    pollInterval: 20,
  });
}

it("asks for an upgrade when the plan has neither streaming nor latest prices", async () => {
  await using refusing = await refusingRouter(429);
  const stream = streamFrom([refusing.url]);
  try {
    await waitFor(
      () => expect(stream.snapshot(Date.now()).error).toBe(upgradeError),
      { timeout: 4000 },
    );
  } finally {
    stream.stop();
  }
});

it("polls the latest prices when the plan has no streaming", async () => {
  await using refusing = await refusingRouter(429);
  const polled: number[][] = [];
  const stream = streamFrom([refusing.url], (ids) => {
    polled.push(ids);
    return btcAt(99 + polled.length);
  });
  try {
    await waitFor(
      () =>
        expect(
          stream.snapshot(Date.now()).charts[0]?.price,
        ).toBeGreaterThanOrEqual(102),
      { timeout: 4000 },
    );
    expect(stream.snapshot(Date.now())).toMatchObject({
      charts: [
        { channel: "polled", id: 1, pending: false },
        { channel: undefined, id: 2, issue: undefined, pending: false },
      ],
      error: undefined,
    });
    expect(polled[0]).toEqual([1, 2]);
  } finally {
    stream.stop();
  }
  const count = polled.length;
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(polled).toHaveLength(count);
});

it("rides out a busy minute but reports a key that stays over its limit", async () => {
  await using refusing = await refusingRouter(429);
  let polls = 0;
  const busy = new Set([2, 3]);
  const stream = streamFrom([refusing.url], () => {
    polls++;
    return busy.has(polls) || polls > 5
      ? Promise.reject(new PythHttpError(429))
      : btcAt(polls);
  });
  try {
    await waitFor(
      () => expect(stream.snapshot(Date.now()).charts[0]?.price).toBe(5),
      { interval: 5, timeout: 4000 },
    );
    await waitFor(() =>
      expect(stream.snapshot(Date.now()).error).toContain("limit"),
    );
  } finally {
    stream.stop();
  }
});

it("keeps polling through a network failure, but not if the first poll fails", async () => {
  await using refusing = await refusingRouter(429);
  let polls = 0;
  const recovering = streamFrom([refusing.url], () =>
    ++polls === 2 ? Promise.reject(new TypeError("offline")) : btcAt(polls),
  );
  const offline = streamFrom([refusing.url], () =>
    Promise.reject(new TypeError("test-key")),
  );
  try {
    await waitFor(
      () =>
        expect(
          recovering.snapshot(Date.now()).charts[0]?.price,
        ).toBeGreaterThanOrEqual(3),
      { timeout: 4000 },
    );
    await waitFor(
      () => expect(offline.snapshot(Date.now()).error).toContain("connect"),
      { timeout: 4000 },
    );
  } finally {
    recovering.stop();
    offline.stop();
  }
});

it("does not tell a busy Premium key to upgrade", async () => {
  await using refusing = await refusingRouter(429);
  let polls = 0;
  const stream = streamFrom([refusing.url], () =>
    ++polls < 3 ? Promise.reject(new PythHttpError(429)) : btcAt(polls),
  );
  try {
    await waitFor(
      () =>
        expect(
          stream.snapshot(Date.now()).charts[0]?.price,
        ).toBeGreaterThanOrEqual(3),
      { interval: 5, timeout: 4000 },
    );
  } finally {
    stream.stop();
  }
});

it("waits for readable feeds that have no price yet", async () => {
  await using refusing = await refusingRouter(429);
  let polls = 0;
  const stream = streamFrom([refusing.url], () =>
    ++polls < 3
      ? Promise.resolve({
          denied: [],
          prices: {
            priceFeeds: [{ exponent: -2, priceFeedId: 1 }],
            timestampUs: Date.now() * 1000,
          },
        })
      : btcAt(polls),
  );
  try {
    await waitFor(
      () =>
        expect(stream.snapshot(Date.now())).toMatchObject({
          charts: [
            { channel: "polled", price: expect.any(Number) },
            { channel: "polled", price: undefined },
          ],
          error: undefined,
        }),
      { timeout: 4000 },
    );
  } finally {
    stream.stop();
  }
});

it.each([
  { first: "denied", message: "access", status: 400 },
  { first: "priced", message: "access", status: 400 },
  { first: "priced", message: "key", status: 403 },
])(
  "stops polling when the router answers $status to a $first watchlist",
  async ({ first, message, status }) => {
    await using refusing = await refusingRouter(429);
    let polls = 0;
    const stream = streamFrom([refusing.url], () =>
      ++polls === 1 && first === "priced"
        ? btcAt(polls)
        : Promise.reject(new PythHttpError(status)),
    );
    try {
      await waitFor(
        () => expect(stream.snapshot(Date.now()).error).toContain(message),
        { timeout: 4000 },
      );
    } finally {
      stream.stop();
    }
  },
);

it("holds the first frame until every feed is answered, but not for long", async () => {
  await using local = fixture(({ priceFeedIds: [id = 0], subscriptionId }) =>
    id === 1
      ? [
          { subscriptionId, type: "subscribed" },
          tick(subscriptionId, { 1: "1" }),
        ]
      : [],
  );
  await waitFor(() => expect(local.requests).toHaveLength(2));
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(local.stream.snapshot(Date.now()).loading).toBe(true);
  expect(local.stream.snapshot(Date.now() + 4000)).toMatchObject({
    charts: [{ price: 1 }, { pending: true }],
    loading: false,
  });
});

it("blames the key, not the plan, when every request rejects it", async () => {
  await using refusing = await refusingRouter(403);
  const stream = streamFrom([refusing.url], () =>
    Promise.reject(new PythHttpError(403)),
  );
  try {
    await waitFor(
      () => expect(stream.snapshot(Date.now()).error).toContain("key"),
      { timeout: 4000 },
    );
  } finally {
    stream.stop();
  }
});

it("polls when only streaming is forbidden", async () => {
  await using refusing = await refusingRouter(403);
  const stream = streamFrom([refusing.url], () => btcAt(100));
  try {
    await waitFor(
      () =>
        expect(stream.snapshot(Date.now())).toMatchObject({
          charts: [{ channel: "polled", price: 100 }, {}],
          error: undefined,
        }),
      { timeout: 4000 },
    );
  } finally {
    stream.stop();
  }
});

it("streams when one router refuses the key but another accepts it", async () => {
  await using refusing = await refusingRouter(429);
  const router = lazerServer(({ subscriptionId, priceFeedIds: [id = 0] }) => [
    { subscriptionId, type: "subscribed" },
    tick(subscriptionId, { [id]: "100" }),
  ]);
  const stream = streamFrom([refusing.url, router.url]);
  try {
    await waitFor(() =>
      expect(stream.snapshot(Date.now()).charts[0]?.price).toBe(100),
    );
    expect(stream.snapshot(Date.now() + 5000).error).toBeUndefined();
  } finally {
    stream.stop();
    await router.stop();
  }
});
