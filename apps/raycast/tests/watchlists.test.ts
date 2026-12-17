import { expect, it } from "bun:test";
import {
  activateList,
  readWatchlists,
  removeList,
  saveList,
} from "../src/watchlistStore";

it("starts with BTC and ETH and restores the selected list first", () => {
  const initial = readWatchlists(undefined);
  expect(initial.map((list) => list.feeds.map((feed) => feed.symbol))).toEqual([
    ["Crypto.BTC/USD", "Crypto.ETH/USD"],
  ]);
  const next = saveList(initial, " Bitcoin ", initial[0].feeds.slice(0, 1));
  expect(readWatchlists(JSON.stringify(next)).map((list) => list.name)).toEqual(
    ["Bitcoin", "Majors"],
  );
  expect(activateList(next, "Majors").map((list) => list.name)).toEqual([
    "Majors",
    "Bitcoin",
  ]);
  expect(removeList(next, "Bitcoin")).toEqual(initial);
});

it("renames or replaces a list without keeping an old copy", () => {
  const lists = readWatchlists(undefined);
  const renamed = saveList(lists, "Top", lists[0].feeds, "Majors");
  expect(renamed.map((list) => list.name)).toEqual(["Top"]);
  const [majors] = lists;
  const both = saveList(lists, "Bitcoin", majors.feeds.slice(0, 1));
  expect(
    saveList(both, "Top", majors.feeds, "Majors").map((list) => list.name),
  ).toEqual(["Bitcoin", "Top"]);
  expect(() => saveList(lists, "Top", majors.feeds, "Gone")).toThrow(
    "renamed or deleted",
  );
  expect(() => saveList(renamed, "top", lists[0].feeds)).toThrow(
    "already exists",
  );
  expect(() => saveList(renamed, " ", lists[0].feeds)).toThrow("name");
  expect(() => saveList(lists, "Empty", [])).toThrow("at least one");
  expect(() =>
    saveList(
      lists,
      "Too many",
      Array.from({ length: 13 }, (_, i) => ({
        pyth_lazer_id: i + 1,
        symbol: String(i),
      })),
    ),
  ).toThrow("12");
});

it("rejects corrupt storage, duplicate feeds and removal of the last list", () => {
  const initial = readWatchlists(undefined);
  for (const stored of ["{", "[]", '[{"name":"A","feeds":[{}]}]']) {
    expect(() => readWatchlists(stored)).toThrow();
  }
  expect(() =>
    saveList(initial, "New", [...initial[0].feeds, ...initial[0].feeds]),
  ).toThrow();
  expect(() => removeList(initial, "Majors")).toThrow();
});
