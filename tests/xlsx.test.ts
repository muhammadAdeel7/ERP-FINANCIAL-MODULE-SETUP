/** Reading what Excel really writes: shared text, dates as numbers, percentages, long numbers, gaps. */
import { expect, it } from "vitest";
import { kindDef } from "@/domain/upload/catalog";
import { templateFile } from "@/domain/upload/template";
import { readRowsFile } from "@/lib/read-file";
import { readTable } from "@/lib/read-table";
import { readWorkbook, zip } from "@/lib/xlsx";

const book = (sheet: string, o: { pr?: string; sheets?: string; more?: Record<string, string> } = {}) => zip({
  "xl/workbook.xml": `<workbook xmlns:r="x"><workbookPr ${o.pr ?? ""}/><sheets>${o.sheets ?? '<sheet name="Data &amp; more" sheetId="1" r:id="rId1"/>'}</sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
  "xl/sharedStrings.xml": '<sst><si><t>Name</t></si><si><r><t>Ali</t></r><r><t xml:space="preserve"> &amp; Sons, "Ltd"</t></r><rPh sb="0" eb="1"><t>zzz</t></rPh></si><si/></sst>',
  "xl/styles.xml": '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd\\-mmm\\-yy"/><numFmt numFmtId="165" formatCode="[Red]#,##0.00&quot; day&quot;"/><numFmt numFmtId="166" formatCode="00000"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="166"/><xf numFmtId="9"/></cellXfs></styleSheet>',
  "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${sheet}</sheetData></worksheet>`, ...o.more,
});

it("shows cells as the person sees them", async () => {
  const w = await readWorkbook(book(`<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>Date</t></is></c></row>
    <row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3" s="1"><v>46387</v></c><c r="C3" s="2"><v>46387.75</v></c><c r="D3" s="3"><v>0.30000000000000004</v></c><c r="E3" s="4"><v>42</v></c><c r="F3" s="5"><v>7.0000000000000007E-2</v></c><c r="G3"><v>3277876123456</v></c><c r="H3" t="b"><v>1</v></c><c r="I3" t="str"><f>A1</f><v>x &lt; y</v></c><c r="AB3"><v>-1.5E-7</v></c></row><row r="4"><c r="A4" s="1"/></row>`));
  expect(w).toMatchObject({ sheet: "Data & more", sheets: 1 }); expect(w!.rows).toHaveLength(3); expect(w!.rows[1]).toEqual([]);
  expect(w!.rows[2].slice(0, 9)).toEqual(['Ali & Sons, "Ltd"', "2026-12-31", "2026-12-31", "0.3", "00042", "7%", "3277876123456", "TRUE", "x < y"]); expect(w!.rows[2][27]).toBe("-0.00000015");
});
it("keeps Excel's row numbers, skips hidden and empty sheets, and knows the 1904 calendar", async () => {
  const two = '<sheet name="Old" state="hidden" r:id="rId1"/><sheet name="Blank" r:id="rId3"/><sheet name="Use" r:id="rId2"/>';
  const r = await readRowsFile(new Blob([book('<row r="1"><c r="A1"><v>9</v></c></row>', { sheets: two, pr: 'date1904="1"', more: { "xl/worksheets/sheet2.xml": '<x:worksheet><x:sheetData><x:row r="2"><x:c r="A2" t="inlineStr"><x:is><x:t>When; or not</x:t></x:is></x:c><x:c r="B2"><x:v>1</x:v></x:c></x:row><x:row r="5"><x:c r="A5" s="1"><x:v>44925</x:v></x:c></x:row></x:sheetData></x:worksheet>' } })])); if ("error" in r) throw new Error(r.error);
  expect(r.sheet).toBe("Use"); expect(readTable(r.text)).toEqual({ head: ["When; or not", "1"], rows: [{ n: 5, c: ["2026-12-31"] }] });
});
it("says what is wrong with other files", async () => {
  const say = async (...b: number[]) => { const r = await readRowsFile(new Blob([new Uint8Array(b)])); return "error" in r ? r.error : ""; };
  expect(await say(0xd0, 0xcf, 0x11)).toMatch(/old .xls form or has a password/); expect(await say(0x50, 0x4b, 3, 4)).toMatch(/could not be read/); expect(await say(0x25, 0x50, 0x44)).toMatch(/PDF/);
  expect(await readRowsFile(new Blob([zip({ "word/document.xml": "<a/>" })]))).toHaveProperty("error"); expect(await readRowsFile(new Blob([book("")]))).toEqual({ error: "This workbook is empty." }); expect(await readRowsFile(new Blob(["a,b\n1,2"]))).toEqual({ text: "a,b\n1,2" });
});
it("the journal template has a real date, numbers and codes kept as text", async () => {
  const w = await readWorkbook(templateFile(kindDef("journals")!)); expect(w!.sheets).toBe(2); expect(w!.rows[1].slice(0, 5)).toEqual(["EXAMPLE", "2026-12-31", "December electricity", "6110", "50000"]); expect(w!.rows).toHaveLength(3);
});
