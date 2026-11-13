import { expect, test } from "bun:test";
import { createFollower, orbColor } from "../app/orb/ramp";

const saturation = ([r, g, b]: number[]) =>
  Math.max(r, g, b) - Math.min(r, g, b);

test("the orb starts blue and ends red", () => {
  const [r0, , b0] = orbColor(0);
  expect(b0).toBeGreaterThan(r0);
  const [r1, g1, b1] = orbColor(1);
  expect(r1).toBeGreaterThan(g1);
  expect(r1).toBeGreaterThan(b1);
});

test("the orb colour never washes out to grey on the way", () => {
  for (let p = 0; p <= 1; p += 0.01) {
    expect(saturation(orbColor(p))).toBeGreaterThan(0.35);
  }
});

test("progress outside the round is clamped", () => {
  expect(orbColor(-1)).toEqual(orbColor(0));
  expect(orbColor(2)).toEqual(orbColor(1));
});

test("a follower rises quickly, falls slowly, and stays within 0 to 1", () => {
  const follow = createFollower(0.5, 0.1, 0.2);
  const up = follow(1);
  expect(up).toBeGreaterThan(0.4);
  const down = follow(0);
  expect(up - down).toBeLessThan(0.1);
  for (let i = 0; i < 200; i++) {
    const value = follow(Math.random() * 3);
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThanOrEqual(1);
  }
});
