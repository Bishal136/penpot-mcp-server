import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { AsyncLocalStorage } from "async_hooks";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { ExecuteCodeTool } from "./tools/ExecuteCodeTool";
import { PluginBridge } from "./PluginBridge";
import { ConfigurationLoader } from "./ConfigurationLoader";
import { createLogger } from "./logger";
import { Tool } from "./Tool";
import { HighLevelOverviewTool } from "./tools/HighLevelOverviewTool";
import { PenpotApiInfoTool } from "./tools/PenpotApiInfoTool";
import { ExportShapeTool } from "./tools/ExportShapeTool";
import { ImportImageTool } from "./tools/ImportImageTool";
import { ReplServer } from "./ReplServer";
import { ApiDocs } from "./ApiDocs";
import { catchAsync } from "./middlewares/catchAsync";
import { createCorsMiddleware } from "./middlewares/corsMiddleware";
import { createAuthMiddleware } from "./middlewares/authMiddleware";
import { createErrorHandler } from "./middlewares/errorHandler";

/**
 * Session context for request-scoped data.
 */
export interface SessionContext {
    userToken?: string;
}

export class PenpotMcpServer {
    private readonly logger = createLogger("PenpotMcpServer");
    private readonly tools: Map<string, Tool<any>>;
    public readonly configLoader: ConfigurationLoader;
    private app: any;
    private httpServer: any;
    public readonly pluginBridge: PluginBridge;
    private readonly replServer: ReplServer;
    private apiDocs: ApiDocs;

    /**
     * Manages session-specific context, particularly user tokens for each request.
     */
    private readonly sessionContext = new AsyncLocalStorage<SessionContext>();

    private readonly transports = {
        streamable: {} as Record<string, { transport: StreamableHTTPServerTransport; server: McpServer }>,
        sse: {} as Record<string, { transport: SSEServerTransport; server: McpServer; userToken?: string }>,
    };

    private readonly port: number;
    private readonly webSocketPort: number;
    private readonly replPort: number;
    private readonly listenAddress: string;
    private readonly authToken: string;
    private readonly corsOrigins: string;
    private readonly publicUrl?: string;
    /**
     * the address (domain name or IP address) via which clients can reach the MCP server
     */
    public readonly serverAddress: string;

    constructor(private isMultiUser: boolean = false) {
        // read port configuration from environment variables
        this.port = parseInt(process.env.PENPOT_MCP_SERVER_PORT ?? "4401", 10);
        this.webSocketPort = parseInt(process.env.PENPOT_MCP_WEBSOCKET_PORT ?? "4402", 10);
        this.replPort = parseInt(process.env.PENPOT_MCP_REPL_PORT ?? "4403", 10);
        this.listenAddress = process.env.PENPOT_MCP_SERVER_LISTEN_ADDRESS ?? "localhost";
        this.serverAddress = process.env.PENPOT_MCP_SERVER_ADDRESS ?? "localhost";
        this.authToken = process.env.PENPOT_MCP_AUTH_TOKEN?.trim() ?? "";
        this.corsOrigins = process.env.PENPOT_MCP_CORS_ORIGINS ?? "*";
        const rawPublicUrl = process.env.PENPOT_MCP_PUBLIC_URL?.trim();
        this.publicUrl = rawPublicUrl ? rawPublicUrl.replace(/\/+$/, "") : undefined;

        this.configLoader = new ConfigurationLoader();
        this.apiDocs = new ApiDocs();

        this.tools = new Map<string, Tool<any>>();
        this.pluginBridge = new PluginBridge(this, this.webSocketPort);
        this.replServer = new ReplServer(this.pluginBridge, this.replPort);

        this.initializeTools();
    }

    /**
     * Indicates whether the server is running in multi-user mode,
     * where user tokens are required for authentication.
     */
    public isMultiUserMode(): boolean {
        return this.isMultiUser;
    }

