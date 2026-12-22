import {
  connectGithubInstallations,
  detectOptionsFromDirectory,
  githubBranches,
  githubData,
  setupExistingGithubRepo,
} from "@/wab/server/routes/git";
import { UnauthorizedError } from "@/wab/shared/ApiErrors/errors";
import { Request, Response } from "express-serve-static-core";
import { mock, mockDeep } from "vitest-mock-extended";

describe.each([
  { handler: connectGithubInstallations },
  { handler: githubData },
  { handler: githubBranches },
  { handler: detectOptionsFromDirectory },
  { handler: setupExistingGithubRepo },
])("$handler.name", ({ handler }) => {
  it("rejects a logged-out request", async () => {
    const req = mockDeep<Request>({ user: undefined });
    await expect(handler(req, mock<Response>())).rejects.toThrow(
      UnauthorizedError,
    );
  });
});
