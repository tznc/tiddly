// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if std::env::args().nth(1).as_deref() == Some(tiddly_lib::ai_tools::SERVER_FLAG) {
        return tiddly_lib::ai_tools::serve(std::io::stdin().lock(), std::io::stdout().lock());
    }
    tiddly_lib::run()
}
