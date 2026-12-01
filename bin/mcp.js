import { Server, PROTOCOL_VERSION_META_KEY } from "@modelcontextprotocol/server";
import { serveStdio, StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { getToolManifest, executeTool } from "../src/tools.js";

let era;
const active = new Set();
class LocalTransport extends StdioServerTransport {
  async start() {
    const dispatch = this.onmessage;
    this.onmessage = (message, extra) => {
      const modern = message.params?._meta && Object.hasOwn(message.params._meta, PROTOCOL_VERSION_META_KEY);
      if (era !== "modern" && !modern && message.jsonrpc === "2.0" && message.method === "ping"
        && (typeof message.id === "string" || typeof message.id === "number")) {
        this.send({ jsonrpc: "2.0", id: message.id, result: {} }).catch((error) => this.onerror?.(error));
        return;
      }
      dispatch?.(message, extra);
    };
    return super.start();
  }
}

async function createServer(context) {
  era = context.era;
  let manifest = await getToolManifest();
  const server = new Server(manifest.serverInfo, {
    instructions: manifest.serverInfo.description,
    capabilities: { tools: { listChanged: true } },
  });
  server.setRequestHandler("tools/list", async () => {
    const latest = await getToolManifest();
    const changed = JSON.stringify(latest.tools) !== JSON.stringify(manifest.tools);
    manifest = latest;
    if (changed) {
      await server.sendToolListChanged();
    }
    const { protocol, serverInfo, ...result } = manifest;
    return result;
  });
  server.setRequestHandler("tools/call", async ({ params }, context) => {
    const operation = executeTool(params.name, params.arguments ?? {}, { signal: context.mcpReq.signal });
    active.add(operation);
    try { return await operation; }
    finally { active.delete(operation); }
  });
  return server;
}

const handle = serveStdio(createServer, { transport: new LocalTransport() });
let stopping;
const stop = () => {
  stopping ??= (async () => {
    await handle.close();
    await Promise.allSettled([...active]);
  })();
  stopping.catch(error => { console.error(error.message); process.exitCode = 1; });
};
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
