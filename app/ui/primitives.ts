import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import { Icon, type IconName } from "./icons";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "tertiary"
  | "ghost"
  | "destructive";

export type ButtonSize = "default" | "compact" | "icon";

const buttonVariantClasses: Record<ButtonVariant, string> = {
  primary: "text-background",
  secondary: "text-foreground",
  tertiary: "text-foreground",
  ghost: "text-muted-foreground hover:text-foreground",
  destructive:
    "[--btn-red:var(--color-red-500,oklch(63.7%_0.237_25.331))] text-[color:light-dark(var(--color-red-700,oklch(50.5%_0.213_27.518)),var(--color-red-400,oklch(70.4%_0.191_22.216)))]",
};

const buttonBgClasses: Record<ButtonVariant, string> = {
  primary:
    "[--btn-bg:var(--foreground)] group-hover:[--btn-bg:color-mix(in_oklab,var(--foreground)_90%,var(--background))] group-active:[--btn-bg:color-mix(in_oklab,var(--foreground)_80%,var(--background))] bg-[var(--btn-bg)] shadow-[0_0_0_1px_var(--btn-bg)] group-active:shadow-[0_0_0_0px_var(--btn-bg)]",
  secondary:
    "[--btn-bg:var(--tint)] group-hover:[--btn-bg:var(--tint-hover)] group-active:[--btn-bg:var(--tint)] bg-[var(--btn-bg)] shadow-[0_0_0_1px_var(--btn-bg)] group-active:shadow-[0_0_0_0px_var(--btn-bg)]",
  tertiary:
    "bg-transparent shadow-[0_0_0_1px_var(--border),inset_0_0_0_0px_var(--border)] group-hover:bg-hover group-active:bg-active group-active:shadow-[0_0_0_0px_var(--border),inset_0_0_0_1px_var(--border)]",
  ghost:
    "bg-transparent shadow-[0_0_0_1px_transparent] group-hover:bg-hover group-hover:shadow-[0_0_0_1px_var(--hover)] group-active:bg-active group-active:shadow-[0_0_0_0px_var(--active)]",
  destructive:
    "[--btn-bg:light-dark(color-mix(in_oklab,var(--btn-red)_15%,transparent),color-mix(in_oklab,var(--btn-red)_20%,transparent))] group-hover:[--btn-bg:light-dark(color-mix(in_oklab,var(--btn-red)_25%,transparent),color-mix(in_oklab,var(--btn-red)_30%,transparent))] group-active:[--btn-bg:light-dark(color-mix(in_oklab,var(--btn-red)_15%,transparent),color-mix(in_oklab,var(--btn-red)_20%,transparent))] bg-[var(--btn-bg)] shadow-[0_0_0_1px_var(--btn-bg)] group-active:shadow-[0_0_0_0px_var(--btn-bg)]",
};

const activeButtonBgClasses: Record<ButtonVariant, string> = {
  primary:
    "[--btn-bg:color-mix(in_oklab,var(--foreground)_80%,var(--background))] bg-[var(--btn-bg)] shadow-[0_0_0_1px_var(--btn-bg)]",
  secondary:
    "[--btn-bg:var(--tint)] bg-[var(--btn-bg)] shadow-[0_0_0_1px_var(--btn-bg)]",
  tertiary:
    "bg-active shadow-[0_0_0_1px_var(--border),inset_0_0_0_0px_var(--border)]",
  ghost: "bg-active shadow-[0_0_0_1px_var(--active)]",
  destructive:
    "[--btn-bg:light-dark(color-mix(in_oklab,var(--btn-red)_25%,transparent),color-mix(in_oklab,var(--btn-red)_30%,transparent))] bg-[var(--btn-bg)] shadow-[0_0_0_1px_var(--btn-bg)]",
};

const buttonSizeClasses: Record<ButtonSize, string> = {
  default: "h-9 px-4 text-[length:var(--fs-body,13px)] leading-[var(--lh-body,20px)] gap-1.5",
  compact: "h-7 px-3 text-[length:var(--fs-body-compact,12px)] leading-[var(--lh-body-compact,18px)] gap-1",
  icon: "h-9 w-9 p-0",
};

