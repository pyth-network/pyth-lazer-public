import { expect, it, mock, spyOn } from "bun:test";
import { PythLazerClient } from "@pythnetwork/pyth-lazer-sdk";
import { act, render, waitFor, within } from "@testing-library/react";
import type { UpdateWatchlists } from "../src/watchlistStore";
import { clientFor, lazerServer, refusingRouter, tick } from "./lazerServer";
import {
  cache,
  confirmReset,
  edit,
  launch,
  openSettings,
  pop,
  search,
  storage,
  submit,
  toast,
} from "./raycastHost";

const raycast = await import("@raycast/api");
const { default: LivePrices } = await import("../src/live-prices");
const { default: Prices } = await import("../src/widgets/prices");
const { default: Watchlists } = await import("../src/watchlists");
const { WatchlistForm } = await import("../src/WatchlistForm");
const { readWatchlists } = await import("../src/watchlistStore");

const catalog = [
  { asset_type: "crypto", pyth_lazer_id: 9, symbol: "Crypto.SOL/USD" },
];

/** Serves the catalog and empty history over HTTP, and `prices` over a loopback router. */
function live(prices: Record<number, string>) {
  let silent = false;
  const server = lazerServer(({ subscriptionId, priceFeedIds }) =>
    silent
      ? []
      : [
          { subscriptionId, type: "subscribed" },
          tick(
            subscriptionId,
            Object.fromEntries(
              priceFeedIds.map((id) => [id, prices[id] ?? "0"]),
            ),
          ),
        ],
  );
  const connect = spyOn(PythLazerClient, "create").mockImplementation(
    server.createClient,
  );
  const request = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      (url: RequestInfo | URL) =>
        Promise.resolve(
          Response.json(
            String(url).includes("/v1/symbols") ? catalog : { data: [] },
          ),
        ),
      { preconnect: fetch.preconnect },
    ),
  );
  return {
    silence() {
      silent = true;
    },
    async [Symbol.asyncDispose]() {
      connect.mockRestore();
      request.mockRestore();
      await server.stop();
    },
  };
}

/** Saved lists, updated the way `useWatchlists` does. */
function savedLists(initial: Parameters<UpdateWatchlists>[0]) {
  const state = { lists: initial };
  const save = mock((update: UpdateWatchlists) =>
    Promise.resolve().then(() => {
      state.lists = update(state.lists);
      return state.lists;
    }),
  );
  return { save, state };
}

it("shows the active list in the command and persists the selection without credentials", async () => {
  storage.value = JSON.stringify([
    ...readWatchlists(undefined),
    {
      feeds: [{ pyth_lazer_id: 1, symbol: "Crypto.BTC/USD" }],
      name: "Bitcoin",
    },
  ]);
  const { findByText, findAllByText } = render(<Watchlists />);
  await findByText("Bitcoin", { exact: false });
  const actions = await findAllByText("Show in Widget");
  await act(async () => actions.at(-1)?.click());
  expect(readWatchlists(storage.value)[0].name).toBe("Bitcoin");
  expect(storage.value).not.toContain("test-key");
});

it("lets the user retry a failed stream, open settings or manage watchlists", async () => {
  const connect = spyOn(PythLazerClient, "create").mockRejectedValue(
    new Error("test-key"),
  );
  try {
    const { findByText, getByText, queryByText } = render(<Prices />);
    await findByText(/Couldn’t connect/);
    expect(queryByText(/test-key/)).toBeNull();
    expect(connect).toHaveBeenCalledWith(
      expect.objectContaining({ token: "test-key" }),
    );
    await act(async () => getByText("Reconnect").click());
    await waitFor(() => expect(connect).toHaveBeenCalledTimes(2));
    await act(async () => getByText("Edit API Key").click());
    expect(openSettings).toHaveBeenCalled();
    await act(async () => getByText("Manage Watchlists").click());
    expect(launch).toHaveBeenCalledWith({ name: "watchlists", type: "user" });
    await act(async () => getByText("View Live Prices").click());
    expect(launch).toHaveBeenCalledWith({ name: "live-prices", type: "user" });
  } finally {
    connect.mockRestore();
  }
});