    /**
     * Indicates whether the server is running in remote mode.
     *
     * In remote mode, the server is not assumed to be accessed only by a local user on the same machine,
     * with corresponding limitations being enforced.
     * Remote mode can be explicitly enabled by setting the environment variable PENPOT_MCP_REMOTE_MODE
     * to "true". Enabling multi-user mode forces remote mode, regardless of the value of the environment
     * variable.
     */
    public isRemoteMode(): boolean {
        const isRemoteModeRequested: boolean = process.env.PENPOT_MCP_REMOTE_MODE === "true";
        return this.isMultiUserMode() || isRemoteModeRequested;
    }

    /**
     * Indicates whether file system access is enabled for MCP tools.
     * Access is enabled only in local mode, where the file system is assumed
     * to belong to the user running the server locally.
     */
    public isFileSystemAccessEnabled(): boolean {
        return !this.isRemoteMode();
    }

    public getInitialInstructions(): string {
        let instructions = this.configLoader.getInitialInstructions();
        instructions = instructions.replace("$api_types", this.apiDocs.getTypeNames().join(", "));
        return instructions;
    }

    /**
     * Retrieves the current session context.
     *
     * @returns The session context for the current request, or undefined if not in a request context
     */
    public getSessionContext(): SessionContext | undefined {
        return this.sessionContext.getStore();
    }

    private initializeTools(): void {
        // Create relevant tool instances (depending on file system access)
        const toolInstances: Tool<any>[] = [
            new ExecuteCodeTool(this),
            new HighLevelOverviewTool(this),
            new PenpotApiInfoTool(this, this.apiDocs),
            new ExportShapeTool(this), // tool adapts to file system access internally
        ];
        if (this.isFileSystemAccessEnabled()) {
            toolInstances.push(new ImportImageTool(this));
        }

        for (const tool of toolInstances) {
            const toolName = tool.getToolName();
            this.tools.set(toolName, tool);
            this.logger.info(`Registering tool: ${toolName}`);
        }
    }

    private createMcpServer(): McpServer {
        const mcpServer = new McpServer(
            {
                name: "penpot-mcp-server",
                version: "1.0.0",
            },
            {
                instructions: this.getInitialInstructions(),
            }
        );

        for (const [toolName, tool] of this.tools.entries()) {
            mcpServer.registerTool(
                toolName,
                {
                    description: tool.getToolDescription(),
                    inputSchema: tool.getInputSchema(),
                },
                async (args) => {
                    return tool.execute(args);
                }
            );
        }

        return mcpServer;
    }

