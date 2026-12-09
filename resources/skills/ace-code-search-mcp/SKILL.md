---
name: ace-code-search-mcp
description: Searches indexed source code and class hierarchies through the read-only Ace Code Search MCP server, reads indexed file snapshots, lists indexes, and finds C/C++ header-source counterparts. Use automatically when locating code, symbols, classes, text, files, or references in indexed workspaces, especially when the user asks to search code with Ace Code Search or MCP.
---

# Ace Code Search MCP

Use the Ace Code Search MCP tools instead of a filesystem scan when the requested workspace is indexed.

## Prerequisites

The Skill alone does **not** expose tools. The agent session must have the Ace Code Search MCP server registered and connected so these tools exist:

- `list_indexes`
- `search_code`
- `read_indexed_file`
- `find_header_source`
- `search_class_hierarchy`

If those tools are missing from the available tool list:

1. Tell the user the MCP server is not connected (Skill guidance is not enough).
2. For VS Code/Copilot, ensure the Ace Code Search extension is enabled; supported VS Code versions discover its MCP provider directly.
3. For Codex, ensure `[mcp_servers.ace-code-search]` exists in `~/.codex/config.toml`, then restart Codex or run `/mcp`.
4. For Cursor, ensure `ace-code-search` exists in `~/.cursor/mcp.json`, then reload MCP.
5. Fall back to `rg` / filesystem search only after stating that MCP tools are unavailable.

The toolbar **Install Agent Integration (Project Guidance + User MCP)** command installs the sole project Skill under `.agents/skills` for Codex, VS Code/Copilot, and Cursor, plus Codex/Cursor user MCP entries that point to a stable launcher under `~/.ace-code-search/`. It does not create project guidance under `.codex`, `.github`, `.cursor`, or `.claude`.

The Codex/Cursor launcher starts with the client `node` command, but before loading MCP it re-execs to a compatible Node.js 20/22/24 runtime when the PATH Node ABI does not match the packaged `native-node/` binaries (for example Node 23 on Homebrew). It prefers `ACE_CODE_SEARCH_NODE`, then Cursor's helper Node when installed, then versioned PATH or Homebrew candidates. The packaged MCP entry repeats this check so a launcher installed by an earlier extension can recover after upgrading. The VSIX guarantees Node.js 20, 22, and 24 ABIs. VS Code's dynamic provider uses the editor runtime instead and does not require a separate PATH Node.

## Workflow

1. Call `list_indexes`; inspect both `indexes` and `warnings`. Each index reports `diskUsageBytes` for the database and its SQLite sidecars. `lastAccessedAt` is the later of the recorded editor open and the database file's access time, in Unix milliseconds. Either value can be `null` when unavailable.
2. If more than one index is available, pass the matching `id` as `indexId`; do not rely on duplicate names such as `Primary`.
3. Call `search_code` with the narrowest useful query and options.
4. If needed, call `read_indexed_file` with the returned `localPath` and a small line range.
5. Use `find_header_source` for indexed C/C++ header/source pairing.
6. Use `search_class_hierarchy` for a class's indexed descendant inheritance DAG and declaration locations.
7. State that results come from an index snapshot when freshness matters. `partialIndex: true` means the persisted build state is incomplete, failed, or unknown.

By default the server exposes only indexes whose mapped output roots are fully contained by the MCP client workspace roots. Standard `file://` roots plus platform-absolute raw paths (Win32 drive/UNC and macOS/POSIX) are accepted for client compatibility. Once a client advertises roots, an empty, invalid, or failed roots response is authoritative empty scope; only clients without roots capability use `--workspace-root` / process cwd fallback. Every IDE instance keeps an independent stdio session, index scope, and tool responses; cross-process aggregation is status-display only. Parent or mixed-workspace indexes fail closed. `--all-indexes` is an explicit server-launch opt-in for intentional cross-workspace access.

## `search_code` matching parameters

- `query` (required): Ace Code Search query text.
- `indexId`: index ID or a unique index name. Prefer the ID.
- `caseSensitive` (default `false`): set `true` for exact case.
- `phraseSearch` (default `true`): adjacent multi-word phrase matching via FTS tokens. Set `false` so each term matches as a content **substring** (AND across space-separated terms); this finds CJK fragments such as `灯光` inside `发送区域灯光控制事件` and ASCII fragments such as `Animation` inside `requestAnimationFrame`. A leading quoted query such as `"request animation frame"` forces phrase mode. Substring mode does not use the FTS inverted index and can be slower on large indexes—prefer `ext:` / `dir:` filters when possible. Terms that contain `*` still use identifier-wildcard FTS.
- `regex` (default `false`): treat the raw query pattern as a per-line ECMAScript regular expression. Do not add `/.../flags`; `caseSensitive` controls case. Phrase/fuzzy/loose settings are ignored in this mode.
- `fuzzy` (default `false`): typo-tolerant identifier-word matching using Levenshtein distance. Maximum edit distance is 0 for length 1–3, 1 for length 4–6, and 2 for length 7+.
- `loose` (default `false`): match all query terms as identifier tokens in any order within `looseGap`.
- `looseGap` (default `10`, range 1–500): maximum token span for loose matching. It matters only with `loose: true` or a `loose:` query.
- `contextLines` (default `1`, range 0–10): context lines returned before and after each hit.
- `maxResults` (default `50`, range 1–10000): result cap.

