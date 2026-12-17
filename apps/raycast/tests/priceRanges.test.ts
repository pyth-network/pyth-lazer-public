import { expect, it, spyOn } from "bun:test";
import { loadPriceRanges } from "../src/priceRanges";

const now = Date.parse("2026-03-31T12:00:00Z");
const end = now / 1000;
const day = 86_400;
const monthStart = Date.parse("2026-02-28T12:00:00Z") / 1000;

/** Candles at `rows` of time, high and low. */
function candles(...rows: [number, number, number][]) {
  return Response.json({
    c: rows.map(() => 1),
    h: rows.map(([, high]) => high),
    l: rows.map(([, , low]) => low),
    o: rows.map(() => 1),
    s: "ok",
    t: rows.map(([time]) => time),
  });
}

it("reads 1d from five-minute candles and longer ranges from hourly ones, within UTC cutoffs", async () => {
  const request = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      candles([end - day - 300, 99, 0], [end - day, 45, 30], [end, 50, 35]),
    )
    .mockResolvedValueOnce(
      candles(
        [monthStart - 3600, 99, 0],
        [monthStart, 80, 10],
        [end - 7 * day, 60, 20],
        [end, 50, 35],
        [end + 3600, 100, 1],
      ),
    );
  try {
    expect(await loadPriceRanges("Crypto.BTC/USD", now)).toEqual({
      "1d": { high: 50, low: 30 },
      "1M": { high: 80, low: 10 },
      "7d": { high: 60, low: 20 },
    });
    expect(
      request.mock.calls.map(([url]) =>
        Object.fromEntries(new URL(String(url)).searchParams),
      ),
    ).toEqual(
      [
        { from: end - day, resolution: "5" },
        { from: monthStart, resolution: "60" },
      ].map(({ from, resolution }) => ({
        from: String(from),
        resolution,
        split_adjusted: "true",
        symbol: "Crypto.BTC/USD",
        to: String(end),
      })),
    );
  } finally {
    request.mockRestore();
  }
});

it("leaves quiet windows empty and rejects mismatched candle arrays", async () => {
  const request = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(candles())
    .mockResolvedValueOnce(candles([end - 2 * day, 7, 3]))
    .mockResolvedValueOnce(candles())
    .mockResolvedValueOnce(
      Response.json({ c: [5], h: [7], l: [], o: [5], s: "ok", t: [end] }),
    );
  try {
    const ranges = await loadPriceRanges("A", now);
    expect(ranges["1d"]).toBeUndefined();
    expect(ranges["7d"]).toEqual({ high: 7, low: 3 });
    await expect(loadPriceRanges("A", now)).rejects.toThrow();
  } finally {
    request.mockRestore();
  }
});
