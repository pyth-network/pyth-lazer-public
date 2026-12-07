import { describe, expect, it } from "bun:test";
import { redactKeyLike } from "../../src/utils/redact.js";

const FAKE_KEY = "FAKEnoPrefixKey0123456789abcdefghij";

describe("redactKeyLike", () => {
  it("redacts key-like runs in strings, objects and arrays", () => {
    expect(redactKeyLike(`my key is ${FAKE_KEY}, use it`)).toBe(
      "my key is [redacted], use it",
    );
    expect(redactKeyLike("pyth_FAKEfakeFAKEfakeFAKEfakeFAKE")).toBe(
      "[redacted]",
    );
    expect(
      redactKeyLike({
        args: [{ context: `token ${FAKE_KEY}` }],
        note: FAKE_KEY,
      }),
    ).toEqual({ args: [{ context: "token [redacted]" }], note: "[redacted]" });
  });

  it("redacts the key characters before a final cut mark", () => {
    expect(redactKeyLike(`report text ${FAKE_KEY.slice(0, 5)}...`)).toBe(
      "report text [redacted]...",
    );
    expect(
      redactKeyLike({ details: [`token ${FAKE_KEY.slice(0, 17)}...`] }),
    ).toEqual({ details: ["token [redacted]..."] });
    expect(redactKeyLike(`wait... then ${FAKE_KEY.slice(0, 5)}`)).toBe(
      `wait... then ${FAKE_KEY.slice(0, 5)}`,
    );
  });

  it("keeps short values unchanged", () => {
    expect(
      redactKeyLike({
        enabled: true,
        price: 42,
        symbol: "Crypto.BTC/USD",
        tool: "convert_date_to_timestamp",
      }),
    ).toEqual({
      enabled: true,
      price: 42,
      symbol: "Crypto.BTC/USD",
      tool: "convert_date_to_timestamp",
    });
  });
});
