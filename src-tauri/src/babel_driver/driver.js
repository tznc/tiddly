// Runs code sent on stdin, one request at a time, all in one context. A request is a line with the
// length of the code in bytes and 1 if its value is wanted, then the code. After each run the mark
// goes to stderr, and to stdout with the exit status and the value.
(() => {
  const { readSync } = require("fs");
  const { Session } = require("inspector");
  const mark = process.argv.pop();
  const session = new Session();
  session.connect();
  const post = (method, params) =>
    new Promise((resolve, reject) =>
      session.post(method, params, (error, result) => (error ? reject(error) : resolve(result))),
    );
  let status = 0;
  let value = "";

  const read = (size) => {
    const bytes = Buffer.alloc(size);
    let at = 0;
    while (at < size) {
      const n = readSync(0, bytes, at, size - at);
      if (!n) process.exit();
      at += n;
    }
    return bytes.toString();
  };
  const readLine = () => {
    let line = "";
    for (let char = read(1); char !== "\n"; char = read(1)) line += char;
    return line;
  };

  // In the inspector's REPL mode, `await` works at the top level and a second run can declare a `const` again.
  const evaluate = (expression) => post("Runtime.evaluate", { expression, replMode: true, awaitPromise: true });
  const textOf = async ({ type, value, objectId, description }) => {
    if (type === "undefined") return "";
    if (!objectId) return value === undefined ? description : String(value);
    const functionDeclaration = "function () { return require('util').inspect(this); }";
    return (await post("Runtime.callFunctionOn", { objectId, functionDeclaration })).result.value;
  };

  const run = async (code, wantsValue) => {
    let { result, exceptionDetails: thrown } = await evaluate(code);
    // As in Emacs, the code can give its value with `return`.
    if (thrown?.exception?.description?.startsWith("SyntaxError: Illegal return"))
      ({ result, exceptionDetails: thrown } = await evaluate(`await (async () => {${code}\n})()`));
    if (thrown) {
      status = 1;
      const text = thrown.exception?.description ?? String(thrown.exception?.value ?? thrown.text);
      // Without the lines of this file.
      console.error(text.replace(/\n +at (?:async )?Session\.post [^]*/, ""));
    } else if (wantsValue) value = (await textOf(result)).slice(0, 1 << 20);
  };
  const next = () => {
    const [size, wantsValue] = readLine().split(" ");
    status = 0;
    value = "";
    void run(read(Number(size)), wantsValue === "1");
  };

  process.on("uncaughtException", (error) => {
    status = 1;
    console.error(error);
  });
  // Node says so when timers, requests and everything else that the code started is done.
  process.on("beforeExit", () =>
    process.stdout.write(`${mark}${status} ${value}${mark}`, () =>
      process.stderr.write(mark + mark, () => setImmediate(next)),
    ),
  );
  next();
})();
