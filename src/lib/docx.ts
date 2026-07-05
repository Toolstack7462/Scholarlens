import mammoth from "mammoth";
import { splitTextIntoPseudoPages } from "@/lib/manuscript";

// Extracts DOCX text as pseudo-pages so it flows through the same
// chunk -> embed -> pgvector pipeline as PDFs. Page numbers are approximate.
export async function extractDocxPages(buffer: ArrayBuffer): Promise<string[]> {
  const { value } = await mammoth.extractRawText({
    buffer: Buffer.from(buffer),
  });
  return splitTextIntoPseudoPages(value ?? "");
}
