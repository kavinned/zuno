/**
 * Self-check for versioned playlist track cache entry parsing, merging, and freshness rules.
 */
export {};

import type { Track } from "../types";
import {
  PLAYLIST_REFRESH_COOLDOWN_MS,
  createPlaylistTrackCacheEntry,
  mergePlaylistTrackCacheEntry,
  parsePlaylistTrackCacheEntry,
  removeTrackFromCacheEntry,
  shouldRefreshPlaylistCache,
} from "./playlistTrackCache";

function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(`FAILED: ${message}`);
}

function equal(actual: unknown, expected: unknown, message = ""): void {
  check(actual === expected, `${message} expected ${String(expected)}, got ${String(actual)}`);
}

function deepEqual(actual: unknown, expected: unknown, message = ""): void {
  check(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${message} expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
  );
}

const track = (id: string, title = id, playlistItemId?: string): Track => ({
  id,
  source: "youtube",
  title,
  artist: "Artist",
  ...(playlistItemId ? { playlistItemId } : {}),
});

// Parsing rejects null, legacy bare Track[] arrays (v7), and malformed objects.
equal(parsePlaylistTrackCacheEntry(null), null, "null input");
equal(parsePlaylistTrackCacheEntry([track("a")]), null, "legacy bare Track[] rejected");
equal(parsePlaylistTrackCacheEntry({ tracks: "bad", complete: true, fetchedAt: 1 }), null, "bad tracks");
equal(parsePlaylistTrackCacheEntry({ tracks: [], complete: "yes", fetchedAt: 1 }), null, "bad complete");
equal(parsePlaylistTrackCacheEntry({ tracks: [], complete: true, fetchedAt: "now" }), null, "bad fetchedAt");

const valid = createPlaylistTrackCacheEntry([track("a")], true, 1000);
deepEqual(parsePlaylistTrackCacheEntry(valid), { tracks: [track("a")], complete: true, fetchedAt: 1000 }, "valid entry");

// Partial write (complete: false) against an existing complete entry merges without dropping existing tracks or complete: true.
const completeExisting = createPlaylistTrackCacheEntry([track("a"), track("b")], true, 1000);
const afterPartial = mergePlaylistTrackCacheEntry(completeExisting, [track("c"), track("a", "a-updated")], {
  complete: false,
  now: 2000,
});
equal(afterPartial.complete, true, "partial merge preserves complete: true");
equal(afterPartial.fetchedAt, 1000, "partial merge preserves original fetchedAt");
deepEqual(
  afterPartial.tracks.map((t) => [t.id, t.title]),
  [["a", "a-updated"], ["b", "b"], ["c", "c"]],
  "partial merge keeps existing tracks and updates duplicate id metadata",
);

// Partial write against null creates an incomplete entry.
const partialFromNull = mergePlaylistTrackCacheEntry(null, [track("a")], { complete: false, now: 3000 });
equal(partialFromNull.complete, false, "partial from null is incomplete");
equal(partialFromNull.fetchedAt, 3000, "partial from null sets fetchedAt");
deepEqual(partialFromNull.tracks.map((t) => t.id), ["a"], "partial from null keeps tracks");

// Complete write with replaceOnComplete: true replaces tracks wholesale (drops externally removed tracks).
const afterFullRefresh = mergePlaylistTrackCacheEntry(completeExisting, [track("b"), track("d")], {
  complete: true,
  replaceOnComplete: true,
  now: 5000,
});
equal(afterFullRefresh.complete, true, "full refresh is complete");
equal(afterFullRefresh.fetchedAt, 5000, "full refresh updates fetchedAt");
deepEqual(afterFullRefresh.tracks.map((t) => t.id), ["b", "d"], "full refresh drops externally removed track a");

// Failed continuation (complete: false) even with replaceOnComplete: true never clobbers a complete entry.
const afterFailedWalk = mergePlaylistTrackCacheEntry(completeExisting, [track("a")], {
  complete: false,
  replaceOnComplete: true,
  now: 6000,
});
equal(afterFailedWalk.complete, true, "failed walk preserves complete: true");
deepEqual(afterFailedWalk.tracks.map((t) => t.id), ["a", "b"], "failed walk does not truncate complete entry");

// Single-track optimistic sync against incomplete entry keeps complete: false and deduplicates.
const afterSync = mergePlaylistTrackCacheEntry(partialFromNull, [track("a"), track("z")], {
  complete: false,
  now: 4000,
});
equal(afterSync.complete, false, "sync on incomplete stays incomplete");
deepEqual(afterSync.tracks.map((t) => t.id), ["a", "z"], "sync appends missing track without duplicating");

// removeTrackFromCacheEntry preserves complete and fetchedAt.
const withItems = createPlaylistTrackCacheEntry(
  [track("a", "a", "item-1"), track("b", "b", "item-2")],
  true,
  1000,
);
const afterRemove = removeTrackFromCacheEntry(withItems, (item) => item.playlistItemId === "item-1");
equal(afterRemove.complete, true, "remove preserves complete");
equal(afterRemove.fetchedAt, 1000, "remove preserves fetchedAt");
deepEqual(afterRemove.tracks.map((t) => t.id), ["b"], "remove drops matching item");

// Merging an incoming track without playlistItemId preserves the cached track's playlistItemId
// so PlaylistView's "Remove from playlist" still has its setVideoId.
const afterLiveSync = mergePlaylistTrackCacheEntry(withItems, [track("a", "a-fresh")], {
  complete: false,
  now: 2500,
});
equal(
  afterLiveSync.tracks.find((t) => t.id === "a")?.playlistItemId,
  "item-1",
  "merge preserves existing playlistItemId when incoming omits it",
);
const afterNewItemId = mergePlaylistTrackCacheEntry(withItems, [track("a", "a", "item-99")], {
  complete: false,
  now: 2600,
});
equal(
  afterNewItemId.tracks.find((t) => t.id === "a")?.playlistItemId,
  "item-99",
  "merge updates playlistItemId when incoming supplies one",
);

// Freshness / TTL rules.
equal(shouldRefreshPlaylistCache(null, 1000), true, "null needs refresh");
equal(shouldRefreshPlaylistCache(partialFromNull, 3000), true, "incomplete always refreshes even at now");
equal(
  shouldRefreshPlaylistCache(completeExisting, 1000 + PLAYLIST_REFRESH_COOLDOWN_MS - 1),
  false,
  "complete within TTL skips refresh",
);
equal(
  shouldRefreshPlaylistCache(completeExisting, 1000 + PLAYLIST_REFRESH_COOLDOWN_MS),
  true,
  "complete at TTL triggers refresh",
);

console.log("playlistTrackCache: ok");