export function Button<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly key?: string;
    readonly variant?: ButtonVariant;
    readonly size?: ButtonSize;
    readonly type?: "button" | "submit";
    readonly loading?: boolean;
    readonly disabled?: boolean;
    readonly active?: boolean;
    readonly leadingIcon?: IconName;
    readonly trailingIcon?: IconName;
    readonly className?: string;
    readonly attrs?: Record<string, string | undefined>;
    readonly onClick?: M;
    readonly children: C;
  },
) {
  const variant = options.variant ?? "primary";
  const size = options.size ?? "default";
  const loading = options.loading === true;
  const isIcon = size === "icon";
  const isCompact = size === "compact";
  const iconSize = isCompact ? 14 : 16;
  const bgClass = options.active
    ? activeButtonBgClasses[variant]
    : buttonBgClasses[variant];

  const iconPad =
    !isIcon && options.leadingIcon
      ? isCompact
        ? "pl-2"
        : "pl-3"
      : !isIcon && options.trailingIcon
        ? isCompact
          ? "pr-2"
          : "pr-3"
        : undefined;

  let node = h.button
    .class(
      "group relative isolate inline-flex items-center justify-center rounded-lg outline-none cursor-pointer select-none whitespace-nowrap transition-colors duration-80 disabled:not-aria-busy:opacity-50 disabled:pointer-events-none focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)]",
      buttonVariantClasses[variant],
      buttonSizeClasses[size],
      iconPad,
      options.className,
    )
    .attrs({
      type: options.type ?? "button",
      "aria-busy": loading ? "true" : undefined,
      ...options.attrs,
    })
    .disabled(Boolean(options.disabled || loading));

  if (options.key !== undefined) {
    node = node.key(options.key);
  }
  if (options.onClick !== undefined) {
    node = node.on("click", options.onClick);
  }

  return node.children(
    h.span
      .attr("aria-hidden", "true")
      .class(
        "pointer-events-none absolute inset-px rounded-[inherit] transition-[box-shadow,background-color] [transition-duration:180ms,80ms] [transition-timing-function:cubic-bezier(0.23,1,0.32,1),ease] group-active:[transition-duration:80ms,80ms]",
        bgClass,
      ),
    h.span.class("pointer-events-none relative inline-flex items-center justify-center gap-[inherit]").children(
      loading
        ? [
            h.span
              .class("flex items-center justify-center gap-[inherit] opacity-0")
              .children(
                options.leadingIcon && !isIcon
                  ? Icon(h, options.leadingIcon, { size: iconSize })
                  : null,
                options.children,
                options.trailingIcon && !isIcon
                  ? Icon(h, options.trailingIcon, { size: iconSize })
                  : null,
              ),
            h.span
              .class("absolute inset-0 flex items-center justify-center")
              .attr("aria-hidden", "true")
              .children(
                h.svg
                  .class(isCompact ? "h-5 w-5 animate-spin" : "h-4 w-4 animate-spin")
                  .attrs({ viewBox: "0 0 24 24", fill: "none" })
                  .children(
                    h.circle.attrs({
                      cx: "12",
                      cy: "12",
                      r: "9",
                      stroke: "currentColor",
                      "stroke-width": "2",
                      "stroke-dasharray": "40 20",
                    }),
                  ),
              ),
          ]
        : [
            options.leadingIcon && !isIcon
              ? Icon(h, options.leadingIcon, { size: iconSize })
              : null,
            h.span.class(isIcon ? undefined : "[text-box:trim-both_cap_alphabetic]").children(
              options.children,
            ),
            options.trailingIcon && !isIcon
              ? Icon(h, options.trailingIcon, { size: iconSize })
              : null,
          ],
    ),
  );
}

const badgeColors = {
  accent: "var(--fluid-accent, #6B97FF)",
  gray: "#a3a3a3",
  emerald: "#10b981",
} as const;

