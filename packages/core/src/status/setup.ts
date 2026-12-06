// Turns facts the CLI read on this machine (which team scripts the person has not trusted, whether their git email has a `people` entry, which MCP servers the session has) into the setup steps the
// dashboard names. Pure: nothing is read or stored here, so a new machine and an upgrade that left old records unread are caught the same way.

export interface SetupFacts {
  /** `tracker.adapter` of the config, when it has one. */
  adapter?: string | undefined;
  /** The MCP server names the session reported, an empty list for none; undefined when the session did not say. */
  mcpServers?: readonly string[] | undefined;
  /** The kinds of script the config declares that this person has not allowed for their current command text. */
  untrusted: readonly string[];
  /** False when the config lists `people` and this person's email is not one of them; undefined when there is no list or the email is unknown. */
  listed?: boolean | undefined;
}

/** The tracker adapters that reach an MCP server: the name test for a server of that tracker, and how a step names it. */
const TRACKER_SERVERS: Readonly<Record<string, { match: RegExp; name: string }>> = {
  linear: { match: /linear/i, name: 'Linear' },
  jira: { match: /atlassian|jira/i, name: 'Jira' },
  'github-issues': { match: /github/i, name: 'GitHub' },
};

const serverOf = (adapter: string | undefined) => (adapter !== undefined && Object.hasOwn(TRACKER_SERVERS, adapter) ? TRACKER_SERVERS[adapter] : undefined);

/** True only when the session named its MCP servers, the adapter is one that reaches a server, and no name matches that tracker. */
export function trackerMcpMissing(adapter: string | undefined, mcpServers: readonly string[] | undefined): boolean {
  const server = serverOf(adapter);
  if (server === undefined || mcpServers === undefined) return false;
  return !mcpServers.some((name) => server.match.test(name));
}

/** The setup steps in the order the dashboard shows them: the tracker's MCP server, the trust step, the people entry. Empty when nothing is missing. */
export function setupSteps(facts: SetupFacts): string[] {
  const steps: string[] = [];
  const server = serverOf(facts.adapter);
  if (server !== undefined && trackerMcpMissing(facts.adapter, facts.mcpServers)) steps.push(`set up: the ${server.name} MCP server`);
  if (facts.untrusted.length > 0) steps.push('set up: accord trust');
  if (facts.listed === false) steps.push('set up: your people entry, asked at your first ticket');
  return steps;
}
