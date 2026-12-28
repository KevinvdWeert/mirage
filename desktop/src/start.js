"use strict";
const element = (id) => document.getElementById(id);

function choice(label, action) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.addEventListener("click", action);
  return button;
}

function render(state) {
  if (!state) return;
  const choosing = state.phase === "choose";
  element("progress").hidden = choosing;
  element("error").hidden = !state.error;
  element("error").textContent = state.error ?? "";
  element("choices").hidden = !choosing;
  element("retry").hidden = !choosing;
  element("settings").hidden = !choosing;
  if (!choosing) {
    element("message").textContent = state.message;
    return;
  }
  if (state.activeRun) {
    element("message").textContent = "Switching now stops the run that is active.";
    element("choices").replaceChildren(choice(`Stop it and switch to ${state.activeRun}`, () => window.mirage.start(state.activeRun, true)));
    return;
  }
  element("message").textContent = state.engagements.length ? "Which engagement should the agents work on?" : "No engagements found. Create one with: mirage cli";
  element("choices").replaceChildren(...state.engagements.map((name) => choice(name, () => window.mirage.start(name))));
}

element("retry").addEventListener("click", () => window.mirage.start(null));
element("settings").addEventListener("click", () => window.mirage.openSettings());
window.mirage.onState(render);
window.mirage.state().then(render);
