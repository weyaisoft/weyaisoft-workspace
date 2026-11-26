FROM node:22-bookworm
ARG ARM
ENV DISABLE_AUTOUPDATER="1" CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC="1" SIEVE_HOSTNAME="sieve-test"
RUN npm install -g @anthropic-ai/claude-code@2.1.332 --no-audit --no-fund && npm cache clean --force
COPY pkgs/*.tgz /pkgs/
RUN mkdir /work /out /e3 && chown node:node /work /out /e3
COPY --chown=node:node project/ /work/
COPY --chown=node:node claude-base.md settings-base.json settings-a1c.json settings-a1s.json settings-a2.json /e3/
COPY --chown=node:node systems.json /work/.sieve/config/systems.json
COPY --chown=node:node buckets/ /work/.sieve/state/buckets/
COPY --chown=node:node run.mjs tasks.json /e3/
USER node
WORKDIR /work
# E3b pilot P1 (#564 §5.3.6): the arms differ only in Sieve's settings (subscriptions and its experiment switches).
RUN cp /e3/claude-base.md CLAUDE.md \
 && case "$ARM" in base|a1c|a1s|a2) cp "/e3/settings-$ARM.json" .sieve/config/settings.json ;; *) echo "ARM must be base, a1c, a1s or a2"; exit 1 ;; esac \
 && git init -q && git config user.email tester@example.invalid && git config user.name tester \
 && printf 'node_modules/\n.sieve/state/\ndist/\n' > .gitignore \
 && npm install --no-audit --no-fund /pkgs/sieve-core-0.3.0.tgz /pkgs/sieve-app-0.3.0.tgz /pkgs/sieve-core-cli-0.3.0.tgz \
 && node node_modules/sieve-core-cli/dist/sieve.js install \
 && git add -A && git commit -qm "Start of the E3 test project" && git tag init \
 && (node node_modules/sieve-core-cli/dist/sieve.js check > /e3/sieve-check.txt 2>&1; true)
