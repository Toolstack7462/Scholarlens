import { describe, expect, it } from "vitest";
import { extractSupport, citedSources, type Source } from "@/lib/rag";

function makeSource(ref: string): Source {
  return {
    ref,
    documentId: `doc-${ref}`,
    filename: `${ref}.pdf`,
    pageFrom: 1,
    pageTo: 1,
    snippet: "text",
    similarity: 0.9,
  };
}

describe("extractSupport", () => {
  it("parses a trailing SUPPORT line and strips it from the content", () => {
    const { content, support } = extractSupport("The answer [S1].\n\nSUPPORT: full");
    expect(support).toBe("full");
    expect(content).toBe("The answer [S1].");
  });

  it("is case-insensitive and tolerates trailing punctuation", () => {
    expect(extractSupport("Answer.\nsupport: Partial.").support).toBe("partial");
  });

  it("tolerates markdown bold around the marker", () => {
    expect(extractSupport("Answer.\n**SUPPORT: full**").support).toBe("full");
    expect(extractSupport("Answer.\n**SUPPORT: none.**").support).toBe("none");
  });

  it("returns unknown when the model omitted the line", () => {
    const { content, support } = extractSupport("Just an answer with no marker.");
    expect(support).toBe("unknown");
    expect(content).toBe("Just an answer with no marker.");
  });

  it("does not treat SUPPORT mentioned mid-text as the marker", () => {
    const text = "SUPPORT: none is what the tool prints.\nActual answer here.";
    expect(extractSupport(text).support).toBe("unknown");
  });
});

describe("citedSources", () => {
  const sources = ["S1", "S2", "S3", "S4"].map(makeSource);

  it("keeps only sources actually cited in the answer", () => {
    const cited = citedSources("Claim one [S1]. Claim two [S3].", sources);
    expect(cited.map((s) => s.ref)).toEqual(["S1", "S3"]);
  });

  it("returns no citations when the answer cites nothing (no misleading fallback)", () => {
    expect(citedSources("An answer without markers.", sources)).toEqual([]);
  });
});
