"use client";

import { useEffect, useRef } from "react";
import { getExample, validateAvatar, type AvatarDefinition } from "open-bot-avatar";
import { mountAvatar } from "open-bot-avatar/dom";
import { glass } from "open-bot-avatar/materials/glass";
import book from "./avatars/book.json";
import brain from "./avatars/brain.json";
import bull from "./avatars/bull.json";
import bunny from "./avatars/bunny.json";
import camera from "./avatars/camera.json";
import cat from "./avatars/cat.json";
import cloud from "./avatars/cloud.json";
import egg from "./avatars/egg.json";
import ghost from "./avatars/ghost.json";
import magnifier from "./avatars/magnifier.json";
import paintBrush from "./avatars/paint-brush.json";
import palette from "./avatars/palette.json";
import rocket from "./avatars/rocket.json";
import shield from "./avatars/shield.json";
import star from "./avatars/star.json";
import witchHat from "./avatars/witch-hat.json";
import { agentName } from "@/lib/workspace-run/timeline";

const SHAPES: Record<string, unknown> = {
  recon: magnifier, exploit: rocket, finding_verifier: shield, finding_reporter: book, analyst: brain, reverser: camera,
  cloud_hunter: cloud, ad_operator: bull, postexploit: ghost, phisher: witchHat, mobile_operator: bunny,
  wireless_operator: star, osint_operator: cat, iot_operator: egg, ics_operator: paintBrush, forensicator: palette,
};

function definitionFor(agent: string): AvatarDefinition | null {
  const parsed = validateAvatar(SHAPES[agent]);
  return parsed.ok ? parsed.value : getExample("chat") ?? null;
}

export function AgentAvatar({ agent, size = 28, active = false }: { agent: string; size?: number; active?: boolean }) {
  const host = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const definition = definitionFor(agent);
    if (!host.current || !definition) return;
    const mounted = mountAvatar(host.current, {
      definition, color: "#c4c8ce", material: glass, state: "idle", still: !active, reducedMotion: "system", label: agentName(agent),
    });
    return () => mounted.destroy();
  }, [agent, active]);
  return <span ref={host} className="ws-avatar" style={{ width: size, height: size }} />;
}
