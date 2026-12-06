import { Context, Effect, Layer, Option, Queue, Schema, Stream } from "effect";
import { Command, Subscription, UiSchema } from "effect/ui";

import {
  type ClientWsMessage,
  RoomState,
  ServerWsMessage,
} from "../src/shared/protocol";

export const RoomEvent = UiSchema.TaggedEnum({
  Connected: {},
  Disconnected: {},
  Closed: {},
  StateReceived: { state: RoomState, offset: Schema.Number },
  AnswerLocked: { option: Schema.String },
  RoomError: { error: Schema.String },
  ClockSynced: { offset: Schema.Number, rtt: Schema.Number },
});
export type RoomEvent = typeof RoomEvent.Type;

export interface RoomClientService {
  readonly connect: (query: string) => Stream.Stream<RoomEvent>;
  readonly sendAnswer: (args: {
    readonly query: string;
    readonly roundId?: string | undefined;
    readonly option: string;
  }) => Effect.Effect<void>;
}

const decodeServerMessage = Schema.decodeUnknownOption(ServerWsMessage);

export class RoomClient extends Context.Service<RoomClient, RoomClientService>()(
  "nta/RoomClient",
) {
  static readonly layer: Layer.Layer<RoomClient> = Layer.sync(RoomClient, () => {
    const sockets = new Map<string, WebSocket>();

    const sendJson = (ws: WebSocket, message: ClientWsMessage) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(message));
      }
    };

    return {
      connect: (query) =>
        Stream.callback<RoomEvent>((queue) =>
          Effect.gen(function* () {
            let disposed = false;
            let retry: ReturnType<typeof setTimeout> | undefined;
            let ping: ReturnType<typeof setInterval> | undefined;
            let activeWs: WebSocket | undefined;

            const clearTimers = () => {
              if (retry !== undefined) {
                clearTimeout(retry);
                retry = undefined;
              }
              if (ping !== undefined) {
                clearInterval(ping);
                ping = undefined;
              }
            };

            const openSocket = () => {
              if (disposed || typeof WebSocket === "undefined") return;
              const protocol = location.protocol === "https:" ? "wss" : "ws";
              const ws = new WebSocket(`${protocol}://${location.host}/ws?${query}`);
              activeWs = ws;
              sockets.set(query, ws);

              ws.onopen = () => {
                if (disposed) return;
                Queue.offerUnsafe(queue, RoomEvent.Connected());
                sendJson(ws, { type: "ping", sentAt: Date.now() });
                ping = setInterval(() => {
                  sendJson(ws, { type: "ping", sentAt: Date.now() });
                }, 2000);
              };

              ws.onmessage = (event) => {
                if (disposed) return;
                let parsed: unknown;
                try {
                  parsed = JSON.parse(String(event.data));
                } catch {
                  return;
                }
                const decoded = decodeServerMessage(parsed);
                if (Option.isNone(decoded)) return;
                const msg = decoded.value;
                switch (msg.type) {
                  case "state":
                    Queue.offerUnsafe(
                      queue,
                      RoomEvent.StateReceived({
                        state: msg.state,
                        offset: msg.state.serverNow - Date.now(),
                      }),
                    );
                    break;
                  case "locked":
                    Queue.offerUnsafe(queue, RoomEvent.AnswerLocked({ option: msg.option }));
                    break;
                  case "error":
                    Queue.offerUnsafe(queue, RoomEvent.RoomError({ error: msg.error }));
                    break;
                  case "pong": {
                    const now = Date.now();
                    Queue.offerUnsafe(
                      queue,
                      RoomEvent.ClockSynced({
                        rtt: now - msg.sentAt,
                        offset: msg.serverNow - (msg.sentAt + now) / 2,
                      }),
                    );
                    break;
                  }
                }
              };

              ws.onclose = (event) => {
                if (sockets.get(query) === ws) {
                  sockets.delete(query);
                }
                if (disposed) return;
                clearTimers();
                Queue.offerUnsafe(queue, RoomEvent.Disconnected());
                if (event.code === 4001) {
                  Queue.offerUnsafe(queue, RoomEvent.Closed());
                } else {
                  retry = setTimeout(openSocket, 1000);
                }
              };
            };

            openSocket();

            yield* Effect.addFinalizer(() =>
              Effect.sync(() => {
                disposed = true;
                clearTimers();
                if (activeWs) {
                  if (sockets.get(query) === activeWs) {
                    sockets.delete(query);
                  }
                  activeWs.close();
                }
              }),
            );
          }),
        ),

      sendAnswer: ({ query, roundId, option }) =>
        Effect.sync(() => {
          const ws = sockets.get(query);
          if (ws) {
            sendJson(ws, {
              type: "answer",
              ...(roundId !== undefined ? { roundId } : {}),
              option,
            });
          }
        }),
    };
  });

  static readonly noop: Layer.Layer<RoomClient> = Layer.succeed(RoomClient, {
    connect: () => Stream.empty,
    sendAnswer: () => Effect.void,
  });
}

export class SendAnswer extends Command.Service<SendAnswer>()("nta/SendAnswer", {
  args: {
    query: Schema.String,
    roundId: Schema.optional(Schema.String),
    option: Schema.String,
  },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* RoomClient;
      return ({ query, roundId, option }) => client.sendAnswer({ query, roundId, option });
    }),
  );
}

export function roomSubscription<M>(
  query: string,
  map: (event: RoomEvent) => M,
): Subscription.Subscription<M, RoomClient> {
  return Subscription.make("room", query, (q) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const client = yield* RoomClient;
        return client.connect(q);
      }),
    ).pipe(Stream.map(map)),
  );
}
