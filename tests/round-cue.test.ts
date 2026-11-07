import { expect, test } from "bun:test";
import { getRoundCue } from "../app/round-cue";
import { SOLO_ID } from "../src/shared/game";

const reveal = {
  artist: "Amber",
  title: "Signal",
  answers: {},
  timedOut: false,
};
const correct = { option: "Amber", points: 990, elapsedMs: 1000 };
const incorrect = { option: "Moss", points: 0, elapsedMs: 1000 };

test("round cues distinguish correct answers, incorrect answers, and timeouts", () => {
  expect(
    getRoundCue({ ...reveal, answers: { [SOLO_ID]: correct } }, true),
  ).toBe("success");
  expect(
    getRoundCue({ ...reveal, answers: { [SOLO_ID]: incorrect } }, true),
  ).toBe("error");
  expect(getRoundCue({ ...reveal, timedOut: true }, true)).toBe("warning");
});

test("round cues stay quiet while muted or when a group result has no single verdict", () => {
  expect(getRoundCue({ ...reveal, timedOut: true }, false)).toBeUndefined();
  expect(
    getRoundCue({ ...reveal, answers: { [SOLO_ID]: correct } }, false),
  ).toBeUndefined();
  expect(
    getRoundCue({ ...reveal, answers: { player: correct } }, true),
  ).toBeUndefined();
});
