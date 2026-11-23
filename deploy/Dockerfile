ARG BASE_IMAGE=node:22.23.2-bookworm
FROM ${BASE_IMAGE}
WORKDIR /app
COPY --chown=1000:1000 . /app/
ENV NODE_ENV=production
USER 1000:1000
EXPOSE 3000
CMD ["node", "--import", "tsx", "server.ts"]
