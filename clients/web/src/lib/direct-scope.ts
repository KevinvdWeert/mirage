import { BlockList, isIP } from "node:net";

export function validateDirectTarget(type: string, value: string): string {
  const target = value.trim();
  if (type === "web_url") {
    let url: URL;
    try { url = new URL(target); } catch { throw new Error("Enter a root HTTP or HTTPS URL"); }
    if (
      !["http:", "https:"].includes(url.protocol) || !url.hostname ||
      url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
      (url.port && !((url.protocol === "http:" && url.port === "80") || (url.protocol === "https:" && url.port === "443")))
    ) throw new Error("Direct Red scope requires a root HTTP or HTTPS URL on its default port");
    return target;
  }
  if (type === "ip_range") {
    if (isIP(target)) return target;
    const parts = target.split("/");
    if (parts.length === 2 && isIP(parts[0]) && /^\d+$/.test(parts[1])) {
      const max = isIP(parts[0]) === 4 ? 32 : 128;
      if (Number(parts[1]) <= max) return target;
    }
    throw new Error("Direct Red scope requires one IP address or CIDR range");
  }
  throw new Error("Unsupported target type");
}

const PRIVATE = new BlockList();
PRIVATE.addSubnet("10.0.0.0", 8); PRIVATE.addSubnet("172.16.0.0", 12); PRIVATE.addSubnet("192.168.0.0", 16);
PRIVATE.addSubnet("127.0.0.0", 8); PRIVATE.addSubnet("fc00::", 7, "ipv6"); PRIVATE.addAddress("::1", "ipv6");
const isPrivate = (address: string) => PRIVATE.check(address, isIP(address) === 4 ? "ipv4" : "ipv6");

function line(value: unknown, name: string): string {
  if (value !== undefined && typeof value !== "string") throw new Error(`${name} must be text`);
  const text = (value ?? "").trim().replace(/\s+/g, " ");
  if (text.length > 200) throw new Error(`${name} can be 200 characters at most`);
  return text;
}

function needed(value: unknown, name: string): string {
  const text = line(value, name);
  if (!text) throw new Error(`${name} is required`);
  return text;
}

/** The start of a day on this computer. `later` counts days after it. */
function dayStart(value: string, name: string, later = 0): Date {
  const [, year, month, day] = (/^(\d{4})-(\d{2})-(\d{2})$/.exec(value) ?? []).map(Number);
  const date = new Date(year, month - 1, day);
  if (date.getMonth() !== month - 1 || date.getDate() !== day) throw new Error(`${name} must be a date, such as 2027-01-31`);
  return new Date(year, month - 1, day + later);
}

/** What the permission says, as the operator typed it. */
export interface Permission { client?: unknown; startDate?: unknown; endDate?: unknown; testingHours?: unknown; authorizationReference?: unknown }

// The form is the only moment to write this file: the agents can read it, but
// never change it. So it holds everything a plan needs (the RoE model in
// mirage_core), next to the block that Mirage enforces.
export function directRoe(name: string, type: string, value: string, permission: Permission) {
  const target = validateDirectTarget(type, value);
  const startDate = needed(permission.startDate, "Start date"), endDate = needed(permission.endDate, "End date");
  const start = dayStart(startDate, "Start date"), end = dayStart(endDate, "End date", 1);
  if (end <= start) throw new Error("The end date must not be before the start date");
  return {
    engagement_name: name,
    client: needed(permission.client, "Client"),
    start_date: startDate,
    end_date: endDate,
    engagement_type: type === "ip_range" && isPrivate(target.split("/")[0]) ? "internal" : "external",
    testing_window: `${line(permission.testingHours, "Testing hours") || "Any time between the start and end date"}, ${Intl.DateTimeFormat().resolvedOptions().timeZone}`,
    authorization_reference: needed(permission.authorizationReference, "Authorization reference"),
    in_scope: [{ target, type: type === "ip_range" ? "ip-range" : "domain" }],
    out_of_scope: [],
    // The operator confirms these in the form.
    prohibited_actions: ["Testing anything other than the declared target", "Destructive testing", "Denial of service", "Social engineering", "Uncontrolled changes to data"],
    machine_enforcement: {
      in_scope: [target], out_of_scope: [],
      authorized_windows: [{ start: start.toISOString(), end: end.toISOString() }],
    },
  };
}
