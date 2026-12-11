# The team spec server (docs/team-specs.md). Build with the deck/ folder as the context:
#   docker build -f deck/team/Dockerfile -t qm-team-specs deck
# It needs no npm install: the server uses only Node built-ins.
FROM node:22-alpine
WORKDIR /app
COPY server /app/server
COPY team /app/team
ENV TEAM_DATA_DIR=/data PORT=8787 HOST=0.0.0.0
VOLUME /data
EXPOSE 8787
USER node
CMD ["node", "team/main.mjs", "serve"]
