// Builds a small text PDF (Helvetica, one line of text per row) so specs need no binary fixture.

/** A PDF with `pages` pages of `lines` text lines each: "Line <n> of page <p>. …". */
export function textPdf(pages: number, lines = 20): Buffer {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body) - 1 + 1; // 1-based object number
  const catalog = add("");
  const pageTree = add("");
  const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const kids: number[] = [];
  for (let p = 1; p <= pages; p += 1) {
    const rows = [`BT /F1 20 Tf 72 760 Td (Chapter ${p}) Tj ET`];
    // A blue box with a caption below the text: something to annotate as a region.
    rows.push(
      "0.2 0.4 0.8 rg 72 200 200 100 re f 0 0 0 rg",
      "BT /F1 12 Tf 72 182 Td (Figure " + p + ". A blue box.) Tj ET",
    );
    for (let i = 1; i <= lines; i += 1) {
      rows.push(`BT /F1 12 Tf 72 ${730 - i * 20} Td (Line ${i} of page ${p}. Attention replaces recurrence.) Tj ET`);
    }
    const stream = rows.join("\n");
    const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    kids.push(
      add(
        `<< /Type /Page /Parent ${pageTree} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`,
      ),
    );
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pageTree} 0 R >>`;
  objects[pageTree - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;

  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
