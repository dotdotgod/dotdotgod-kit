# Release 0.17.0

Pi shares a local MCP runtime on macOS, Linux and Windows. Set `DOTDOTGOD_SHARED_MCP=0` to force dedicated stdio. Interrupted tool calls are not replayed.

The CLI and Pi support the OpenAI Decisions classifier. Direct HTTPS decision and embedding providers can use a loopback SOCKS5h proxy. See [decision configuration](../spec/DECISION_CONFIG.md) and [embedding configuration](../spec/EMBEDDING_CONFIG.md).
