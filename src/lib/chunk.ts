export type TextChunk = {
  content: string;
  pageFrom: number;
  pageTo: number;
  index: number;
};

const TARGET = 1200; // chars — safely under the embedding model's 512-token limit
const OVERLAP = 150;

function splitIntoSentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+/).filter((s) => s.trim().length > 0);
}

function splitPage(text: string): string[] {
  const parts: string[] = [];
  let current = "";

  for (const sentence of splitIntoSentences(text)) {
    if (current && current.length + sentence.length + 1 > TARGET) {
      parts.push(current);
      // keep a sentence-tail overlap for context continuity
      current = current.slice(Math.max(0, current.length - OVERLAP)) + " " + sentence;
    } else {
      current = current ? current + " " + sentence : sentence;
    }
    // hard-split pathological sentences (tables, references dumps)
    while (current.length > TARGET * 1.5) {
      parts.push(current.slice(0, TARGET));
      current = current.slice(TARGET - OVERLAP);
    }
  }

  if (current.trim().length > 0) parts.push(current.trim());
  return parts;
}

// Chunks never cross page boundaries so page attribution is exact.
export function chunkPages(pages: string[]): TextChunk[] {
  const chunks: TextChunk[] = [];

  pages.forEach((pageText, i) => {
    const pageNo = i + 1;
    if (pageText.length < 40) return; // skip blank / decorative pages
    for (const part of splitPage(pageText)) {
      if (part.trim().length < 40) continue;
      chunks.push({
        content: part.trim(),
        pageFrom: pageNo,
        pageTo: pageNo,
        index: chunks.length,
      });
    }
  });

  return chunks;
}
