import { expect, it } from "bun:test";
import { PriceSeries } from "../src/priceSeries";

it("keeps the newest tick, including zero, without rewriting earlier snapshots", () => {
  const series = new PriceSeries();
  series.add(1000, 4);
  series.add(1001, 5);
  const chart = series.chart(1001);
  series.add(1002, 0);
  series.add(1001, 6);
  series.add(1002, 7);
  expect(chart).toMatchObject({ change: "+25.00%", price: 5, stale: false });
  expect(chart.points.at(-1)?.value).toBe(5);
  expect(series.chart(1002)).toMatchObject({ change: "-100.00%", price: 0 });
});

it("preserves spikes, dips and the last price in bounded storage at high tick rates", () => {
  const series = new PriceSeries();
  const extremes = new Map([
    [6001, 0],
    [6002, 10],
  ]);
  for (let time = 0; time < 65_000; time++) {
    series.add(time, extremes.get(time) ?? 5);
  }
  const chart = series.chart(65_000);
  expect(chart.points.length).toBeLessThanOrEqual(241);
  expect(chart.points[0]?.time).toBeGreaterThanOrEqual(5000);
  expect(chart.points.map((point) => point.value)).toContain(0);
  expect(chart.points.map((point) => point.value)).toContain(10);
  expect(chart.points.at(-1)).toEqual({ time: 64_999, value: 5 });
});

it("marks stale quotes, breaks gaps, and omits percentages with no baseline", () => {
  const series = new PriceSeries();
  expect(series.chart(0).price).toBeUndefined();
  series.add(1000, 0);
  expect(series.chart(8000).stale).toBe(true);
  series.add(8500, 0.000_000_1);
  expect(series.chart(8500).points.map((point) => point.value)).toEqual([
    0,
    null,
    0.000_000_1,
  ]);
  expect(series.chart(8500).change).toBeUndefined();
  expect(series.chart(80_000)).toMatchObject({ points: [], stale: true });
});

it("rolls longer windows forward without treating candle intervals as outages", () => {
  for (const [frame, span, step] of [
    ["5m", 300_000, 1000],
    ["1h", 3_600_000, 60_000],
    ["24h", 86_400_000, 300_000],
  ] as const) {
    const series = new PriceSeries(frame);
    series.backfill([
      { time: 0, value: 100 },
      { time: step, value: 110 },
    ]);
    series.add(span, 120);
    const chart = series.chart(span);
    expect(chart.points.slice(0, 2).map((p) => p.value)).toEqual([100, 110]);
    expect(chart.change).toBe("+20.00%");
    expect(series.chart(span + 1).points[0]?.value).toBe(110);
    expect(series.chart(span + 6000).stale).toBe(true);
  }
});

it("distinguishes partial change from a full 24h window", () => {
  const series = new PriceSeries("24h");
  series.add(86_400_000 - 1000, 100);
  series.add(86_400_000, 120);
  expect(series.chart(86_400_000).partial).toBe(true);
  series.backfill([{ time: 0, value: 90 }]);
  expect(series.chart(86_400_000).partial).toBe(false);
});

it("keeps the change for a full window of ticks slower than the chart step", () => {
  const series = new PriceSeries();
  for (let time = 0; time <= 120_000; time += 3000) {
    series.add(time, 100 + time);
  }
  for (const now of [120_000, 121_000, 122_000]) {
    expect(series.chart(now).partial).toBe(false);
  }
  expect(series.chart(120_000)).toMatchObject({ end: 120_000, start: 60_000 });
});
