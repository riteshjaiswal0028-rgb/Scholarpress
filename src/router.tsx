import { QueryClient, dehydrate, hydrate, type DehydratedState } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: 30_000, gcTime: 5 * 60_000, refetchOnWindowFocus: false, retry: 1 } },
  });

  return createRouter({
    routeTree,
    context: { queryClient },
    // What the server already loaded for this page travels with the HTML. Without it the browser started with an empty cache: Explore threw the
    // finished list away, flashed its skeleton and asked for the same data again.
    dehydrate: () => ({ queries: dehydrate(queryClient) as never }),
    hydrate: (d: { queries: unknown }) => { hydrate(queryClient, d.queries as DehydratedState); },
    scrollRestoration: true,
    // No cross-fade between pages: it held every click back by a few hundred milliseconds. Pages now switch at once.
    defaultViewTransition: false,
    // Start loading a page's data the moment the pointer or focus lands on a link, so the click opens it from cache.
    defaultPreload: "intent",
    defaultPreloadDelay: 0,
    defaultPreloadStaleTime: 60_000,
    // Show the pending state immediately instead of after the default 1s.
    defaultPendingMs: 0,
    defaultPendingMinMs: 0,
  });
};
