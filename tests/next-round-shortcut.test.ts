import { expect, mock, test } from "bun:test";
import { handleNextRoundKey } from "../app/next-round-shortcut";

function enter(properties: Partial<KeyboardEvent> = {}) {
  return {
    key: "Enter",
    preventDefault: mock(),
    ...properties,
  } as KeyboardEvent;
}

function nextRound(disabled = false) {
  return { disabled, click: mock() } as unknown as HTMLButtonElement;
}

test("Enter activates an available Next round button once, even with focus on it", () => {
  const button = nextRound();
  for (const event of [enter(), enter({ target: button })]) {
    handleNextRoundKey(event, button);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
  }
  expect(button.click).toHaveBeenCalledTimes(2);
});

test("holding Enter does not advance and suppresses native button repeat", () => {
  const button = nextRound();
  const event = enter({ repeat: true, target: button });
  handleNextRoundKey(event, button);
  expect(event.preventDefault).toHaveBeenCalledTimes(1);
  expect(button.click).not.toHaveBeenCalled();
});

test("Enter leaves other controls and unavailable rounds alone", () => {
  const button = nextRound();
  const anotherControl = Object.assign(new EventTarget(), {
    closest: () => anotherControl,
  });
  for (const event of [
    enter({ key: "1" }),
    enter({ metaKey: true }),
    enter({ isComposing: true }),
    enter({ defaultPrevented: true }),
    enter({ target: anotherControl }),
  ]) {
    handleNextRoundKey(event, button);
    expect(event.preventDefault).not.toHaveBeenCalled();
  }
  expect(button.click).not.toHaveBeenCalled();

  const event = enter();
  const disabled = nextRound(true);
  handleNextRoundKey(event, null);
  handleNextRoundKey(event, disabled);
  expect(event.preventDefault).not.toHaveBeenCalled();
  expect(disabled.click).not.toHaveBeenCalled();
});