it("asks a user whose plan has no live prices to upgrade", async () => {
  await using refusing = await refusingRouter(429);
  const request = spyOn(globalThis, "fetch").mockResolvedValue(
    new Response("limited", { status: 429 }),
  );
  const connect = spyOn(PythLazerClient, "create").mockImplementation(
    clientFor(refusing.url),
  );
  try {
    for (const view of [
      <Prices key="widget" />,
      <LivePrices key="command" />,
    ]) {
      const { findByText, getByText, unmount } = render(view);
      await findByText(/Upgrade to see live prices/, undefined, {
        timeout: 8000,
      });
      getByText(/Premium, Elite, Starter or Pro/);
      getByText("Upgrade Plan");
      unmount();
    }
  } finally {
    connect.mockRestore();
    request.mockRestore();
  }
}, 20_000);

it("lets the editor save a selected feed and marks the field that needs fixing", async () => {
  const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json([
      { asset_type: "fx", pyth_lazer_id: 7, symbol: "FX.EUR/USD" },
    ]),
  );
  const { save, state } = savedLists(readWatchlists(undefined));
  try {
    const { findByText } = render(<WatchlistForm save={save} />);
    await findByText("FX.EUR/USD");
    await act(async () => submit({ feeds: [], name: "Currencies" }));
    await findByText("The item is required");
    await act(async () => submit({ feeds: ["7"], name: " " }));
    await findByText("Enter a watchlist name");
    await act(async () => submit({ feeds: ["7"], name: "majors" }));
    await findByText("A watchlist with this name already exists");
    expect(state.lists).toEqual(readWatchlists(undefined));
    await act(async () => submit({ feeds: ["7"], name: "Currencies" }));
    expect(state.lists).toEqual([
      {
        feeds: [{ pyth_lazer_id: 7, symbol: "FX.EUR/USD" }],
        name: "Currencies",
      },
      ...readWatchlists(undefined),
    ]);
    expect(pop).toHaveBeenCalledTimes(1);
  } finally {
    fetchSpy.mockRestore();
  }
});

it("saves each edit as it happens, in place and only while the list is valid", async () => {
  const eur = { pyth_lazer_id: 7, symbol: "FX.EUR/USD" };
  const gold = { pyth_lazer_id: 8, symbol: "Metal.XAU/USD" };
  const [majors] = readWatchlists(undefined);
  const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json([
      { ...eur, asset_type: "fx" },
      { ...gold, asset_type: "metal" },
    ]),
  );
  const editing = { feeds: [eur], name: "Currencies" };
  const { save, state } = savedLists([majors, editing]);
  try {
    const { findByText } = render(
      <WatchlistForm editing={editing} save={save} />,
    );
    await findByText("Metal.XAU/USD");
    await act(async () => edit.feeds(["7", "8"]));
    expect(state.lists).toEqual([
      majors,
      { feeds: [eur, gold], name: "Currencies" },
    ]);
    await act(async () => edit.name("Macro"));
    expect(state.lists).toEqual([
      majors,
      { feeds: [eur, gold], name: "Macro" },
    ]);
    await act(async () => edit.name("majors"));
    await findByText("A watchlist with this name already exists");
    await act(async () => edit.name("Macro"));
    const valid = state.lists;
    await act(async () => edit.feeds([]));
    await findByText("Choose at least one feed");
    expect(state.lists).toBe(valid);
    await act(async () => edit.feeds(["8"]));
    expect(state.lists).toEqual([majors, { feeds: [gold], name: "Macro" }]);
    expect(pop).not.toHaveBeenCalled();
  } finally {
    fetchSpy.mockRestore();
  }
});

it("updates an open widget when its list is edited", async () => {
  await using _ = live({ 1: "100", 2: "200", 9: "9" });
  const lists = readWatchlists(undefined);
  const widget = render(<Prices />);
  await widget.findByText("ETH · 1m");
  const form = render(
    <WatchlistForm
      editing={lists[0]}
      save={(update) => {
        const next = update(lists);
        storage.value = JSON.stringify(next);
        return Promise.resolve(next);
      }}
    />,
  );
  await form.findByText("Crypto.SOL/USD");
  await act(async () => edit.feeds(["1", "9"]));
  await widget.findByText("SOL · 1m", undefined, { timeout: 4000 });
  expect(widget.queryByText("ETH · 1m")).toBeNull();
});

it("keeps changes made elsewhere while a list is being edited", async () => {
  const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json(catalog),
  );
  const [majors] = readWatchlists(undefined);
  const { save, state } = savedLists([majors]);
  const gold = {
    feeds: [{ pyth_lazer_id: 8, symbol: "Metal.XAU/USD" }],
    name: "Gold",
  };
  const failed = spyOn(raycast, "showToast");
  try {
    const { findByText } = render(
      <WatchlistForm editing={majors} save={save} />,
    );
    await findByText("Crypto.SOL/USD");
    state.lists = [gold, majors];
    act(() => {
      edit.name("Big");
      edit.name("Bigger");
    });
    await waitFor(() =>
      expect(state.lists).toEqual([gold, { ...majors, name: "Bigger" }]),
    );
    state.lists = [gold];
    await act(async () => edit.name("Biggest"));
    expect(state.lists).toEqual([gold]);
    expect(failed).toHaveBeenCalled();
  } finally {
    failed.mockRestore();
    fetchSpy.mockRestore();
  }
});

