import { describe, expect, it } from "vitest";
import {
  DEFAULT_DOCUMENT_NUMBER_PATTERN,
  expandDocumentNumber,
  formatSequence,
  projectToken,
  sanitiseToken,
} from "../domain/doc-number";

/**
 * The document numbering the user's settings decide. These are the rules
 * usp_GovernanceReport_CreateDraft follows inside the project lock; the preview the author sees
 * before pressing the button has to agree with it, which is what this file holds the two to.
 */

describe("formatSequence", () => {
  it("pads to four digits", () => {
    expect(formatSequence(1)).toBe("0001");
    expect(formatSequence(42)).toBe("0042");
    expect(formatSequence(9999)).toBe("9999");
  });

  it("leaves a number past four digits alone rather than truncating it", () => {
    expect(formatSequence(12345)).toBe("12345");
  });

  it("reads a missing or impossible sequence as the first one", () => {
    expect(formatSequence(0)).toBe("0001");
    expect(formatSequence(-3)).toBe("0001");
    expect(formatSequence(Number.NaN)).toBe("0001");
  });
});

describe("sanitiseToken", () => {
  it("keeps letters, digits, spaces, dots and hyphens", () => {
    expect(sanitiseToken("Pipeline 2 - Phase.1")).toBe("Pipeline 2 - Phase.1");
  });

  it("takes out everything a document number cannot carry", () => {
    expect(sanitiseToken('A/B\\C:D*E?F"G<H>I|J')).toBe("ABCDEFGHIJ");
  });

  it("collapses the spaces a removal leaves behind, and trims", () => {
    expect(sanitiseToken("  North /// South  ")).toBe("North South");
  });

  it("keeps letters that are not ASCII", () => {
    expect(sanitiseToken("Réseau Niño")).toBe("Réseau Niño");
  });
});

describe("expandDocumentNumber", () => {
  const parts = { prefix: "ICT", project: "Atlas", code: "HGR", seq: 3 };

  it("fills the four tokens", () => {
    expect(expandDocumentNumber(DEFAULT_DOCUMENT_NUMBER_PATTERN, parts)).toBe("ICT-Atlas-HGR-0003");
  });

  it("collapses the separator an empty prefix leaves behind", () => {
    expect(expandDocumentNumber(DEFAULT_DOCUMENT_NUMBER_PATTERN, { ...parts, prefix: "" })).toBe(
      "Atlas-HGR-0003",
    );
  });

  it("collapses a separator in the middle as well as at the ends", () => {
    expect(
      expandDocumentNumber("{PREFIX}-{PROJECT}-{CODE}-{SEQ}", {
        ...parts,
        prefix: "",
        project: "",
      }),
    ).toBe("HGR-0003");
  });

  it("falls back to the default pattern when the setting is blank", () => {
    expect(expandDocumentNumber("   ", parts)).toBe("ICT-Atlas-HGR-0003");
  });

  it("takes a pattern of its own, in any order", () => {
    expect(expandDocumentNumber("{SEQ}/{CODE}/{PROJECT}", parts)).toBe("0003/HGR/Atlas");
  });

  it("leaves a token it does not know, so a typo in the settings shows itself", () => {
    expect(expandDocumentNumber("{PREFIX}-{DEPARTMENT}-{SEQ}", parts)).toBe(
      "ICT-{DEPARTMENT}-0003",
    );
  });

  it("sanitises what the project supplies", () => {
    expect(
      expandDocumentNumber(DEFAULT_DOCUMENT_NUMBER_PATTERN, { ...parts, project: "A/B:C" }),
    ).toBe("ICT-ABC-HGR-0003");
  });

  it("shortens a very long project name rather than running past the column", () => {
    const long = "x".repeat(200);
    const number = expandDocumentNumber(DEFAULT_DOCUMENT_NUMBER_PATTERN, {
      ...parts,
      project: long,
    });
    expect(number.length).toBeLessThanOrEqual(120);
    expect(number.startsWith("ICT-" + "x".repeat(40))).toBe(true);
  });

  it("never comes back empty, even from a pattern with nothing in it", () => {
    expect(expandDocumentNumber("---", parts)).toBe("HGR-0003");
  });
});

describe("projectToken", () => {
  it("uses the project's code when it has one", () => {
    expect(projectToken("  KUB-01 ", "Container Platform Migration")).toBe("KUB-01");
  });

  it("makes initials from a name with no code, never cutting the name off", () => {
    expect(projectToken(null, "Container Platform Migration (Kubernetes)")).toBe("CPMK");
    expect(projectToken("", "Phase 2 rollout - east")).toBe("P2RE");
  });

  it("keeps a one-word name whole, in capitals, up to eight characters", () => {
    expect(projectToken(null, "Atlas")).toBe("ATLAS");
    expect(projectToken(null, "Decommissioning!")).toBe("DECOMMIS");
  });

  it("stops at eight initials, and gives nothing for a name with no letters", () => {
    expect(projectToken(null, "a b c d e f g h i j")).toBe("ABCDEFGH");
    expect(projectToken(null, "— !")).toBe("");
  });

  it("gives a whole number for the project that showed the fault", () => {
    const token = projectToken(null, "Container Platform Migration (Kubernetes)");
    expect(
      expandDocumentNumber(DEFAULT_DOCUMENT_NUMBER_PATTERN, {
        prefix: "",
        project: token,
        code: "HGR",
        seq: 1,
      }),
    ).toBe("CPMK-HGR-0001");
  });
});
