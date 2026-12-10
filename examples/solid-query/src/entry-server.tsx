import { generateHydrationScript, renderToString } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { App, fetchGreeting, greetingKey } from "./App";

export async function render(_url: string) {
  const queryClient = new QueryClient();

  await queryClient.prefetchQuery({
    queryKey: greetingKey,
    queryFn: fetchGreeting,
  });

  console.log(`SSR greeting "${queryClient.getQueryData(greetingKey)}"`);

  // The greeting was prefetched above, so the tree renders synchronously —
  // Solid 2 dropped `renderToStringAsync`; `renderToString` is the sync API.
  const html = renderToString(() => (
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  ));

  return { html, hydration: generateHydrationScript() };
}
