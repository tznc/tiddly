// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if std::env::args().nth(1).as_deref() == Some(tiddly_lib::ai_tools::SERVER_FLAG) {
        if let Err(error) = tiddly_lib::ai_tools::serve_stdio() {
            eprintln!("tiddly MCP server: {error}");
            std::process::exit(1);
        }
        return;
    }
    tiddly_lib::run()
}
