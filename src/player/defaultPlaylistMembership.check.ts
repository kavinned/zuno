/**
 * Self-check for default-playlist membership reconciliation used by TrackInfo.
 */
export {};

import type { Playlist, Track } from "../datasource/types";
import {
  applyLoadedPlaylistTracks,
  applyMembershipMutationToLoadedTracks,
  canCheckRemoteDefaultPlaylist,
  clearCheckedMembershipOnForget,
  resolveDefaultPlaylistMembership,
  shouldCheckRemoteDefaultPlaylistTrack,
} from "./defaultPlaylistMembership";

function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(`FAILED: ${message}`);
}

function equal(actual: unknown, expected: unknown, message = ""): void {
  check(actual === expected, `${message} expected ${String(expected)}, got ${String(actual)}`);
}

const ytTrack = (id: string): Track => ({ id, source: "youtube", title: id, artist: "" });
const localTrack = (localPath: string): Track => ({
  id: `local:${localPath}`,
  source: "local",
  localPath,
  title: localPath,
  artist: "",
});
const ytPlaylist = (id: string): Playlist => ({ id, title: id, owner: "", kind: "playlist" });
const localPlaylist = (id: string): Playlist => ({ id, title: id, owner: "", kind: "local" });

// Readiness allows cached-library "loading" and "error", blocks "signed-out"/"restoring"/"authorizing".
equal(canCheckRemoteDefaultPlaylist("ready", true), true, "ready with library");
equal(canCheckRemoteDefaultPlaylist("loading", true), true, "loading with cached library");
equal(canCheckRemoteDefaultPlaylist("error", true), true, "error/offline with cached library");
equal(canCheckRemoteDefaultPlaylist("loading", false), false, "loading without library");
equal(canCheckRemoteDefaultPlaylist("restoring", true), false, "restoring before cookie load");
equal(canCheckRemoteDefaultPlaylist("authorizing", true), false, "authorizing");
equal(canCheckRemoteDefaultPlaylist("signed-out", true), false, "signed-out");

// Stale localStorage does not override an authoritative loaded playlist that lacks the track.
const loaded = applyLoadedPlaylistTracks(null, "VLPL1", [ytTrack("keep")]);
equal(
  resolveDefaultPlaylistMembership({
    track: ytTrack("removed-externally"),
    playlist: ytPlaylist("PL1"),
    libraryStatus: "ready",
    loadedTracks: loaded,
    checkedMembership: null,
    isLocallyKnown: true,
  }),
  false,
  "loaded playlist overrides stale localStorage",
);
equal(
  resolveDefaultPlaylistMembership({
    track: ytTrack("keep"),
    playlist: ytPlaylist("PL1"),
    libraryStatus: "ready",
    loadedTracks: loaded,
    checkedMembership: null,
    isLocallyKnown: false,
  }),
  true,
  "track present in loaded playlist matches across VL prefix",
);

// Before loadedTracks arrives, localStorage fallback still works.
equal(
  resolveDefaultPlaylistMembership({
    track: ytTrack("remembered"),
    playlist: ytPlaylist("PL1"),
    libraryStatus: "loading",
    loadedTracks: null,
    checkedMembership: null,
    isLocallyKnown: true,
  }),
  true,
  "localStorage used while playlist tracks not yet loaded",
);

// Signed-out never leaks YouTube membership red state, but local playlists remain exact.
equal(
  resolveDefaultPlaylistMembership({
    track: ytTrack("keep"),
    playlist: ytPlaylist("PL1"),
    libraryStatus: "signed-out",
    loadedTracks: loaded,
    checkedMembership: { trackId: "keep", playlistId: "PL1", isIn: true },
    isLocallyKnown: true,
  }),
  false,
  "signed-out clears remote membership",
);
equal(
  resolveDefaultPlaylistMembership({
    track: localTrack("C:/Music/a.mp3"),
    playlist: localPlaylist("local-playlist:1"),
    libraryStatus: "signed-out",
    loadedTracks: null,
    checkedMembership: null,
    isLocallyKnown: true,
  }),
  true,
  "local playlist still works when signed out",
);