export function Badge<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly color?: keyof typeof badgeColors;
    readonly variant?: "solid" | "dot";
    readonly size?: "default" | "compact";
    readonly className?: string;
    readonly children: C;
  },
) {
  const color = options.color ?? "gray";
  const variant = options.variant ?? "solid";
  const size = options.size ?? "default";
  const colorValue = badgeColors[color];
  const isSolid = variant === "solid";
  const dotSize = size === "compact" ? "6px" : "7px";

  const style: Record<string, string> = isSolid
    ? color === "gray"
      ? { backgroundColor: "var(--accent)", color: "var(--foreground)" }
      : {
          color: "var(--foreground)",
          backgroundColor: `color-mix(in srgb, ${colorValue} 15%, var(--background))`,
        }
    : {};

  return h.span
    .class(
      "inline-flex items-center whitespace-nowrap rounded-md",
      variant === "dot" && "border border-border text-foreground",
      size === "compact"
        ? "h-5 px-2 text-[length:var(--fs-caption-compact,11px)] leading-[var(--lh-caption-compact,14px)] gap-1"
        : "h-6 px-2.5 text-[length:var(--fs-caption,12px)] leading-[var(--lh-caption,16px)] gap-1.5",
      options.className,
    )
    .style(style)
    .children(
      !isSolid &&
        h.span.class("shrink-0 rounded-full").style({
          width: dotSize,
          height: dotSize,
          backgroundColor: color === "gray" ? "var(--muted-foreground)" : colorValue,
        }),
      h.span.class("[text-box:trim-both_cap_alphabetic]").children(options.children),
    );
}

export function Card<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly className?: string;
    readonly attrs?: Record<string, string | undefined>;
    readonly children: C;
  },
) {
  return h.div
    .attrs({ "data-slot": "card", ...options.attrs })
    .class(
      "group/card relative z-10 min-w-0 min-h-[60px] flex flex-col pb-4 rounded-xl overflow-hidden",
      options.className,
    )
    .children(options.children);
}

export function CardHeader<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  children: C,
  className?: string,
) {
  return h.div
    .attr("data-slot", "card-header")
    .class("grid auto-rows-min items-start gap-1 px-4 pt-4", className)
    .children(children);
}

export function CardTitle<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  children: C,
  options?: { readonly className?: string; readonly attrs?: Record<string, string | undefined> },
) {
  return h.span
    .attrs({
      "data-slot": "card-title",
      role: "heading",
      "aria-level": "2",
      ...options?.attrs,
    })
    .class("text-subtitle font-medium text-foreground", options?.className)
    .children(children);
}

export function CardDescription<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  children: C,
  className?: string,
) {
  return h.p
    .attr("data-slot", "card-description")
    .class("text-subtitle text-muted-foreground", className)
    .children(children);
}

export function CardContent<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  children: C,
  options?: { readonly className?: string; readonly attrs?: Record<string, string | undefined> },
) {
  return h.div
    .attrs({ "data-slot": "card-content", ...options?.attrs })
    .class("px-4 pt-3", options?.className)
    .children(children);
}

export function CardFooter<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  children: C,
  className?: string,
) {
  return h.div
    .attr("data-slot", "card-footer")
    .class("relative z-30 flex flex-wrap items-center gap-1 px-4 pt-3", className)
    .children(children);
}

const bannerTone: Record<"info" | "error" | "success", string> = {
  info: "var(--info)",
  success: "var(--success)",
  error: "var(--destructive)",
};

