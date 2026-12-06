import { Schema } from "effect";
import { Head, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { ThemeToggle } from "./components/theme-toggle";
import { HostPage } from "./pages/host-page";
import { PlayerPage } from "./pages/player-page";
import { AppRoute } from "./routes";

const AppMessage = UiSchema.TaggedEnum({
  RouteChanged: { route: AppRoute },
});

export const App = Html.component({
  name: "App",
  props: Schema.Struct({
    route: AppRoute,
  }),
  model: Schema.Struct({
    route: AppRoute,
  }),
  message: AppMessage,
}).make({
  init: ($) => ({ route: $.props.route }),
  update: {
    RouteChanged: ($, { route }) => $.evolve({ route }),
  },
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) =>
      AppMessage.RouteChanged({ route }),
    ),
  ],
  head: () => [Head.title("Name the Artist")],
  view: (h, model) => {
    const page = AppRoute.match(model.route, {
      Host: () => HostPage(h, { key: "host" }),
      Player: ({ search }) =>
        PlayerPage(h, {
          key: `player-${search.room ?? ""}`,
          props: { invite: search.room ?? "" },
        }),
      NotFound: () => HostPage(h, { key: "host" }),
    });

    return h.div.class("app-shell").children(
      page,
      h.div.class("app-controls").children(ThemeToggle(h, {})),
    );
  },
});
