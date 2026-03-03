/**
 * aria2 MCP Server - Node.js implementation for aria2 download manager.
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import WebSocket from "ws";

/**
 * Aria2 Client for communicating with aria2 JSON-RPC server.
 */
class Aria2Client {
  constructor(options = {}) {
    this.rpcUrl = options.rpcUrl || process.env.ARIA2_RPC_URL || "ws://localhost:6800/jsonrpc";
    this.rpcSecret = options.rpcSecret || process.env.ARIA2_RPC_SECRET;
    this.timeout = options.timeout || parseFloat(process.env.ARIA2_TIMEOUT || "30") * 1000;

    // Detect protocol
    const url = new URL(this.rpcUrl);
    this.isWebSocket = url.protocol === "ws:" || url.protocol === "wss:";

    if (!this.isWebSocket) {
      console.warn(`Warning: URL scheme '${url.protocol}' is not WebSocket. Please use ws:// or wss://`);
    }
  }

  /**
   * Make a JSON-RPC 2.0 call to aria2.
   */
  async call(method, params = []) {
    // Add RPC secret if configured
    if (this.rpcSecret) {
      params = [`token:${this.rpcSecret}`, ...params];
    }

    const payload = {
      jsonrpc: "2.0",
      id: "aria2-mcp",
      method,
      params,
    };

    try {
      if (this.isWebSocket) {
        return await this._callWebSocket(payload);
      } else {
        return await this._callHttp(payload);
      }
    } catch (error) {
      if (error.message.includes("RPC error")) {
        throw error;
      }
      throw new Error(`RPC call failed: ${error.message}`);
    }
  }

  /**
   * Make RPC call via WebSocket.
   */
  _callWebSocket(payload) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.rpcUrl);

      const timeout = setTimeout(() => {
        ws.close();
        reject(new Error("WebSocket connection timeout"));
      }, this.timeout);

      ws.on("open", () => {
        ws.send(JSON.stringify(payload));
      });

      ws.on("message", (data) => {
        clearTimeout(timeout);
        const response = JSON.parse(data.toString());

        if (response.error) {
          reject(new Error(`RPC error (code ${response.error.code}): ${response.error.message}`));
        } else {
          resolve(response.result);
        }
        ws.close();
      });

      ws.on("error", (error) => {
        clearTimeout(timeout);
        reject(new Error(`WebSocket error: ${error.message}`));
      });
    });
  }

  /**
   * Make RPC call via HTTP (fallback).
   */
  async _callHttp(payload) {
    const response = await fetch(this.rpcUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      throw new Error(`HTTP error: ${response.status} ${response.statusText}`);
    }

    const data = await response.json();

    if (data.error) {
      throw new Error(`RPC error (code ${data.error.code}): ${data.error.message}`);
    }

    return data.result;
  }

  // Aria2 API methods
  async addUri(uris, options = null, position = null) {
    const params = [uris];
    if (options) params.push(options);
    if (position !== null) params.push(position);
    return await this.call("aria2.addUri", params);
  }

  async addTorrent(torrentData, options = null, position = null) {
    const params = [torrentData];
    if (options) params.push(options);
    if (position !== null) params.push(position);
    return await this.call("aria2.addTorrent", params);
  }

  async tellStatus(gid) {
    return await this.call("aria2.tellStatus", [gid]);
  }

  async tellActive() {
    return await this.call("aria2.tellActive", []);
  }

  async tellWaiting(offset = 0, num = 100) {
    return await this.call("aria2.tellWaiting", [offset, num]);
  }

  async tellStopped(offset = 0, num = 100) {
    return await this.call("aria2.tellStopped", [offset, num]);
  }

  async pause(gid) {
    return await this.call("aria2.pause", [gid]);
  }

  async unpause(gid) {
    return await this.call("aria2.unpause", [gid]);
  }

  async remove(gid) {
    return await this.call("aria2.remove", [gid]);
  }

  async removeDownloadResult(gid) {
    return await this.call("aria2.removeDownloadResult", [gid]);
  }

  async purgeDownloadResult() {
    return await this.call("aria2.purgeDownloadResult", []);
  }

  async getGlobalStat() {
    return await this.call("aria2.getGlobalStat", []);
  }

  async getVersion() {
    return await this.call("aria2.getVersion", []);
  }

  async getOption(gid) {
    return await this.call("aria2.getOption", [gid]);
  }

  async changeOption(gid, options) {
    return await this.call("aria2.changeOption", [gid, options]);
  }

  async pauseAll() {
    return await this.call("aria2.pauseAll", []);
  }

  async unpauseAll() {
    return await this.call("aria2.unpauseAll", []);
  }
}

