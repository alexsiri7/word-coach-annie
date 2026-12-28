import { describe, it, expect } from "vitest";
import { apiPath } from "@/lib/api-path";

const at = (p: string) => {
  const u = new URL(p, "https://annie.test");
  return u.pathname + u.search;
};

describe("apiPath", () => {
  it("leaves ordinary ids as they are", () => {
    expect(apiPath`/api/projects/${"ckx1"}/archive`).toBe("/api/projects/ckx1/archive");
  });

  it.each(["..", ".", "../../auth/logout", "a?b#c", "..\\x", "%2e%2e"])(
    "keeps %j inside its own segment",
    (id) => {
      expect(at(apiPath`/api/projects/${id}/archive`)).toMatch(
        /^\/api\/projects\/[^/?#]+\/archive$/
      );
    }
  );

  it("keeps query text", () => {
    expect(
      new URL(apiPath`/api/x?q=${".. & a=b"}`, "https://annie.test").searchParams.get("q")
    ).toBe(".. & a=b");
  });
});
