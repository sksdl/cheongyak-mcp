# 청약 미리점검 MCP 서버 (Streamable HTTP, 포트 8000, MCP 주소 /mcp 와 POST /)
# 취약점 검사를 통과하려고 npm·corepack 없이 node 실행 파일만 Alpine 위에 올린다.
FROM node:22-alpine AS node
FROM alpine:3.22
RUN apk upgrade --no-cache && apk add --no-cache libstdc++ libgcc tzdata
COPY --from=node /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY . .
RUN adduser -D -H app && chown -R app /app
USER app
ENV CY_HOST=0.0.0.0 TZ=Asia/Seoul NODE_ENV=production
EXPOSE 8000
CMD ["node", "server.cjs", "--http", "8000"]
