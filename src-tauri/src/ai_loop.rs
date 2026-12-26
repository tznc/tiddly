//! The tool-use loop for direct-API and hosted chats: ask the model, run the tools it
//! calls, give it the results, and repeat until it answers without calling a tool.

use std::sync::atomic::{AtomicBool, Ordering};

use crate::ai::AiEvent;
use crate::ai_turns::{ToolCall, ToolOutput, Turn};

/// How many times the model may call tools in one run before Tiddly stops it.
pub const MAX_ROUNDS: usize = 24;

/// One model reply: its text and the tools it asked for, or the error that ended it.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct Round {
    pub text: String,
    pub calls: Vec<ToolCall>,
    pub error: Option<String>,
}

/// Runs the conversation forward from `turns` (which ends with the user's prompt) and
/// appends every assistant and tool turn to it. Returns the reply text and any error.
pub fn converse(
    turns: &mut Vec<Turn>,
    cancelled: &AtomicBool,
    mut ask: impl FnMut(&[Turn]) -> Round,
    mut run_tool: impl FnMut(&ToolCall) -> ToolOutput,
    mut emit: impl FnMut(AiEvent),
) -> (String, Option<String>) {
    let mut reply: Vec<String> = Vec::new();
    for _ in 0..MAX_ROUNDS {
        let round = ask(turns);
        if !round.text.is_empty() {
            reply.push(round.text.clone());
        }
        if round.error.is_some() && !round.text.is_empty() {
            // Its tool calls did not run, so they stay out of the history.
            turns.push(Turn::Assistant {
                text: round.text.clone(),
                calls: Vec::new(),
            });
        }
        if round.error.is_some() || cancelled.load(Ordering::Relaxed) {
            return (reply.join("\n\n"), round.error);
        }
        let calls = round.calls.clone();
        turns.push(Turn::Assistant {
            text: round.text,
            calls: round.calls,
        });
        if calls.is_empty() {
            return (reply.join("\n\n"), None);
        }
        let mut outputs = Vec::new();
        for call in &calls {
            emit(AiEvent::ToolUse {
                id: call.id.clone(),
                name: call.name.clone(),
                input: call.input.clone(),
            });
            let output = if cancelled.load(Ordering::Relaxed) {
                ToolOutput {
                    id: call.id.clone(),
                    text: "Cancelled.".into(),
                    image_png: None,
                    is_error: true,
                }
            } else {
                run_tool(call)
            };
            emit(AiEvent::ToolResult {
                tool_use_id: call.id.clone(),
                is_error: output.is_error,
            });
            outputs.push(output);
        }
        turns.push(Turn::Tools(outputs));
    }
    (
        reply.join("\n\n"),
        Some(format!("Stopped after {MAX_ROUNDS} rounds of tool calls.")),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn call(id: &str) -> ToolCall {
        ToolCall {
            id: id.into(),
            name: "plugin_list".into(),
            input: json!({}),
        }
    }

    fn output(id: &str) -> ToolOutput {
        ToolOutput {
            id: id.into(),
            text: "[]".into(),
            image_png: None,
            is_error: false,
        }
    }

    #[test]
    fn runs_tools_until_the_model_answers_in_text() {
        let mut turns = vec![Turn::User("List plugins".into())];
        let mut replies = vec![
            Round {
                text: "Looking.".into(),
                calls: vec![call("a"), call("b")],
                error: None,
            },
            Round {
                text: "You have none.".into(),
                calls: vec![],
                error: None,
            },
        ]
        .into_iter();
        let mut events = Vec::new();
        let (text, error) = converse(
            &mut turns,
            &AtomicBool::new(false),
            |_| replies.next().unwrap(),
            |call| output(&call.id),
            |event| events.push(event),
        );
        assert_eq!((text.as_str(), error), ("Looking.\n\nYou have none.", None));
        assert_eq!(turns.len(), 4);
        assert_eq!(turns[2], Turn::Tools(vec![output("a"), output("b")]));
        assert_eq!(
            events,
            vec![
                AiEvent::ToolUse {
                    id: "a".into(),
                    name: "plugin_list".into(),
                    input: json!({})
                },
                AiEvent::ToolResult {
                    tool_use_id: "a".into(),
                    is_error: false
                },
                AiEvent::ToolUse {
                    id: "b".into(),
                    name: "plugin_list".into(),
                    input: json!({})
                },
                AiEvent::ToolResult {
                    tool_use_id: "b".into(),
                    is_error: false
                },
            ]
        );
    }

    #[test]
    fn a_model_error_ends_the_run_without_recording_the_reply() {
        let mut turns = vec![Turn::User("hi".into())];
        let (_, error) = converse(
            &mut turns,
            &AtomicBool::new(false),
            |_| Round {
                error: Some("rate limited".into()),
                ..Round::default()
            },
            |call| output(&call.id),
            |_| {},
        );
        assert_eq!(error.as_deref(), Some("rate limited"));
        assert_eq!(turns.len(), 1);
    }

    #[test]
    fn a_cut_off_reply_is_recorded_without_its_tool_calls() {
        let mut turns = vec![Turn::User("hi".into())];
        converse(
            &mut turns,
            &AtomicBool::new(false),
            |_| Round {
                text: "Hal".into(),
                calls: vec![call("a")],
                error: Some("cut off".into()),
            },
            |_| panic!("no tools run for a cut-off reply"),
            |_| {},
        );
        assert_eq!(
            turns[1..],
            [Turn::Assistant {
                text: "Hal".into(),
                calls: vec![]
            }]
        );
    }

    #[test]
    fn stops_a_model_that_never_stops_calling_tools() {
        let mut turns = vec![Turn::User("loop".into())];
        let (_, error) = converse(
            &mut turns,
            &AtomicBool::new(false),
            |_| Round {
                calls: vec![call("x")],
                ..Round::default()
            },
            |call| output(&call.id),
            |_| {},
        );
        assert!(error.unwrap().starts_with("Stopped after"));
    }

    #[test]
    fn cancelled_runs_do_not_run_tools() {
        let cancelled = AtomicBool::new(true);
        let mut ran = 0;
        let mut turns = vec![Turn::User("go".into())];
        converse(
            &mut turns,
            &cancelled,
            |_| Round {
                calls: vec![call("x")],
                ..Round::default()
            },
            |call| {
                ran += 1;
                output(&call.id)
            },
            |_| {},
        );
        assert_eq!(ran, 0);
    }
}
