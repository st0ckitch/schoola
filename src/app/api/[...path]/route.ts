import "@/server/api";
import { dispatch } from "@/server/http";

// Every API call goes through one small router (src/server/http.ts) so the endpoints for each
// module live together in src/server/api instead of being spread over many route files.
type Context = { params: Promise<{ path: string[] }> };

async function handle(request: Request, context: Context) {
  const { path } = await context.params;
  return dispatch(request, path);
}

export const maxDuration = 300;
export { handle as GET, handle as POST, handle as PATCH, handle as PUT, handle as DELETE };