// In-app forget prevents a stale in-flight background refresh from resurrecting the track.
const afterForget = applyMembershipMutationToLoadedTracks(loaded, {
  action: "forget",
  trackId: "keep",
  playlistIds: ["PL1"],
});
equal(afterForget?.trackIds.has("keep"), false, "forget removes track");
const afterStaleRefresh = applyLoadedPlaylistTracks(afterForget, "VLPL1", [
  ytTrack("keep"),
  ytTrack("other"),
]);
equal(afterStaleRefresh.trackIds.has("keep"), false, "stale refresh does not resurrect forgotten track");
equal(afterStaleRefresh.trackIds.has("other"), true, "refresh still adds other tracks");

// Re-adding a previously forgotten track clears the tombstone and restores membership.
const afterReAdd = applyMembershipMutationToLoadedTracks(afterStaleRefresh, {
  action: "remember",
  trackId: "keep",
  playlistIds: ["VLPL1"],
});
equal(afterReAdd?.trackIds.has("keep"), true, "remember restores track");
equal(afterReAdd?.forgottenIds.has("keep"), false, "remember clears tombstone");

// Forget clears matching checkedMembership and preserves non-matching entries.
equal(
  clearCheckedMembershipOnForget(
    { trackId: "keep", playlistId: "VLPL1", isIn: true },
    { action: "forget", trackId: "keep", playlistIds: ["PL1"] },
  ),
  null,
  "forget clears matching checkedMembership",
);
check(
  clearCheckedMembershipOnForget(
    { trackId: "keep", playlistId: "PL2", isIn: true },
    { action: "forget", trackId: "keep", playlistIds: ["PL1"] },
  ) !== null,
  "forget preserves checkedMembership for other playlists",
);

// Remote per-track check runs when a YouTube track is not currently resolved as in-playlist,
// including after loaded playlist tracks override stale localStorage to false, but not when
// the track was explicitly forgotten in-app.
equal(
  shouldCheckRemoteDefaultPlaylistTrack({
    track: ytTrack("restored"),
    playlist: ytPlaylist("PL1"),
    canQueryRemote: true,
    isCurrentTrackInPlaylist: false,
    isForgottenInLoadedPlaylist: false,
  }),
  true,
  "checks restored YouTube track not yet confirmed in default playlist",
);
equal(
  shouldCheckRemoteDefaultPlaylistTrack({
    track: ytTrack("restored"),
    playlist: ytPlaylist("PL1"),
    canQueryRemote: true,
    isCurrentTrackInPlaylist: true,
    isForgottenInLoadedPlaylist: false,
  }),
  false,
  "skips check when track is already confirmed in default playlist",
);
equal(
  shouldCheckRemoteDefaultPlaylistTrack({
    track: ytTrack("removed-in-app"),
    playlist: ytPlaylist("PL1"),
    canQueryRemote: true,
    isCurrentTrackInPlaylist: false,
    isForgottenInLoadedPlaylist: true,
  }),
  false,
  "skips check immediately after in-app removal so it does not race YouTube mutation",
);
equal(
  shouldCheckRemoteDefaultPlaylistTrack({
    track: ytTrack("restored"),
    playlist: ytPlaylist("PL1"),
    canQueryRemote: false,
    isCurrentTrackInPlaylist: false,
    isForgottenInLoadedPlaylist: false,
  }),
  false,
  "skips check while remote queries are gated",
);
equal(
  shouldCheckRemoteDefaultPlaylistTrack({
    track: localTrack("C:/Music/a.mp3"),
    playlist: ytPlaylist("PL1"),
    canQueryRemote: true,
    isCurrentTrackInPlaylist: false,
    isForgottenInLoadedPlaylist: false,
  }),
  false,
  "skips check for non-YouTube tracks",
);
equal(
  shouldCheckRemoteDefaultPlaylistTrack({
    track: ytTrack("restored"),
    playlist: localPlaylist("local-playlist:1"),
    canQueryRemote: true,
    isCurrentTrackInPlaylist: false,
    isForgottenInLoadedPlaylist: false,
  }),
  false,
  "skips check for local playlists",
);

console.log("defaultPlaylistMembership: ok");
