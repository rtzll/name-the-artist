import { Links, Meta, Outlet, Scripts } from "react-router";
import { FluidProvider } from "./fluid/lib/fluid-provider";
import "./style.css";
export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Name the Artist</title>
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
  return <Outlet />;
}
