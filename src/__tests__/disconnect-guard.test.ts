import { once } from "node:events";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import net, { type AddressInfo } from "node:net";
import { getCloneableBody } from "next/dist/server/body-streams";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startDisconnectGuard } from "@/lib/disconnect-guard";

const POST = "POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 2\r\n\r\n{}";

describe("startDisconnectGuard", () => {
  const server = http.createServer();
  let client: net.Socket;

  async function sendRequest(): Promise<[IncomingMessage, ServerResponse]> {
    const received = once(server, "request");
    client.write(POST);
    return (await received) as [IncomingMessage, ServerResponse];
  }

  beforeAll(async () => {
    startDisconnectGuard();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
  });

  beforeEach(async () => {
    client = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
    await once(client, "connect");
  });

  afterAll(() => {
    client.destroy();
    server.close();
  });

  it("handles the abort of a request whose listeners Next's body buffering dropped", async () => {
    const [request] = await sendRequest();
    const body = getCloneableBody(request);
    body.cloneBodyStream();
    await body.finalize();
    expect(request.listenerCount("error")).toBe(0);

    const uncaught: Error[] = [];
    const onUncaught = (error: Error) => uncaught.push(error);
    process.on("uncaughtException", onUncaught);
    try {
      const closed = once(request.socket, "close");
      client.destroy();
      await closed;
      // The stream emits its error on a later tick than the socket's close.
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.off("uncaughtException", onUncaught);
    }

    expect(request.errored).toMatchObject({ message: "aborted", code: "ECONNRESET" });
    expect(uncaught).toEqual([]);
  });

  it("leaves nothing behind on a keep-alive socket once a request is answered", async () => {
    const closeListeners: number[] = [];
    for (let i = 0; i < 3; i++) {
      const [request, response] = await sendRequest();
      closeListeners.push(request.socket.listenerCount("close"));
      const answered = once(client, "data");
      response.end("ok");
      await answered;
    }

    expect(closeListeners[2]).toBe(closeListeners[0]);
  });
});