// =============================================================================
// MCP Server
// =============================================================================

// Initialize aria2 client
const aria2 = new Aria2Client();

// Create MCP server
const server = new Server(
  {
    name: "aria2",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// =============================================================================
// MCP Tools
// =============================================================================

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "add_download",
        description: "Add a new download task from URL. Supports HTTP/HTTPS/FTP/SFTP/BitTorrent Magnet links.",
        inputSchema: {
          type: "object",
          properties: {
            url: {
              type: "string",
              description: "Download URL (supports HTTP/HTTPS/FTP/SFTP/Bittorrent Magnet links)",
            },
            options: {
              type: "object",
              description: "Optional download options such as: dir (directory), out (filename), split, max-connection-per-server, referer, user-agent",
            },
          },
          required: ["url"],
        },
      },
      {
        name: "add_torrent_download",
        description: "Add a BitTorrent download from a .torrent file.",
        inputSchema: {
          type: "object",
          properties: {
            torrent_file_path: {
              type: "string",
              description: "Path to the .torrent file",
            },
            options: {
              type: "object",
              description: "Optional download options",
            },
          },
          required: ["torrent_file_path"],
        },
      },
      {
        name: "get_download_status",
        description: "Get detailed status information for a specific download.",
        inputSchema: {
          type: "object",
          properties: {
            gid: {
              type: "string",
              description: "The GID (Global ID) of the download task",
            },
          },
          required: ["gid"],
        },
      },
      {
        name: "list_active_downloads",
        description: "List all currently active (downloading) tasks.",
        inputSchema: {
          type: "object",
          properties: {},
        },
      },
      {
        name: "list_waiting_downloads",
        description: "List downloads in the waiting queue (not yet started).",
        inputSchema: {
          type: "object",
          properties: {
            limit: {
              type: "number",
              description: "Maximum number of downloads to return (default: 100)",
              default: 100,
            },
          },
        },
      },
      {
        name: "list_stopped_downloads",
        description: "List stopped, completed, or failed downloads.",
        inputSchema: {
          type: "object",
          properties: {
            limit: {
              type: "number",
              description: "Maximum number of downloads to return (default: 100)",
              default: 100,
            },
          },
        },
      },
      {
        name: "pause_download",
        description: "Pause a specific download task.",
        inputSchema: {
          type: "object",
          properties: {
            gid: {
              type: "string",
              description: "The GID (Global ID) of the download to pause",
            },
          },
          required: ["gid"],
        },
      },
      {
        name: "resume_download",
        description: "Resume a paused download task.",
        inputSchema: {
          type: "object",
          properties: {
            gid: {
              type: "string",
              description: "The GID (Global ID) of the download to resume",
            },
          },
          required: ["gid"],
        },
      },
      {
        name: "remove_download",
        description: "Remove a download task.",
        inputSchema: {
          type: "object",
          properties: {
            gid: {
              type: "string",
              description: "The GID (Global ID) of the download to remove",
            },
          },
          required: ["gid"],
        },
      },
      {
        name: "pause_all_downloads",
        description: "Pause all currently active downloads.",
        inputSchema: {
          type: "object",
          properties: {},
        },
      },
      {
        name: "resume_all_downloads",
        description: "Resume all paused downloads.",
        inputSchema: {
          type: "object",
          properties: {},
        },
      },
      {
        name: "get_global_stats",
        description: "Get global statistics for the aria2 download manager.",
        inputSchema: {
          type: "object",
          properties: {},
        },
      },
      {
        name: "purge_stopped_downloads",
        description: "Clear all completed/error downloads from the result list.",
        inputSchema: {
          type: "object",
          properties: {},
        },
      },
      {
        name: "get_version",
        description: "Get aria2 version information.",
        inputSchema: {
          type: "object",
          properties: {},
        },
      },
      {
        name: "get_download_options",
        description: "Get the options for a specific download.",
        inputSchema: {
          type: "object",
          properties: {
            gid: {
              type: "string",
              description: "The GID (Global ID) of the download",
            },
          },
          required: ["gid"],
        },
      },
      {
        name: "change_download_options",
        description: "Change options for a specific download.",
        inputSchema: {
          type: "object",
          properties: {
            gid: {
              type: "string",
              description: "The GID (Global ID) of the download",
            },
            options: {
              type: "object",
              description: "Dictionary of options to change. Use kebab-case for option names (e.g., 'max-download-limit')",
            },
          },
          required: ["gid", "options"],
        },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    switch (name) {
      case "add_download": {
        const urls = args.url.split(",").map((u) => u.trim()).filter((u) => u);
        const gid = await aria2.addUri(urls, args.options || null);
        return {
          content: [{ type: "text", text: `GID: ${gid}` }],
        };
      }

      case "add_torrent_download": {
        const fs = await import("fs");
        const torrentData = fs.readFileSync(args.torrent_file_path);
        const base64Data = Buffer.from(torrentData).toString("base64");
        const gid = await aria2.addTorrent(base64Data, args.options || null);
        return {
          content: [{ type: "text", text: `GID: ${gid}` }],
        };
      }

      case "get_download_status": {
        const status = await aria2.tellStatus(args.gid);
        return {
          content: [{ type: "text", text: JSON.stringify(status, null, 2) }],
        };
      }

      case "list_active_downloads": {
        const downloads = await aria2.tellActive();
        return {
          content: [{ type: "text", text: JSON.stringify(downloads, null, 2) }],
        };
      }

      case "list_waiting_downloads": {
        const downloads = await aria2.tellWaiting(0, args.limit || 100);
        return {
          content: [{ type: "text", text: JSON.stringify(downloads, null, 2) }],
        };
      }

      case "list_stopped_downloads": {
        const downloads = await aria2.tellStopped(0, args.limit || 100);
        return {
          content: [{ type: "text", text: JSON.stringify(downloads, null, 2) }],
        };
      }

      case "pause_download": {
        const resultGid = await aria2.pause(args.gid);
        return {
          content: [{ type: "text", text: `Download ${resultGid} paused` }],
        };
      }

      case "resume_download": {
        const resultGid = await aria2.unpause(args.gid);
        return {
          content: [{ type: "text", text: `Download ${resultGid} resumed` }],
        };
      }

      case "remove_download": {
        const resultGid = await aria2.remove(args.gid);
        return {
          content: [{ type: "text", text: `Download ${resultGid} removed` }],
        };
      }

      case "pause_all_downloads": {
        await aria2.pauseAll();
        return {
          content: [{ type: "text", text: "All downloads paused" }],
        };
      }

      case "resume_all_downloads": {
        await aria2.unpauseAll();
        return {
          content: [{ type: "text", text: "All downloads resumed" }],
        };
      }

      case "get_global_stats": {
        const stats = await aria2.getGlobalStat();
        return {
          content: [{ type: "text", text: JSON.stringify(stats, null, 2) }],
        };
      }

      case "purge_stopped_downloads": {
        await aria2.purgeDownloadResult();
        return {
          content: [{ type: "text", text: "Stopped downloads purged" }],
        };
      }

      case "get_version": {
        const versionInfo = await aria2.getVersion();
        return {
          content: [{ type: "text", text: JSON.stringify(versionInfo, null, 2) }],
        };
      }

      case "get_download_options": {
        const options = await aria2.getOption(args.gid);
        return {
          content: [{ type: "text", text: JSON.stringify(options, null, 2) }],
        };
      }

      case "change_download_options": {
        await aria2.changeOption(args.gid, args.options);
        return {
          content: [{ type: "text", text: `Options updated for download ${args.gid}` }],
        };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (error) {
    return {
      content: [{ type: "text", text: `Error: ${error.message}` }],
      isError: true,
    };
  }
});

// =============================================================================
// Main Entry Point
// =============================================================================

async function main() {
  const rpcUrl = process.env.ARIA2_RPC_URL || "ws://localhost:6800/jsonrpc";
  const rpcSecret = process.env.ARIA2_RPC_SECRET;

  if (!rpcSecret) {
    console.warn("Warning: ARIA2_RPC_SECRET not set. If aria2 requires authentication, connection will fail.");
  }

  console.log(`Starting aria2 MCP server connecting to: ${rpcUrl}`);

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch(console.error);
