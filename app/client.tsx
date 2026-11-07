import { useEffect, useRef, useState } from "react";
import type { PublicState } from "../src/shared/game";
export type Room = PublicState & { serverNow: number; connected: string[] };
export function useRoom(query: string) {
  const [room, setRoom] = useState<Room | null>(null),
    [connected, setConnected] = useState(false),
    [rtt, setRtt] = useState<number | null>(null),
    [error, setError] = useState(""),
    [locked, setLocked] = useState("");
  const [closed, setClosed] = useState(false);
  const socket = useRef<WebSocket | null>(null);
  const lastRound = useRef("");
  const offset = useRef(0);
  useEffect(() => {
    if (!query) return;
    setClosed(false);
    setRoom(null);
    setLocked("");
    let disposed = false;
    let retry: ReturnType<typeof setTimeout>;
    let ping: ReturnType<typeof setInterval>;
    const connect = () => {
      const ws = new WebSocket(
        `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?${query}`,
      );
      socket.current = ws;
      ws.onopen = () => {
        setConnected(true);
        setError("");
        ws.send(JSON.stringify({ type: "ping", sentAt: Date.now() }));
        ping = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN)
            ws.send(JSON.stringify({ type: "ping", sentAt: Date.now() }));
        }, 2000);
      };
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.type === "state") {
          setRoom(msg.state);
          offset.current = msg.state.serverNow - Date.now();
          if (msg.state.round?.id !== lastRound.current) {
            lastRound.current = msg.state.round?.id;
            setLocked("");
          }
        }
        if (msg.type === "locked") setLocked(msg.option);
        if (msg.type === "error") setError(msg.error);
        if (msg.type === "pong") {
          setRtt(Date.now() - msg.sentAt);
          offset.current = msg.serverNow - (msg.sentAt + Date.now()) / 2;
        }
      };
      ws.onclose = (event) => {
        if (disposed) return;
        clearInterval(ping);
        setConnected(false);
        if (event.code === 4001) setClosed(true);
        else retry = setTimeout(connect, 1000);
      };
    };
    connect();
    return () => {
      disposed = true;
      clearTimeout(retry);
      clearInterval(ping);
      socket.current?.close();
    };
  }, [query]);
  const answer = (option: string) => {
    if (socket.current?.readyState === WebSocket.OPEN)
      socket.current.send(
        JSON.stringify({ type: "answer", roundId: room?.round?.id, option }),
      );
  };
  return { room, connected, rtt, error, locked, answer, offset, closed };
}
