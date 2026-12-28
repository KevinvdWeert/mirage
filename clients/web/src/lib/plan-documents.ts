export interface PlanDocument { key: string; name: string; about: string; /** What the document is for, for someone who never made one. */ purpose: string }

/** Every document of an engagement plan, in the order in which they are written. */
export const PLAN_DOCUMENTS: PlanDocument[] = [
  { key: "opplan", name: "OPPLAN", about: "Operations plan", purpose: "The objectives, their order and what came out of them. Red makes it when a run starts and keeps it up to date." },
  { key: "roe", name: "ROE", about: "Rules of engagement", purpose: "What may be tested and when. It is made from the target you enter for a new engagement, and Mirage enforces it on every action." },
  { key: "threat-profile", name: "Threat profile", about: "Who you imitate", purpose: "Describes the attacker this test imitates: their goal, their skills and the techniques they would use." },
  { key: "conops", name: "CONOPS", about: "How the test runs", purpose: "Explains the approach in plain words: the phases, the expected attack path and when the test counts as a success." },
  { key: "deconfliction", name: "Deconfliction", about: "Test or real attack", purpose: "Lets the owner of the target tell this test from a real attack: addresses, times and recognisable marks of the traffic." },
  { key: "contact", name: "Contacts", about: "Who to call", purpose: "Lists who to reach during the test, in which order and how, when something breaks or turns out to be serious." },
  { key: "data-handling", name: "Data handling", about: "What happens to evidence", purpose: "Says how evidence and personal data from the test are stored, who may see them and when they are deleted." },
  { key: "abort", name: "Abort plan", about: "When to stop", purpose: "Names the signs that stop the test at once, and the steps to stop safely." },
  { key: "cleanup", name: "Cleanup plan", about: "Leave nothing behind", purpose: "Lists what the test left on the target, such as accounts and files, and how each item is removed." },
];

/** These two belong to Red and to the engagement itself; the Plan agent may not write them. */
const FIXED = new Set(["opplan", "roe"]);
export const isWrittenByPlan = (key: string): boolean => PLAN_DOCUMENTS.some((document) => document.key === key) && !FIXED.has(key);

/** The instruction for the Plan agent. It is only a draft: the operator sends it. */
export function planRequest(keys: string[]): string {
  const documents = PLAN_DOCUMENTS.filter((document) => keys.includes(document.key) && isWrittenByPlan(document.key));
  if (!documents.length) return "";
  const one = documents.length === 1;
  return [
    one ? `Write the ${documents[0].name} document for this engagement: plan/${documents[0].key}.json.`
      : `Write these documents for this engagement:\n${documents.map((document) => `- ${document.name}: plan/${document.key}.json`).join("\n")}`,
    `Use plan/roe.json, the current plan and the findings as the source, and do not change plan/roe.json or plan/opplan.json. Ask me for anything that is not in there, such as names and phone numbers. Do not make them up.`,
  ].join("\n\n");
}