it("says so when the widget can’t switch lists, and goes back on reconnect", async () => {
  await using _ = live({ 1: "100", 2: "200" });
  const [majors] = readWatchlists(undefined);
  storage.value = JSON.stringify([
    majors,
    { feeds: majors.feeds.slice(0, 1), name: "Bitcoin" },
  ]);
  const write = spyOn(raycast.LocalStorage, "setItem").mockRejectedValueOnce(
    new Error("disk full"),
  );
  try {
    const { findByText, getByText } = render(<Prices />);
    await findByText("ETH · 1m");
    await act(async () => getByText("Bitcoin").click());
    await findByText(/Couldn’t switch watchlist/);
    await act(async () => getByText("Reconnect").click());
    await findByText("ETH · 1m");
  } finally {
    write.mockRestore();
  }
});

it("goes back to the watchlist when a failed search is cleared", async () => {
  await using _ = live({ 1: "100", 2: "200" });
  const request = spyOn(globalThis, "fetch").mockRejectedValue(
    new Error("offline"),
  );
  try {
    const { findByText, queryByText } = render(<LivePrices />);
    await findByText("Crypto.BTC/USD");
    await act(async () => search("SOL"));
    await findByText(/Couldn’t load feeds/);
    await act(async () => search(""));
    await findByText("Crypto.BTC/USD");
    expect(queryByText(/Couldn’t load feeds/)).toBeNull();
  } finally {
    request.mockRestore();
  }
});

it("opens the details of the feed the widget was clicked on", async () => {
  await using _ = live({ 1: "100", 2: "200" });
  const { findByText, getAllByText } = render(
    <LivePrices launchContext={{ feedId: 2 }} />,
  );
  await findByText(/Feed ID/);
  getAllByText("Hide Details");
  getAllByText(/Crypto.ETH\/USD/);
});

it("offers live streaming to a plan whose prices are polled", async () => {
  await using refusing = await refusingRouter(429);
  const connect = spyOn(PythLazerClient, "create").mockImplementation(
    clientFor(refusing.url),
  );
  const { priceFeeds, timestampUs } = tick(0, { 1: "100", 2: "200" }).parsed;
  const request = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      (url: RequestInfo | URL) =>
        Promise.resolve(
          Response.json(
            String(url).endsWith("latest_price")
              ? { parsed: { priceFeeds, timestampUs } }
              : { data: [] },
          ),
        ),
      { preconnect: fetch.preconnect },
    ),
  );
  try {
    for (const view of [
      <Prices key="widget" />,
      <LivePrices key="command" />,
    ]) {
      const { findByText, getAllByText, unmount } = render(view);
      await findByText("$200", undefined, { timeout: 4000 });
      getAllByText("Upgrade for Live Streaming");
      unmount();
    }
  } finally {
    connect.mockRestore();
    request.mockRestore();
  }
});

it("creates one list once a new watchlist has a name and a feed", async () => {
  const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json(catalog),
  );
  const lists = readWatchlists(undefined);
  const { save, state } = savedLists(lists);
  const feeds = [{ pyth_lazer_id: 9, symbol: "Crypto.SOL/USD" }];
  try {
    const { findByText, queryByText } = render(<WatchlistForm save={save} />);
    await findByText("Crypto.SOL/USD");
    await act(async () => edit.name("So"));
    expect(save).not.toHaveBeenCalled();
    expect(queryByText("Choose at least one feed")).toBeNull();
    await act(async () => edit.feeds(["9"]));
    expect(state.lists).toEqual([{ feeds, name: "So" }, ...lists]);
    await act(async () => edit.name("Sol"));
    expect(state.lists).toEqual([{ feeds, name: "Sol" }, ...lists]);
  } finally {
    fetchSpy.mockRestore();
  }
});