export function Notice<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly status?: "info" | "error" | "success";
    readonly onDismiss?: M;
    readonly children: C;
  },
) {
  const status = options.status ?? "info";
  const tone = bannerTone[status];
  const role = status === "error" ? "alert" : "status";

  return h.div
    .attrs({
      role,
      "data-slot": "banner",
      "data-status": status,
    })
    .class(
      "relative grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-start rounded-xl p-4 text-foreground",
    )
    .style({
      "--banner-tone": tone,
      backgroundImage: "linear-gradient(var(--hover), var(--hover))",
    })
    .children(
      h.span
        .attr("aria-hidden", "true")
        .class("col-start-1 row-start-1 mr-3 flex h-5 items-center justify-center text-[color:var(--banner-tone)]")
        .children(
          h.svg
            .attrs({
              width: "20",
              height: "20",
              viewBox: "0 0 24 24",
              fill: "none",
              "aria-hidden": "true",
            })
            .children(
              h.circle.attrs({ cx: "12", cy: "12", r: "10.5", fill: "currentColor" }),
              status === "success"
                ? h.path.attrs({
                    d: "m8.5 12.25 2.5 2.5 4.5-5",
                    stroke: "var(--background)",
                    "stroke-width": "2.25",
                    "stroke-linecap": "round",
                    "stroke-linejoin": "round",
                  })
                : status === "error"
                  ? h.path.attrs({
                      d: "M12 7.5v5M12 16.5h.01",
                      stroke: "var(--background)",
                      "stroke-width": "2.25",
                      "stroke-linecap": "round",
                      "stroke-linejoin": "round",
                    })
                  : h.path.attrs({
                      d: "M12 16.5v-5M12 7.5h.01",
                      stroke: "var(--background)",
                      "stroke-width": "2.25",
                      "stroke-linecap": "round",
                      "stroke-linejoin": "round",
                    }),
            ),
        ),
      h.p
        .attr("data-slot", "banner-title")
        .class("col-start-2 row-start-1 min-w-0 text-subtitle font-medium text-foreground whitespace-pre-line wrap-anywhere")
        .children(options.children),
      options.onDismiss !== undefined &&
        h.button
          .attrs({ type: "button", "aria-label": "Dismiss" })
          .class(
            "col-start-3 row-start-1 -my-1 -mr-1.5 ml-2 flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-hover hover:text-foreground focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)]",
          )
          .on("click", options.onDismiss)
          .children(Icon(h, "x", { size: 15 })),
    );
}

export function Field<M, C extends View.Input<M, unknown>>(h: Html.H<M>, children: C) {
  return h.div.class("grid gap-1.5").children(children);
}

export function FieldLabel<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  htmlFor: string,
  children: C,
) {
  return h.label
    .attr("for", htmlFor)
    .class("text-body font-medium text-foreground")
    .children(children);
}

export function FieldDescription<M, C extends View.Input<M, unknown>>(h: Html.H<M>, children: C) {
  return h.p.class("text-caption text-muted-foreground").children(children);
}

export const inputBaseClass =
  "w-full min-w-0 h-9 rounded-lg border border-border bg-surface-2 px-3 text-body text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)] disabled:opacity-50";

export function OptionField<M>(
  h: Html.H<M>,
  options: {
    readonly id: string;
    readonly label: string;
    readonly value: string;
    readonly items: readonly { readonly value: string; readonly label: string }[];
    readonly disabled?: boolean;
    readonly description?: string;
    readonly onChange: (value: string) => M;
  },
) {
  return Field(h, [
    FieldLabel(h, options.id, options.label),
    h.div.class("relative").children(
      h.select
        .id(options.id)
        .class(inputBaseClass, "appearance-none [-webkit-appearance:none] pr-8 cursor-pointer")
        .value(options.value)
        .disabled(Boolean(options.disabled))
        .on("change", ({ value }) => options.onChange(value))
        .children(
          options.items.map((item) =>
            h.option.key(item.value).attr("value", item.value).children(item.label),
          ),
        ),
      h.svg
        .class("pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground")
        .attrs({
          width: "12",
          height: "12",
          viewBox: "0 0 12 12",
          fill: "none",
          "aria-hidden": "true",
        })
        .children(
          h.path.attrs({
            d: "M3 4.5 6 7.5 9 4.5",
            stroke: "currentColor",
            "stroke-width": "1.5",
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          }),
        ),
    ),
    options.description ? FieldDescription(h, options.description) : null,
  ]);
}

