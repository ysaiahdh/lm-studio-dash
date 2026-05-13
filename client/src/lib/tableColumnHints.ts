/** Long-form column hints: what the metric is and how it is computed (SQLite / API). */

export function activityCalendarHourHint(hour: number): string {
  return [
    `UTC column for clock hour ${hour}:00–${hour}:59.`,
    "Each cell sums the selected metric for completion_observations rows whose unixepoch timestamp falls in that hour and weekday (SQLite strftime on ts, UTC).",
  ].join(" ");
}

export const activityCalendarDowHint =
  "Weekday label (Sun–Sat). Row cells aggregate the selected metric for that weekday × hour from GET /api/analytics/calendar (same filters as Activity). Bucketing uses SQLite strftime('%w','%H', unixepoch) in UTC.";

export const activitySummaryMetricHint =
  "Human-readable name of one aggregate in the Activity window (same scope as summary cards: time range, models, ingestChannel, pathPrefix when applicable).";

export const activitySummaryValueHint =
  "Numeric value for that metric: either a direct SQL aggregate on completion_observations / events in the window, or a derived percentage shown in the Notes column.";

export const activitySummaryNotesHint =
  "How to read the value: ratios, row counts, or which table/column the number comes from. See Activity panel help for thread vs LM session definitions.";

export const activityModelsModelHint =
  "Model id string. SQL: GROUP BY TRIM(model) on completion_observations where model is non-null and non-empty, within the Activity filter window and path/proxy filters.";

export const activityModelsRowsHint =
  "COUNT(*) — how many completion observation rows were rolled into this model row.";

export const activityModelsPromptTokHint =
  "SUM(prompt_tokens) for all completion rows of this model in the window.";

export const activityModelsOutputTokHint =
  "SUM(completion_tokens) for all completion rows of this model in the window.";

export const activityModelsShareHint =
  "Percentage = this model’s completion_tokens ÷ the sum of completion_tokens across every model row in this table (up to 40 models returned by GET /api/analytics/models, same filters). Not renormalized to models outside the table.";

export const activityModelsApiCacheHint =
  "SUM(prompt_cached_tokens) only where that column is non-null, plus count of such rows. When present, LM reported prompt KV cache reuse (usage.prompt_tokens_details.cached_tokens or log backfill). Inline % is vs this model’s prompt_tokens sum.";

export const activityModelsAvgTpsHint =
  "AVG(tps) over completion rows for this model (SQLite average of stored tps; nulls excluded by AVG).";

export const activityModelsAvgTtftHint =
  "AVG(time_to_first_token_ms) over rows where that column is non-null (SSE paths where TTFT was captured). ttft_samples in API counts those rows.";

export const activityConvConversationIdHint =
  "Client thread id: TRIM(conversation_id). Groups completions sharing the same id (dashboard Chat, proxy X-LM-Dash-Conversation-Id / dash_conversation_id, or proxy fallback to lm_studio_session_id). SQL: GROUP BY conversation_id where non-empty.";

export const activityConvLmIdsHint =
  "COUNT(DISTINCT TRIM(lm_studio_session_id)) ignoring blanks — how many distinct LM completion ids appear in this thread (typically one per user turn).";

export const activityConvRowsHint =
  "COUNT(*) completion rows aggregated into this conversation group.";

export const activityConvPromptTokHint =
  "SUM(COALESCE(prompt_tokens,0)) across rows in this conversation_id group.";

export const activityConvOutputTokHint =
  "SUM(COALESCE(completion_tokens,0)) across rows in this conversation_id group.";

export const activityConvAvgTpsHint =
  "AVG(tps) over rows in this group where tps is non-negative (same as per-session table).";

export const activityConvLastActivityHint =
  "MAX(ts) for the group — wall time of the latest completion insert in this window (telemetry receipt time, local/server clock).";

export const activityConvWallSpanHint =
  "MAX(ts) − MIN(ts) in milliseconds for rows in this group — span between first and last observation timestamp in the window, not model thinking time.";

export const activityConvAvgTtftHint =
  "AVG(time_to_first_token_ms) over non-null values in this conversation group (SSE TTFT when captured).";

export const activityConvAvgStreamHint =
  "AVG(stream_elapsed_ms) over non-null values in this group — mean wall duration of streamed responses where recorded.";

export const activityConvApiCachedHint =
  "Numerator: SUM(prompt_cached_tokens) where LM supplied cache counts. Denominator: total prompt_tokens in the group. “(n rows)” = count of observations with non-null prompt_cached_tokens. Same display rule as per-LM-session table.";

export const activityLmSessionIdHint =
  "LM completion identity: TRIM(lm_studio_session_id) from response_id or root id (chatcmpl-…). One row per distinct id; each HTTP streaming completion usually has its own id.";

export const activityLmRowsHint =
  "COUNT(*) observations sharing this lm_studio_session_id (retries or duplicates collapse into one group).";

export const activityLmPromptTokHint =
  "SUM(COALESCE(prompt_tokens,0)) for this lm_studio_session_id group.";

export const activityLmOutputTokHint =
  "SUM(COALESCE(completion_tokens,0)) for this lm_studio_session_id group.";

export const activityLmAvgTpsHint =
  "AVG(tps) over rows in this LM session group (non-negative tps only).";

export const activityLmLastActivityHint =
  "MAX(ts) — latest telemetry timestamp for this completion id in the window.";

export const activityLmWallSpanHint =
  "MAX(ts) − MIN(ts) for this id — clock span across duplicate/retry rows if any.";

export const activityLmAvgTtftHint =
  "AVG(time_to_first_token_ms) where present — SSE time-to-first-token when the proxy/chat path measured it.";

export const activityLmAvgStreamHint =
  "AVG(stream_elapsed_ms) where present — wall time from stream start to end for SSE completions.";

export const activityLmApiCachedHint =
  "Numerator: SUM(prompt_cached_tokens) for rows with cache data. Denominator: SUM prompt tokens in the group. “(n rows)” counts rows with non-null cached token tallies.";

export const overviewRankHint =
  "Rank in this list (1 = highest). Rows are top 5 models by SUM(completion_tokens) in the rolling last 24 hours from completion_observations.";

export const overviewModelHint =
  "Model id from completion_observations; grouped with SUM and COUNT over ts ≥ now−24h.";

export const overviewOutTokHint =
  "SUM(completion_tokens) for this model in the last 24 hours (same window as dashboard snapshot GET /api/overview/dashboard).";

export const overviewRunsHint =
  "COUNT(*) completion rows for this model in the last 24 hours.";

export const overviewAvgOutPerRunHint =
  "Average completion tokens per request: SUM(completion_tokens) ÷ COUNT(*) for this model in 24h (rounded for display).";

export const overviewShareHint =
  "This model’s 24h completion_tokens ÷ total completion_tokens summed across all completion rows in the last 24h (global denominator, not only the top 5 list).";

export const infoFieldHint =
  "Name of a field returned by GET /api/meta (build/runtime metadata for this dashboard server process).";

export const infoValueHint =
  "Current value reported by the server for that field (string from the API payload).";

export const infoCopyHint =
  "Copy the value cell to the clipboard (same string as Value).";
