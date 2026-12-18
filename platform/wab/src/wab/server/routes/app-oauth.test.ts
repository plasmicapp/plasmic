import {
  extractAppUserFromToken,
  grantOauthToken,
  issueOauthCode,
  parseRedirectURI,
} from "@/wab/server/routes/app-oauth";
import { getEncryptionKeys } from "@/wab/server/secrets";
import { makeStableEncryptor } from "@/wab/server/util/crypt";
import { UnauthorizedError } from "@/wab/shared/ApiErrors/errors";
import crypto from "crypto";
import { Request, Response } from "express-serve-static-core";
import jwt from "jsonwebtoken";

vi.mock("@/wab/server/routes/end-user", () => ({
  getUserRoleForApp: () => ({ id: "role" }),
  getAppUserInfo: () => ({}),
}));

const usedCodes = new Set<string>();
vi.mock("@/wab/server/routes/util", () => ({
  superDbMgr: () => ({
    getAppAuthConfig: () => ({
      provider: "plasmic-auth",
      redirectUris: ["https://example.com/"],
    }),
    getDomainsForProject: () => [],
    existsIssuedCode: (code: string) => usedCodes.has(code),
    insertIssuedCode: (code: string) => usedCodes.add(code),
    getUserByEmail: vi.fn(),
    upsertEndUser: () => ({ id: "end-user" }),
    upsertAppAccessRegistry: vi.fn(),
  }),
}));

function readToken(token: string) {
  return extractAppUserFromToken({
    id: "req",
    headers: { "x-plasmic-data-user-auth-token": token },
  } as unknown as Request);
}

async function exchangeCode(code: string) {
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  await grantOauthToken(
    {
      query: {
        grant_type: "authorization_code",
        client_id: "app",
        code_verifier: "verifier",
        code,
      },
      analytics: { identify: vi.fn(), track: vi.fn() },
    } as unknown as Request,
    res as unknown as Response,
  );
  return res;
}

it("exchanges a fresh code once and rejects modified codes", async () => {
  const redirect = vi.fn();
  await issueOauthCode(
    {
      user: { id: "user", email: "user@example.com" },
      query: {
        client_id: "app",
        response_type: "code",
        redirect_uri: "https://example.com/",
        code_challenge_method: "S256",
        code_challenge: crypto
          .createHash("sha256")
          .update("verifier")
          .digest("hex"),
      },
    } as unknown as Request,
    { redirect } as unknown as Response,
  );
  const code = new URL(redirect.mock.calls[0][0]).searchParams.get("code")!;
  const { json } = await exchangeCode(code);
  const { token } = json.mock.calls[0][0];
  expect(readToken(token)).toMatchObject({
    appId: "app",
    endUserId: "end-user",
  });

  expect((await exchangeCode(code)).json).toHaveBeenCalledWith({
    error: "code_already_used",
  });
  const tampered = code.slice(0, -1) + (code.endsWith("0") ? "1" : "0");
  for (const invalid of [tampered, code.toUpperCase(), code + "0"]) {
    expect((await exchangeCode(invalid)).json).toHaveBeenCalledWith({
      error: "invalid_code",
    });
  }
});

