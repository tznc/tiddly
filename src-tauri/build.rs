fn main() {
    napi_build::setup();
    write_tauri_test_loader();
    tauri_build::build()
}

fn write_tauri_test_loader() {
    let manifest_dir = std::env::var("CARGO_MANIFEST_DIR").expect("missing CARGO_MANIFEST_DIR");
    let target_dir = std::path::Path::new(&manifest_dir).join("target");
    std::fs::create_dir_all(&target_dir).expect("failed to create target dir");

    let js = r#"const fs = require("fs");
const path = require("path");

const manifestDir = path.resolve(__dirname, "..");
const libraryStem = "tiddly_lib";
const libraryNames = process.platform === "win32"
  ? [libraryStem + ".dll"]
  : process.platform === "darwin"
    ? ["lib" + libraryStem + ".dylib"]
    : ["lib" + libraryStem + ".so"];

function candidatePaths() {
  const roots = [];
  let current = manifestDir;
  for (let depth = 0; depth < 6; depth += 1) {
    roots.push(current);
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }

  const out = [];
  for (const root of roots) {
    const targetDir = path.join(root, "target");
    for (const profile of ["debug", "release"]) {
      for (const name of libraryNames) {
        out.push(path.join(targetDir, profile, name));
      }

      if (!fs.existsSync(targetDir)) {
        continue;
      }

      for (const entry of fs.readdirSync(targetDir)) {
        for (const name of libraryNames) {
          out.push(path.join(targetDir, entry, profile, name));
        }
      }
    }
  }

  return [...new Set(out)];
}

let lastError = null;
for (const filename of candidatePaths()) {
  if (!fs.existsSync(filename)) {
    continue;
  }

  try {
    process.dlopen(module, filename);
    lastError = null;
    break;
  } catch (error) {
    lastError = error;
  }
}

if (lastError) {
  throw lastError;
}

if (!module.exports || typeof module.exports.invoke !== "function") {
  throw new Error(
    "tauri-test: could not load invoke() from " + __dirname +
      ". Build src-tauri with `cargo build` before running tests."
  );
}
"#;

    std::fs::write(target_dir.join("index.js"), js).expect("failed to write tauri-test loader");
}
