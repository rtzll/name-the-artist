import { SOLO_ID, type PublicState } from "../src/shared/game";

export function getRoundCue(
  reveal: PublicState["reveal"],
  enabled: boolean,
): "success" | "error" | "warning" | undefined {
  if (!enabled || !reveal) return;
  if (reveal.timedOut) return "warning";
  const answer = reveal.answers[SOLO_ID];
  if (answer) return answer.points > 0 ? "success" : "error";
}
