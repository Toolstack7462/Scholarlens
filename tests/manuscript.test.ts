import { describe, expect, it } from "vitest";
import {
  blockingClaims,
  complianceScore,
  countWords,
  splitTextIntoPseudoPages,
  type SectionEvidence,
} from "@/lib/manuscript";

describe("countWords", () => {
  it("counts whitespace-separated words", () => {
    expect(countWords("one two  three\nfour")).toBe(4);
    expect(countWords("   ")).toBe(0);
    expect(countWords("")).toBe(0);
  });
});

describe("blockingClaims", () => {
  const evidence = (labels: string[]): SectionEvidence => ({
    claims: labels.map((label, i) => ({
      claim: `claim ${i}`,
      label: label as SectionEvidence["claims"][number]["label"],
    })),
    sources: [],
  });

  it("collects only claims with blocking labels", () => {
    const result = blockingClaims([
      { title: "Intro", evidence: evidence(["supported_thesis", "needs_citation"]) },
      { title: "Methods", evidence: evidence(["supported_reference"]) },
      { title: "Results", evidence: evidence(["needs_confirmation", "revise"]) },
    ]);
    expect(result).toHaveLength(3);
    expect(result.map((r) => r.section)).toEqual(["Intro", "Results", "Results"]);
  });

  it("tolerates sections without evidence", () => {
    expect(blockingClaims([{ title: "X", evidence: null }])).toEqual([]);
  });
});

describe("complianceScore", () => {
  it("scores met=100, missing=0, unclear=50", () => {
    expect(
      complianceScore([
        { requirement: "a", status: "met", detail: "" },
        { requirement: "b", status: "met", detail: "" },
      ]).score
    ).toBe(100);
    expect(
      complianceScore([{ requirement: "a", status: "missing", detail: "" }]).score
    ).toBe(0);
    expect(
      complianceScore([
        { requirement: "a", status: "met", detail: "" },
        { requirement: "b", status: "unclear", detail: "" },
      ]).score
    ).toBe(75);
  });

  it("returns 0 for an empty list", () => {
    expect(complianceScore([]).score).toBe(0);
  });
});

describe("splitTextIntoPseudoPages", () => {
  it("splits at paragraph boundaries near the target size", () => {
    const paragraph = "A paragraph of some reasonable length. ".repeat(20).trim(); // ~800 chars
    const text = Array(10).fill(paragraph).join("\n\n"); // ~8000 chars
    const pages = splitTextIntoPseudoPages(text, 2800);
    expect(pages.length).toBeGreaterThan(1);
    for (const page of pages) {
      expect(page.length).toBeLessThanOrEqual(2800 * 1.6 + 1);
    }
    // No content lost.
    expect(pages.join(" ").replace(/\s+/g, " ")).toContain("A paragraph of some reasonable length.");
  });

  it("handles a single giant paragraph via hard splits", () => {
    const pages = splitTextIntoPseudoPages("x".repeat(10_000), 2800);
    expect(pages.length).toBeGreaterThan(1);
  });

  it("returns empty for empty input", () => {
    expect(splitTextIntoPseudoPages("")).toEqual([]);
  });
});
