import type { Track } from "../types";

/**
 * How long a complete playlist track cache is trusted before queuing a background refresh.
 * Incomplete entries (`complete: false`) always refresh regardless of age.
 */
export const PLAYLIST_REFRESH_COOLDOWN_MS = 5 * 60_000;

export interface PlaylistTrackCacheEntry {
  tracks: Track[];
  /** True only when every page of the playlist finished with zero continuation errors. */
  complete: boolean;
  fetchedAt: number;
}

function dedupeTracksPreferIncoming(base: readonly Track[], incoming: readonly Track[]): Track[] {
  const byId = new Map<string, Track>();
  for (const track of base) {
    byId.set(track.id, track);
  }
  for (const track of incoming) {
    const existing = byId.get(track.id);
    byId.set(
      track.id,
      existing && track.playlistItemId === undefined && existing.playlistItemId !== undefined
        ? { ...track, playlistItemId: existing.playlistItemId }
        : track,
    );
  }
  return [...byId.values()];
}

export function parsePlaylistTrackCacheEntry(raw: unknown): PlaylistTrackCacheEntry | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const candidate = raw as Partial<PlaylistTrackCacheEntry>;
  if (!Array.isArray(candidate.tracks)) return null;
  if (typeof candidate.complete !== "boolean") return null;
  if (typeof candidate.fetchedAt !== "number" || !Number.isFinite(candidate.fetchedAt)) return null;
  return {
    tracks: candidate.tracks,
    complete: candidate.complete,
    fetchedAt: candidate.fetchedAt,
  };
}

export function createPlaylistTrackCacheEntry(
  tracks: Track[],
  complete: boolean,
  now = Date.now(),
): PlaylistTrackCacheEntry {
  return {
    tracks: dedupeTracksPreferIncoming([], tracks),
    complete,
    fetchedAt: now,
  };
}

export function mergePlaylistTrackCacheEntry(
  existing: PlaylistTrackCacheEntry | null,
  incoming: Track[],
  options: { complete: boolean; replaceOnComplete?: boolean; now?: number },
): PlaylistTrackCacheEntry {
  const now = options.now ?? Date.now();
  if (options.complete && options.replaceOnComplete) {
    return createPlaylistTrackCacheEntry(incoming, true, now);
  }
  if (!existing) {
    return createPlaylistTrackCacheEntry(incoming, options.complete, now);
  }

  const tracks = dedupeTracksPreferIncoming(existing.tracks, incoming);
  const complete = existing.complete || options.complete;
  // Only advance fetchedAt when a complete sweep lands; partial merges keep the original timestamp
  // so stale entries still age out past PLAYLIST_REFRESH_COOLDOWN_MS.
  const fetchedAt = options.complete ? now : existing.fetchedAt;
  return { tracks, complete, fetchedAt };
}

export function removeTrackFromCacheEntry(
  existing: PlaylistTrackCacheEntry,
  predicate: (track: Track) => boolean,
): PlaylistTrackCacheEntry {
  return {
    tracks: existing.tracks.filter((track) => !predicate(track)),
    complete: existing.complete,
    fetchedAt: existing.fetchedAt,
  };
}

export function shouldRefreshPlaylistCache(
  entry: PlaylistTrackCacheEntry | null,
  now = Date.now(),
  cooldownMs = PLAYLIST_REFRESH_COOLDOWN_MS,
): boolean {
  if (!entry) return true;
  if (!entry.complete) return true;
  return now - entry.fetchedAt >= cooldownMs;
}
