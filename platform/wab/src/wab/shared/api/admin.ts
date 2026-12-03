import { ApiTeamCopilotCredits, TeamId } from "@/wab/shared/ApiSchema";
import {
  cStandard400Response,
  cStandard4xxResponse,
} from "@/wab/shared/api/util";
import { zTaggedString } from "@/wab/shared/utils/zod-utils";
import { initContract } from "@ts-rest/core";
import { z } from "zod";

const c = initContract();

/**
 * The most credits one change can add or remove.
 */
export const MAX_COPILOT_CREDITS_CHANGE = 1e9;

const addTeamCopilotCreditsBody = z.object({
  id: z.string().uuid().optional(),
  credits: z
    .number()
    .min(-MAX_COPILOT_CREDITS_CHANGE)
    .max(MAX_COPILOT_CREDITS_CHANGE)
    .refine(
      (credits) => credits !== 0 && Number(credits.toFixed(6)) === credits,
      "Must be a number other than 0, with at most 6 decimals",
    ),
  reason: z.string().trim().min(1),
});

export type AddTeamCopilotCreditsRequest = z.infer<
  typeof addTeamCopilotCreditsBody
>;

/** Admin-only endpoints. `adminOnly` is applied to all of them on the server. */
export const adminContract = c.router({
  getTeamCopilotCredits: {
    method: "GET",
    path: "/api/v1/admin/teams/:teamId/copilot-credits",
    pathParams: z.object({
      teamId: zTaggedString<TeamId>(),
    }),
    responses: {
      200: c.type<ApiTeamCopilotCredits>(),
      401: cStandard4xxResponse(),
      403: cStandard4xxResponse(),
    },
  },
  addTeamCopilotCredits: {
    method: "POST",
    path: "/api/v1/admin/teams/:teamId/copilot-credits",
    pathParams: z.object({
      teamId: zTaggedString<TeamId>(),
    }),
    body: addTeamCopilotCreditsBody,
    responses: {
      200: c.type<ApiTeamCopilotCredits>(),
      400: cStandard400Response(),
      401: cStandard4xxResponse(),
      403: cStandard4xxResponse(),
    },
  },
});
