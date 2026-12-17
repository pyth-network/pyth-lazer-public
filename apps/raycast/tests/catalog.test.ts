import { afterAll, expect, it, spyOn } from "bun:test";
import { getFeeds, selectFeeds } from "../src/catalog";

const fetchSpy = spyOn(globalThis, "fetch");
afterAll(() => fetchSpy.mockRestore());
const btc = { pyth_lazer_id: 1, symbol: "Crypto.BTC/USD" };
const eth = { pyth_lazer_id: 2, symbol: "Crypto.ETH/USD" };

it("asks for accessible price feeds with the key in the authorization header", async () => {
  fetchSpy.mockResolvedValueOnce(
    Response.json([
      { ...btc, asset_type: "crypto", description: "Bitcoin" },
      {
        asset_type: "funding-rate",
        pyth_lazer_id: 4,
        symbol: "FundingRate.Binance.BTC/USDT",
      },
    ]),
  );
  expect(await getFeeds()).toEqual([btc]);
  expect(fetchSpy).toHaveBeenCalledWith(
    "https://pyth.dourolabs.app/v1/symbols?entitled_only=true",
    expect.objectContaining({
      headers: expect.objectContaining({ authorization: "Bearer test-key" }),
    }),
  );
});

it("distinguishes access failures from a malformed catalog without exposing response details", async () => {
  fetchSpy
    .mockResolvedValueOnce(new Response("private text", { status: 401 }))
    .mockResolvedValueOnce(Response.json([{ pyth_lazer_id: "1" }]));
  await expect(getFeeds()).rejects.toThrow("API key");
  await expect(getFeeds()).rejects.toThrow("load feeds");
});

it("keeps the readable rows when the catalog contains a malformed one", async () => {
  fetchSpy.mockResolvedValueOnce(
    Response.json([{ ...eth, asset_type: "crypto" }, { pyth_lazer_id: "1" }]),
  );
  expect(await getFeeds()).toEqual([eth]);
});

it("saves only the selected feeds in selection order", () => {
  expect(selectFeeds([btc, eth], ["2", "1"])).toEqual([eth, btc]);
  expect(() => selectFeeds([btc], ["2"])).toThrow("unavailable");
});