    private setupHttpEndpoints(): void {
        const authMiddleware = createAuthMiddleware(this.authToken);

        /**
         * Unauthenticated health check endpoint for Docker / reverse proxy probes
         */
        this.app.get("/health", (_req: any, res: any) => {
            res.json({
                status: "ok",
                remoteMode: this.isRemoteMode(),
                multiUserMode: this.isMultiUserMode(),
                authEnabled: Boolean(this.authToken),
                connectedPlugins: this.pluginBridge.getConnectedClientCount(),
                publicUrl: this.publicUrl ?? null,
            });
        });

        /**
         * Modern Streamable HTTP connection endpoint
         */
        this.app.all(
            "/mcp",
            authMiddleware,
            catchAsync(async (req: any, res: any) => {
                const userToken = req.query.userToken as string | undefined;

                await this.sessionContext.run({ userToken }, async () => {
                    const { randomUUID } = await import("node:crypto");

                    const sessionId = req.headers["mcp-session-id"] as string | undefined;
                    this.logger.info(
                        `HTTP ${req.method} /mcp sessionId=${sessionId ?? "none"} rpcMethod=${req.body?.method ?? "none"} knownSessions=${Object.keys(this.transports.streamable).length}`
                    );
                    let transport: StreamableHTTPServerTransport;

                    if (sessionId && this.transports.streamable[sessionId]) {
                        transport = this.transports.streamable[sessionId].transport;
                    } else if (sessionId && !this.transports.streamable[sessionId]) {
                        res.status(404).json({
                            jsonrpc: "2.0",
                            error: {
                                code: -32001,
                                message: "Session not found",
                            },
                            id: null,
                        });
                        return;
                    } else {
                        const mcpServer = this.createMcpServer();
                        transport = new StreamableHTTPServerTransport({
                            sessionIdGenerator: () => randomUUID(),
                            onsessioninitialized: (id: string) => {
                                this.logger.info(`Initialized StreamableHTTP session: ${id}`);
                                this.transports.streamable[id] = { transport, server: mcpServer };
                            },
                        });

                        transport.onclose = () => {
                            if (transport.sessionId) {
                                this.logger.info(`Closed StreamableHTTP session: ${transport.sessionId}`);
                                delete this.transports.streamable[transport.sessionId];
                            }
                            mcpServer.close().catch(() => {});
                        };

                        await mcpServer.connect(transport);
                    }

                    await transport.handleRequest(req, res, req.body);
                });
            })
        );

        /**
         * Legacy SSE connection endpoint
         */
        this.app.get(
            "/sse",
            authMiddleware,
            catchAsync(async (req: any, res: any) => {
                const userToken = req.query.userToken as string | undefined;
                const queryToken =
                    typeof req.query.token === "string" && req.query.token.trim().length > 0
                        ? req.query.token.trim()
                        : undefined;
                const messagesEndpoint = queryToken ? `/messages?token=${encodeURIComponent(queryToken)}` : "/messages";

                await this.sessionContext.run({ userToken }, async () => {
                    const mcpServer = this.createMcpServer();
                    const transport = new SSEServerTransport(messagesEndpoint, res);
                    this.transports.sse[transport.sessionId] = { transport, server: mcpServer, userToken };

                    res.on("close", () => {
                        delete this.transports.sse[transport.sessionId];
                        mcpServer.close().catch(() => {});
                    });

                    await mcpServer.connect(transport);
                });
            })
        );

        /**
         * SSE message POST endpoint (using previously established session)
         */
        this.app.post(
            "/messages",
            authMiddleware,
            catchAsync(async (req: any, res: any) => {
                const sessionId = req.query.sessionId as string;
                const session = this.transports.sse[sessionId];

                if (session) {
                    await this.sessionContext.run({ userToken: session.userToken }, async () => {
                        await session.transport.handlePostMessage(req, res, req.body);
                    });
                } else {
                    res.status(400).send("No transport found for sessionId");
                }
            })
        );
    }

    async start(): Promise<void> {
        const { default: express } = await import("express");
        this.app = express();
        this.app.set("trust proxy", true);
        this.app.use(createCorsMiddleware(this.corsOrigins));
        this.app.use(express.json({ limit: "10mb" }));

        this.setupHttpEndpoints();
        this.app.use(createErrorHandler(this.logger));

        return new Promise((resolve) => {
            this.httpServer = this.app.listen(this.port, this.listenAddress, async () => {
                this.logger.info(`Multi-user mode: ${this.isMultiUserMode()}`);
                this.logger.info(`Remote mode: ${this.isRemoteMode()}`);
                this.logger.info(`Auth token enabled: ${Boolean(this.authToken)}`);
                this.logger.info(`Modern Streamable HTTP endpoint: http://${this.serverAddress}:${this.port}/mcp`);
                this.logger.info(`Legacy SSE endpoint: http://${this.serverAddress}:${this.port}/sse`);
                this.logger.info(`WebSocket server URL: ws://${this.serverAddress}:${this.webSocketPort}`);
                if (this.publicUrl) {
                    this.logger.info(`Public Streamable HTTP endpoint: ${this.publicUrl}/mcp`);
                    this.logger.info(`Public Legacy SSE endpoint: ${this.publicUrl}/sse`);
                    this.logger.info(`Public Plugin Manifest URL: ${this.publicUrl}/manifest.json`);
                }

                // start the REPL server
                await this.replServer.start();

                resolve();
            });
        });
    }

    /**
     * Stops the MCP server and associated services.
     *
     * Gracefully shuts down the HTTP server, WebSocket bridge, and REPL server.
     */
    public async stop(): Promise<void> {
        this.logger.info("Stopping Penpot MCP Server...");
        if (this.httpServer) {
            await new Promise<void>((resolve) => {
                this.httpServer.close(() => resolve());
            });
        }
        await this.pluginBridge.close();
        await this.replServer.stop();
        this.logger.info("Penpot MCP Server stopped");
    }
}