export function SwitchControl<M>(
  h: Html.H<M>,
  options: {
    readonly id: string;
    readonly label: string;
    readonly checked: boolean;
    readonly onToggle: M;
  },
) {
  return h.div.class("flex items-center justify-between gap-3").children(
    h.label
      .attr("for", options.id)
      .class("text-body font-medium text-foreground cursor-pointer")
      .children(options.label),
    h.button
      .id(options.id)
      .attrs({
        type: "button",
        role: "switch",
        "aria-checked": options.checked ? "true" : "false",
      })
      .class(
        "relative inline-flex h-6 w-10 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors outline-none focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)]",
        options.checked ? "bg-foreground" : "bg-accent",
      )
      .on("click", options.onToggle)
      .children(
        h.span
          .attr("aria-hidden", "true")
          .class(
            "block size-5 rounded-full bg-background shadow-sm transition-transform duration-150",
            options.checked ? "translate-x-4" : "translate-x-0",
          ),
      ),
  );
}

export function Table<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly ariaLabel: string;
    readonly className?: string;
    readonly children: C;
  },
) {
  return h.table
    .attr("aria-label", options.ariaLabel)
    .class(
      "w-full border-collapse text-[length:var(--fs-body,13px)] leading-[var(--lh-body,20px)] [--table-cell-py:--spacing(2)]",
      options.className,
    )
    .children(options.children);
}

export function TableHeader<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  children: C,
  className?: string,
) {
  return h.thead.class(className).children(children);
}

export function TableBody<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  children: C,
  className?: string,
) {
  return h.tbody.class(className).children(children);
}

export function TableRow<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly key?: string;
    readonly header?: boolean;
    readonly className?: string;
    readonly children: C;
  },
) {
  let row = h.tr
    .class(
      "relative z-10 border-b border-accent/40 transition-colors duration-80",
      !options.header && "hover:bg-hover/60",
      options.className,
    )
    .style({
      fontVariationSettings: options.header ? '"wght" 600' : '"wght" 400',
    });
  if (options.key !== undefined) {
    row = row.key(options.key);
  }
  return row.children(options.children);
}

export function TableHead<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  children: C,
  className?: string,
) {
  return h.th
    .class("py-(--table-cell-py) px-3 text-left text-foreground", className)
    .children(children);
}

export function TableCell<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  children: C,
  className?: string,
) {
  return h.td
    .class("py-(--table-cell-py) px-3 text-muted-foreground", className)
    .children(children);
}

export function Modal<M>(
  h: Html.H<M>,
  options: {
    readonly title: string;
    readonly description?: string;
    readonly size?: "default" | "lg";
    readonly onClose: M;
    readonly children: View.Input<M, never>;
    readonly footer?: View.Input<M, never>;
  },
) {
  return h.div
    .class("fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs")
    .on("click", options.onClose)
    .children(
      h.div
        .attrs({
          role: "dialog",
          "aria-modal": "true",
          "aria-label": options.title,
          "data-state": "open",
        })
        .class(
          "relative flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-2xl border border-border bg-card text-foreground shadow-2xl",
          options.size === "lg" ? "max-w-2xl" : "max-w-md",
        )
        .on("click", () => undefined)
        .children(
          h.div.class("flex items-start justify-between gap-3 border-b border-border px-5 py-4").children(
            h.div.class("grid gap-1").children(
              h.h2.class("text-title font-semibold text-foreground").children(options.title),
              options.description
                ? h.p.class("text-subtitle text-muted-foreground").children(options.description)
                : null,
            ),
            Button(h, {
              variant: "ghost",
              size: "icon",
              attrs: { "aria-label": "Close" },
              onClick: options.onClose,
              children: Icon(h, "x", { size: 16 }),
            }),
          ),
          h.div.class("overflow-y-auto px-5 py-4 grid gap-4").children(options.children),
          options.footer !== undefined &&
            h.div
              .class("flex flex-wrap items-center justify-end gap-2 border-t border-border px-5 py-3")
              .children(options.footer),
        ),
    );
}
