#!/bin/sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -P "$(dirname "$0")" && pwd)
TEMPLATES_DIR="$SCRIPT_DIR/../templates"

usage() {
  cat <<'EOF'
Usage: init_project.sh <project-root> [--project-name NAME] [--template NAME] [--documentation-root PATH] [--dry-run]

Initializes:
  AGENTS.md, CLAUDE.md, CODEX.md
  dotdotgod.config.json
  Documentation README and template-specific domain indexes under PATH (default: docs)
  Plan and archive READMEs and local-memory .gitignore entries
EOF
}

PROJECT_ROOT=""
PROJECT_NAME=""
DRY_RUN=0
TEMPLATE_NAME="software"
DOCUMENTATION_ROOT="docs"
ROOT_EXPLICIT=0
export LC_ALL=C

while [ "$#" -gt 0 ]; do
  case "$1" in
    --project-name)
      [ "$#" -ge 2 ] || {
        echo "error: --project-name requires a value" >&2
        exit 2
      }
      PROJECT_NAME=$2
      shift 2
      ;;
    --template)
      [ "$#" -ge 2 ] || {
        echo "error: --template requires a value" >&2
        exit 2
      }
      TEMPLATE_NAME=$2
      shift 2
      ;;
    --documentation-root)
      [ "$#" -ge 2 ] || { echo "error: --documentation-root requires a value" >&2; exit 2; }
      DOCUMENTATION_ROOT=$2
      ROOT_EXPLICIT=1
      shift 2
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    -*)
      echo "error: unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
    *)
      if [ -n "$PROJECT_ROOT" ]; then
        echo "error: unexpected argument: $1" >&2
        usage >&2
        exit 2
      fi
      PROJECT_ROOT=$1
      shift
      ;;
  esac
done

[ -n "$PROJECT_ROOT" ] || {
  usage >&2
  exit 2
}

