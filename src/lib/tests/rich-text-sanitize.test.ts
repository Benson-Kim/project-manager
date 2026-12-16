import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { htmlToPlainText, legacyFontSizeToPt, sanitizeRichText } from "../rich-text/sanitize";
import { isEmptyRichText } from "../rich-text/schema";
import { stripRepeatedly } from "../rich-text/strip-tags";

const ALLOWED_TAGS = new Set([
  "p",
  "br",
  "strong",
  "em",
  "u",
  "s",
  "ul",
  "ol",
  "li",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "a",
  "img",
  "span",
  "mark",
  "hr",
]);
const ALLOWED_ATTRIBUTES = new Set([
  "href",
  "rel",
  "src",
  "alt",
  "style",
  "colspan",
  "rowspan",
  "data-color",
  "data-shade",
  "data-indent",
  "data-page-break",
  "start",
  "type",
]);

/** Every tag and attribute in sanitised output is on the ADR-0025 / ADR-0041 allow-list. */
function expectOnlyAllowedMarkup(html: string) {
  for (const [, tag, attributes] of html.matchAll(/<\/?([a-z0-9]+)([^>]*)>/gi)) {
    expect(ALLOWED_TAGS, `tag <${tag}> in ${html}`).toContain(tag.toLowerCase());
    for (const [, name] of attributes.matchAll(/\s([a-z-]+)=/gi)) {
      expect(ALLOWED_ATTRIBUTES, `attribute ${name} in ${html}`).toContain(name.toLowerCase());
    }
  }
}

/**
 * XSS corpus: OWASP XSS Filter Evasion Cheat Sheet vectors that apply to an
 * HTML allow-list (scripts, event handlers, URL schemes and their encodings,
 * CSS, embedded documents, mutation-XSS shapes), plus style injection into
 * the properties we keep.
 */
