import "./style.css";

import { Effect, Layer } from "effect";
import { Router } from "effect/ui";
import { BrowserHost, BrowserRouter } from "effect/ui/html";

import {
  HostApi,
  HostAudio,
  HostCommandsLayer,
  HostStorage,
} from "./host-service";
import { RoomClient, SendAnswer } from "./room-client";
import { App } from "./root";
import { AppRoute } from "./routes";

const container = document.getElementById("app");
if (!container) {
  throw new Error("Missing #app mount element.");
}

const BaseServices = Layer.mergeAll(
  BrowserRouter.layer({ routes: AppRoute, warnOnUnload: false }),
  RoomClient.layer,
  HostApi.layer,
  HostAudio.layer,
  HostStorage.layer,
);

const AppServices = Layer.mergeAll(
  BaseServices,
  SendAnswer.layer.pipe(Layer.provide(BaseServices)),
  HostCommandsLayer.pipe(Layer.provide(BaseServices)),
);

const main = BrowserHost.mount(App, Router.props(AppRoute), container, {
  head: false,
}).pipe(Layer.provide(AppServices));

Effect.runFork(Layer.launch(main));
