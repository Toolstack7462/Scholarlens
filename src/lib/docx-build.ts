import { HeadingLevel, Paragraph, TextRun } from "docx";

// Minimal markdown -> docx: headings, bullets, bold. Shared by the answer
// export route and the manuscript export route.

export function runsFrom(text: string): TextRun[] {
  const runs: TextRun[] = [];
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith("**") && part.endsWith("**")) {
      runs.push(new TextRun({ text: part.slice(2, -2), bold: true }));
    } else {
      runs.push(new TextRun({ text: part.replace(/\*([^*]+)\*/g, "$1") }));
    }
  }
  return runs;
}

export function paragraphsFrom(markdown: string): Paragraph[] {
  const paragraphs: Paragraph[] = [];
  for (const rawLine of markdown.split("\n")) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;

    const heading = line.match(/^(#{1,3})\s+(.*)$/);
    if (heading) {
      const levels = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3];
      paragraphs.push(
        new Paragraph({
          heading: levels[heading[1].length - 1],
          children: runsFrom(heading[2]),
        })
      );
      continue;
    }

    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    if (bullet) {
      paragraphs.push(
        new Paragraph({ bullet: { level: 0 }, children: runsFrom(bullet[1]) })
      );
      continue;
    }

    paragraphs.push(new Paragraph({ children: runsFrom(line), spacing: { after: 160 } }));
  }
  return paragraphs;
}
