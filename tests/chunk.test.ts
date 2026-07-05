import { describe, expect, it } from "vitest";
import { chunkPages } from "@/lib/chunk";

describe("chunkPages", () => {
  it("attributes each chunk to its exact page", () => {
    const pages = [
      "First page sentence one. First page sentence two.",
      "Second page has different content entirely for testing purposes.",
    ];
    const chunks = chunkPages(pages);
    expect(chunks.length).toBe(2);
    expect(chunks[0].pageFrom).toBe(1);
    expect(chunks[0].pageTo).toBe(1);
    expect(chunks[1].pageFrom).toBe(2);
  });

  it("skips blank and near-empty pages", () => {
    const chunks = chunkPages(["", "   ", "ok", "A real page with enough text to be worth indexing here."]);
    expect(chunks.length).toBe(1);
    expect(chunks[0].pageFrom).toBe(4);
  });

  it("splits long pages into multiple chunks under the target size", () => {
    const sentence = "This is a reasonably sized sentence used for splitting tests. ";
    const longPage = sentence.repeat(60); // ~3800 chars
    const chunks = chunkPages([longPage]);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.content.length).toBeLessThanOrEqual(1800);
      expect(chunk.pageFrom).toBe(1);
    }
  });

  it("hard-splits pathological single sentences (tables, reference dumps)", () => {
    const pathological = "word ".repeat(800).trim(); // one 4000-char "sentence"
    const chunks = chunkPages([pathological]);
    expect(chunks.length).toBeGreaterThan(1);
  });

  it("assigns sequential chunk indexes", () => {
    const pages = [
      "One decent sentence for page one, comfortably above the minimum length.",
      "Another decent sentence for page two, also comfortably above the minimum.",
    ];
    const chunks = chunkPages(pages);
    expect(chunks.map((c) => c.index)).toEqual([0, 1]);
  });
});
