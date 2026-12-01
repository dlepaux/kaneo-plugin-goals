// Tests only: a stand-in for Kaneo's web host, so the page renders in
// happy-dom with the plugin's own English copy and APIs under the test's
// control.
import type { HostComponents } from "@kaneo/plugin-sdk/ui";
import type { ApiClient, PluginHost } from "@kaneo/plugin-sdk/web";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { translations } from "./translations.js";

const GLOBAL = "__KANEO_PLUGIN_HOST__";

function translate(key: string, options?: Record<string, unknown>): string {
  let node: unknown = translations["en-US"];
  for (const part of key.split(".")) node = (node as Record<string, unknown> | undefined)?.[part];
  if (typeof node !== "string") return key;
  return node.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options?.[name] ?? ""));
}

const refuse = async (): Promise<never> => {
  throw new Error("not in this test");
};

export function apiOf(get: (path: string) => Promise<unknown>): ApiClient {
  return { get: get as ApiClient["get"], post: refuse, put: refuse, patch: refuse, delete: refuse };
}

// The workspace's plugin settings as Kaneo hands them over; a test changes
// them in place and re-renders, as Kaneo does after an admin saves them.
export type HostSettings = Record<string, unknown>;

type Options = { kaneo?: ApiClient; plugin?: ApiClient; settings?: HostSettings };

export function installHost({ kaneo = apiOf(refuse), plugin = apiOf(refuse), settings = {} }: Options = {}): void {
  const plain =
    (tag: string) =>
    ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) =>
      createElement(tag, props, children);
  const host: Partial<PluginHost> = {
    useT: () => translate,
    usePlugin: () => ({ id: "goals", version: "0.0.0", workspaceId: "w", settings: { ...settings } }),
    useKaneoApi: () => kaneo,
    usePluginApi: () => plugin,
    useOpenTask: () => () => undefined,
    useToast: () => ({ success: () => undefined, error: () => undefined, info: () => undefined }),
    // The page renders only these host components.
    ui: {
      Button: plain("button"),
      Label: plain("label"),
      Skeleton: plain("div"),
      Switch: plain("input"),
    } as Partial<HostComponents> as HostComponents,
  };
  (globalThis as Record<string, unknown>)[GLOBAL] = host;
}

export function withQueries(seed: (client: QueryClient) => void): (props: { children: ReactNode }) => ReactNode {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  seed(client);
  return ({ children }) => createElement(QueryClientProvider, { client }, children);
}
