/**
 * Keeps a client disconnect from surfacing as an uncaught `Error: aborted`
 * (#1927).
 *
 * When a client leaves before its response finishes, Node emits `error` on the
 * request. Next attaches a no-op listener for that, but its body buffering
 * (`replaceRequestBody` in next/dist/server/body-streams) then overwrites the
 * request's listeners, and a request the proxy answers itself never gets one
 * back. Remove this module once Next keeps the listener: the first assertion
 * in disconnect-guard.test.ts fails when it does.
 */
import { subscribe } from "node:diagnostics_channel";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Socket } from "node:net";

interface RequestStartMessage {
  request: IncomingMessage;
  response: ServerResponse;
  socket: Socket;
}

export function startDisconnectGuard(): void {
  subscribe("http.server.request.start", (message) => {
    const { request, response, socket } = message as RequestStartMessage;
    // Added at close time because Next would wipe a listener added now, and
    // prepended to run before Node's own close handler emits the error.
    const ignoreAbort = () => {
      request.on("error", () => {});
    };
    socket.prependOnceListener("close", ignoreAbort);
    // A keep-alive socket outlives the request.
    response.once("finish", () => socket.removeListener("close", ignoreAbort));
  });
}
