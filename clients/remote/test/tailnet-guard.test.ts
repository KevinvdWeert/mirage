import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";

const SCRIPT = path.resolve(import.meta.dirname, "../../../scripts/tailnet-guard.sh");

/** A container, this computer and a phone, each in a network of its own that exists only during the test. */
const NETWORK = `
set -eu
unshare -n sleep 60 & box=$!
unshare -n sleep 60 & phone=$!
sleep 0.3
on() { local pid=$1; shift; nsenter -t "$pid" -n "$@"; }
ip link set lo up
echo 1 > /proc/sys/net/ipv4/ip_forward
ip link add br-0123456789ab type veth peer name eth0 netns $box
ip link add tailscale0 type veth peer name eth0 netns $phone
ip addr add 172.30.0.1/24 dev br-0123456789ab; ip link set br-0123456789ab up
ip addr add 100.64.0.1/24 dev tailscale0; ip link set tailscale0 up
on $box ip addr add 172.30.0.2/24 dev eth0; on $box ip link set eth0 up; on $box ip route add default via 172.30.0.1
on $phone ip addr add 100.64.0.2/24 dev eth0; on $phone ip link set eth0 up; on $phone ip route add default via 100.64.0.1
# Tailscale accepts this traffic before any rule of Docker is asked.
nft 'table inet ts { chain f { type filter hook forward priority -20; oifname "tailscale0" accept; iifname "tailscale0" accept; }; chain i { type filter hook input priority -20; iifname "tailscale0" accept; }; }'
node -e 'for (const port of [443, 3000]) require("net").createServer((s) => s.end()).listen(port, "0.0.0.0")' &
on $box node -e 'require("net").createServer((s) => s.end()).listen(8080, "0.0.0.0")' &
sleep 0.7
reach() { local name=$1 from=$2; if on "$from" timeout 1 bash -c "exec 3<>/dev/tcp/$3/$4" 2>/dev/null; then echo "$name yes"; else echo "$name no"; fi; }
look() {
  if on $box ping -c1 -W1 100.64.0.2 >/dev/null; then echo "container-phone yes"; else echo "container-phone no"; fi
  reach container-own-address $box 100.64.0.1 443
  reach container-computer $box 172.30.0.1 3000
  reach phone-serve $phone 100.64.0.1 443
  reach phone-workspace $phone 100.64.0.1 3000
  reach phone-container $phone 172.30.0.2 8080
}
look; echo guard
"$1" rules | nft -f -
"$1" rules | nft -f -
look
`;

const possible = spawnSync("unshare", ["-rnmpf", "--mount-proc", "nft", "list", "tables"]).status === 0;

test("containers and the Tailscale network cannot reach each other, and a phone reaches only the shared port", { skip: possible ? false : "needs nft and user namespaces" }, () => {
  const output = execFileSync("unshare", ["-rnmpf", "--mount-proc", "--kill-child", "bash", "-c", NETWORK, "test", SCRIPT], { encoding: "utf8", timeout: 25_000 });
  const [before, after] = output.split("guard\n").map((part) => Object.fromEntries(part.trim().split("\n").map((line) => line.split(" "))));
  assert.deepEqual(before, { "container-phone": "yes", "container-own-address": "yes", "container-computer": "yes", "phone-serve": "yes", "phone-workspace": "yes", "phone-container": "yes" });
  assert.deepEqual(after, { "container-phone": "no", "container-own-address": "no", "container-computer": "yes", "phone-serve": "yes", "phone-workspace": "no", "phone-container": "no" });
});