const XSS_VECTORS = [
  "<script>alert('XSS')</script>",
  "<SCRIPT SRC=http://xss.rocks/xss.js></SCRIPT>",
  '<SCRIPT/XSS SRC="http://xss.rocks/xss.js"></SCRIPT>',
  '<<SCRIPT>alert("XSS");//\\<</SCRIPT>',
  "<SCRIPT SRC=http://xss.rocks/xss.js?< B >",
  '</TITLE><SCRIPT>alert("XSS");</SCRIPT>',
  "<IMG SRC=\"javascript:alert('XSS');\">",
  "<IMG SRC=JaVaScRiPt:alert('XSS')>",
  '<IMG """><SCRIPT>alert("XSS")</SCRIPT>">',
  "<IMG SRC=# onmouseover=\"alert('xxs')\">",
  '<IMG SRC=/ onerror="alert(String.fromCharCode(88,83,83))"></img>',
  '<img src=x onerror="&#0000106&#0000097&#0000118&#0000097&#0000115&#0000099&#0000114&#0000105&#0000112&#0000116&#0000058&#0000097&#0000108&#0000101&#0000114&#0000116&#0000040&#0000039&#0000088&#0000083&#0000083&#0000039&#0000041">',
  '<a onmouseover="alert(document.cookie)">xxs link</a>',
  "<a href=\"javascript:alert('XSS')\">click</a>",
  "<a href=\"JaVaScRiPt:alert('XSS')\">click</a>",
  "<a href=\"jav&#x09;ascript:alert('XSS');\">tab</a>",
  "<a href=\"jav&#x0A;ascript:alert('XSS');\">newline</a>",
  "<a href=\" &#14;  javascript:alert('XSS');\">control</a>",
  '<a href="&#106;&#97;&#118;&#97;&#115;&#99;&#114;&#105;&#112;&#116;&#58;alert(1)">decimal</a>',
  '<a href="&#x6A;&#x61;&#x76;&#x61;&#x73;&#x63;&#x72;&#x69;&#x70;&#x74;:alert(1)">hex</a>',
  '<a href="vbscript:msgbox(1)">vb</a>',
  '<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">data</a>',
  '<a href="//evil.example/x">protocol-relative</a>',
  '<a href="https://ok.example" target="_blank" onclick="alert(1)">ok</a>',
  "<BODY ONLOAD=alert('XSS')>",
  "<BODY BACKGROUND=\"javascript:alert('XSS')\">",
  "<svg/onload=alert('XSS')>",
  "<svg><script>alert(1)</script></svg>",
  "<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>",
  "<STYLE>@import'http://xss.rocks/xss.css';</STYLE>",
  "<STYLE>li {list-style-image: url(\"javascript:alert('XSS')\");}</STYLE><UL><LI>XSS</br>",
  "<DIV STYLE=\"background-image: url(javascript:alert('XSS'))\">bg</DIV>",
  "<DIV STYLE=\"width: expression(alert('XSS'));\">expr</DIV>",
  '<span style="font-family: expression(alert(1))">x</span>',
  '<span style="font-family: x; background:url(javascript:alert(1))">x</span>',
  '<span style="font-family: a\';}body{background:url(//evil)}">x</span>',
  '<span style="font-size: 12pt; position: fixed; top: 0">x</span>',
  '<p style="text-align: center; behavior: url(x.htc)">x</p>',
  '<META HTTP-EQUIV="refresh" CONTENT="0;url=javascript:alert(\'XSS\');">',
  "<IFRAME SRC=\"javascript:alert('XSS');\"></IFRAME>",
  "<iframe src=http://xss.rocks/scriptlet.html <",
  "<TABLE BACKGROUND=\"javascript:alert('XSS')\"><TR><TD BACKGROUND=\"javascript:alert('XSS')\">c</TD></TR></TABLE>",
  '<OBJECT TYPE="text/x-scriptlet" DATA="http://xss.rocks/scriptlet.html"></OBJECT>',
  '<EMBED SRC="data:image/svg+xml;base64,PHN2Zz48c2NyaXB0PmFsZXJ0KDEpPC9zY3JpcHQ+PC9zdmc+">',
  '<INPUT TYPE="IMAGE" SRC="javascript:alert(\'XSS\');">',
  '<form action="javascript:alert(1)"><button>go</button></form>',
  "<!--[if gte IE 4]><SCRIPT>alert('XSS');</SCRIPT><![endif]-->",
  '<p title="</p><img src=x onerror=alert(1)>">t</p>',
  '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>',
  "<template><img src=x onerror=alert(1)></template>",
  '<base href="javascript:alert(1)//">',
  '<link rel="stylesheet" href="http://evil.example/x.css">',
  '<td colspan="2 onmouseover=alert(1)">c</td>',
  // ADR-0041 attributes: only names from the vocabulary survive, never a CSS value.
  '<span data-color="red;background:url(javascript:alert(1))">x</span>',
  '<span data-color="url(javascript:alert(1))" style="color:expression(alert(1))">x</span>',
  '<mark data-color="yellow" style="background:url(//evil)" onclick="alert(1)">x</mark>',
  '<mark data-color="#ff0;behavior:url(x.htc)">x</mark>',
  '<td data-shade="javascript:alert(1)" style="background:url(x)">c</td>',
  '<p data-indent="1;position:fixed" style="margin-left:-9999px">x</p>',
  '<ol start="1 onmouseover=alert(1)" type="a&quot; onclick=&quot;alert(1)" style="list-style-image:url(javascript:alert(1))"><li>x</li></ol>',
  '<ol style="list-style-type:url(javascript:alert(1))"><li>x</li></ol>',
  '<hr data-page-break="javascript:alert(1)" style="background:url(x)" onclick="alert(1)">',
];

