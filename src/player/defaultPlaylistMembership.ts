import type { Playlist, Track } from "../datasource/types";
import type { LibraryStatus } from "./LibraryController";
import { isLocalPlaylist } from "./localPlaylists";
import { barePlaylistId, type PlaylistMembershipMutation } from "./playlistMembership";

export interface LoadedDefaultPlaylistTracks {
  playlistId: string;
  trackIds: ReadonlySet<string>;
  /** Tracks removed in-app during this playlist's lifetime; blocks stale refreshes from resurrecting them. */
  forgottenIds: ReadonlySet<string>;
}

export interface CheckedDefaultPlaylistMembership {
  trackId: string;
  playlistId: string;
  isIn: boolean;
}

/**
 * True when remote playlist membership can be checked against cache or YouTube.
 *
 * Allows `"loading"` and `"error"` whenever a cached library is present — matching
 * `LibraryController.addTrackToPlaylist`, which can still answer `"already-present"` from
 * cached playlist tracks during startup sync or while offline.
 */
export function canCheckRemoteDefaultPlaylist(
  status: LibraryStatus,
  hasLibrary: boolean,
): boolean {
  if (!hasLibrary) return false;
  return status !== "signed-out" && status !== "restoring" && status !== "authorizing";
}

export function applyLoadedPlaylistTracks(
  prev: LoadedDefaultPlaylistTracks | null,
  playlistId: string,
  tracks: readonly Track[],
): LoadedDefaultPlaylistTracks {
  const samePlaylist =
    prev !== null && barePlaylistId(prev.playlistId) === barePlaylistId(playlistId);
  const forgottenIds = samePlaylist ? prev.forgottenIds : new Set<string>();
  const trackIds = new Set<string>();
  for (const track of tracks) {
    if (!forgottenIds.has(track.id)) {
      trackIds.add(track.id);
    }
  }
  return { playlistId, trackIds, forgottenIds };
}

export function applyMembershipMutationToLoadedTracks(
  prev: LoadedDefaultPlaylistTracks | null,
  mutation: PlaylistMembershipMutation,
): LoadedDefaultPlaylistTracks | null {
  if (!prev) return prev;
  const targetBare = barePlaylistId(prev.playlistId);
  if (!mutation.playlistIds.some((id) => barePlaylistId(id) === targetBare)) {
    return prev;
  }

  const hasTrack = prev.trackIds.has(mutation.trackId);
  const wasForgotten = prev.forgottenIds.has(mutation.trackId);

  if (mutation.action === "remember") {
    if (hasTrack && !wasForgotten) return prev;
    const nextTracks = new Set(prev.trackIds);
    nextTracks.add(mutation.trackId);
    let nextForgotten: ReadonlySet<string> = prev.forgottenIds;
    if (wasForgotten) {
      const updatedForgotten = new Set(prev.forgottenIds);
      updatedForgotten.delete(mutation.trackId);
      nextForgotten = updatedForgotten;
    }
    return { playlistId: prev.playlistId, trackIds: nextTracks, forgottenIds: nextForgotten };
  }

  if (!hasTrack && wasForgotten) return prev;
  const nextTracks = new Set(prev.trackIds);
  nextTracks.delete(mutation.trackId);
  const nextForgotten = new Set(prev.forgottenIds);
  nextForgotten.add(mutation.trackId);
  return { playlistId: prev.playlistId, trackIds: nextTracks, forgottenIds: nextForgotten };
}

export function clearCheckedMembershipOnForget(
  prev: CheckedDefaultPlaylistMembership | null,
  mutation: PlaylistMembershipMutation,
): CheckedDefaultPlaylistMembership | null {
  if (!prev || mutation.action !== "forget" || prev.trackId !== mutation.trackId) {
    return prev;
  }
  const prevBare = barePlaylistId(prev.playlistId);
  return mutation.playlistIds.some((id) => barePlaylistId(id) === prevBare) ? null : prev;
}

export function resolveDefaultPlaylistMembership(params: {
  track: Track | null;
  playlist: Playlist | null;
  libraryStatus: LibraryStatus;
  loadedTracks: LoadedDefaultPlaylistTracks | null;
  checkedMembership: CheckedDefaultPlaylistMembership | null;
  isLocallyKnown: boolean;
}): boolean {
  const { track, playlist, libraryStatus, loadedTracks, checkedMembership, isLocallyKnown } = params;
  if (!track || !playlist) return false;

  if (isLocalPlaylist(playlist) || track.source === "local") {
    return isLocallyKnown;
  }

  if (libraryStatus === "signed-out") return false;

  const targetBare = barePlaylistId(playlist.id);
  const matchingLoaded =
    loadedTracks && barePlaylistId(loadedTracks.playlistId) === targetBare ? loadedTracks : null;

  const matchingChecked =
    checkedMembership
    && checkedMembership.trackId === track.id
    && barePlaylistId(checkedMembership.playlistId) === targetBare
      ? checkedMembership
      : null;

  // Once the playlist's actual track list has loaded, trust it over stale localStorage entries
  // (e.g. a song removed externally on YouTube Music web/mobile).
  if (matchingLoaded) {
    if (matchingLoaded.trackIds.has(track.id)) return true;
    if (matchingChecked?.isIn && !matchingLoaded.forgottenIds.has(track.id)) return true;
    return false;
  }

  if (isLocallyKnown) return true;
  return matchingChecked?.isIn ?? false;
}

export function shouldCheckRemoteDefaultPlaylistTrack(params: {
  track: Track | null;
  playlist: Playlist | null;
  canQueryRemote: boolean;
  isCurrentTrackInPlaylist: boolean;
  isForgottenInLoadedPlaylist: boolean;
}): boolean {
  const {
    track,
    playlist,
    canQueryRemote,
    isCurrentTrackInPlaylist,
    isForgottenInLoadedPlaylist,
  } = params;
  if (!track || !playlist || !canQueryRemote) return false;
  if (track.source !== "youtube" || isLocalPlaylist(playlist)) return false;
  if (isCurrentTrackInPlaylist || isForgottenInLoadedPlaylist) return false;
  return true;
}
