// Who wrote a piece of pull request feedback. One classification for every reader of feedback, so that no rule asks for itself whether an account is a collaborator or a bot. Pure: no Node built-in module.

/** The associations GitHub reports for an account that belongs to the repository: owner, member of its organisation, collaborator. A relationship, and no statement about what the account may write. */
export const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

/** A login as it is printed: letters, digits and `-._[]` only, at most 50 characters. */
export function shownLogin(raw: string | undefined): string {
  return (raw ?? '').replace(/[^A-Za-z0-9._[\]-]/g, '').slice(0, 50);
}

/** GitHub spells the login of Copilot's review in three ways, by the API that is asked; every other bot keeps its name. */
const COPILOT = new Set(['copilot-pull-request-reviewer', 'copilot']);

/** The name of a bot account: lower case, without the `[bot]` that some APIs put behind it, and `copilot` for each spelling of Copilot. */
export function botName(login: string): string {
  const name = login.toLowerCase().replace(/\[bot\]$/, '');
  return COPILOT.has(name) ? 'copilot' : name;
}

/** The author of a comment or a review as GitHub names it: `bot` is the account type, `association` what the account is to the repository. */
export interface Author {
  login: string;
  bot: boolean;
  association: string;
}

/** `self` is the login `gh` acts as; `copilot` its review bot; `bot` any other bot; `person` an owner, member or collaborator; `outsider` everybody else. */
export type Who = 'self' | 'copilot' | 'bot' | 'person' | 'outsider';

/**
 * The class of an author as `viewer` sees it. A deleted account (null) is an outsider. A bot is told by its account type, never by its name, so a person's account named like a bot stays a person's. `also` are
 * further logins of the viewer's own side, as a reply of theirs was posted under.
 */
export function whoOf(author: Author | null, viewer: string, also: readonly string[] = []): Who {
  if (author === null) return 'outsider';
  const login = author.login.toLowerCase();
  if ([viewer, ...also].some((own) => own !== '' && own.toLowerCase() === login)) return 'self';
  if (author.bot) return botName(author.login) === 'copilot' ? 'copilot' : 'bot';
  return TRUSTED.has(author.association) ? 'person' : 'outsider';
}
