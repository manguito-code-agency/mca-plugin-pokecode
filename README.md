<picture>
  <source media="(max-width: 767px)" srcset="docs/banner-phone.webp">
  <img src="docs/banner.webp" width="100%" alt="mca-plugin-pokecode. Lets PokeCode follow your Claude Code and Antigravity sessions.">
</picture>

# mca-plugin-pokecode

A plugin for [manguito-code-agency](https://github.com/manguito-code-agency/manguito-code-agency) that lets the PokeCode app follow your Claude Code and Antigravity sessions.

**It needs [PokeCode](https://github.com/ManguitoDeveloper/pokecode-herdr), a workspace app for macOS.** Without the app the plugin does nothing: it writes no file and creates no folder.

## What it does

- Feeds the app's helpers: which subagents started, what each is doing in plain words, and how each finished.
- Feeds the Progress view: every chat gets its own record from its start, with the plans and checklists it works on, the approval, the task list, the last `Next:` line and when the chat last reported.
- Sends sound cue events (session start and end, commit, checks passed or failed, helper done).
- Tells the chat whether the Progress view is open, and adds a short rule (under 600 bytes): the topic's checklist is kept current whether the view is open or not, and progress replies are short while it is open.

Its hooks read your prompts and the chat's replies. Prompts are not stored; short, partly redacted lines of the replies and of task and helper text are kept in `~/.local/state/pokecode/`, in your home folder and outside the workspace (see below). The install screen has no list for writes in the home folder.

## Antigravity

The same records are written for Antigravity (`agy`), from its `SessionStart`, `PreInvocation`, `PostToolUse` and `Stop` events: helpers and their reports, the plan and checklist, approval in chat, the `Next:` line, sound cues and the view line. It also writes `terminals/`, which is how the app knows which conversation a terminal runs. The hook answers `{}` and never touches a permission question (the kit itself turns every `Stop` answer into `{"decision":"allow"}`); the one thing it adds to a chat is the view line.

What you do not get on Antigravity:

- The kit does not wire Antigravity's before-a-tool event. A helper's line and the file it touches appear after the tool finishes, a launch appears when its result is in, and a tool that is denied or still running shows nothing.
- No task list, no plan-mode approval, no compaction and no session end. A finished chat's records age out after 12 hours.
- No helper names beyond the role given at launch, and no effort level unless the role file in `.agents/agents/<name>/agent.md` sets one. Role files under `~/.gemini` are not read.
- The lead's reply line is written at every stop, also while helpers still run.
- A helper that starts its own helper is not followed. Helpers launched together in one call are followed, but their launch names and types are lost.

## Requirements

- macOS with PokeCode installed, following its [install guide](https://github.com/ManguitoDeveloper/pokecode-herdr/blob/main/INSTALL.md) (`~/.config/herdr-app/mods/pokecode`, or under `HERDR_APP_HOME`).
- Node 22 or newer.
- manguito-code-agency 0.3.1 or newer.

A current PokeCode reads checklist and plan paths under both `.claude/` and `.agents/state/`. An older one that reads only `.claude` paths shows helpers, tasks, approval and the `Next:` line, but no checklist or plan. With such an app, a workspace set up by the kit is told the view is `hidden`, so it keeps its full reports. The plugin finds this out by reading the app's Progress model file, and `test` says which case you have.

## Install

```sh
mca plugin add pokecode
```

`mca` is the kit's installer and is not on your PATH. Run it as `node <engine>/current/bin/mca.mjs`, the line `mca init` prints; by default `<engine>` is `~/Documents/Projects/.manguito-code-agency`.

## Setup

There is nothing to configure.

```sh
node .agents/core/bin/mca.mjs plugin pokecode setup
node .agents/core/bin/mca.mjs plugin pokecode test
```

Both only look and report: whether the app is found, whether another PokeCode hook is wired, the state folder, and whether the app reads `.agents/state` paths. `test` exits with 1 when the app is not found.

### If you already wired a PokeCode hook by hand

Both write the same files, so only one may run. This plugin stays silent for a harness when a script named `pokecode.mjs` is wired for it, and you remove that wiring to use the plugin:

- Claude Code: `.claude/settings.json` or `.claude/settings.local.json` of the workspace, or your user settings;
- Antigravity: `.agents/hooks.json` of the workspace, or `~/.gemini/config/hooks.json`.

## Update

```sh
mca plugin update pokecode
```

## Remove

```sh
mca plugin remove pokecode
```

Removing it leaves `~/.local/state/pokecode/`; delete that folder yourself if nothing else uses it.

## What it reads and writes

It makes no network request. In Claude Code it runs no program. In Antigravity it asks `/bin/ps` for the process list (process numbers and program paths, no arguments) to find the `agy` process for the terminal record.

Reads:

- the hook payload from Claude Code or Antigravity, including prompts, tool inputs, tool results and replies;
- session transcripts named in the payload (`.jsonl` files, the last 512 KB at most);
- the `model` and `effort` lines of agent files in `.claude/agents/` of the working folder, up to 7 folders above it, and `~/.claude/agents/` (Antigravity: `.agents/agents/<name>/agent.md`, not the home folder);
- Claude settings files and Antigravity hook files, only to detect another PokeCode hook;
- its own records under `~/.local/state/pokecode/`;
- the app's view state (`.pokecode-ui.json` in the mod folder) and, while the view is open and in `setup` and `test`, its Progress model file.

Writes, only under `~/.local/state/pokecode/` (folders 0700, files 0600):

| Folder       | Holds                                                                                                                                                                                                                             | Kept   |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `agents/`    | helper start, end, name and stop records, the latest line of each and of the lead, and the marks and locks                                                                                                                        | 12 h   |
| `pending/`   | a launched helper's description until it starts                                                                                                                                                                                   | 60 s   |
| `progress/`  | one file per chat, from its first event: session id, harness, terminal id, working folder, times, up to 5 topics (plan and checklist paths, `by`), the approval mark, task ids, statuses and subjects, `early` (private), `Next:` | 7 days |
| `cues/`      | sound event names                                                                                                                                                                                                                 | 60 s   |
| `terminals/` | Antigravity only: the conversation, `agy` process number, folder and transcript path of a terminal                                                                                                                                | 12 h   |

The records follow PokeCode's state contract and carry `harness: "claude"` or `harness: "antigravity"`. Writers take a short lock file (`.<session>.lock`), the same one PokeCode's own hook takes, so events that run side by side do not overwrite each other. In Claude Code the plugin writes nothing in `terminals/`; it removes a record another program left for the terminal you are using.

Ages are applied when a later event writes to the same folder. A session's `agents/` and `pending/` files are also removed when it ends, and a `.ended` mark keeps late events of that session from writing them again. A new launch or helper, a session start or a prompt clears the mark.

### Progress record

Every chat gets its record at its first session start, prompt, reply or tool event, not only once a plan is touched. A record holds:

- `seen`: when the chat last reported. A session start, a prompt, a reply or a failed reply sets it at once. Tool and task events refresh it at most once a minute. A session start with source `clear` starts the record again.
- `topics`: up to 5 plans or checklists, newest first, each with `by`. `write` means the chat changed the file; `read` means it only opened it. Written topics always come before read ones, and a read never replaces a written topic of the same name in another folder.

How a topic is chosen:

- `Edit`, `Write` and `MultiEdit` on a plan or checklist bind it as written, also when a helper makes the edit. Plan mode binds the plan it approves as written.
- The chat's own `Read` of a plan or checklist binds it as read.
- A helper's read or shell command brings in no topic.
- A shell command that can only read binds nothing: every part of it is `cat`, `head`, `tail`, `less`, `more`, `grep`, `rg`, `ls`, `wc`, `stat`, `diff`, `git diff`, `git log`, `git show`, `git status` or `cd`, and it sends no output to a file (`/dev/null` does not count).
- Any other shell command of the chat (successful or failed) counts as a write only when it names exactly one topic's plan or checklist and that file changed in the last 10 seconds. Commands that name two topics count for neither, and a pattern such as `plans/*.md` names none. So a command outside that list that only reads (`sed -n`, for example) still counts when another chat or program has just saved the file.
- A path with an escaped space (`My\ Repo`) in a shell command is not followed. The quoted form (`"My Repo/..."`) is.

This version belongs with a PokeCode app that finds a chat by its session. Update the app first: an older app can show a nested chat's record instead of the chat's own.

A chat with no plan or checklist has no topic in its record. Claude Code gives newer models no task list unless `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` is set.

### What text from a chat reaches those files

- The first 240 characters of the lead's last reply, of each helper's final report, and of launch descriptions and progress sentences.
- Task subjects (140 characters) and the `Next:` line (240).
- The name, not the folder, of the file a helper last read or edited.
- Full paths of the working folder, the transcript, and bound plan and checklist files.

The hiding rules are the ones PokeCode's own hook uses (`lib/redact.mjs`, `lib/secret-rules.mjs`, `lib/secret-names.mjs`). Before text is written, these become `[redacted]`:

- the value after a secret name (`password`, `secret`, `token`, `credential`, `bearer`, `cookie`, `pwd`, or `key`, `pass`, `auth`, `cred`, `clave`, `pw` as a word of a name such as `api_key` or `dbPass`) with `:`, `=`, `:=` or `=>`, also in Markdown bold or backticks, in JSON (escaped too) and as `name: string = "value"`. A value in quotes, typographic quotes, backticks or a code block is hidden whole;
- for names containing `authorization`, `cookie`, `credential` or `creds`, the whole rest of the line;
- after `/`, the second half of a pair such as `credentials: a / b`;
- a value on the line below `password:`, `token:`, `secret:` and the like, and a YAML block under a secret name;
- a password said in a sentence ("the password is ..."), when it is quoted or does not look like a plain word, also with a few words between (`Password for admin:`);
- `{"name": "DB_PASSWORD", "value": ...}` pairs, in either order;
- in a table row, the cell after a one-word cell that is such a name;
- upper-case assignments such as `FOO=value`;
- what follows `Bearer`, secret-named `--flags`, `-u user:password`, and the password option of `sshpass`, `mysql` and `docker login`;
- the sign-in part of an address such as `scheme://user:password@host`, and `?sig=` or `?signature=` values;
- private key blocks, known key prefixes (`sk-`, Slack, GitHub, npm, Hugging Face, GitLab, Stripe, Google), AWS key ids, 40-character base64 keys, base32 codes of 16 characters or more, and long runs of 24 or more letters and digits that look like a token.

This is a best effort, not a guarantee. **Kept**, for example:

- a password that is a plain word or under 6 characters in a sentence, anything after `key` in a sentence, `Login: user / password`, ``log in with `user` / `password` ``, and every word after the first of an unquoted passphrase;
- after `:`, a short plain word or number following `key`, `token`, `pass` or `auth` ("token: expired", "Pass: 12");
- the value of `-p value` on any other program (too common for ports and paths);
- PIN and one-time codes, card numbers, and names in other languages, unless they contain one of the words above;
- a name followed by a dash or an arrow, and a table whose column header, not the cell beside the value, names the secret;
- a hex value or token under the sizes above, or one split by spaces or other signs;
- a chat webhook address whose last part is short or plain, and `user:password@host` without a scheme.

Paths are not redacted. Your prompts are never stored.

### Approval in chat

A typed reply approves the bound plan when it starts with `approved`, `aprobado`, `apruebo` or `go ahead` (an `ok` may come first), or is just `go`, and its first sentence has no question mark and no word such as `not`, `but`, `wait` or `pero`. The approval goes to the newest written plan; when the chat wrote no topic at all, to one it only read. Pasted text never approves.

## Limits

- A state folder that is a link is not used; nothing is written through it, and when it is `pokecode` or `progress`, Progress stays empty. Links above the `pokecode` folder are followed, and a program already running as you could still swap a folder for a link between the check and the write.
- Events that write the same file take turns, and a busy lock can delay an event by about a second.
- Each hook event starts one Node process. It never blocks or approves a tool call. Its own 3.5-second limit covers reading the payload only; for the work after that, the kit's 4-second limit applies.
- Payloads over 16 MB are ignored.
- On Antigravity a text over 20,000 characters is cut to its start and its end, after hiding, so the last lines still count.
- A reply's short line is made from its first 20,000 characters; the `Next:` line is searched in its last 20,000. Lines are cut at 2,000 characters, and a longer run without a space is dropped.
- Set `POKECODE_SKIP=1` to switch the plugin off.
- A helper that starts after its session ended counts as a resumed session and is recorded.
- A hook that runs the old script through another wrapper file is not detected.

## License

MIT
