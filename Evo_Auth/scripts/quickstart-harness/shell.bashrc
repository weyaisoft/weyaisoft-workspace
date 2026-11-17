# The rcfile of every run terminal (scripts/quickstart-harness, IMP-0132). `qs open` starts bash with it inside tmux.
# It records each command line the agent runs: a row when it starts (S) and one when it ends (E), with the time. The
# agent sees a plain prompt and nothing else.
export PATH="$QS_HOME/bin:$PATH"
PS1='qs$ '
HISTCONTROL=
__qs_active=
__qs_row() { printf '%s\t%s\t%s\t%s\t%s\n' "$1" "$QS_TERM" "$(date +%s.%N)" "$2" "${3//[$'\t\n']/ }" >> "$QS_HOME/log/commands.tsv"; }
__qs_pre() {
  [ -n "$__qs_active" ] && return
  case "$BASH_COMMAND" in __qs_post*) return ;; esac
  __qs_active=1
  __qs_row S "" "$(HISTTIMEFORMAT= history 1 | sed -E 's/^ *[0-9]+ +//')"
}
__qs_post() {
  local rc=$?
  if [ -n "$__qs_active" ]; then __qs_row E "$rc" ""; __qs_active=; fi
}
trap '__qs_pre' DEBUG
PROMPT_COMMAND=__qs_post
cd "$QS_HOME/app"
