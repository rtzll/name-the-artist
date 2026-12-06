import { useEffect, useRef, useState } from "react";
import {
  Disc3,
  FolderOpen,
  Headphones,
  ListMusic,
  Play,
  Users,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { play, setEnabled, unlock } from "cuelume";
import { useRoom } from "../client";
import { reportHostFailure, requestHost } from "../host-api";
import { handleNextRoundKey } from "../next-round-shortcut";
import { getRoundCue } from "../round-cue";
import { attachOrbAudio } from "../orb/audio";
import { ParticleOrb } from "../orb/particle-orb";
import { Notice, OptionField, RoundPanel, Sleeve, Standings } from "../game-ui";
import { Badge } from "../fluid/ui/badge";
import { Button } from "../fluid/ui/button";
import { Input } from "../fluid/ui/input";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "../fluid/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../fluid/ui/dialog";
import { Field, FieldLabel } from "../fluid/ui/field";
import { InputCopy } from "../fluid/ui/input-copy";
import { Switch } from "../fluid/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../fluid/ui/table";
import { ROUND_MS, SOLO_ID, type GameMode } from "../../src/shared/game";
import type { Track } from "../../src/host/library";

type LibraryInfo = {
  tracks: Track[];
  joinUrls: string[];
  nativeDialog: boolean;
};
type ImportResult = { scanned: number; errors: string[]; cancelled?: boolean };
type PreparedRound = { id: string; trackId: string };

// Start with sounds on for installs that carried forward the original off setting.
const interfaceSoundsKey = "nta-interface-sounds";

function waitForMedia(audio: HTMLAudioElement, event: string) {
  return new Promise<void>((resolve, reject) => {
    function cleanup() {
      clearTimeout(timer);
      audio.removeEventListener(event, ready);
      audio.removeEventListener("error", failed);
    }
    function ready() {
      cleanup();
      resolve();
    }
    function failed() {
      cleanup();
      reject(new Error("This audio file could not be played."));
    }
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("The audio file took too long to load."));
    }, 8000);
    audio.addEventListener(event, ready, { once: true });
    audio.addEventListener("error", failed, { once: true });
  });
}

