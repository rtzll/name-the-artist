import {
  Clock,
  Context,
  Effect,
  Fiber,
  Layer,
  Option,
  Queue,
  Ref,
  Schedule,
  Schema,
  Scope,
  Stream,
} from "effect";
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
  StateReceived: { state: RoomState, offset: Schema.Finite },
  AnswerLocked: { option: Schema.String },
  RoomError: { error: Schema.String },
  ClockSynced: { offset: Schema.Finite, rtt: Schema.Finite },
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

function sendJson(ws: WebSocket, message: ClientWsMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
  }
}

export class RoomClient extends Context.Service<RoomClient, RoomClientService>()(
  "nta/RoomClient",
) {
  static readonly layer: Layer.Layer<RoomClient> = Layer.effect(
    RoomClient,
    Effect.gen(function* () {
      const socketsRef = yield* Ref.make<ReadonlyMap<string, WebSocket>>(
        new Map(),
      );

      const setSocket = (query: string, ws: WebSocket) =>
        Ref.update(socketsRef, (map) => {
          const next = new Map(map);
          next.set(query, ws);
          return next;
        });

      const deleteSocketIfCurrent = (query: string, ws: WebSocket) =>
        Ref.update(socketsRef, (map) => {
          if (map.get(query) !== ws) return map;
          const next = new Map(map);
          next.delete(query);
          return next;
        });

      return {
        connect: (query) =>
          Stream.callback<RoomEvent>((queue) =>
            Effect.gen(function* () {
              if (typeof WebSocket === "undefined") return;
              const scope = yield* Scope.Scope;
              const services = yield* Effect.context<never>();

              const runSession = Effect.scoped(
                Effect.gen(function* () {
                  const sessionScope = yield* Scope.Scope;
                  const pingFiberRef = yield* Ref.make<Fiber.Fiber<void> | null>(
                    null,
                  );

                  const protocol = location.protocol === "https:" ? "wss" : "ws";
                  const ws = new WebSocket(
                    `${protocol}://${location.host}/ws?${query}`,
                  );
                  yield* setSocket(query, ws);

                  yield* Effect.addFinalizer(() =>
                    Effect.gen(function* () {
                      const pingFiber = yield* Ref.getAndSet(
                        pingFiberRef,
                        null,
                      );
                      if (pingFiber) yield* Fiber.interrupt(pingFiber);
                      yield* deleteSocketIfCurrent(query, ws);
                      ws.onopen = null;
                      ws.onmessage = null;
                      ws.onclose = null;
                      ws.close();
                    }),
                  );

                  const startPingLoop = Effect.gen(function* () {
                    const sendPing = Clock.currentTimeMillis.pipe(
                      Effect.tap((now) =>
                        Effect.sync(() =>
                          sendJson(ws, { type: "ping", sentAt: now }),
                        ),
                      ),
                    );
                    const fiber = yield* sendPing.pipe(
                      Effect.repeat(Schedule.spaced("2 seconds")),
                      Effect.asVoid,
                      Effect.forkIn(sessionScope),
                    );
                    yield* Ref.set(pingFiberRef, fiber);
                  });

                  ws.onopen = () => {
                    Queue.offerUnsafe(queue, RoomEvent.Connected());
                    Effect.runForkWith(services)(startPingLoop);
                  };

                  ws.onmessage = (event) => {
                    let parsed: unknown;
                    try {
                      parsed = JSON.parse(String(event.data));
                    } catch {
                      return;
                    }
                    const decoded = decodeServerMessage(parsed);
                    if (Option.isNone(decoded)) return;
                    const msg = decoded.value;
                    const now = Date.now();
                    switch (msg.type) {
                      case "state":
                        Queue.offerUnsafe(
                          queue,
                          RoomEvent.StateReceived({
                            state: msg.state,
                            offset: msg.state.serverNow - now,
                          }),
                        );
                        break;
                      case "locked":
                        Queue.offerUnsafe(
                          queue,
                          RoomEvent.AnswerLocked({ option: msg.option }),
                        );
                        break;
                      case "error":
                        Queue.offerUnsafe(
                          queue,
                          RoomEvent.RoomError({ error: msg.error }),
                        );
                        break;
                      case "pong":
                        Queue.offerUnsafe(
                          queue,
                          RoomEvent.ClockSynced({
                            rtt: now - msg.sentAt,
                            offset: msg.serverNow - (msg.sentAt + now) / 2,
                          }),
                        );
                        break;
                    }
                  };

                  const closeCode = yield* Effect.callback<number>((resume) => {
                    ws.onclose = (event) => {
                      resume(Effect.succeed(event.code));
                    };
                  });

                  Queue.offerUnsafe(queue, RoomEvent.Disconnected());
                  return closeCode;
                }),
              );

              const loop: Effect.Effect<void> = Effect.gen(function* () {
                const closeCode = yield* runSession;
                if (closeCode === 4001) {
                  Queue.offerUnsafe(queue, RoomEvent.Closed());
                  return;
                }
                yield* Effect.sleep("1 second");
                return yield* loop;
              });

              yield* Effect.forkIn(loop, scope);
            }),
          ),

        sendAnswer: ({ query, roundId, option }) =>
          Ref.get(socketsRef).pipe(
            Effect.tap((map) =>
              Effect.sync(() => {
                const ws = map.get(query);
                if (ws) {
                  sendJson(ws, {
                    type: "answer",
                    ...(roundId !== undefined ? { roundId } : {}),
                    option,
                  });
                }
              }),
            ),
            Effect.asVoid,
          ),
      };
    }),
  );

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
      return ({ query, roundId, option }) =>
        client.sendAnswer({ query, roundId, option });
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
