import { createInterface } from "node:readline/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { answer, type Answer, askGateway, type Code, stateDir, type Status } from "./control.ts";
import { Store } from "./store.ts";

const COMMANDS = ["status", "address", "pair", "confirm", "refuse", "remove"];
const NEEDS_VALUE = ["address", "confirm", "refuse", "remove"];
const time = (at: number) => new Date(at).toLocaleString();

/** Through the running gateway, or directly on its files while it is off. */
async function ask(command: string, value = ""): Promise<Answer> {
  return (await askGateway(stateDir(), command, value)) ?? answer(new Store(stateDir()), null, command, value);
}

function printStatus({ running, url, waiting, phones }: Status): void {
  console.log(`Remote control: ${running ? "on" : "off"}`);
  console.log(`Address: ${url ?? "not set"}`);
  for (const { name, id } of waiting) console.log(`Waiting for your yes: ${name}  (${id})`);
  if (!phones.length) console.log("No phones are paired.");
  for (const { name, id, lastUsed, notifications, passkey } of phones) console.log(`Phone: ${name}, last used ${time(lastUsed)}, notifications ${notifications ? "on" : "off"}, passkey ${passkey ? "on" : "off"}  (${id})`);
}

/** Two rows of the code in one line of text, dark on light as cameras expect. */
function printQr(rows: string[]): void {
  const size = rows.length + 4;
  const dark = (row: number, column: number) => rows[row - 2]?.[column - 2] === "1";
  for (let row = 0; row < size; row += 2) {
    const line = Array.from({ length: size }, (_, column) => [" ", "▄", "▀", "█"][(dark(row, column) ? 2 : 0) + (dark(row + 1, column) ? 1 : 0)]).join("");
    console.log(`\x1b[30;107m${line}\x1b[0m`);
  }
}

async function pair(): Promise<void> {
  const { code, expiresAt, url, qr } = (await ask("pair")) as Code;
  if (process.stdout.isTTY) printQr(qr);
  console.log(`1. Open ${url} on the phone.\n2. Add it to the home screen and open the app there.\n3. Enter this code within 2 minutes: ${code}`);
  if (!process.stdin.isTTY) return console.log("4. Allow the phone with: mirage remote confirm NAME");
  let status: Status;
  do {
    await sleep(1000);
    status = (await ask("status")) as Status;
  } while (!status.waiting.length && status.codeExpiresAt === expiresAt);
  const [phone] = status.waiting;
  if (!phone) throw new Error("The code was not used in time.");
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const yes = /^y(es)?$/i.test((await prompt.question(`Allow "${phone.name}" to follow and steer your runs? [y/N] `)).trim());
  prompt.close();
  await ask(yes ? "confirm" : "refuse", phone.id);
  console.log(yes ? "The phone is paired." : "Refused.");
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const [command = "status", ...rest] = args.filter((arg) => arg !== "--json");
  const value = rest.join(" ");
  if (command === "log") {
    for (const { time: at, phone, action } of new Store(stateDir()).readLog().slice(-200)) console.log(`${time(Date.parse(at))}  ${phone}  ${action}`);
    return;
  }
  if (!COMMANDS.includes(command) || NEEDS_VALUE.includes(command) !== Boolean(value)) throw new Error("See: mirage remote help");
  if (command === "pair" && !json) return pair();
  const result = await ask(command, value);
  if (json) console.log(JSON.stringify(result));
  else printStatus(result as Status);
}

main().catch((error: Error) => {
  console.error(`mirage: ${error.message}`);
  process.exit(1);
});
