import { afterAll, expect, it, spyOn } from "bun:test";
import { latestPrices } from "../src/latestPrices";
import { tick } from "./lazerServer";

const request = spyOn(globalThis, "fetch");
afterAll(() => request.mockRestore());

it("reads every feed in one authorized request and names those outside the plan", async () => {
  const { parsed } = tick(0, { 1: "100" });
  request.mockResolvedValueOnce(
    Response.json({
      ignoredInvalidFeedIds: { notEntitled: [2], unknownIds: [] },
      parsed,
    }),
  );
  expect(await latestPrices([1, 2], new AbortController().signal)).toEqual({
    denied: [2],
    prices: {
      priceFeeds: parsed.priceFeeds,
      timestampUs: Number(parsed.timestampUs),
    },
  });
  expect(request).toHaveBeenCalledTimes(1);
  const [url, init] = request.mock.calls[0] ?? [];
  expect(url).toBe("https://pyth-lazer-0.dourolabs.app/v1/latest_price");
  expect(init).toMatchObject({
    headers: { authorization: "Bearer test-key" },
    method: "POST",
  });
  expect(JSON.parse(String(init?.body))).toMatchObject({
    channel: "fixed_rate@1000ms",
    ignoreInvalidFeeds: true,
    priceFeedIds: [1, 2],
  });
});

it("reports the status when the plan has no latest prices", async () => {
  request.mockResolvedValueOnce(new Response("limited", { status: 429 }));
  await expect(
    latestPrices([1], new AbortController().signal),
  ).rejects.toMatchObject({ status: 429 });
});
