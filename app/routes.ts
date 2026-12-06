import { Schema } from "effect";
import { Route } from "effect/ui";

export const AppRoute = Route.union({
  Host: Route.make("/"),
  Player: Route.make("/join", {
    search: {
      room: Schema.optional(Schema.String),
    },
  }),
  NotFound: Route.make("/*"),
});

export type AppRoute = typeof AppRoute.Type;
