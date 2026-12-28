import { readFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import { engagementDir } from "./engagement-documents";
import { agentUsage, parseLimits, sumTokens, type EngagementUsage, type Limits, type Usage } from "./usage";

/** The model gateway keeps its records next to our own database. */
let pool: Pool | undefined;
function gateway(): Pool {
  if (pool) return pool;
  const url = new URL(process.env.LITELLM_DATABASE_URL ?? process.env.DATABASE_URL ?? "");
  if (!process.env.LITELLM_DATABASE_URL) url.pathname = "/litellm";
  pool = new Pool({ connectionString: url.toString(), max: 2, connectionTimeoutMillis: 4000, query_timeout: 8000 });
  pool.on("error", () => {}); // A stopped database is reported by the next question.
  return pool;
}

const TOKENS = `count(*)::int AS answers, coalesce(sum(completion_tokens), 0)::float8 AS written,
  coalesce(sum(prompt_tokens + coalesce((metadata->'usage_object'->>'cache_read_input_tokens')::float8, 0) + coalesce((metadata->'usage_object'->>'cache_creation_input_tokens')::float8, 0)), 0)::float8 AS read`;
const RECENT = `FROM "LiteLLM_SpendLogs" WHERE completion_tokens > 0 AND "startTime" > (now() AT TIME ZONE 'UTC') - make_interval(days => $1::int)`;

export async function readGatewayUsage(days: number): Promise<Usage["gateway"]> {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const [perDay, perModel] = await Promise.all([
      gateway().query(`SELECT to_char(("startTime" AT TIME ZONE 'UTC') AT TIME ZONE $2, 'YYYY-MM-DD') AS day, ${TOKENS} ${RECENT} GROUP BY 1`, [days, zone]),
      gateway().query(`SELECT model, ${TOKENS} ${RECENT} GROUP BY 1 ORDER BY written DESC`, [days]),
    ]);
    return { days: perDay.rows, models: perModel.rows };
  } catch (error) {
    console.error("[usage]", error instanceof Error ? error.message : error);
    return null;
  }
}

export async function readLimits(): Promise<Limits | null> {
  const folder = process.env.MIRAGE_USAGE_DIR ?? path.join(process.env.HOME ?? "", ".mirage", "usage");
  try {
    return parseLimits(JSON.parse(await readFile(path.join(folder, "claude-limits.json"), "utf-8")));
  } catch {
    return null; // Written after the first answer of the model.
  }
}

export async function readEngagementUsage(engagement: { id: string; name: string }): Promise<EngagementUsage> {
  const log = await readFile(path.join(engagementDir(engagement.name), "events.jsonl"), "utf-8").catch(() => "");
  const agents = agentUsage(log);
  return { id: engagement.id, name: engagement.name, ...sumTokens(agents), agents };
}
