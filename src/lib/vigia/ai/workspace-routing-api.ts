import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { workspaceRoutingTopics } from "./workspace-routing";
import { resolveWorkspaceRoute } from "./workspace-routing-provider";

const query = z.object({
  accessToken: z.string().min(1).max(12000),
  hints: z.array(z.enum(workspaceRoutingTopics)).min(1).max(5),
}).strict();

export const workspaceRoutingFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => query.parse(input))
  .handler(async ({ data }) => {
    const url = import.meta.env.VITE_SUPABASE_URL;
    const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
    if (!url || !key) return null;
    const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: { user }, error } = await client.auth.getUser(data.accessToken);
    if (error || !user) return null;
    return resolveWorkspaceRoute([...new Set(data.hints)]);
  });
