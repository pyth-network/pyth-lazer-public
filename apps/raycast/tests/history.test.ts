import { afterAll, expect, it, spyOn } from "bun:test";
import { loadHistory } from "../src/history";
import { PriceSeries } from "../src/priceSeries";
import { windows } from "../src/timeframe";

const now = 1_800_000_000_000;
const row = {
  exponent: -2,
  feed_update_timestamp: (now - 1500) * 1000,
  price: 12_345,
  price_feed_id: 1,
  publish_time: (now - 1000) * 1000,
};
const request = spyOn(globalThis, "fetch");
afterAll(() => request.mockRestore());

it("loads a single minute in one request and discards invalid or unrelated ticks", async () => {
  request.mockResolvedValueOnce(
    Response.json({
      data: [
        row,
        { ...row, price_feed_id: 3 },
        { ...row, price: null },
        { ...row, publish_time: now * 1000 + 1000 },
      ],
    }),
  );
  const data = await loadHistory([1, 2], now, new AbortController().signal);
  expect(data).toEqual([{ id: 1, time: now - 1500, value: 123.45 }]);
  const [url, options] = request.mock.calls[0] ?? [];
  expect(String(url)).toContain("/v1/fixed_rate@1000ms/price/range?");
  const params = new URL(String(url)).searchParams;
  expect(params.getAll("ids")).toEqual(["1", "2"]);
  expect(params.get("start_timestamp")).toBe(String((now - 60_000) * 1000));
  expect(params.get("end_timestamp")).toBe(String(now * 1000));
  expect(params.get("limit")).toBe("1000");
  expect(options?.headers).toMatchObject({ authorization: "Bearer test-key" });
});

it("keeps the live price if backfill arrives late or overlaps the first tick", () => {
  const prices = new PriceSeries();
  prices.add(now - 1000, 105);
  prices.add(now, 110);
  prices.backfill([
    { time: now - 1000, value: 99 },
    { time: now - 2000, value: 100 },
    { time: now - 2000, value: 100 },
  ]);
  const chart = prices.chart(now);
  expect(chart.points.map((p) => p.value)).toEqual([100, 105, 110]);
  expect(chart.change).toBe("+10.00%");
  expect(chart.updatedAt).toBe(now);
  expect(prices.chart(now + 59_000).points.map((p) => p.value)).toEqual([
    105, 110,
  ]);
});

it("does not present history alone as a live quote", () => {
  const prices = new PriceSeries();
  prices.backfill([
    { time: now - 3000, value: 111 },
    { time: now - 2000, value: 112 },
  ]);
  expect(prices.chart(now).points).toHaveLength(2);
  expect(prices.chart(now).price).toBeUndefined();
  prices.add(now - 2500, 109);
  expect(prices.chart(now).points.map((p) => p.value)).toEqual([111, 109]);
});

it("requests one-minute slices for 5m and traces candles for longer charts", async () => {
  const { chartHistory } = await import("../src/history");
  const feeds = [{ pyth_lazer_id: 1, symbol: "Crypto.BTC/USD" }];
  const signal = new AbortController().signal;
  request.mockClear();
  for (let index = 0; index < 5; index++) {
    request.mockResolvedValueOnce(Response.json({ data: [] }));
  }
  await chartHistory("5m", feeds)([1], now, signal);
  expect(request).toHaveBeenCalledTimes(5);
  for (const [url] of request.mock.calls) {
    const params = new URL(String(url)).searchParams;
    expect(
      Number(params.get("end_timestamp")) -
        Number(params.get("start_timestamp")),
    ).toBe(60_000_000);
  }
  for (const [frame, resolution, step] of [
    ["1h", "1", 60_000],
    ["24h", "15", 900_000],
  ] as const) {
    const times = [now - 2 * step, now - step / 2];
    request.mockResolvedValueOnce(
      Response.json({
        c: [129.5, 127],
        h: [130, 131],
        l: [128, 126],
        o: [129, 129.5],
        s: "ok",
        t: times.map((time) => time / 1000),
      }),
    );
    const points = await chartHistory(frame, feeds)([1], now, signal);
    // A rising candle dips first and a falling one peaks first.
    expect(points.map(({ value }) => value)).toEqual([
      129, 128, 130, 129.5, 129.5, 131, 126, 127,
    ]);
    expect(points[0]?.time).toBe(now - 2 * step);
    expect(points[4]?.time).toBe(now - step / 2);
    const ordered = points.map(({ time }) => time);
    expect(ordered).toEqual(ordered.toSorted((a, b) => a - b));
    expect(new Set(ordered).size).toBe(8);
    expect(points.at(-1)?.time).toBeLessThan(now);
    // The change starts from an open, so a candle leaves the window in one piece.
    const series = new PriceSeries(frame);
    series.backfill(points);
    const later = now - 2 * step + windows[frame].span;
    series.add(later, 129.5);
    expect(series.chart(later).change).toBe("+0.39%");
    expect(series.chart(later + 1).change).toBe("0.00%");
    expect(
      new URL(String(request.mock.calls.at(-1)?.[0])).searchParams.get(
        "resolution",
      ),
    ).toBe(resolution);
  }
});
