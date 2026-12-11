# 청약 미리점검 MCP 서버

2026 비 마이 에이전트 공모전 출품작(팀 포라)의 MCP 서버다. 청약 가점 계산, 부적격 점검, 접수 중인 분양·임대의 당첨 가능성을 계산하는 도구 11개를 MCP Streamable HTTP로 준다.

- 실행: `docker build -t cheongyak-mcp . && docker run -p 8000:8000 cheongyak-mcp`
- MCP 주소: `POST /mcp` (또는 `POST /`)
- 자료: 공공데이터포털(한국부동산원 청약홈, LH, 마이홈, 국토교통부, 행정안전부)과 OpenStreetMap에서 2026-12-11에 받아 `data/`에 넣었다. 실행 중에는 외부로 요청하지 않는다.
- 외부 npm 패키지 없이 Node.js 표준 모듈만 쓴다.
