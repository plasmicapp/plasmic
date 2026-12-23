import { subscriptionStatusServer } from "@/wab/server/routes/subscription-status";
import { createTsRestEndpoints, withNext } from "@/wab/server/routes/util";
import {
  GetSubscriptionResponse,
  RevalidatePlasmicHostingResponse,
} from "@/wab/shared/ApiSchema";
import { subscriptionStatusContract } from "@/wab/shared/api/subscription-status";
import { Application, Request, Response } from "express";

export const ROUTES_WITH_TIMING = [];

export const addStripeWebhook = (_app: Application) => undefined;

export function addInternalRoutes(app: Application) {
  addHostingRoutes(app);
  addPaymentRoutes(app);
}

export const addInternalIntegrationsRoutes = (_app: Application) => undefined;

function addHostingRoutes(app: Application) {
  app.post("/api/v1/revalidate-hosting", withNext(revalidatePlasmicHosting));
}

function addPaymentRoutes(app: Application) {
  createTsRestEndpoints(
    subscriptionStatusContract,
    subscriptionStatusServer,
    app,
  );
  app.get(
    "/api/v1/billing/subscription/:teamId",
    withNext(getBillingSubscription),
  );
}

function revalidatePlasmicHosting(req: Request, res: Response) {
  const response: RevalidatePlasmicHostingResponse = {
    successes: [],
    failures: [],
  };
  res.json(response);
}

function getBillingSubscription(req: Request, res: Response) {
  const response: GetSubscriptionResponse = {
    type: "notFound",
  };
  res.json(response);
}
