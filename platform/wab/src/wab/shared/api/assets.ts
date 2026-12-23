import { isPrivateAssetId } from "@plasmic-shared/assets/storage";
import { parseImgTransforms } from "@plasmic-shared/assets/urls";
import { initContract } from "@ts-rest/core";
import type { Readable } from "node:stream";
import { z } from "zod";

const c = initContract();

export const assetsContract = c.router({
  getAsset: {
    method: "GET",
    path: "/i/:assetId",
    pathParams: z.object({ assetId: z.string().refine(isPrivateAssetId) }),
    query: z
      .object({
        o: z.string(),
        w: z.string().optional(),
        q: z.string().optional(),
        f: z.string().optional(),
      })
      .strict()
      .transform(({ o, ...options }, ctx) => {
        const match = /^(proj|cmsdb)_([A-Za-z0-9_-]{1,128})$/.exec(o);
        const query = new URLSearchParams(options);
        const transforms = parseImgTransforms(query);
        if (!match || !transforms) {
          ctx.addIssue({ code: "custom", message: "Invalid asset query" });
          return z.NEVER;
        }
        const [, kind, id] = match;
        const owner =
          kind === "proj" ? { projectId: id } : { cmsDatabaseId: id };
        return { owner, transforms: query.size ? transforms : undefined };
      }),
    strictStatusCodes: true,
    responses: {
      200: c.type<Readable>(),
      403: c.noBody(),
      404: c.noBody(),
      413: c.noBody(),
      503: c.noBody(),
    },
  },
});