## Exact and whole-word behavior

There is no dedicated `wholeWord` MCP parameter.

- A bare identifier, such as `requestAnimationFrame`, is the best whole-token search because SQLite FTS first selects matching tokens (Phrase ON).
- Do not claim strict whole-word guarantees: post-filter highlighting may also find the same text inside a longer token in an already selected file.
- For an exact case-sensitive identifier, use the bare identifier with `caseSensitive: true` and Phrase ON.
- Exact contiguous substring without `+""`: set `phraseSearch: false` (each term is a substring). Alternatively, add a required content filter: `+"literal text"`.
- For punctuation-separated names, split on punctuation when the literal form returns no result. Example: search `better sqlite3` for `better-sqlite3`.

## Query syntax

- Phrase: `"foo bar"` or `query: "foo bar"` with `phraseSearch: true`.
- Identifier wildcard: `request*`, `*Animation`, or `request*Frame`.
- Loose phrase in query text: `loose:"foo bar"`; custom gap: `loose25:"foo bar"`.
- Required content substring: `+"must appear"` or `+token`.
- Excluded content substring: `-"must not appear"` or `-token`.
- Filters must be standalone whitespace-delimited tokens outside quotes. Same-kind includes use OR, different kinds use AND, and any matching exclusion wins.
- Extension lists: `ext:h,cpp,inc`; negated lists: `-ext:bak,tmp`.
- Path filters: `file:*Service.ts`, `dir:src/**`. Case-insensitive standard Glob applies with normalized path separators: `*` stays within one path segment, `**` crosses directories, and `?` matches one character.
- Negated path filters: `-file:*.map`, `-dir:**/node_modules/**`.
- Age filters: `age:7d` means modified within seven days; `-age:7d` means older than seven days.
- Filters can be combined: `requestAnimationFrame ext:ts,tsx dir:src/** -file:*.test.ts`.
- Regex mode: pass `regex: true` with a raw per-line pattern, for example `^class\s+\w+ ext:h,cpp -dir:**/Generated/**`. Only a consecutive suffix of `ext:` / `file:` / `dir:` / `age:` tokens is parsed as filters. Regex matching does not span lines and may be slower than indexed text search.

## Choosing modes

- Known symbol: bare identifier; enable `caseSensitive` only when case distinguishes symbols.
- Exact phrase: quoted text or `phraseSearch: true`.
- Contiguous substring / CJK fragment / partial identifier without wildcards: `phraseSearch: false`.
- Misspelling or uncertain symbol spelling: `fuzzy: true`.
- Terms near each other but not adjacent or not ordered: `loose: true`, then increase `looseGap` only if needed.
- Partial identifier with wildcards: use `*`; do not enable fuzzy unless typo tolerance is also required.
- Structural line pattern: set `regex: true`; keep filters at the end of the query and prefer `ext:` / `dir:` constraints on large indexes.
- Too many results: add `indexId`, `ext:`, `dir:`, or `file:` before increasing `maxResults`.
- No results for punctuation: split punctuation into spaces before concluding the code is absent.

## Other tools

### `read_indexed_file`

Pass `path`, preferably the returned `localPath`, plus optional `indexId`, `startLine`, `endLine`, and `maxChars`. Content may lag the live file.

### `find_header_source`

Pass a `.h`, `.hpp`, `.c`, `.cc`, `.cpp`, or related path and optional `indexId`. It only returns counterparts present in the index; there is no filesystem fallback.

### `search_class_hierarchy`

Pass `className` and optional `indexId`. Matching is case-sensitive. Use a qualified name such as `Game::Pawn` when a short name is ambiguous; an ambiguity error returns candidates and their indexed locations.

The result is a flat descendant DAG rooted at `rootId`. Each node carries `baseIds`, `derivedIds`, and an indexed `path` plus mapped `localPath` and declaration range when source is available. Missing base declarations can appear as external roots without their own location.

`maxNodes` accepts an integer from 1 to 5000 or `"all"`. When omitted, the user setting applies (20 by default). Prefer a bounded value first; request `"all"` only when the complete hierarchy is needed because large Unreal Engine graphs can produce very large MCP responses.

Hierarchy cache rows are reused when current. Missing or stale cache entries are parsed from indexed file snapshots in memory without writing the database.

## Reporting

Report the query, selected index, hit/file counts, elapsed time, and the most relevant `localPath:line` entries. Mention `partialIndex` only when true. If a fallback query was needed, explain it briefly.
