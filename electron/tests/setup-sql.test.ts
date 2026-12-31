import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

const read = (...file: string[]) =>
  fs.readFileSync(path.join(__dirname, "..", "..", ...file), "utf8").replace(/\r\n/g, "\n");

/** What may follow a closing quote; anything else is text that fell out of its literal. */
const AFTER_LITERAL = /^\s*($|[)(;,+=<>]|(AND|OR|THEN|ELSE|END|IS|IN|NOT|FROM|WHERE)\b)/i;
const SQL_INSIDE = /^\s*(USE|IF|ALTER|CREATE|DECLARE|SELECT|DROP|GRANT|EXEC|SET)\b/;

function closing(sql: string, from: number, quote: string): number {
  for (let at = from; at < sql.length; at++) {
    if (sql[at] !== quote) continue;
    if (sql[at + 1] !== quote) return at;
    at++;
  }
  throw new Error(`Unterminated ${quote} after: ${sql.slice(Math.max(0, from - 60), from)}`);
}

/** Follows the quoting through a batch, and into every literal that is itself SQL. */
function checkQuoting(sql: string): void {
  let depth = 0;
  for (let at = 0; at < sql.length; at++) {
    const two = sql.slice(at, at + 2);
    if (two === "--") {
      const end = sql.indexOf("\n", at);
      at = end < 0 ? sql.length : end;
    } else if (two === "/*") {
      const end = sql.indexOf("*/", at + 2);
      if (end < 0) throw new Error("Unterminated comment");
      at = end + 1;
    } else if (sql[at] === "[") {
      at = closing(sql, at + 1, "]");
    } else if (sql[at] === "'") {
      const end = closing(sql, at + 1, "'");
      const inside = sql.slice(at + 1, end).replace(/''/g, "'");
      const rest = sql.slice(end + 1);
      // A literal over several lines is a batch handed to EXEC: only its ")" may follow.
      if (!(inside.includes("\n") ? /^\s*\)/ : AFTER_LITERAL).test(rest)) {
        throw new Error(`Literal ends early before: ${rest.slice(0, 60)}`);
      }
      if (SQL_INSIDE.test(inside)) checkQuoting(inside);
      at = end;
    } else if (sql[at] === "(") {
      depth++;
    } else if (sql[at] === ")") {
      depth--;
    }
  }
  if (depth !== 0) throw new Error(`Unbalanced parentheses (${depth})`);
}

/** A PowerShell double-quoted string, with each variable given a plain value. */
function expand(text: string): string {
  if (text.includes("`") || text.includes("$(")) throw new Error("Not expanded by this test");
  return text.replace(/\$\{?([A-Za-z_]\w*)\}?/g, "x_$1");
}

const provision = read("electron", "setup", "provision.ps1");
const loginBatch = () => {
  const found = /\$loginSql = @"\n([\s\S]*?)\n"@/.exec(provision);
  if (!found) throw new Error("login batch not found");
  return expand(found[1]!);
};

describe("the SQL that setup and restore send", () => {
  it("keeps every literal of provisioning's login batch closed where it was opened", () => {
    expect(loginBatch()).toContain("EXEC(N'USE [x_Database];");
    expect(() => checkQuoting(loginBatch())).not.toThrow();
  });

  it("keeps provisioning's other queries and the restore scripts closed too", () => {
    const queries = [...provision.matchAll(/Invoke-Sql \$\w+ "([^"]*)"/g)].map((m) => m[1]!);
    expect(queries.length).toBeGreaterThan(1);
    for (const query of queries) expect(() => checkQuoting(expand(query))).not.toThrow();
    for (const file of ["map-web-login.sql", "mark-calendar-links.sql"]) {
      expect(() => checkQuoting(read("db", "restore", file))).not.toThrow();
    }
  });

  it.each([
    "-- A database from that PC's login.\n",
    "-- the users' data, and the PC's.\n",
    "-- it's\n",
  ])("catches an apostrophe in a comment inside the batch handed to EXEC: %j", (comment) => {
    const broken = loginBatch().replace("DECLARE @webPrincipal", `${comment}DECLARE @webPrincipal`);
    expect(() => checkQuoting(broken)).toThrow();
  });

  it("catches a quote doubled once too few at the inner level", () => {
    const broken = loginBatch().replace("N''app_executor''", "N'app_executor'");
    expect(() => checkQuoting(broken)).toThrow();
  });
});