describe("sanitizeRichText — XSS corpus", () => {
  it.each(XSS_VECTORS)("neutralises %s", (vector) => {
    const clean = sanitizeRichText(vector);
    expectOnlyAllowedMarkup(clean);
    expect(clean).not.toMatch(
      /<\s*(script|img|iframe|object|embed|svg|math|style|meta|form|input|base|link|body|template|noscript)/i,
    );
    expect(clean).not.toMatch(/\son[a-z]+\s*=/i);
    expect(clean).not.toMatch(/javascript:|vbscript:|data:|expression\(|url\(|behavior/i);
    expect(clean).not.toContain('href="//');
    // A fixed point: sanitising again changes nothing.
    expect(sanitizeRichText(clean)).toBe(clean);
  });

  it("keeps allowed links and forces rel, dropping target and handlers", () => {
    expect(
      sanitizeRichText('<a href="https://ok.example" target="_blank" onclick="alert(1)">ok</a>'),
    ).toBe('<a href="https://ok.example" rel="noopener noreferrer">ok</a>');
    expect(sanitizeRichText('<a href="mailto:pm@example.com" rel="opener">mail</a>')).toBe(
      '<a href="mailto:pm@example.com" rel="noopener noreferrer">mail</a>',
    );
  });

  it("turns a refused link into plain text", () => {
    expect(sanitizeRichText("<a href=\"javascript:alert('XSS')\">click</a>")).toBe(
      "<span>click</span>",
    );
    expect(sanitizeRichText('<a href="/projects/1">relative</a>')).toBe("<span>relative</span>");
    expect(sanitizeRichText("<a>no address</a>")).toBe("<span>no address</span>");
  });

  it("drops script and style text, keeps the text of other stripped wrappers", () => {
    expect(sanitizeRichText("<p>a<script>alert(1)</script>b</p>")).toBe("<p>ab</p>");
    expect(sanitizeRichText("<p>a<style>p{}</style>b</p>")).toBe("<p>ab</p>");
    // <code> is the editor's own inline-code mark, so it stays; <kbd> is not, so only its text does.
    expect(sanitizeRichText("<p><code>x</code> <kbd>y</kbd></p>")).toBe("<p><code>x</code> y</p>");
    expect(sanitizeRichText('<code class="x" onclick="alert(1)">y</code>')).toBe("<code>y</code>");
  });

  it("escapes text that looks like markup", () => {
    expect(sanitizeRichText("<p>1 &lt; 2 &amp;&amp; 3 &gt; 2</p>")).toBe(
      "<p>1 &lt; 2 &amp;&amp; 3 &gt; 2</p>",
    );
  });
});

describe("sanitizeRichText — pasted images", () => {
  it.each([
    '<img src="/api/files/1?owner=note" alt="" />',
    '<p><img src="/api/files/42?owner=daily-activity" alt="Screenshot" /></p>',
    '<img src="/api/files/999?owner=note" />',
  ])("keeps allowed image %s", (html) => {
    expect(sanitizeRichText(html)).toBe(html);
  });

  it("drops disallowed attributes from allowed images but keeps the size", () => {
    expect(
      sanitizeRichText(
        '<img src="/api/files/5?owner=note" alt="shot" onerror="alert(1)" style="width:999px" srcset="https://evil.example/x.png" width="100" height="100" class="x" />',
      ),
    ).toBe('<img src="/api/files/5?owner=note" alt="shot" width="100" height="100" />');
  });

  it.each([
    [
      '<img src="/api/files/5?owner=note" alt="" width="640" height="480" />',
      '<img src="/api/files/5?owner=note" alt="" width="640" height="480" />',
    ],
    [
      '<img src="/api/files/5?owner=note" width=" 640 " height="0480" />',
      '<img src="/api/files/5?owner=note" width="640" height="480" />',
    ],
    [
      '<img src="/api/files/5?owner=note" width="640" />',
      '<img src="/api/files/5?owner=note" width="640" />',
    ],
  ])("keeps a whole-pixel size on %s", (html, expected) => {
    expect(sanitizeRichText(html)).toBe(expected);
    expect(sanitizeRichText(sanitizeRichText(html))).toBe(expected);
  });

  it.each([
    '<img src="/api/files/5?owner=note" width="100%" height="50%" />',
    '<img src="/api/files/5?owner=note" width="640px" height="480px" />',
    '<img src="/api/files/5?owner=note" width="-640" height="-480" />',
    '<img src="/api/files/5?owner=note" width="0" height="0" />',
    '<img src="/api/files/5?owner=note" width="640.5" height="480.5" />',
    '<img src="/api/files/5?owner=note" width="40000" height="30000" />',
    '<img src="/api/files/5?owner=note" width="auto" height="auto" />',
    '<img src="/api/files/5?owner=note" style="width:640px;height:480px" />',
    '<img src="/api/files/5?owner=note" height="480" />',
    '<img src="/api/files/5?owner=note" width="expression(alert(1))" height="480" />',
  ])("drops a size that is not whole pixels on %s", (html) => {
    const clean = sanitizeRichText(html);
    expect(clean).toBe('<img src="/api/files/5?owner=note" />');
    expect(clean).not.toMatch(/style|%|px|expression/i);
  });

  it.each([
    '<img src="https://evil.example/x.png" alt="" />',
    '<img src="http://evil.example/x.png" />',
    '<img src="data:image/png;base64,iVBORw0KGgo=" />',
    '<img src="data:image/svg+xml;utf8,<svg/>" />',
    '<img src="javascript:alert(1)" />',
    '<img src="//evil.example/x.png" />',
    '<img src="x" onerror="alert(1)" />',
    '<IMG SRC="https://evil.example/x.png" />',
    '<img src="&#x6a;avascript:alert(1)" />',
    '<img src="/api/files/0?owner=note" />',
    '<img src="/api/files/01?owner=note" />',
    '<img src="/api/files/-5?owner=note" />',
    '<img src="/api/files/abc?owner=note" />',
    '<img src="/api/files/5?owner=requirement" />',
    '<img src="/api/files/5?owner=financial-document" />',
    '<img src="/api/files/5?owner=note&extra=1" />',
    '<img src="/api/files/5?owner=note#fragment" />',
    '<img src=" /api/files/5?owner=note " />',
    "<img />",
  ])("removes disallowed image %s completely", (vector) => {
    const clean = sanitizeRichText(vector);
    expect(clean).toBe("");
    expect(clean).not.toMatch(/<\s*img\b/i);
  });
});

describe("sanitizeRichText — what the toolbar makes survives", () => {
  it.each([
    "<p>plain</p>",
    "<p><strong>b</strong> <em>i</em> <u>u</u> <s>s</s></p>",
    "<h2>one</h2><h3>two</h3><h4>three</h4>",
    "<ul><li><p>a</p></li></ul><ol><li><p>b</p></li></ol>",
    "<blockquote><p>quote</p></blockquote>",
    '<p style="text-align:center">c</p><h2 style="text-align:right">r</h2>',
    '<p><span style="font-family:Cambria;font-size:14pt">styled</span></p>',
    '<p><span style="font-family:&quot;Times New Roman&quot;">quoted</span></p>',
    '<p><span style="text-decoration:underline line-through">deco</span></p>',
    '<table><tbody><tr><th colspan="2">h</th></tr><tr><td rowspan="2">a</td><td>b</td></tr></tbody></table>',
    '<p>line<br />break <a href="https://example.com" rel="noopener noreferrer">link</a></p>',
  ])("keeps %s", (html) => {
    expect(sanitizeRichText(html)).toBe(html);
  });

  it("normalises Tiptap's table output", () => {
    const tiptap =
      '<table style="min-width: 75px"><colgroup><col style="min-width: 25px"></colgroup>' +
      '<tbody><tr><th colspan="1" rowspan="1"><p>H</p></th></tr>' +
      '<tr><td colspan="1" rowspan="1" colwidth="100"><p>C</p></td></tr></tbody></table>';
    expect(sanitizeRichText(tiptap)).toBe(
      "<table><tbody><tr><th><p>H</p></th></tr><tr><td><p>C</p></td></tr></tbody></table>",
    );
  });

  it("drops style properties and values the toolbar never makes", () => {
    expect(
      sanitizeRichText('<span style="color:red;font-size:12pt;font-family:Arial(1)">x</span>'),
    ).toBe('<span style="font-size:12pt" data-color="red">x</span>');
    expect(sanitizeRichText('<span style="background:url(x);color:#000">x</span>')).toBe(
      "<span>x</span>",
    );
    expect(sanitizeRichText('<p style="text-align:middle">x</p>')).toBe("<p>x</p>");
    expect(sanitizeRichText('<td colspan="99">x</td>')).toBe("<td>x</td>");
  });

  it("maps other headings and synonyms onto the editor's tags", () => {
    expect(sanitizeRichText("<h1>a</h1><h5>b</h5><h6>c</h6>")).toBe(
      "<h2>a</h2><h5>b</h5><h6>c</h6>",
    );
    expect(sanitizeRichText("<b>a</b><i>b</i><strike>c</strike><del>d</del>")).toBe(
      "<strong>a</strong><em>b</em><s>c</s><s>d</s>",
    );
  });
});

describe("sanitizeRichText — checklists", () => {
  const list =
    '<ul data-type="checklist"><li data-checked="true"><p>done</p></li>' +
    '<li data-checked="false"><p>to do</p></li></ul>';

  it("keeps a checklist and what each item is ticked as", () => {
    expect(sanitizeRichText(list)).toBe(list);
  });

  it("is a fixed point, so saving and rendering never add to it", () => {
    expect(sanitizeRichText(sanitizeRichText(list))).toBe(list);
  });

  it("drops a tick that is not one of the two values, and one outside a checklist", () => {
    expect(sanitizeRichText('<ul data-type="checklist"><li data-checked="yes">x</li></ul>')).toBe(
      '<ul data-type="checklist"><li>x</li></ul>',
    );
    expect(sanitizeRichText('<ul data-type="shopping"><li data-checked="true">x</li></ul>')).toBe(
      '<ul><li data-checked="true">x</li></ul>',
    );
  });

  it("keeps the editor's box out of the stored markup", () => {
    const cleaned = sanitizeRichText(
      '<ul data-type="checklist"><li data-checked="true">' +
        '<span data-checkbox="" role="checkbox" aria-checked="true"></span>' +
        '<div data-checklist-content=""><p>done</p></div></li></ul>',
    );
    expect(cleaned).not.toContain("data-checkbox");
    expect(cleaned).not.toContain("data-checklist-content");
    expect(cleaned).not.toContain("aria-checked");
    expect(cleaned).toContain('<li data-checked="true">');
    expect(cleaned).toContain("done");
  });

  it("reads as its lines in plain text", () => {
    expect(htmlToPlainText(list)).toBe("done\nto do");
  });

  it("is not an empty document", () => {
    expect(isEmptyRichText(list)).toBe(false);
  });
});

describe("sanitizeRichText — ADR-0041 formats", () => {
  it.each([
    '<p><span data-color="red">red</span> <mark data-color="yellow">marked</mark></p>',
    '<p><span style="font-size:14pt" data-color="blue">both</span></p>',
    '<p data-indent="2">indented</p><h3 style="text-align:center" data-indent="1">h</h3>',
    "<h5>five</h5><h6>six</h6>",
    '<ol start="3" type="a" style="list-style-type:lower-alpha"><li><p>c</p></li></ol>',
    '<ol type="I" style="list-style-type:upper-roman"><li><p>one</p></li></ol>',
    '<table><tbody><tr><th data-shade="gray">h</th><td data-shade="blue">c</td></tr></tbody></table>',
    '<p>a</p><hr /><p>b</p><hr data-page-break="true" /><p>c</p>',
  ])("keeps %s", (html) => {
    expect(sanitizeRichText(html)).toBe(html);
  });

  it("drops colour, shade and indent values outside the vocabulary", () => {
    expect(sanitizeRichText('<span data-color="teal-ish">x</span>')).toBe("<span>x</span>");
    expect(sanitizeRichText('<mark data-color="none">x</mark>')).toBe("<mark>x</mark>");
    expect(sanitizeRichText('<td data-shade="#000">c</td>')).toBe("<td>c</td>");
    expect(sanitizeRichText('<p data-indent="9">x</p>')).toBe("<p>x</p>");
    expect(sanitizeRichText('<p data-indent="0">x</p>')).toBe("<p>x</p>");
  });

  it("maps a CSS colour on a shade or a highlight to the nearest name", () => {
    expect(sanitizeRichText('<mark data-color="#ffff00">x</mark>')).toBe(
      '<mark data-color="yellow">x</mark>',
    );
    expect(sanitizeRichText('<td data-shade="rgb(0, 112, 192)">c</td>')).toBe(
      '<td data-shade="blue">c</td>',
    );
  });

  it("keeps numbering only for a known type and a start of 2..9999", () => {
    expect(sanitizeRichText('<ol type="1" start="1"><li>x</li></ol>')).toBe("<ol><li>x</li></ol>");
    expect(sanitizeRichText('<ol type="disc" start="10000"><li>x</li></ol>')).toBe(
      "<ol><li>x</li></ol>",
    );
    expect(sanitizeRichText('<ol type="i"><li>x</li></ol>')).toBe(
      '<ol type="i" style="list-style-type:lower-roman"><li>x</li></ol>',
    );
  });

  // Plain numbering now nests as 1.1 on its own, so the old outline style is
  // saved as plain numbering and renders the same.
  it("saves the old 1.1 outline style as plain numbering", () => {
    expect(
      sanitizeRichText('<ol type="1.1" data-numbering="legal"><li>x<ol><li>y</li></ol></li></ol>'),
    ).toBe("<ol><li>x<ol><li>y</li></ol></li></ol>");
  });

  it.each([
    'data-page-break="false"',
    'data-page-break=""',
    "data-page-break",
    'data-page-break="TRUE"',
    'data-page-break="yes please"',
  ])("makes <hr %s> a plain line", (attribute) => {
    expect(sanitizeRichText(`<p>a</p><hr ${attribute} /><p>b</p>`)).toBe("<p>a</p><hr /><p>b</p>");
  });

  it("keeps indents on legacy divs and h1 as they become p and h2", () => {
    expect(sanitizeRichText('<div data-indent="3">x</div><h1 data-indent="1">t</h1>')).toBe(
      '<p data-indent="3">x</p><h2 data-indent="1">t</h2>',
    );
  });

  it("turns horizontal lines and page breaks into line breaks in plain text", () => {
    expect(htmlToPlainText('<p>a</p><hr /><p>b</p><hr data-page-break="true" /><h5>c</h5>')).toBe(
      "a\n\nb\n\nc",
    );
  });
});

describe("legacy Access markup", () => {
  it("converts <div> to paragraphs and decodes entities", () => {
    expect(
      sanitizeRichText(
        "<div>Clicking &quot;New Item&quot; in Finanacials takes user to parking lot items</div>",
      ),
    ).toBe('<p>Clicking "New Item" in Finanacials takes user to parking lot items</p>');
  });

  it("converts <font face size> (attributes split over CRLF) to a styled span", () => {
    expect(
      sanitizeRichText(
        '<div>T<u>his </u>field support <strong>rich </strong>text <font\r\nface="Arial Rounded MT Bold" size=5><em>editing</em></font></div>',
      ),
    ).toBe(
      '<p>T<u>his </u>field support <strong>rich </strong>text <span style="font-family:Arial Rounded MT Bold;font-size:18pt"><em>editing</em></span></p>',
    );
  });

  it("keeps a font without usable attributes as a bare span", () => {
    expect(sanitizeRichText('<font face="x;y" size="12" color="black">t</font>')).toBe(
      "<span>t</span>",
    );
  });

  it("maps a font colour to the nearest colour name", () => {
    expect(sanitizeRichText('<font color="#C00000">t</font>')).toBe(
      '<span data-color="red">t</span>',
    );
  });

  it.each([
    ["1", "8pt"],
    ["3", "12pt"],
    ["5", "18pt"],
    ["7", "36pt"],
    ["+1", "14pt"],
    ["-2", "8pt"],
    ["+9", "36pt"],
    ["0", "8pt"],
  ])("maps <font size=%s> to %s", (size, pt) => {
    expect(legacyFontSizeToPt(size)).toBe(pt);
  });

  it.each([undefined, "", "big", "12", "1.5"])("ignores <font size=%s>", (size) => {
    expect(legacyFontSizeToPt(size)).toBeNull();
  });

  /** Every HTML literal in the live seeded Access tables that hold rich text, plus a legacy font fixture. */
  function seededHtml(): string[] {
    const legacyFixtures = [
      '<div>T<u>his </u>field support <strong>rich </strong>text <font\r\nface="Arial Rounded MT Bold" size=5><em>editing</em></font></div>',
    ];
    return [
      ...["008_meeting.sql", "015_risk_issue.sql"].flatMap((file) => {
        const sql = readFileSync(`db/seed/${file}`, "utf8").replace(
          /'\s*\+\s*NCHAR\(13\)\s*\+\s*NCHAR\(10\)\s*\+\s*N'/g,
          "\r\n",
        );
        return Array.from(sql.matchAll(/N'((?:[^']|'')*)'/g), (m) =>
          m[1].replace(/''/g, "'"),
        ).filter((value) => value.includes("<"));
      }),
      ...legacyFixtures,
    ];
  }

  it("finds the seeded samples", () => {
    expect(seededHtml().length).toBeGreaterThanOrEqual(5);
  });

  const words = (text: string) => text.replace(/\s+/g, " ").trim();

  it.each(seededHtml())("converts seeded value %s without losing text", (html) => {
    const clean = sanitizeRichText(html);
    expectOnlyAllowedMarkup(clean);
    expect(clean).not.toMatch(/<\/?(div|font)\b/i);
    const text = stripRepeatedly(html, /<[^>]*>/g)
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&");
    expect(words(htmlToPlainText(html))).toBe(words(text));
  });
});

