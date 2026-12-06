/**
 * Self-check for the remembered-membership store. There is no test runner in this project, so
 * it runs through esbuild (already a Vite dependency) to resolve the extensionless imports:
 *
 *   npx esbuild src/player/playlistMembership.check.ts --bundle --platform=node --format=esm
 *     --outfile=check.mjs && node check.mjs
 *
 * Covers the parts that are easy to get wrong — pruning oldest-first and the re-insert that
 * keeps the order honest. Local membership is derived from storage rather than remembered,
 * so it is not exercised here.
 */
/* Hand-rolled rather than node:assert, so this file needs no Node type declarations and the
   app's `tsc --noEmit` keeps passing over it. */
export {};

function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(`FAILED: ${message}`);
}

function equal(actual: unknown, expected: unknown, message = ""): void {
  check(actual === expected, `${message} expected ${String(expected)}, got ${String(actual)}`);
}

function deepEqual(actual: unknown, expected: unknown): void {
  check(
    JSON.stringify(actual) === JSON.stringify(expected),
    `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
  );
}

const store = new Map<string, string>();
Object.assign(globalThis, {
  window: {},
  localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  },
});

const { forgetTrackInPlaylist, isTrackKnownInPlaylist, rememberTrackInPlaylist } = await import(
  "./playlistMembership.ts"
);

const track = (id: string) => ({ id, source: "youtube", title: id, artist: "" }) as never;
const playlist = (id: string) => ({ id, title: id }) as never;

// Unknown until something tells us otherwise.
equal(isTrackKnownInPlaylist(track("a"), playlist("p1")), false);

rememberTrackInPlaylist(track("a"), playlist("p1"));
equal(isTrackKnownInPlaylist(track("a"), playlist("p1")), true);
equal(isTrackKnownInPlaylist(track("a"), playlist("p2")), false);
equal(isTrackKnownInPlaylist(track("b"), playlist("p1")), false);

// A second playlist joins the same track rather than replacing it.
rememberTrackInPlaylist(track("a"), playlist("p2"));
equal(isTrackKnownInPlaylist(track("a"), playlist("p1")), true);
equal(isTrackKnownInPlaylist(track("a"), playlist("p2")), true);

// Recording twice is a no-op, not a duplicate.
rememberTrackInPlaylist(track("a"), playlist("p2"));
deepEqual(JSON.parse(store.get("ytc-playlist-membership-v1")!).a, ["p1", "p2"]);

forgetTrackInPlaylist(track("a"), playlist("p1"));
equal(isTrackKnownInPlaylist(track("a"), playlist("p1")), false);
equal(isTrackKnownInPlaylist(track("a"), playlist("p2")), true);

// Pruning drops the oldest tracks and keeps the newest, including the one just written.
for (let index = 0; index < 1200; index += 1) {
  rememberTrackInPlaylist(track(`t${index}`), playlist("p1"));
}
const pruned = JSON.parse(store.get("ytc-playlist-membership-v1")!);
equal(Object.keys(pruned).length, 1000);
equal(isTrackKnownInPlaylist(track("t1199"), playlist("p1")), true);
equal(isTrackKnownInPlaylist(track("t0"), playlist("p1")), false);

// Batch remembering playlist memberships
const { rememberTrackInPlaylists } = await import("./playlistMembership.ts");
rememberTrackInPlaylists(track("batch-track"), ["p1", "p2", "p3"]);
equal(isTrackKnownInPlaylist(track("batch-track"), playlist("p1")), true);
equal(isTrackKnownInPlaylist(track("batch-track"), playlist("p2")), true);
equal(isTrackKnownInPlaylist(track("batch-track"), playlist("p3")), true);
equal(isTrackKnownInPlaylist(track("batch-track"), playlist("p4")), false);

// VL prefix normalization
rememberTrackInPlaylist(track("vl-track"), playlist("VLPL100"));
equal(isTrackKnownInPlaylist(track("vl-track"), playlist("PL100")), true);
equal(isTrackKnownInPlaylist(track("vl-track"), playlist("VLPL100")), true);
forgetTrackInPlaylist(track("vl-track"), playlist("PL100"));
equal(isTrackKnownInPlaylist(track("vl-track"), playlist("PL100")), false);
equal(isTrackKnownInPlaylist(track("vl-track"), playlist("VLPL100")), false);

// Local playlist folder matching
const localTrack = (localPath: string) => ({ id: `local:${localPath}`, source: "local", localPath, title: "song" }) as never;
const localPlaylist = (localPaths: string[]) => ({ id: "local-playlist:lp1", kind: "local", title: "Local", localPaths }) as never;

equal(isTrackKnownInPlaylist(localTrack("C:/Music/Rock/song1.mp3"), localPlaylist(["C:/Music/Rock"])), true);
equal(isTrackKnownInPlaylist(localTrack("C:\\Music\\Rock\\song2.mp3"), localPlaylist(["C:/Music/Rock"])), true);
equal(isTrackKnownInPlaylist(localTrack("C:/Music/Pop/song3.mp3"), localPlaylist(["C:/Music/Rock"])), false);

// Excluded track inside a local playlist's folder must report false so it can be re-added.
store.set(
  "ytc-local-playlists-v1",
  JSON.stringify([
    {
      id: "local-playlist:lp-excluded",
      name: "Rock",
      paths: ["C:/Music/Rock"],
      excludedPaths: ["C:\\Music\\Rock\\removed.mp3"],
    },
  ]),
);
const excludedLocalPlaylist = {
  id: "local-playlist:lp-excluded",
  kind: "local",
  title: "Rock",
  localPaths: ["C:/Music/Rock"],
} as never;
equal(
  isTrackKnownInPlaylist(localTrack("C:/Music/Rock/removed.mp3"), excludedLocalPlaylist),
  false,
  "excluded track in folder is not treated as member",
);
equal(
  isTrackKnownInPlaylist(localTrack("C:/Music/Rock/kept.mp3"), excludedLocalPlaylist),
  true,
  "non-excluded track in same folder remains member",
);

// Membership mutation stream fires on remember (including repeats) and on forget — even when
// the track was not in localStorage (e.g. membership came from an in-memory playlist track set).
const { clearPlaylistMembership, onPlaylistMembershipMutation } = await import(
  "./playlistMembership.ts"
);
const events: Array<{ action: string; trackId: string; playlistIds: string[] }> = [];
const unsubscribe = onPlaylistMembershipMutation((mutation) => {
  events.push(mutation);
});

rememberTrackInPlaylist(track("sub-1"), playlist("VLPL42"));
rememberTrackInPlaylists(track("sub-2"), ["PL1", "VLPL2"]);
rememberTrackInPlaylists(track("sub-2"), ["PL1"]);
forgetTrackInPlaylist(track("never-in-storage"), playlist("VLPL42"));
forgetTrackInPlaylist(track("sub-1"), playlist("PL42"));
unsubscribe();
rememberTrackInPlaylist(track("sub-3"), playlist("PL99"));

deepEqual(events, [
  { action: "remember", trackId: "sub-1", playlistIds: ["VLPL42"] },
  { action: "remember", trackId: "sub-2", playlistIds: ["PL1", "VLPL2"] },
  { action: "remember", trackId: "sub-2", playlistIds: ["PL1"] },
  { action: "forget", trackId: "never-in-storage", playlistIds: ["VLPL42"] },
  { action: "forget", trackId: "sub-1", playlistIds: ["PL42"] },
]);

// Clearing membership wipes remembered YouTube entries on sign-out / account switch.
clearPlaylistMembership();
equal(isTrackKnownInPlaylist(track("sub-2"), playlist("PL1")), false);
equal(isTrackKnownInPlaylist(track("sub-3"), playlist("PL99")), false);

// Settings -> Clear Cache clears remembered YouTube memberships via onClearCache.
const { clearCache } = await import("../internal/cache.ts");
rememberTrackInPlaylist(track("clear-cache-track"), playlist("PL50"));
equal(isTrackKnownInPlaylist(track("clear-cache-track"), playlist("PL50")), true);
await clearCache().catch(() => {});
equal(isTrackKnownInPlaylist(track("clear-cache-track"), playlist("PL50")), false);

console.log("playlistMembership: ok");
