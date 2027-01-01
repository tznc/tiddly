//! Runs an org-babel style code block through a local interpreter. Process layer only:
//! trust decisions and UI live elsewhere.

use std::collections::VecDeque;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::babel_driver::{Driver, SESSIONS};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BabelRequest {
    /// Tiddler holding the block; recorded in the run log.
    #[serde(default)]
    pub title: String,
    pub lang: String,
    /// Raw header args (`:dir x :var a=1`), part of the trust hash.
    #[serde(default)]
    pub header_args: String,
    pub code: String,
    /// Working directory relative to the wiki root.
    pub dir: Option<String>,
    pub timeout_ms: Option<u64>,
    /// Also give the value of the last expression, or of a top-level `return`.
    #[serde(default)]
    pub value: bool,
    /// Name of the session to run in. The working directory counts only when it starts.
    pub session: Option<String>,
    /// Caller's name for this run, for `stop`.
    #[serde(default)]
    pub run_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BabelResponse {
    pub stdout: String,
    pub stderr: String,
    pub exit_code: Option<i32>,
    /// Set when the request asked for it and the code ran to its end. For a shell, the exit status.
    pub value: Option<String>,
    /// The run ended the session it was in.
    pub session_ended: bool,
    pub timed_out: bool,
    pub stopped: bool,
    pub truncated: bool,
    pub duration_ms: u64,
}

const DEFAULT_TIMEOUT_MS: u64 = 30_000;
const MAX_TIMEOUT_MS: u64 = 300_000;
pub(crate) const OUTPUT_CAP: usize = 1024 * 1024;
const ENV_ALLOWLIST: [&str; 4] = ["PATH", "HOME", "LANG", "TMPDIR"];
/// Takes the working folder (`''`) off Python's import path, then runs the code from stdin,
/// so that a file there such as `json.py` cannot stand in for a module. `PYTHONSAFEPATH`
/// needs Python 3.11 and would reach the scripts a block starts. The handler leaves this
/// loader out of tracebacks.
const PYTHON_RUN: &str = r"import sys as _sys
if '' in _sys.path: _sys.path.remove('')
try: exec(compile(_sys.stdin.buffer.read(), '<stdin>', 'exec'))
except Exception as e: e.__traceback__ = e.__traceback__.tb_next; _sys.excepthook(type(e), e, e.__traceback__); _sys.exit(1)";

/// Ids of the latest runs the user stopped. A stop can get here before its run does, so it
/// is kept rather than delivered to a running process.
static STOPS: Mutex<VecDeque<String>> = Mutex::new(VecDeque::new());
const STOPS_KEPT: usize = 64;

/// Stops the run with this id. Runs with other ids go on.
pub fn stop(run_id: &str) {
    let mut stops = STOPS.lock().unwrap_or_else(|poison| poison.into_inner());
    stops.truncate(STOPS_KEPT - 1);
    stops.push_front(run_id.to_string());
}

pub(crate) fn stop_requested(run_id: &str) -> bool {
    let stops = STOPS.lock().unwrap_or_else(|poison| poison.into_inner());
    !run_id.is_empty() && stops.iter().any(|id| id == run_id)
}

/// Interpreter and arguments for a language. The code goes in on stdin (`-` / no script
/// argument) rather than `-c`/`-e`: stdin has no ARG_MAX size limit, and the code does
/// not show up in process listings. The block cannot read its own stdin as a result. Python's
/// `-c` holds only `PYTHON_RUN`, which reads the block from stdin too.
fn interpreter(lang: &str) -> Result<(&'static str, &'static [&'static str]), String> {
    match lang {
        "sh" => Ok(("sh", &["-s"])),
        "bash" => Ok(("bash", &["-s"])),
        "python" => Ok(("python3", &["-c", PYTHON_RUN])),
        "node" => Ok(("node", &["-"])),
        other => Err(format!("unsupported babel language: {other}")),
    }
}

/// Resolves `dir` against the wiki root; the canonical result (symlinks followed) must
/// stay inside the canonical root.
fn working_dir(root: &Path, dir: Option<&str>) -> Result<PathBuf, String> {
    let root = root
        .canonicalize()
        .map_err(|error| format!("wiki root: {error}"))?;
    let Some(dir) = dir.filter(|dir| !dir.is_empty()) else {
        return Ok(root);
    };
    let resolved = root
        .join(dir)
        .canonicalize()
        .map_err(|error| format!("dir {dir}: {error}"))?;
    if !resolved.starts_with(&root) || !resolved.is_dir() {
        return Err(format!("dir {dir} is not a folder inside the wiki"));
    }
    Ok(resolved)
}

/// Output read so far from one stream: (kept bytes, truncated, reached EOF).
type Captured = Arc<Mutex<(Vec<u8>, bool, bool)>>;

/// Reads a stream to EOF on a thread, keeping the first `OUTPUT_CAP` bytes. The caller
/// takes whatever is there when its deadline passes, so a stray process that holds the
/// pipe open cannot block the run.
fn capture(mut stream: impl Read + Send + 'static) -> Captured {
    let captured: Captured = Arc::default();
    let shared = captured.clone();
    thread::spawn(move || {
        let mut buf = [0u8; 8192];
        loop {
            let n = stream.read(&mut buf).unwrap_or(0);
            let Ok(mut state) = shared.lock() else { return };
            if n == 0 {
                state.2 = true;
                return;
            }
            let room = OUTPUT_CAP - state.0.len();
            state.1 |= n > room;
            state.0.extend_from_slice(&buf[..n.min(room)]);
        }
    });
    captured
}

/// Waits until the stream hits EOF, `deadline` passes or the run is stopped. Returns (text,
/// incomplete): incomplete when the cap was hit or the stream was still open.
fn collect(captured: &Captured, deadline: Instant, run_id: &str) -> (String, bool) {
    loop {
        let state = captured.lock().unwrap_or_else(|poison| poison.into_inner());
        if state.2 || Instant::now() >= deadline || stop_requested(run_id) {
            let text = String::from_utf8_lossy(&state.0).into_owned();
            return (text, state.1 || !state.2);
        }
        drop(state);
        thread::sleep(Duration::from_millis(10));
    }
}

/// Kills the child. On unix the child leads its own process group, so the whole group is
/// signalled (via `kill`, as `libc` is not a direct dependency); elsewhere only the child
/// dies and its own children may outlive it. This also runs after a normal exit, so
/// background processes a block started never outlive the run. The group id stays
/// reserved while any member lives; once none do, the signal finds no group (a pid reuse
/// in between is possible in theory but needs a full pid wrap within milliseconds).
/// Processes that left the group (`setsid`) are not reached; `collect` stops waiting on
/// their pipes at the deadline instead.
pub(crate) fn kill_tree(child: &mut Child) {
    #[cfg(unix)]
    let _ = Command::new("kill")
        .args(["-KILL", "--", &format!("-{}", child.id())])
        .status();
    let _ = child.kill();
}

pub(crate) fn interpreter_command<'a>(
    program: &str,
    args: impl IntoIterator<Item = &'a str>,
    cwd: &Path,
) -> Command {
    let mut command = Command::new(program);
    command.args(args).current_dir(cwd).env_clear();
    for name in ENV_ALLOWLIST {
        if let Some(value) = std::env::var_os(name) {
            command.env(name, value);
        }
    }
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut command, 0);
    command
}

