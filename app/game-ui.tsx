import { useEffect, useState, type ReactNode } from "react";
import { Check, Headphones } from "lucide-react";
import { motion } from "motion/react";
import { spring } from "./fluid/lib/springs";
import { Badge } from "./fluid/ui/badge";
import { Banner, BannerTitle } from "./fluid/ui/banner";
import { Button } from "./fluid/ui/button";
import { Card, CardContent } from "./fluid/ui/card";
import { Field, FieldDescription, FieldLabel } from "./fluid/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "./fluid/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./fluid/ui/table";
import { ROUND_MS } from "../src/shared/game";
import type { Room } from "./client";

export function Sleeve({
  children,
  compact = false,
}: {
  children: ReactNode;
  compact?: boolean;
}) {
  return (
    <Card
      className={
        compact
          ? "dark sleeve sleeve-compact grid p-0 min-h-[204px]"
          : "dark sleeve grid p-0 min-h-[330px] md:min-h-[416px]"
      }
    >
      <div className="sleeve-art" aria-hidden="true">
        <div className="record">
          <div className="record-label" />
        </div>
      </div>
      <CardContent className="sleeve-copy p-[clamp(20px,4vw,34px)]">
        {children}
      </CardContent>
    </Card>
  );
}

export function Notice({
  children,
  status = "info",
  dismissible,
}: {
  children: ReactNode;
  status?: "info" | "error" | "success";
  dismissible?: boolean;
}) {
  return (
    <Banner
      status={status}
      role={status === "error" ? "alert" : "status"}
      dismissible={dismissible}
      className="items-start"
    >
      <BannerTitle className="whitespace-pre-line wrap-anywhere">
        {children}
      </BannerTitle>
    </Banner>
  );
}

