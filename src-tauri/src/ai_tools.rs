//! Tiddly's MCP server, built on `rmcp`: the tools agent chats can call besides the
//! CLI's own, to open chats, message each other and keep their cards on the board. `ai_run` starts the CLI with this program (`tiddly --mcp-server`) as an MCP
//! server over stdio. A call only answers the model: the dock reads the `toolUse` event
//! from the run's stream and acts on it.

use rmcp::{
    handler::server::{router::tool::ToolRouter, wrapper::Parameters},
    model::{CallToolResult, ContentBlock, Implementation, ServerCapabilities, ServerConfig},
    schemars, tool, tool_handler, tool_router, ServerHandler, ServiceExt,
};
use serde::{Deserialize, Serialize};

use crate::tool_channel::{forward, TOKEN_ENV, URL_ENV};

pub const SERVER_NAME: &str = "tiddly";
pub const SERVER_FLAG: &str = "--mcp-server";
pub const OPEN_CHAT: &str = "open_chat";
pub const SEND_MESSAGE: &str = "send_message";
pub const ADD_TASK: &str = "add_task";
pub const UPDATE_TASK: &str = "update_task";
pub const PLUGIN_LIST: &str = "plugin_list";
pub const PLUGIN_READ: &str = "plugin_read";
pub const PLUGIN_VALIDATE: &str = "plugin_validate";
pub const PLUGIN_WRITE: &str = "plugin_write";
pub const PLUGIN_REQUEST_ENABLE: &str = "plugin_request_enable";
pub const PLUGIN_DISABLE: &str = "plugin_disable";
pub const PLUGIN_HISTORY: &str = "plugin_history";
pub const PLUGIN_REVERT: &str = "plugin_revert";
pub const PLUGIN_PREVIEW: &str = "plugin_preview";
pub const PLUGIN_GUIDE: &str = "plugin_guide";
pub const PLUGIN_EXPORT: &str = "plugin_export";
pub const PLUGIN_PUBLISH: &str = "plugin_publish";
pub const REGISTRY_SEARCH: &str = "registry_search";
pub const REGISTRY_INSTALL: &str = "registry_install";

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
pub struct RegistrySearch {
    /// Text to match in plugin names and descriptions; empty for the newest plugins.
    pub query: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
pub struct RegistryInstall {
    /// The plugin's slug from registry_search.
    pub slug: String,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
pub struct PluginGuide {
    /// A topic or template name; leave out for the index of topics.
    pub topic: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
pub struct PluginPreview {
    /// Plugin title, e.g. "$:/plugins/user/habits". Pending plugins can be previewed.
    pub plugin: String,
    /// Title of the tiddler to open in the preview, e.g. the plugin's page.
    pub open: Option<String>,
    /// Sample tiddlers for the preview wiki, keyed by title (all fields as strings). The
    /// preview has no access to the user's wiki, so seed the data the view needs.
    pub seed:
        Option<std::collections::BTreeMap<String, std::collections::BTreeMap<String, String>>>,
    /// Viewport width in pixels (default 1280).
    pub width: Option<u32>,
    /// Viewport height in pixels (default 800).
    pub height: Option<u32>,
}

/// A preview answer as the agent sees it: the screenshot as an image, then errors and text.
fn preview_result(result: &serde_json::Value) -> CallToolResult {
    let mut content = Vec::new();
    if let Some(png) = result["png"].as_str().filter(|png| !png.is_empty()) {
        content.push(ContentBlock::image(png, "image/png"));
    }
    let errors: Vec<&str> = result["errors"]
        .as_array()
        .map(|errors| errors.iter().filter_map(|error| error.as_str()).collect())
        .unwrap_or_default();
    let summary = if errors.is_empty() {
        "No errors while the preview booted and rendered.".to_string()
    } else {
        format!(
            "Errors while the preview booted and rendered:\n- {}",
            errors.join("\n- ")
        )
    };
    let text = result["text"].as_str().unwrap_or_default();
    content.push(ContentBlock::text(format!(
        "{summary}\n\nVisible text:\n{text}"
    )));
    CallToolResult::success(content)
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
pub struct PluginRef {
    /// Plugin title, e.g. "$:/plugins/user/habits".
    pub plugin: String,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
pub struct PluginDisable {
    /// A user plugin title, "$:/plugins/user/<slug>".
    pub plugin: String,
    /// True to turn it off, false to turn it back on.
    pub disabled: bool,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct PluginRevert {
    /// A user plugin title, "$:/plugins/user/<slug>".
    pub plugin: String,
    /// A version id from plugin_history.
    pub version_id: i64,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
pub struct PluginWrite {
    /// The plugin is "$:/plugins/user/<slug>". Lower-case letters, digits and dashes.
    pub slug: String,
    /// Display name shown in Settings and at review.
    pub name: Option<String>,
    /// One line on what the plugin does, shown at review.
    pub description: Option<String>,
    /// Inner tiddlers to add or replace, keyed by title. A title without "$:/" is relative to
    /// the plugin ("page" becomes "$:/plugins/user/<slug>/page"). A title outside the plugin
    /// overrides that tiddler (for example a built-in plugin's stylesheet).
    pub tiddlers:
        Option<std::collections::BTreeMap<String, std::collections::BTreeMap<String, String>>>,
    /// Inner tiddler titles to remove.
    pub remove: Option<Vec<String>>,
    /// Start from an empty plugin instead of patching the existing one.
    pub replace: Option<bool>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
pub struct PluginValidate {
    /// Title of the plugin pack to check, e.g. "$:/plugins/user/habits".
    pub plugin: String,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
pub struct PluginList {
    /// Only plugins whose title, name or description contains this text.
    pub query: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
pub struct PluginRead {
    /// Plugin title, e.g. "$:/plugins/tiddly-inbox" or "$:/plugins/user/habits".
    pub plugin: String,
    /// Only these inner tiddler titles.
    pub titles: Option<Vec<String>>,
    /// Only inner tiddlers of this type, e.g. "text/css" or "application/javascript".
    #[serde(rename = "type")]
    pub content_type: Option<String>,
}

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

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct SendMessage {
    /// Title of the chat to message, or "Orchestrator".
    pub to: String,
    /// The message. The recipient sees it as a message from you and answers with send_message.
    pub message: String,
    /// Title of the card this message is about, to keep it in that card's thread.
    pub task: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct AddTask {
    /// Card title, unique on the board.
    pub title: String,
    /// What the task is, self-contained.
    pub brief: String,
    /// Titles of cards that must be done before this one can start.
    pub needs: Option<Vec<String>>,
    /// True to have a subagent run the card; otherwise you own it and work it yourself.
    pub delegate: Option<bool>,
    /// The subagent's agent, with delegate; defaults to claude.
    pub provider: Option<ChatProvider>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "kebab-case")]
pub enum TaskStatus {
    Todo,
    Running,
    NeedsInput,
    Done,
    Failed,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct UpdateTask {
    /// Title of one of your cards.
    pub title: String,
    pub status: TaskStatus,
    /// Progress or result, added to the card's thread.
    pub note: Option<String>,
}

fn error(text: &str) -> CallToolResult {
    CallToolResult::error(vec![ContentBlock::text(text)])
}

fn ok(text: String) -> CallToolResult {
    CallToolResult::success(vec![ContentBlock::text(text)])
}

#[derive(Debug, Clone)]
pub struct ChatTools {
    tool_router: ToolRouter<Self>,
    /// The app's tool channel URL and this run's token, from the environment.
    channel: Option<(String, String)>,
}

impl Default for ChatTools {
    fn default() -> Self {
        let channel = std::env::var(URL_ENV)
            .ok()
            .zip(std::env::var(TOKEN_ENV).ok());
        Self::with_channel(channel)
    }
}

impl ChatTools {
    pub fn with_channel(channel: Option<(String, String)>) -> Self {
        Self {
            tool_router: Self::tool_router(),
            channel,
        }
    }

    /// Runs a tool in the app and returns its JSON result as text.
    async fn forward(&self, name: &'static str, arguments: impl Serialize) -> CallToolResult {
        match self.call_app(name, arguments).await {
            Ok(result) => ok(serde_json::to_string_pretty(&result).unwrap_or_default()),
            Err(message) => error(&message),
        }
    }

    async fn call_app(
        &self,
        name: &'static str,
        arguments: impl Serialize,
    ) -> Result<serde_json::Value, String> {
        let Some((url, token)) = self.channel.clone() else {
            return Err(
                "Plugin tools need the Tiddly app, which did not start this tool server.".into(),
            );
        };
        let arguments = serde_json::to_value(arguments).unwrap_or_default();
        tokio::task::spawn_blocking(move || forward(&url, &token, name, arguments))
            .await
            .map_err(|join| join.to_string())?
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

    #[tool(
        description = "Send a message to another chat in the dock, or to the Orchestrator. It starts a turn there, after any turn already running. Answers come back to you the same way."
    )]
    fn send_message(&self, Parameters(request): Parameters<SendMessage>) -> CallToolResult {
        let to = request.to.trim();
        if to.is_empty() || request.message.trim().is_empty() {
            return error("send_message needs a recipient and a message.");
        }
        ok(format!(
            "Sent to \"{to}\". Its reply comes back as a message."
        ))
    }

    #[tool(
        description = "Add a card to the board. By default you own it, to track one of your open tasks: you work it and keep it current with update_task. With delegate true, Tiddly runs it with a subagent instead."
    )]
    fn add_task(&self, Parameters(request): Parameters<AddTask>) -> CallToolResult {
        let title = request.title.trim();
        if title.is_empty() {
            return error("add_task needs a title.");
        }
        let needs = request.needs.unwrap_or_default();
        if needs.is_empty() {
            return ok(format!("Added the card \"{title}\" to the board."));
        }
        ok(format!(
            "Added the card \"{title}\" to the board, waiting on: {}.",
            needs.join(", ")
        ))
    }

    #[tool(
        description = "Move one of your cards to another status, with an optional note for its thread."
    )]
    fn update_task(&self, Parameters(request): Parameters<UpdateTask>) -> CallToolResult {
        let title = request.title.trim();
        if title.is_empty() {
            return error("update_task needs a title.");
        }
        let status = serde_json::to_value(request.status)
            .ok()
            .and_then(|value| value.as_str().map(String::from))
            .unwrap_or_default();
        ok(format!("Moved \"{title}\" to {status}."))
    }

    #[tool(
        description = "Read Tiddly's guide to building plugins: how packs work, widgets, filters, storing app data, theme tokens, safety, and templates for a sidebar panel, a page view, a toolbar button and a data app. Call it with no topic first."
    )]
    fn plugin_guide(&self, Parameters(request): Parameters<PluginGuide>) -> CallToolResult {
        match crate::plugin_guide::guide(request.topic.as_deref()) {
            Ok(text) => ok(text.to_string()),
            Err(message) => error(&message),
        }
    }

    #[tool(
        description = "List the wiki's plugins: built-in ones and installed ones (from the wiki folder), with status (enabled, disabled, or pending the user's review) and whether each has JavaScript."
    )]
    async fn plugin_list(&self, Parameters(request): Parameters<PluginList>) -> CallToolResult {
        self.forward(PLUGIN_LIST, request).await
    }

