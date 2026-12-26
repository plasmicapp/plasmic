import { NavigationBar } from "./PlasmicNavigationBar";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

it("keeps the native navigation role on the nav element", () => {
  const html = renderToStaticMarkup(
    <NavigationBar menuItems={<a href="/about">About</a>} />,
  );
  expect(html).toContain(
    '<nav class="plasmic-nav-menu-items"><a href="/about">About</a></nav>',
  );
});