export function OptionField({
  id,
  label,
  value,
  onChange,
  options,
  disabled,
  description,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  disabled?: boolean;
  description?: string;
}) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id={id} className="w-full" />
        <SelectContent>
          {options.map((option, index) => (
            <SelectItem key={option.value} index={index} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {description && <FieldDescription>{description}</FieldDescription>}
    </Field>
  );
}

export function RoundPanel({
  room,
  playerId,
  connected,
  offset,
  locked,
  answer,
}: {
  room: Room;
  playerId?: string;
  connected: boolean;
  offset: number;
  locked: string;
  answer: (option: string) => void;
}) {
  const player = room.players.find((entry) => entry.id === playerId);
  const options = room.round?.options;
  const canAnswer =
    room.phase === "playing" &&
    connected &&
    !!player &&
    !player.answered &&
    !locked;

  useEffect(() => {
    if (!canAnswer || !options) return;

    function handleAnswerKey(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        !/^[1-4]$/.test(event.key)
      )
        return;

      const target = event.target;
      if (
        (target instanceof HTMLElement && target.isContentEditable) ||
        (target instanceof Element &&
          target.closest(
            "input, textarea, select, [role='textbox'], [role='dialog'], [role='alertdialog']",
          ))
      )
        return;

      const option = options?.[Number(event.key) - 1];
      if (option === undefined) return;
      event.preventDefault();
      answer(option);
    }

    window.addEventListener("keydown", handleAnswerKey);
    return () => window.removeEventListener("keydown", handleAnswerKey);
  }, [answer, canAnswer, options]);

  const roundLabel = `Round ${room.roundNumber} of ${room.roundLimit}`;
  if (room.phase === "playing") {
    return (
      <div className="round-panel" key={room.round?.id}>
        <div className="card-line">
          <Badge color="gray">{roundLabel}</Badge>
          <Badge color="accent" variant="dot">
            Listening
          </Badge>
        </div>
        <h2 className="display-title">Who’s playing?</h2>
        <RoundClock endsAt={room.endsAt} offset={offset} />
        {player ? (
          <>
            <p className="muted-copy" role="status">
              {player.answered
                ? "Answer locked"
                : "Choose the artist you hear."}
            </p>
            <div className="answer-grid">
              {options?.map((option, index) => (
                <Button
                  variant={locked === option ? "secondary" : "tertiary"}
                  className="answer h-auto min-h-12 justify-start py-2.5 whitespace-normal [&>span:last-child]:w-full"
                  key={option}
                  type="button"
                  active={locked === option}
                  data-chosen={locked === option || undefined}
                  disabled={!canAnswer}
                  aria-keyshortcuts={String(index + 1)}
                  onClick={() => answer(option)}
                >
                  <span className="answer-label">
                    <kbd className="answer-number" aria-hidden="true">
                      {index + 1}
                    </kbd>
                    <span className="min-w-0 wrap-anywhere">{option}</span>
                    {locked === option && (
                      <Check
                        size={16}
                        className="ml-auto shrink-0"
                        aria-hidden
                      />
                    )}
                  </span>
                </Button>
              ))}
            </div>
          </>
        ) : (
          <p className="muted-copy" role="status">
            {room.players.filter((entry) => entry.answered).length} of{" "}
            {room.players.length} players answered
          </p>
        )}
      </div>
    );
  }
  if (!room.reveal) return null;
  const result = playerId ? room.reveal.answers[playerId] : undefined;
  return (
    <motion.div
      className="round-panel reveal-panel"
      key={room.round?.id}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={spring.moderate}
    >
      <div className="card-line">
        <Badge color="gray">{room.complete ? "Final round" : roundLabel}</Badge>
        {player && (
          <Badge
            color={result && result.points > 0 ? "emerald" : "gray"}
            variant="dot"
          >
            {result
              ? result.points > 0
                ? "Correct"
                : "Incorrect"
              : "No answer"}
          </Badge>
        )}
      </div>
      <div className="grid gap-1">
        <h2 className="display-title wrap-anywhere">{room.reveal.artist}</h2>
        <p className="muted-copy wrap-anywhere">{room.reveal.title}</p>
      </div>
      {player && (
        <div className="result-line">
          <strong className="display-title tabular-nums">
            +{result?.points ?? 0}
          </strong>
          <div className="grid gap-0.5">
            <span>Round points</span>
            {result && (
              <span className="muted-copy">
                {result.points > 0
                  ? `Answered in ${(result.elapsedMs / 1000).toFixed(1)}s`
                  : `You chose ${result.option}`}
              </span>
            )}
          </div>
        </div>
      )}
    </motion.div>
  );
}

function RoundClock({ endsAt, offset }: { endsAt: number; offset: number }) {
  const remaining = () =>
    Math.max(0, Math.min(ROUND_MS, endsAt - Date.now() - offset));
  const [time, setTime] = useState(remaining);
  useEffect(() => {
    const tick = () => setTime(remaining());
    tick();
    const timer = setInterval(tick, 100);
    return () => clearInterval(timer);
  }, [endsAt, offset]);
  return (
    <div className="round-clock">
      <Headphones size={16} aria-hidden />
      <progress aria-label="Time remaining" max={ROUND_MS} value={time} />
      <span className="tabular-nums">{Math.ceil(time / 1000)}s</span>
    </div>
  );
}

export function Standings({
  room,
  playerId,
}: {
  room: Room;
  playerId?: string;
}) {
  const players = [...room.players].sort((a, b) => b.score - a.score);
  return (
    <Table aria-label="Scoreboard" className="w-full">
      <TableHeader className="sr-only">
        <TableRow>
          <TableHead>Rank</TableHead>
          <TableHead>Player</TableHead>
          <TableHead>Points</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {players.map((player, index) => (
          <TableRow key={player.id}>
            <TableCell className="w-8 text-muted-foreground tabular-nums">
              {index && players[index - 1].score === player.score
                ? "–"
                : index + 1}
            </TableCell>
            <TableCell className="wrap-anywhere">
              {player.name}
              {playerId === player.id && player.name !== "You" && (
                <span className="text-muted-foreground"> (you)</span>
              )}
            </TableCell>
            <TableCell className="text-right tabular-nums whitespace-nowrap">
              {player.score.toLocaleString()} pts
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
