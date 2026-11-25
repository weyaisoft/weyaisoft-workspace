/**
 * `sieve app` keeps its server on the build that is current. The app is left running (the owner's choice: its own
 * process that outlives a session), and a process keeps the code it loaded: an app started before a build would read
 * the new files with the old code (found live, 2026-11-25: it said hooks.json names a part "promised" Sieve doesn't
 * have, because its list of parts came from the build before that part was added).
 *
 * So the command runs the server in a child process (hidden) and watches a stamp of the build; when the stamp changes
 * it stops the child and starts a new one on the same port, which loads the new build. The child tells this process
 * where it listens over the IPC channel, and exits when that channel closes, so it never outlives its supervisor and
 * keeps the port.
 */
import { spawn, type ChildProcess } from "node:child_process";

export interface SuperviseOptions {
  /** The script the child runs: the server, answering `--port N` and sending `{ url, port }` once it listens. */
  script: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  port: number;
  /** A stamp of the build: the child is started again whenever it changes. */
  stamp: () => string;
  /** How often the stamp is read, in milliseconds. */
  interval: number;
  print: (line: string) => void;
}

export interface Supervised {
  url: string;
  close: () => Promise<void>;
}

interface Running {
  child: ChildProcess;
  url: string;
  port: number;
}

const readStamp = (stamp: () => string): string => {
  try {
    return stamp();
  } catch {
    return "";
  }
};

/** Starts the child and waits until it listens; fails with what it printed when it exits first. */
function startChild(options: SuperviseOptions, port: number): Promise<Running> {
  return new Promise((done, fail) => {
    // spawn with an IPC channel, as fork does, but typed to take windowsHide (the hard rule: every child hidden).
    const child = spawn(process.execPath, [options.script, ...options.args, "--port", String(port)], {
      env: options.env,
      stdio: ["ignore", "pipe", "pipe", "ipc"],
      windowsHide: true,
    });
    const said: string[] = [];
    let started = false;
    const take = (chunk: Buffer) => {
      for (const line of chunk.toString("utf8").split(/\r?\n/)) {
        if (!line) continue;
        if (started) options.print(line);
        else said.push(line);
      }
    };
    child.stdout?.on("data", take);
    child.stderr?.on("data", take);
    child.once("message", (message) => {
      const m = message as { url?: string; port?: number };
      if (typeof m.url !== "string" || typeof m.port !== "number") return;
      started = true;
      done({ child, url: m.url, port: m.port });
    });
    child.once("exit", (code) => {
      if (!started) fail(new Error(said.join("\n") || `the app's server stopped (exit ${code}) before it listened`));
    });
    child.once("error", (error) => {
      if (!started) fail(error);
    });
  });
}

const stop = (child: ChildProcess): Promise<void> =>
  new Promise((done) => {
    if (child.exitCode !== null || child.signalCode !== null) return done();
    child.once("exit", () => done());
    child.kill();
  });

export async function supervise(options: SuperviseOptions): Promise<Supervised> {
  let seen = readStamp(options.stamp);
  let running: Running | null = await startChild(options, options.port);
  // Restarts keep the first address, also when port 0 let the system choose it.
  const port = running.port;
  const url = running.url;
  let busy = false;
  let closed = false;
  const timer = setInterval(() => {
    if (busy || closed) return;
    const now = readStamp(options.stamp);
    if (now === seen) return;
    seen = now;
    busy = true;
    void (async () => {
      options.print("sieve app: a new build of Sieve; starting the app again on it.");
      if (running) await stop(running.child);
      running = null;
      try {
        if (!closed) running = await startChild(options, port);
      } catch (error) {
        options.print(`sieve app: the new build didn't start: ${(error as Error).message}`);
        options.print("sieve app: it is started again at the next build.");
      }
      busy = false;
    })();
  }, options.interval);
  const onExit = () => running?.child.kill();
  process.once("exit", onExit);
  return {
    url,
    close: async () => {
      closed = true;
      clearInterval(timer);
      process.off("exit", onExit);
      while (busy) await new Promise((r) => setTimeout(r, 10));
      if (running) await stop(running.child);
      running = null;
    },
  };
}
