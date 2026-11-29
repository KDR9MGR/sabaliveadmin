import { supabase } from './supabase.js'
import { reorderFeatured, isMissingFunctionError } from './staffLiveRules.js'

/* The Master panel's "Go live" and "Featured lives" (sabalive migration 20261129100000 and the `staff-live-token` Edge Function).
   A Master / Super Admin starts a REAL live for a host account from this browser's camera and microphone; the database and the function check the role every time. */

const unwrap = ({ data, error }) => { if (error) throw error; return data }

/* Starts the live row (a running live on MS cloud for `hostId`, `kind` 'video' or 'audio') and returns its id. Followers of the account are told, as for any live.
   Uses admin_start_live_v2 (migration 20261130100000). Where that update has not been applied yet a VIDEO live still starts through the first version (admin_start_live);
   an audio live cannot, so the database's "could not find" error goes on to the page, which explains it. Any other refusal (account already live, banned ...) is shown as it is. */
export async function startStaffLive(hostId, title, kind = 'video') {
  const t = String(title || '').trim()
  const first = await supabase.rpc('admin_start_live_v2', { p_host: hostId, p_title: t, p_mode: kind })
  if (!first.error) return first.data
  if (kind === 'video' && isMissingFunctionError(first.error)) {
    return unwrap(await supabase.rpc('admin_start_live', { p_host: hostId, p_title: t }))
  }
  throw first.error
}

/* Keeps the live from being ended by the 90-second stale-live job. Call every ~20 s while broadcasting. */
export async function staffLiveHeartbeat(streamId) {
  const { error } = await supabase.rpc('admin_heartbeat_live', { p_stream: streamId })
  if (error) throw error
}

/* Ends a live (a Master may end any live: the same update the app's own End button makes). */
export async function endLiveNow(streamId) {
  const { error } = await supabase.from('live_streams').update({ status: 'ended', ended_at: new Date().toISOString() }).eq('id', streamId)
  if (error) throw error
}

/* { token, url, identity, room, expiresIn } for publishing into a live that was started from the panel. */
export async function fetchStaffLiveToken(streamId) {
  const { data, error } = await supabase.functions.invoke('staff-live-token', { body: { streamId } })
  if (error) {
    let msg = error.message
    try { msg = (await error.context?.json())?.error || msg } catch { /* keep msg */ }
    throw new Error(`staff-live-token: ${msg}`)
  }
  if (!data?.token || !String(data.url || '').startsWith('wss://')) throw new Error('staff-live-token: the answer has no token')
  return data
}

/* Every live running now, with its host, and whether it was started from the panel. `featuredRank` is null when the column does not exist yet. */
export async function listRunningLives() {
  let rows
  const withRank = 'id, title, mode, status, viewer_count, started_at, rtc_provider, featured_rank, host_id, host:profiles!live_streams_host_id_fkey(id, name, username, display_id, avatar_url)'
  const first = await supabase.from('live_streams').select(withRank).eq('status', 'live').order('started_at', { ascending: false }).limit(300)
  if (first.error && /featured_rank/i.test(first.error.message || '')) {
    rows = unwrap(await supabase.from('live_streams').select(withRank.replace(' featured_rank,', '')).eq('status', 'live').order('started_at', { ascending: false }).limit(300))
  } else {
    rows = unwrap(first)
  }
  // who started which live from the panel (staff-only table; absent before the migration)
  const sessions = await supabase.from('staff_live_sessions').select('stream_id').in('stream_id', rows.length ? rows.map((r) => r.id) : ['00000000-0000-0000-0000-000000000000'])
  const fromPanel = new Set(sessions.error ? [] : (sessions.data || []).map((s) => s.stream_id))
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    mode: r.mode,
    viewers: Number(r.viewer_count || 0),
    startedAt: r.started_at,
    provider: r.rtc_provider === 'livekit' ? 'MS cloud' : 'Agora',
    featuredRank: Number.isInteger(r.featured_rank) ? r.featured_rank : null,
    hostId: r.host_id,
    host: r.host?.name || 'Unknown',
    hostUsername: r.host?.username || '',
    hostDisplayId: r.host?.display_id ?? '',
    fromPanel: fromPanel.has(r.id),
  }))
}

/* The running row of one live (viewers, status), for the "on air" box. */
export async function readLive(streamId) {
  const { data, error } = await supabase.from('live_streams').select('id, status, viewer_count').eq('id', streamId).maybeSingle()
  if (error) throw error
  return data
}

export async function setLiveFeatured(streamId, rank) {
  const { error } = await supabase.rpc('admin_set_live_featured', { p_stream: streamId, p_rank: rank })
  if (error) throw error
}

/* Applies a change of the featured order (see reorderFeatured): one call per live whose rank changes, the lives leaving the list last so the order is never wrong for long. */
export async function changeFeaturedOrder(rows, streamId, action) {
  const changes = reorderFeatured(rows, streamId, action)
  for (const c of changes.filter((x) => x.rank !== null)) await setLiveFeatured(c.id, c.rank)
  for (const c of changes.filter((x) => x.rank === null)) await setLiveFeatured(c.id, null)
  return changes.length
}