it("keeps saved feeds that the current key can’t access", async () => {
  const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json(catalog),
  );
  const lists = readWatchlists(undefined);
  const { save, state } = savedLists(lists);
  const [majors] = lists;
  try {
    const { findByText, getByText } = render(
      <WatchlistForm editing={majors} save={save} />,
    );
    await findByText("Crypto.SOL/USD");
    getByText("Crypto.BTC/USD");
    await act(async () => edit.feeds(["1", "2", "9"]));
    expect(state.lists).toEqual([
      {
        feeds: [
          ...majors.feeds,
          { pyth_lazer_id: 9, symbol: "Crypto.SOL/USD" },
        ],
        name: "Majors",
      },
    ]);
  } finally {
    fetchSpy.mockRestore();
  }
});

it("says so when another command can’t be opened", async () => {
  await using _ = live({ 1: "100", 2: "200" });
  launch.mockRejectedValueOnce(new Error("Command is disabled"));
  const { findAllByText } = render(<LivePrices />);
  const [manage] = await findAllByText("Manage Watchlists");
  await act(async () => manage?.click());
  expect(toast).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Couldn’t open Manage Watchlists" }),
  );
});

it("labels prices with their actual channel, quote currency, change and freshness", async () => {
  const { chartLabels } = await import("../src/chartLabels");
  const quote = {
    change: "+0.14%",
    channel: "fixed_rate@50ms",
    pending: false,
    price: 67_345.12,
    stale: false,
  } as const;
  const btc = chartLabels("Crypto.BTC/USD", quote);
  expect(btc).toMatchObject({
    accessories: [
      { text: "$67,345.12", tooltip: expect.stringContaining("50ms") },
      { text: { color: "green", value: "+0.14%" } },
    ],
    color: "green",
    title: "BTC",
  });
  expect(
    chartLabels("FX.EUR/JPY", { ...quote, price: 157.123, stale: true }),
  ).toMatchObject({
    accessories: [{ text: "157.123" }, { text: { value: "Stale" } }],
    title: "EUR/JPY",
  });
  expect(
    chartLabels("FX.EUR/USD", { ...quote, closed: true, stale: true })
      .accessories[1],
  ).toMatchObject({ text: "Closed" });
  expect(
    chartLabels("FX.EUR/USD", { ...quote, closed: true }).accessories[1],
  ).toMatchObject({ text: { value: "+0.14%" } });
  expect(
    chartLabels("Crypto.PYTH/USD", {
      ...quote,
      change: "-1.10%",
      price: 0.000_001_23,
    }),
  ).toMatchObject({
    accessories: [{ text: "$0.00000123" }, { text: { value: "-1.10%" } }],
    color: "red",
  });
  expect(
    chartLabels("Crypto.BTC/USD", { ...quote, partial: true }).accessories[1],
  ).toMatchObject({ text: "Partial" });
  expect(
    chartLabels("Crypto.BTC/USD", { ...quote, channel: "polled" })
      .accessories[0]?.tooltip,
  ).toMatch(/Every 3s.*Elite/);
  expect(chartLabels("Metal.XAU/USD", quote).title).toBe("XAU");
  expect(
    chartLabels("Crypto.BTC/USD", { channel: undefined, pending: false })
      .accessories,
  ).toEqual([{ text: "No access" }]);
  expect(
    chartLabels("Crypto.BTC/USD", { channel: undefined, pending: true })
      .accessories,
  ).toEqual([{ text: "Connecting…" }]);
  expect(
    chartLabels("Crypto.BTC/USD", { channel: "real_time", pending: false })
      .accessories,
  ).toEqual([{ text: "Waiting…" }]);
});

it("shows each feed’s own live price in the widget and keeps the timeframe across launches", async () => {
  await using _ = live({ 1: "100", 2: "200" });
  const view = render(<Prices />);
  for (const [title, price] of [
    ["BTC · 1m", "$100"],
    ["ETH · 1m", "$200"],
  ] as const) {
    within(await view.findByText(title)).getByText(price);
  }
  await act(async () => view.getAllByText("View Live Prices").at(-1)?.click());
  expect(launch).toHaveBeenCalledWith({
    context: { feedId: 2 },
    name: "live-prices",
    type: "user",
  });
  await act(async () => view.getByText("1h").click());
  await view.findByText("BTC · 1h");
  view.unmount();
  await render(<Prices />).findByText("BTC · 1h");
});

it("recovers once unreadable watchlists are repaired", async () => {
  const connect = spyOn(PythLazerClient, "create").mockRejectedValue(
    new Error("offline"),
  );
  storage.value = "{";
  try {
    const { findByText } = render(<Prices />);
    await findByText(/Couldn’t load watchlists/);
    storage.value = undefined;
    await findByText(/Couldn’t connect/, undefined, { timeout: 4000 });
  } finally {
    connect.mockRestore();
  }
});

