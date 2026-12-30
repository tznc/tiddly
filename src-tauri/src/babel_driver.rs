//! Runs a code block in a process that stays open and says where each run ends, so that the
//! run can also give back a value, and a `:session` can keep what earlier blocks set.

use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStderr, ChildStdin, ChildStdout};
use std::sync::mpsc::{sync_channel, Receiver};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use crate::ai::stop_cli;
use crate::babel::{
    interpreter_command, kill_tree, stop_requested, BabelRequest, BabelResponse, OUTPUT_CAP,
};

const PYTHON: &str = include_str!("babel_driver/driver.py");
const NODE: &str = include_str!("babel_driver/driver.js");

#[derive(Default)]
struct Reply {
    output: Vec<u8>,
    truncated: bool,
    /// The text between the two marks that end a run.
    result: Option<Vec<u8>>,
    closed: bool,
}

impl Reply {
    fn keep(&mut self, bytes: impl Iterator<Item = u8>, count: usize) {
        let room = OUTPUT_CAP - self.output.len();
        self.truncated |= count > room;
        self.output.extend(bytes.take(room));
    }
}

fn find(bytes: &[u8], mark: &[u8]) -> Option<usize> {
    bytes.windows(mark.len()).position(|window| window == mark)
}

/// Reads one run's part of a stream on a thread, then hands the stream back.
fn read_reply<S: Read + Send + 'static>(
    mut stream: S,
    mark: &str,
) -> (Arc<Mutex<Reply>>, Receiver<S>) {
    let reply: Arc<Mutex<Reply>> = Arc::default();
    let (sender, receiver) = sync_channel(1);
    let (shared, mark) = (reply.clone(), mark.as_bytes().to_vec());
    thread::spawn(move || {
        let (mut pending, mut buffer, mut running) = (Vec::new(), [0u8; 8192], true);
        loop {
            let count = stream.read(&mut buffer).unwrap_or(0);
            pending.extend_from_slice(&buffer[..count]);
            let Ok(mut reply) = shared.lock() else { return };
            if running {
                let mark_at = find(&pending, &mark);
                // The end of a chunk can be the start of the mark.
                let split = (1..mark.len())
                    .rev()
                    .find(|n| pending.ends_with(&mark[..*n]));
                let end = mark_at.unwrap_or(match count {
                    0 => pending.len(),
                    _ => pending.len() - split.unwrap_or(0),
                });
                reply.keep(pending.drain(..end), end);
                if mark_at.is_some() {
                    pending.drain(..mark.len());
                    running = false;
                }
            }
            if count == 0 {
                reply.closed = true;
                return;
            }
            if let Some(end) = (!running).then(|| find(&pending, &mark)).flatten() {
                pending.truncate(end);
                reply.result = Some(pending);
                let _ = sender.send(stream);
                return;
            }
        }
    });
    (reply, receiver)
}

pub(crate) struct Driver {
    child: Child,
    stdin: ChildStdin,
    stdout: ChildStdout,
    stderr: ChildStderr,
    lang: String,
    mark: String,
}

impl Driver {
    pub fn start(lang: &str, cwd: &Path) -> Result<Self, String> {
        let mark = format!("\u{1e}{}\u{1e}", uuid::Uuid::new_v4().simple());
        let (program, args) = match lang {
            "sh" | "bash" => (lang, vec!["-s"]),
            "python" => ("python3", vec!["-c", PYTHON, mark.as_str()]),
            "node" => ("node", vec!["-e", NODE, mark.as_str()]),
            other => return Err(format!("unsupported babel language: {other}")),
        };
        let mut child = interpreter_command(program, args, cwd)
            .spawn()
            .map_err(|error| format!("could not start {program}: {error}"))?;
        Ok(Self {
            stdin: child.stdin.take().ok_or("no stdin")?,
            stdout: child.stdout.take().ok_or("no stdout")?,
            stderr: child.stderr.take().ok_or("no stderr")?,
            child,
            lang: lang.into(),
            mark,
        })
    }

    /// The request as the process reads it. A shell runs it as a command of its own, so that a
    /// syntax error does not end the shell, and gives its exit status in place of a value.
    fn message(&self, code: &str, value: bool) -> String {
        if !self.is_shell() {
            return format!("{} {}\n{code}", code.len(), u8::from(value));
        }
        let (code, mark) = (code.replace('\'', r"'\''"), &self.mark);
        format!(
            "command eval '{code}' </dev/null\n\
             printf '%s' \"{mark}$? {mark}\"; printf '%s' '{mark}{mark}' >&2\n"
        )
    }

