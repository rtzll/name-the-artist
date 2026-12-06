import { Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { ApplyThemeCommand, ReadThemeCommand } from "../host-service";
import { Icon } from "../ui/icons";
import { Button } from "../ui/primitives";

const Message = UiSchema.TaggedEnum({
  SyncedTheme: { dark: Schema.Boolean },
  Toggled: {},
});

export const ThemeToggle = Html.component({
  name: "ThemeToggle",
  model: Schema.Struct({
    dark: Schema.Boolean,
  }),
  message: Message,
}).make({
  init: ($) =>
    $.set({ dark: true }).run(
      ReadThemeCommand.make().pipe(
        Command.map((dark) => Message.SyncedTheme({ dark })),
      ),
    ),
  update: {
    SyncedTheme: ($, { dark }) => $.evolve({ dark }),
    Toggled: ($) => {
      const nextDark = !$.model.dark;
      return $.evolve({ dark: nextDark }).run(
        ApplyThemeCommand.make({ dark: nextDark }),
      );
    },
  },
  view: (h, model) =>
    Button(h, {
      variant: "ghost",
      size: "icon",
      className: "min-h-11 min-w-11",
      attrs: {
        "aria-label": "Dark mode",
        "aria-pressed": model.dark ? "true" : "false",
        title: model.dark ? "Switch to light mode" : "Switch to dark mode",
      },
      onClick: Message.Toggled(),
      children: Icon(h, model.dark ? "sun" : "moon", { size: 16 }),
    }),
});
