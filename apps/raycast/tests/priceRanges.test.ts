import { expect, it, spyOn } from "bun:test";
import { loadPriceRanges } from "../src/priceRanges";

const now = Date.parse("2026-03-31T12:00:00Z");
const end = now / 1000;
const day = 86_400;
const monthStart = Date.parse("2026-02-28T12:00:00Z") / 1000;

it("uses separate UTC cutoffs, clamps month ends and ignores out-of-window bars", async () => {
  const request = spyOn(globalThis, "fetch").mockResolvedValueOnce(
    Response.json({
      h: [99, 80, 60, 45, 50, 100],
      l: [0, 10, 20, 30, 35, 1],
      o: [1, 1, 1, 1, 1, 1],
      s: "ok",
      t: [
        monthStart - 300,
        monthStart,
        end - 7 * day,
        end - day,
        end,
        end + 300,
      ],
    }),
  );
  try {
    expect(await loadPriceRanges("Crypto.BTC/USD", now)).toEqual({
      "1d": { high: 50, low: 30 },
      "1M": { high: 80, low: 10 },
      "7d": { high: 60, low: 20 },
    });
    expect(request).toHaveBeenCalledTimes(1);
    const url = new URL(String(request.mock.calls[0]?.[0]));
    expect(url.searchParams.get("symbol")).toBe("Crypto.BTC/USD");
    expect(url.searchParams.get("from")).toBe(String(monthStart));
    expect(url.searchParams.get("to")).toBe(String(end));
    expect(url.searchParams.get("split_adjusted")).toBe("true");
  } finally {
    request.mockRestore();
  }
});

it("leaves quiet windows empty and rejects mismatched candle arrays", async () => {
  const request = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      Response.json({ h: [7], l: [3], o: [5], s: "ok", t: [end - 2 * day] }),
    )
    .mockResolvedValueOnce(
      Response.json({ h: [7], l: [], o: [5], s: "ok", t: [end] }),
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