describe("htmlToPlainText", () => {
  it("puts blocks on their own lines and decodes entities", () => {
    expect(
      htmlToPlainText(
        '<h2>Title</h2><p>One &amp; <strong>two</strong> &lt;3&gt; "q"</p><ul><li><p>a</p></li><li><p>b</p></li></ul>',
      ),
    ).toBe('Title\nOne & two <3> "q"\na\nb');
  });

  it("separates table cells with tabs and rows with line breaks", () => {
    expect(
      htmlToPlainText(
        "<table><tbody><tr><th><p>A</p></th><th><p>B</p></th></tr><tr><td><p>1</p></td><td><p>2</p></td></tr></tbody></table>",
      ),
    ).toBe("A\tB\n1\t2");
  });

  it("keeps at most one blank line", () => {
    expect(htmlToPlainText("<p>a</p><p></p><p></p><p></p><p>b</p>")).toBe("a\n\nb");
  });

  it("turns <br> into a line break and strips scripts", () => {
    expect(htmlToPlainText("<p>a<br>b<script>alert(1)</script></p>")).toBe("a\nb");
  });

  it("is empty for empty documents", () => {
    expect(htmlToPlainText("<p></p>")).toBe("");
    expect(htmlToPlainText("")).toBe("");
  });

  it("drops links with embedded credentials or control characters while keeping plain text", () => {
    expect(sanitizeRichText('<p><a href="https://user:pass@evil.example/x">click</a></p>')).toBe(
      "<p><span>click</span></p>",
    );
    expect(sanitizeRichText('<p><a href="mailto:\u0007">bad</a></p>')).toBe(
      "<p><span>bad</span></p>",
    );
  });
});

