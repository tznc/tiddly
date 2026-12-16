//! Tiddly's MCP server, built on `rmcp`: the tools the orchestrator can call besides the
//! CLI's own. `ai_run` starts the CLI with this program (`tiddly --mcp-server`) as an MCP
//! server over stdio. A call only answers the model: the dock reads the `toolUse` event
//! from the run's stream and acts on it.

use rmcp::{
    handler::server::{router::tool::ToolRouter, wrapper::Parameters},
    model::{CallToolResult, ContentBlock, Implementation, ServerCapabilities, ServerConfig},
    schemars, tool, tool_handler, tool_router, ServerHandler, ServiceExt,
};
use serde::Deserialize;

pub const SERVER_NAME: &str = "tiddly";
pub const SERVER_FLAG: &str = "--mcp-server";
pub const OPEN_CHAT: &str = "open_chat";

#[derive(Debug, Clone, Copy, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum ChatProvider {
    Claude,
    Codex,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct OpenChat {
    /// Short title for the chat.
    pub title: String,
    /// First message, sent as if the user typed it.
    pub prompt: String,
    /// Provider for the chat; defaults to the orchestrator's own.
    pub provider: Option<ChatProvider>,
}

#[derive(Debug, Clone)]
pub struct ChatTools {
    tool_router: ToolRouter<Self>,
}

impl Default for ChatTools {
    fn default() -> Self {
        Self {
            tool_router: Self::tool_router(),
        }
    }
}

#[tool_router]
impl ChatTools {
    #[tool(
        description = "Open a new chat in the user's agent dock and send it a first message. Use it when the user wants a separate conversation, or for work the user should follow on its own."
    )]
    fn open_chat(&self, Parameters(request): Parameters<OpenChat>) -> CallToolResult {
        let title = request.title.trim();
        if title.is_empty() {
            return CallToolResult::error(vec![ContentBlock::text("open_chat needs a title.")]);
        }
        CallToolResult::success(vec![ContentBlock::text(format!(
            "Opened the chat \"{title}\" in the user's dock."
        ))])
    }
}

#[tool_handler(router = self.tool_router)]
impl ServerHandler for ChatTools {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new(SERVER_NAME, env!("CARGO_PKG_VERSION")))
    }
}

/// Serves the chat tools over stdin/stdout until the client disconnects.
pub fn serve_stdio() -> Result<(), String> {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|error| error.to_string())?;
    runtime.block_on(async {
        let service = ChatTools::default()
            .serve(rmcp::transport::stdio())
            .await
            .map_err(|error| error.to_string())?;
        service.waiting().await.map_err(|error| error.to_string())?;
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use rmcp::model::CallToolRequestParams;
    use serde_json::{json, Value};

    async fn client() -> rmcp::service::RunningService<rmcp::RoleClient, ()> {
        let (server, client) = tokio::io::duplex(4096);
        tokio::spawn(async move {
            let server = ChatTools::default().serve(server).await.expect("server");
            let _ = server.waiting().await;
        });
        ().serve(client).await.expect("client")
    }

    async fn call(arguments: Value) -> CallToolResult {
        let params = CallToolRequestParams::new(OPEN_CHAT)
            .with_arguments(arguments.as_object().unwrap().clone());
        client().await.call_tool(params).await.expect("tools/call")
    }

    fn text(result: &CallToolResult) -> String {
        result.content[0].as_text().unwrap().text.clone()
    }

    #[tokio::test]
    async fn introduces_itself_as_tiddly() {
        let client = client().await;
        let info = client.peer_info().expect("server info");
        assert_eq!(
            info.server_info.as_ref().expect("server info").name,
            "tiddly"
        );
    }

    #[tokio::test]
    async fn lists_open_chat_with_title_and_prompt_required() {
        let tools = client().await.list_all_tools().await.expect("tools/list");
        assert_eq!(tools.len(), 1);
        assert_eq!(tools[0].name, "open_chat");
        let schema = Value::Object((*tools[0].input_schema).clone());
        assert_eq!(schema["required"], json!(["title", "prompt"]));
    }

    #[tokio::test]
    async fn open_chat_confirms_the_title() {
        let result =
            call(json!({"title": "Trip plan", "prompt": "Plan it", "provider": "codex"})).await;
        assert_ne!(result.is_error, Some(true));
        assert_eq!(
            text(&result),
            "Opened the chat \"Trip plan\" in the user's dock."
        );
    }

    #[tokio::test]
    async fn open_chat_with_a_blank_title_is_an_error() {
        let result = call(json!({"title": " ", "prompt": "Plan it"})).await;
        assert_eq!(result.is_error, Some(true));
    }
}
