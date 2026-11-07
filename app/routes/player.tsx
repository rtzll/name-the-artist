import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { useRoom } from "../client";
import { AppBar, Notice, RoundPanel, Sleeve, Standings } from "../game-ui";
import { Badge } from "../fluid/ui/badge";
import { Button } from "../fluid/ui/button";
import { Input } from "../fluid/ui/input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../fluid/ui/card";
import { Field, FieldLabel } from "../fluid/ui/field";

export default function Player() {
  const [invite, setInvite] = useState("");
  const [session, setSession] = useState<{ id: string; token: string }>();
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState("");
  const {
    room,
    connected,
    locked,
    answer,
    offset,
    closed,
    error: roomError,
  } = useRoom(session ? `player=${session.token}` : "");

  async function join(key: string, name: string, token?: string) {
    setJoining(true);
    setError("");
    try {
      const response = await fetch("/api/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invite: key, name, token }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      localStorage.setItem(`nta-player-${key}`, data.token);
      setSession(data);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not join. Check your Wi-Fi connection.",
      );
    } finally {
      setJoining(false);
    }
  }

  useEffect(() => {
    const key = new URLSearchParams(location.search).get("room") ?? "";
    setInvite(key);
    const token = localStorage.getItem(`nta-player-${key}`);
    if (key && token) void join(key, "", token);
  }, []);

  const me = room?.players.find((player) => player.id === session?.id);
  return (
    <main className="player-app">
      <AppBar>
        {session && (
          <Badge
            variant="dot"
            color={closed ? "gray" : connected ? "emerald" : "amber"}
          >
            {closed ? "Room closed" : connected ? "Connected" : "Reconnecting"}
          </Badge>
        )}
      </AppBar>
      <div className="player-frame card-stack">
        {(error || roomError) && (
          <Notice status="error">{error || roomError}</Notice>
        )}
        {closed ? (
          <Card>
            <CardHeader>
              <CardTitle role="heading" aria-level={2}>
                The room has closed
              </CardTitle>
              <CardDescription>
                Scan the host’s new QR code to join another game.
              </CardDescription>
            </CardHeader>
          </Card>
        ) : !session ? (
          <>
            <Sleeve compact>
              <Badge color="accent" variant="dot">
                Wi-Fi game
              </Badge>
              <h1 className="sleeve-title">Join the room.</h1>
              <p className="sleeve-description">
                Listen on the host’s speakers. Guess here.
              </p>
            </Sleeve>
            <Card>
              {invite ? (
                <CardContent>
                  <form
                    className="card-stack"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void join(
                        invite,
                        String(new FormData(event.currentTarget).get("name")),
                      );
                    }}
                  >
                    <Field>
                      <FieldLabel htmlFor="name">Your name</FieldLabel>
                      <Input
                        id="name"
                        name="name"
                        autoComplete="nickname"
                        maxLength={32}
                        className="min-h-11 text-[16px]"
                        required
                        disabled={joining}
                      />
                    </Field>
                    <Button
                      type="submit"
                      trailingIcon={ArrowRight}
                      loading={joining}
                      className="min-h-11"
                    >
                      Join game
                    </Button>
                  </form>
                </CardContent>
              ) : (
                <CardHeader>
                  <CardDescription>
                    Scan the QR code on the host’s screen to join.
                  </CardDescription>
                </CardHeader>
              )}
            </Card>
          </>
        ) : (
          <>
            {!connected && (
              <Notice>
                Reconnecting. If the host started a new game, scan the new QR
                code.
              </Notice>
            )}
            {me && (
              <div className="player-score">
                <span className="min-w-0 wrap-anywhere">{me.name}</span>
                <Badge color="accent" className="shrink-0 tabular-nums">
                  {me.score.toLocaleString()} pts
                </Badge>
              </div>
            )}
            {!room || room.phase === "lobby" ? (
              <Sleeve compact>
                <Badge color="accent" variant="dot">
                  Listening room
                </Badge>
                <h1 className="sleeve-title">
                  {connected ? "You’re in." : "Joining…"}
                </h1>
                <p className="sleeve-description">
                  Your choices will appear when the host starts the music.
                </p>
              </Sleeve>
            ) : (
              <Card>
                <CardContent>
                  <RoundPanel
                    room={room}
                    playerId={session.id}
                    connected={connected}
                    offset={offset.current}
                    locked={locked}
                    answer={answer}
                  />
                </CardContent>
              </Card>
            )}
            {room && (
              <Card>
                <CardHeader>
                  <CardTitle role="heading" aria-level={2}>
                    {room.complete ? "Final scores" : "Scoreboard"}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <Standings room={room} playerId={session.id} />
                </CardContent>
              </Card>
            )}
          </>
        )}
      </div>
    </main>
  );
}
