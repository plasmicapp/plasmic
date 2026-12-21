import * as React from "react";

export default function BillingRoute(props: {
  teamId: string;
  fallback: React.ReactNode;
}) {
  return <>{props.fallback}</>;
}
