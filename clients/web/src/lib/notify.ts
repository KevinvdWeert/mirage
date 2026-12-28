/**
 * Tell the operator that the agent needs them, when they are not looking.
 * The desktop app allows this; a browser stays silent, as nobody asked for it.
 */
export function notify(title: string, body: string): void {
  if (typeof Notification === "undefined" || Notification.permission !== "granted" || document.hasFocus()) return;
  const notification = new Notification(title, { body: body.length > 180 ? `${body.slice(0, 179)}…` : body });
  notification.onclick = () => { window.focus(); notification.close(); };
}