    #[tool(
        description = "Read a plugin's inner tiddlers (all fields, including text). Use it to see a built-in plugin's styles, templates and tags before you override them."
    )]
    async fn plugin_read(&self, Parameters(request): Parameters<PluginRead>) -> CallToolResult {
        self.forward(PLUGIN_READ, request).await
    }

    #[tool(
        description = "Check a plugin pack without running it: JSON shape, namespace, protected overrides, JavaScript syntax, module types, and that every <$widget> its wikitext uses is exported. Also lists what its code can reach (risks), which the user sees at review. Fix every error before asking the user to enable the plugin."
    )]
    async fn plugin_validate(
        &self,
        Parameters(request): Parameters<PluginValidate>,
    ) -> CallToolResult {
        self.forward(PLUGIN_VALIDATE, request).await
    }

    #[tool(
        description = "Create or patch a user plugin, saved as one JSON plugin tiddler \"$:/plugins/user/<slug>\" in the wiki folder. It stays pending, and does not run, until the user reviews and approves it. Returns the new version and its validation."
    )]
    async fn plugin_write(&self, Parameters(request): Parameters<PluginWrite>) -> CallToolResult {
        self.forward(PLUGIN_WRITE, request).await
    }

    #[tool(
        description = "Ask the user to review and approve a pending plugin. Opens the review dialog (contents, risks) and waits for the answer. On approval the wiki reloads with the plugin running. Returns {approved: true|false}."
    )]
    async fn plugin_request_enable(
        &self,
        Parameters(request): Parameters<PluginRef>,
    ) -> CallToolResult {
        self.forward(PLUGIN_REQUEST_ENABLE, request).await
    }

    #[tool(
        description = "Render a plugin (pending ones too) in a sandboxed preview wiki, without access to the user's data or the disk, and return a screenshot, any errors raised while it booted and rendered, and the visible text. Use it after plugin_write to check your work, and iterate."
    )]
    async fn plugin_preview(
        &self,
        Parameters(request): Parameters<PluginPreview>,
    ) -> CallToolResult {
        match self.call_app(PLUGIN_PREVIEW, request).await {
            Ok(result) => preview_result(&result),
            Err(message) => error(&message),
        }
    }

    #[tool(
        description = "Export a plugin as a TiddlyWiki JSON file to share. Returns a file name and the JSON; anyone can drag the file into Tiddly to import it, and it stays off until they review it."
    )]
    async fn plugin_export(&self, Parameters(request): Parameters<PluginRef>) -> CallToolResult {
        self.forward(PLUGIN_EXPORT, request).await
    }

    #[tool(
        description = "Publish a user plugin to the Tiddly plugin registry so other users can install it. Needs the user signed in. Shows the user a confirmation and waits; returns {published: true, slug, version} or {published: false}. Validate it first, and bump the version with plugin_write for an update."
    )]
    async fn plugin_publish(&self, Parameters(request): Parameters<PluginRef>) -> CallToolResult {
        self.forward(PLUGIN_PUBLISH, request).await
    }

    #[tool(
        description = "Search the Tiddly plugin registry (plugins shared by other users) by name or description. Needs the user signed in. Check here before building something that may already exist."
    )]
    async fn registry_search(
        &self,
        Parameters(request): Parameters<RegistrySearch>,
    ) -> CallToolResult {
        self.forward(REGISTRY_SEARCH, request).await
    }

    #[tool(
        description = "Install a plugin from the registry into this wiki as $:/plugins/registry/<slug>. It stays off until the user reviews it (plugin_request_enable)."
    )]
    async fn registry_install(
        &self,
        Parameters(request): Parameters<RegistryInstall>,
    ) -> CallToolResult {
        self.forward(REGISTRY_INSTALL, request).await
    }

    #[tool(description = "Turn a user plugin off or back on. The wiki reloads to apply it.")]
    async fn plugin_disable(
        &self,
        Parameters(request): Parameters<PluginDisable>,
    ) -> CallToolResult {
        self.forward(PLUGIN_DISABLE, request).await
    }

    #[tool(
        description = "List the saved versions of a user plugin, newest first, for plugin_revert."
    )]
    async fn plugin_history(&self, Parameters(request): Parameters<PluginRef>) -> CallToolResult {
        self.forward(PLUGIN_HISTORY, request).await
    }

    #[tool(
        description = "Restore a user plugin to a saved version (from plugin_history). The restored version is pending until the user approves it again."
    )]
    async fn plugin_revert(&self, Parameters(request): Parameters<PluginRevert>) -> CallToolResult {
        self.forward(PLUGIN_REVERT, request).await
    }
}

