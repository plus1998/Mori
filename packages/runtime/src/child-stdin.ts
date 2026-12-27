export class ChildStdinError extends Error {}

let logFailure: (line: string) => void = line => process.stderr.write(line);

export function setChildStdinLogger(logger: (line: string) => void): void {
  logFailure = logger;
}

// A failed write emits on stdin independently of ChildProcess.error, even after exit.
// Keep the listener attached during shutdown, but invalidate the transport only once.
export function watchChildStdin(
  stream: NodeJS.WritableStream,
  source: string,
  pid: number | undefined,
  onFailure: (error: Error) => void,
): void {
  let failed = false;
  stream.on("error", (cause: NodeJS.ErrnoException) => {
    if (failed) return;
    failed = true;
    const { code, errno, syscall } = cause;
    logFailure(`[child-stdin] ${JSON.stringify({ time: new Date().toISOString(), source, pid, code, errno, syscall })}\n`);
    onFailure(new ChildStdinError(`${source} stdin: ${cause.message}`, { cause }));
  });
}