fail() { printf 'error: %s\n' "$*" >&2; exit 2; }
. "$SCRIPT_DIR/init_paths.sh"
case "$PROJECT_ROOT" in /*) ;; *) PROJECT_ROOT="$(pwd -P)/$PROJECT_ROOT" ;; esac
[ ! -L "${PROJECT_ROOT%/}" ] || fail "refusing symlink project root"
[ -n "$PROJECT_NAME" ] || PROJECT_NAME=$(basename "$PROJECT_ROOT")
PROJECT_ROOT=$(project_root "$PROJECT_ROOT") || exit 2
CONFIG_NAME=dotdotgod.config.json
CONFIG_PATH="$PROJECT_ROOT/$CONFIG_NAME"
checked_path "$CONFIG_NAME" file >/dev/null || exit 2
NEW_CONFIG=0
PLAN= ARCHIVE= CONFIG_TEXT=
if [ "$ROOT_EXPLICIT" -eq 1 ] || [ ! -f "$CONFIG_PATH" ]; then
  DOCUMENTATION_ROOT=$(checked_path "$DOCUMENTATION_ROOT" directory trim) || exit 2
fi
if [ -f "$CONFIG_PATH" ]; then
  routes=$(awk -v mode=routes -f "$SCRIPT_DIR/init_config.awk" < "$CONFIG_PATH") || fail "cannot parse project config"
  while IFS= read -r route; do
    raw=${route#? }
    case "$route" in
      r\ *)
        existing=$(checked_path "$raw" directory trim) || exit 2
        if [ "$ROOT_EXPLICIT" -eq 1 ] && [ "$existing" != "$DOCUMENTATION_ROOT" ]; then
          fail "existing config uses documentation root $existing; initialization does not migrate documentation"
        fi
        DOCUMENTATION_ROOT=$existing
        raw_doc=$(PATH_INPUT=$raw awk 'BEGIN {s=ENVIRON["PATH_INPUT"]; sub(/^ +/,"",s); sub(/ +$/,"",s); gsub(/\\/,"/",s); sub(/\/+$/,"",s); print s}')
        ;;
      p\ *|a\ *|m\ *)
        raw=$(PATH_INPUT=$raw awk 'BEGIN {s=ENVIRON["PATH_INPUT"]; gsub(/\\/,"/",s); sub(/\/+$/,"",s); print s}')
        case "$raw" in
          */'**') raw=${raw%/\*\*} ;;
          *) case "$route" in m\ *) case "$raw" in *.[mM][dD]) case "$raw" in */*) raw=${raw%/*} ;; *) raw=. ;; esac ;; esac ;; esac ;;
        esac
        dir=$(checked_path "$raw" directory) || exit 2
        [ "$dir" != . ] || fail "local-memory route cannot be the workspace root"
        case "$route" in
          p\ *) [ -z "$PLAN" ] || [ "$PLAN_RAW" = "$raw" ] || fail "ambiguous plan route"; PLAN=$dir; PLAN_RAW=$raw ;;
          *) [ -z "$ARCHIVE" ] || [ "$ARCHIVE_RAW" = "$raw" ] || fail "ambiguous archive route"; ARCHIVE=$dir; ARCHIVE_RAW=$raw ;;
        esac
        ;;
    esac
  done <<EOF
$routes
EOF
  if [ -z "$PLAN" ]; then PLAN=$(checked_path "$raw_doc/plan" directory) || exit 2; fi
  if [ -z "$ARCHIVE" ]; then ARCHIVE=$(checked_path "$raw_doc/archive" directory) || exit 2; fi
else
  case "$TEMPLATE_NAME" in ''|*[!a-z0-9-]*) fail "invalid template name: $TEMPLATE_NAME" ;; esac
  CONFIG_TEMPLATE="$TEMPLATES_DIR/$TEMPLATE_NAME.json"
  [ -f "$CONFIG_TEMPLATE" ] || fail "bundled template not found: $TEMPLATE_NAME; custom templates require the dotdotgod CLI"
  CONFIG_TEXT=$(DOCUMENTATION_ROOT="$DOCUMENTATION_ROOT" awk -f "$SCRIPT_DIR/init_config.awk" < "$CONFIG_TEMPLATE") || fail "cannot rebase bundled template"
  NEW_CONFIG=1
fi
DOC_PREFIX=
[ "$DOCUMENTATION_ROOT" = . ] || DOC_PREFIX="$DOCUMENTATION_ROOT/"
PLAN=${PLAN:-${DOC_PREFIX}plan}
ARCHIVE=${ARCHIVE:-${DOC_PREFIX}archive}
DOC_DISPLAY=${DOC_PREFIX:-./}
DOMAIN_MAP=
LOCAL_MAP=
if [ "$NEW_CONFIG" -eq 1 ]; then
  DOMAIN_MAP=$(DOC_PREFIX=$DOC_PREFIX awk '/^- \140docs\// { $0 = substr($0,1,3) ENVIRON["DOC_PREFIX"] substr($0,9) } { print }' "$TEMPLATES_DIR/$TEMPLATE_NAME.map.md")
  LOCAL_MAP=$(awk '/^- \140docs\// { $0 = substr($0,1,3) substr($0,9) } { print }' "$TEMPLATES_DIR/$TEMPLATE_NAME.map.md")
fi

print_result() {
  status=$1
  path=$2
  extra=${3:-}
  if [ -n "$extra" ]; then
    printf '%-13s %s %s\n' "$status" "$path" "$extra"
  else
    printf '%-13s %s\n' "$status" "$path"
  fi
}

write_file() (
  rel=$1 content=$2 path="$PROJECT_ROOT/$1"
  checked_path "$rel" file >/dev/null || exit 2
  [ "$PREFLIGHT" -eq 0 ] || exit 0
  if [ -f "$path" ]; then print_result skipped "$path"; exit; fi
  if [ "$DRY_RUN" -eq 1 ]; then print_result would_create "$path"; exit; fi
  mkdir -p "$(dirname "$path")"
  checked_path "$rel" file >/dev/null || exit 2
  (set -C; printf '%s\n' "$content" > "$path") || fail "cannot create $path without overwriting"
  print_result created "$path"
)

ensure_directory() (
  rel=$1 path="$PROJECT_ROOT/$1"
  checked_path "$rel" directory >/dev/null || exit 2
  [ "$PREFLIGHT" -eq 0 ] || exit 0
  if [ -d "$path" ]; then print_result skipped "$path"; exit; fi
  if [ "$DRY_RUN" -eq 1 ]; then print_result would_create "$path"; exit; fi
  mkdir -p "$path"
  print_result created "$path"
)

ignore_pattern() {
  case "$1" in \#*|\!* ) printf '/%s' "$1" ;; */*) printf '%s' "$1" ;; *) printf '/%s' "$1" ;; esac |
    awk '{if (match($0, / +$/)) { printf "%s", substr($0,1,RSTART-1); for (i=0;i<RLENGTH;i++) printf "\\ " } else printf "%s", $0}'
}