describe("sanitiser cost on hostile input at the size limit", () => {
  // Every save and every page read runs these on the server. Comparing 1/5 scale vs full scale
  // verifies O(N) linear scaling cleanly even under V8 --coverage instrumentation, where an
  // O(N^2) regression jumps ~25x while linear scaling stays near ~5x.
  const N = 200_000;
  const SMALL_FACTOR = 0.2;
  const HARD_CEILING_MS = 10_000;

  const buildCases = (scale: number): Record<string, string> => {
    const n = Math.round(N * scale);
    const rep = (count: number) => Math.max(1, Math.round(count * scale));
    return {
      "nested coloured spans":
        '<span style="color:#ff0000" data-color="red">'.repeat(rep(4000)) + "x",
      "one huge style": `<span style="color:${" ".repeat(n)}">x</span>`,
      "a style of semicolons": `<span style="${"; ".repeat(Math.floor(n / 2))}color:red">x</span>`,
      "legacy fonts": '<font color="#00ff00" face="Arial" size="4">a</font>'.repeat(rep(4000)),
      "numbered lists": '<ol type="i" start="7"><li>a</li></ol>'.repeat(rep(5000)),
      "shaded cells": '<table><tr><td data-shade="#123456">a</td></tr></table>'.repeat(rep(3000)),
      "page breaks": "<hr data-page-break>".repeat(rep(10_000)),
      "drawings, many and nested":
        '<div data-drawing="[]" data-width="400" data-height="200">'.repeat(rep(4000)),
      "unclosed tags": "<hr".repeat(Math.floor(n / 3)),
      "a run of spaces before a letter": `<p>a${" ".repeat(Math.max(1, n - 20))}b</p>`,
      "a run of tabs before a letter": `<p>a${"\t".repeat(Math.max(1, n - 20))}b</p>`,
      "nesting at the schema limit, repeated": (
        "<blockquote>".repeat(100) +
        "x" +
        "</blockquote>".repeat(100)
      ).repeat(rep(80)),
    };
  };

  const smallCases = buildCases(SMALL_FACTOR);
  const fullCases = buildCases(1);

  for (const name of Object.keys(fullCases)) {
    it(`${name} sanitises and flattens in linear time within budget`, () => {
      const smallHtml = smallCases[name]!;
      const fullHtml = fullCases[name]!;

      // Warm JIT / regex compilation so first-case startup doesn't skew scaling.
      htmlToPlainText(sanitizeRichText(smallHtml.slice(0, 2048)));

      const smallStarted = performance.now();
      const smallOut = sanitizeRichText(smallHtml);
      htmlToPlainText(smallOut);
      const smallElapsed = performance.now() - smallStarted;

      const fullStarted = performance.now();
      const fullOut = sanitizeRichText(fullHtml);
      htmlToPlainText(fullOut);
      const fullElapsed = performance.now() - fullStarted;

      expect(fullElapsed).toBeLessThan(Math.max(smallElapsed * 16, 400));
      expect(fullElapsed).toBeLessThan(HARD_CEILING_MS);
      expect(sanitizeRichText(fullOut)).toBe(fullOut);
    });
  }
});

