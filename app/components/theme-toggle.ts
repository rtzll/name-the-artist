import { Effect, Schema } from "effect";
import { Command, Component, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { Icon } from "../ui/icons";
import { Button } from "../ui/primitives";

const storageKey = "nta-theme";

// Apply a saved light preference before the first paint. The HTML defaults to
// dark, including when storage is unavailable.
export const restoreTheme = `try {
  if (localStorage.getItem(${JSON.stringify(storageKey)}) === "light") {
    document.documentElement.classList.remove("dark");
  }
} catch {}`;

const Message = UiSchema.TaggedEnum({
  SyncedTheme: { dark: Schema.Boolean },
  Toggled: {},
});

const ReadTheme = Command.make("ThemeToggle/Read", {}, () =>
  Effect.sync(() =>
    Message.SyncedTheme({
      dark:
        typeof document === "undefined"
          ? true
          : document.documentElement.classList.contains("dark"),
    }),
  ),
);

const ApplyTheme = Command.make(
  "ThemeToggle/Apply",
  { args: { dark: Schema.Boolean } },
  ({ dark }) =>
    Effect.sync(() => {
      if (typeof document !== "undefined") {
        document.documentElement.classList.toggle("dark", dark);
      }
      try {
        localStorage.setItem(storageKey, dark ? "dark" : "light");
      } catch {
        // The toggle still works for the current visit.
      }
      return Component.noop;
    }),
);

export const ThemeToggle = Html.component({
  name: "ThemeToggle",
  model: Schema.Struct({
    dark: Schema.Boolean,
  }),
  message: Message,
}).make({
  init: ($) => $.set({ dark: true }).run(ReadTheme.make()),
  update: {
    SyncedTheme: ($, { dark }) => $.evolve({ dark }),
    Toggled: ($) => {
      const nextDark = !$.model.dark;
      return $.evolve({ dark: nextDark }).run(ApplyTheme.make({ dark: nextDark }));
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