#[tool_handler(router = self.tool_router)]
impl ServerHandler for ChatTools {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new(SERVER_NAME, env!("CARGO_PKG_VERSION")))
    }
}

/// The tools as specs for a direct-API or hosted chat.
pub fn tool_specs() -> Vec<crate::ai_turns::ToolSpec> {
    ChatTools::with_channel(None)
        .tool_router
        .list_all()
        .into_iter()
        .map(|tool| crate::ai_turns::ToolSpec {
            name: tool.name.to_string(),
            description: tool
                .description
                .map(|text| text.to_string())
                .unwrap_or_default(),
            schema: serde_json::Value::Object((*tool.input_schema).clone()),
        })
        .collect()
}

/// Runs one tool call in this process, through the same MCP server code the CLIs use,
/// for a direct-API or hosted chat. `channel` is the app's tool channel URL and a token.
pub fn call_tool_blocking(
    channel: Option<(String, String)>,
    call: &crate::ai_turns::ToolCall,
) -> crate::ai_turns::ToolOutput {
    let failed = |text: String| crate::ai_turns::ToolOutput {
        id: call.id.clone(),
        text,
        image_png: None,
        is_error: true,
    };
    let Some(arguments) = call.input.as_object().cloned() else {
        return failed("Tool arguments must be a JSON object.".into());
    };
    let runtime = match tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(error) => return failed(error.to_string()),
    };
    let name = call.name.clone();
    let result = runtime.block_on(async move {
        let (server, client) = tokio::io::duplex(64 * 1024);
        tokio::spawn(async move {
            if let Ok(server) = ChatTools::with_channel(channel).serve(server).await {
                let _ = server.waiting().await;
            }
        });
        let client = ().serve(client).await.map_err(|error| error.to_string())?;
        let params = rmcp::model::CallToolRequestParams::new(name).with_arguments(arguments);
        let result = client
            .call_tool(params)
            .await
            .map_err(|error| error.to_string());
        let _ = client.cancel().await;
        result
    });
    match result {
        Err(error) => failed(error),
        Ok(result) => {
            let mut text = Vec::new();
            let mut image_png = None;
            for block in &result.content {
                match block {
                    ContentBlock::Text(part) => text.push(part.text.clone()),
                    ContentBlock::Image(image) if image_png.is_none() => {
                        image_png = Some(image.data.clone())
                    }
                    _ => {}
                }
            }
            crate::ai_turns::ToolOutput {
                id: call.id.clone(),
                text: text.join("\n"),
                image_png,
                is_error: result.is_error == Some(true),
            }
        }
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

    async fn call_tool(name: &'static str, arguments: Value) -> CallToolResult {
        let params =
            CallToolRequestParams::new(name).with_arguments(arguments.as_object().unwrap().clone());
        client().await.call_tool(params).await.expect("tools/call")
    }

    async fn call(arguments: Value) -> CallToolResult {
        call_tool(OPEN_CHAT, arguments).await
    }

    async fn schema(name: &str) -> Value {
        let tools = client().await.list_all_tools().await.expect("tools/list");
        let tool = tools.iter().find(|tool| tool.name == name).expect(name);
        Value::Object((*tool.input_schema).clone())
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
    async fn lists_the_chat_and_board_tools() {
        let tools = client().await.list_all_tools().await.expect("tools/list");
        let mut names: Vec<_> = tools.iter().map(|tool| tool.name.to_string()).collect();
        names.sort();
        assert_eq!(
            names,
            [
                "add_task",
                "open_chat",
                "plugin_disable",
                "plugin_export",
                "plugin_guide",
                "plugin_history",
                "plugin_list",
                "plugin_preview",
                "plugin_publish",
                "plugin_read",
                "plugin_request_enable",
                "plugin_revert",
                "plugin_validate",
                "plugin_write",
                "registry_install",
                "registry_search",
                "send_message",
                "update_task"
            ]
        );
        assert_eq!(
            schema(OPEN_CHAT).await["required"],
            json!(["title", "prompt"])
        );
        assert_eq!(
            schema(SEND_MESSAGE).await["required"],
            json!(["to", "message"])
        );
        assert_eq!(
            schema(ADD_TASK).await["required"],
            json!(["title", "brief"])
        );
        assert!(schema(ADD_TASK).await["properties"]["delegate"].is_object());
        assert_eq!(
            schema(UPDATE_TASK).await["required"],
            json!(["title", "status"])
        );
    }

    async fn call_with_channel(
        channel: Option<(String, String)>,
        name: &'static str,
        arguments: Value,
    ) -> CallToolResult {
        let (server, client) = tokio::io::duplex(4096);
        tokio::spawn(async move {
            let server = ChatTools::with_channel(channel)
                .serve(server)
                .await
                .expect("server");
            let _ = server.waiting().await;
        });
        let client = ().serve(client).await.expect("client");
        let params =
            CallToolRequestParams::new(name).with_arguments(arguments.as_object().unwrap().clone());
        client.call_tool(params).await.expect("tools/call")
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn plugin_tools_run_in_the_app_through_the_tool_channel() {
        let channel = crate::tool_channel::echo_channel();
        let token = channel.issue_token("main");
        let result = call_with_channel(
            Some((channel.url().to_string(), token)),
            PLUGIN_READ,
            json!({"plugin": "$:/plugins/tiddly-inbox", "type": "text/css"}),
        )
        .await;
        assert_ne!(result.is_error, Some(true));
        let answer: Value = serde_json::from_str(&text(&result)).unwrap();
        assert_eq!(answer["name"], "plugin_read");
        assert_eq!(answer["arguments"]["type"], "text/css");
        assert_eq!(answer["label"], "main");
    }

    #[test]
    fn preview_answers_with_the_screenshot_then_errors_and_text() {
        let result = preview_result(&json!({"png": "AAAA", "errors": ["boom"], "text": "Habits"}));
        assert!(matches!(&result.content[0], ContentBlock::Image(image) if image.data == "AAAA"));
        let text = result.content[1].as_text().unwrap().text.clone();
        assert!(
            text.contains("- boom") && text.contains("Visible text:\nHabits"),
            "{text}"
        );
    }

    #[test]
    fn preview_without_a_screenshot_still_reports() {
        let result = preview_result(&json!({"png": null, "errors": [], "text": ""}));
        assert_eq!(result.content.len(), 1);
        assert!(result.content[0]
            .as_text()
            .unwrap()
            .text
            .starts_with("No errors"));
    }

    #[test]
    fn specs_list_every_tool_with_its_schema() {
        let specs = tool_specs();
        let guide = specs
            .iter()
            .find(|spec| spec.name == PLUGIN_GUIDE)
            .expect("plugin_guide");
        assert!(guide.description.starts_with("Read Tiddly's guide"));
        assert_eq!(guide.schema["type"], "object");
        assert!(specs.iter().any(|spec| spec.name == OPEN_CHAT));
    }

    #[test]
    fn runs_a_tool_in_process() {
        let call = crate::ai_turns::ToolCall {
            id: "t1".into(),
            name: PLUGIN_GUIDE.into(),
            input: json!({"topic": "safety"}),
        };
        let output = call_tool_blocking(None, &call);
        assert_eq!((output.id.as_str(), output.is_error), ("t1", false));
        assert!(output.text.contains("What the user sees"));

        let preview = crate::ai_turns::ToolCall {
            id: "t2".into(),
            name: PLUGIN_PREVIEW.into(),
            input: json!({"plugin": "x"}),
        };
        assert!(call_tool_blocking(None, &preview).is_error);
    }

    #[tokio::test]
    async fn plugin_guide_works_without_the_app() {
        let result = call_with_channel(None, PLUGIN_GUIDE, json!({"topic": "theme"})).await;
        assert_ne!(result.is_error, Some(true));
        assert!(text(&result).contains("--primary"));
    }

    #[tokio::test]
    async fn plugin_tools_without_the_app_are_an_error() {
        let result = call_with_channel(None, PLUGIN_LIST, json!({})).await;
        assert_eq!(result.is_error, Some(true));
    }

    #[tokio::test]
    async fn send_message_confirms_the_recipient() {
        let result = call_tool(
            SEND_MESSAGE,
            json!({"to": "Orchestrator", "message": "Done"}),
        )
        .await;
        assert_ne!(result.is_error, Some(true));
        assert_eq!(
            text(&result),
            "Sent to \"Orchestrator\". Its reply comes back as a message."
        );
        let blank = call_tool(SEND_MESSAGE, json!({"to": "Orchestrator", "message": "  "})).await;
        assert_eq!(blank.is_error, Some(true));
    }

    #[tokio::test]
    async fn add_task_confirms_the_card_and_its_needs() {
        let result = call_tool(
            ADD_TASK,
            json!({"title": "Draft", "brief": "Write it", "needs": ["Outline"]}),
        )
        .await;
        assert_ne!(result.is_error, Some(true));
        assert_eq!(
            text(&result),
            "Added the card \"Draft\" to the board, waiting on: Outline."
        );
    }

    #[tokio::test]
    async fn update_task_accepts_board_statuses_only() {
        let result = call_tool(
            UPDATE_TASK,
            json!({"title": "Draft", "status": "done", "note": "Shipped"}),
        )
        .await;
        assert_ne!(result.is_error, Some(true));
        assert_eq!(text(&result), "Moved \"Draft\" to done.");
        assert_eq!(
            schema(UPDATE_TASK).await["properties"]["status"]["$ref"],
            json!("#/$defs/TaskStatus")
        );
        let params = CallToolRequestParams::new(UPDATE_TASK).with_arguments(
            json!({"title": "Draft", "status": "shipped"})
                .as_object()
                .unwrap()
                .clone(),
        );
        let rejected = client().await.call_tool(params).await;
        assert!(rejected.map_or(true, |result| result.is_error == Some(true)));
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
