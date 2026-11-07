import { index, route, type RouteConfig } from "@react-router/dev/routes";
export default [
  index("routes/host.tsx"),
  route("join", "routes/player.tsx"),
] satisfies RouteConfig;
