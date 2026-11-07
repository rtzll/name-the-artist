import { Links, Meta, Outlet, Scripts } from "react-router";
import { FluidProvider } from "./fluid/lib/fluid-provider";
import { restoreTheme, ThemeToggle } from "./theme";
import "./style.css";
export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <script dangerouslySetInnerHTML={{ __html: restoreTheme }} />
        <title>Name the Artist</title>
        <link rel="icon" type="image/png" sizes="192x192" href="/icon.png" />
        <link rel="apple-touch-icon" href="/icon.png" />
        <Meta />
        <Links />
      </head>
      <body>
        <FluidProvider>{children}</FluidProvider>
        <Scripts />
      </body>
    </html>
  );
}
export default function App() {
  return (
    <div className="app-shell">
      <Outlet />
      <div className="app-controls">
        <ThemeToggle />
      </div>
    </div>
  );
}
