import { execFile } from "node:child_process";
import path from "node:path";
import { Awake } from "./awake.ts";
import { listenControl, stateDir } from "./control.ts";
import { Gateway } from "./gateway.ts";
import { Journal } from "./journal.ts";
import { Keeper } from "./keeper.ts";
import { Pairing } from "./pairing.ts";
import { Push } from "./push.ts";
import { Queue } from "./queue.ts";
import { Store } from "./store.ts";
import { Watch } from "./watch.ts";
import { Workspace } from "./workspace.ts";

const LOOK_MS = 10_000;
/** Without a run nothing is urgent. */
const IDLE_MS = 30_000;
/** A phone waits 8 seconds and then blames the connection. */
const PHONE_READ_MS = 7000;
/** The workspace may need to be built first. */
const START_MS = 15 * 60_000;

/** Set by the `mirage` command, which starts this. */
const mirage = (args: string[]) => new Promise<boolean>((resolve) => {
  if (!process.env.MIRAGE_COMMAND) return resolve(false);
  execFile(process.env.MIRAGE_COMMAND, args, { timeout: START_MS }, (error) => resolve(!error));
});

/** Runs the gateway until it is told to stop. Started by `mirage remote serve`. */
async function main(): Promise<void> {
  const port = Number(process.env.REMOTE_PORT || 3100);
  const store = new Store(stateDir());
  const pairing = new Pairing();
  const origin = `http://127.0.0.1:${Number(process.env.WORKSPACE_PORT || 3000)}`;
  const workspace = new Workspace(origin);
  const push = new Push(store.dir);
  const queue = new Queue({ store, workspace, file: path.join(store.dir, "queue.json") });
  const gateway = new Gateway({ store, pairing, queue, journal: new Journal(path.join(store.dir, "writes.jsonl")), workspace: new Workspace(origin, PHONE_READ_MS), pushKey: push.publicKey });
  await gateway.listen(port);
  const control = await listenControl(store, pairing, gateway);
  const watch = new Watch({ store, workspace, push, file: path.join(store.dir, "events.json") });
  const awake = new Awake();
  const keeper = new Keeper(mirage);
  let timer: NodeJS.Timeout;
  const look = async () => {
    let active = false;
    try {
      const seen = await watch.look();
      // First the news about the run that ended, then the message that waited for it.
      active = await queue.flush() || seen.active;
      awake.set(active);
      void keeper.check(seen.on);
    } catch (error) {
      console.error("watching failed:", error instanceof Error ? error.name : "unknown"); // The message can quote data.
    }
    timer = setTimeout(() => void look(), active || queue.waits ? LOOK_MS : IDLE_MS);
  };
  const stop = async () => {
    clearTimeout(timer);
    awake.close();
    control.close();
    control.closeAllConnections();
    await gateway.close();
    process.exit(0);
  };
  process.on("SIGTERM", () => void stop());
  process.on("SIGINT", () => void stop());
  void look();
  console.log(`Remote control is ready on 127.0.0.1:${port}`);
}

main().catch((error: NodeJS.ErrnoException) => {
  const taken = error.code === "EADDRINUSE";
  console.error(taken ? `ERROR: port ${process.env.REMOTE_PORT || 3100} is already in use` : `ERROR: ${error.message}`);
  // The service does not try again after 2.
  process.exit(taken ? 2 : 1);
});
