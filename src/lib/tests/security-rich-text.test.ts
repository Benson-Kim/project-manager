import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import { LocalPathMark } from "@/components/ui/rich-text/extensions";
import {
  countImages,
  dropsImages,
  prefersClipboardHtml,
} from "@/components/ui/rich-text/clipboard-images";
import { activateRichTextLink } from "@/components/ui/rich-text/local-path-view";
import { openLocalTarget, registerLocalPathIpc } from "../../../electron/local-path";
import { isAllowedImageSrc, imagePixels } from "../rich-text/images";
import {
  isAllowedLinkHref,
  localPathPasteRanges,
  localPathProblem,
  parseLinkInput,
} from "../rich-text/links";
import { asRichText, richTextToPlain } from "../rich-text/plain-text";
import { htmlToPlainText, sanitizeRichText } from "../rich-text/sanitize";
import { nestingExceeds, richTextSchema, RICH_TEXT_NESTING_MAX } from "../rich-text/schema";

const SRC = "/api/files/7?owner=note";

/** The SVG a drawing's picture is made of: only ever inside a drawing. */
const DRAWING_TAGS = ["svg", "g", "image", "path", "polyline", "circle", "text", "tspan"];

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
  // A drawing (ADR-0088), and the picture drawn into it from its checked marks.
  "div",
  ...DRAWING_TAGS,
]);
const ALLOWED_ATTRIBUTES: Record<string, string[]> = {
  a: ["href", "rel", "data-local-path", "tabindex", "role"],
  img: ["src", "alt", "width", "height"],
  td: ["colspan", "rowspan", "data-shade"],
  th: ["colspan", "rowspan", "data-shade"],
  span: ["style", "data-color"],
  mark: ["data-color"],
  ol: ["start", "type", "style"],
  hr: ["data-page-break"],
  p: ["style", "data-indent"],
  h2: ["style", "data-indent"],
  h3: ["style", "data-indent"],
  h4: ["style", "data-indent"],
  h5: ["style", "data-indent"],
  h6: ["style", "data-indent"],
  div: ["data-drawing", "data-width", "data-height"],
  svg: [
    "xmlns",
    "viewBox",
    "width",
    "height",
    "role",
    "aria-label",
    "overflow",
    "font-family",
    "stroke-linecap",
    "stroke-linejoin",
    "x",
    "y",
  ],
  path: ["d", "fill", "stroke", "stroke-width", "fill-opacity", "fill-rule"],
  polyline: ["points", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-opacity"],
  circle: ["cx", "cy", "r", "fill", "stroke", "stroke-width"],
  text: [
    "x",
    "y",
    "dominant-baseline",
    "text-anchor",
    "font-size",
    "font-weight",
    "fill",
    "stroke",
    "stroke-width",
    "paint-order",
  ],
  tspan: ["x", "y"],
  g: ["transform"],
  image: ["href", "x", "y", "width", "height", "preserveAspectRatio"],
};
const VOID = new Set(["br", "hr", "img"]);

interface Tag {
  name: string;
  closing: boolean;
  attrs: Record<string, string | null>;
}

function tagsOf(markup: string): { tags: Tag[]; text: string } {
  const tags: Tag[] = [];
  const flat = markup.replaceAll(" />", ">");
  const text = flat.replace(
    /<(\/?)([a-zA-Z0-9]+)((?:\s+[^\s=>]+(?:="[^"]*")?)*)\s*>/g,
    (_m, close: string, name: string, attrs: string) => {
      const found: Record<string, string | null> = {};
      for (const a of attrs.matchAll(/\s+([^\s=>]+)(?:="([^"]*)")?/g)) found[a[1]] = a[2] ?? null;
      tags.push({ name, closing: close === "/", attrs: found });
      return "";
    },
  );
  return { tags, text };
}

function expectSafeMarkup(out: string): void {
  const { tags, text } = tagsOf(out);
  const stack: string[] = [];
  for (const tag of tags) {
    expect(ALLOWED_TAGS.has(tag.name), `tag <${tag.name}> in ${out}`).toBe(true);
    if (DRAWING_TAGS.includes(tag.name) && !tag.closing)
      expect(stack.includes("div"), `<${tag.name}> outside a drawing in ${out}`).toBe(true);
    if (tag.name === "div" && !tag.closing)
      expect("data-drawing" in tag.attrs, `a <div> that is not a drawing in ${out}`).toBe(true);
    if (!tag.closing) {
      for (const name of Object.keys(tag.attrs)) {
        expect(ALLOWED_ATTRIBUTES[tag.name]?.includes(name), `${tag.name}@${name} in ${out}`).toBe(
          true,
        );
      }
      if (tag.name === "img") expect(isAllowedImageSrc(tag.attrs.src ?? undefined), out).toBe(true);
      if (tag.name === "image")
        expect(isAllowedImageSrc(tag.attrs.href ?? undefined), out).toBe(true);
      if (tag.name === "a" && "href" in tag.attrs) {
        expect(/^(?:https?:\/\/|mailto:)/i.test(tag.attrs.href ?? ""), out).toBe(true);
        expect("data-local-path" in tag.attrs, out).toBe(false);
      }
    }
    if (!VOID.has(tag.name)) {
      if (tag.closing) expect(stack.pop(), `unbalanced ${out}`).toBe(tag.name);
      else stack.push(tag.name);
    }
  }
  expect(stack, `unclosed ${out}`).toEqual([]);
  expect(/[<>]/.test(text), `stray angle bracket in ${out}`).toBe(false);
}

function pictures(out: string): Record<string, string | null>[] {
  return tagsOf(out)
    .tags.filter((t) => t.name === "img")
    .map((t) => t.attrs);
}

describe("a picture whose attributes are hostile", () => {
  const img = (attrs: string) => sanitizeRichText(`<p><img src="${SRC}" ${attrs}></p>`);

  const smuggled = [
    'onerror="alert(1)"',
    "onload=alert(1) onclick=alert(1)",
    'srcset="https://evil.test/a 1x, https://evil.test/b 2x"',
    'sizes="100vw" srcset="x"',
    'style="position:fixed;top:0;left:0;width:100vw;height:100vh"',
    'class="x" id="y" name="z" data-x="1" data-local-path="C:\\Users"',
    'loading="lazy" decoding="async" fetchpriority="high" referrerpolicy="unsafe-url"',
    'crossorigin="use-credentials" ismap usemap="#m" longdesc="https://evil.test"',
    'xlink:href="https://evil.test" xmlns="http://www.w3.org/1999/xhtml"',
    'WIDTH="30" Width="40" width="50"',
    'width="30" width="9999"',
    "ONERROR=alert(1)",
    'on\terror="alert(1)"',
    'alt="&quot; onerror=&quot;alert(1)"',
    "alt='\"><script>alert(1)</script>'",
  ];
  for (const attrs of smuggled) {
    it(`keeps nothing but src, alt, width and height: ${attrs.slice(0, 40)}`, () => {
      const out = img(attrs);
      expectSafeMarkup(out);
      const [picture] = pictures(out);
      expect(picture).toBeDefined();
      for (const name of Object.keys(picture))
        expect(["src", "alt", "width", "height"]).toContain(name);
      expect(out.replace(/alt="[^"]*"/, "")).not.toMatch(
        /evil\.test|onerror|onload|srcset|style=|position/i,
      );
    });
  }

  it("keeps the first of a repeated attribute and never two", () => {
    const [picture] = pictures(img('width="30" width="9999" height="20" height="1"'));
    expect(picture.width).toBe("30");
    expect(picture.height).toBe("20");
  });

  const notAPixelCount = [
    "1e3",
    "0x10",
    "1_000",
    "+5",
    "5.0",
    ".5",
    "5.",
    "0",
    "00000",
    "-1",
    "4001",
    "99999",
    "９９",
    "３０",
    "٣٠",
    "30px",
    "30%",
    "30em",
    "calc(1px)",
    "1/2",
    "NaN",
    "Infinity",
    "",
    "30 30",
    "3\u200b0",
  ];
  for (const bad of notAPixelCount) {
    it(`drops width ${JSON.stringify(bad)} and the height with it`, () => {
      const [picture] = pictures(img(`width="${bad}" height="20"`));
      expect(picture).toBeDefined();
      expect(picture.width ?? null).toBeNull();
      expect(picture.height ?? null).toBeNull();
    });
  }

  it("normalises whole pixels and drops a hostile height beside a good width", () => {
    expect(pictures(img('width=" 0030 " height="0020"'))[0]).toMatchObject({
      width: "30",
      height: "20",
    });
    const [picture] = pictures(img('width="30" height="1e9"'));
    expect(picture.width).toBe("30");
    expect(picture.height ?? null).toBeNull();
    expect(imagePixels("4000")).toBe("4000");
    expect(imagePixels("4001")).toBeNull();
    expect(imagePixels(Number.POSITIVE_INFINITY)).toBeNull();
    expect(imagePixels(Number.NaN)).toBeNull();
  });
});

describe("what a picture may point at", () => {
  const accepted = ["/api/files/7?owner=note", "/api/files/123456789?owner=daily-activity"];
  const refused = [
    "https://evil.test/track.gif",
    "http://localhost:3000/api/files/7?owner=note",
    "//evil.test/a.png",
    "\\\\evil.test\\a.png",
    "/\\evil.test/a.png",
    "data:image/png;base64,iVBORw0KGgo=",
    "data:image/svg+xml,%3Csvg%20onload=alert(1)%3E",
    "javascript:alert(1)",
    "blob:https://x.test/1",
    "file:///C:/Windows/win.ini",
    " /api/files/7?owner=note",
    "/api/files/7?owner=note ",
    "/api/files/7?owner=note\n",
    "/api/files/7?owner=note\r\n",
    "/api/files/7?owner=note#frag",
    "/api/files/7?owner=note&owner=attachment",
    "/api/files/7?owner=note&x=1",
    "/api/files/7?x=1&owner=note",
    "/api/files/7?owner=NOTE",
    "/api/files/7?owner=attachment",
    "/api/files/7?owner=note%00",
    "/api/files/7/../8?owner=note",
    "/api/files/../files/7?owner=note",
    "/api/files/07?owner=note",
    "/api/files/0?owner=note",
    "/api/files/-1?owner=note",
    "/api/files/7.0?owner=note",
    "/api/files/7%2F..%2F8?owner=note",
    "/api/files/?owner=note",
    "/api/files/7?owner=",
    "/api/files/７?owner=note",
    "/api/internal/x?owner=note",
    "/API/files/7?owner=note",
    "api/files/7?owner=note",
  ];
  for (const ok of accepted) it(`accepts ${ok}`, () => expect(isAllowedImageSrc(ok)).toBe(true));
  for (const bad of refused) {
    it(`refuses ${JSON.stringify(bad)}`, () => {
      expect(isAllowedImageSrc(bad)).toBe(false);
      expect(
        sanitizeRichText(`<p><img src="${bad.replaceAll('"', "&quot;")}" width="20"></p>`),
      ).not.toContain("<img");
    });
  }

  it("refuses a missing src and a duplicated one that hides a bad value", () => {
    expect(sanitizeRichText("<img>")).toBe("");
    expect(
      sanitizeRichText('<img src="https://evil.test/a" src="/api/files/7?owner=note">'),
    ).not.toContain("evil.test");
    expect(
      sanitizeRichText('<img src="/api/files/7?owner=note" src="https://evil.test/a">'),
    ).not.toContain("evil.test");
  });
});

describe("markup that has to stay inert", () => {
  const vectors = [
    "<script>alert(1)</script>",
    "<SCRIPT SRC=//evil.test/x.js></SCRIPT>",
    "<img src=x onerror=alert(1)>",
    "<svg onload=alert(1)>",
    "<svg><script>alert(1)</script></svg>",
    "<svg><style><img src=x onerror=alert(1)></style></svg>",
    "<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>",
    "<form><math><mtext></form><form><mglyph><style></math><img src onerror=alert(1)>",
    '<noscript><p title="</noscript><img src=x onerror=alert(1)>">',
    "<template><img src=x onerror=alert(1)></template>",
    '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
    "<object data=javascript:alert(1)></object>",
    "<embed src=javascript:alert(1)>",
    "<base href=//evil.test/>",
    "<link rel=stylesheet href=//evil.test/x.css>",
    '<meta http-equiv=refresh content="0;url=//evil.test">',
    "<style>@import 'https://evil.test/x.css'; *{background:url(https://evil.test/b)}</style>",
    '<p style="background:url(https://evil.test/b);position:fixed;width:100vw">x</p>',
    '<span style="font-family:expression(alert(1));font-size:expression(alert(1))">x</span>',
    '<span style="font-family:\\75rl(https://evil.test)">x</span>',
    '<span style="font-family:a;/*;*/position:fixed">x</span>',
    "<form action=//evil.test><input name=p><button>go</button></form>",
    "<details open ontoggle=alert(1)>",
    "<video src=x onerror=alert(1)></video>",
    "<audio src=x onerror=alert(1)></audio>",
    "<marquee onstart=alert(1)>",
    "<xmp><img src=x onerror=alert(1)></xmp>",
    "<plaintext><img src=x onerror=alert(1)>",
    "<listing><img src=x onerror=alert(1)></listing>",
    "<![CDATA[<img src=x onerror=alert(1)>]]>",
    "<!--<img src=x onerror=alert(1)>-->",
    "<!--[if IE]><img src=x onerror=alert(1)><![endif]-->",
    '<?xml version="1.0"?><img src=x onerror=alert(1)>',
    '<a href="javascript:alert(1)">x</a>',
    '<a href="JaVaScRiPt:alert(1)">x</a>',
    '<a href="&#106;avascript:alert(1)">x</a>',
    '<a href="&#x6A;avascript&colon;alert(1)">x</a>',
    '<a href="jav&#x09;ascript:alert(1)">x</a>',
    '<a href="jav&NewLine;ascript:alert(1)">x</a>',
    '<a href="\u0001javascript:alert(1)">x</a>',
    '<a href=" \tjava\nscript:alert(1)">x</a>',
    '<a href="data:text/html,<script>alert(1)</script>">x</a>',
    '<a href="vbscript:msgbox(1)">x</a>',
    '<a href="file:///C:/Windows/System32/calc.exe">x</a>',
    '<a href="//evil.test">x</a>',
    '<a href="\\\\evil.test\\share">x</a>',
    '<a href="http:\\\\evil.test">x</a>',
    '<a href="https:evil.test">x</a>',
    '<a href="https://x.test" onclick="alert(1)" onmouseover=alert(1) target=_blank>x</a>',
    '<a href="https://x.test/&quot; onmouseover=&quot;alert(1)">x</a>',
    "<a href='https://x.test/\"onmouseover=\"alert(1)'>x</a>",
    '<p onclick=alert(1) style="text-align:center">x</p>',
    '<td colspan="1;position:fixed" rowspan="9999" onclick=alert(1)>x</td>',
    '<ol start="1 onclick=alert(1)" type="a" style="list-style-type:url(x)"><li>x</li></ol>',
    '<hr data-page-break="true" onclick=alert(1)>',
    '<font face="x;position:fixed" size="+2" color="red;position:fixed">x</font>',
    "<font face='a\" onclick=\"alert(1)'>x</font>",
    "<table><a><table><tr><td><a></table><a><div><a>",
    "<p><p><p></p>\u0000<img src=x onerror=alert(1)></p>",
    '<img src="/api/files/7?owner=note" onerror=alert(1)',
    '<a href="https://x.test"',
    "<<script>script>alert(1)<</script>/script>",
    "<scr<script>ipt>alert(1)</scr</script>ipt>",
    "&lt;script&gt;alert(1)&lt;/script&gt;",
    "&#60;script&#62;alert(1)&#60;/script&#62;",
    // Drawings (ADR-0088): the marks are checked, the picture never kept, the size bounded.
    `<div data-drawing='[{"kind":"text","id":"t","colour":"red","width":2,"x":0.1,"y":0.1,"text":"<img src=x onerror=alert(1)>"}]' data-width="400" data-height="200"><svg onload=alert(1)><a href="javascript:alert(1)"><text>x</text></a></svg></div>`,
    '<div data-drawing="[]" data-width="400" data-height="200" onclick="alert(1)" style="position:fixed"><img src=x onerror=alert(1)></div>',
    `<div data-drawing='[{"kind":"shape","id":"s","colour":"red\\" onload=\\"x","width":2,"shape":"rect\\" onload=\\"x","fill":"none","text":"","x":0,"y":0,"w":1,"h":1}]' data-width="400" data-height="200"></div>`,
    '<svg><path d="M0 0" onload=alert(1)></path><use href="javascript:alert(1)"></use></svg>',
    '<div data-drawing="[]" data-width="400" data-height="200"><div data-drawing="[]" data-width="1" data-height="1"><p>x',
  ];
  for (const v of vectors) {
    it(`sanitises ${JSON.stringify(v.slice(0, 60))} to allow-listed markup only`, () => {
      const out = sanitizeRichText(v);
      expectSafeMarkup(out);
      const { tags } = tagsOf(out);
      for (const tag of tags)
        for (const name of Object.keys(tag.attrs)) expect(name.startsWith("on")).toBe(false);
      const again = sanitizeRichText(out);
      expectSafeMarkup(again);
    });
  }

  it("never lets a rendered value contain a tag, attribute or scheme that the allow-list lacks (seeded fuzz)", () => {
    const fragments = [
      "<p>",
      "</p>",
      "<div>",
      "</div>",
      "<table>",
      "</table>",
      "<tr>",
      "<td colspan=2>",
      "<th>",
      '<a href="https://x.test">',
      '<a href="javascript:alert(1)">',
      '<a data-local-path="C:\\Users\\k\\f">',
      '<a data-local-path="C:\\a\\b.exe">',
      '<a data-local-path="C:\\a" href="https://x.test">',
      "</a>",
      `<img src="${SRC}" width=20 onerror=x>`,
      "<img src=x onerror=alert(1)>",
      "<script>alert(1)</script>",
      "<style>*{}</style>",
      "<svg onload=alert(1)>",
      "<math><mtext>",
      "</math>",
      "<noscript>",
      "</noscript>",
      "<template>",
      "<iframe src=x>",
      "<textarea>",
      "</textarea>",
      "<xmp>",
      "<plaintext>",
      "<!--",
      "-->",
      "<![CDATA[",
      "]]>",
      "<?php ?>",
      "<!DOCTYPE html>",
      "&lt;",
      "&amp;",
      "&#x3c;script&#x3e;",
      "&#0;",
      '<span style="font-family:a;position:fixed;color:red">',
      "</span>",
      '<font face="x;y" size="+2" color="#f00">',
      "</font>",
      "<b>",
      "</b>",
      "<ol type=a start=3>",
      "<li>",
      "</ul>",
      "<ul>",
      "<hr data-page-break=true>",
      "<mark data-color=red>",
      "<h1>",
      "<h7>",
      "<br/>",
      "<form>",
      "<input>",
      "<button>",
      "<base href=//evil>",
      "<object data=x>",
      "<embed src=x>",
      "<select><option>",
      "<details open ontoggle=alert(1)>",
      "<video src=x onerror=alert(1)>",
      '<a href=" \tjava\nscript:alert(1)">',
      '<p style="text-align:center">',
      '<p style="background:url(//evil)">',
      "text",
      " ",
      '"',
      "'",
      "<",
      ">",
      "<<",
      ">>",
      "\\",
      "/",
      "=",
      'x="',
      '">',
    ];
    let seed = 20261201;
    const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    for (let i = 0; i < 1500; i++) {
      let html = "";
      const count = 1 + Math.floor(random() * 12);
      for (let j = 0; j < count; j++) html += fragments[Math.floor(random() * fragments.length)];
      const once = sanitizeRichText(html);
      expectSafeMarkup(once);
      const twice = sanitizeRichText(once);
      expectSafeMarkup(twice);
      expect(sanitizeRichText(twice), JSON.stringify(html)).toBe(twice);
    }
  });

  it("is idempotent for the legacy shape a div holding a table or a list", () => {
    const legacy = [
      "<div><table><tr><td>x</td></tr></table></div>",
      "<div><ol><li>a</li></ol></div>",
      "<div><div>a</div><div>b</div></div>",
      "<p><h2>t</h2></p>",
      "<p><table><tr><td>x</td></tr></table></p>",
    ];
    for (const html of legacy) {
      const once = sanitizeRichText(html);
      expect(sanitizeRichText(once), html).toBe(once);
    }
  });

  it("does not store control characters in text", () => {
    const out = sanitizeRichText("<p>a\u0000b\u0007c\u001bd</p>");
    expect(out).toBe("<p>abcd</p>");
  });
});

describe("links", () => {
  const refused = [
    "javascript:alert(1)",
    " javascript:alert(1)",
    "jav\tascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "data:text/html,x",
    "vbscript:x",
    "file:///C:/x",
    "//evil.test",
    "https:evil.test",
    "https:/evil.test",
    "ftp://evil.test",
    "tel:+254700000000",
    "sms:+254700000000",
    "ms-msdt:/id PCWDiagnostic",
    "search-ms:query=x&crumb=location:\\\\evil.test",
    "ms-excel:ofe|u|https://evil.test/a.xlsx",
    "x-schema:",
    "",
  ];
  for (const href of refused) {
    it(`refuses ${JSON.stringify(href)}`, () => {
      expect(isAllowedLinkHref(href)).toBe(false);
      expect(sanitizeRichText(`<a href="${href.replaceAll('"', "&quot;")}">x</a>`)).not.toContain(
        "href=",
      );
    });
  }

  it("refuses the same schemes when the link dialog normalises them", () => {
    for (const input of [
      "javascript:alert(1)",
      "data:text/html,x",
      "vbscript:x",
      "ftp://x.test",
      "tel:1",
      "//evil.test",
    ]) {
      expect(parseLinkInput(input)).toMatchObject({ kind: "refused" });
    }
  });

  it("always adds rel and never a target to a kept link", () => {
    const out = sanitizeRichText(
      '<a href="https://x.test" target="_blank" rel="opener" download="a" ping="https://evil.test">x</a>',
    );
    expect(out).toBe('<a href="https://x.test" rel="noopener noreferrer">x</a>');
  });
});

describe("a local folder path", () => {
  const refused = [
    String.raw`\\server\share`,
    String.raw`\\?\C:\x`,
    String.raw`\\.\C:\x`,
    "//server/share",
    String.raw`C:\x\a:b`,
    String.raw`C:\x\a.txt:hidden`,
    String.raw`C:\x\a.txt:$DATA`,
    String.raw`C:\x\..\..`,
    String.raw`C:\x\..`,
    String.raw`C:\x\.\y`,
    "C:",
    "C",
    "C:x",
    "\uFF23:\\x",
    "C\uFF1A\\x",
    "\u0391:\\x",
    "1:\\x",
    "file:///C:/x",
    String.raw`C:\x\a<b`,
    String.raw`C:\x\a>b`,
    String.raw`C:\x\a"b`,
    String.raw`C:\x\a|b`,
    String.raw`C:\x\a?b`,
    String.raw`C:\x\a*b`,
    "C:\\x\ty",
    "C:\\x\ny",
    "C:\\x\ry",
    "C:\\x\u0000y",
    "C:\\x\u0085y",
    "C:\\" + "a\\".repeat(200),
    "C:\\" + "a".repeat(300),
    String.raw`C:\Tools\run.exe`,
    String.raw`C:\Tools\RUN.EXE`,
    String.raw`C:\Tools\run.exe.`,
    String.raw`C:\Tools\run.exe `,
    String.raw`C:\Tools\run.exe. . `,
    String.raw`C:\Tools\run.exe\ `,
    String.raw`C:\Tools\run.exe\\`,
    String.raw`C:/Tools/run.cmd/`,
    String.raw`C:\Tools\run.bat`,
    String.raw`C:\Tools\run.ps1`,
    String.raw`C:\Tools\run.lnk`,
    String.raw`C:\Tools\run.hta`,
    String.raw`C:\Tools\run.js`,
    String.raw`C:\Tools\run.vbs`,
  ];
  for (const p of refused) {
    it(`refuses ${JSON.stringify(p.slice(0, 50))}`, () => {
      expect(localPathProblem(p)).not.toBeNull();
      expect(
        sanitizeRichText(`<a data-local-path="${p.replaceAll('"', "&quot;")}">x</a>`),
      ).not.toContain("data-local-path");
    });
  }

  it("is the same rule for the dialog and for a paste", () => {
    expect(parseLinkInput(String.raw`C:\Tools\run.exe`)).toEqual({
      kind: "refused",
      reason: "executable",
    });
    expect(localPathPasteRanges(String.raw`C:\Tools\run.exe`)).toEqual([]);
    expect(
      localPathPasteRanges("a\r\nC:\\Users\\kim\\Plans\r\nC:\\x\\run.bat\r\n").map((r) => r.text),
    ).toEqual([String.raw`C:\Users\kim\Plans`]);
  });

  const formatCharacters = [
    "\u202e",
    "\u202d",
    "\u200b",
    "\u200c",
    "\u200d",
    "\u200e",
    "\u200f",
    "\u2066",
    "\u2069",
    "\ufeff",
    "\u00ad",
    "\u2028",
    "\u2029",
    "\u00a0",
  ];
  for (const c of formatCharacters) {
    it(`refuses U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")} inside a segment, where it hides what is shown`, () => {
      expect(localPathProblem(`C:\\Users\\kim\\Re${c}ports`)).not.toBeNull();
    });
  }

  it("refuses a segment made only of dots and spaces, which Windows reads differently from node", () => {
    expect(localPathProblem(String.raw`C:\x\...\y`)).not.toBeNull();
    expect(localPathProblem("C:\\x\\.. \\y")).not.toBeNull();
    expect(localPathProblem("C:\\x\\. \\y")).not.toBeNull();
  });

  it("keeps a folder link without an href and drops it when it has a hostile one", () => {
    const path = String.raw`C:\Users\kim\Plans`;
    expect(sanitizeRichText(`<a data-local-path="${path}">x</a>`)).toBe(
      `<a data-local-path="${path}" tabindex="0" role="link">x</a>`,
    );
    expect(sanitizeRichText(`<a data-local-path="${path}" href="javascript:alert(1)">x</a>`)).toBe(
      "<span>x</span>",
    );
    const both = sanitizeRichText(`<a data-local-path="${path}" href="https://x.test">x</a>`);
    expect(both).toBe('<a href="https://x.test" rel="noopener noreferrer">x</a>');
    expect(
      sanitizeRichText(
        `<a data-local-path="${path}" tabindex="-1" role="button" onclick="alert(1)">x</a>`,
      ),
    ).toBe(`<a data-local-path="${path}" tabindex="0" role="link">x</a>`);
  });

  it("is checked again when hostile clipboard markup tries to make the mark", () => {
    const rule = LocalPathMark.config.parseHTML?.call(LocalPathMark as never)?.[0];
    const getAttrs = (rule as { getAttrs: (el: unknown) => unknown }).getAttrs;
    const element = (attrs: Record<string, string>) => ({
      hasAttribute: (n: string) => n in attrs,
      getAttribute: (n: string) => attrs[n] ?? null,
    });
    expect(getAttrs(element({ "data-local-path": String.raw`C:\Users\kim\Plans` }))).toBeNull();
    expect(getAttrs(element({ "data-local-path": String.raw`C:\Tools\run.exe` }))).toBe(false);
    expect(getAttrs(element({ "data-local-path": String.raw`\\evil\share` }))).toBe(false);
    expect(getAttrs(element({ "data-local-path": String.raw`C:\x\a:b` }))).toBe(false);
    expect(getAttrs(element({ "data-local-path": "" }))).toBe(false);
    expect(
      getAttrs(element({ "data-local-path": String.raw`C:\Users\kim`, href: "https://x.test" })),
    ).toBe(false);
    expect(getAttrs(element({ "data-local-path": String.raw`C:\Users\kim`, href: "" }))).toBe(
      false,
    );
  });
});

describe("the desktop main process opens a link to this PC", () => {
  const folder = String.raw`C:\Users\kim\Plans`;

  it("a folder with a trailing separator, a file as it stands", async () => {
    const openPath = vi.fn().mockResolvedValue("");
    const result = await openLocalTarget(folder, { kindOf: () => "folder", openPath });
    expect(result).toEqual({ ok: true });
    expect(openPath).toHaveBeenCalledTimes(1);
    expect(openPath.mock.calls[0][0]).toBe(`${folder}\\`);

    const file = vi.fn().mockResolvedValue("");
    const doc = String.raw`C:\Users\kim\Plans\brief.pdf`;
    expect(await openLocalTarget(doc, { kindOf: () => "file", openPath: file })).toEqual({
      ok: true,
    });
    expect(file.mock.calls[0][0]).toBe(doc);
  });

  it("never reaches openPath for a missing path, an error or a hostile input", async () => {
    const openPath = vi.fn().mockResolvedValue("");
    const hostile: unknown[] = [
      String.raw`C:\Tools\run.exe`,
      String.raw`\\evil\share\x`,
      String.raw`C:\x\..\..\Windows`,
      String.raw`C:\x\a:b`,
      "",
      " ",
      "C:",
      null,
      undefined,
      7,
      {},
      [],
      ["C:\\x"],
      { toString: () => "C:\\x" },
    ];
    for (const input of hostile) {
      const result = await openLocalTarget(input, { kindOf: () => "folder", openPath });
      expect(result).toEqual({ ok: false, reason: "refused" });
    }
    expect(await openLocalTarget(folder, { kindOf: () => null, openPath })).toEqual({
      ok: false,
      reason: "notFound",
    });
    expect(
      await openLocalTarget(folder, {
        kindOf: () => {
          throw new Error("EACCES");
        },
        openPath,
      }),
    ).toEqual({ ok: false, reason: "notFound" });
    expect(openPath).not.toHaveBeenCalled();
  });

  it("reports a refusal when the shell fails or rejects", async () => {
    expect(
      await openLocalTarget(folder, {
        kindOf: () => "folder",
        openPath: async () => "no handler",
      }),
    ).toEqual({ ok: false, reason: "refused" });
    expect(
      await openLocalTarget(folder, {
        kindOf: () => "folder",
        openPath: () => Promise.reject(new Error("boom")),
      }),
    ).toEqual({ ok: false, reason: "refused" });
  });

  it("answers only the app's own main frame, with one argument", async () => {
    let handler: ((event: unknown, ...args: unknown[]) => Promise<unknown>) | undefined;
    const openPath = vi.fn().mockResolvedValue("");
    registerLocalPathIpc({
      handle: (_channel, h) => {
        handler = h as typeof handler;
      },
      serverUrl: () => "http://127.0.0.1:4010",
      kindOf: () => "folder",
      openPath,
    });
    const mainFrame = { url: "http://127.0.0.1:4010/notes" };
    const event = (frame: unknown, mainOf = mainFrame) => ({
      senderFrame: frame,
      sender: { mainFrame: mainOf },
    });
    await expect(handler!(event(mainFrame), folder)).resolves.toEqual({ ok: true });
    openPath.mockClear();
    await expect(
      handler!(event({ url: "https://evil.test/" }, { url: "https://evil.test/" }), folder),
    ).rejects.toThrow();
    await expect(
      handler!(event({ url: "http://127.0.0.1:4011/" }, { url: "http://127.0.0.1:4011/" }), folder),
    ).rejects.toThrow();
    await expect(handler!(event({ url: "http://127.0.0.1:4010/frame" }), folder)).rejects.toThrow();
    await expect(handler!(event(null), folder)).rejects.toThrow();
    await expect(
      handler!(event({ url: "not a url" }, { url: "not a url" }), folder),
    ).rejects.toThrow();
    await expect(handler!(event(mainFrame), folder, "extra")).rejects.toThrow();
    await expect(handler!(event(mainFrame))).rejects.toThrow();
    expect(openPath).not.toHaveBeenCalled();
  });
});

describe("a click on a folder link in read-only text", () => {
  const anchor = (attrs: Record<string, string>, inEditor = false) => ({
    hasAttribute: (n: string) => n in attrs,
    getAttribute: (n: string) => attrs[n] ?? null,
    closest: (selector: string) =>
      selector.includes("contenteditable") ? (inEditor ? {} : null) : undefined,
  });
  const click = (el: unknown) => {
    const event = {
      type: "click",
      button: 0,
      preventDefault: vi.fn(),
      target: { closest: (s: string) => (s.includes("a[data-local-path]") ? el : null) },
    };
    return event;
  };
  const actions = () => ({
    open: vi.fn().mockResolvedValue({ ok: true }),
    openUrl: vi.fn(),
    openMail: vi.fn(),
    fail: vi.fn(),
  });

  it("opens a good path once", () => {
    const a = actions();
    activateRichTextLink(
      click(anchor({ "data-local-path": String.raw`C:\Users\kim\Plans` })) as never,
      a,
    );
    expect(a.open).toHaveBeenCalledWith(String.raw`C:\Users\kim\Plans`);
  });

  it("refuses a hostile path, an href and a program before the bridge is called", () => {
    const hostile: Record<string, string>[] = [
      { "data-local-path": String.raw`C:\Tools\run.exe` },
      { "data-local-path": String.raw`\\evil\share` },
      { "data-local-path": String.raw`C:\Users\kim`, href: "https://x.test" },
      { "data-local-path": "" },
    ];
    for (const attrs of hostile) {
      const a = actions();
      activateRichTextLink(click(anchor(attrs)) as never, a);
      expect(a.open).not.toHaveBeenCalled();
      expect(a.openUrl).not.toHaveBeenCalled();
      expect(a.fail).toHaveBeenCalledTimes(1);
    }
  });

  it("checks the path the same way inside an editor", () => {
    const a = actions();
    activateRichTextLink(
      click(anchor({ "data-local-path": String.raw`C:\a\run.exe` }, true)) as never,
      a,
    );
    expect(a.open).not.toHaveBeenCalled();
    expect(a.fail).toHaveBeenCalledTimes(1);
  });

  it("does nothing for a right click or for a repeated key", () => {
    const a = actions();
    const right = click(anchor({ "data-local-path": String.raw`C:\Users\kim` }));
    right.button = 2;
    activateRichTextLink(right as never, a);
    const repeat = {
      type: "keydown",
      key: "Enter",
      repeat: true,
      preventDefault: vi.fn(),
      target: right.target,
    };
    activateRichTextLink(repeat as never, a);
    expect(a.open).not.toHaveBeenCalled();
    expect(a.fail).not.toHaveBeenCalled();
  });
});

describe("a very large or very deep value", () => {
  const underCoverage = process.argv.some((arg) => arg.includes("coverage"));
  const within = (limitMs: number, work: () => unknown) => {
    const budgetMs = underCoverage ? limitMs * 3 : limitMs;
    const started = performance.now();
    work();
    return performance.now() - started < budgetMs;
  };

  it("keeps the local path rules linear", () => {
    expect(within(100, () => localPathPasteRanges("C:\\" + "a\\".repeat(50_000)))).toBe(true);
    expect(within(100, () => localPathPasteRanges("\\".repeat(50_000)))).toBe(true);
    expect(
      within(100, () => localPathPasteRanges(" ".repeat(50_000) + "C:\\x" + " ".repeat(50_000))),
    ).toBe(true);
    expect(within(100, () => localPathPasteRanges("C:\\" + " ".repeat(50_000) + "x"))).toBe(true);
    expect(within(100, () => localPathProblem("C:\\" + "a".repeat(1_000_000)))).toBe(true);
  });

  it("keeps the plain-text conversion of a sanitised value linear", () => {
    expect(within(1500, () => htmlToPlainText("<".repeat(100_000)))).toBe(true);
    expect(within(1500, () => htmlToPlainText(`<p>${" \t".repeat(50_000)}x</p>`))).toBe(true);
    expect(within(1500, () => htmlToPlainText("<p>a</p>" + "<br>".repeat(30_000)))).toBe(true);
  });

  it("reads a stored value that holds raw angle brackets in time", () => {
    expect(within(300, () => asRichText("<a".repeat(10_000)))).toBe(true);
    expect(within(300, () => richTextToPlain("<".repeat(20_000)))).toBe(true);
  });

  it("repeats the tag strip on a document nested far deeper than the pass count", () => {
    const nested = "<a".repeat(20_000) + ">".repeat(20_000);
    expect(within(300, () => richTextToPlain(nested))).toBe(true);
  });

  it("scans clipboard markup in time", () => {
    expect(within(300, () => countImages("<img".repeat(10_000)))).toBe(true);
    expect(within(300, () => dropsImages("<img".repeat(10_000)))).toBe(true);
    expect(within(300, () => prefersClipboardHtml("<style".repeat(10_000)))).toBe(true);
    expect(within(300, () => prefersClipboardHtml("<!--".repeat(10_000)))).toBe(true);
  });
});

describe("the plain-text conversions drop a tag built out of another one", () => {
  // The tag patterns stop at a nested "<", so one pass takes the inner <script>
  // out and what closes up behind it reads as <script> again. Both helpers
  // repeat the pass, so nothing tag-shaped survives.
  const woven = "<scr<script>ipt>alert(1)</scr</script>ipt>";

  it("leaves nothing that reads as a tag", () => {
    expect(richTextToPlain(woven)).not.toMatch(/<script/i);
    expect(htmlToPlainText(woven)).not.toMatch(/<script/i);
  });
});

describe("the nesting guard agrees with the parser", () => {
  it("still passes what the editor writes", () => {
    const list = "<ul><li>a</li></ul>".replace("a", "<ul><li>b</li></ul>");
    expect(
      nestingExceeds(
        `<table><tr><td>${"<ul><li>".repeat(10)}x${"</li></ul>".repeat(10)}</td></tr></table>`,
        RICH_TEXT_NESTING_MAX,
      ),
    ).toBe(false);
    expect(
      nestingExceeds(`<p>a<br/>b<img src="${SRC}"/><hr/></p>${list}`, RICH_TEXT_NESTING_MAX),
    ).toBe(false);
  });

  it("counts a non-void tag written with a closing slash as open", () => {
    expect(nestingExceeds("<i/>".repeat(1000), RICH_TEXT_NESTING_MAX)).toBe(true);
    expect(nestingExceeds("<span title=x/>".repeat(1000), RICH_TEXT_NESTING_MAX)).toBe(true);
  });

  it("does not let a closing tag that is not open cancel an open one", () => {
    expect(nestingExceeds("<i></u>".repeat(1000), RICH_TEXT_NESTING_MAX)).toBe(true);
    expect(nestingExceeds("<i></p></u></b>".repeat(1000), RICH_TEXT_NESTING_MAX)).toBe(true);
  });

  it("does not stop counting after an empty comment", () => {
    expect(nestingExceeds("<!-->" + "<i>".repeat(1000), RICH_TEXT_NESTING_MAX)).toBe(true);
    expect(nestingExceeds("<!--->" + "<i>".repeat(1000), RICH_TEXT_NESTING_MAX)).toBe(true);
  });

  it("refuses such a document before it is parsed", () => {
    const schema = richTextSchema({ max: 200_000 });
    for (const html of [
      "<i/>".repeat(20_000),
      "<i></u>".repeat(20_000),
      "<!-->" + "<i>".repeat(30_000),
    ]) {
      const started = performance.now();
      const result = schema.safeParse(html);
      expect(result.success).toBe(false);
      expect(performance.now() - started).toBeLessThan(150);
    }
  });
});

function sourceFiles(dir: string, found: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name !== "tests" && name !== "node_modules") sourceFiles(full, found);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) found.push(full);
  }
  return found;
}

describe("where stored markup is rendered", () => {
  const root = path.resolve(__dirname, "../..");
  const files = sourceFiles(root);

  it("reaches the page through exactly two raw-HTML sinks, and only one of them takes stored text", () => {
    const sinks = files.filter((f) =>
      /dangerouslySetInnerHTML|\.innerHTML\s*=|insertAdjacentHTML|document\.write|outerHTML\s*=/.test(
        readFileSync(f, "utf8"),
      ),
    );
    expect(sinks.map((f) => path.relative(root, f).replaceAll("\\", "/")).sort()).toEqual([
      "components/theme/theme-script.tsx",
      "components/ui/rich-text/rich-text-view.tsx",
    ]);
  });

  it("sanitises on every render, after the plain-text wrapping", () => {
    const view = readFileSync(
      path.join(root, "components/ui/rich-text/rich-text-view.tsx"),
      "utf8",
    );
    expect(view).toContain("sanitizeRichText(asRichText(html))");
    expect(view.indexOf("sanitizeRichText")).toBeLessThan(view.indexOf("dangerouslySetInnerHTML"));
  });

  it("feeds the theme script nothing that is stored", () => {
    const script = readFileSync(path.join(root, "components/theme/theme-script.tsx"), "utf8");
    expect(script).toContain("__html: prePaintScript");
    expect(script).not.toMatch(/props|searchParams|cookies|headers/);
  });

  it("serves a page policy that keeps injected script and foreign pictures from running", () => {
    const proxy = readFileSync(path.join(root, "proxy.ts"), "utf8");
    const policy = proxy.slice(proxy.indexOf("const csp = ["), proxy.indexOf('].join("; ")'));
    expect(policy).toMatch(/script-src \$\{scriptSrc\}/);
    expect(proxy).toMatch(/'nonce-\$\{nonce\}'/);
    expect(proxy).toContain("'strict-dynamic'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("base-uri 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("form-action 'self'");
    expect(policy).toContain("img-src 'self' blob: data:");
    expect(policy).not.toMatch(/img-src[^"]*https?:|img-src[^"]*\*/);
    expect(policy).not.toMatch(/script-src[^"]*'unsafe-inline'/);
  });
});
