import { expect, it } from "bun:test";
import { displaySymbol, searchFeeds } from "../src/searchFeeds";

it("prioritizes exact tickers and bounds subscriptions while searching beyond the watchlist", () => {
  const feeds = Array.from({ length: 22 }, (_, id) => ({
    pyth_lazer_id: id + 1,
    symbol: `Crypto.SOL${id}/USD`,
  }));
  const sol = { pyth_lazer_id: 99, symbol: "Crypto.SOL/USD" };
  const results = searchFeeds([...feeds, sol], " sol ");
  expect(results).toHaveLength(12);
  expect(results[0]).toEqual(sol);
  expect(searchFeeds(feeds, "BTC")).toEqual([]);
});

it("drops the asset-class prefix of every asset class", () => {
  expect(
    [
      "Crypto.BTC/USD",
      "Metal.XAU/USD",
      "Equity.US.NVDA/USD.EXT",
      "Crypto.NAV.ACRED/USD",
      "FundingRate.SOL-PERP",
    ].map(displaySymbol),
  ).toEqual(["BTC/USD", "XAU/USD", "NVDA/USD.EXT", "ACRED/USD", "SOL-PERP"]);
  const gold = { pyth_lazer_id: 3, symbol: "Metal.XAU/USD" };
  expect(searchFeeds([gold], "xau")).toEqual([gold]);
});