describe("auth errors", () => {
  it("issueOauthCode throws UnauthorizedError when logged out", async () => {
    await expect(
      issueOauthCode({ query: {} } as Request, {} as Response),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("rejects old authorization codes before looking up the app", async () => {
    const code = makeStableEncryptor(getEncryptionKeys().legacy).to(
      JSON.stringify({ expiration: 1 }),
    );
    const res = await exchangeCode(code);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: "invalid_code" });
  });

  it.each([
    "not-a-jwt",
    jwt.sign({ appId: "app", endUserId: "user" }, getEncryptionKeys().legacy),
  ])("rejects invalid and legacy JWTs", (token) => {
    expect(() => readToken(token)).toThrow(UnauthorizedError);
  });
});

describe("parseRedirectURI", () => {
  it("should validate redirectUri", () => {
    // redirectUri not a string
    expect(
      parseRedirectURI(["https://tests.plasmic.run/"], "", [], []),
    ).toMatchObject({
      valid: false,
    });

    // Invalid protocol
    expect(
      parseRedirectURI("ftp://tests.plasmic.run/", "", [], []),
    ).toMatchObject({
      valid: false,
    });

    // redirectUri not registered
    expect(
      parseRedirectURI("https://tests.plasmic.run/", "", [], []),
    ).toMatchObject({
      valid: false,
    });

    // Valid redirectUri, registered in the redirectUris
    expect(
      parseRedirectURI(
        "https://tests.plasmic.run/",
        "",
        ["https://tests.plasmic.run/"],
        ["dummy.domain"],
      ),
    ).toMatchObject({
      valid: true,
      redirectUri: "https://tests.plasmic.run/",
    });

    // Valid redirectUri, registered through domains
    expect(
      parseRedirectURI(
        "https://tests.plasmic.run/",
        "",
        [],
        ["dummy.domain", "tests.plasmic.run"],
      ),
    ).toMatchObject({
      valid: true,
      redirectUri: "https://tests.plasmic.run/",
    });

    // Valid redirectUri, registered through domains, state define a continueTo
    // but it is not used as it's a setted redirectUri
    expect(
      parseRedirectURI(
        "https://tests.plasmic.run/",
        `"{"continueTo": "/subpage"}"`,
        [],
        ["tests.plasmic.run"],
      ),
    ).toMatchObject({
      valid: true,
      redirectUri: "https://tests.plasmic.run/",
    });

    // No redirect uri, no domains set
    expect(
      parseRedirectURI(undefined, "", ["https://tests.plasmic.run"], []),
    ).toMatchObject({
      valid: false,
    });

    // No redirect uri, domain set
    expect(
      parseRedirectURI(
        undefined,
        "",
        ["https://tests.plasmic.run"],
        ["domains.plasmic.run", "dummy.domain"],
      ),
    ).toMatchObject({
      valid: true,
      redirectUri: "https://domains.plasmic.run/",
    });

    // No redirect uri, domain set, continueTo set in state
    expect(
      parseRedirectURI(
        undefined,
        `{"continueTo":"/subpage"}`,
        ["https://tests.plasmic.run"],
        ["domains.plasmic.run", "dummy.domain"],
      ),
    ).toMatchObject({
      valid: true,
      redirectUri: "https://domains.plasmic.run/subpage",
    });

    // No redirect uri, domain set, continueTo set to another domain
    expect(
      parseRedirectURI(
        undefined,
        `{"continueTo": "https://test.plasmic.run/subpage"}`,
        ["https://tests.plasmic.run"],
        ["domains.plasmic.run", "dummy.domain"],
      ),
    ).toMatchObject({
      valid: true,
      redirectUri: "https://domains.plasmic.run/",
    });

    // No redirect uri, domain set, continueTo set to same domain
    expect(
      parseRedirectURI(
        undefined,
        `{"continueTo": "https://domains.plasmic.run/subpage"}`,
        ["https://tests.plasmic.run"],
        ["domains.plasmic.run", "dummy.domain"],
      ),
    ).toMatchObject({
      valid: true,
      redirectUri: "https://domains.plasmic.run/subpage",
    });

    // Should handle localhost through domains
    expect(
      parseRedirectURI(
        undefined,
        "",
        ["https://tests.plasmic.run"],
        ["localhost:3000", "dummy.domain"],
      ),
    ).toMatchObject({
      valid: true,
      redirectUri: "http://localhost:3000/",
    });

    expect(
      parseRedirectURI(
        undefined,
        `{"continueTo":"/subpage"}`,
        ["https://tests.plasmic.run"],
        ["localhost:3000", "dummy.domain"],
      ),
    ).toMatchObject({
      valid: true,
      redirectUri: "http://localhost:3000/subpage",
    });

    expect(
      parseRedirectURI(
        undefined,
        `{"continueTo":"/subpage"}`,
        ["https://tests.plasmic.run"],
        [],
        "dummy.domain",
      ),
    ).toMatchObject({
      valid: false,
    });

    expect(
      parseRedirectURI(
        undefined,
        `{"continueTo":"/subpage"}`,
        ["https://tests.plasmic.run"],
        ["localhost:3000", "dummy.domain"],
        "dummy.domain",
      ),
    ).toMatchObject({
      valid: true,
      redirectUri: "https://dummy.domain/subpage",
    });
  });
});