export default function Host() {
  const [token, setToken] = useState<string | null>(null);
  const [info, setInfo] = useState<LibraryInfo>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [importFeedback, setImportFeedback] = useState<{
    message: string;
    status: "error" | "info";
  }>();
  const [roundLimit, setRoundLimit] = useState(5);
  const [address, setAddress] = useState("");
  const [sound, setSound] = useState(true);
  // Silences clips and interface sounds for this tab (`#host=…&mute=1`), for
  // automated testing. Leaves the saved sound setting alone.
  const [muted, setMuted] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const nextRoundButton = useRef<HTMLButtonElement>(null);
  const libraryTitle = useRef<HTMLHeadingElement>(null);
  const stopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skipped = useRef(new Set<string>());
  const playingRound = useRef<string | undefined>(undefined);
  const {
    room,
    connected,
    locked,
    answer,
    offset,
    error: roomError,
  } = useRoom(token ? `host=${token}` : "");
  const active = room?.phase === "playing";
  const mode = room?.mode;
  const canUseNextRoundShortcut =
    room?.phase === "reveal" && !room.complete && !confirmReset;

  useEffect(() => {
    if (!canUseNextRoundShortcut) return;
    const onKeyDown = (event: KeyboardEvent) =>
      handleNextRoundKey(event, nextRoundButton.current);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canUseNextRoundShortcut]);

  useEffect(() => {
    const params = new URLSearchParams(location.hash.slice(1));
    const host = params.get("host") || sessionStorage.getItem("nta-host") || "";
    if (params.get("mute") === "1") sessionStorage.setItem("nta-mute", "1");
    const mute = sessionStorage.getItem("nta-mute") === "1";
    if (host) {
      sessionStorage.setItem("nta-host", host);
      history.replaceState(null, "", location.pathname);
    }
    setToken(host);
    setMuted(mute);
    const enabled = localStorage.getItem(interfaceSoundsKey) !== "off";
    setSound(enabled);
    setEnabled(enabled && !mute);
  }, []);

  function api<T = unknown>(path: string, body?: unknown) {
    return requestHost<T>(path, token, body);
  }
  async function refresh() {
    const data = await api<LibraryInfo>("host");
    setInfo(data);
    setAddress((previous) =>
      data.joinUrls.includes(previous) ? previous : data.joinUrls[0] || "",
    );
  }
  useEffect(() => {
    if (token) void refresh().catch((err: Error) => setError(err.message));
  }, [token]);
  useEffect(() => {
    if (active) {
      playingRound.current = room.round?.id;
      return;
    }

    const finishedRound = playingRound.current;
    if (!finishedRound) return;
    playingRound.current = undefined;
    audio.current?.pause();
    if (stopTimer.current) clearTimeout(stopTimer.current);

    if (room?.round?.id !== finishedRound) return;
    const cue = getRoundCue(room.reveal, sound);
    if (cue) play(cue, { volume: 0.25 });
  }, [active, room, sound]);
  useEffect(
    () => () => {
      if (stopTimer.current) clearTimeout(stopTimer.current);
    },
    [],
  );

  async function run(action: string, work: () => Promise<void>) {
    setBusy(action);
    setError("");
    setNotice("");
    setImportFeedback(undefined);
    try {
      await work();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Something went wrong. Try again.",
      );
    } finally {
      setBusy("");
    }
  }
  function importMusic(path?: string, asOneArtist = false) {
    if (sound) void unlock();
    return run("import", async () => {
      const result = await api<ImportResult>(path ? "import" : "folder", {
        asOneArtist,
        paths: path ? [path] : undefined,
      });
      if (result.cancelled) return;
      await refresh();
      if (result.errors.length) {
        setImportFeedback({
          message: result.errors.join("\n"),
          status: "error",
        });
      } else if (!result.scanned) {
        setImportFeedback({
          message: "No supported audio files were found in those folders.",
          status: "info",
        });
      } else if (sound) {
        play("success", { volume: 0.25 });
      }
    });
  }
  function configure(nextMode: GameMode) {
    if (sound && nextMode === "solo") void unlock();
    if (nextMode === "solo" && audio.current) attachOrbAudio(audio.current);
    return run(nextMode === "solo" ? "round" : "setup", async () => {
      await api("game", { mode: nextMode, roundLimit });
      skipped.current.clear();
      if (nextMode === "solo") await playRound();
      else await refresh();
    });
  }
  function reset() {
    return run("reset", async () => {
      await api("reset", {});
      audio.current?.pause();
      skipped.current.clear();
      setConfirmReset(false);
      await refresh();
    });
  }
  function startRound() {
    if (sound) void unlock();
    // Inside the click, so the audio context is allowed to start.
    if (audio.current) attachOrbAudio(audio.current);
    return run("round", playRound);
  }
  async function playRound() {
    const element = audio.current;
    if (!element) return;
    const round = await api<PreparedRound>("prepare", {
      skip: [...skipped.current],
    });
    let stage = "load";
    try {
      const loaded = waitForMedia(element, "loadeddata");
      element.src = `/api/audio/${round.trackId}?host=${token}`;
      element.load();
      await loaded;
      const latestStart = Math.max(0, element.duration - ROUND_MS / 1000 - 0.5);
      if (Number.isFinite(latestStart) && latestStart > 0.1) {
        stage = "seek";
        const seek = waitForMedia(element, "seeked");
        element.currentTime = 0.1 + Math.random() * (latestStart - 0.1);
        await seek;
      }
      stage = "play";
      await element.play();
    } catch (err) {
      element.pause();
      reportHostFailure("audio", stage, {
        trackId: round.trackId,
        errorName: err instanceof Error ? err.name : undefined,
        mediaError: element.error?.code,
        readyState: element.readyState,
        networkState: element.networkState,
      });
      skipped.current.add(round.trackId);
      const track = info?.tracks.find((entry) => entry.id === round.trackId);
      throw new Error(
        `Could not play ${track ? `“${track.title}”` : "this track"}. Start the round again to try another track.`,
        { cause: err },
      );
    }
    try {
      await api("start", { id: round.id });
      if (stopTimer.current) clearTimeout(stopTimer.current);
      stopTimer.current = setTimeout(() => element.pause(), ROUND_MS);
    } catch (err) {
      element.pause();
      throw err;
    }
  }

  const tracks = info?.tracks ?? [];
  const artistCount = new Set(tracks.map((track) => track.artist)).size;
  const canPlay = artistCount >= 2;
  const onlineCount = room?.connected.length ?? 0;
  const gameTitle = room?.complete
    ? "Game complete"
    : mode === "solo"
      ? "Solo practice"
      : "Listening room";
  const soloScore =
    room?.players.find((player) => player.id === SOLO_ID)?.score ?? 0;
  const newGame = (
    <Button type="button" disabled={!!busy} onClick={() => void reset()}>
      New game
    </Button>
  );

  return (
    <main className="host-app" data-game-mode={mode ?? undefined}>
      <audio ref={audio} preload="auto" muted={muted} />
      <ParticleOrb
        playing={active}
        endsAt={room?.endsAt ?? 0}
        offset={offset.current}
      />
      <div className="app-frame workspace">
        {error || roomError ? (
          <Notice status="error">{error || roomError}</Notice>
        ) : info && room && !connected ? (
          <Notice>Reconnecting to your game…</Notice>
        ) : null}
        {notice && (
          <Notice key={notice} dismissible>
            {notice}
          </Notice>
        )}
        {!info || !room ? (
          <Card aria-live="polite">
            <CardHeader>
              <CardTitle role="heading" aria-level={2}>
                {error
                  ? "Couldn’t open your library"
                  : token === ""
                    ? "Open Name the Artist"
                    : "Opening your library"}
              </CardTitle>
              {(error || token === "") && (
                <CardDescription>
                  {error
                    ? "Reopen the app to reconnect to your library."
                    : "Use the desktop app to start a game. To join, scan the host’s QR code."}
                </CardDescription>
              )}
            </CardHeader>
          </Card>
        ) : !mode ? (
          <div className="workspace-grid workspace-setup">
            <Sleeve>
              <h1 className="sleeve-title">Name that artist.</h1>
              <p className="sleeve-description">
                A short clip. One artist to guess. Play with your music library.
              </p>
              {canPlay && (
                <div className="stage-actions">
                  <Button
                    type="button"
                    leadingIcon={Headphones}
                    loading={busy === "round"}
                    disabled={!!busy}
                    onClick={() => void configure("solo")}
                  >
                    Play solo
                  </Button>
                  <Button
                    type="button"
                    variant="tertiary"
                    leadingIcon={Users}
                    disabled={!!busy}
                    onClick={() => void configure("group")}
                  >
                    Host on Wi-Fi
                  </Button>
                </div>
              )}
            </Sleeve>
            <aside className="card-stack" aria-label="Game setup">
              <Card>
                <CardHeader>
                  <div className="card-line">
                    <CardTitle role="heading" aria-level={2}>
                      Music library
                    </CardTitle>
                    <Disc3
                      className="text-muted-foreground"
                      size={16}
                      aria-hidden
                    />
                  </div>
                  <CardDescription>
                    {canPlay
                      ? "Choose folders on your Mac."
                      : "Add music from at least two artists to start."}{" "}
                    Your original files stay in place.
                  </CardDescription>
                </CardHeader>
                <CardContent className="card-stack">
                  <p className="sr-only" role="status">
                    {tracks.length > 0 &&
                      `${tracks.length} ${tracks.length === 1 ? "track" : "tracks"} from ${artistCount} ${artistCount === 1 ? "artist" : "artists"}`}
                  </p>
                  {tracks.length > 0 && (
                    <div className="library-counts">
                      <div>
                        <strong>{tracks.length.toLocaleString()}</strong>
                        <span>Tracks</span>
                      </div>
                      <div>
                        <strong>{artistCount.toLocaleString()}</strong>
                        <span>Artists</span>
                      </div>
                    </div>
                  )}
                  {info.nativeDialog ? (
                    <Button
                      variant={canPlay ? "secondary" : "primary"}
                      leadingIcon={FolderOpen}
                      type="button"
                      className="w-full"
                      loading={busy === "import"}
                      disabled={!!busy}
                      onClick={() => void importMusic()}
                    >
                      Choose folders
                    </Button>
                  ) : (
                    <form
                      className="card-stack"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void importMusic(
                          String(new FormData(event.currentTarget).get("path")),
                        );
                      }}
                    >
                      <Field>
                        <FieldLabel htmlFor="folder-path">
                          Folder path
                        </FieldLabel>
                        <Input id="folder-path" name="path" required />
                      </Field>
                      <Button
                        type="submit"
                        variant={canPlay ? "secondary" : "primary"}
                        loading={busy === "import"}
                        disabled={!!busy}
                      >
                        Add folder
                      </Button>
                    </form>
                  )}
                  {importFeedback && (
                    <Notice status={importFeedback.status}>
                      {importFeedback.message}
                    </Notice>
                  )}
                </CardContent>
                {tracks.length > 0 && (
                  <CardFooter>
                    <Dialog>
                      <DialogTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          leadingIcon={ListMusic}
                        >
                          Browse tracks
                        </Button>
                      </DialogTrigger>
                      <DialogContent
                        size="lg"
                        className="max-h-[85dvh] overflow-y-auto"
                        onOpenAutoFocus={(event) => {
                          event.preventDefault();
                          libraryTitle.current?.focus();
                        }}
                      >
                        <DialogHeader>
                          <DialogTitle ref={libraryTitle} tabIndex={-1}>
                            Music library
                          </DialogTitle>
                          <DialogDescription>
                            {tracks.length} tracks from {artistCount} artists
                          </DialogDescription>
                        </DialogHeader>
                        {info.nativeDialog && (
                          <DialogClose asChild>
                            <Button
                              type="button"
                              variant="secondary"
                              leadingIcon={FolderOpen}
                              disabled={!!busy}
                              onClick={() => void importMusic(undefined, true)}
                            >
                              Import as one artist
                            </Button>
                          </DialogClose>
                        )}
                        <Table aria-label="Library tracks" className="w-full">
                          <TableHeader>
                            <TableRow>
                              <TableHead>Track</TableHead>
                              <TableHead>Format</TableHead>
                              <TableHead>
                                <span className="sr-only">Actions</span>
                              </TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {tracks.map((track) => (
                              <TableRow key={track.id}>
                                <TableCell className="wrap-anywhere">
                                  <div>{track.title}</div>
                                  <div className="text-muted-foreground">
                                    {track.artist}
                                  </div>
                                </TableCell>
                                <TableCell>
                                  <Badge color="gray" size="compact">
                                    {track.format.toUpperCase()}
                                  </Badge>
                                </TableCell>
                                <TableCell className="text-right">
                                  <Button
                                    variant="ghost"
                                    size="compact"
                                    type="button"
                                    disabled={!!busy}
                                    aria-label={`Remove ${track.title}, ${track.artist}, ${track.format}`}
                                    onClick={() =>
                                      void run("remove", async () => {
                                        await api("remove-track", {
                                          id: track.id,
                                        });
                                        await refresh();
                                        setNotice(
                                          "Removed from the library. The original file stays on your Mac.",
                                        );
                                      })
                                    }
                                  >
                                    Remove
                                  </Button>
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </DialogContent>
                    </Dialog>
                  </CardFooter>
                )}
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle role="heading" aria-level={2}>
                    Settings
                  </CardTitle>
                </CardHeader>
                <CardContent className="card-stack">
                  <OptionField
                    id="rounds"
                    label="Rounds"
                    value={String(roundLimit)}
                    onChange={(value) => setRoundLimit(Number(value))}
                    disabled={!!busy}
                    description={
                      canPlay && tracks.length < roundLimit
                        ? `Your library has enough tracks for ${tracks.length} rounds.`
                        : undefined
                    }
                    options={[5, 10, 20].map((count) => ({
                      value: String(count),
                      label: `${count} rounds`,
                    }))}
                  />
                  <Switch
                    label="Interface sounds"
                    checked={sound}
                    onToggle={() => {
                      const enabled = !sound;
                      setSound(enabled);
                      setEnabled(enabled && !muted);
                      localStorage.setItem(
                        interfaceSoundsKey,
                        enabled ? "on" : "off",
                      );
                      if (enabled) play("tap", { volume: 0.25 });
                    }}
                  />
                </CardContent>
              </Card>
            </aside>
          </div>
        ) : (
          <>
            <div className="page-heading">
              <div className="grid gap-1.5">
                <h1
                  className={mode === "solo" ? "solo-title" : "display-title"}
                >
                  {gameTitle}
                </h1>
                <p className="muted-copy">
                  {mode === "solo"
                    ? `Total score · ${soloScore.toLocaleString()} pts`
                    : `Wi-Fi game · ${room.roundLimit} rounds`}
                </p>
              </div>
              {room.complete ? (
                mode === "group" && newGame
              ) : (
                <Dialog open={confirmReset} onOpenChange={setConfirmReset}>
                  <DialogTrigger asChild>
                    <Button variant="ghost" type="button" disabled={!!busy}>
                      End game
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>End this game?</DialogTitle>
                      <DialogDescription>
                        The room will close and the current scores will be
                        cleared.
                      </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                      <DialogClose asChild>
                        <Button variant="secondary" type="button">
                          Keep playing
                        </Button>
                      </DialogClose>
                      <Button
                        variant="destructive"
                        type="button"
                        loading={busy === "reset"}
                        onClick={() => void reset()}
                      >
                        End game
                      </Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              )}
            </div>
            <div className={mode === "group" ? "workspace-grid" : undefined}>
              <div className="card-stack">
                {room.phase === "lobby" && mode === "solo" ? (
                  <Card>
                    {busy === "round" ? (
                      <CardContent role="status">Loading excerpt…</CardContent>
                    ) : (
                      <CardContent>
                        <Button
                          type="button"
                          leadingIcon={Play}
                          disabled={!!busy || !connected}
                          onClick={startRound}
                        >
                          {error ? "Try again" : "Start round"}
                        </Button>
                      </CardContent>
                    )}
                  </Card>
                ) : room.phase === "lobby" ? (
                  <Card>
                    <CardHeader>
                      <div className="card-line">
                        <CardTitle role="heading" aria-level={2}>
                          Invite players
                        </CardTitle>
                        <Badge
                          variant="dot"
                          color={onlineCount ? "emerald" : "gray"}
                        >
                          {onlineCount} connected
                        </Badge>
                      </div>
                      <CardDescription>
                        Have everyone join the same Wi-Fi and scan this code.
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      {address ? (
                        <div className="invite-layout">
                          <div className="qr-code">
                            <QRCodeSVG
                              value={address}
                              size={152}
                              marginSize={2}
                              title="Scan to join this game"
                            />
                          </div>
                          <div className="card-stack min-w-0">
                            <InputCopy
                              value={address}
                              label="Invite link"
                              variant="button"
                            />
                            {info.joinUrls.length > 1 && (
                              <OptionField
                                id="network"
                                label="Network address"
                                value={address}
                                onChange={setAddress}
                                options={info.joinUrls.map((url) => ({
                                  value: url,
                                  label: new URL(url).host,
                                }))}
                              />
                            )}
                            <p className="muted-copy">
                              Wait until everyone is connected, then start the
                              first round.
                            </p>
                          </div>
                        </div>
                      ) : (
                        <Notice>
                          Connect the Mac to Wi-Fi to get an invite link.{" "}
                          <Button
                            type="button"
                            variant="ghost"
                            size="compact"
                            onClick={() => void run("refresh", refresh)}
                          >
                            Refresh
                          </Button>
                        </Notice>
                      )}
                    </CardContent>
                    <CardFooter>
                      <Button
                        type="button"
                        leadingIcon={Play}
                        loading={busy === "round"}
                        disabled={!!busy || !connected || !onlineCount}
                        onClick={startRound}
                      >
                        {busy === "round" ? "Loading excerpt" : "Start round"}
                      </Button>
                    </CardFooter>
                  </Card>
                ) : (
                  <Card>
                    <CardContent
                      className={
                        mode === "solo"
                          ? "px-5 pt-5 sm:px-7 sm:pt-7"
                          : undefined
                      }
                    >
                      <RoundPanel
                        room={room}
                        playerId={mode === "solo" ? SOLO_ID : undefined}
                        connected={connected}
                        offset={offset.current}
                        locked={locked}
                        answer={answer}
                      />
                    </CardContent>
                    {room.complete && mode === "solo" ? (
                      <CardFooter className="justify-end px-5 pt-5 sm:px-7">
                        {newGame}
                      </CardFooter>
                    ) : (
                      ((!active && !room.complete) ||
                        (active && mode === "group")) && (
                        <CardFooter
                          className={
                            mode === "solo"
                              ? "justify-end px-5 pt-5 sm:px-7"
                              : undefined
                          }
                        >
                          {active ? (
                            <Button
                              type="button"
                              variant="tertiary"
                              disabled={!!busy}
                              onClick={() =>
                                void run("end", async () => {
                                  await api("end", {});
                                })
                              }
                            >
                              Reveal artist
                            </Button>
                          ) : (
                            <Button
                              ref={nextRoundButton}
                              type="button"
                              leadingIcon={Play}
                              aria-keyshortcuts="Enter"
                              loading={busy === "round"}
                              disabled={
                                !!busy ||
                                !connected ||
                                (mode === "group" && !onlineCount)
                              }
                              onClick={startRound}
                            >
                              {busy === "round"
                                ? "Loading excerpt"
                                : "Next round"}
                            </Button>
                          )}
                        </CardFooter>
                      )
                    )}
                  </Card>
                )}
              </div>
              {mode === "group" && (
                <Card>
                  <CardHeader>
                    <div className="card-line">
                      <CardTitle role="heading" aria-level={2}>
                        {room.complete ? "Final scores" : "Players"}
                      </CardTitle>
                      <Badge color="gray">{room.players.length}</Badge>
                    </div>
                    {room.players.length === 0 && (
                      <CardDescription>
                        Players appear here as they join.
                      </CardDescription>
                    )}
                  </CardHeader>
                  {room.players.length > 0 && (
                    <CardContent>
                      {room.phase === "lobby" ? (
                        <ul className="card-stack">
                          {room.players.map((player) => (
                            <li key={player.id}>
                              <form
                                className="inline-form"
                                onSubmit={(event) => {
                                  event.preventDefault();
                                  const name = new FormData(
                                    event.currentTarget,
                                  ).get("name");
                                  void run("rename", async () => {
                                    await api("rename", {
                                      id: player.id,
                                      name,
                                    });
                                  });
                                }}
                              >
                                <Input
                                  aria-label={`Name for ${player.name}`}
                                  key={player.name}
                                  name="name"
                                  defaultValue={player.name}
                                  maxLength={32}
                                  required
                                />
                                <Button
                                  variant="ghost"
                                  type="submit"
                                  disabled={!!busy}
                                >
                                  Save
                                </Button>
                              </form>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <Standings room={room} />
                      )}
                    </CardContent>
                  )}
                </Card>
              )}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