ensure_gitignore_entry() (
  entry=$1 path="$PROJECT_ROOT/.gitignore"
  checked_path .gitignore file >/dev/null || exit 2
  [ "$PREFLIGHT" -eq 0 ] || exit 0
  status=created
  if [ -f "$path" ]; then
    IGNORE_ENTRY=$entry awk '{sub(/\r$/, ""); if ($0 == ENVIRON["IGNORE_ENTRY"]) found=1} END {exit !found}' < "$path" && exit 0
    status=updated
  fi
  if [ "$DRY_RUN" -eq 1 ]; then
    case "$status" in created) status=would_create ;; updated) status=would_update ;; esac
  elif [ "$status" = created ]; then
    (set -C; printf '%s\n' "$entry" > "$path") || fail "cannot create $path without overwriting"
  else
    last_char=$(tail -c 1 "$path") || exit 2
    checked_path .gitignore file >/dev/null || exit 2
    { [ -z "$last_char" ] || printf '\n'; printf '%s\n' "$entry"; } >> "$path"
  fi
  print_result "$status" "$path" "add=$entry"
)

scaffold() {
write_file "AGENTS.md" "# AGENTS.md

Canonical instructions for AI coding agents working in this repository.

## Project

- Name: $PROJECT_NAME
- Purpose: TODO: describe the product, service, or library.
- Primary stack: TODO: list runtime, framework, database, and package manager.

## Working Rules

- Read existing code and docs before changing behavior.
- Keep changes scoped to the user's request.
- Preserve user edits and unrelated dirty worktree changes.
- Prefer existing local patterns over introducing new abstractions.
- Update docs when behavior, architecture, or test strategy changes.
- When using the dotdotgod CLI, run \`dotdotgod validate\` after docs changes and follow its traceability guidance.

## dotdotgod

dotdotgod is a project memory CLI for AI agents.

Use \`dotdotgod --help\` to discover available project-memory commands and their usage.

## Commands

Document the project-specific commands here:

\`\`\`bash
# Install dependencies
TODO

# Run tests
TODO

# Run the app
TODO
\`\`\`

## Documentation Map

$DOMAIN_MAP
- \`$DOC_DISPLAY\`: all directories use kebab-case; all markdown file names use UPPER_SNAKE_CASE, including \`README.md\`.
- \`$DOC_DISPLAY\`: prefer keeping individual markdown files under the configured markdown validation budgets (default 200 lines and 10,000 characters); split larger docs into focused UPPER_SNAKE_CASE files and keep \`README.md\` as the index/overview unless a narrow size-check exception is configured.
- \`$DOC_DISPLAY\`: when adding, renaming, splitting, moving, or archiving docs, update the nearest relevant \`README.md\` index/table of contents in the same change.
- \`$DOC_DISPLAY\`: each docs subdirectory \`README.md\` acts as the local table of contents; list important files, task directories, status, and a one-line purpose for each entry.
- \`$DOC_DISPLAY\`: start small with a single focused markdown file; when one domain grows into multiple docs, promote it to \`${DOC_PREFIX}<area>/<domain>/README.md\` plus related UPPER_SNAKE_CASE files in that directory.
- \`$PLAN/\`: local active implementation plans. Create one kebab-case directory per task (\`$PLAN/<task-slug>/\`), keep the task overview/index in that directory's \`README.md\`, and add supporting UPPER_SNAKE_CASE plan files alongside it. Ignored by git by default.
- \`$ARCHIVE/\`: local completed plans, temporary reports, historical notes, payload captures. Move completed plan task directories to \`$ARCHIVE/plan/<task-slug>/\`; put temporary reports and investigations under \`$ARCHIVE/report/<report-slug>/\`. Ignored by git by default.

## Agent-Specific Entrypoints

- \`CLAUDE.md\` imports this file with \`@AGENTS.md\`.
- \`CODEX.md\` points users to this file.

Keep long-lived instructions here so agent-specific files do not drift."

write_file "CLAUDE.md" "# CLAUDE.md

@AGENTS.md"

write_file "CODEX.md" "# CODEX.md

See [AGENTS.md](./AGENTS.md)."

write_file "${DOC_PREFIX}README.md" "# Docs

This directory keeps project knowledge close to the code.

## Naming

- All directories under \`$DOC_DISPLAY\` use kebab-case.
- All markdown file names under \`$DOC_DISPLAY\` use UPPER_SNAKE_CASE, including \`README.md\`.
- Prefer keeping individual markdown files under the configured markdown validation budgets (default 200 lines and 10,000 characters); split larger docs into focused UPPER_SNAKE_CASE files and keep \`README.md\` as the index/overview unless a narrow size-check exception is configured.

## Indexing

- When adding, renaming, splitting, moving, or archiving docs, update the nearest relevant \`README.md\` index/table of contents in the same change.
- Each docs subdirectory \`README.md\` acts as the local table of contents; list important files, task directories, status, and a one-line purpose for each entry.
- Start small with a single focused markdown file; when one domain grows into multiple docs, promote it to \`${DOC_PREFIX}<area>/<domain>/README.md\` plus related UPPER_SNAKE_CASE files in that directory.

## Map

$LOCAL_MAP
- \`plan/\`: local active implementation plans. Create one kebab-case directory per task (\`plan/<task-slug>/\`), keep the task overview/index in that directory's \`README.md\`, and add supporting UPPER_SNAKE_CASE plan files alongside it. Ignored by git by default.
- \`archive/\`: local completed plans, temporary reports, historical notes, payload captures. Move completed plan task directories to \`archive/plan/<task-slug>/\`; put temporary reports and investigations under \`archive/report/<report-slug>/\`. Ignored by git by default."

write_file "$PLAN/README.md" "# Plans

Use this area for active implementation plans.

## Naming

- Task directories use kebab-case: \`$PLAN/<task-slug>/\`.
- Markdown file names use UPPER_SNAKE_CASE: \`README.md\`, \`RESEARCH_NOTES.md\`, \`VERIFICATION.md\`.

## Structure

- Create one directory per task: \`$PLAN/<task-slug>/\`.
- Put the task overview, index, scope, status, and main plan in \`$PLAN/<task-slug>/README.md\`.
- Add supporting research, checklists, payload captures, or verification notes as additional UPPER_SNAKE_CASE markdown files in the same task directory.
- Move completed or superseded task directories to \`$ARCHIVE/plan/<task-slug>/\`.

This directory is local-only and ignored by git by default."

write_file "$ARCHIVE/README.md" "# Archive

Use this area for local completed plans, temporary reports, historical notes, payload captures, and investigation notes.

## Naming

- Archived plan task directories preserve their kebab-case task slug.
- Archived report directories use a focused kebab-case report slug.
- Markdown file names use UPPER_SNAKE_CASE, including \`README.md\`.

## Structure

- Move completed plan task directories from \`$PLAN/<task-slug>/\` to \`$ARCHIVE/plan/<task-slug>/\`.
- Put temporary investigations, reports, payload captures, and historical notes under \`$ARCHIVE/report/<report-slug>/\`.
- Preserve each archive directory's \`README.md\` overview/index and supporting UPPER_SNAKE_CASE markdown files.
- Additional archive categories can be added later as focused kebab-case subdirectories when needed.

This directory is local-only and ignored by git by default."

if [ "$NEW_CONFIG" -eq 1 ]; then
case "$TEMPLATE_NAME" in
  software|research)
    write_file "${DOC_PREFIX}spec/README.md" "# Specs

Use this area for behavior specs, API contracts, and requirements. Follow \`dotdotgod validate\` traceability guidance for applicable documents."
    write_file "${DOC_PREFIX}arch/README.md" "# Architecture

Use this area for architecture decisions, design rationale, conventions, and integration boundaries."
    write_file "${DOC_PREFIX}test/README.md" "# Verification

Use this area for test strategy, evaluation methods, regression cases, and verification records."
    ;;
esac
case "$TEMPLATE_NAME" in
  software)
    ;;
  research)
    write_file "${DOC_PREFIX}research/README.md" "# Research

Use this area for research notes, sources, and findings."
    write_file "${DOC_PREFIX}record/README.md" "# Research Records

Use this area for dated measurements, experiments, and execution records."
    write_file "${DOC_PREFIX}report/README.md" "# Reports

Use this area for research diagnoses, analyses, results, and performance reports."
    ensure_directory "outputs"
    ;;
  case-and-evidence)
    write_file "${DOC_PREFIX}case/README.md" "# Case Records

Use this area for canonical case facts, questions, and decisions."
    write_file "${DOC_PREFIX}evidence/README.md" "# Evidence

Use this area for factual, legal, and other supporting evidence."
    write_file "${DOC_PREFIX}outputs/README.md" "# Case Outputs

Use this area for maintained case outputs."
    ;;
  publication)
    write_file "${DOC_PREFIX}outline/README.md" "# Publication Outline

Use this area for publication structure and outlines."
    write_file "${DOC_PREFIX}chapters/README.md" "# Chapter Plans

Use this area for chapter plans and direction."
    write_file "${DOC_PREFIX}claims/README.md" "# Claims

Use this area for maintained claims and their support."
    write_file "${DOC_PREFIX}research/README.md" "# Research Sources

Use this area for research sources and supporting notes."
    ensure_directory "book"
    ;;
  portfolio)
    write_file "${DOC_PREFIX}strategy/README.md" "# Portfolio Strategy

Use this area for portfolio strategy and risk rules."
    write_file "${DOC_PREFIX}positions/README.md" "# Position Theses

Use this area for position theses and investment conclusions."
    write_file "${DOC_PREFIX}journal/README.md" "# Decision Journal

Use this area for dated investment decisions and reviews."
    write_file "${DOC_PREFIX}report/README.md" "# Market Research

Use this area for maintained market research and analysis."
    ensure_directory "data"
    ;;
  policy)
    write_file "${DOC_PREFIX}policy/README.md" "# Policy Documents

Use this area for integrated policy proposals and outputs."
    write_file "${DOC_PREFIX}sections/README.md" "# Policy Sections

Use this area for source policy sections."
    write_file "${DOC_PREFIX}evidence/README.md" "# Policy Evidence

Use this area for evidence supporting policy proposals."
    write_file "${DOC_PREFIX}outputs/README.md" "# Submission Outputs

Use this area for maintained policy submission outputs."
    ;;
esac
fi

write_file "$CONFIG_NAME" "$CONFIG_TEXT"
ensure_gitignore_entry "$(ignore_pattern "$PLAN")"
if [ "$ARCHIVE" != "$PLAN" ]; then ensure_gitignore_entry "$(ignore_pattern "$ARCHIVE")"; fi
ensure_gitignore_entry .dotdotgod
}

PREFLIGHT=1
scaffold
PREFLIGHT=0
if [ "$DRY_RUN" -eq 0 ]; then mkdir -p "$PROJECT_ROOT"; fi
scaffold
