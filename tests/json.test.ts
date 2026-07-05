import { describe, expect, it } from "vitest";
import { extractJson } from "@/lib/json";

describe("extractJson", () => {
  it("parses a bare JSON object", () => {
    expect(extractJson<{ a: number }>('{"a":1}')).toEqual({ a: 1 });
  });

  it("parses a JSON array wrapped in prose and code fences", () => {
    const text = 'Here is the result:\n```json\n[{"doc":"D1","stance":"supports"}]\n```\nDone.';
    expect(extractJson<unknown[]>(text)).toEqual([{ doc: "D1", stance: "supports" }]);
  });

  it("strips <think> blocks before parsing", () => {
    const text = '<think>let me consider {"fake":true}</think>\n{"real":true}';
    expect(extractJson<{ real: boolean }>(text)).toEqual({ real: true });
  });

  it("prefers an array when it starts before an object", () => {
    expect(extractJson<unknown[]>('[{"x":1}] trailing {"y":2}')).toEqual([{ x: 1 }]);
  });

  it("returns null on unparseable input", () => {
    expect(extractJson("no json here")).toBeNull();
    expect(extractJson("{broken")).toBeNull();
  });
});
