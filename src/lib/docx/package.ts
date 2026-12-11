import { buildZip, type ZipEntry } from "./zip";
import { escapeXml, xmlPart } from "./xml";

/**
 * The OpenXML package a `.docx` file is: the content types, the two relationship parts, the
 * styles, a header, a footer and the document itself. Every archive path below is a constant, as
 * the format requires them to be; nothing a person typed ever names a part.
 *
 * The page is A4 with one-inch margins, which is what the governance templates use.
 */

const A4_WIDTH = 11906;
const A4_HEIGHT = 16838;
const MARGIN = 1440;

const CONTENT_TYPES = `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;

const ROOT_RELS = `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`;

const DOCUMENT_RELS = `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/><Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/></Relationships>`;

const W_NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

function headingStyle(id: string, name: string, size: number, outline: number): string {
  return `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:outlineLvl w:val="${outline}"/><w:spacing w:before="240" w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/><w:color w:val="1F3864"/></w:rPr></w:style>`;
}

const STYLES = `<w:styles ${W_NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="44"/><w:szCs w:val="44"/><w:color w:val="1F3864"/></w:rPr></w:style>${headingStyle("Heading1", "heading 1", 32, 0)}${headingStyle("Heading2", "heading 2", 26, 1)}${headingStyle("Heading3", "heading 3", 24, 2)}<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:i/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="720"/><w:contextualSpacing/></w:pPr></w:style><w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>`;

/**
 * Word refreshes every field when the file is opened, so a contents list's page numbers are the
 * ones of the document as it lays out on that machine, not the ones it was written with.
 */
const SETTINGS = `<w:settings ${W_NS}><w:updateFields w:val="true"/></w:settings>`;

const NUMBERING = `<w:numbering ${W_NS}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="&#8226;"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr><w:rPr><w:rFonts w:ascii="Symbol" w:hAnsi="Symbol" w:hint="default"/></w:rPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;

/** What a built document needs beside its body. */
export interface DocxDocument {
  /** The document body: paragraphs and tables already rendered by `ooxml.ts`. */
  body: string;
  /** The line that runs across the top of every page. */
  headerText: string;
  /** The line that runs across the foot of every page, beside the page number. */
  footerText: string;
  /** The document's title, as the file's own properties record it. */
  title: string;
  /** Who authored it, as the file's own properties record it. */
  author: string;
}

function headerPart(text: string): string {
  return `<w:hdr ${W_NS}><w:p><w:pPr><w:spacing w:after="0"/><w:rPr><w:sz w:val="18"/><w:color w:val="595959"/></w:rPr></w:pPr><w:r><w:rPr><w:sz w:val="18"/><w:color w:val="595959"/></w:rPr><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p></w:hdr>`;
}

function footerPart(text: string): string {
  const label = text ? `${escapeXml(text)} — ` : "";
  return `<w:ftr ${W_NS}><w:p><w:pPr><w:spacing w:after="0"/><w:rPr><w:sz w:val="18"/><w:color w:val="595959"/></w:rPr></w:pPr><w:r><w:rPr><w:sz w:val="18"/><w:color w:val="595959"/></w:rPr><w:t xml:space="preserve">${label}Page </w:t></w:r><w:fldSimple w:instr="PAGE"><w:r><w:rPr><w:sz w:val="18"/><w:color w:val="595959"/></w:rPr><w:t>1</w:t></w:r></w:fldSimple></w:p></w:ftr>`;
}

function coreProps(doc: DocxDocument): string {
  return `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${escapeXml(doc.title)}</dc:title><dc:creator>${escapeXml(doc.author)}</dc:creator><cp:lastModifiedBy>${escapeXml(doc.author)}</cp:lastModifiedBy></cp:coreProperties>`;
}

const APP_PROPS = `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Modulus</Application></Properties>`;

function documentPart(doc: DocxDocument): string {
  const sectPr =
    `<w:sectPr><w:headerReference w:type="default" r:id="rId3"/>` +
    `<w:footerReference w:type="default" r:id="rId4"/>` +
    `<w:pgSz w:w="${A4_WIDTH}" w:h="${A4_HEIGHT}"/>` +
    `<w:pgMar w:top="${MARGIN}" w:right="${MARGIN}" w:bottom="${MARGIN}" w:left="${MARGIN}" w:header="708" w:footer="708" w:gutter="0"/>` +
    `<w:cols w:space="708"/><w:docGrid w:linePitch="360"/></w:sectPr>`;
  return `<w:document ${W_NS}><w:body>${doc.body}${sectPr}</w:body></w:document>`;
}

/** Build the `.docx` file for one document. */
export function buildDocx(doc: DocxDocument): Buffer {
  const entries: ZipEntry[] = [
    // The content types part is read first by every reader, so it is written first.
    { path: "[Content_Types].xml", data: xmlPart(CONTENT_TYPES) },
    { path: "_rels/.rels", data: xmlPart(ROOT_RELS) },
    { path: "docProps/core.xml", data: xmlPart(coreProps(doc)) },
    { path: "docProps/app.xml", data: xmlPart(APP_PROPS) },
    { path: "word/_rels/document.xml.rels", data: xmlPart(DOCUMENT_RELS) },
    { path: "word/styles.xml", data: xmlPart(STYLES) },
    { path: "word/settings.xml", data: xmlPart(SETTINGS) },
    { path: "word/numbering.xml", data: xmlPart(NUMBERING) },
    { path: "word/header1.xml", data: xmlPart(headerPart(doc.headerText)) },
    { path: "word/footer1.xml", data: xmlPart(footerPart(doc.footerText)) },
    { path: "word/document.xml", data: xmlPart(documentPart(doc)) },
  ];
  return buildZip(entries);
}
