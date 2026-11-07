import { expect, spyOn, test } from "bun:test";
import { requestHost } from "../app/host-api";

test("a failed request names the operation without logging credentials", async () => {
  const token = "private-host-token";
  const networkError = new TypeError(`Load failed: ${token}`);
  const fetchMock = spyOn(globalThis, "fetch").mockRejectedValue(networkError);
  const log = spyOn(console, "warn").mockImplementation(() => {});
  try {
    await expect(requestHost("prepare", token, { skip: [] })).rejects.toThrow(
      "Couldn’t reach the local game",
    );
    expect(log).toHaveBeenCalledWith("[NTA webview]", {
      type: "nta-host-diagnostic",
      operation: "prepare",
      stage: "request",
      method: "POST",
      errorName: "TypeError",
    });
  } finally {
    log.mockRestore();
    fetchMock.mockRestore();
  }
});

test("unreadable responses and server rejections are logged separately", async () => {
  const fetchMock = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response("Not JSON", { status: 502 }))
    .mockResolvedValueOnce(
      Response.json({ error: "Round was not prepared" }, { status: 409 }),
    );
  const log = spyOn(console, "warn").mockImplementation(() => {});
  try {
    await expect(requestHost("prepare", "token", {})).rejects.toThrow(
      "Couldn’t read the local game’s response",
    );
    await expect(requestHost("start", "token", {})).rejects.toThrow(
      "Round was not prepared",
    );
    expect(log).toHaveBeenNthCalledWith(
      1,
      "[NTA webview]",
      expect.objectContaining({
        operation: "prepare",
        stage: "response",
        status: 502,
      }),
    );
    expect(log).toHaveBeenNthCalledWith(
      2,
      "[NTA webview]",
      expect.objectContaining({
        operation: "start",
        stage: "http",
        status: 409,
      }),
    );
  } finally {
    log.mockRestore();
    fetchMock.mockRestore();
  }
});