    /// Runs the code. Gives the driver back while its process still runs.
    pub fn run(
        mut self,
        request: &BabelRequest,
        timeout: Duration,
    ) -> (BabelResponse, Option<Self>) {
        let start = Instant::now();
        // A process that is gone shows below.
        let _ = self
            .stdin
            .write_all(self.message(&request.code, request.value).as_bytes());
        let is_shell = self.is_shell();
        let (stdout, next_stdout) = read_reply(self.stdout, &self.mark);
        let (stderr, next_stderr) = read_reply(self.stderr, &self.mark);
        let take = |reply: &Arc<Mutex<Reply>>| {
            std::mem::take(&mut *reply.lock().unwrap_or_else(|poison| poison.into_inner()))
        };
        let is = |test: fn(&Reply) -> bool| {
            [&stdout, &stderr]
                .iter()
                .all(|reply| test(&reply.lock().unwrap_or_else(|poison| poison.into_inner())))
        };
        let (mut timed_out, mut stopped) = (false, false);
        let mut exit: Option<(Option<i32>, Instant)> = None;
        while !is(|reply| reply.result.is_some()) {
            if let Some((_, at)) = exit {
                // A program that left the process group can hold the streams open.
                if is(|reply| reply.closed) || at.elapsed() > Duration::from_millis(200) {
                    break;
                }
            } else if let Ok(Some(status)) = self.child.try_wait() {
                kill_tree(&mut self.child);
                exit = Some((status.code(), Instant::now()));
            }
            stopped = stop_requested(&request.run_id);
            timed_out = !stopped && start.elapsed() >= timeout;
            if stopped || timed_out {
                break;
            }
            thread::sleep(Duration::from_millis(5));
        }

        let (out, err) = (take(&stdout), take(&stderr));
        let text = |bytes: &[u8]| String::from_utf8_lossy(bytes).into_owned();
        let result = out.result.as_deref().map(text);
        let result = result.as_deref().and_then(|text| text.split_once(' '));
        let response = BabelResponse {
            stdout: text(&out.output),
            stderr: text(&err.output),
            exit_code: match result {
                Some((status, _)) => status.parse().ok(),
                None => exit.and_then(|(code, _)| code),
            },
            value: result
                .filter(|_| request.value)
                .map(|(status, value)| if is_shell { status } else { value }.to_string()),
            session_ended: false,
            timed_out,
            stopped,
            truncated: out.truncated || err.truncated,
            duration_ms: start.elapsed().as_millis() as u64,
        };
        match (next_stdout.try_recv(), next_stderr.try_recv()) {
            (Ok(stdout), Ok(stderr)) if exit.is_none() => {
                let driver = Self {
                    stdout,
                    stderr,
                    ..self
                };
                (response, Some(driver))
            }
            _ => {
                if exit.is_none() {
                    stop_cli(self.child);
                }
                (response, None)
            }
        }
    }

    pub fn stop(self) {
        stop_cli(self.child);
    }

    fn is_shell(&self) -> bool {
        matches!(self.lang.as_str(), "sh" | "bash")
    }
}

/// Wiki folder, language and session name.
type Key = (PathBuf, String, String);

/// The open sessions. One without a driver runs a block now.
pub(crate) struct Sessions(Mutex<BTreeMap<Key, Option<Driver>>>);

pub(crate) static SESSIONS: Sessions = Sessions::new();

impl Sessions {
    const fn new() -> Self {
        Self(Mutex::new(BTreeMap::new()))
    }

