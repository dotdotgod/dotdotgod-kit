# This file is sourced by init_project.sh.

# Print a normalized relative path. If the workspace exists, check every raw
# component before cancellation, including components that will disappear.
checked_path() (
  raw=$1 type=$2
  raw=$(PATH_INPUT=$raw awk 'BEGIN {
    s = ENVIRON["PATH_INPUT"]
    if (s ~ /\302[\200-\237]/ || s ~ /[[:cntrl:]]/ ||
        s ~ /\330\234|\342\200[\216\217\252-\256]|\342\201[\246-\251]/) exit 2
    if (ARGV[1] == "trim") sub(/^ +/, "", s)
    if (ARGV[1] == "trim") sub(/ +$/, "", s)
    if (s ~ /^ *$/) exit 2
    gsub(/\\/, "/", s); print s
  }' "${3:-keep}") || fail "invalid path: $1"
  case "$raw" in /*|*'*'*|*'?'*|*'['*|*']'*|*'{'*|*'}'*) fail "invalid path: $1" ;; esac
  rest=$raw rel= target=$PROJECT_ROOT
  [ ! -L "$target" ] || fail "refusing symlink workspace: $target"
  if [ -e "$target" ]; then
    physical=$(CDPATH= cd -P "$target" && pwd -P) || fail "cannot resolve workspace: $target"
    [ "$physical" = "$target" ] || fail "workspace changed: $target"
  fi
  while [ -n "$rest" ]; do
    segment=${rest%%/*}
    case "$rest" in */*) rest=${rest#*/} ;; *) rest= ;; esac
    case "$segment" in
      ''|.) continue ;;
      ..)
        [ -n "$rel" ] || fail "path escapes workspace: $1"
        case "$rel" in */*) rel=${rel%/*} ;; *) rel= ;; esac
        target=${target%/*}; [ -n "$target" ] || target=/
        continue ;;
      [A-Za-z]:*) fail "invalid drive segment: $1" ;;
    esac
    lower=$(printf '%s' "$segment" | tr '[:upper:]' '[:lower:]')
    case "${lower%%.*}" in credentials|credential|secrets|secret|id_rsa|id_dsa|id_ed25519) fail "excluded path: $1" ;; esac
    case "$lower" in
      .env*|.npmrc|.npmrc.*|.pypirc|.pypirc.*|.git|.dotdotgod|node_modules|vendor|.venv|venv|target|dist|build|coverage|.next|.turbo|.cache|.pytest_cache|__pycache__)
        fail "excluded path: $1" ;;
      dotdotgod.config.json) [ "$type" = file ] && [ "$raw" = "$segment" ] || fail "reserved path: $1" ;;
    esac
    target=${target%/}/$segment
    rel=${rel:+$rel/}$segment
    [ ! -L "$target" ] || fail "refusing symlink: $target"
    if [ -e "$target" ]; then
      if [ "$type" = file ] && [ -z "$rest" ]; then
        [ -f "$target" ] && [ -n "$(find "$target" -prune -type f -links 1 -print)" ] || fail "expected singly linked regular file: $target"
      else
        [ -d "$target" ] || fail "expected directory: $target"
        physical=$(CDPATH= cd -P "$target" && pwd -P) || fail "cannot resolve directory: $target"
        case "$physical" in "${PROJECT_ROOT%/}"/*) ;; *) fail "path escapes workspace: $target" ;; esac
      fi
    elif [ -d "${target%/*}/" ] && [ ! -x "${target%/*}/" ]; then
      fail "cannot inspect directory: ${target%/*}"
    fi
  done
  printf '%s\n' "${rel:-.}"
)

# Resolve the existing native workspace or its closest existing ancestor.
project_root() (
  ancestor=$1 tail=
  while [ ! -d "$ancestor" ]; do
    [ ! -e "$ancestor" ] && [ ! -L "$ancestor" ] || fail "expected a project directory: $ancestor"
    tail=/${ancestor##*/}$tail
    ancestor=${ancestor%/*}; [ -n "$ancestor" ] || ancestor=/
  done
  physical=$(CDPATH= cd -P "$ancestor" && pwd -P) || fail "cannot resolve project root: $1"
  printf '%s\n' "${physical%/}$tail" | awk '{gsub(/\/+/, "/"); sub(/\/$/, ""); print length($0) ? $0 : "/"}'
)