it("shows the watchlist, searches entitled feeds and stops subscriptions on unmount", async () => {
  const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json(catalog),
  );
  const signals: AbortSignal[] = [];
  const connect = spyOn(PythLazerClient, "create").mockImplementation(
    (config) => {
      if (config.abortSignal) {
        signals.push(config.abortSignal);
      }
      return new Promise(() => undefined);
    },
  );
  try {
    const { findByText, queryByText, unmount } = render(<LivePrices />);
    await findByText("Crypto.BTC/USD");
    await act(async () => search("SOL"));
    await findByText("Crypto.SOL/USD");
    expect(queryByText("Crypto.BTC/USD")).toBeNull();
    const count = signals.length;
    await act(async () => search("SOL/USD"));
    expect(signals).toHaveLength(count);
    const show = await findByText("Show Details");
    await act(async () => show.click());
    await findByText("SOL");
    const hide = await findByText("Hide Details");
    await act(async () => hide.click());
    await findByText("Crypto.SOL/USD");
    expect(signals[0]?.aborted).toBe(true);
    await act(async () => search("no-match"));
    await findByText("No matching feeds");
    await act(async () => search(""));
    await findByText("Crypto.ETH/USD");
    unmount();
    expect(signals.length).toBeGreaterThanOrEqual(3);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  } finally {
    connect.mockRestore();
    fetchSpy.mockRestore();
  }
});

it("never shows a stopped stream’s prices when the same search comes back", async () => {
  await using server = live({ 1: "100", 2: "200", 9: "9" });
  const { findByText, getByText } = render(<LivePrices />);
  await waitFor(() => within(getByText("Crypto.ETH/USD")).getByText("$200"));
  await act(async () => search("SOL"));
  await waitFor(() => within(getByText("Crypto.SOL/USD")).getByText("$9"));
  server.silence();
  await act(async () => search("no-match"));
  await findByText("No matching feeds");
  await act(async () => search("SOL"));
  within(await findByText("Crypto.SOL/USD")).getByText("Connecting…");
});

it("says the catalog is loading instead of reporting no matches", async () => {
  const response = Promise.withResolvers<Response>();
  const fetchSpy = spyOn(globalThis, "fetch").mockReturnValue(response.promise);
  const connect = spyOn(PythLazerClient, "create").mockReturnValue(
    new Promise(() => undefined),
  );
  try {
    const { findByText } = render(<LivePrices />);
    await findByText("Crypto.BTC/USD");
    await act(async () => search("SOL"));
    await findByText("Loading feeds…");
    response.resolve(Response.json(catalog));
    await findByText("Crypto.SOL/USD");
  } finally {
    connect.mockRestore();
    fetchSpy.mockRestore();
  }
});

it("only resets corrupt storage after confirmation", async () => {
  storage.value = "{";
  confirmReset.mockResolvedValueOnce(false);
  const { findByText } = render(<Watchlists />);
  const reset = await findByText("Reset Watchlists");
  await act(async () => reset.click());
  expect(storage.value).toBe("{");
  await act(async () => reset.click());
  await findByText("Majors", { exact: false });
  expect(readWatchlists(storage.value)).toEqual(readWatchlists(undefined));
});

it("shows cached ranges at once and flags a refresh that failed", async () => {
  const { PriceDetail } = await import("../src/PriceDetail");
  const { PriceSeries } = await import("../src/priceSeries");
  const request = spyOn(globalThis, "fetch");
  // One request for the five-minute candles and one for the hourly ones.
  for (let index = 0; index < 2; index++) {
    request.mockResolvedValueOnce(
      Response.json({
        c: [500],
        h: [900],
        l: [100],
        o: [500],
        s: "ok",
        t: [Math.floor(Date.now() / 1000)],
      }),
    );
  }
  request.mockRejectedValue(new Error("offline"));
  const quote = {
    ...new PriceSeries().chart(Date.now()),
    channel: undefined,
    closed: undefined,
    id: 1,
    issue: undefined,
    pending: false,
  };
  try {
    const first = render(<PriceDetail quote={quote} symbol="BTC" />);
    await first.findAllByText(/900.*100/);
    expect(first.queryByText(/Ranges stale/)).toBeNull();
    first.unmount();
    const second = render(<PriceDetail quote={quote} symbol="BTC" />);
    await second.findByText(/Ranges stale/);
    expect(second.getAllByText(/900.*100/)).toHaveLength(3);
    expect(cache.size).toBe(1);
  } finally {
    request.mockRestore();
  }
});