describe("drawings in text (ADR-0088)", () => {
  const mark = {
    kind: "shape",
    id: "s1",
    colour: "blue",
    width: 2,
    shape: "diamond",
    fill: "tint",
    text: "Approve?",
    x: 0.25,
    y: 0.25,
    w: 0.5,
    h: 0.5,
  };
  const drawing = (marks: unknown, inner = "", size = 'data-width="400" data-height="200"') =>
    `<div data-drawing='${JSON.stringify(marks)}' ${size}>${inner}</div>`;

  it("keeps a drawing's checked marks and size, and draws its picture from them", () => {
    const out = sanitizeRichText(drawing([mark]));
    expect(out).toMatch(
      /^<div data-drawing="\[\{&quot;kind&quot;:&quot;shape&quot;.*" data-width="400" data-height="200"><svg /,
    );
    expect(out).toContain('aria-label="Drawing: Approve?"');
    expect(out).toContain("<tspan");
    expect(out.endsWith("</svg></div>")).toBe(true);
    expect(sanitizeRichText(out)).toBe(out);
  });

  it("never keeps the picture it was given: only one drawn from the marks", () => {
    const out = sanitizeRichText(
      drawing(
        [mark],
        "<svg><script>alert(1)</script><text>planted</text><foreignObject><p>x</p></foreignObject></svg><p>also planted</p>",
      ),
    );
    expect(out).not.toMatch(/planted|script|foreignObject|alert/);
    expect(out).toContain("Approve?");
  });

  it("drops marks that do not read, and a drawing that does not, as an empty paragraph", () => {
    const out = sanitizeRichText(drawing([mark, { kind: "shape", id: "x", onclick: "alert(1)" }]));
    expect(out).not.toContain("onclick");
    expect((out.match(/&quot;kind&quot;/g) ?? []).length).toBe(1);
    expect(sanitizeRichText(drawing("not a list" as unknown))).toBe("<p></p>");
    expect(sanitizeRichText(drawing([mark], "", 'data-width="wide" data-height="200"'))).toBe(
      "<p></p>",
    );
    expect(sanitizeRichText('<div onclick="x">words</div>')).toBe("<p>words</p>");
  });

  it("keeps a size within the bounds a drawing may have", () => {
    const out = sanitizeRichText(drawing([mark], "", 'data-width="99999" data-height="3"'));
    expect(out).toContain('data-width="1600" data-height="60"');
  });

  it("gives search the words in a drawing", () => {
    expect(htmlToPlainText(`<p>Before</p>${drawing([mark])}<p>After</p>`)).toBe(
      "Before\nApprove?\nAfter",
    );
  });
});
