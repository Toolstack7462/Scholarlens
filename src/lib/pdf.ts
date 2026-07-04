import { extractText, getDocumentProxy } from "unpdf";

// Returns one string per page (1-indexed by array position + 1).
export async function extractPdfPages(buffer: ArrayBuffer): Promise<string[]> {
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  const { text } = await extractText(pdf, { mergePages: false });
  return (text as string[]).map((page) =>
    page.replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim()
  );
}
