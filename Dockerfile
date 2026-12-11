# 청약 미리점검 MCP 서버 (Streamable HTTP, 포트 8000, MCP 주소 /mcp 와 POST /)
FROM node:22-slim
WORKDIR /app
COPY . .
ENV CY_HOST=0.0.0.0 TZ=Asia/Seoul NODE_ENV=production
EXPOSE 8000
CMD ["node", "server.cjs", "--http", "8000"]
