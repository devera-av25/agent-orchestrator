// Refuse a conflicting dev launch; never kill an app or delete the profile.
import { readFileSync, lstatSync } from "node:fs";
import { createConnection } from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";

export function activeMarker(root, alive = (pid) => {
  try { process.kill(pid, 0); return true; }
  catch (err) { if (err.code === "ESRCH") return false; throw err; }
}) {
  const file = path.join(root, "logs", "desktop-run.json");
  try {
    if (!lstatSync(file).isFile()) throw new Error("Unexpected desktop run marker");
    const marker = JSON.parse(readFileSync(file, "utf8"));
    if (!Number.isSafeInteger(marker.pid) || marker.pid <= 1) throw new Error("Invalid desktop run marker");
    return alive(marker.pid) ? marker.pid : null;
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}
export function listening(host, port) {
  return new Promise((resolve,reject) => {
    const socket = createConnection({host,port});
    socket.setTimeout(1000);
    socket.once("connect", () => { socket.destroy(); resolve(true); });
    socket.once("error", err => {
      if (["ECONNREFUSED","EADDRNOTAVAIL","EAFNOSUPPORT"].includes(err.code)) resolve(false);
      else reject(err);
    });
    socket.once("timeout", () => { socket.destroy(); reject(new Error("Port check timed out")); });
  });
}
export async function check(root, port, marker = activeMarker, probe = listening) {
  const pid = marker(root);
  if (pid) return `Orchestrator's existing profile has a live desktop marker (PID ${pid}). Use the macOS menu bar → Quit Orchestrator Completely; wait for shutdown before relaunching. Do not delete the profile.`;
  if ((await Promise.all(["127.0.0.1","::1"].map(host=>probe(host,port)))).some(Boolean)) return `Port ${port} is occupied. Completely quit the existing AO instance or inspect its listener (lsof -nP -iTCP:${port} -sTCP:LISTEN). No process was stopped.`;
  return null;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const message = await check(process.argv[2], Number(process.argv[3]));
    if (message) { console.error(message); process.exitCode=1; }
  } catch (err) { console.error("Could not check existing AO profile:",err.message); process.exitCode=1; }
}
