# Runs code sent on stdin, one request at a time, all in one module. A request is a line with the
# length of the code in bytes and 1 if its value is wanted, then the code. After each run the mark
# goes to stderr, and to stdout with the exit status and the value.
def _driver():
    import ast, os, sys, traceback, types

    if "" in sys.path:
        sys.path.remove("")
    mark = sys.argv.pop()
    requests = os.fdopen(os.dup(0), "rb")
    os.dup2(os.open(os.devnull, os.O_RDONLY), 0)
    main = sys.modules["__main__"] = types.ModuleType("__main__")
    main.__builtins__ = __builtins__

    def run(code, wants_value):
        tree = ast.parse(code, "<stdin>")
        try:
            compile(tree, "<stdin>", "exec")
        except SyntaxError as error:
            if "'return' outside function" not in str(error):
                raise
            # As in Emacs, the code can give its value with `return`.
            call = ast.parse("def _main(): pass\n_main()")
            call.body[0].body = tree.body
            tree = call
        last = None
        if wants_value and tree.body and isinstance(tree.body[-1], ast.Expr):
            last = ast.Expression(tree.body.pop().value)
        exec(compile(tree, "<stdin>", "exec"), main.__dict__)
        value = eval(compile(last, "<stdin>", "eval"), main.__dict__) if last else None
        return "" if value is None else str(value)[: 1 << 20]

    for line in requests:
        size, wants_value = line.split()
        code = requests.read(int(size))
        status, value = 0, ""
        try:
            value = run(code, wants_value == b"1")
        except Exception as error:
            status = 1
            frame = error.__traceback__
            while frame and frame.tb_frame.f_code.co_filename != "<stdin>":
                frame = frame.tb_next
            traceback.print_exception(type(error), error, frame)
        for stream, text in (sys.stdout, f"{mark}{status} {value}{mark}"), (sys.stderr, mark * 2):
            stream.flush()
            stream.buffer.write(text.encode("utf-8", "replace"))
            stream.flush()


_driver()
