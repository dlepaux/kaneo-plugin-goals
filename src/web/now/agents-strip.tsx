// The agents at work, beside Now: each live agent under the goal it works on,
// with its last beat and where its card stands, then a short ticker of what
// changed while the page was open. Rendered only when the Agents plugin
// answers (crew.ts); the markers on the cards they hold are drawn by the
// tracks.

import { useOpenTask, useT } from "@kaneo/plugin-sdk/web";
import { useEffect, useEffectEvent, useState } from "react";
import type { CardState } from "../../tree/goal-tree.js";
import {
  type Agent,
  ageOf,
  type Blip,
  type Crew,
  type Group,
  markOf,
  shortAge,
  SILENT_MS,
  type Where,
} from "./crew.js";

type Translate = (key: string, options?: Record<string, unknown>) => string;

// The heartbeats age between reads: the strip alone redraws on this beat.
const CLOCK_MS = 5_000;

function useClock(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

const PIPS: readonly CardState[] = ["open", "active", "done"];

type Props = {
  crew: Crew;
  groups: readonly Group[];
  whereOf: (taskId: string) => Where | undefined;
  // The reader points at an agent's row, or stops, by the agent's id: the
  // page outlines the goal of the card it holds.
  onPoint: (agentId: string) => void;
  onUnpoint: (agentId: string) => void;
};

export function AgentsStrip({ crew, groups, whereOf, onPoint, onUnpoint }: Props) {
  const t = useT();
  const now = useClock();
  const live = crew.agents;
  const silent = live.filter((a) => ageOf(a, now) > SILENT_MS).length;
  const count = (state: Agent["state"]) => live.filter((a) => a.state === state).length;
  const chips: { key: string; n: number; warn: boolean }[] = [
    { key: "live", n: live.length, warn: false },
    { key: "working", n: count("working"), warn: false },
    { key: "reviewing", n: count("reviewing"), warn: false },
    { key: "waiting", n: count("waiting"), warn: true },
    { key: "silent", n: silent, warn: true },
  ];
  return (
    <section className="kpg-crew" aria-label={t("agents.title")} data-off={crew.status === "off" || undefined}>
      <h2 className="kpg-feed-title">{t("agents.title")}</h2>
      <p className="kpg-crew-counts">
        {chips
          .filter((c) => c.key === "live" || c.n > 0)
          .map((c) => (
            <span key={c.key} className="kpg-crew-count" data-warn={(c.warn && c.n > 0) || undefined}>
              {t(`agents.count.${c.key}`, { count: c.n })}
            </span>
          ))}
      </p>
      {crew.status === "off" && <p className="kpg-note">{t("agents.off")}</p>}
      {live.length === 0 ? (
        <p className="kpg-note">{t("agents.none")}</p>
      ) : (
        <div className="kpg-crew-list">
          {groups.map((group) => (
            <div key={group.key} role="group" aria-label={groupName(group, t)}>
              <h3 className="kpg-crew-group">
                {group.ticket && <span className="kpg-ticket">{group.ticket}</span>}
                <span className="kpg-crew-group-title">{group.title ?? t(`agents.group.${group.kind}`)}</span>
              </h3>
              <ul className="kpg-crew-rows">
                {group.agents.map((agent) => (
                  <li key={agent.id}>
                    <AgentRow
                      agent={agent}
                      now={now}
                      where={agent.card ? whereOf(agent.card.taskId) : undefined}
                      onPoint={onPoint}
                      onUnpoint={onUnpoint}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      <div className="kpg-crew-ticker" role="log" aria-label={t("agents.ticker")}>
        {crew.ticker.length === 0 ? (
          <p className="kpg-note">{t("agents.tickerEmpty")}</p>
        ) : (
          crew.ticker.map((blip) => (
            <p key={blip.key} className="kpg-crew-blip">
              <time dateTime={new Date(blip.at).toISOString()}>{clock(blip.at)}</time> {describe(blip, t)}
            </p>
          ))
        )}
      </div>
    </section>
  );
}

function groupName(group: Group, t: Translate): string {
  const title = group.title ?? t(`agents.group.${group.kind}`);
  return group.ticket ? `${group.ticket} ${title}` : title;
}

type RowProps = {
  agent: Agent;
  now: number;
  where: Where | undefined;
  onPoint: (agentId: string) => void;
  onUnpoint: (agentId: string) => void;
};

function AgentRow({ agent, now, where, onPoint, onUnpoint }: RowProps) {
  const t = useT();
  const openTask = useOpenTask();
  // A row that goes while pointed at (the agent left, or the strip was turned
  // off) has no leave or blur to follow: it lets go as it goes.
  const letGo = useEffectEvent(() => onUnpoint(agent.id));
  useEffect(() => () => letGo(), []);
  const age = ageOf(agent, now);
  const silent = age > SILENT_MS;
  const beat = silent ? t("agents.silent", { age: shortAge(age) }) : t("agents.ago", { age: shortAge(age) });
  const body = (
    <>
      <span
        className="kpg-agent-mark"
        data-state={agent.state}
        title={t(`agents.state.${agent.state}`)}
        aria-hidden="true"
      >
        {markOf(agent.name)}
      </span>
      <span className="kpg-crew-name">
        {agent.name}
        {agent.spawnedBy && <span className="kpg-crew-by"> {t("agents.spawnedBy", { agent: agent.spawnedBy })}</span>}
      </span>
      <span className="kpg-crew-beat" data-silent={silent || undefined}>
        {beat}
      </span>
      <span className="kpg-crew-what">
        {agent.card ? (
          <>
            <span className="kpg-ticket">{agent.card.ticket}</span> {agent.card.title}
          </>
        ) : (
          t("agents.noCard")
        )}
        <span className="kpg-sr"> · {t(`agents.state.${agent.state}`)}</span>
      </span>
      {where && (
        <span className="kpg-crew-pips" role="img" aria-label={t(`now.col.${where.state}`)}>
          {PIPS.map((pip) => (
            <span
              key={pip}
              data-on={PIPS.indexOf(pip) < PIPS.indexOf(where.state) || undefined}
              data-cur={pip === where.state || undefined}
            />
          ))}
        </span>
      )}
    </>
  );
  const light = {
    onMouseEnter: () => onPoint(agent.id),
    onMouseLeave: () => onUnpoint(agent.id),
    onFocus: () => onPoint(agent.id),
    onBlur: () => onUnpoint(agent.id),
  };
  // A row with a card opens it, as a token on the tracks does.
  return agent.card ? (
    <button
      type="button"
      className="kpg-crew-row"
      data-state={agent.state}
      onClick={() => agent.card && openTask(agent.card.taskId)}
      {...light}
    >
      {body}
    </button>
  ) : (
    <div className="kpg-crew-row" data-state={agent.state}>
      {body}
    </div>
  );
}

function describe(blip: Blip, t: Translate): string {
  const options = { agent: blip.agent, ticket: blip.ticket, state: t(`agents.state.${blip.state}`) };
  if (blip.kind === "joined" && blip.ticket === null) return t("agents.blip.joinedNoCard", options);
  return t(`agents.blip.${blip.kind}`, options);
}

// "build-bot (working), scout (waiting on a decision)": the agents holding a
// card, each with its state in words, since a mark shows it by its ring.
export function holdersNamed(agents: readonly Agent[], t: Translate): string {
  return agents.map((a) => `${a.name} (${t(`agents.state.${a.state}`)})`).join(", ");
}

// The two-letter marks of the agents holding a card, on a goal's title.
export function HeldMarks({ agents }: { agents: readonly Agent[] | undefined }) {
  const t = useT();
  if (!agents || agents.length === 0) return null;
  const names = holdersNamed(agents, t);
  return (
    <span className="kpg-held" role="img" aria-label={t("agents.heldBy", { agents: names })} title={names}>
      {agents.map((a) => (
        <span key={a.id} className="kpg-agent-mark" data-state={a.state}>
          {markOf(a.name)}
        </span>
      ))}
    </span>
  );
}