pub fn run(root: &Path, request: BabelRequest) -> Result<BabelResponse, String> {
    if cfg!(mobile) {
        return Err("code execution is not available on this device".into());
    }
    let cwd = working_dir(root, request.dir.as_deref())?;
    let timeout = Duration::from_millis(
        request
            .timeout_ms
            .unwrap_or(DEFAULT_TIMEOUT_MS)
            .min(MAX_TIMEOUT_MS),
    );

    if stop_requested(&request.run_id) {
        return Ok(BabelResponse {
            stdout: String::new(),
            stderr: String::new(),
            exit_code: None,
            value: None,
            session_ended: false,
            timed_out: false,
            stopped: true,
            truncated: false,
            duration_ms: 0,
        });
    }

    if let Some(name) = &request.session {
        return SESSIONS.run(root, name, &cwd, &request, timeout);
    }
    if request.value {
        let (response, driver) = Driver::start(&request.lang, &cwd)?.run(&request, timeout);
        if let Some(driver) = driver {
            driver.stop();
        }
        return Ok(response);
    }

    let (program, args) = interpreter(&request.lang)?;
    let start = Instant::now();
    let mut child = interpreter_command(program, args.iter().copied(), &cwd)
        .spawn()
        .map_err(|error| format!("could not start {program}: {error}"))?;
    let mut stdin = child.stdin.take().ok_or("no stdin")?;
    let code = request.code;
    thread::spawn(move || {
        let _ = stdin.write_all(code.as_bytes());
    });
    let stdout = capture(child.stdout.take().ok_or("no stdout")?);
    let stderr = capture(child.stderr.take().ok_or("no stderr")?);

    let (status, timed_out, stopped) = loop {
        if let Some(status) = child.try_wait().map_err(|error| error.to_string())? {
            kill_tree(&mut child);
            break (Some(status), false, false);
        }
        if stop_requested(&request.run_id) {
            // Also reaches programs that left the group, while their parent still lives.
            crate::ai::stop_cli(child);
            break (None, false, true);
        }
        if start.elapsed() >= timeout {
            kill_tree(&mut child);
            let _ = child.wait();
            break (None, true, false);
        }
        thread::sleep(Duration::from_millis(10));
    };
    // Pipes should close right after the group dies; allow a short grace for the last
    // bytes, bounded by the run's own deadline.
    let deadline = (start + timeout).max(Instant::now()) + Duration::from_millis(200);
    let (stdout, out_cut) = collect(&stdout, deadline, &request.run_id);
    let (stderr, err_cut) = collect(&stderr, deadline, &request.run_id);
    // A program that escaped the group can hold the output open after the block ends.
    let stopped = stopped || ((out_cut || err_cut) && stop_requested(&request.run_id));
    Ok(BabelResponse {
        stdout,
        stderr,
        exit_code: status.and_then(|status| status.code()),
        value: None,
        session_ended: false,
        timed_out,
        stopped,
        truncated: out_cut || err_cut,
        duration_ms: start.elapsed().as_millis() as u64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    fn req(lang: &str, code: &str) -> BabelRequest {
        BabelRequest {
            title: String::new(),
            lang: lang.into(),
            header_args: String::new(),
            code: code.into(),
            dir: None,
            timeout_ms: None,
            value: false,
            session: None,
            run_id: String::new(),
        }
    }

    fn have(bin: &str) -> bool {
        Command::new(bin).arg("--version").output().is_ok()
    }

    fn run_in_temp(request: BabelRequest) -> Result<BabelResponse, String> {
        let temp = tempfile::tempdir().unwrap();
        run(temp.path(), request)
    }

    #[test]
    fn each_language_prints_stdout() {
        for (lang, bin, code) in [
            ("sh", "sh", "echo hi"),
            ("bash", "bash", "echo hi"),
            ("python", "python3", "print('hi')"),
            ("node", "node", "console.log('hi')"),
        ] {
            if !have(bin) {
                eprintln!("skipping {lang}: {bin} not found");
                continue;
            }
            let out = run_in_temp(req(lang, code)).unwrap();
            assert_eq!(out.stdout, "hi\n", "{lang}");
            assert_eq!(out.exit_code, Some(0), "{lang}");
            assert!(!out.timed_out && !out.truncated);
        }
    }

    fn value(lang: &str, code: &str) -> BabelResponse {
        let value = true;
        run_in_temp(BabelRequest {
            value,
            ..req(lang, code)
        })
        .unwrap()
    }

    #[test]
    fn gives_the_value_of_the_last_expression_or_return() {
        for (lang, bin, code, expected) in [
            ("python", "python3", "x = 'é'\nprint('shown')\nx * 2", "éé"),
            ("python", "python3", "if True:\n    return [1, 2]", "[1, 2]"),
            ("python", "python3", "def f():\n    return 1", ""),
            (
                "node",
                "node",
                "const x = 2; console.log('shown'); x + 1",
                "3",
            ),
            ("node", "node", "return { a: 'b' }", "{ a: 'b' }"),
            ("node", "node", "await Promise.resolve('text')", "text"),
            ("node", "node", "const x = 1;", ""),
            ("sh", "sh", "echo shown; (exit 3)", "3"),
            ("bash", "bash", "echo \"it's\"", "0"),
        ] {
            if !have(bin) {
                eprintln!("skipping {lang}: {bin} not found");
                continue;
            }
            let out = value(lang, code);
            assert_eq!(out.value.as_deref(), Some(expected), "{lang}: {code}");
            assert_eq!(out.stdout.contains("shown"), code.contains("shown"));
            assert_eq!(out.stderr, "", "{lang}: {code}");
        }
    }

    #[test]
    fn a_failing_value_run_reports_only_the_error_of_the_block() {
        for (lang, bin, code, error) in [
            ("python", "python3", "x = 1\n1 / 0", "ZeroDivisionError"),
            ("python", "python3", "def f(:", "SyntaxError"),
            ("node", "node", "throw new Error('no')", "Error: no"),
            ("node", "node", "setTimeout(() => { throw 'late' })", "late"),
        ] {
            if !have(bin) {
                eprintln!("skipping {lang}: {bin} not found");
                continue;
            }
            let out = value(lang, code);
            assert_eq!(out.exit_code, Some(1), "{lang}: {code}");
            assert!(out.stderr.contains(error), "{}", out.stderr);
            assert!(!out.stderr.contains("Session.post"), "{}", out.stderr);
            assert!(!out.stderr.contains("_driver"), "{}", out.stderr);
        }
        let out = value("sh", "echo a; exit 4");
        assert_eq!((out.exit_code, out.value), (Some(4), None));
        assert_eq!(out.stdout, "a\n");
    }

    #[test]
    fn a_value_run_has_the_limits_of_any_run() {
        let mut request = req("sh", "echo hi; sleep 30 & sleep 30");
        (request.value, request.timeout_ms) = (true, Some(300));
        let start = std::time::Instant::now();
        let out = run_in_temp(request).unwrap();
        assert!(out.timed_out && start.elapsed().as_secs() < 5);
        assert_eq!((out.stdout.as_str(), out.value), ("hi\n", None));

        let out = value(
            "sh",
            "head -c 3000000 /dev/zero | tr '\\0' a; echo hi & sleep 30 &",
        );
        assert!(out.truncated && start.elapsed().as_secs() < 5);
        assert_eq!(
            (out.stdout.len(), out.value),
            (OUTPUT_CAP, Some("0".into()))
        );
    }

    #[test]
    fn reports_exit_code_and_stderr() {
        let out = run_in_temp(req("sh", "echo oops >&2; exit 3")).unwrap();
        assert_eq!(out.exit_code, Some(3));
        assert_eq!(out.stderr, "oops\n");
        assert_eq!(out.stdout, "");
    }

    #[test]
    fn runs_in_wiki_root_and_subdir() {
        let temp = tempfile::tempdir().unwrap();
        std::fs::create_dir(temp.path().join("sub")).unwrap();
        let root = temp.path().canonicalize().unwrap();
        let out = run(temp.path(), req("sh", "pwd")).unwrap();
        assert_eq!(out.stdout.trim(), root.display().to_string());
        let mut sub = req("sh", "pwd");
        sub.dir = Some("sub".into());
        let out = run(temp.path(), sub).unwrap();
        assert_eq!(out.stdout.trim(), root.join("sub").display().to_string());
    }

    #[test]
    fn rejects_dir_escapes() {
        let temp = tempfile::tempdir().unwrap();
        let wiki = temp.path().join("wiki");
        std::fs::create_dir(&wiki).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(temp.path(), wiki.join("out")).unwrap();
        for dir in ["..", "../wiki/..", "/", "out", "missing"] {
            let mut request = req("sh", "pwd");
            request.dir = Some(dir.into());
            assert!(run(&wiki, request).is_err(), "{dir} should be rejected");
        }
    }

    #[test]
    fn times_out_and_kills_process_group() {
        let mut request = req("sh", "sleep 30 & sleep 30; echo done");
        request.timeout_ms = Some(300);
        let start = std::time::Instant::now();
        let out = run_in_temp(request).unwrap();
        assert!(out.timed_out);
        assert_eq!(out.exit_code, None);
        assert!(start.elapsed().as_secs() < 5, "took {:?}", start.elapsed());
    }

    #[test]
    fn background_children_do_not_outlive_a_normal_exit() {
        let start = std::time::Instant::now();
        let out = run_in_temp(req("sh", "echo hi; sleep 30 &")).unwrap();
        assert!(start.elapsed().as_secs() < 5, "took {:?}", start.elapsed());
        assert_eq!(out.stdout, "hi\n");
        assert_eq!(out.exit_code, Some(0));
    }

    #[test]
    fn escaped_grandchild_cannot_hang_the_run() {
        if !have("setsid") {
            return eprintln!("skipping: setsid not found");
        }
        let mut request = req("sh", "echo hi; setsid sleep 30 &");
        request.timeout_ms = Some(500);
        let start = std::time::Instant::now();
        let out = run_in_temp(request).unwrap();
        assert!(start.elapsed().as_secs() < 5, "took {:?}", start.elapsed());
        assert_eq!(out.stdout, "hi\n");
        assert!(out.truncated);
    }

    #[test]
    fn caps_output_per_stream() {
        let out = run_in_temp(req("sh", "head -c 3000000 /dev/zero | tr '\\0' a")).unwrap();
        assert!(out.truncated);
        assert_eq!(out.stdout.len(), OUTPUT_CAP);
        assert_eq!(out.exit_code, Some(0));
    }

    #[test]
    fn scrubs_environment() {
        std::env::set_var("TIDDLY_BABEL_SECRET", "leak");
        let out = run_in_temp(req(
            "sh",
            "echo \"[$TIDDLY_BABEL_SECRET]\"; env | cut -d= -f1 | sort",
        ))
        .unwrap();
        assert!(out.stdout.starts_with("[]\n"), "{}", out.stdout);
        for name in out.stdout.lines().skip(1) {
            assert!(
                ["PATH", "HOME", "LANG", "TMPDIR", "PWD", "SHLVL", "_", "OLDPWD"].contains(&name),
                "unexpected env var {name}"
            );
        }
    }

    fn stoppable(run_id: &str, code: &str) -> BabelRequest {
        BabelRequest {
            run_id: run_id.into(),
            timeout_ms: Some(20_000),
            ..req("sh", code)
        }
    }

    fn spawn_run(root: &Path, request: BabelRequest) -> thread::JoinHandle<BabelResponse> {
        let root = root.to_path_buf();
        thread::spawn(move || run(&root, request).unwrap())
    }

    fn wait_for(path: PathBuf) {
        let start = Instant::now();
        while !path.exists() {
            assert!(start.elapsed().as_secs() < 5, "{path:?} never appeared");
            thread::sleep(Duration::from_millis(10));
        }
    }

    #[test]
    fn stop_ends_only_its_own_run_and_the_programs_it_started() {
        let temp = tempfile::tempdir().unwrap();
        let code = |name: &str| format!("(sleep 1; touch {name}-late) & touch {name}; sleep 1.5");
        let start = Instant::now();
        let stopped = spawn_run(temp.path(), stoppable("stop-a", &code("a")));
        let other = spawn_run(temp.path(), stoppable("stop-b", &code("b")));
        wait_for(temp.path().join("a"));
        wait_for(temp.path().join("b"));
        stop("stop-a");
        let stopped = stopped.join().unwrap();
        assert!(start.elapsed() < Duration::from_millis(1400));
        assert!(stopped.stopped && !stopped.timed_out);
        assert_eq!(stopped.exit_code, None);
        let other = other.join().unwrap();
        assert!(!other.stopped);
        assert_eq!(other.exit_code, Some(0));
        assert!(temp.path().join("b-late").exists());
        assert!(!temp.path().join("a-late").exists());
    }

    #[test]
    fn a_run_stopped_before_it_starts_never_starts() {
        let temp = tempfile::tempdir().unwrap();
        stop("stop-early");
        let out = run(temp.path(), stoppable("stop-early", "touch ran")).unwrap();
        assert!(out.stopped);
        assert_eq!(out.exit_code, None);
        assert!(!temp.path().join("ran").exists());
    }

    #[test]
    fn a_stop_after_the_end_changes_nothing_later() {
        let temp = tempfile::tempdir().unwrap();
        let out = run(temp.path(), stoppable("stop-done", "echo hi")).unwrap();
        stop("stop-done");
        assert!(!out.stopped);
        let out = run(temp.path(), stoppable("stop-next", "echo hi")).unwrap();
        assert!(!out.stopped);
        assert_eq!(out.stdout, "hi\n");
    }

    #[test]
    fn stop_reaches_a_program_that_left_the_process_group() {
        if !have("setsid") {
            return eprintln!("skipping: setsid not found");
        }
        let temp = tempfile::tempdir().unwrap();
        let running = spawn_run(
            temp.path(),
            stoppable(
                "stop-setsid",
                "setsid sh -c 'sleep 1; touch late' & touch a; sleep 10",
            ),
        );
        wait_for(temp.path().join("a"));
        stop("stop-setsid");
        assert!(running.join().unwrap().stopped);
        thread::sleep(Duration::from_millis(1500));
        assert!(!temp.path().join("late").exists());
    }

    #[test]
    fn python_does_not_import_from_the_working_folder() {
        if !have("python3") {
            return eprintln!("skipping: python3 not found");
        }
        let temp = tempfile::tempdir().unwrap();
        std::fs::write(temp.path().join("json.py"), "print('planted')").unwrap();
        let code = "import json\nprint(json.dumps('café'))";
        let out = run(temp.path(), req("python", code)).unwrap();
        assert_eq!(out.stdout, "\"caf\\u00e9\"\n", "{}", out.stderr);

        std::fs::write(temp.path().join("helper.py"), "print('helped')").unwrap();
        std::fs::write(temp.path().join("tool.py"), "import helper").unwrap();
        let code = "import subprocess, sys\nsubprocess.run([sys.executable, 'tool.py'])";
        let out = run(temp.path(), req("python", code)).unwrap();
        assert_eq!(out.stdout, "helped\n", "{}", out.stderr);
    }

    #[test]
    fn python_errors_do_not_show_the_loader() {
        if !have("python3") {
            return eprintln!("skipping: python3 not found");
        }
        let out = run_in_temp(req("python", "def f():\n    1 / 0\nf()")).unwrap();
        assert_eq!(out.exit_code, Some(1));
        assert!(out
            .stderr
            .ends_with("ZeroDivisionError: division by zero\n"));
        assert!(!out.stderr.contains("<string>"), "{}", out.stderr);
    }

    #[test]
    fn rejects_unknown_language() {
        let err = run_in_temp(req("ruby", "puts 1")).unwrap_err();
        assert!(err.contains("ruby"), "{err}");
    }
}