    fn open(&self) -> std::sync::MutexGuard<'_, BTreeMap<Key, Option<Driver>>> {
        self.0.lock().unwrap_or_else(|poison| poison.into_inner())
    }

    /// Runs the code in the named session, which starts in `cwd` when it is not open yet.
    pub fn run(
        &self,
        root: &Path,
        name: &str,
        cwd: &Path,
        request: &BabelRequest,
        timeout: Duration,
    ) -> Result<BabelResponse, String> {
        let key = (root.to_path_buf(), request.lang.clone(), name.to_string());
        let kept = match self.open().insert(key.clone(), None) {
            Some(None) => return Err(format!("Session {name} is still running another block.")),
            kept => kept.flatten(),
        };
        // Its process can have ended since the last block.
        let kept = kept.and_then(|mut driver| match driver.child.try_wait() {
            Ok(None) => Some(driver),
            _ => None,
        });
        let driver = match kept.map_or_else(|| Driver::start(&request.lang, cwd), Ok) {
            Ok(driver) => driver,
            Err(error) => {
                self.open().remove(&key);
                return Err(error);
            }
        };
        let (mut response, driver) = driver.run(request, timeout);
        response.session_ended = driver.is_none();
        let mut open = self.open();
        // `end_all` can come while the block runs.
        let wanted = open.remove(&key).is_some();
        match driver {
            Some(driver) if wanted => {
                open.insert(key, Some(driver));
            }
            Some(driver) => driver.stop(),
            None => {}
        }
        Ok(response)
    }

    /// Ends every session and the programs it started.
    pub fn end_all(&self) {
        let sessions = std::mem::take(&mut *self.open());
        sessions.into_values().flatten().for_each(Driver::stop);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(sessions: &Sessions, name: &str, lang: &str, code: &str) -> BabelResponse {
        run_for(sessions, name, lang, code, 20_000).unwrap()
    }

    fn run_for(
        sessions: &Sessions,
        name: &str,
        lang: &str,
        code: &str,
        timeout: u64,
    ) -> Result<BabelResponse, String> {
        let request = BabelRequest {
            title: String::new(),
            lang: lang.into(),
            header_args: String::new(),
            code: code.into(),
            dir: None,
            timeout_ms: None,
            value: false,
            session: Some(name.into()),
            run_id: String::new(),
        };
        let root = std::env::temp_dir();
        sessions.run(&root, name, &root, &request, Duration::from_millis(timeout))
    }

    #[test]
    fn a_session_keeps_what_its_blocks_set() {
        let sessions = Sessions::new();
        for (lang, set, show) in [
            ("sh", "x=5; cd /", "echo $x$PWD"),
            ("bash", "x=(5 /)", "echo ${x[0]}${x[1]}"),
            ("python", "x = 5", "print(x, '/', sep='')"),
            ("node", "const x = 5;", "console.log(x + '/')"),
        ] {
            let bin = if lang == "python" { "python3" } else { lang };
            if std::process::Command::new(bin)
                .arg("-c")
                .arg("")
                .output()
                .is_err()
            {
                eprintln!("skipping {lang}: {bin} not found");
                continue;
            }
            assert_eq!(run(&sessions, "a", lang, set).stdout, "", "{lang}");
            // The block can run again, also after one that fails.
            run(&sessions, "a", lang, set);
            assert_ne!(run(&sessions, "a", lang, "if (").stderr, "", "{lang}");
            let out = run(&sessions, "a", lang, show);
            assert_eq!((out.stdout.as_str(), out.session_ended), ("5/\n", false));
            assert!(!run(&sessions, "b", lang, show).stdout.contains('5'));
        }
        sessions.end_all();
    }

    #[test]
    fn a_session_ends_with_exit_a_timeout_or_end_all() {
        let sessions = Sessions::new();
        run(&sessions, "a", "sh", "x=5");
        let out = run(&sessions, "a", "sh", "echo bye; exit 2");
        assert_eq!((out.stdout.as_str(), out.exit_code), ("bye\n", Some(2)));
        assert!(out.session_ended);

        run(&sessions, "a", "sh", "x=5");
        let out = run_for(&sessions, "a", "sh", "echo $x; sleep 20", 300).unwrap();
        assert!(out.timed_out && out.session_ended);
        assert_eq!(out.stdout, "5\n");

        run(&sessions, "a", "sh", "x=5");
        sessions.end_all();
        assert_eq!(run(&sessions, "a", "sh", "echo $x").stdout, "\n");
        sessions.end_all();
    }

    #[test]
    fn a_session_runs_one_block_at_a_time_and_end_all_reaches_it() {
        let sessions = Sessions::new();
        thread::scope(|scope| {
            scope.spawn(|| run(&sessions, "a", "sh", "x=5; sleep 1"));
            while sessions.open().is_empty() {
                thread::sleep(Duration::from_millis(5));
            }
            let busy = run_for(&sessions, "a", "sh", "echo", 1000).unwrap_err();
            assert!(busy.contains("still running"), "{busy}");
            sessions.end_all();
        });
        assert!(sessions.open().is_empty());
    }
}
